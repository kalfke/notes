package main

import (
	"context"
	"flag"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestRunArgs(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "file")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name string
		args []string
		want string
	}{
		{"help", []string{"-h"}, flag.ErrHelp.Error()},
		{"unknown flag", []string{"-nope"}, "flag provided but not defined"},
		{"extra args", []string{"extra"}, "unexpected arguments: extra"},
		{"bad image dir", []string{"-data", filepath.Join(dir, "n.json"), "-images", filepath.Join(file, "x")}, "not a directory"},
		{"bad data file", []string{"-data", dir}, "is a directory"},
		{"bad address", []string{"-data", filepath.Join(dir, "n.json"), "-addr", "nope:nope"}, "nope"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := run(t.Context(), tt.args, io.Discard)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Errorf("err = %v, want %q", err, tt.want)
			}
		})
	}
}

func TestRunServesUntilCancelled(t *testing.T) {
	dir := t.TempDir()
	data := filepath.Join(dir, "notes.json")
	out := &syncBuffer{}
	ctx, cancel := context.WithCancel(context.Background())
	errc := make(chan error, 1)
	go func() { errc <- run(ctx, []string{"-addr", "127.0.0.1:0", "-data", data}, out) }()

	var url string
	re := regexp.MustCompile(`listening on (http://\S+)`)
	for deadline := time.Now().Add(5 * time.Second); url == ""; {
		if time.Now().After(deadline) {
			t.Fatalf("no address in log: %q", out.String())
		}
		if m := re.FindStringSubmatch(out.String()); m != nil {
			url = m[1]
		}
		time.Sleep(5 * time.Millisecond)
	}
	if !strings.Contains(out.String(), filepath.Join(dir, "notes-images")) {
		t.Errorf("image dir not logged: %q", out.String())
	}

	for _, path := range []string{"/", "/main.js", "/api/notes"} {
		res, err := http.Get(url + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Errorf("GET %s: %d", path, res.StatusCode)
		}
	}

	// A connection that never sends a request, like a browser's spare one,
	// must not hold up the shutdown for long.
	spare, err := net.Dial("tcp", strings.TrimPrefix(url, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer spare.Close()
	old := shutdownTimeout
	shutdownTimeout = 50 * time.Millisecond
	t.Cleanup(func() { shutdownTimeout = old })

	cancel()
	select {
	case err := <-errc:
		if err != nil {
			t.Errorf("run: %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("run did not return")
	}
	if !strings.Contains(out.String(), "closing remaining connections") {
		t.Errorf("log %q", out.String())
	}
}

func TestDefaultImageDir(t *testing.T) {
	for in, want := range map[string]string{
		"notes.json":            "notes-images",
		"/data/notes.json":      "/data/notes-images",
		"/var/lib/x/other.json": "/var/lib/x/other-images",
		"plain":                 "plain-images",
	} {
		if got := defaultImageDir(in); got != want {
			t.Errorf("defaultImageDir(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestLogURLs(t *testing.T) {
	for addr, want := range map[string]string{
		"no-port":        "listening on no-port",
		"127.0.0.1:8080": "listening on http://127.0.0.1:8080",
		"[::]:8080":      "listening on http://localhost:8080",
		"0.0.0.0:8080":   "listening on http://localhost:8080",
	} {
		logger, buf := newLogger()
		logURLs(logger, addr)
		if !strings.Contains(buf.String(), want) {
			t.Errorf("%s: log %q, want %q", addr, buf.String(), want)
		}
	}
}

func newMaintApp(t *testing.T) (*App, *syncBuffer) {
	t.Helper()
	store := newStore(t)
	logger, buf := newLogger()
	return &App{store: store, images: store.images, hub: NewHub(), log: logger}, buf
}

func TestMaintainLoop(t *testing.T) {
	a, buf := newMaintApp(t)
	keep, _ := a.store.Create(NotePatch{Title: ptr("keep")})
	old, _ := a.store.Create(NotePatch{Trashed: ptr(true)})
	a.store.notes[old.ID].TrashedAt = ptr(time.Now().Add(-trashRetention - time.Hour))
	unused := saveImage(t, a.images, pngData)
	age(t, a.images, unused, 2*imageGraceTime)
	events := a.hub.Subscribe()

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { a.maintainLoop(ctx, 10*time.Millisecond); close(done) }()

	// The trash is purged at once; images only on the first tick.
	if msg := <-events; !strings.Contains(string(msg), old.ID) {
		t.Errorf("event %s", msg)
	}
	for deadline := time.Now().Add(5 * time.Second); fileExists(a.images, unused); {
		if time.Now().After(deadline) {
			t.Fatal("unused image not swept")
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-done
	if l := a.store.List(); len(l) != 1 || l[0].ID != keep.ID {
		t.Errorf("notes %v", l)
	}
	for _, want := range []string{"purged 1 note(s)", "removed 1 unused image(s)"} {
		if !strings.Contains(buf.String(), want) {
			t.Errorf("log %q lacks %q", buf.String(), want)
		}
	}
}

func TestMaintenanceErrorsAreLogged(t *testing.T) {
	a, buf := newMaintApp(t)
	old, _ := a.store.Create(NotePatch{Trashed: ptr(true)})
	a.store.notes[old.ID].TrashedAt = ptr(time.Now().Add(-trashRetention - time.Hour))
	readOnly(t, filepath.Dir(a.store.path))
	a.purgeTrash(time.Now())

	a.images.Close()
	a.sweepImages(time.Now())

	for _, want := range []string{"purge trash: ", "sweep images: "} {
		if !strings.Contains(buf.String(), want) {
			t.Errorf("log %q lacks %q", buf.String(), want)
		}
	}
}

func TestMaintenanceQuiet(t *testing.T) {
	a, buf := newMaintApp(t)
	a.store.Create(NotePatch{})
	a.purgeTrash(time.Now())
	a.sweepImages(time.Now())
	if buf.String() != "" {
		t.Errorf("log %q", buf.String())
	}
}

// Both ways to deploy must use the same volume, or changing from one to the
// other seems to lose every note.
func TestDeploysShareVolume(t *testing.T) {
	for file, want := range map[string]string{
		"compose.yaml": `(?m)^volumes:\n  notes-data:\n(?:    #.*\n)*    name: notes-data$`,
		"Makefile":     `-v notes-data:/data `,
	} {
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if !regexp.MustCompile(want).Match(b) {
			t.Errorf("%s does not use the volume notes-data", file)
		}
	}
}
