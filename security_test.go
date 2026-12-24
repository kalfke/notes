package main

import (
	"errors"
	"io/fs"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func TestCheckHost(t *testing.T) {
	s := newTestServer(t)
	for host, want := range map[string]int{
		"192.168.10.20:8088": http.StatusOK,
		"[fe80::1]:8088":     http.StatusOK,
		"localhost":          http.StatusOK,
		"raspberrypi:8088":   http.StatusOK,
		"RaspberryPi.local.": http.StatusOK,
		"evil.example":       http.StatusMisdirectedRequest,
		"evil.local.example": http.StatusMisdirectedRequest,
		"1.2.3.4.example":    http.StatusMisdirectedRequest,
	} {
		req, err := http.NewRequest("GET", s.URL+"/api/notes", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Host = host
		res, err := s.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != want {
			t.Errorf("%s: status %d, want %d", host, res.StatusCode, want)
		}
	}
}

func TestAllowedHosts(t *testing.T) {
	hosts := parseHosts(" Notes.Example.com, ,b.example:8088")
	if want := []string{"notes.example.com", "b.example"}; !reflect.DeepEqual(hosts, want) {
		t.Fatalf("hosts = %v, want %v", hosts, want)
	}
	s := newTestServer(t)
	s.app.hosts = hosts
	s.Config.Handler = s.app.routes(staticFiles)
	req, _ := http.NewRequest("GET", s.URL+"/", nil)
	req.Host = "notes.example.com"
	res, err := s.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	wantStatus(t, res, http.StatusOK)
}

func TestStaticHeaders(t *testing.T) {
	s := newTestServer(t)
	res := s.do(t, "GET", "/", "")
	wantStatus(t, res, http.StatusOK)
	for name, want := range map[string]string{
		"Content-Security-Policy": "frame-ancestors 'none'",
		"X-Content-Type-Options":  "nosniff",
		"X-Frame-Options":         "DENY",
	} {
		if got := res.Header.Get(name); !strings.Contains(got, want) {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
	etag := res.Header.Get("ETag")
	if etag == "" {
		t.Fatal("no ETag")
	}
	wantStatus(t, s.do(t, "GET", "/", "", "If-None-Match", etag), http.StatusNotModified)
}

type brokenFS struct{}

func (brokenFS) Open(string) (fs.File, error) { return nil, errors.New("broken") }

func TestTreeETagError(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Error("no panic")
		}
	}()
	treeETag(brokenFS{})
}
