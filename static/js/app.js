// The notes app: connects the parts and the events of the whole page.
//
//   sync.js    notes on the server, live changes
//   views.js   sidebar and cards
//   editor.js  the open note, with checklist.js and popups.js
//   ui.js      messages, clipboard, settings

import { icon } from './dom.js';
import { createEditor } from './editor.js';
import { imageFiles, pastedImages } from './images.js';
import { createSync } from './sync.js';
import { createUI, findElements, storage } from './ui.js';
import { createViews } from './views.js';

const DEFAULTS = {
  saveDelay: 500,       // autosave after typing stops for this long
  retryDelay: 3000,     // retry a failed save or connection after this long
  toastDelay: 3000,
  toastActionDelay: 6000,
  narrowWidth: 800,     // below this the sidebar is a drawer
};

export function createApp(options = {}) {
  const opt = { ...DEFAULTS, ...options };
  const els = findElements();
  const ui = createUI(els, opt);
  const sync = createSync({
    retryDelay: opt.retryDelay,
    toast: ui.toast,
    onConnection: setConn,
    onChange: () => views.render(),
    onSync: () => { editor.syncEditor(); views.render(); },
  });
  const views = createViews({ els, sync, ui, openEditor: (id) => editor.openEditor(id) });
  const editor = createEditor({ els, sync, ui, views, saveDelay: opt.saveDelay, retryDelay: opt.retryDelay });

  function setConn(ok) {
    els.conn.className = `conn ${ok ? 'ok' : 'bad'}`;
    els.conn.title = ok ? 'Live sync connected' : 'Disconnected — reconnecting…';
  }

  function wire() {
    document.querySelectorAll('[data-icon]').forEach((el) => el.prepend(icon(el.dataset.icon)));

    if (storage.get('collapsed') === '1') document.body.classList.add('collapsed');
    els.menuBtn.addEventListener('click', () => {
      if (matchMedia(`(max-width: ${opt.narrowWidth}px)`).matches) {
        document.body.classList.toggle('drawer');
      } else {
        const c = document.body.classList.toggle('collapsed');
        storage.set('collapsed', c ? '1' : '0');
        views.render();
      }
    });
    els.scrim.addEventListener('click', () => document.body.classList.remove('drawer'));

    els.search.addEventListener('input', () => {
      views.search(els.search.value);
    });
    els.searchClear.addEventListener('click', () => {
      els.search.value = '';
      views.search('');
      els.search.focus();
    });

    els.newNote.addEventListener('click', () => editor.newDraft(false));
    els.newList.addEventListener('click', () => editor.newDraft(true));
    // On a phone the file picker also offers the camera and the photo library.
    els.newImage.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', () => {
      editor.receiveImages(imageFiles(els.fileInput.files));
      els.fileInput.value = '';
    });
    els.emptyTrash.addEventListener('click', sync.emptyTrash);

    // Paste works over plain HTTP because it reads the paste event, not the
    // async clipboard API.
    document.addEventListener('paste', (e) => {
      const files = pastedImages(e.clipboardData);
      if (!files.length) return;
      if (!els.dialog.open && e.target.closest?.('input, textarea')) return;
      if (editor.receiveImages(files)) e.preventDefault();
    });
    document.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault(); // never navigate away to the dropped file
      editor.receiveImages(imageFiles(e.dataTransfer.files));
    });

    document.addEventListener('keydown', (e) => {
      if (els.dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest('input, textarea, [contenteditable]')) return;
      if (e.key === '/') { e.preventDefault(); els.search.focus(); }
      else if (e.key === 'c' && !els.composer.hidden) { e.preventDefault(); editor.newDraft(false); }
      else if (e.key === 'l' && !els.composer.hidden) { e.preventDefault(); editor.newDraft(true); }
    });

    // Save before the tab goes away (e.g. a phone switching apps).
    // A hidden tab also gives up its event stream: browsers allow only about 6
    // connections to one server, so many open tabs would block each other.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { sync.connect(); return; }
      if (editor.unsaved) editor.flush();
      sync.disconnect();
    });
    window.addEventListener('beforeunload', (e) => {
      if (editor.busy || sync.busy) { editor.flush(); e.preventDefault(); }
    });

    window.addEventListener('hashchange', () => { views.route(); views.render(); window.scrollTo(0, 0); });

    new ResizeObserver(views.resized).observe(els.main);
    editor.wire();
  }

  function start() {
    wire();
    views.route();
    views.render();
    sync.load();
    if (!document.hidden) sync.connect();
  }

  // stop closes the event stream; the page itself stays as it is.
  function stop() {
    sync.disconnect();
    editor.stop();
    ui.stop();
  }

  return { start, stop, flush: editor.flush, closeEditor: editor.closeEditor };
}
