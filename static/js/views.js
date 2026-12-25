// The views: the sidebar and the grid of note cards.

import { h, icon, iconBtn, linkify } from './dom.js';
import { imageGrid } from './images.js';
import { CARD_W, columnCount, filterNotes, labelsInUse, noteText, routeFromHash, undoPatch } from './notes.js';

const CARD_TEXT_LIMIT = 3000;
const CARD_ITEM_LIMIT = 10;
const CARD_IMAGE_LIMIT = 6;
const BIG_TEXT_LIMIT = 60;

export function createViews({ els, sync, ui, openEditor }) {
  const { notes, patchNote, deleteForever } = sync;
  const { toast, copyText } = ui;
  const state = { view: 'notes', label: null, query: '' };

  function viewName() {
    return { notes: 'Notes', archive: 'Archive', trash: 'Trash', label: state.label }[state.view];
  }

  const EMPTY = {
    notes: ['bulb', 'Notes you add appear here'],
    archive: ['archive', 'Your archived notes appear here'],
    trash: ['trash', 'No notes in Trash'],
    label: ['label', 'No notes with this label yet'],
  };

  // Rendering replaces the cards and the sidebar, so the keyboard focus has to
  // be put back on the same card and button afterwards.
  const allCards = () => [...els.main.querySelectorAll('.card')];
  const controls = (el) => [...el.querySelectorAll('a, button')];

  function focusSpot() {
    const active = document.activeElement;
    const el = active?.closest('.card');
    if (el) return { id: el.dataset.id, pos: allCards().indexOf(el), control: controls(el).indexOf(active) };
    if (els.sidebar.contains(active)) return { nav: active.title };
    return null;
  }

  function restoreFocus(spot) {
    if (!spot) return;
    let target;
    if (spot.nav !== undefined) {
      target = [...els.sidebar.children].find((b) => b.title === spot.nav);
    } else {
      const all = allCards();
      const same = all.find((c) => c.dataset.id === spot.id);
      // If the card is gone, e.g. archived, go on with the one in its place.
      target = same ? controls(same)[spot.control] ?? same : all[Math.min(spot.pos, all.length - 1)];
    }
    target?.focus({ preventScroll: true });
  }

  function render() {
    const spot = focusSpot();
    renderContent();
    restoreFocus(spot);
  }

  function renderContent() {
    renderSidebar();
    const name = viewName();
    els.viewTitle.textContent = name;
    document.title = state.view === 'notes' ? 'Notes' : `${name} · Notes`;

    const shown = filterNotes(notes.values(), state);
    const split = state.view === 'notes' || state.view === 'label';
    const pinned = split ? shown.filter((n) => n.pinned) : [];
    const others = split ? shown.filter((n) => !n.pinned) : shown;

    els.composer.hidden = !split;
    els.trashBar.hidden = state.view !== 'trash' || !shown.length || !!state.query;
    els.pinnedSec.hidden = !pinned.length;
    els.othersHdr.hidden = !pinned.length || !others.length;
    layout(els.pinnedGrid, pinned);
    layout(els.othersGrid, others);

    els.empty.hidden = shown.length > 0 || !sync.loaded;
    if (!shown.length) {
      const [ic, msg] = state.query ? ['search', 'No matching notes'] : EMPTY[state.view];
      els.empty.replaceChildren(icon(ic), h('div', null, msg));
    }
  }

  function renderSidebar() {
    const labels = labelsInUse(notes.values());
    // If the current label disappeared (last note removed it), fall back to Notes.
    if (state.view === 'label' && !labels.includes(state.label) && sync.loaded) {
      history.replaceState(null, '', '#');
      state.view = 'notes';
      state.label = null;
    }
    const items = [
      { hash: '', label: 'Notes', icon: 'bulb', active: state.view === 'notes' },
      ...labels.map((l) => ({ hash: `label/${encodeURIComponent(l)}`, label: l, icon: 'label', active: state.view === 'label' && state.label === l })),
      { hash: 'archive', label: 'Archive', icon: 'archive', active: state.view === 'archive' },
      { hash: 'trash', label: 'Trash', icon: 'trash', active: state.view === 'trash' },
    ];
    els.sidebar.replaceChildren(...items.map((it) =>
      h('button', {
        type: 'button', class: `nav-item${it.active ? ' active' : ''}`, title: it.label,
        'aria-current': it.active ? 'page' : null,
        onclick: () => { location.hash = it.hash; document.body.classList.remove('drawer'); },
      }, icon(it.icon), h('span', null, it.label))));
  }

  function route() {
    Object.assign(state, routeFromHash(location.hash));
  }

  const gap = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gap')) || 16;

  // Masonry: each card goes into the currently shortest column, so the
  // reading order runs left to right like rows.
  function layout(grid, list) {
    grid.replaceChildren();
    if (!list.length) return;
    const width = grid.clientWidth;
    const fluid = width < 600;
    const g = gap();
    const n = columnCount(width, g);
    grid.classList.toggle('fluid', fluid);
    // Line the section headers up with the centered columns.
    els.main.style.setProperty('--content-w', fluid ? '100%' : `${n * CARD_W + (n - 1) * g}px`);
    const cols = Array.from({ length: n }, () => h('div', { class: 'col' }));
    grid.append(...cols);
    for (const note of list) {
      const best = cols.reduce((a, c) => (c.offsetHeight < a.offsetHeight ? c : a));
      best.append(cardEl(note));
    }
  }

  function cardEl(n) {
    const el = h('article', { class: `card${n.pinned ? ' pinned' : ''}`, 'data-color': n.color || null, 'data-id': n.id, tabindex: '0' });
    if (!n.trashed) {
      el.append(iconBtn(n.pinned ? 'pinFilled' : 'pin', n.pinned ? 'Unpin note' : 'Pin note',
        () => patchNote(n.id, { pinned: !n.pinned }), 'small card-pin'));
    }
    if (n.images.length) {
      el.classList.add('has-imgs');
      el.append(imageGrid(n.images, CARD_IMAGE_LIMIT));
    }
    if (n.title) el.append(h('h3', { class: 'card-title' }, n.title));

    if (n.checklist && n.items.length) {
      el.append(cardList(n));
    } else if (!n.checklist && n.body.trim()) {
      const body = n.body.length > CARD_TEXT_LIMIT ? `${n.body.slice(0, CARD_TEXT_LIMIT)}…` : n.body;
      // Short notes with no title get large text, like sticky notes.
      const big = !n.title && n.body.length < BIG_TEXT_LIMIT && !n.body.includes('\n');
      el.append(h('div', { class: `card-body${big ? ' big' : ''}` }, linkify(body)));
    } else if (!n.title && !n.images.length) {
      el.append(h('div', { class: 'card-body muted' }, 'Empty note'));
    }

    if (n.labels.length) el.append(h('div', { class: 'chips' }, n.labels.map((l) => h('span', { class: 'chip', title: l }, l))));
    el.append(h('div', { class: 'card-actions' }, cardActions(n)));

    el.addEventListener('click', (e) => {
      if (e.target.closest('a, button')) return;
      openEditor(n.id);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === el) openEditor(n.id);
    });
    return el;
  }

  function cardList(n) {
    const open = n.items.filter((i) => !i.done);
    const done = n.items.filter((i) => i.done);
    const ul = h('ul', { class: 'card-list' });
    const row = (it) => h('li', { class: it.done ? 'done' : '' },
      h('button', {
        type: 'button', class: 'check', title: it.done ? 'Uncheck' : 'Check', disabled: n.trashed,
        onclick: () => patchNote(n.id, {
          items: n.items.map((i) => (i.id === it.id ? { ...i, done: !i.done } : i)),
          base: { items: n.items },
        }),
      }, icon(it.done ? 'boxOn' : 'boxOff')),
      h('span', null, linkify(it.text)));
    open.slice(0, CARD_ITEM_LIMIT).forEach((it) => ul.append(row(it)));
    if (open.length > CARD_ITEM_LIMIT) ul.append(h('li', { class: 'more' }, `+ ${open.length - CARD_ITEM_LIMIT} more`));
    if (done.length) ul.append(h('li', { class: 'more' }, `+ ${done.length} checked item${done.length > 1 ? 's' : ''}`));
    return ul;
  }

  function cardActions(n) {
    if (n.trashed) {
      return [
        iconBtn('restore', 'Restore', () => patchNote(n.id, { trashed: false })),
        iconBtn('deleteForever', 'Delete forever', () => confirm('Delete this note forever?') && deleteForever(n.id)),
      ];
    }
    return [
      iconBtn(n.archived ? 'unarchive' : 'archive', n.archived ? 'Unarchive' : 'Archive', () => {
        const archived = !n.archived;
        patchNote(n.id, { archived });
        toast(archived ? 'Note archived' : 'Note unarchived', 'Undo',
          () => patchNote(n.id, undoPatch({ archived: !archived }, n.pinned)));
      }),
      iconBtn('trash', 'Delete', () => {
        patchNote(n.id, { trashed: true });
        toast('Note moved to Trash', 'Undo', () => patchNote(n.id, undoPatch({ trashed: false }, n.pinned)));
      }),
      iconBtn('copy', 'Copy text', () => copyText(noteText(n))),
    ];
  }

  function search(query) {
    state.query = query;
    els.searchClear.hidden = !query;
    render();
  }

  // Re-flow the masonry columns when the available width changes.
  let lastCols = '';
  function resized() {
    const w = els.othersGrid.clientWidth;
    const cols = columnCount(w, gap()) + (w < 600 ? 'f' : '');
    if (cols !== lastCols) { lastCols = cols; render(); }
  }

  // focusCard gives the keyboard focus to the card of a note.
  const focusCard = (id) => restoreFocus({ id, pos: 0, control: -1 });

  return { render, route, search, resized, focusCard, get label() { return state.label; } };
}
