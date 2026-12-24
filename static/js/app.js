// The notes app: views, the editor, live sync and image input.

import { ApiError, createApi } from './api.js';
import { h, icon, iconBtn, linkify } from './dom.js';
import { imageGrid, imageURL, imageFiles, pastedImages } from './images.js';
import {
  COLORS, FIELDS, applyPatch, clone, columnCount, contentOf, filterNotes, fmtTime, isBlank,
  itemsToBody, labelsInUse, newNote, noteId, noteText, rid, routeFromHash, sortLabels, textToItems, CARD_W,
} from './notes.js';

const DEFAULTS = {
  saveDelay: 500,       // autosave after typing stops for this long
  retryDelay: 3000,     // retry a failed save or connection after this long
  toastDelay: 3000,
  toastActionDelay: 6000,
  narrowWidth: 800,     // below this the sidebar is a drawer
};

const CARD_TEXT_LIMIT = 3000;
const CARD_ITEM_LIMIT = 10;
const CARD_IMAGE_LIMIT = 6;
const BIG_TEXT_LIMIT = 60;
const ITEM_MAX = 10_000; // characters, the same limit as on the server

export function createApp(options = {}) {
  const opt = { ...DEFAULTS, ...options };
  const $ = (id) => document.getElementById(id);
  const els = {
    menuBtn: $('menu-btn'), viewTitle: $('view-title'), search: $('search'), searchClear: $('search-clear'),
    conn: $('conn'), sidebar: $('sidebar'), scrim: $('scrim'), main: $('main'), composer: $('composer'),
    newNote: $('new-note'), newList: $('new-list'), newImage: $('new-image'), fileInput: $('file-input'),
    trashBar: $('trash-bar'), emptyTrash: $('empty-trash'),
    pinnedSec: $('pinned-sec'), pinnedGrid: $('pinned-grid'), othersHdr: $('others-hdr'), othersGrid: $('others-grid'),
    empty: $('empty'), toast: $('toast'),
    dialog: $('editor'), images: $('ed-images'), title: $('ed-title'), body: $('ed-body'), list: $('ed-list'),
    labels: $('ed-labels'), meta: $('ed-meta'), pin: $('ed-pin'), tools: $('ed-tools'), close: $('ed-close'),
    palette: $('palette-pop'), labelPop: $('label-pop'), labelInput: $('label-input'), labelOptions: $('label-options'),
  };

  const state = { notes: new Map(), view: 'notes', label: null, query: '', loaded: false };
  const clientId = rid();
  const api = createApi(clientId);
  let events = null;

  // ---------- server ----------

  // state.notes is what the page shows: the server's version of each note,
  // with the card changes that are still being sent applied on top.
  const confirmed = new Map(); // id -> newest version from the server
  const queued = new Map();    // id -> patches not yet confirmed, oldest first
  const deleted = new Set();   // ids of deleted notes; the server never reuses an id
  let changes = 0;             // counts changes to confirmed

  function refresh(id) {
    const n = confirmed.get(id);
    if (!n) state.notes.delete(id);
    else state.notes.set(id, (queued.get(id) ?? []).reduce(applyPatch, clone(n)));
  }

  // accept stores a version from the server, unless a newer one or the
  // deletion came first. Responses and events can arrive in any order.
  function accept(n) {
    if (deleted.has(n.id) || n.rev < confirmed.get(n.id)?.rev) return;
    changes++;
    confirmed.set(n.id, n);
    refresh(n.id);
  }

  function forget(id) {
    changes++;
    deleted.add(id);
    confirmed.delete(id);
    refresh(id);
  }

  // Changes are sent strictly one after another, so later ones always land
  // after earlier ones.
  let saveChain = Promise.resolve();
  function enqueue(job) {
    // One broken job must not stop every later save.
    saveChain = saveChain.then(job).catch((e) => {
      console.error(e);
      toast(`Something went wrong: ${e.message}`);
      return false;
    });
    return saveChain;
  }

  let loadStarted = 0;
  let loadShown = 0;

  // A request that got no answer may still have reached the server, and this
  // tab ignores the event for its own change. So ask what is stored now.
  function reloadIfUnsure(e) {
    if (!(e instanceof ApiError)) load({ quiet: true });
  }

  async function load({ quiet = false } = {}) {
    const seq = ++loadStarted;
    try {
      let list;
      let before;
      do { // a list requested before a change may lack it, so ask again
        before = changes;
        list = await api.request('GET', '/api/notes');
      } while (before !== changes);
      if (seq < loadShown) return; // a later request was faster
      loadShown = seq;
      for (const id of confirmed.keys()) deleted.add(id);
      confirmed.clear();
      state.notes.clear();
      for (const n of list) {
        deleted.delete(n.id);
        confirmed.set(n.id, n);
        refresh(n.id);
      }
      state.loaded = true;
      if (cur?.id && !state.notes.has(cur.id)) remoteDeleted();
      syncEditor();
      render();
    } catch (e) {
      if (!quiet) toast(`Could not load notes: ${e.message}`);
    }
  }

  let reconnectTimer = null;

  function connect() {
    clearTimeout(reconnectTimer);
    if (events) return;
    events = new EventSource('/api/events');
    events.onopen = () => {
      setConn(true);
      load(); // (re)sync anything missed while disconnected
    };
    events.onerror = () => {
      setConn(false);
      // The browser reconnects by itself after a lost connection, but not
      // after an error response, e.g. from a proxy while the server restarts.
      if (events?.readyState !== 2) return; // 2 is EventSource.CLOSED
      disconnect();
      reconnectTimer = setTimeout(connect, opt.retryDelay);
    };
    events.onmessage = (e) => {
      const ev = JSON.parse(e.data);
      if (ev.origin === clientId) return;
      if (ev.type === 'upsert') {
        accept(ev.note);
        if (cur?.id === ev.note.id) syncEditor();
      } else if (ev.type === 'delete') {
        ev.ids.forEach(forget);
        if (cur?.id && ev.ids.includes(cur.id)) remoteDeleted();
      }
      render();
    };
  }

  function disconnect() {
    clearTimeout(reconnectTimer);
    events?.close();
    events = null;
  }

  function setConn(ok) {
    els.conn.className = `conn ${ok ? 'ok' : 'bad'}`;
    els.conn.title = ok ? 'Live sync connected' : 'Disconnected — reconnecting…';
  }

  // Apply a change to a note from outside the editor (card buttons, undo).
  async function patchNote(id, patch) {
    if (!state.notes.has(id)) return;
    queued.set(id, [...(queued.get(id) ?? []), patch]);
    refresh(id);
    render();
    await enqueue(async () => {
      try {
        accept(await api.request('PATCH', `/api/notes/${id}`, patch));
      } catch (e) {
        toast(`Could not update note: ${e.message}`);
        reloadIfUnsure(e);
      }
      const rest = queued.get(id).filter((p) => p !== patch);
      if (rest.length) queued.set(id, rest);
      else queued.delete(id);
      refresh(id);
      syncEditor();
      render();
    });
  }

  // undoPatch reverses archiving or trashing, which also unpinned the note.
  const undoPatch = (patch, wasPinned) => (wasPinned ? { ...patch, pinned: true } : patch);

  async function deleteForever(id) {
    try {
      await api.request('DELETE', `/api/notes/${id}`);
      forget(id);
      render();
    } catch (e) {
      toast(`Could not delete note: ${e.message}`);
      reloadIfUnsure(e);
    }
  }

  async function emptyTrash() {
    if (!confirm('Empty Trash? All notes in Trash will be permanently deleted.')) return;
    // Notes shown as restored whose change the server has not confirmed yet.
    const restored = [...confirmed.values()].filter((n) => n.trashed && !state.notes.get(n.id).trashed);
    // Wait for earlier changes, or the server would delete those notes too.
    await enqueue(async () => {
      if (restored.some((n) => confirmed.get(n.id)?.trashed)) {
        toast('Could not empty Trash: a restored note was not saved');
        return;
      }
      try {
        await api.request('DELETE', '/api/trash');
        for (const [id, n] of confirmed) if (n.trashed) forget(id);
        render();
      } catch (e) {
        toast(`Could not empty Trash: ${e.message}`);
        reloadIfUnsure(e);
      }
    });
  }

  // ---------- views ----------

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

    const notes = filterNotes(state.notes.values(), state);
    const split = state.view === 'notes' || state.view === 'label';
    const pinned = split ? notes.filter((n) => n.pinned) : [];
    const others = split ? notes.filter((n) => !n.pinned) : notes;

    els.composer.hidden = !split;
    els.trashBar.hidden = state.view !== 'trash' || !notes.length || !!state.query;
    els.pinnedSec.hidden = !pinned.length;
    els.othersHdr.hidden = !pinned.length || !others.length;
    layout(els.pinnedGrid, pinned);
    layout(els.othersGrid, others);

    els.empty.hidden = notes.length > 0 || !state.loaded;
    if (!notes.length) {
      const [ic, msg] = state.query ? ['search', 'No matching notes'] : EMPTY[state.view];
      els.empty.replaceChildren(icon(ic), h('div', null, msg));
    }
  }

  function renderSidebar() {
    const labels = labelsInUse(state.notes.values());
    // If the current label disappeared (last note removed it), fall back to Notes.
    if (state.view === 'label' && !labels.includes(state.label) && state.loaded) {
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
  function layout(grid, notes) {
    grid.replaceChildren();
    if (!notes.length) return;
    const width = grid.clientWidth;
    const fluid = width < 600;
    const g = gap();
    const n = columnCount(width, g);
    grid.classList.toggle('fluid', fluid);
    // Line the section headers up with the centered columns.
    els.main.style.setProperty('--content-w', fluid ? '100%' : `${n * CARD_W + (n - 1) * g}px`);
    const cols = Array.from({ length: n }, () => h('div', { class: 'col' }));
    grid.append(...cols);
    for (const note of notes) {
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

  // ---------- editor ----------

  let cur = null;             // working copy of the note being edited
  let base = null;            // body and items as the server had them when the edits began
  let opened = null;          // the content before the edits, to restore a cleared note
  const pending = new Set();  // fields changed since the last save
  const inflight = new Set(); // fields in the save that is running now
  const uploads = new Set();  // image uploads in progress for the open note
  let saveTimer = null;
  let saving = 0;
  let status = '';

  function openEditor(id, draft, focus = true) {
    cur = id ? clone(state.notes.get(id)) : draft;
    base = clone({ body: cur.body, items: cur.items });
    opened = contentOf(cur);
    pending.clear();
    uploads.clear();
    status = '';
    els.labelInput.value = '';
    closePops();
    fillEditor();
    els.dialog.showModal();
    autoGrow();
    els.dialog.querySelector('.ed-scroll').scrollTop = 0;
    if (!id && focus) (cur.checklist ? els.list.querySelector('.add .item-text') : els.body).focus();
  }

  function newDraft(checklist, focus = true) {
    // The id for the first save is fixed now, so a repeated save cannot make a
    // second note. The note gets its id only when the server has it.
    const draftId = noteId();
    openEditor(null, newNote({ draftId, checklist, labels: state.view === 'label' ? [state.label] : [] }), focus);
  }

  function fillEditor() {
    const ro = cur.trashed;
    els.dialog.dataset.color = cur.color;
    els.title.value = cur.title;
    els.title.readOnly = ro;
    els.body.value = cur.body;
    els.body.readOnly = ro;
    els.body.hidden = cur.checklist;
    els.list.hidden = !cur.checklist;
    if (cur.checklist) renderList();
    renderEdImages();
    renderEdLabels();
    renderEdTools();
    updateMeta();
    autoGrow();
  }

  function updateMeta() {
    if (uploads.size) els.meta.textContent = `Uploading ${uploads.size} image${uploads.size > 1 ? 's' : ''}…`;
    else if (status) els.meta.textContent = status;
    else if (cur.trashed) els.meta.textContent = 'Note in Trash';
    else els.meta.textContent = cur.updated ? `Edited ${fmtTime(cur.updated)}` : '';
  }

  function setStatus(s) {
    status = s;
    updateMeta();
  }

  function autoGrow() {
    els.body.style.height = 'auto';
    els.body.style.height = `${els.body.scrollHeight}px`;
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
          iconBtn('image', 'Add image', () => els.fileInput.click()),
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
    saveTimer = setTimeout(flush, opt.saveDelay);
  }

  // Saves go through the queue, so a note is created exactly once.
  function flush() {
    clearTimeout(saveTimer);
    return enqueue(doSave);
  }

  // A 4xx answer means that the server refuses the change, so sending the same
  // change again does not help. The next edit is sent as usual.
  const refused = (e) => e instanceof ApiError && e.status >= 400 && e.status < 500 && ![408, 429].includes(e.status);

  // doSave returns false if the save failed.
  async function doSave() {
    const ed = cur;
    if (!ed || !pending.size) return true;
    if (!ed.id && isBlank(ed)) return true;
    const fields = [...pending];
    pending.clear();
    const body = ed.id ? {} : { id: ed.draftId };
    for (const f of ed.id ? fields : FIELDS) body[f] = ed[f];
    const sent = clone({ body: ed.body, items: ed.items });
    // With the old content the server can merge changes from other devices.
    // Switching between text and checklist replaces all content instead.
    if (ed.id && !fields.includes('checklist')) {
      const old = Object.fromEntries(Object.entries(base).filter(([f]) => fields.includes(f)));
      if (Object.keys(old).length) body.base = old;
    }
    saving++;
    fields.forEach((f) => inflight.add(f));
    setStatus('Saving…');
    let n;
    try {
      n = ed.id ? await api.request('PATCH', `/api/notes/${ed.id}`, body) : await api.request('POST', '/api/notes', body);
    } catch (e) {
      if (cur === ed) {
        fields.forEach((f) => pending.add(f));
        setStatus(`Not saved: ${e.message}`);
        clearTimeout(saveTimer);
        if (!refused(e)) saveTimer = setTimeout(flush, opt.retryDelay);
      }
      return false;
    } finally {
      saving--;
      inflight.clear();
    }
    accept(n);
    ed.id = n.id;
    ed.created = n.created;
    if (cur === ed) {
      for (const f of Object.keys(sent)) if (f in body) base[f] = sent[f];
      setStatus('');
    }
    syncEditor(); // changes from other devices to fields that were being saved
    render();
    return true;
  }

  // closeEditor saves and closes the open note. It returns the note's id, or
  // null if the note is still open or its last changes were not saved.
  // Blank notes are removed, unless keepBlank is set or they are in the trash.
  // Closing again while it is still saving joins the close that is running.
  let closing = null;
  function closeEditor({ keepBlank = false } = {}) {
    if (!cur) return Promise.resolve(null);
    if (closing?.ed !== cur) {
      const job = { ed: cur, keepBlank: false };
      closing = job;
      job.done = finishClose(job).finally(() => { if (closing === job) closing = null; });
    }
    closing.keepBlank ||= keepBlank;
    return closing.done;
  }

  async function finishClose(job) {
    const { ed } = job;
    // Wait for pictures still uploading so they are saved with the note.
    if (uploads.size) await Promise.allSettled([...uploads]);
    if (cur !== ed) return null;
    if (pending.size) setStatus('Saving…');
    const discardable = () => !ed.id && isBlank(ed); // an empty draft is never saved
    let saved;
    do { // the user may type more during a save
      saved = await flush();
      if (cur !== ed) return null;
    } while (saved && pending.size && !discardable());
    const unsaved = pending.size > 0 && !discardable();
    if (unsaved && !confirm('Your latest changes could not be saved. Close anyway?')) return null;
    pending.clear();
    clearTimeout(saveTimer);
    cur = null;
    els.dialog.close();
    if (unsaved) load({ quiet: true }); // the server may have part of the changes
    else if (ed.id && !job.keepBlank && !ed.trashed && isBlank(ed)) await removeBlank(ed, opened);
    render();
    // The dialog gives the focus back to the old card, which is replaced now.
    const active = document.activeElement;
    if (ed.id && !cur && (active === document.body || els.dialog.contains(active))) restoreFocus({ id: ed.id, pos: 0, control: -1 });
    return unsaved ? null : ed.id;
  }

  // removeBlank deletes a note that never had content. A note that was cleared
  // goes to the trash with its old content, in case that was a mistake.
  async function removeBlank(ed, before) {
    if (isBlank(before)) { await deleteForever(ed.id); return; }
    toast('Empty note moved to Trash', 'Undo', () => patchNote(ed.id, undoPatch({ trashed: false }, ed.pinned)));
    await patchNote(ed.id, { ...before, trashed: true });
  }

  // Bring the open note up to date with changes from other devices. Fields
  // with local changes that are not saved yet stay as they are.
  function syncEditor() {
    const n = cur?.id && state.notes.get(cur.id);
    if (!n) return;
    cur.updated = n.updated;
    for (const f of Object.keys(base)) if (!pending.has(f) && !inflight.has(f)) base[f] = clone(n[f]);
    const changed = FIELDS.filter((f) =>
      !pending.has(f) && !inflight.has(f) && JSON.stringify(cur[f]) !== JSON.stringify(n[f]));
    if (!changed.length) { updateMeta(); return; }

    const active = document.activeElement;
    const inText = active === els.title || active === els.body;
    const inList = els.list.contains(active) && active.matches('.item-text');
    const sel = inText || inList ? [active.selectionStart, active.selectionEnd] : null;
    const itemId = inList ? active.closest('.item').dataset.id : null;
    for (const f of changed) cur[f] = clone(n[f]);
    if (!isBlank(cur)) for (const f of changed) if (f in opened) opened[f] = clone(n[f]);
    fillEditor();
    if (inText) active.setSelectionRange(...sel);
    else if (itemId && cur.checklist && cur.items.some((i) => i.id === itemId)) focusItem(itemId, sel[0]);
    else if (inList) els.list.querySelector('.add .item-text')?.focus();

    if (cur.trashed) closePops();
    if (!els.palette.hidden) renderPalette();
    if (!els.labelPop.hidden) renderLabelPop();
  }

  function dropEditor() {
    cur = null;
    pending.clear();
    uploads.clear();
    clearTimeout(saveTimer);
    els.dialog.close();
  }

  function remoteDeleted() {
    dropEditor();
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
    const { pinned } = cur;
    cur.archived = archived;
    if (archived) cur.pinned = false;
    touch('archived');
    const id = await closeWith();
    if (id) toast(archived ? 'Note archived' : 'Note unarchived', 'Undo',
      () => patchNote(id, undoPatch({ archived: !archived }, pinned)));
  }

  // closeWith closes the editor after a toolbar action. If the note stays
  // open, because the save failed, the editor shows its new state.
  async function closeWith() {
    const id = await closeEditor({ keepBlank: true });
    if (cur) fillEditor();
    return id;
  }

  async function edTrash() {
    const { pinned } = cur;
    cur.trashed = true;
    cur.pinned = false;
    touch('trashed');
    const id = await closeWith();
    if (id) toast('Note moved to Trash', 'Undo', () => patchNote(id, undoPatch({ trashed: false }, pinned)));
  }

  async function edRestore() {
    cur.trashed = false;
    touch('trashed');
    if (await closeWith()) toast('Note restored');
  }

  async function edDeleteForever() {
    if (!confirm('Delete this note forever?')) return;
    const id = cur.id;
    dropEditor();
    await deleteForever(id);
  }

  function toggleChecklist() {
    if (cur.checklist) {
      cur.body = itemsToBody(cur.items);
      cur.items = [];
      cur.checklist = false;
    } else {
      cur.items = textToItems(cur.body);
      cur.body = '';
      cur.checklist = true;
    }
    touch('checklist', 'items', 'body');
    closePops();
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
      rows.push(addRow());
    }
    if (done.length) {
      rows.push(h('div', { class: 'done-hdr' }, `${done.length} completed item${done.length > 1 ? 's' : ''}`));
      rows.push(...done.map((it) => itemRow(it, ro)));
    }
    els.list.replaceChildren(...rows);
  }

  function itemRow(it, ro) {
    const row = h('div', { class: 'item' }, h('input', { type: 'text', class: 'item-text', value: it.text, readOnly: ro, maxlength: ITEM_MAX }));
    fillRow(row, it, ro);
    return row;
  }

  // fillRow makes row, which holds a text input, the row of item it.
  function fillRow(row, it, ro) {
    const tx = row.querySelector('.item-text');
    const cb = h('input', {
      type: 'checkbox', checked: it.done, disabled: ro, 'aria-label': 'Done',
      onchange: () => { it.done = cb.checked; touch('items'); renderList(); },
    });
    tx.setAttribute('aria-label', 'List item');
    tx.addEventListener('input', () => { it.text = tx.value; touch('items'); });
    // Enter and Backspace change the list, so a note in the trash gets none.
    if (!ro) tx.addEventListener('keydown', (e) => itemKey(e, it, tx));
    row.classList.toggle('done', !!it.done);
    row.dataset.id = it.id;
    row.prepend(cb);
    if (!ro) {
      row.append(iconBtn('close', 'Delete item', () => {
        cur.items = cur.items.filter((i) => i !== it);
        touch('items');
        renderList();
      }, 'item-del'));
    }
  }

  // addRow is the empty row at the end. When the user types in it, it becomes
  // the row of a new item and a new empty row follows. The input itself stays
  // in the page: replacing it would break typing in Japanese or Chinese.
  function addRow() {
    const tx = h('input', { type: 'text', class: 'item-text', placeholder: 'List item', 'aria-label': 'New list item', maxlength: ITEM_MAX });
    const row = h('div', { class: 'item add' }, icon('plus'), tx);
    tx.addEventListener('input', () => {
      const it = { id: rid(), text: tx.value, done: false };
      cur.items.push(it);
      touch('items');
      row.classList.remove('add');
      row.querySelector('.ic').remove();
      tx.removeAttribute('placeholder');
      fillRow(row, it, false);
      row.after(addRow());
    }, { once: true });
    return row;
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
    const input = els.list.querySelector(`[data-id="${CSS.escape(id)}"] .item-text`);
    input.focus();
    input.setSelectionRange(pos, pos);
  }

  // ----- images -----

  function addImages(files) {
    const ed = cur;
    for (const file of files) {
      const p = api.uploadImage(file)
        .then((img) => {
          if (cur !== ed) return;
          ed.images = [...ed.images, img];
          touch('images');
        })
        .catch((e) => toast(`Could not add image: ${e.message}`))
        .finally(() => {
          uploads.delete(p);
          if (cur === ed) { renderEdImages(); updateMeta(); }
        });
      uploads.add(p);
    }
    renderEdImages();
    updateMeta();
  }

  // Images pasted, dropped or picked go into the open note, or start a new one.
  function receiveImages(files) {
    if (!files.length) return false;
    if (els.dialog.open) {
      if (cur.trashed) return false;
    } else {
      if (els.composer.hidden) return false;
      newDraft(false, false); // no keyboard popping up on a phone
    }
    addImages(files);
    return true;
  }

  function renderEdImages() {
    const ro = cur.trashed;
    const placeholders = [...uploads].map(() => h('div', { class: 'img uploading' }, h('span', null, 'Uploading…')));
    const grid = imageGrid(cur.images, Infinity, placeholders);
    grid.querySelectorAll('.img:not(.uploading)').forEach((tile, i) => {
      const img = cur.images[i];
      const link = h('a', { href: imageURL(img), target: '_blank', rel: 'noopener', title: 'Open full size' });
      link.append(...tile.childNodes);
      tile.append(link);
      if (!ro) {
        tile.append(iconBtn('trash', 'Remove image', () => {
          cur.images = cur.images.filter((x) => x !== img);
          touch('images');
          renderEdImages();
        }, 'small img-del'));
      }
    });
    els.images.dataset.n = grid.dataset.n;
    els.images.replaceChildren(...grid.childNodes);
    els.images.hidden = !els.images.childElementCount;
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
        type: 'button', class: `swatch${cur.color === c.id ? ' selected' : ''}`, 'data-color': c.id,
        title: c.name, 'aria-label': c.name, 'aria-pressed': String(cur.color === c.id),
        onclick: () => {
          cur.color = c.id;
          els.dialog.dataset.color = c.id;
          touch('color');
          renderPalette();
        },
      }, cur.color === c.id ? icon('check') : null)));
  }

  const labelQuery = () => els.labelInput.value.trim().replace(/\s+/g, ' ');

  function renderLabelPop() {
    const q = labelQuery();
    const all = sortLabels([...labelsInUse(state.notes.values()), ...cur.labels]);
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
      opts.push(h('button', { type: 'button', class: 'create', onclick: () => addLabel(q) }, icon('plus'), h('span', null, `Create "${q}"`)));
    }
    els.labelOptions.replaceChildren(...opts);
  }

  function addLabel(typed) {
    // Reuse the spelling of a label that differs only in case.
    const known = [...cur.labels, ...labelsInUse(state.notes.values())];
    const name = known.find((l) => l.toLowerCase() === typed.toLowerCase()) ?? typed;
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
    // Showing it again moves the popover above any open dialog.
    if (t.showPopover) {
      if (t.matches(':popover-open')) t.hidePopover();
      t.showPopover();
    } else {
      t.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? opt.toastActionDelay : opt.toastDelay);
  }

  function hideToast() {
    if (els.toast.hidePopover) els.toast.hidePopover();
    else els.toast.hidden = true;
  }

  // The async clipboard API needs HTTPS (or localhost), which a LAN address
  // usually is not, so fall back to the old execCommand route.
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = h('textarea', { class: 'copy-helper' });
      ta.value = text;
      (els.dialog.open ? els.dialog : document.body).append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) { toast('Copy failed'); return; }
    }
    toast('Copied to clipboard');
  }

  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode or full */ } },
  };

  // ---------- wiring ----------

  function wire() {
    document.querySelectorAll('[data-icon]').forEach((el) => el.prepend(icon(el.dataset.icon)));

    if (storage.get('collapsed') === '1') document.body.classList.add('collapsed');
    els.menuBtn.addEventListener('click', () => {
      if (matchMedia(`(max-width: ${opt.narrowWidth}px)`).matches) {
        document.body.classList.toggle('drawer');
      } else {
        const c = document.body.classList.toggle('collapsed');
        storage.set('collapsed', c ? '1' : '0');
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
    // On a phone the file picker also offers the camera and the photo library.
    els.newImage.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', () => {
      receiveImages(imageFiles(els.fileInput.files));
      els.fileInput.value = '';
    });
    els.emptyTrash.addEventListener('click', emptyTrash);

    els.title.addEventListener('input', () => { cur.title = els.title.value; touch('title'); });
    els.title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        (cur.checklist ? els.list.querySelector('.item-text') : els.body)?.focus();
      }
    });
    els.body.addEventListener('input', () => { cur.body = els.body.value; touch('body'); autoGrow(); });
    els.pin.addEventListener('click', togglePin);
    els.close.addEventListener('click', () => closeEditor());
    let pressed = null;
    els.dialog.addEventListener('mousedown', (e) => { pressed = e.target; });
    els.dialog.addEventListener('cancel', (e) => {
      // The file input is inside the dialog, and closing its picker without a
      // choice sends a cancel event too.
      if (e.target !== els.dialog) return;
      e.preventDefault();
      if (!els.palette.hidden || !els.labelPop.hidden) closePops();
      else closeEditor();
    });
    els.dialog.addEventListener('click', (e) => {
      // A click on the backdrop. Selecting text with the mouse and letting go
      // outside the editor also sends a click here, but it starts inside.
      if (e.target === els.dialog && pressed === els.dialog) closeEditor();
    });
    // In the capture phase, because a button in a popup may replace itself
    // when it is clicked, and then it is no longer inside the popup.
    els.dialog.addEventListener('click', (e) => {
      if (!e.target.closest('.pop, .ed-tools')) closePops();
    }, true);
    els.labelInput.addEventListener('input', renderLabelPop);
    els.labelInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const q = labelQuery();
        if (q) addLabel(q);
      }
    });

    // Paste works over plain HTTP because it reads the paste event, not the
    // async clipboard API.
    document.addEventListener('paste', (e) => {
      const files = pastedImages(e.clipboardData);
      if (!files.length) return;
      if (!els.dialog.open && e.target.closest?.('input, textarea')) return;
      if (receiveImages(files)) e.preventDefault();
    });
    document.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault(); // never navigate away to the dropped file
      receiveImages(imageFiles(e.dataTransfer.files));
    });

    document.addEventListener('keydown', (e) => {
      if (els.dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest('input, textarea, [contenteditable]')) return;
      if (e.key === '/') { e.preventDefault(); els.search.focus(); }
      else if (e.key === 'c' && !els.composer.hidden) { e.preventDefault(); newDraft(false); }
      else if (e.key === 'l' && !els.composer.hidden) { e.preventDefault(); newDraft(true); }
    });

    // Save before the tab goes away (e.g. a phone switching apps).
    // A hidden tab also gives up its event stream: browsers allow only about 6
    // connections to one server, so many open tabs would block each other.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { connect(); return; }
      if (pending.size) flush();
      disconnect();
    });
    window.addEventListener('beforeunload', (e) => {
      if (pending.size || saving || queued.size || uploads.size) { flush(); e.preventDefault(); }
    });

    window.addEventListener('hashchange', () => { route(); render(); window.scrollTo(0, 0); });

    // Re-flow the masonry columns when the available width changes.
    let lastCols = '';
    new ResizeObserver(() => {
      const w = els.othersGrid.clientWidth;
      const cols = columnCount(w, gap()) + (w < 600 ? 'f' : '');
      if (cols !== lastCols) { lastCols = cols; render(); }
    }).observe(els.main);
  }

  function start() {
    wire();
    route();
    render();
    load();
    if (!document.hidden) connect();
  }

  // stop closes the event stream; the page itself stays as it is.
  function stop() {
    disconnect();
    clearTimeout(saveTimer);
    clearTimeout(toastTimer);
  }

  return { start, stop, flush, closeEditor };
}
