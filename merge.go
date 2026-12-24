package main

import "slices"

// NoteBase holds the version of a note's content that a browser started its
// edit from. With it, the server can combine the edit with changes that other
// devices saved in the meantime, instead of overwriting them.
type NoteBase struct {
	Body  *string `json:"body"`
	Items *[]Item `json:"items"`
}

// mergeItems applies the changes between base and mine to current. A deletion
// loses against a change to the same item, so no text disappears unseen.
func mergeItems(base, mine, current []Item) []Item {
	baseByID, mineByID, curByID := itemsByID(base), itemsByID(mine), itemsByID(current)

	out := make([]Item, 0, len(mine))
	for _, m := range mine {
		b, inBase := baseByID[m.ID]
		c, inCur := curByID[m.ID]
		switch {
		case inBase && inCur:
			if m.Text == b.Text {
				m.Text = c.Text
			}
			if m.Done == b.Done {
				m.Done = c.Done
			}
		case inBase && m == b:
			continue // deleted on another device
		}
		out = append(out, m)
	}

	// Add what only the current version has, each after the item it follows.
	at := 0
	for _, c := range current {
		if _, ok := mineByID[c.ID]; ok {
			if i := slices.IndexFunc(out, func(it Item) bool { return it.ID == c.ID }); i >= 0 {
				at = i + 1
			}
			continue
		}
		if b, ok := baseByID[c.ID]; ok && b == c {
			continue // deleted in this edit
		}
		out = slices.Insert(out, at, c)
		at++
	}
	return out
}

func itemsByID(items []Item) map[string]Item {
	m := make(map[string]Item, len(items))
	for _, it := range items {
		m[it.ID] = it
	}
	return m
}

// mergeText applies the change between base and mine to current. Each side is
// seen as one changed region. If the regions overlap, mine wins.
func mergeText(base, mine, current string) string {
	if current == base || current == mine {
		return mine
	}
	if mine == base {
		return current
	}
	b, m, c := []rune(base), []rune(mine), []rune(current)
	mStart, mTail := changedRegion(b, m)
	cStart, cTail := changedRegion(b, c)
	mEnd, cEnd := len(b)-mTail, len(b)-cTail

	// Both only inserted text at the same place, such as the end of the note.
	if mStart == mEnd && cStart == cEnd && mStart == cStart {
		mNew, cNew := m[mStart:len(m)-mTail], c[cStart:len(c)-cTail]
		// One is a longer version of the other: this is a save sent again
		// because its first response was lost.
		n := min(len(mNew), len(cNew))
		if slices.Equal(mNew[:n], cNew[:n]) {
			return mine
		}
	}
	switch {
	case cEnd <= mStart:
		return string(c[:len(c)-cTail]) + string(b[cEnd:mStart]) + string(m[mStart:])
	case mEnd <= cStart:
		return string(m[:len(m)-mTail]) + string(b[mEnd:cStart]) + string(c[cStart:])
	default:
		return mine
	}
}

// changedRegion returns how many runes at the start and at the end of base
// are the same in changed. The two parts never overlap.
func changedRegion(base, changed []rune) (start, tail int) {
	n := min(len(base), len(changed))
	for start < n && base[start] == changed[start] {
		start++
	}
	for tail < n-start && base[len(base)-1-tail] == changed[len(changed)-1-tail] {
		tail++
	}
	return start, tail
}
