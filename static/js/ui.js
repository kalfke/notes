// Small page services: the elements, short messages, the clipboard and
// settings kept in this browser.

import { h } from './dom.js';

const $ = (id) => document.getElementById(id);

export const findElements = () => ({
  menuBtn: $('menu-btn'), viewTitle: $('view-title'), search: $('search'), searchClear: $('search-clear'),
  conn: $('conn'), sidebar: $('sidebar'), scrim: $('scrim'), main: $('main'), composer: $('composer'),
  newNote: $('new-note'), newList: $('new-list'), newImage: $('new-image'), fileInput: $('file-input'),
  trashBar: $('trash-bar'), emptyTrash: $('empty-trash'),
  pinnedSec: $('pinned-sec'), pinnedGrid: $('pinned-grid'), othersHdr: $('others-hdr'), othersGrid: $('others-grid'),
  empty: $('empty'), toast: $('toast'),
  dialog: $('editor'), images: $('ed-images'), title: $('ed-title'), body: $('ed-body'), list: $('ed-list'),
  labels: $('ed-labels'), meta: $('ed-meta'), pin: $('ed-pin'), tools: $('ed-tools'), close: $('ed-close'),
  palette: $('palette-pop'), labelPop: $('label-pop'), labelInput: $('label-input'), labelOptions: $('label-options'),
});

export function createUI(els, { toastDelay, toastActionDelay }) {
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
    toastTimer = setTimeout(hideToast, action ? toastActionDelay : toastDelay);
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

  return { toast, copyText, stop: () => clearTimeout(toastTimer) };
}

export const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode or full */ } },
};
