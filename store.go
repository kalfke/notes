package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Item is one line of a checklist note.
type Item struct {
	ID   string `json:"id"`
	Text string `json:"text"`
	Done bool   `json:"done"`
}

// Note is a single note. Checklist notes keep their content in Items and
// leave Body empty.
type Note struct {
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	Body      string     `json:"body"`
	Checklist bool       `json:"checklist"`
	Items     []Item     `json:"items"`
	Images    []Image    `json:"images"`
	Color     string     `json:"color"`
	Labels    []string   `json:"labels"`
	Pinned    bool       `json:"pinned"`
	Archived  bool       `json:"archived"`
	Trashed   bool       `json:"trashed"`
	TrashedAt *time.Time `json:"trashedAt,omitempty"`
	Created   time.Time  `json:"created"`
	Updated   time.Time  `json:"updated"`
	// Rev grows by one with every change, so a browser can tell which of two
	// versions is newer. Timestamps cannot do that: the clock may be set back.
	Rev int64 `json:"rev"`
}

// NotePatch carries the fields a client wants to change. Nil fields are left
// alone, so two devices changing different fields don't overwrite each other.
type NotePatch struct {
	// ID is only used to create a note. The browser picks it, so a create that
	// is sent again because the response was lost does not make a second note.
	ID        string    `json:"id"`
	Title     *string   `json:"title"`
	Body      *string   `json:"body"`
	Checklist *bool     `json:"checklist"`
	Items     *[]Item   `json:"items"`
	Images    *[]Image  `json:"images"`
	Color     *string   `json:"color"`
	Labels    *[]string `json:"labels"`
	Pinned    *bool     `json:"pinned"`
	Archived  *bool     `json:"archived"`
	Trashed   *bool     `json:"trashed"`
	// Base is optional. Without it, Body and Items replace the stored ones.
	Base *NoteBase `json:"base"`
}

var validColors = []string{"", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "gray"}

const (
	maxTitleLen = 1_000
	maxBodyLen  = 1 << 20
	maxItems    = 2_000
	maxItemLen  = 10_000
	maxLabels   = 50
	maxLabelLen = 50
)

var ErrNotFound = errors.New("note not found")

// ValidationError reports a patch the server refuses to apply.
type ValidationError string

func (e ValidationError) Error() string { return string(e) }

// apply mutates n according to p. exists reports whether an image file is
// present. On error n may be partly modified, so callers apply patches to a
// copy.
func (n *Note) apply(p NotePatch, now time.Time, exists func(string) (bool, error)) error {
	p = p.rebase(n)
	if p.Title != nil {
		if utf8.RuneCountInString(*p.Title) > maxTitleLen {
			return ValidationError("title is too long")
		}
		n.Title = *p.Title
	}
	if p.Body != nil {
		if len(*p.Body) > maxBodyLen {
			return ValidationError("note is too long")
		}
		n.Body = *p.Body
	}
	if p.Checklist != nil {
		n.Checklist = *p.Checklist
	}
	if p.Items != nil {
		items, err := cleanItems(*p.Items)
		if err != nil {
			return err
		}
		n.Items = items
	}
	if p.Images != nil {
		images, err := cleanImages(*p.Images, exists)
		if err != nil {
			return err
		}
		n.Images = images
	}
	if p.Color != nil {
		if !slices.Contains(validColors, *p.Color) {
			return ValidationError("unknown color")
		}
		n.Color = *p.Color
	}
	if p.Labels != nil {
		labels, err := cleanLabels(*p.Labels)
		if err != nil {
			return err
		}
		n.Labels = labels
	}
	// Archiving or trashing unpins; pinning unarchives.
	if p.Archived != nil {
		n.Archived = *p.Archived
		if n.Archived {
			n.Pinned = false
		}
	}
	if p.Pinned != nil {
		n.Pinned = *p.Pinned
		if n.Pinned {
			n.Archived = false
		}
	}
	if p.Trashed != nil && *p.Trashed != n.Trashed {
		n.Trashed = *p.Trashed
		if n.Trashed {
			t := now
			n.TrashedAt = &t
			n.Pinned = false
		} else {
			n.TrashedAt = nil
		}
	}
	n.Updated = now
	n.Rev++
	return nil
}

