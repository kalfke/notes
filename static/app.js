'use strict';

// ---------- constants & helpers ----------

const COLORS = [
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
const FIELDS = ['title', 'body', 'checklist', 'items', 'color', 'labels', 'pinned', 'archived', 'trashed'];

const ICONS = {
  menu: 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z',
  search: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  pin: 'M14 4v5c0 1.12.37 2.16 1 3H9c.65-.86 1-1.9 1-3V4h4m3-2H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3V4h1c.55 0 1-.45 1-1s-.45-1-1-1z',
  pinFilled: 'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z',
  palette: 'M12 3a9 9 0 0 0 0 18c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c2.76 0 5-2.24 5-5 0-4.42-4.03-8-9-8zm-5.5 9c-.83 0-1.5-.67-1.5-1.5S5.67 9 6.5 9 8 9.67 8 10.5 7.33 12 6.5 12zm3-4C8.67 8 8 7.33 8 6.5S8.67 5 9.5 5s1.5.67 1.5 1.5S10.33 8 9.5 8zm5 0c-.83 0-1.5-.67-1.5-1.5S13.67 5 14.5 5s1.5.67 1.5 1.5S15.33 8 14.5 8zm3 4c-.83 0-1.5-.67-1.5-1.5S16.67 9 17.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
  checkbox: 'M19 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.11 0 2-.9 2-2V5c0-1.1-.89-2-2-2zm0 16H5V5h14v14zM17.99 9l-1.41-1.42-6.59 6.59-2.58-2.57-1.42 1.41 4 3.99z',
  boxOff: 'M19 5v14H5V5h14m0-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z',
  boxOn: 'M19 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.11 0 2-.9 2-2V5c0-1.1-.89-2-2-2zm-9 14-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
  notes: 'M3 18h12v-2H3v2zM3 6v2h18V6H3zm0 7h18v-2H3v2z',
  archive: 'M20.54 5.23l-1.39-1.68C18.88 3.21 18.47 3 18 3H6c-.47 0-.88.21-1.16.55L3.46 5.23C3.17 5.57 3 6.02 3 6.5V19c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6.5c0-.48-.17-.93-.46-1.27zM12 17.5 6.5 12H10v-2h4v2h3.5L12 17.5zM5.12 5l.81-1h12l.94 1H5.12z',
  unarchive: 'M20.55 5.22l-1.39-1.68C18.88 3.21 18.47 3 18 3H6c-.47 0-.88.21-1.15.55L3.46 5.22C3.17 5.57 3 6.01 3 6.5V19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6.5c0-.49-.17-.93-.45-1.28zM12 9.5l5.5 5.5H14v2h-4v-2H6.5L12 9.5zM5.12 5l.82-1h12l.93 1H5.12z',
  trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  restore: 'M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
  deleteForever: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zm2.46-7.12 1.41-1.41L12 12.59l2.12-2.12 1.41 1.41L13.41 14l2.12 2.12-1.41 1.41L12 15.41l-2.12 2.12-1.41-1.41L10.59 14l-2.13-2.12zM15.5 4l-1-1h-5l-1 1H5v2h14V4z',
  label: 'M17.63 5.84C17.27 5.33 16.67 5 16 5L5 5.01C3.9 5.01 3 5.9 3 7v10c0 1.1.9 1.99 2 1.99L16 19c.67 0 1.27-.33 1.63-.84L22 12l-4.37-6.16z',
  copy: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  check: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  bulb: 'M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7zm2.85 11.1-.85.6V16h-4v-2.3l-.85-.6A4.997 4.997 0 0 1 7 9c0-2.76 2.24-5 5-5s5 2.24 5 5c0 1.63-.8 3.16-2.15 4.1z',
};

const SVGNS = 'http://www.w3.org/2000/svg';
function icon(name) {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ic');
  const path = document.createElementNS(SVGNS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const PROPS = new Set(['value', 'checked', 'disabled', 'readOnly']);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    el.append(c);
  }
  return el;
}

function iconBtn(name, title, onclick, cls = '') {
  return h('button', { type: 'button', class: 'icon-btn ' + cls, title, 'aria-label': title, onclick }, icon(name));
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]/g;
function linkify(text) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    frag.append(text.slice(last, m.index), h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
    last = m.index + m[0].length;
  }
  frag.append(text.slice(last));
  return frag;
}

