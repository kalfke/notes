package main

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"
)

func TestOpenImageStoreErrors(t *testing.T) {
	file := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenImageStore(filepath.Join(file, "images")); err == nil {
		t.Error("no error for a path under a file")
	}

	skipIfRoot(t)
	locked := filepath.Join(t.TempDir(), "locked")
	if err := os.Mkdir(locked, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(locked, 0o755) })
	if _, err := OpenImageStore(locked); err == nil {
		t.Error("no error for an unreadable directory")
	}
}

func TestSave(t *testing.T) {
	s := newImageStore(t)
	for _, tt := range []struct {
		data []byte
		ext  string
	}{{pngData, ".png"}, {jpegData, ".jpg"}, {gifData, ".gif"}, {webpData, ".webp"}} {
		big := append(append([]byte{}, tt.data...), bytes.Repeat([]byte{0}, 4096)...)
		name := saveImage(t, s, big)
		if !strings.HasSuffix(name, tt.ext) || !imageName.MatchString(name) {
			t.Errorf("name %q, want %s", name, tt.ext)
		}
		f, err := s.Open(name)
		if err != nil {
			t.Fatal(err)
		}
		got, _ := io.ReadAll(f)
		f.Close()
		if !bytes.Equal(got, big) {
			t.Errorf("%s: content changed", name)
		}
	}

	for _, bad := range []string{"", "hello", "<svg xmlns='http://www.w3.org/2000/svg'/>"} {
		if _, err := s.Save(strings.NewReader(bad)); !errors.Is(err, ErrBadImage) {
			t.Errorf("Save(%q) err = %v", bad, err)
		}
	}
}

func TestSaveReadErrors(t *testing.T) {
	s := newImageStore(t)
	boom := errors.New("boom")
	// The error comes while the type is sniffed.
	if _, err := s.Save(iotest.ErrReader(boom)); !errors.Is(err, boom) {
		t.Errorf("err = %v", err)
	}
	// The error comes after the type is known: no file may be left behind.
	r := io.MultiReader(bytes.NewReader(append(pngData, make([]byte, sniffLen)...)), iotest.ErrReader(boom))
	if _, err := s.Save(r); !errors.Is(err, boom) {
		t.Errorf("err = %v", err)
	}
	if entries, _ := os.ReadDir(s.root.Name()); len(entries) != 0 {
		t.Errorf("left %d file(s)", len(entries))
	}
}

func TestSaveCreateError(t *testing.T) {
	s := newImageStore(t)
	readOnly(t, s.root.Name())
	if _, err := s.Save(bytes.NewReader(pngData)); err == nil {
		t.Error("no error")
	}
}

func TestOpenAndExists(t *testing.T) {
	s := newImageStore(t)
	name := saveImage(t, s, pngData)
	if ok, err := s.Exists(name); !ok || err != nil {
		t.Error("saved image does not exist")
	}
	for _, bad := range []string{"0123456789abcdef.png", "../x", "x.png", ""} {
		if ok, _ := s.Exists(bad); ok {
			t.Errorf("Exists(%q)", bad)
		}
	}
	if _, err := s.Open("../notes.json"); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("err = %v", err)
	}
}

func TestSweep(t *testing.T) {
	s := newImageStore(t)
	keep := saveImage(t, s, pngData)
	drop := saveImage(t, s, pngData)
	fresh := saveImage(t, s, pngData)
	tmp := tempPrefix + "x.tmp"
	other := "notes.txt"
	for _, n := range []string{tmp, other} {
		f, err := s.root.Create(n)
		if err != nil {
			t.Fatal(err)
		}
		f.Close()
	}
	if err := s.root.Mkdir("0123456789abcdef.png", 0o755); err != nil { // a directory with an image name
		t.Fatal(err)
	}
	for _, n := range []string{keep, drop, tmp, other} {
		age(t, s, n, 2*time.Hour)
	}

	n, err := s.Sweep(map[string]bool{keep: true}, time.Now().Add(-time.Hour))
	if err != nil || n != 2 {
		t.Fatalf("swept %d, %v", n, err)
	}
	for name, want := range map[string]bool{keep: true, drop: false, fresh: true, tmp: false, other: true, "0123456789abcdef.png": true} {
		if _, err := s.root.Stat(name); (err == nil) != want {
			t.Errorf("%s exists = %v, want %v", name, err == nil, want)
		}
	}
}

func TestSweepErrors(t *testing.T) {
	s := newImageStore(t)
	name := saveImage(t, s, pngData)
	age(t, s, name, 2*time.Hour)
	readOnly(t, s.root.Name())
	if n, err := s.Sweep(nil, time.Now()); n != 0 || err == nil {
		t.Errorf("read-only dir: %d, %v", n, err)
	}

	s.Close()
	if _, err := s.Sweep(nil, time.Now()); err == nil {
		t.Error("closed store: no error")
	}
}

func TestCleanImages(t *testing.T) {
	a, b := "0123456789abcdef.png", "fedcba9876543210.jpg"
	missing := "aaaaaaaaaaaaaaaa.gif"
	exists := func(n string) (bool, error) { return n != missing, nil }
	got, err := cleanImages([]Image{
		{ID: a, Width: 10, Height: 20},
		{ID: a, Width: 1, Height: 1}, // duplicate
		{ID: missing},
		{ID: b, Width: -1, Height: 5},
		{ID: "fedcba9876543211.png", Width: 5, Height: maxImageDim + 1},
	}, exists)
	if err != nil {
		t.Fatal(err)
	}
	want := []Image{{ID: a, Width: 10, Height: 20}, {ID: b}, {ID: "fedcba9876543211.png"}}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("[%d] = %+v, want %+v", i, got[i], want[i])
		}
	}
	if _, err := cleanImages(make([]Image, maxImages+1), exists); err == nil || err.Error() != "too many images" {
		t.Errorf("err = %v", err)
	}
	if _, err := cleanImages([]Image{{ID: "../../etc/passwd"}}, exists); err == nil {
		t.Error("no error for a path")
	}
}

// A disk error must not look like a missing file, or the picture is removed
// from the note and later deleted.
func TestExistsDiskError(t *testing.T) {
	s := newStore(t)
	name := saveImage(t, s.images, pngData)
	n, err := s.Create(NotePatch{Images: &[]Image{{ID: name}}})
	if err != nil {
		t.Fatal(err)
	}
	s.images.Close()
	if _, err := s.images.Exists(name); err == nil {
		t.Error("no error from Exists")
	}
	if _, err := s.Update(n.ID, NotePatch{Images: &[]Image{{ID: name}}}); err == nil {
		t.Error("no error from Update")
	}
	if got := s.List()[0].Images; len(got) != 1 {
		t.Errorf("images = %v", got)
	}
}
