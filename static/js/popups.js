// The color and label popups of the editor, and the label chips.

import { h, icon } from './dom.js';
import { COLORS, labelsInUse, sortLabels } from './notes.js';

// createPopups changes note(), the note that is open, and calls touch after
// each change. notes is every note, for the labels in use.
export function createPopups({ els, notes, note, touch }) {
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
        type: 'button', class: `swatch${note().color === c.id ? ' selected' : ''}`, 'data-color': c.id,
        title: c.name, 'aria-label': c.name, 'aria-pressed': String(note().color === c.id),
        onclick: () => {
          note().color = c.id;
          els.dialog.dataset.color = c.id;
          touch('color');
          renderPalette();
        },
      }, note().color === c.id ? icon('check') : null)));
  }

  const labelQuery = () => els.labelInput.value.trim().replace(/\s+/g, ' ');

  function renderLabelPop() {
    const q = labelQuery();
    const all = sortLabels([...labelsInUse(notes.values()), ...note().labels]);
    const shown = all.filter((l) => l.toLowerCase().includes(q.toLowerCase()));
    const opts = shown.map((l) => {
      const cb = h('input', {
        type: 'checkbox', checked: note().labels.includes(l),
        onchange: () => {
          note().labels = cb.checked ? [...note().labels, l] : note().labels.filter((x) => x !== l);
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
    const known = [...note().labels, ...labelsInUse(notes.values())];
    const name = known.find((l) => l.toLowerCase() === typed.toLowerCase()) ?? typed;
    if (!note().labels.includes(name)) {
      note().labels = [...note().labels, name];
      touch('labels');
    }
    els.labelInput.value = '';
    renderEdLabels();
    renderLabelPop();
    els.labelInput.focus();
  }

  function renderEdLabels() {
    els.labels.replaceChildren(...note().labels.map((l) =>
      h('span', { class: 'chip', title: l }, l,
        note().trashed ? null : h('button', {
          type: 'button', title: 'Remove label', 'aria-label': `Remove label ${l}`,
          onclick: () => {
            note().labels = note().labels.filter((x) => x !== l);
            touch('labels');
            renderEdLabels();
            if (!els.labelPop.hidden) renderLabelPop();
          },
        }, icon('close')))));
  }

  const togglePalette = () => togglePop(els.palette, renderPalette);
  const toggleLabels = () => togglePop(els.labelPop, renderLabelPop);
  const anyOpen = () => !els.palette.hidden || !els.labelPop.hidden;

  // refreshPops shows a change from another device in the open popup.
  function refreshPops() {
    if (!els.palette.hidden) renderPalette();
    if (!els.labelPop.hidden) renderLabelPop();
  }

  function wirePops() {
    els.labelInput.addEventListener('input', renderLabelPop);
    els.labelInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const q = labelQuery();
        if (q) addLabel(q);
      }
    });
  }

  return { closePops, togglePalette, toggleLabels, anyOpen, refreshPops, renderEdLabels, wirePops };
}