function rid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

const clone = (o) => JSON.parse(JSON.stringify(o));
const isBlank = (n) => !n.title.trim() && !n.body.trim() && n.items.every((i) => !i.text.trim());
const noteText = (n) => {
  const content = n.checklist ? n.items.map((i) => (i.done ? '[x] ' : '[ ] ') + i.text).join('\n') : n.body;
  return [n.title, content].filter((s) => s.trim()).join('\n\n');
};

function fmtTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString([], opts) + ', ' + time;
}

const $ = (id) => document.getElementById(id);
const els = {
  menuBtn: $('menu-btn'), viewTitle: $('view-title'), search: $('search'), searchClear: $('search-clear'),
  conn: $('conn'), sidebar: $('sidebar'), scrim: $('scrim'), main: $('main'), composer: $('composer'),
  newNote: $('new-note'), newList: $('new-list'), trashBar: $('trash-bar'), emptyTrash: $('empty-trash'),
  pinnedSec: $('pinned-sec'), pinnedGrid: $('pinned-grid'), othersHdr: $('others-hdr'), othersGrid: $('others-grid'),
  empty: $('empty'), toast: $('toast'),
  dialog: $('editor'), title: $('ed-title'), body: $('ed-body'), list: $('ed-list'), labels: $('ed-labels'),
  meta: $('ed-meta'), pin: $('ed-pin'), tools: $('ed-tools'), close: $('ed-close'),
  palette: $('palette-pop'), labelPop: $('label-pop'), labelInput: $('label-input'), labelOptions: $('label-options'),
};

// ---------- state & server ----------

const state = { notes: new Map(), view: 'notes', label: null, query: '', loaded: false };
const clientId = rid();

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Client-ID': clientId },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || res.statusText);
  return res.status === 204 ? null : res.json();
}

async function load() {
  try {
    const list = await api('GET', '/api/notes');
    state.notes = new Map(list.map((n) => [n.id, n]));
    state.loaded = true;
    if (cur?.id && !state.notes.has(cur.id)) remoteDeleted();
    render();
  } catch (e) {
    toast('Could not load notes: ' + e.message);
  }
}

function connect() {
  const es = new EventSource('/api/events');
  es.onopen = () => {
    setConn(true);
    load(); // (re)sync anything missed while disconnected
  };
  es.onerror = () => setConn(false);
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.origin === clientId) return;
    if (ev.type === 'upsert') {
      state.notes.set(ev.note.id, ev.note);
      if (cur?.id === ev.note.id) remoteUpdated(ev.note);
    } else if (ev.type === 'delete') {
      for (const id of ev.ids) state.notes.delete(id);
      if (cur?.id && ev.ids.includes(cur.id)) remoteDeleted();
    }
    render();
  };
}

function setConn(ok) {
  els.conn.className = 'conn ' + (ok ? 'ok' : 'bad');
  els.conn.title = ok ? 'Live sync connected' : 'Disconnected — reconnecting…';
}

// Apply a change to a note from outside the editor (card buttons, undo).
async function patchNote(id, patch) {
  const n = state.notes.get(id);
  if (!n) return;
  const prev = clone(n);
  Object.assign(n, patch);
  if (patch.archived || patch.trashed) n.pinned = false;
  if (patch.pinned) n.archived = false;
  render();
  try {
    state.notes.set(id, await api('PATCH', `/api/notes/${id}`, patch));
  } catch (e) {
    state.notes.set(id, prev);
    toast('Could not update note: ' + e.message);
  }
  render();
}

async function deleteForever(id) {
  try {
    await api('DELETE', `/api/notes/${id}`);
    state.notes.delete(id);
    render();
  } catch (e) {
    toast('Could not delete note: ' + e.message);
  }
}

// ---------- views & rendering ----------