// rebase returns p with Body and Items merged into the current content of n.
// Switching between text and checklist replaces the content as a whole.
func (p NotePatch) rebase(n *Note) NotePatch {
	if p.Base == nil || p.Checklist != nil {
		return p
	}
	// If another device switched the note between text and checklist, this edit
	// is for content that the note no longer has.
	if p.Body != nil && p.Base.Body != nil {
		if n.Checklist {
			p.Body = nil
		} else {
			body := mergeText(*p.Base.Body, *p.Body, n.Body)
			p.Body = &body
		}
	}
	if p.Items != nil && p.Base.Items != nil {
		if !n.Checklist {
			p.Items = nil
		} else {
			items := mergeItems(*p.Base.Items, *p.Items, n.Items)
			p.Items = &items
		}
	}
	return p
}

func cleanItems(in []Item) ([]Item, error) {
	if len(in) > maxItems {
		return nil, ValidationError("too many checklist items")
	}
	out := make([]Item, 0, len(in))
	seen := make(map[string]bool, len(in))
	for _, it := range in {
		if utf8.RuneCountInString(it.Text) > maxItemLen {
			return nil, ValidationError("checklist item is too long")
		}
		if it.ID == "" || len(it.ID) > 64 || seen[it.ID] {
			it.ID = newID()
		}
		seen[it.ID] = true
		out = append(out, it)
	}
	return out, nil
}

func cleanLabels(in []string) ([]string, error) {
	out := make([]string, 0, len(in))
	for _, l := range in {
		l = strings.Join(strings.Fields(l), " ")
		if l == "" || slices.Contains(out, l) {
			continue
		}
		if utf8.RuneCountInString(l) > maxLabelLen {
			return nil, ValidationError("label is too long")
		}
		out = append(out, l)
	}
	if len(out) > maxLabels {
		return nil, ValidationError("too many labels")
	}
	return out, nil
}

// noteID matches the ids newID makes.
var noteID = regexp.MustCompile(`^[0-9a-f]{16}$`)

func newID() string {
	b := make([]byte, 8)
	rand.Read(b) // never returns an error; it crashes the program instead
	return hex.EncodeToString(b)
}

// Store holds all notes in memory and writes the whole set to a JSON file on
// every change. That is plenty for a personal scratchpad.
//
// Slices inside stored notes are never modified in place, only replaced, so
// returned copies can share them safely.
type Store struct {
	mu     sync.RWMutex
	path   string
	images *ImageStore
	notes  map[string]*Note
}

func OpenStore(path string, images *ImageStore) (*Store, error) {
	s := &Store{path: path, images: images, notes: map[string]*Note{}}
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(b)) == 0 {
		return s, nil
	}
	var list []*Note
	if err := json.Unmarshal(b, &list); err != nil {
		return nil, fmt.Errorf("parse %s: %w", path, err)
	}
	for _, n := range list {
		if n == nil {
			continue // a "null" entry, from a file edited by hand
		}
		if n.Items == nil {
			n.Items = []Item{}
		}
		if n.Labels == nil {
			n.Labels = []string{}
		}
		if n.Images == nil {
			n.Images = []Image{}
		}
		s.notes[n.ID] = n
	}
	return s, nil
}

// List returns every note, newest first.
func (s *Store) List() []Note {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.sorted()
}

func (s *Store) sorted() []Note {
	list := make([]Note, 0, len(s.notes))
	for _, n := range s.notes {
		list = append(list, *n)
	}
	slices.SortFunc(list, func(a, b Note) int {
		if c := b.Created.Compare(a.Created); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})
	return list
}

