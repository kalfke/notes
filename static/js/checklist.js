// The checklist in the editor.

import { h, icon, iconBtn } from './dom.js';
import { rid } from './notes.js';

const ITEM_MAX = 10_000; // characters, the same limit as on the server

// createChecklist edits the items of note(), the note that is open, and calls
// touch when it changed them.
export function createChecklist({ els, note, touch }) {
  function renderList() {
    const ro = note().trashed;
    const open = note().items.filter((i) => !i.done);
    const done = note().items.filter((i) => i.done);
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
        note().items = note().items.filter((i) => i !== it);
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
      note().items.push(it);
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
    const idx = note().items.indexOf(it);
    if (e.key === 'Enter') {
      // Split the item at the cursor, like a text editor.
      e.preventDefault();
      const pos = tx.selectionStart;
      const next = { id: rid(), text: it.text.slice(pos), done: false };
      it.text = it.text.slice(0, pos);
      note().items.splice(idx + 1, 0, next);
      touch('items');
      renderList();
      focusItem(next.id, 0);
    } else if (e.key === 'Backspace' && tx.selectionStart === 0 && tx.selectionEnd === 0) {
      // Merge into the previous item in the same group.
      const prev = note().items.slice(0, idx).reverse().find((i) => i.done === it.done);
      if (!prev) return;
      e.preventDefault();
      const caret = prev.text.length;
      prev.text += it.text;
      note().items.splice(idx, 1);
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

  const focusNew = () => els.list.querySelector('.add .item-text')?.focus();

  return { renderList, focusItem, focusNew };
}