function labelsInUse() {
  const s = new Set();
  for (const n of state.notes.values()) if (!n.trashed) n.labels.forEach((l) => s.add(l));
  return [...s].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

function visibleNotes() {
  const q = state.query.trim().toLowerCase();
  return [...state.notes.values()]
    .filter((n) => {
      switch (state.view) {
        case 'notes': if (n.trashed || n.archived) return false; break;
        case 'archive': if (n.trashed || !n.archived) return false; break;
        case 'trash': if (!n.trashed) return false; break;
        case 'label': if (n.trashed || !n.labels.includes(state.label)) return false; break;
      }
      if (!q) return true;
      return noteText(n).toLowerCase().includes(q) || n.labels.some((l) => l.toLowerCase().includes(q));
    })
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || a.id.localeCompare(b.id));
}

function viewName() {
  return { notes: 'Notes', archive: 'Archive', trash: 'Trash', label: state.label }[state.view];
}

function render() {
  renderSidebar();
  const name = viewName();
  els.viewTitle.textContent = name;
  document.title = state.view === 'notes' ? 'Notes' : `${name} · Notes`;

  const notes = visibleNotes();
  const split = state.view === 'notes' || state.view === 'label';
  const pinned = split ? notes.filter((n) => n.pinned) : [];
  const others = split ? notes.filter((n) => !n.pinned) : notes;

  els.composer.hidden = state.view === 'archive' || state.view === 'trash';
  els.trashBar.hidden = state.view !== 'trash' || !notes.length || !!state.query;
  els.pinnedSec.hidden = !pinned.length;
  els.othersHdr.hidden = !pinned.length || !others.length;
  layout(els.pinnedGrid, pinned);
  layout(els.othersGrid, others);

  els.empty.hidden = notes.length > 0 || !state.loaded;
  if (!notes.length) {
    const msg = state.query ? ['search', 'No matching notes']
      : { notes: ['bulb', 'Notes you add appear here'], archive: ['archive', 'Your archived notes appear here'],
          trash: ['trash', 'No notes in Trash'], label: ['label', 'No notes with this label yet'] }[state.view];
    els.empty.replaceChildren(icon(msg[0]), h('div', null, msg[1]));
  }
}

function renderSidebar() {
  const labels = labelsInUse();
  // If the current label disappeared (last note removed it), fall back to Notes.
  if (state.view === 'label' && !labels.includes(state.label) && state.loaded) {
    history.replaceState(null, '', '#');
    state.view = 'notes';
    state.label = null;
  }
  const items = [
    { hash: '', label: 'Notes', icon: 'bulb', active: state.view === 'notes' },
    ...labels.map((l) => ({ hash: 'label/' + encodeURIComponent(l), label: l, icon: 'label', active: state.view === 'label' && state.label === l })),
    { hash: 'archive', label: 'Archive', icon: 'archive', active: state.view === 'archive' },
    { hash: 'trash', label: 'Trash', icon: 'trash', active: state.view === 'trash' },
  ];
  els.sidebar.replaceChildren(...items.map((it) =>
    h('button', {
      type: 'button', class: 'nav-item' + (it.active ? ' active' : ''), title: it.label,
      onclick: () => { location.hash = it.hash; document.body.classList.remove('drawer'); },
    }, icon(it.icon), h('span', null, it.label))));
}

function routeFromHash() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash === 'archive' || hash === 'trash') { state.view = hash; state.label = null; }
  else if (hash.startsWith('label/')) { state.view = 'label'; state.label = hash.slice(6); }
  else { state.view = 'notes'; state.label = null; }
}

const CARD_W = 240;
function columnCount(width) {
  const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gap')) || 16;
  if (width < 600) return width < 280 ? 1 : 2;
  return Math.max(1, Math.floor((width + gap) / (CARD_W + gap)));
}

// Masonry: each card goes into the currently shortest column, so the reading
// order runs left to right like rows.
function layout(grid, notes) {
  grid.replaceChildren();
  if (!notes.length) return;
  const width = grid.clientWidth;
  const fluid = width < 600;
  const n = columnCount(width);
  grid.classList.toggle('fluid', fluid);
  // Line the section headers up with the centered columns.
  const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gap')) || 16;
  els.main.style.setProperty('--content-w', fluid ? '100%' : `${n * CARD_W + (n - 1) * gap}px`);
  const cols = Array.from({ length: n }, () => h('div', { class: 'col' }));
  grid.append(...cols);
  for (const n of notes) {
    let best = cols[0];
    for (const c of cols) if (c.offsetHeight < best.offsetHeight) best = c;
    best.append(cardEl(n));
  }
}

