import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPatch, clone, columnCount, filterNotes, fmtTime, isBlank, itemsToText, labelsInUse, newNote, noteId,
  noteText, rid, routeFromHash, sortLabels, textToItems,
} from '../static/js/notes.js';

const note = (o) => newNote({ id: 'x', created: '2026-01-01T00:00:00Z', ...o });

test('rid makes distinct ids', () => {
  const a = rid();
  assert.match(a, /^[a-z0-9]+$/);
  assert.notEqual(a, rid());
});

test('noteId makes distinct ids in the server format', () => {
  const a = noteId();
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.notEqual(a, noteId());
});

test('clone is deep', () => {
  const a = { items: [{ text: 'x' }] };
  const b = clone(a);
  b.items[0].text = 'y';
  assert.equal(a.items[0].text, 'x');
});

test('isBlank', () => {
  assert.equal(isBlank(note({})), true);
  assert.equal(isBlank(note({ title: ' ', body: '\n', items: [{ text: ' ' }] })), true);
  assert.equal(isBlank(note({ title: 't' })), false);
  assert.equal(isBlank(note({ body: 'b' })), false);
  assert.equal(isBlank(note({ items: [{ text: 'i' }] })), false);
  assert.equal(isBlank(note({ images: [{ id: 'a.png' }] })), false);
});

test('noteText', () => {
  assert.equal(noteText(note({ title: 'T', body: 'B' })), 'T\n\nB');
  assert.equal(noteText(note({ body: 'B' })), 'B');
  assert.equal(noteText(note({ checklist: true, items: [{ text: 'a', done: true }, { text: 'b' }] })), '[x] a\n[ ] b');
});

test('fmtTime', () => {
  const now = new Date(2026, 5, 15, 12, 0);
  assert.doesNotMatch(fmtTime(new Date(2026, 5, 15, 9, 30).toISOString(), now), /2026|Jun/);
  const sameYear = fmtTime(new Date(2026, 0, 2, 9, 30).toISOString(), now);
  assert.match(sameYear, /Jan/);
  assert.doesNotMatch(sameYear, /2026/);
  assert.match(fmtTime(new Date(2024, 0, 2).toISOString(), now), /2024/);
  assert.ok(fmtTime(new Date().toISOString())); // default "now"
});

test('labelsInUse skips trashed notes and sorts without case', () => {
  const notes = [note({ labels: ['b', 'A'] }), note({ labels: ['c'], trashed: true }), note({ labels: ['b'] })];
  assert.deepEqual(labelsInUse(notes), ['A', 'b']);
  assert.deepEqual(sortLabels(['b', 'a', 'B', 'a']), ['a', 'b', 'B']);
});

test('filterNotes by view, label and query', () => {
  const notes = [
    note({ id: 'a', title: 'apple', created: '2026-01-02T00:00:00Z' }),
    note({ id: 'b', body: 'banana', labels: ['Fruit'], created: '2026-01-03T00:00:00Z' }),
    note({ id: 'c', archived: true, labels: ['Fruit'] }),
    note({ id: 'd', trashed: true, labels: ['Fruit'] }),
    note({ id: 'e', created: '2026-01-02T00:00:00Z' }),
  ];
  const ids = (o) => filterNotes(notes, o).map((n) => n.id);
  assert.deepEqual(ids({ view: 'notes' }), ['b', 'a', 'e']);
  assert.deepEqual(ids({ view: 'archive' }), ['c']);
  assert.deepEqual(ids({ view: 'trash' }), ['d']);
  assert.deepEqual(ids({ view: 'label', label: 'Fruit' }), ['b', 'c'], 'archived notes show under their label');
  assert.deepEqual(ids({ view: 'notes', query: ' APP ' }), ['a']);
  assert.deepEqual(ids({ view: 'notes', query: 'fru' }), ['b']);
  assert.deepEqual(ids({ view: 'notes', query: 'zzz' }), []);
});

test('search ignores the checkbox marks', () => {
  const list = note({ id: 'a', checklist: true, items: [{ id: '1', text: 'Milk', done: true }] });
  const found = (query) => filterNotes([list], { view: 'notes', query }).length;
  assert.equal(found('milk'), 1);
  assert.equal(found('x'), 0);
  assert.equal(found('['), 0);
});

test('applyPatch follows the server rules', () => {
  assert.equal(applyPatch(note({ pinned: true }), { archived: true }).pinned, false);
  assert.equal(applyPatch(note({ pinned: true }), { trashed: true }).pinned, false);
  assert.equal(applyPatch(note({ archived: true }), { pinned: true }).archived, false);
  assert.equal(applyPatch(note({ archived: true }), { title: 'x' }).archived, true);
});

test('textToItems and itemsToText', () => {
  let i = 0;
  const items = textToItems('a\n\n- [x] b\n* [ ] c\n[X] d\n• e', () => `id${i++}`);
  assert.deepEqual(items, [
    { id: 'id0', text: 'a', done: false },
    { id: 'id1', text: 'b', done: true },
    { id: 'id2', text: 'c', done: false },
    { id: 'id3', text: 'd', done: true },
    { id: 'id4', text: 'e', done: false },
  ]);
  assert.equal(itemsToText(items), 'a\nb\nc\nd\ne');
  assert.match(textToItems('x')[0].id, /^[a-z0-9]+$/);
});

test('textToItems removes only real list markers', () => {
  const texts = (s) => textToItems(s).map((i) => i.text);
  assert.deepEqual(texts('-5 degrees\n--force\n*bold*'), ['-5 degrees', '--force', '*bold*']);
  assert.deepEqual(texts('- a\n* b\n•c\n-[x] d'), ['a', 'b', 'c', 'd']);
});

test('routeFromHash', () => {
  assert.deepEqual(routeFromHash('#label/100%'), { view: 'label', label: '100%' }, 'bad escape');
  assert.deepEqual(routeFromHash(''), { view: 'notes', label: null });
  assert.deepEqual(routeFromHash('#archive'), { view: 'archive', label: null });
  assert.deepEqual(routeFromHash('#trash'), { view: 'trash', label: null });
  assert.deepEqual(routeFromHash('#label/My%20Work'), { view: 'label', label: 'My Work' });
  assert.deepEqual(routeFromHash('#nonsense'), { view: 'notes', label: null });
});

test('columnCount', () => {
  assert.equal(columnCount(200, 16), 1);
  assert.equal(columnCount(400, 16), 2);
  assert.equal(columnCount(1200, 16), 4);
  assert.equal(columnCount(600, 2000), 1);
});
