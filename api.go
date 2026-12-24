package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"sync"
	"time"
)

const (
	// A note update can hold the old and the new text of a note.
	maxRequestBytes = 8 << 20
	maxClientIDLen  = 64
)

// pingInterval keeps idle event streams open through proxies. Tests shorten it.
var pingInterval = 25 * time.Second

type App struct {
	store  *Store
	images *ImageStore
	hub    *Hub
	log    *log.Logger
	hosts  []string // extra host names to accept, see checkHost
}

func (a *App) routes(static fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/notes", a.listNotes)
	mux.HandleFunc("POST /api/notes", a.createNote)
	mux.HandleFunc("PATCH /api/notes/{id}", a.updateNote)
	mux.HandleFunc("DELETE /api/notes/{id}", a.deleteNote)
	mux.HandleFunc("DELETE /api/trash", a.emptyTrash)
	mux.HandleFunc("GET /api/events", a.events)
	mux.HandleFunc("POST /api/images", a.uploadImage)
	mux.HandleFunc("GET /api/images/{name}", a.serveImage)

	files := http.FileServerFS(static)
	etag := treeETag(static)
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("ETag", etag)
		files.ServeHTTP(w, r)
	})
	// There is no login, so stop other web sites from changing notes through
	// a visitor's browser (CSRF). Same-origin and non-browser requests pass.
	h := http.NewCrossOriginProtection().Handler(mux)
	return securityHeaders(checkHost(a.hosts, h))
}

// treeETag is one tag for the whole web app. Embedded files have no
// modification time, so without a tag browsers download them on every visit.
func treeETag(files fs.FS) string {
	sum := sha256.New()
	err := fs.WalkDir(files, ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(files, path)
		if err != nil {
			return err
		}
		fmt.Fprintf(sum, "%s %d\n", path, len(b))
		sum.Write(b)
		return nil
	})
	if err != nil {
		panic(err) // the files are embedded at build time
	}
	return `"` + hex.EncodeToString(sum.Sum(nil)[:16]) + `"`
}

func (a *App) listNotes(w http.ResponseWriter, r *http.Request) {
	a.writeJSON(w, http.StatusOK, a.store.List())
}

func (a *App) createNote(w http.ResponseWriter, r *http.Request) {
	var p NotePatch
	if !decode(w, r, &p) {
		return
	}
	n, err := a.store.Create(p)
	if err != nil {
		a.writeError(w, err)
		return
	}
	a.publish(Event{Type: "upsert", Note: &n, Origin: origin(r)})
	a.writeJSON(w, http.StatusCreated, n)
}

func (a *App) updateNote(w http.ResponseWriter, r *http.Request) {
	var p NotePatch
	if !decode(w, r, &p) {
		return
	}
	n, err := a.store.Update(r.PathValue("id"), p)
	if err != nil {
		a.writeError(w, err)
		return
	}
	a.publish(Event{Type: "upsert", Note: &n, Origin: origin(r)})
	a.writeJSON(w, http.StatusOK, n)
}

func (a *App) deleteNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := a.store.Delete(id); err != nil {
		a.writeError(w, err)
		return
	}
	a.publish(Event{Type: "delete", IDs: []string{id}, Origin: origin(r)})
	w.WriteHeader(http.StatusNoContent)
}

func (a *App) emptyTrash(w http.ResponseWriter, r *http.Request) {
	ids, err := a.store.EmptyTrash()
	if err != nil {
		a.writeError(w, err)
		return
	}
	if len(ids) > 0 {
		a.publish(Event{Type: "delete", IDs: ids, Origin: origin(r)})
	}
	w.WriteHeader(http.StatusNoContent)
}

// uploadImage stores the raw image in the request body. The browser then
// adds the returned id to a note with a normal note update.
func (a *App) uploadImage(w http.ResponseWriter, r *http.Request) {
	body := http.MaxBytesReader(w, r.Body, maxImageBytes)
	name, err := a.images.Save(body)
	if err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			http.Error(w, fmt.Sprintf("image is larger than %d MB", maxImageBytes>>20), http.StatusRequestEntityTooLarge)
			return
		}
		a.writeError(w, err)
		return
	}
	a.writeJSON(w, http.StatusCreated, map[string]string{"id": name})
}

func (a *App) serveImage(w http.ResponseWriter, r *http.Request) {
	f, err := a.images.Open(r.PathValue("name"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		a.writeError(w, err)
		return
	}
	h := w.Header()
	// A name is never reused for different content.
	h.Set("Cache-Control", "public, max-age=31536000, immutable")
	h.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
	http.ServeContent(w, r, info.Name(), info.ModTime(), f)
}

// events streams note changes to a browser until it disconnects.
func (a *App) events(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no")

	ch := a.hub.Subscribe()
	defer a.hub.Unsubscribe(ch)

	send := func(format string, args ...any) bool {
		if _, err := fmt.Fprintf(w, format, args...); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	if !send("retry: 2000\n\n") {
		return
	}

	ping := time.NewTicker(pingInterval)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case msg, ok := <-ch:
			if !ok {
				// Dropped for falling behind; the browser reconnects and resyncs.
				return
			}
			if !send("data: %s\n\n", msg) {
				return
			}
		case <-ping.C:
			if !send(": ping\n\n") {
				return
			}
		}
	}
}

// origin identifies the browser tab that made a change, so it can ignore
// the echo of its own edits.
func origin(r *http.Request) string {
	id := r.Header.Get("X-Client-ID")
	if len(id) > maxClientIDLen {
		return ""
	}
	return id
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBytes)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return false
	}
	return true
}

func (a *App) writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		a.log.Printf("write response: %v", err)
	}
}

func (a *App) writeError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		http.Error(w, err.Error(), http.StatusNotFound)
	case isValidationError(err):
		http.Error(w, err.Error(), http.StatusBadRequest)
	default:
		a.log.Printf("error: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
	}
}

func isValidationError(err error) bool {
	_, ok := errors.AsType[ValidationError](err)
	return ok
}

// publish sends an event to every connected browser. Changes made at the same
// moment may be published in either order: browsers use Note.Rev to keep the
// newest version, and ignore events for notes that are already deleted.
func (a *App) publish(ev Event) {
	msg, err := json.Marshal(ev)
	if err != nil {
		a.log.Printf("marshal event: %v", err)
		return
	}
	a.hub.Broadcast(msg)
}

// Event is a change pushed to connected browsers.
type Event struct {
	Type   string   `json:"type"` // "upsert" or "delete"
	Note   *Note    `json:"note,omitempty"`
	IDs    []string `json:"ids,omitempty"`
	Origin string   `json:"origin,omitempty"`
}

// Hub fans messages out to every connected event stream.
type Hub struct {
	mu   sync.Mutex
	subs map[chan []byte]struct{}
}

const hubBuffer = 64

func NewHub() *Hub { return &Hub{subs: map[chan []byte]struct{}{}} }

func (h *Hub) Subscribe() chan []byte {
	ch := make(chan []byte, hubBuffer)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	return ch
}

func (h *Hub) Unsubscribe(ch chan []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := h.subs[ch]; ok {
		delete(h.subs, ch)
		close(ch)
	}
}

func (h *Hub) Broadcast(msg []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- msg:
		default:
			// A subscriber this far behind has missed events; disconnect it
			// rather than let it silently drift out of sync.
			delete(h.subs, ch)
			close(ch)
		}
	}
}