function cardEl(n) {
  const el = h('article', { class: 'card' + (n.pinned ? ' pinned' : ''), 'data-color': n.color || null, tabindex: '0' });
  if (!n.trashed) {
    el.append(iconBtn(n.pinned ? 'pinFilled' : 'pin', n.pinned ? 'Unpin note' : 'Pin note',
      () => patchNote(n.id, { pinned: !n.pinned }), 'small card-pin'));
  }
  if (n.title) el.append(h('h3', { class: 'card-title' }, n.title));

  if (n.checklist && n.items.length) {
    const open = n.items.filter((i) => !i.done);
    const done = n.items.filter((i) => i.done);
    const ul = h('ul', { class: 'card-list' });
    const row = (it) => h('li', { class: it.done ? 'done' : '' },
      h('button', {
        type: 'button', class: 'check', title: it.done ? 'Uncheck' : 'Check', disabled: n.trashed,
        onclick: () => patchNote(n.id, { items: n.items.map((i) => (i.id === it.id ? { ...i, done: !i.done } : i)) }),
      }, icon(it.done ? 'boxOn' : 'boxOff')),
      h('span', null, linkify(it.text)));
    open.slice(0, 10).forEach((it) => ul.append(row(it)));
    if (open.length > 10) ul.append(h('li', { class: 'more' }, `+ ${open.length - 10} more`));
    if (done.length) ul.append(h('li', { class: 'more' }, `+ ${done.length} checked item${done.length > 1 ? 's' : ''}`));
    el.append(ul);
  } else if (!n.checklist && n.body.trim()) {
    const body = n.body.length > 3000 ? n.body.slice(0, 3000) + '…' : n.body;
    // Short notes with no title get large text, like sticky notes.
    const big = !n.title && n.body.length < 60 && !n.body.includes('\n');
    el.append(h('div', { class: 'card-body' + (big ? ' big' : '') }, linkify(body)));
  } else if (!n.title) {
    el.append(h('div', { class: 'card-body muted' }, 'Empty note'));
  }

  if (n.labels.length) el.append(h('div', { class: 'chips' }, n.labels.map((l) => h('span', { class: 'chip', title: l }, l))));

  const actions = n.trashed
    ? [iconBtn('restore', 'Restore', () => patchNote(n.id, { trashed: false })),
       iconBtn('deleteForever', 'Delete forever', () => confirm('Delete this note forever?') && deleteForever(n.id))]
    : [iconBtn(n.archived ? 'unarchive' : 'archive', n.archived ? 'Unarchive' : 'Archive', () => {
          patchNote(n.id, { archived: !n.archived });
          toast(n.archived ? 'Note archived' : 'Note unarchived', 'Undo', () => patchNote(n.id, { archived: !n.archived }));
        }),
       iconBtn('trash', 'Delete', () => {
          patchNote(n.id, { trashed: true });
          toast('Note moved to Trash', 'Undo', () => patchNote(n.id, { trashed: false }));
        }),
       iconBtn('copy', 'Copy text', () => copyText(noteText(n)))];
  el.append(h('div', { class: 'card-actions' }, actions));

  el.addEventListener('click', (e) => {
    if (e.target.closest('a, button')) return;
    openEditor(n.id);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === el) openEditor(n.id);
  });
  return el;
}

// ---------- editor ----------

let cur = null;            // working copy of the note being edited
const pending = new Set(); // fields changed since the last save
let saveTimer = null;
let saveChain = Promise.resolve();
let saving = 0;
let status = '';

function openEditor(id, draft) {
  cur = id ? clone(state.notes.get(id)) : draft;
  pending.clear();
  status = '';
  fillEditor();
  els.dialog.showModal();
  autoGrow();
  els.dialog.querySelector('.ed-scroll').scrollTop = 0;
  if (!id) (cur.checklist ? els.list.querySelector('.add .item-text') : els.body).focus();
}

