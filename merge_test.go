package main

import (
	"reflect"
	"testing"
)

func TestMergeItems(t *testing.T) {
	it := func(id string, done bool) Item { return Item{ID: id, Text: id, Done: done} }
	a, b, c := it("a", false), it("b", false), it("c", false)
	x, y := it("x", false), it("y", false)
	bText := Item{ID: "b", Text: "b2"}
	tests := []struct {
		name                      string
		base, mine, current, want []Item
	}{
		{"different ticks", []Item{a, b}, []Item{it("a", true), b}, []Item{a, it("b", true)}, []Item{it("a", true), it("b", true)}},
		{"tick and text of one item", []Item{b}, []Item{it("b", true)}, []Item{bText}, []Item{{ID: "b", Text: "b2", Done: true}}},
		{"both add", []Item{a}, []Item{a, x}, []Item{a, y}, []Item{a, y, x}},
		{"added in the middle and at the start", []Item{a, b}, []Item{a, b, x}, []Item{c, a, y, b}, []Item{c, a, y, b, x}},
		{"deleted there", []Item{a, b}, []Item{it("a", true), b}, []Item{a}, []Item{it("a", true)}},
		{"deleted here", []Item{a, b}, []Item{a}, []Item{it("a", true), b}, []Item{it("a", true)}},
		{"deleted there, changed here", []Item{a, b}, []Item{a, bText}, []Item{a}, []Item{a, bText}},
		{"deleted here, changed there", []Item{a, b}, []Item{a}, []Item{a, bText}, []Item{a, bText}},
		{"sent again", []Item{a}, []Item{a, x}, []Item{a, x}, []Item{a, x}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := mergeItems(tt.base, tt.mine, tt.current); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("got %v, want %v", got, tt.want)
			}
		})
	}
}

func TestMergeText(t *testing.T) {
	tests := []struct{ name, base, mine, current, want string }{
		{"no other change", "a", "b", "a", "b"},
		{"no own change", "a", "a", "b", "b"},
		{"same change", "a", "b", "b", "b"},
		{"start and end", "one two", "zero one two", "one two three", "zero one two three"},
		{"end and start", "one two", "one two three", "zero one two", "zero one two three"},
		{"both at the end", "é\n", "é\nmine", "é\ntheirs", "é\ntheirsmine"},
		{"sent again with more text", "a", "a bcd", "a bc", "a bcd"},
		{"same place: mine wins", "one two", "one 2", "one deux", "one 2"},
		{"delete all and append", "abc", "", "abcd", "d"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := mergeText(tt.base, tt.mine, tt.current); got != tt.want {
				t.Errorf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestUpdateMerges(t *testing.T) {
	s := newStore(t)
	update := func(id string, p NotePatch) Note {
		t.Helper()
		n, err := s.Update(id, p)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	base := []Item{{ID: "a", Text: "milk"}, {ID: "b", Text: "eggs"}}
	list, err := s.Create(NotePatch{Checklist: ptr(true), Items: &base})
	if err != nil {
		t.Fatal(err)
	}
	for i := range base {
		mine := []Item{base[0], base[1]}
		mine[i].Done = true
		list = update(list.ID, NotePatch{Items: &mine, Base: &NoteBase{Items: &base}})
	}
	if !list.Items[0].Done || !list.Items[1].Done {
		t.Errorf("a tick was lost: %v", list.Items)
	}

	text, err := s.Create(NotePatch{Body: ptr("b")})
	if err != nil {
		t.Fatal(err)
	}
	update(text.ID, NotePatch{Body: ptr("ab"), Base: &NoteBase{Body: ptr("b")}})
	if text = update(text.ID, NotePatch{Body: ptr("bc"), Base: &NoteBase{Body: ptr("b")}}); text.Body != "abc" {
		t.Errorf("body = %q", text.Body)
	}

	// An edit of content that the note no longer has changes nothing.
	if n := update(text.ID, NotePatch{Items: &base, Base: &NoteBase{Items: &base}}); len(n.Items) != 0 {
		t.Errorf("items in a text note: %v", n.Items)
	}
	if n := update(list.ID, NotePatch{Body: ptr("x"), Base: &NoteBase{Body: ptr("")}}); n.Body != "" {
		t.Errorf("body in a checklist: %q", n.Body)
	}
	// Switching to text replaces the content.
	n := update(list.ID, NotePatch{Checklist: ptr(false), Body: ptr("t"), Items: &[]Item{}, Base: &NoteBase{Items: &base}})
	if n.Body != "t" || len(n.Items) != 0 {
		t.Errorf("after the switch: %+v", n)
	}
}

func TestCleanItemsDuplicateIDs(t *testing.T) {
	got, err := cleanItems([]Item{{ID: "a"}, {ID: "a"}})
	if err != nil || got[0].ID != "a" || got[1].ID == "a" {
		t.Errorf("got %v, %v", got, err)
	}
}
