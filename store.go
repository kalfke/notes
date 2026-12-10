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
	Color     string     `json:"color"`
	Labels    []string   `json:"labels"`
	Pinned    bool       `json:"pinned"`
	Archived  bool       `json:"archived"`
	Trashed   bool       `json:"trashed"`
	TrashedAt *time.Time `json:"trashedAt,omitempty"`
	Created   time.Time  `json:"created"`
	Updated   time.Time  `json:"updated"`
}

// NotePatch carries the fields a client wants to change. Nil fields are left
// alone, so two devices changing different fields don't overwrite each other.
type NotePatch struct {
	Title     *string   `json:"title"`
	Body      *string   `json:"body"`
	Checklist *bool     `json:"checklist"`
	Items     *[]Item   `json:"items"`
	Color     *string   `json:"color"`
	Labels    *[]string `json:"labels"`
	Pinned    *bool     `json:"pinned"`
	Archived  *bool     `json:"archived"`
	Trashed   *bool     `json:"trashed"`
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

// apply mutates n according to p. On error n may be partly modified, so
// callers apply patches to a copy.
func (n *Note) apply(p NotePatch, now time.Time) error {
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
	return nil
}

func cleanItems(in []Item) ([]Item, error) {
	if len(in) > maxItems {
		return nil, ValidationError("too many checklist items")
	}
	out := make([]Item, 0, len(in))
	for _, it := range in {
		if utf8.RuneCountInString(it.Text) > maxItemLen {
			return nil, ValidationError("checklist item is too long")
		}
		if it.ID == "" || len(it.ID) > 64 {
			it.ID = newID()
		}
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

func newID() string {
	b := make([]byte, 8)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// Store holds all notes in memory and writes the whole set to a JSON file on
// every change. That is plenty for a personal scratchpad.
//
// Slices inside stored notes are never modified in place, only replaced, so
// returned copies can share them safely.
type Store struct {
	mu    sync.RWMutex
	path  string
	notes map[string]*Note
}

func OpenStore(path string) (*Store, error) {
	s := &Store{path: path, notes: map[string]*Note{}}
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
		if n.Items == nil {
			n.Items = []Item{}
		}
		if n.Labels == nil {
			n.Labels = []string{}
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

func (s *Store) Create(p NotePatch) (Note, error) {
	now := time.Now().UTC()
	n := &Note{ID: newID(), Created: now, Items: []Item{}, Labels: []string{}}
	if err := n.apply(p, now); err != nil {
		return Note{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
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
	old, ok := s.notes[id]
	if !ok {
		return Note{}, ErrNotFound
	}
	n := *old
	if err := n.apply(p, time.Now().UTC()); err != nil {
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
	}
	return err
}