function newDraft(checklist) {
  openEditor(null, {
    id: null, title: '', body: '', checklist, items: [], color: '',
    labels: state.view === 'label' ? [state.label] : [], pinned: false, archived: false, trashed: false,
  });
}

function fillEditor() {
  const ro = cur.trashed;
  els.dialog.dataset.color = cur.color || '';
  els.title.value = cur.title;
  els.title.readOnly = ro;
  els.body.value = cur.body;
  els.body.readOnly = ro;
  els.body.hidden = cur.checklist;
  els.list.hidden = !cur.checklist;
  if (cur.checklist) renderList();
  renderEdLabels();
  renderEdTools();
  updateMeta();
  closePops();
  autoGrow();
}

function updateMeta() {
  if (status) els.meta.textContent = status;
  else if (cur?.trashed) els.meta.textContent = 'Note in Trash';
  else els.meta.textContent = cur?.updated ? 'Edited ' + fmtTime(cur.updated) : '';
}

function setStatus(s) {
  status = s;
  updateMeta();
}

function autoGrow() {
  els.body.style.height = 'auto';
  els.body.style.height = els.body.scrollHeight + 'px';
}

function renderEdTools() {
  els.pin.hidden = cur.trashed;
  els.pin.replaceChildren(icon(cur.pinned ? 'pinFilled' : 'pin'));
  els.pin.title = cur.pinned ? 'Unpin note' : 'Pin note';
  els.pin.setAttribute('aria-label', els.pin.title);

  const tools = cur.trashed
    ? [iconBtn('restore', 'Restore', edRestore), iconBtn('deleteForever', 'Delete forever', edDeleteForever)]
    : [
        iconBtn('palette', 'Background options', () => togglePop(els.palette, renderPalette)),
        iconBtn(cur.checklist ? 'notes' : 'checkbox', cur.checklist ? 'Show as text' : 'Show checkboxes', toggleChecklist),
        iconBtn('label', 'Labels', () => togglePop(els.labelPop, renderLabelPop)),
        iconBtn('copy', 'Copy text', () => copyText(noteText(cur))),
        iconBtn(cur.archived ? 'unarchive' : 'archive', cur.archived ? 'Unarchive' : 'Archive', edArchive),
        iconBtn('trash', 'Delete note', edTrash),
      ];
  els.tools.replaceChildren(...tools);
}

// Record a change and save it shortly after typing stops.
function touch(...fields) {
  fields.forEach((f) => pending.add(f));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 500);
}

// Saves run strictly one after another so a note is created exactly once
// and later edits always land after earlier ones.
function flush() {
  clearTimeout(saveTimer);
  saveChain = saveChain.then(doSave);
  return saveChain;
}

async function doSave() {
  const ed = cur;
  if (!ed || !pending.size) return;
  if (!ed.id && isBlank(ed)) return;
  const fields = [...pending];
  pending.clear();
  const body = {};
  for (const f of ed.id ? fields : FIELDS) body[f] = ed[f];
  saving++;
  setStatus('Saving…');
  try {
    const n = ed.id ? await api('PATCH', `/api/notes/${ed.id}`, body) : await api('POST', '/api/notes', body);
    ed.id = n.id;
    ed.created = n.created;
    ed.updated = n.updated;
    state.notes.set(n.id, n);
    if (cur === ed) setStatus('');
    render();
  } catch (e) {
    fields.forEach((f) => pending.add(f));
    if (cur === ed) {
      setStatus('Not saved: ' + e.message);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 3000);
    }
  } finally {
    saving--;
  }
}

async function closeEditor() {
  if (!cur) return null;
  const ed = cur;
  await flush();
  if (cur !== ed) return null;
  const discardable = !ed.id && isBlank(ed); // an empty draft is never saved
  if (pending.size && !discardable && !confirm('Your latest changes could not be saved. Close anyway?')) return null;
  pending.clear();
  clearTimeout(saveTimer);
  cur = null;
  els.dialog.close();
  // Keep doesn't keep empty notes around.
  if (ed.id && isBlank(ed)) await deleteForever(ed.id);
  render();
  return ed.id;
}