// SweepImages deletes image files that no note uses, trashed notes included.
// It holds the write lock, so no note can start to use an image while the
// image is deleted.
func (s *Store) SweepImages(cutoff time.Time) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	// With no notes at all, the data file is most likely new or the wrong
	// one; deleting every image then would be a disaster.
	if len(s.notes) == 0 {
		return 0, nil
	}
	refs := map[string]bool{}
	for _, n := range s.notes {
		for _, img := range n.Images {
			refs[img.ID] = true
		}
	}
	return s.images.Sweep(refs, cutoff)
}

// Create adds a note. If p.ID names a note that exists, the browser is sending
// a create again, so that note is updated instead.
func (s *Store) Create(p NotePatch) (Note, error) {
	id := p.ID
	if id == "" {
		id = newID()
	} else if !noteID.MatchString(id) {
		return Note{}, ValidationError("invalid note id")
	}
	now := time.Now().UTC()
	n := &Note{ID: id, Created: now, Items: []Item{}, Images: []Image{}, Labels: []string{}}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.notes[id]; ok {
		return s.update(id, p)
	}
	if err := n.apply(p, now, s.images.Exists); err != nil {
		return Note{}, err
	}
	s.notes[n.ID] = n
	if err := s.save(); err != nil {
		delete(s.notes, n.ID)
		return Note{}, err
	}
	return *n, nil
}

func (s *Store) Update(id string, p NotePatch) (Note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.update(id, p)
}

// update changes one note. Callers hold s.mu.
func (s *Store) update(id string, p NotePatch) (Note, error) {
	old, ok := s.notes[id]
	if !ok {
		return Note{}, ErrNotFound
	}
	n := *old
	if err := n.apply(p, time.Now().UTC(), s.images.Exists); err != nil {
		return Note{}, err
	}
	s.notes[id] = &n
	if err := s.save(); err != nil {
		s.notes[id] = old
		return Note{}, err
	}
	return n, nil
}

func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	old, ok := s.notes[id]
	if !ok {
		return ErrNotFound
	}
	delete(s.notes, id)
	if err := s.save(); err != nil {
		s.notes[id] = old
		return err
	}
	return nil
}

// EmptyTrash permanently deletes every trashed note and returns their IDs.
func (s *Store) EmptyTrash() ([]string, error) {
	return s.deleteWhere(func(n *Note) bool { return n.Trashed })
}

// PurgeTrash permanently deletes notes trashed before the given time.
func (s *Store) PurgeTrash(before time.Time) ([]string, error) {
	return s.deleteWhere(func(n *Note) bool {
		return n.Trashed && n.TrashedAt != nil && n.TrashedAt.Before(before)
	})
}

func (s *Store) deleteWhere(match func(*Note) bool) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	removed := map[string]*Note{}
	for id, n := range s.notes {
		if match(n) {
			removed[id] = n
			delete(s.notes, id)
		}
	}
	if len(removed) == 0 {
		return nil, nil
	}
	if err := s.save(); err != nil {
		for id, n := range removed {
			s.notes[id] = n
		}
		return nil, err
	}
	ids := make([]string, 0, len(removed))
	for id := range removed {
		ids = append(ids, id)
	}
	return ids, nil
}

// save writes all notes to a temp file and renames it over the data file, so
// a crash mid-write never leaves a truncated file behind. Callers hold s.mu.
func (s *Store) save() error {
	b, err := json.MarshalIndent(s.sorted(), "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(s.path), ".notes-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, s.path)
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	if dir, err := os.Open(filepath.Dir(s.path)); err == nil {
		syncDir(dir)
	}
	return nil
}

// syncDir makes a rename in dir survive a power loss, and closes dir. The new
// file is already in place and some file systems cannot sync a directory, so
// an error here does not make the save fail.
func syncDir(dir *os.File) {
	dir.Sync()
	dir.Close()
}
