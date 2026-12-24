package main

import (
	"bytes"
	"io"
	"log"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

// Minimal file headers that http.DetectContentType recognises.
var (
	pngData  = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	jpegData = []byte("\xff\xd8\xff\xe0\x00\x10JFIF\x00")
	gifData  = []byte("GIF89a\x01\x00\x01\x00")
	webpData = []byte("RIFF\x24\x00\x00\x00WEBPVP8 ")
)

func ptr[T any](v T) *T { return &v }

// skipIfRoot skips tests that rely on file permissions, which root ignores.
func skipIfRoot(t *testing.T) {
	t.Helper()
	if os.Geteuid() == 0 {
		t.Skip("file permissions do not apply to root")
	}
}

// readOnly makes dir unwritable for the rest of the test.
func readOnly(t *testing.T, dir string) {
	t.Helper()
	skipIfRoot(t)
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(dir, 0o755) })
}

func newImageStore(t *testing.T) *ImageStore {
	t.Helper()
	s, err := OpenImageStore(filepath.Join(t.TempDir(), "images"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func newStore(t *testing.T) *Store {
	t.Helper()
	s, err := OpenStore(filepath.Join(t.TempDir(), "notes.json"), newImageStore(t))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func saveImage(t *testing.T, s *ImageStore, data []byte) string {
	t.Helper()
	name, err := s.Save(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return name
}

// age sets a file's modification time to d ago.
func age(t *testing.T, s *ImageStore, name string, d time.Duration) {
	t.Helper()
	old := time.Now().Add(-d)
	if err := s.root.Chtimes(name, old, old); err != nil {
		t.Fatal(err)
	}
}

// syncBuffer is a log destination that is safe for concurrent writes.
type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func newLogger() (*log.Logger, *syncBuffer) {
	buf := &syncBuffer{}
	return log.New(buf, "", 0), buf
}

var discardLogger = log.New(io.Discard, "", 0)

func fileExists(s *ImageStore, name string) bool {
	ok, _ := s.Exists(name)
	return ok
}
