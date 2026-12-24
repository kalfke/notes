package main

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func allExist(string) (bool, error) { return true, nil }

func TestApply(t *testing.T) {
	now := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	tests := []struct {
		name    string
		start   Note
		patch   NotePatch
		want    func(t *testing.T, n Note)
		wantErr string
	}{
		{
			name:  "text fields",
			patch: NotePatch{Title: ptr("T"), Body: ptr("B"), Checklist: ptr(true), Color: ptr("red")},
			want: func(t *testing.T, n Note) {
				if n.Title != "T" || n.Body != "B" || !n.Checklist || n.Color != "red" || !n.Updated.Equal(now) {
					t.Errorf("got %+v", n)
				}
			},
		},
		{
			name:  "nil fields are left alone",
			start: Note{Title: "keep", Labels: []string{"a"}},
			patch: NotePatch{Body: ptr("x")},
			want: func(t *testing.T, n Note) {
				if n.Title != "keep" || len(n.Labels) != 1 {
					t.Errorf("got %+v", n)
				}
			},
		},
		{name: "title too long", patch: NotePatch{Title: ptr(strings.Repeat("é", maxTitleLen+1))}, wantErr: "title is too long"},
		{name: "body too long", patch: NotePatch{Body: ptr(strings.Repeat("x", maxBodyLen+1))}, wantErr: "note is too long"},
		{name: "unknown color", patch: NotePatch{Color: ptr("plaid")}, wantErr: "unknown color"},
		{name: "bad items", patch: NotePatch{Items: ptr(make([]Item, maxItems+1))}, wantErr: "too many checklist items"},
		{name: "bad labels", patch: NotePatch{Labels: ptr([]string{strings.Repeat("x", maxLabelLen+1)})}, wantErr: "label is too long"},
		{name: "bad images", patch: NotePatch{Images: ptr([]Image{{ID: "nope"}})}, wantErr: "invalid image id"},
		{
			name:  "items labels images",
			patch: NotePatch{Items: ptr([]Item{{ID: "a", Text: "x"}}), Labels: ptr([]string{"l"}), Images: ptr([]Image{{ID: "0123456789abcdef.png", Width: 2, Height: 3}})},
			want: func(t *testing.T, n Note) {
				if len(n.Items) != 1 || len(n.Labels) != 1 || len(n.Images) != 1 || n.Images[0].Width != 2 {
					t.Errorf("got %+v", n)
				}
			},
		},
		{
			name:  "archiving unpins",
			start: Note{Pinned: true},
			patch: NotePatch{Archived: ptr(true)},
			want: func(t *testing.T, n Note) {
				if !n.Archived || n.Pinned {
					t.Errorf("got %+v", n)
				}
			},
		},
		{
			name:  "unarchiving keeps pin state",
			start: Note{Archived: true},
			patch: NotePatch{Archived: ptr(false)},
			want: func(t *testing.T, n Note) {
				if n.Archived || n.Pinned {
					t.Errorf("got %+v", n)
				}
			},
		},
		{
			name:  "pinning unarchives",
			start: Note{Archived: true},
			patch: NotePatch{Pinned: ptr(true)},
			want: func(t *testing.T, n Note) {
				if n.Archived || !n.Pinned {
					t.Errorf("got %+v", n)
				}
			},
		},
		{
			name:  "unpinning",
			start: Note{Pinned: true},
			patch: NotePatch{Pinned: ptr(false)},
			want: func(t *testing.T, n Note) {
				if n.Pinned {
					t.Errorf("got %+v", n)
				}
			},
		},
		{
			name:  "trashing unpins and stamps",
			start: Note{Pinned: true},
			patch: NotePatch{Trashed: ptr(true)},
			want: func(t *testing.T, n Note) {
				if !n.Trashed || n.Pinned || n.TrashedAt == nil || !n.TrashedAt.Equal(now) {
					t.Errorf("got %+v", n)
				}
			},
		},
		{
			name:  "trashing again keeps the first time",
			start: Note{Trashed: true, TrashedAt: ptr(now.Add(-time.Hour))},
			patch: NotePatch{Trashed: ptr(true)},
			want: func(t *testing.T, n Note) {
				if !n.TrashedAt.Equal(now.Add(-time.Hour)) {
					t.Errorf("got %v", n.TrashedAt)
				}
			},
		},
		{
			name:  "restoring clears the time",
			start: Note{Trashed: true, TrashedAt: ptr(now)},
			patch: NotePatch{Trashed: ptr(false)},
			want: func(t *testing.T, n Note) {
				if n.Trashed || n.TrashedAt != nil {
					t.Errorf("got %+v", n)
				}
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			n := tt.start
			err := n.apply(tt.patch, now, allExist)
			if tt.wantErr != "" {
				if !isValidationError(err) || err.Error() != tt.wantErr {
					t.Fatalf("err = %v, want %q", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			tt.want(t, n)
		})
	}
}

func TestCleanItems(t *testing.T) {
	got, err := cleanItems([]Item{{ID: "keep", Text: "a"}, {Text: "b"}, {ID: strings.Repeat("x", 65), Text: "c", Done: true}})
	if err != nil {
		t.Fatal(err)
	}
	if got[0].ID != "keep" || got[1].ID == "" || len(got[2].ID) != 16 || !got[2].Done {
		t.Errorf("got %+v", got)
	}
	if _, err := cleanItems([]Item{{Text: strings.Repeat("x", maxItemLen+1)}}); err == nil || err.Error() != "checklist item is too long" {
		t.Errorf("err = %v", err)
	}
	if _, err := cleanItems(make([]Item, maxItems+1)); err == nil {
		t.Error("no error for too many items")
	}
}

func TestCleanLabels(t *testing.T) {
	got, err := cleanLabels([]string{"  a   b ", "", "a b", "c"})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{"a b", "c"}) {
		t.Errorf("got %q", got)
	}
	many := make([]string, maxLabels+1)
	for i := range many {
		many[i] = string(rune('A' + i))
	}
	if _, err := cleanLabels(many); err == nil || err.Error() != "too many labels" {
		t.Errorf("err = %v", err)
	}
	if _, err := cleanLabels([]string{strings.Repeat("x", maxLabelLen+1)}); err == nil {
		t.Error("no error for long label")
	}
}

func TestNewID(t *testing.T) {
	a, b := newID(), newID()
	if len(a) != 16 || a == b {
		t.Errorf("ids %q %q", a, b)
	}
}

func TestOpenStore(t *testing.T) {
	images := newImageStore(t)
	dir := t.TempDir()
	write := func(name, content string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}

	t.Run("missing file", func(t *testing.T) {
		s, err := OpenStore(filepath.Join(dir, "none.json"), images)
		if err != nil || len(s.List()) != 0 {
			t.Fatal(s, err)
		}
	})
	t.Run("blank file", func(t *testing.T) {
		s, err := OpenStore(write("blank.json", " \n"), images)
		if err != nil || len(s.List()) != 0 {
			t.Fatal(s, err)
		}
	})
	t.Run("bad json", func(t *testing.T) {
		if _, err := OpenStore(write("bad.json", "{"), images); err == nil || !strings.Contains(err.Error(), "parse") {
			t.Fatal(err)
		}
	})
	t.Run("unreadable", func(t *testing.T) {
		if _, err := OpenStore(dir, images); err == nil { // a directory
			t.Fatal("no error")
		}
	})
	t.Run("null entries are skipped", func(t *testing.T) {
		s, err := OpenStore(write("null.json", `[null, {"id":"a"}]`), images)
		if err != nil || len(s.List()) != 1 {
			t.Fatal(s, err)
		}
	})
	t.Run("old data gets empty lists", func(t *testing.T) {
		s, err := OpenStore(write("old.json", `[{"id":"a","title":"x"}]`), images)
		if err != nil {
			t.Fatal(err)
		}
		n := s.List()[0]
		if n.Items == nil || n.Labels == nil || n.Images == nil {
			t.Errorf("nil slices in %+v", n)
		}
	})
}

func TestStoreCRUD(t *testing.T) {
	s := newStore(t)
	a, err := s.Create(NotePatch{Title: ptr("a")})
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.Create(NotePatch{Title: ptr("b")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(NotePatch{Color: ptr("plaid")}); !isValidationError(err) {
		t.Fatalf("err = %v", err)
	}

	list := s.List()
	if len(list) != 2 {
		t.Fatalf("len = %d", len(list))
	}
	// Newest first; equal times fall back to the id.
	if list[0].Created.Before(list[1].Created) {
		t.Errorf("order %v", list)
	}

	u, err := s.Update(a.ID, NotePatch{Body: ptr("body")})
	if err != nil || u.Body != "body" || u.Title != "a" {
		t.Fatal(u, err)
	}
	if _, err := s.Update("nope", NotePatch{}); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v", err)
	}
	if _, err := s.Update(a.ID, NotePatch{Color: ptr("plaid")}); !isValidationError(err) {
		t.Errorf("err = %v", err)
	}

	// The data survives a reopen.
	s2, err := OpenStore(s.path, s.images)
	if err != nil || len(s2.List()) != 2 {
		t.Fatal(err)
	}

	if err := s.Delete(b.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(b.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v", err)
	}
}

func TestSortTieBreak(t *testing.T) {
	s := newStore(t)
	same := time.Now()
	s.notes["b"] = &Note{ID: "b", Created: same}
	s.notes["a"] = &Note{ID: "a", Created: same}
	if l := s.List(); l[0].ID != "a" || l[1].ID != "b" {
		t.Errorf("got %v %v", l[0].ID, l[1].ID)
	}
}

func TestStoreDropsMissingImages(t *testing.T) {
	s := newStore(t)
	have := saveImage(t, s.images, pngData)
	n, err := s.Create(NotePatch{Images: ptr([]Image{{ID: have, Width: 1, Height: 1}, {ID: "0123456789abcdef.png"}})})
	if err != nil {
		t.Fatal(err)
	}
	if len(n.Images) != 1 || n.Images[0].ID != have {
		t.Errorf("images = %+v", n.Images)
	}
}

func TestTrash(t *testing.T) {
	s := newStore(t)
	keep, _ := s.Create(NotePatch{Title: ptr("keep")})
	old, _ := s.Create(NotePatch{Trashed: ptr(true)})
	recent, _ := s.Create(NotePatch{Trashed: ptr(true)})
	s.notes[old.ID].TrashedAt = ptr(time.Now().Add(-48 * time.Hour))

	ids, err := s.PurgeTrash(time.Now().Add(-24 * time.Hour))
	if err != nil || !slices.Equal(ids, []string{old.ID}) {
		t.Fatalf("purge = %v, %v", ids, err)
	}
	ids, err = s.PurgeTrash(time.Now().Add(-24 * time.Hour))
	if err != nil || ids != nil {
		t.Fatalf("second purge = %v, %v", ids, err)
	}
	ids, err = s.EmptyTrash()
	if err != nil || !slices.Equal(ids, []string{recent.ID}) {
		t.Fatalf("empty = %v, %v", ids, err)
	}
	if l := s.List(); len(l) != 1 || l[0].ID != keep.ID {
		t.Errorf("left %v", l)
	}
}

// When the data file cannot be written, every change is rolled back.
func TestSaveFailureRollsBack(t *testing.T) {
	s := newStore(t)
	a, _ := s.Create(NotePatch{Title: ptr("a")})
	trashed, _ := s.Create(NotePatch{Trashed: ptr(true)})
	readOnly(t, filepath.Dir(s.path))

	if _, err := s.Create(NotePatch{Title: ptr("b")}); err == nil {
		t.Error("create: no error")
	}
	if _, err := s.Update(a.ID, NotePatch{Title: ptr("changed")}); err == nil {
		t.Error("update: no error")
	}
	if err := s.Delete(a.ID); err == nil {
		t.Error("delete: no error")
	}
	if _, err := s.EmptyTrash(); err == nil {
		t.Error("empty trash: no error")
	}
	l := s.List()
	if len(l) != 2 || s.notes[a.ID].Title != "a" || s.notes[trashed.ID] == nil {
		t.Errorf("state changed: %+v", l)
	}
}

func TestSaveRenameFailure(t *testing.T) {
	s := newStore(t)
	// Renaming a file over a non-empty directory fails.
	if err := os.MkdirAll(filepath.Join(s.path, "x"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(NotePatch{}); err == nil {
		t.Fatal("no error")
	}
	if tmp, _ := filepath.Glob(filepath.Join(filepath.Dir(s.path), ".notes-*.tmp")); len(tmp) != 0 {
		t.Errorf("temp files left: %v", tmp)
	}
}

func TestSweepImages(t *testing.T) {
	s := newStore(t)
	used := saveImage(t, s.images, pngData)
	unused := saveImage(t, s.images, pngData)
	age(t, s.images, used, 2*time.Hour)
	age(t, s.images, unused, 2*time.Hour)
	cutoff := time.Now().Add(-time.Hour)

	// No notes: nothing is deleted.
	if n, err := s.SweepImages(cutoff); n != 0 || err != nil {
		t.Fatalf("empty store swept %d, %v", n, err)
	}

	if _, err := s.Create(NotePatch{Images: ptr([]Image{{ID: used}}), Trashed: ptr(true)}); err != nil {
		t.Fatal(err)
	}
	if n, err := s.SweepImages(cutoff); n != 1 || err != nil {
		t.Fatalf("swept %d, %v", n, err)
	}
	if !fileExists(s.images, used) || fileExists(s.images, unused) {
		t.Error("wrong file removed")
	}
}

func TestRevGrows(t *testing.T) {
	s := newStore(t)
	n, err := s.Create(NotePatch{Title: ptr("a")})
	if err != nil || n.Rev != 1 {
		t.Fatalf("Create: rev %d, err %v; want rev 1", n.Rev, err)
	}
	n, err = s.Update(n.ID, NotePatch{Title: ptr("b")})
	if err != nil || n.Rev != 2 {
		t.Fatalf("Update: rev %d, err %v; want rev 2", n.Rev, err)
	}
}
