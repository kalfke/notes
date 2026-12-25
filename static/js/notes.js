// Pure note logic: no DOM and no network, so it is easy to test.

export const COLORS = [
  { id: '', name: 'Default' },
  { id: 'red', name: 'Coral' },
  { id: 'orange', name: 'Peach' },
  { id: 'yellow', name: 'Sand' },
  { id: 'green', name: 'Mint' },
  { id: 'teal', name: 'Sage' },
  { id: 'blue', name: 'Fog' },
  { id: 'purple', name: 'Dusk' },
  { id: 'pink', name: 'Blossom' },
  { id: 'brown', name: 'Clay' },
  { id: 'gray', name: 'Chalk' },
];

// Fields sent when a new note is first saved.
export const FIELDS = ['title', 'body', 'checklist', 'items', 'images', 'color', 'labels', 'pinned', 'archived', 'trashed'];

export function rid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

// noteId makes an id in the server's format: 16 hex digits.
export const noteId = () =>
  [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const clone = (o) => structuredClone(o);

const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });

export function newNote(fields = {}) {
  return {
    id: null, title: '', body: '', checklist: false, items: [], images: [], color: '',
    labels: [], pinned: false, archived: false, trashed: false, ...fields,
  };
}

// A blank note has nothing worth keeping, so it is never saved.
export const isBlank = (n) =>
  !n.images.length && !n.title.trim() && !n.body.trim() && n.items.every((i) => !i.text.trim());

// noteText is the note as plain text, for copying.
export function noteText(n) {
  const content = n.checklist ? n.items.map((i) => (i.done ? '[x] ' : '[ ] ') + i.text).join('\n') : n.body;
  return [n.title, content].filter((s) => s.trim()).join('\n\n');
}

// searchText is what a search looks at: the user's own words, without the
// checkbox marks that noteText adds.
const searchText = (n) => [n.title, n.checklist ? itemsToText(n.items) : n.body].join('\n').toLowerCase();

export function fmtTime(iso, now = new Date()) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString([], opts)}, ${time}`;
}

// labelsInUse lists the labels of notes that are not in the trash.
export function labelsInUse(notes) {
  const s = new Set();
  for (const n of notes) if (!n.trashed) n.labels.forEach((l) => s.add(l));
  return [...s].sort(byName);
}

export function sortLabels(labels) {
  return [...new Set(labels)].sort(byName);
}

// filterNotes returns the notes a view shows, newest first.
export function filterNotes(notes, { view, label, query = '' }) {
  const q = query.trim().toLowerCase();
  return [...notes]
    .filter((n) => {
      switch (view) {
        case 'archive': if (n.trashed || !n.archived) return false; break;
        case 'trash': if (!n.trashed) return false; break;
        case 'label': if (n.trashed || !n.labels.includes(label)) return false; break;
        default: if (n.trashed || n.archived) return false;
      }
      if (!q) return true;
      return searchText(n).includes(q) || n.labels.some((l) => l.toLowerCase().includes(q));
    })
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || a.id.localeCompare(b.id));
}

// applyPatch changes a note the way the server will, so the page can show a
// change before the server confirms it.
export function applyPatch(n, patch) {
  Object.assign(n, patch);
  delete n.base; // only the server uses it
  if (patch.archived || patch.trashed) n.pinned = false;
  if (patch.pinned) n.archived = false;
  return n;
}

// undoPatch reverses archiving or trashing, which also unpinned the note.
export const undoPatch = (patch, wasPinned) => (wasPinned ? { ...patch, pinned: true } : patch);

// textToItems turns lines of text into checklist items. Lines like "[x] a"
// or "- [ ] b" keep their state. A "-" or "*" is a list marker only before a
// space or a checkbox, so "-5" and "*bold*" stay as they are.
export function textToItems(body, makeId = rid) {
  return body.split('\n').filter((s) => s.trim()).map((s) => {
    const m = s.match(/^\s*(?:•\s*|[-*](?:\s+|(?=\[[ xX]?\])))?(?:\[([ xX]?)\]\s*)?(.*)$/);
    return { id: makeId(), text: m[2], done: m[1] === 'x' || m[1] === 'X' };
  });
}

export const itemsToText = (items) => items.map((i) => i.text).join('\n');

// itemsToBody is the text of a checklist that becomes a text note. Checked
// items get a mark that textToItems reads, so switching back keeps them.
export const itemsToBody = (items) => items.map((i) => (i.done ? '[x] ' : '') + i.text).join('\n');

// contentOf copies the fields that isBlank looks at.
export const contentOf = ({ title, body, checklist, items, images }) =>
  clone({ title, body, checklist, items, images });

// routeFromHash reads the view from the address, e.g. "#label/Work".
export function routeFromHash(hash) {
  let h = hash.replace(/^#/, '');
  try { h = decodeURIComponent(h); } catch { /* typed by hand, e.g. "#label/100%" */ }
  if (h === 'archive' || h === 'trash') return { view: h, label: null };
  if (h.startsWith('label/')) return { view: 'label', label: h.slice(6) };
  return { view: 'notes', label: null };
}

export const CARD_W = 240;

// columnCount is how many masonry columns fit in a width.
export function columnCount(width, gap) {
  if (width < 600) return width < 280 ? 1 : 2;
  return Math.max(1, Math.floor((width + gap) / (CARD_W + gap)));
}