// Another device changed the note that's open here.
function remoteUpdated(n) {
  if (pending.size || saving) return; // our own save is about to overwrite these fields anyway
  const active = document.activeElement;
  const sel = (active === els.title || active === els.body) ? [active.selectionStart, active.selectionEnd] : null;
  cur = clone(n);
  fillEditor();
  if (sel) active.setSelectionRange(...sel);
}

function remoteDeleted() {
  cur = null;
  pending.clear();
  clearTimeout(saveTimer);
  els.dialog.close();
  toast('This note was deleted on another device');
}

function togglePin() {
  cur.pinned = !cur.pinned;
  if (cur.pinned) cur.archived = false;
  touch('pinned');
  renderEdTools();
}

async function edArchive() {
  const archived = !cur.archived;
  cur.archived = archived;
  if (archived) cur.pinned = false;
  touch('archived');
  const id = await closeEditor();
  if (id) toast(archived ? 'Note archived' : 'Note unarchived', 'Undo', () => patchNote(id, { archived: !archived }));
}

async function edTrash() {
  cur.trashed = true;
  cur.pinned = false;
  touch('trashed');
  const id = await closeEditor();
  if (id) toast('Note moved to Trash', 'Undo', () => patchNote(id, { trashed: false }));
}

async function edRestore() {
  cur.trashed = false;
  touch('trashed');
  await closeEditor();
  toast('Note restored');
}

async function edDeleteForever() {
  if (!confirm('Delete this note forever?')) return;
  const id = cur.id;
  cur = null;
  pending.clear();
  els.dialog.close();
  await deleteForever(id);
}

function toggleChecklist() {
  if (cur.checklist) {
    cur.body = cur.items.map((i) => i.text).join('\n');
    cur.items = [];
    cur.checklist = false;
  } else {
    cur.items = cur.body.split('\n').filter((s) => s.trim()).map((s) => {
      const m = s.match(/^\s*(?:[-*•]\s*)?(?:\[([ xX]?)\]\s*)?(.*)$/);
      return { id: rid(), text: m[2], done: m[1] === 'x' || m[1] === 'X' };
    });
    cur.body = '';
    cur.checklist = true;
  }
  touch('checklist', 'items', 'body');
  fillEditor();
  if (cur.checklist) els.list.querySelector('.add .item-text')?.focus();
  else els.body.focus();
}

// ----- checklist -----

function renderList() {
  const ro = cur.trashed;
  const open = cur.items.filter((i) => !i.done);
  const done = cur.items.filter((i) => i.done);
  const rows = open.map((it) => itemRow(it, ro));
  if (!ro) {
    const add = h('input', {
      type: 'text', class: 'item-text', placeholder: 'List item', 'aria-label': 'New list item',
      oninput: () => {
        const it = { id: rid(), text: add.value, done: false };
        cur.items.push(it);
        touch('items');
        renderList();
        focusItem(it.id, it.text.length);
      },
    });
    rows.push(h('div', { class: 'item add' }, icon('plus'), add));
  }
  if (done.length) {
    rows.push(h('div', { class: 'done-hdr' }, `${done.length} completed item${done.length > 1 ? 's' : ''}`));
    rows.push(...done.map((it) => itemRow(it, ro)));
  }
  els.list.replaceChildren(...rows);
}

function itemRow(it, ro) {
  const cb = h('input', {
    type: 'checkbox', checked: it.done, disabled: ro, 'aria-label': 'Done',
    onchange: () => { it.done = cb.checked; touch('items'); renderList(); },
  });
  const tx = h('input', {
    type: 'text', class: 'item-text', value: it.text, readOnly: ro, 'aria-label': 'List item',
    oninput: () => { it.text = tx.value; touch('items'); },
    onkeydown: (e) => itemKey(e, it, tx),
  });
  return h('div', { class: 'item' + (it.done ? ' done' : ''), 'data-id': it.id }, cb, tx,
    ro ? null : iconBtn('close', 'Delete item', () => {
      cur.items = cur.items.filter((i) => i !== it);
      touch('items');
      renderList();
    }, 'item-del'));
}

