package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"
)

type testServer struct {
	*httptest.Server
	app *App
	log *syncBuffer
}

func newTestServer(t *testing.T) *testServer {
	t.Helper()
	store := newStore(t)
	logger, buf := newLogger()
	app := &App{store: store, images: store.images, hub: NewHub(), log: logger}
	static := fstest.MapFS{"index.html": {Data: []byte("<!doctype html><title>Notes</title>")}}
	srv := httptest.NewServer(app.routes(static))
	t.Cleanup(srv.Close)
	return &testServer{Server: srv, app: app, log: buf}
}

func (s *testServer) do(t *testing.T, method, path, body string, header ...string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, s.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i+1 < len(header); i += 2 {
		req.Header.Set(header[i], header[i+1])
	}
	res, err := s.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { res.Body.Close() })
	return res
}

func wantStatus(t *testing.T, res *http.Response, want int) string {
	t.Helper()
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		t.Fatalf("%s %s: status %d, want %d: %s", res.Request.Method, res.Request.URL.Path, res.StatusCode, want, b)
	}
	return string(b)
}

func decodeNote(t *testing.T, body string) Note {
	t.Helper()
	var n Note
	if err := json.Unmarshal([]byte(body), &n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestStaticFiles(t *testing.T) {
	s := newTestServer(t)
	res := s.do(t, "GET", "/", "")
	if body := wantStatus(t, res, http.StatusOK); !strings.Contains(body, "<title>Notes") {
		t.Errorf("body %q", body)
	}
	if cc := res.Header.Get("Cache-Control"); cc != "no-cache" {
		t.Errorf("Cache-Control %q", cc)
	}
}

func TestEmbeddedApp(t *testing.T) {
	for _, name := range []string{"index.html", "main.js", "style.css"} {
		if _, err := staticFiles.Open(name); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestNotesAPI(t *testing.T) {
	s := newTestServer(t)

	n := decodeNote(t, wantStatus(t, s.do(t, "POST", "/api/notes", `{"title":"hello"}`), http.StatusCreated))
	if n.Title != "hello" || n.ID == "" {
		t.Fatalf("created %+v", n)
	}
	wantStatus(t, s.do(t, "POST", "/api/notes", `{`), http.StatusBadRequest)
	wantStatus(t, s.do(t, "POST", "/api/notes", `{"color":"plaid"}`), http.StatusBadRequest)
	wantStatus(t, s.do(t, "POST", "/api/notes", `"`+strings.Repeat("x", maxRequestBytes)+`"`), http.StatusBadRequest)

	u := decodeNote(t, wantStatus(t, s.do(t, "PATCH", "/api/notes/"+n.ID, `{"body":"world"}`), http.StatusOK))
	if u.Title != "hello" || u.Body != "world" {
		t.Errorf("updated %+v", u)
	}
	wantStatus(t, s.do(t, "PATCH", "/api/notes/nope", `{}`), http.StatusNotFound)
	wantStatus(t, s.do(t, "PATCH", "/api/notes/"+n.ID, `[`), http.StatusBadRequest)

	var list []Note
	if err := json.Unmarshal([]byte(wantStatus(t, s.do(t, "GET", "/api/notes", ""), http.StatusOK)), &list); err != nil || len(list) != 1 {
		t.Fatalf("list %v, %v", list, err)
	}

	wantStatus(t, s.do(t, "DELETE", "/api/notes/"+n.ID, ""), http.StatusNoContent)
	wantStatus(t, s.do(t, "DELETE", "/api/notes/"+n.ID, ""), http.StatusNotFound)

	// Empty trash with and without trashed notes.
	wantStatus(t, s.do(t, "DELETE", "/api/trash", ""), http.StatusNoContent)
	wantStatus(t, s.do(t, "POST", "/api/notes", `{"trashed":true}`), http.StatusCreated)
	wantStatus(t, s.do(t, "DELETE", "/api/trash", ""), http.StatusNoContent)
	if l := s.app.store.List(); len(l) != 0 {
		t.Errorf("left %v", l)
	}
}

func TestStoreFailuresGive500(t *testing.T) {
	s := newTestServer(t)
	n := decodeNote(t, wantStatus(t, s.do(t, "POST", "/api/notes", `{"trashed":true}`), http.StatusCreated))
	readOnly(t, filepath.Dir(s.app.store.path))

	wantStatus(t, s.do(t, "POST", "/api/notes", `{}`), http.StatusInternalServerError)
	wantStatus(t, s.do(t, "PATCH", "/api/notes/"+n.ID, `{}`), http.StatusInternalServerError)
	wantStatus(t, s.do(t, "DELETE", "/api/notes/"+n.ID, ""), http.StatusInternalServerError)
	wantStatus(t, s.do(t, "DELETE", "/api/trash", ""), http.StatusInternalServerError)
	if !strings.Contains(s.log.String(), "error: ") {
		t.Errorf("not logged: %q", s.log.String())
	}
}

func TestCrossOriginWritesAreRefused(t *testing.T) {
	s := newTestServer(t)
	wantStatus(t, s.do(t, "POST", "/api/notes", `{}`, "Sec-Fetch-Site", "cross-site"), http.StatusForbidden)
	wantStatus(t, s.do(t, "POST", "/api/images", string(pngData), "Origin", "https://evil.example"), http.StatusForbidden)
	wantStatus(t, s.do(t, "POST", "/api/notes", `{}`, "Sec-Fetch-Site", "same-origin"), http.StatusCreated)
	// Reads stay open.
	wantStatus(t, s.do(t, "GET", "/api/notes", "", "Sec-Fetch-Site", "cross-site"), http.StatusOK)
}

func TestImagesAPI(t *testing.T) {
	s := newTestServer(t)
	body := wantStatus(t, s.do(t, "POST", "/api/images", string(pngData)), http.StatusCreated)
	var up struct{ ID string }
	if err := json.Unmarshal([]byte(body), &up); err != nil || !imageName.MatchString(up.ID) {
		t.Fatalf("upload %q, %v", body, err)
	}

	res := s.do(t, "GET", "/api/images/"+up.ID, "")
	if got := wantStatus(t, res, http.StatusOK); got != string(pngData) {
		t.Errorf("content %q", got)
	}
	for k, want := range map[string]string{
		"Content-Type":           "image/png",
		"Cache-Control":          "public, max-age=31536000, immutable",
		"X-Content-Type-Options": "nosniff",
	} {
		if got := res.Header.Get(k); got != want {
			t.Errorf("%s = %q, want %q", k, got, want)
		}
	}
	if res.Header.Get("Content-Security-Policy") == "" {
		t.Error("no CSP")
	}

	wantStatus(t, s.do(t, "GET", "/api/images/0123456789abcdef.png", ""), http.StatusNotFound)
	wantStatus(t, s.do(t, "GET", "/api/images/..%2f..%2fnotes.json", ""), http.StatusNotFound)
	wantStatus(t, s.do(t, "POST", "/api/images", "hello"), http.StatusBadRequest)
	big := string(pngData) + strings.Repeat("x", maxImageBytes)
	if msg := wantStatus(t, s.do(t, "POST", "/api/images", big), http.StatusRequestEntityTooLarge); !strings.Contains(msg, "25 MB") {
		t.Errorf("message %q", msg)
	}

	// A note keeps only images that exist.
	n := decodeNote(t, wantStatus(t, s.do(t, "POST", "/api/notes",
		`{"images":[{"id":"`+up.ID+`","width":4,"height":3},{"id":"0123456789abcdef.png"}]}`), http.StatusCreated))
	if len(n.Images) != 1 || n.Images[0] != (Image{ID: up.ID, Width: 4, Height: 3}) {
		t.Errorf("images %+v", n.Images)
	}

	s.app.images.Close()
	wantStatus(t, s.do(t, "POST", "/api/images", string(pngData)), http.StatusInternalServerError)
}

func TestOrigin(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("X-Client-ID", "abc")
	if origin(r) != "abc" {
		t.Error("short id dropped")
	}
	r.Header.Set("X-Client-ID", strings.Repeat("x", maxClientIDLen+1))
	if origin(r) != "" {
		t.Error("long id kept")
	}
}

// failWriter is a ResponseWriter whose body writes always fail.
type failWriter struct{ httptest.ResponseRecorder }

func (w *failWriter) Write([]byte) (int, error) { return 0, errors.New("client gone") }

func TestWriteJSONError(t *testing.T) {
	logger, buf := newLogger()
	a := &App{log: logger}
	a.writeJSON(&failWriter{*httptest.NewRecorder()}, http.StatusOK, map[string]int{"a": 1})
	if !strings.Contains(buf.String(), "write response: client gone") {
		t.Errorf("log %q", buf.String())
	}
}

func TestPublishMarshalError(t *testing.T) {
	logger, buf := newLogger()
	a := &App{log: logger, hub: NewHub()}
	ch := a.hub.Subscribe()
	// Years past 9999 cannot be written as JSON.
	a.publish(Event{Type: "upsert", Note: &Note{Created: time.Date(10000, 1, 1, 0, 0, 0, 0, time.UTC)}})
	if !strings.Contains(buf.String(), "marshal event") || len(ch) != 0 {
		t.Errorf("log %q, queued %d", buf.String(), len(ch))
	}
}

func TestHub(t *testing.T) {
	h := NewHub()
	slow := h.Subscribe()
	fast := h.Subscribe()
	for range hubBuffer {
		h.Broadcast([]byte("x"))
		<-fast
	}
	h.Broadcast([]byte("overflow"))
	if _, ok := h.subs[slow]; ok {
		t.Error("slow subscriber kept")
	}
	if got := <-fast; string(got) != "overflow" {
		t.Errorf("fast got %q", got)
	}
	// Unsubscribe after a drop must not close the channel twice.
	h.Unsubscribe(slow)
	h.Unsubscribe(fast)
	h.Unsubscribe(fast)
	if len(h.subs) != 0 {
		t.Errorf("%d left", len(h.subs))
	}
}

// readEvent returns the next "data:" payload from an event stream.
func readEvent(t *testing.T, r *bufio.Reader) Event {
	t.Helper()
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		if data, ok := strings.CutPrefix(line, "data: "); ok {
			var ev Event
			if err := json.Unmarshal([]byte(data), &ev); err != nil {
				t.Fatal(err)
			}
			return ev
		}
	}
}

func TestEvents(t *testing.T) {
	old := pingInterval
	pingInterval = 20 * time.Millisecond
	t.Cleanup(func() { pingInterval = old })

	s := newTestServer(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", s.URL+"/api/events", nil)
	res, err := s.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("Content-Type %q", ct)
	}
	r := bufio.NewReader(res.Body)
	if line, _ := r.ReadString('\n'); line != "retry: 2000\n" {
		t.Fatalf("first line %q", line)
	}
	// Wait for the stream to be registered before changing anything.
	for {
		s.app.hub.mu.Lock()
		n := len(s.app.hub.subs)
		s.app.hub.mu.Unlock()
		if n == 1 {
			break
		}
		time.Sleep(time.Millisecond)
	}

	created := decodeNote(t, wantStatus(t, s.do(t, "POST", "/api/notes", `{"title":"x"}`, "X-Client-ID", "tab1"), http.StatusCreated))
	if ev := readEvent(t, r); ev.Type != "upsert" || ev.Note.ID != created.ID || ev.Origin != "tab1" {
		t.Errorf("event %+v", ev)
	}
	wantStatus(t, s.do(t, "DELETE", "/api/notes/"+created.ID, ""), http.StatusNoContent)
	if ev := readEvent(t, r); ev.Type != "delete" || ev.IDs[0] != created.ID {
		t.Errorf("event %+v", ev)
	}
	// Pings arrive while idle.
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		if line == ": ping\n" {
			break
		}
	}
}

// blockingWriter lets the first write through, then signals and waits on
// every later write until released.
type blockingWriter struct {
	header  http.Header
	writes  int
	entered chan struct{}
	release chan struct{}
	fail    bool
}

func (w *blockingWriter) Header() http.Header { return w.header }
func (w *blockingWriter) WriteHeader(int)     {}
func (w *blockingWriter) Flush()              {}
func (w *blockingWriter) Write(p []byte) (int, error) {
	if w.fail {
		return 0, errors.New("gone")
	}
	w.writes++
	if w.writes > 1 {
		w.entered <- struct{}{}
		<-w.release
	}
	return len(p), nil
}

func TestEventsDroppedSubscriberEndsStream(t *testing.T) {
	a := &App{hub: NewHub(), log: discardLogger}
	w := &blockingWriter{header: http.Header{}, entered: make(chan struct{}), release: make(chan struct{})}
	done := make(chan struct{})
	go func() {
		a.events(w, httptest.NewRequest("GET", "/api/events", nil))
		close(done)
	}()
	for {
		a.hub.mu.Lock()
		n := len(a.hub.subs)
		a.hub.mu.Unlock()
		if n == 1 {
			break
		}
		time.Sleep(time.Millisecond)
	}
	a.hub.Broadcast([]byte("1"))
	<-w.entered // the stream is stuck writing message 1
	for range hubBuffer + 1 {
		a.hub.Broadcast([]byte("x"))
	}
	go func() {
		for range w.entered {
		}
	}()
	close(w.release)
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("stream did not end")
	}
}

func TestEventsWriteFailures(t *testing.T) {
	// The first write fails.
	a := &App{hub: NewHub(), log: discardLogger}
	a.events(&blockingWriter{header: http.Header{}, fail: true}, httptest.NewRequest("GET", "/", nil))

	// A writer that cannot flush ends the stream at once.
	rec := struct{ http.ResponseWriter }{httptest.NewRecorder()}
	a.events(rec, httptest.NewRequest("GET", "/", nil))

	// A later write fails: a message, then a ping.
	for _, ping := range []bool{false, true} {
		old := pingInterval
		if ping {
			pingInterval = time.Millisecond
		}
		w := &failAfterFirst{ResponseRecorder: httptest.NewRecorder()}
		done := make(chan struct{})
		go func() { a.events(w, httptest.NewRequest("GET", "/", nil)); close(done) }()
		if !ping {
			for {
				a.hub.mu.Lock()
				n := len(a.hub.subs)
				a.hub.mu.Unlock()
				if n == 1 {
					break
				}
				time.Sleep(time.Millisecond)
			}
			a.hub.Broadcast([]byte("m"))
		}
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("stream did not end")
		}
		pingInterval = old
	}
}

