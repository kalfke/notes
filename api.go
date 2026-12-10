package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"sync"
	"time"
)

type App struct {
	store *Store
	hub   *Hub
}

func (a *App) routes(static fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/notes", a.listNotes)
	mux.HandleFunc("POST /api/notes", a.createNote)
	mux.HandleFunc("PATCH /api/notes/{id}", a.updateNote)
	mux.HandleFunc("DELETE /api/notes/{id}", a.deleteNote)
	mux.HandleFunc("DELETE /api/trash", a.emptyTrash)
	mux.HandleFunc("GET /api/events", a.events)

	files := http.FileServerFS(static)
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		files.ServeHTTP(w, r)
	})
	return mux
}

func (a *App) listNotes(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, a.store.List())
}

func (a *App) createNote(w http.ResponseWriter, r *http.Request) {
	var p NotePatch
	if !decode(w, r, &p) {
		return
	}
	n, err := a.store.Create(p)
	if err != nil {
		writeError(w, err)
		return
	}
	a.hub.Publish(Event{Type: "upsert", Note: &n, Origin: origin(r)})
	writeJSON(w, http.StatusCreated, n)
}

func (a *App) updateNote(w http.ResponseWriter, r *http.Request) {
	var p NotePatch
	if !decode(w, r, &p) {
		return
	}
	n, err := a.store.Update(r.PathValue("id"), p)
	if err != nil {
		writeError(w, err)
		return
	}
	a.hub.Publish(Event{Type: "upsert", Note: &n, Origin: origin(r)})
	writeJSON(w, http.StatusOK, n)
}

func (a *App) deleteNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := a.store.Delete(id); err != nil {
		writeError(w, err)
		return
	}
	a.hub.Publish(Event{Type: "delete", IDs: []string{id}, Origin: origin(r)})
	w.WriteHeader(http.StatusNoContent)
}

func (a *App) emptyTrash(w http.ResponseWriter, r *http.Request) {
	ids, err := a.store.EmptyTrash()
	if err != nil {
		writeError(w, err)
		return
	}
	if len(ids) > 0 {
		a.hub.Publish(Event{Type: "delete", IDs: ids, Origin: origin(r)})
	}
	w.WriteHeader(http.StatusNoContent)
}

// events streams note changes to a browser until it disconnects.
func (a *App) events(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no")

	ch := a.hub.Subscribe()
	defer a.hub.Unsubscribe(ch)

	fmt.Fprint(w, "retry: 2000\n\n")
	flusher.Flush()

	ping := time.NewTicker(25 * time.Second)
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
			fmt.Fprintf(w, "data: %s\n\n", msg)
			flusher.Flush()
		case <-ping.C:
			fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		}
	}
}

// origin identifies the browser tab that made a change, so it can ignore
// the echo of its own edits.
func origin(r *http.Request) string {
	id := r.Header.Get("X-Client-ID")
	if len(id) > 64 {
		return ""
	}
	return id
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<20)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write response: %v", err)
	}
}

func writeError(w http.ResponseWriter, err error) {
	var ve ValidationError
	switch {
	case errors.Is(err, ErrNotFound):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.As(err, &ve):
		http.Error(w, err.Error(), http.StatusBadRequest)
	default:
		log.Printf("error: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
	}
}

// Event is a change pushed to connected browsers.
type Event struct {
	Type   string   `json:"type"` // "upsert" or "delete"
	Note   *Note    `json:"note,omitempty"`
	IDs    []string `json:"ids,omitempty"`
	Origin string   `json:"origin,omitempty"`
}

// Hub fans events out to every connected event stream.
type Hub struct {
	mu   sync.Mutex
	subs map[chan []byte]struct{}
}

func NewHub() *Hub { return &Hub{subs: map[chan []byte]struct{}{}} }

func (h *Hub) Subscribe() chan []byte {
	ch := make(chan []byte, 64)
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

func (h *Hub) Publish(ev Event) {
	msg, err := json.Marshal(ev)
	if err != nil {
		log.Printf("marshal event: %v", err)
		return
	}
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