function itemKey(e, it, tx) {
  if (e.isComposing) return;
  const idx = cur.items.indexOf(it);
  if (e.key === 'Enter') {
    // Split the item at the cursor, like a text editor.
    e.preventDefault();
    const pos = tx.selectionStart;
    const next = { id: rid(), text: it.text.slice(pos), done: false };
    it.text = it.text.slice(0, pos);
    cur.items.splice(idx + 1, 0, next);
    touch('items');
    renderList();
    focusItem(next.id, 0);
  } else if (e.key === 'Backspace' && tx.selectionStart === 0 && tx.selectionEnd === 0) {
    // Merge into the previous item in the same group.
    const prev = cur.items.slice(0, idx).reverse().find((i) => i.done === it.done);
    if (!prev) return;
    e.preventDefault();
    const caret = prev.text.length;
    prev.text += it.text;
    cur.items.splice(idx, 1);
    touch('items');
    renderList();
    focusItem(prev.id, caret);
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const inputs = [...els.list.querySelectorAll('.item-text')];
    const target = inputs[inputs.indexOf(tx) + (e.key === 'ArrowUp' ? -1 : 1)];
    if (target) { e.preventDefault(); target.focus(); }
  }
}

function focusItem(id, pos) {
  const input = els.list.querySelector(`[data-id="${id}"] .item-text`);
  if (!input) return;
  input.focus();
  input.setSelectionRange(pos, pos);
}

// ----- colors & labels -----

function closePops() {
  els.palette.hidden = true;
  els.labelPop.hidden = true;
}

function togglePop(pop, fill) {
  const show = pop.hidden;
  closePops();
  if (!show) return;
  fill();
  pop.hidden = false;
  if (pop === els.labelPop) els.labelInput.focus();
}

function renderPalette() {
  els.palette.replaceChildren(...COLORS.map((c) =>
    h('button', {
      type: 'button', class: 'swatch' + (cur.color === c.id ? ' selected' : ''), 'data-color': c.id,
      title: c.name, 'aria-label': c.name,
      onclick: () => {
        cur.color = c.id;
        els.dialog.dataset.color = c.id;
        touch('color');
        renderPalette();
      },
    }, cur.color === c.id ? icon('check') : null)));
}

function renderLabelPop() {
  const q = els.labelInput.value.trim().replace(/\s+/g, ' ');
  const all = [...new Set([...labelsInUse(), ...cur.labels])].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const shown = all.filter((l) => l.toLowerCase().includes(q.toLowerCase()));
  const opts = shown.map((l) => {
    const cb = h('input', {
      type: 'checkbox', checked: cur.labels.includes(l),
      onchange: () => {
        cur.labels = cb.checked ? [...cur.labels, l] : cur.labels.filter((x) => x !== l);
        touch('labels');
        renderEdLabels();
      },
    });
    return h('label', null, cb, h('span', null, l));
  });
  if (q && !all.some((l) => l.toLowerCase() === q.toLowerCase())) {
    opts.push(h('label', { class: 'create', onclick: () => addLabel(q) }, icon('plus'), h('span', null, `Create "${q}"`)));
  }
  els.labelOptions.replaceChildren(...opts);
}

function addLabel(name) {
  if (!cur.labels.includes(name)) {
    cur.labels = [...cur.labels, name];
    touch('labels');
  }
  els.labelInput.value = '';
  renderEdLabels();
  renderLabelPop();
  els.labelInput.focus();
}

function renderEdLabels() {
  els.labels.replaceChildren(...cur.labels.map((l) =>
    h('span', { class: 'chip', title: l }, l,
      cur.trashed ? null : h('button', {
        type: 'button', title: 'Remove label', 'aria-label': `Remove label ${l}`,
        onclick: () => {
          cur.labels = cur.labels.filter((x) => x !== l);
          touch('labels');
          renderEdLabels();
          if (!els.labelPop.hidden) renderLabelPop();
        },
      }, icon('close')))));
}

// ---------- misc UI ----------