type failAfterFirst struct {
	*httptest.ResponseRecorder
	mu     sync.Mutex
	writes int
}

func (w *failAfterFirst) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.writes++
	if w.writes > 1 {
		return 0, errors.New("gone")
	}
	return w.ResponseRecorder.Write(p)
}

func TestDecodeLimit(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/", bytes.NewReader([]byte(`{"title":1}`)))
	var p NotePatch
	if decode(rec, req, &p) || rec.Code != http.StatusBadRequest {
		t.Errorf("decoded a bad type: %d", rec.Code)
	}
}

func TestCreateSentAgain(t *testing.T) {
	s := newTestServer(t)
	const id = "0123456789abcdef"
	create := func(title string) Note {
		res := s.do(t, "POST", "/api/notes", `{"id":"`+id+`","title":"`+title+`"}`)
		return decodeNote(t, wantStatus(t, res, http.StatusCreated))
	}
	first, second := create("a"), create("b")
	if first.ID != id || second.ID != id {
		t.Errorf("ids %q and %q, want %q", first.ID, second.ID, id)
	}
	if !second.Created.Equal(first.Created) || second.Rev <= first.Rev {
		t.Errorf("second create did not update the note: %+v, then %+v", first, second)
	}
	if list := s.app.store.List(); len(list) != 1 || list[0].Title != "b" {
		t.Errorf("notes = %+v", list)
	}

	for _, bad := range []string{"x", "../../etc/passwd", "0123456789ABCDEF", id + "0"} {
		wantStatus(t, s.do(t, "POST", "/api/notes", `{"id":"`+bad+`"}`), http.StatusBadRequest)
	}

	// An id in an update does not change which note is updated.
	res := s.do(t, "PATCH", "/api/notes/"+id, `{"id":"fedcba9876543210","title":"c"}`)
	if n := decodeNote(t, wantStatus(t, res, http.StatusOK)); n.ID != id {
		t.Errorf("update changed the id to %q", n.ID)
	}
}
