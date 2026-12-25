// The editor dialog: the open note, saving it, and its toolbar.

import { ApiError } from './api.js';
import { createChecklist } from './checklist.js';
import { h, icon, iconBtn } from './dom.js';
import { imageGrid, imageURL } from './images.js';
import {
  FIELDS, clone, contentOf, fmtTime, isBlank, itemsToBody, newNote, noteId, noteText, textToItems, undoPatch,
} from './notes.js';
import { createPopups } from './popups.js';

export function createEditor({ els, sync, ui, views, saveDelay, retryDelay }) {
  const { api, notes, load, accept, enqueue, patchNote, deleteForever } = sync;
  const { toast, copyText } = ui;

  let cur = null;             // working copy of the note being edited
  let base = null;            // body and items as the server had them when the edits began
  let opened = null;          // the content before the edits, to restore a cleared note
  const pending = new Set();  // fields changed since the last save
  const inflight = new Set(); // fields in the save that is running now
  const uploads = new Set();  // image uploads in progress for the open note
  let saveTimer = null;
  let saving = 0;
  let status = '';

  const { renderList, focusItem, focusNew } = createChecklist({ els, note: () => cur, touch });
  const {
    closePops, togglePalette, toggleLabels, anyOpen, refreshPops, renderEdLabels, wirePops,
  } = createPopups({ els, notes, note: () => cur, touch });

  function openEditor(id, draft, focus = true) {
    cur = id ? clone(notes.get(id)) : draft;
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
    if (!id && focus) { if (cur.checklist) focusNew(); else els.body.focus(); };
  }

  function newDraft(checklist, focus = true) {
    // The id for the first save is fixed now, so a repeated save cannot make a
    // second note. The note gets its id only when the server has it.
    const draftId = noteId();
    openEditor(null, newNote({ draftId, checklist, labels: views.label ? [views.label] : [] }), focus);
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
          iconBtn('palette', 'Background options', () => togglePalette()),
          iconBtn('image', 'Add image', () => els.fileInput.click()),
          iconBtn(cur.checklist ? 'notes' : 'checkbox', cur.checklist ? 'Show as text' : 'Show checkboxes', toggleChecklist),
          iconBtn('label', 'Labels', () => toggleLabels()),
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
    saveTimer = setTimeout(flush, saveDelay);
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
        if (!refused(e)) saveTimer = setTimeout(flush, retryDelay);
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
    views.render();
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
    views.render();
    // The dialog gives the focus back to the old card, which is replaced now.
    const active = document.activeElement;
    if (ed.id && !cur && (active === document.body || els.dialog.contains(active))) views.focusCard(ed.id);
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
    if (!cur?.id) return;
    const n = notes.get(cur.id);
    if (!n) { remoteDeleted(); return; }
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
    else if (inList) focusNew();

    if (cur.trashed) closePops();
    refreshPops();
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
    if (cur.checklist) focusNew();
    else els.body.focus();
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

  // ----- wiring -----

  function wire() {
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
      if (anyOpen()) closePops();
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
    wirePops();
  }

  return {
    openEditor, newDraft, receiveImages, flush, closeEditor, syncEditor, wire,
    stop: () => clearTimeout(saveTimer),
    get unsaved() { return pending.size > 0; },
    get busy() { return pending.size > 0 || saving > 0 || uploads.size > 0; },
  };
}