let toastTimer = null;
function toast(msg, action, fn) {
  const t = els.toast;
  t.replaceChildren(h('span', null, msg));
  if (action) t.append(h('button', { type: 'button', class: 'text-btn', onclick: () => { hideToast(); fn(); } }, action));
  // Re-showing moves the popover above any open dialog.
  try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch { t.hidden = false; }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 6000 : 3000);
}
function hideToast() {
  try { els.toast.hidePopover(); } catch { els.toast.hidden = true; }
}

// The async clipboard API needs HTTPS (or localhost), which a LAN address
// usually isn't, so fall back to the old execCommand route.
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: 'position:fixed;top:0;left:0;opacity:0' });
    ta.value = text;
    (els.dialog.open ? els.dialog : document.body).append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) { toast('Copy failed'); return; }
  }
  toast('Copied to clipboard');
}

// ---------- wiring ----------

function init() {
  document.querySelectorAll('[data-icon]').forEach((el) => el.prepend(icon(el.dataset.icon)));

  if (localStorageGet('collapsed') === '1') document.body.classList.add('collapsed');
  els.menuBtn.addEventListener('click', () => {
    if (matchMedia('(max-width: 800px)').matches) {
      document.body.classList.toggle('drawer');
    } else {
      const c = document.body.classList.toggle('collapsed');
      localStorageSet('collapsed', c ? '1' : '0');
      render();
    }
  });
  els.scrim.addEventListener('click', () => document.body.classList.remove('drawer'));

  els.search.addEventListener('input', () => {
    state.query = els.search.value;
    els.searchClear.hidden = !state.query;
    render();
  });
  els.searchClear.addEventListener('click', () => {
    els.search.value = '';
    state.query = '';
    els.searchClear.hidden = true;
    render();
    els.search.focus();
  });

  els.newNote.addEventListener('click', () => newDraft(false));
  els.newList.addEventListener('click', () => newDraft(true));
  els.emptyTrash.addEventListener('click', async () => {
    if (!confirm('Empty Trash? All notes in Trash will be permanently deleted.')) return;
    try {
      await api('DELETE', '/api/trash');
      for (const [id, n] of state.notes) if (n.trashed) state.notes.delete(id);
      render();
    } catch (e) {
      toast('Could not empty Trash: ' + e.message);
    }
  });

  els.title.addEventListener('input', () => { cur.title = els.title.value; touch('title'); });
  els.title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      (cur.checklist ? els.list.querySelector('.item-text') : els.body)?.focus();
    }
  });
  els.body.addEventListener('input', () => { cur.body = els.body.value; touch('body'); autoGrow(); });
  els.pin.addEventListener('click', togglePin);
  els.close.addEventListener('click', closeEditor);
  els.dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!els.palette.hidden || !els.labelPop.hidden) closePops();
    else closeEditor();
  });
  els.dialog.addEventListener('click', (e) => {
    if (e.target === els.dialog) closeEditor(); // backdrop click
    else if (!e.target.closest('.pop, .ed-tools')) closePops();
  });
  els.labelInput.addEventListener('input', renderLabelPop);
  els.labelInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const q = els.labelInput.value.trim().replace(/\s+/g, ' ');
      if (q) addLabel(q);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (els.dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest('input, textarea, [contenteditable]')) return;
    if (e.key === '/') { e.preventDefault(); els.search.focus(); }
    else if (e.key === 'c' && !els.composer.hidden) { e.preventDefault(); newDraft(false); }
    else if (e.key === 'l' && !els.composer.hidden) { e.preventDefault(); newDraft(true); }
  });

  // Save before the tab goes away (e.g. a phone switching apps).
  document.addEventListener('visibilitychange', () => { if (document.hidden && pending.size) flush(); });
  window.addEventListener('beforeunload', (e) => { if (pending.size || saving) { flush(); e.preventDefault(); } });

  window.addEventListener('hashchange', () => { routeFromHash(); render(); window.scrollTo(0, 0); });

  // Re-flow the masonry columns when the available width changes.
  let lastCols = '';
  new ResizeObserver(() => {
    const w = els.othersGrid.clientWidth;
    const cols = columnCount(w) + (w < 600 ? 'f' : '');
    if (cols !== lastCols) { lastCols = cols; render(); }
  }).observe(els.main);

  routeFromHash();
  render();
  load();
  connect();
}

function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

init();
