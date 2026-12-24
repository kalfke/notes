import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { settle } from './setup.js';
import { $, card, navigate, press, same, startApp, stopApp, tool, type } from './app-helpers.js';

afterEach(stopApp);

const texts = () => [...$('ed-list').querySelectorAll('.item:not(.add) .item-text')].map((i) => i.value);
const input = (i) => $('ed-list').querySelectorAll('.item:not(.add) .item-text')[i];
const addRow = () => $('ed-list').querySelector('.add .item-text');

test('a new list: add, split, merge and move between items', async () => {
  const { server } = await startApp();
  $('new-list').click();
  same(document.activeElement, addRow());
  type(addRow(), 'milk');
  assert.deepEqual(texts(), ['milk']);
  same(document.activeElement, input(0));
  type(addRow(), 'eggs');

  // Enter splits at the cursor.
  input(0).setSelectionRange(2, 2);
  assert.ok(press(input(0), 'Enter').defaultPrevented);
  assert.deepEqual(texts(), ['mi', 'lk', 'eggs']);
  same(document.activeElement, input(1));

  // Backspace at the start merges into the item above.
  input(1).setSelectionRange(0, 0);
  press(input(1), 'Backspace');
  assert.deepEqual(texts(), ['milk', 'eggs']);
  assert.equal(input(0).selectionStart, 2);

  // Not at the start, or no item above: nothing happens.
  input(1).setSelectionRange(1, 1);
  press(input(1), 'Backspace');
  input(0).setSelectionRange(0, 0);
  assert.equal(press(input(0), 'Backspace').defaultPrevented, false);
  press(input(0), 'Enter', { isComposing: true });
  assert.deepEqual(texts(), ['milk', 'eggs']);

  press(input(0), 'ArrowDown');
  same(document.activeElement, input(1));
  press(input(1), 'ArrowUp');
  same(document.activeElement, input(0));
  assert.equal(press(input(0), 'ArrowUp').defaultPrevented, false, 'no item above');
  press(input(0), 'x');

  type(input(1), 'bread');
  await settle();
  const saved = server.requests.at(-1).body;
  assert.deepEqual((saved.items ?? []).map((i) => i.text), ['milk', 'bread']);
});

test('ticking items moves them to the completed group', async () => {
  const { server } = await startApp({
    notes: [{ id: 'a', checklist: true, items: [{ id: 'x', text: 'x', done: false }, { id: 'y', text: 'y', done: false }] }],
  });
  card('a').querySelector('.card-list span').click();
  $('ed-list').querySelector('[data-id="x"] input[type=checkbox]').click();
  assert.equal($('ed-list').querySelector('.done-hdr').textContent, '1 completed item');
  $('ed-list').querySelector('[data-id="y"] input[type=checkbox]').click();
  assert.equal($('ed-list').querySelector('.done-hdr').textContent, '2 completed items');
  // Merging only joins items of the same group.
  const y = $('ed-list').querySelector('[data-id="y"] .item-text');
  y.setSelectionRange(0, 0);
  press(y, 'Backspace');
  assert.equal($('ed-list').querySelector('[data-id="x"] .item-text').value, 'xy');

  $('ed-list').querySelector('[data-id="x"] button[title="Delete item"]').click();
  await settle();
  assert.deepEqual(server.notes.get('a').items, []);
});

test('switching between text and checkboxes', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', body: 'a\n[x] b\n\n- c' }] });
  card('a').querySelector('.card-body').click();
  tool('Show checkboxes').click();
  assert.deepEqual(texts(), ['a', 'c', 'b']);
  same(document.activeElement, addRow());
  assert.equal($('ed-body').hidden, true);
  await settle();
  assert.equal(server.notes.get('a').checklist, true);
  assert.equal(server.notes.get('a').body, '');

  tool('Show as text').click();
  assert.equal($('ed-body').value, 'a\n[x] b\nc', 'a checked item keeps its mark');
  same(document.activeElement, $('ed-body'));
  await settle();
  assert.equal(server.notes.get('a').checklist, false);

  // Enter in the title goes to the first item of a list.
  tool('Show checkboxes').click();
  assert.equal($('ed-list').querySelector('.done .item-text').value, 'b');
  press($('ed-title'), 'Enter');
  same(document.activeElement, input(0));
});

test('a list in the trash cannot be changed', async () => {
  await startApp({ notes: [{ id: 'a', trashed: true, checklist: true, items: [{ id: 'x', text: 'one' }, { id: 'y', text: 'two' }] }] });
  await navigate('#trash');
  card('a').querySelector('.card-list span').click();
  same(addRow(), null);
  assert.equal(input(0).readOnly, true);
  assert.equal($('ed-list').querySelector('input[type=checkbox]').disabled, true);
  same($('ed-list').querySelector('button'), null);
  input(1).setSelectionRange(0, 0);
  press(input(1), 'Backspace');
  press(input(0), 'Enter');
  assert.deepEqual(texts(), ['one', 'two']);
});

test('typing in the empty row keeps the same input, so composed text works', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x', checklist: true }] });
  card('a').querySelector('.card-title').click();
  const row = addRow();
  row.focus();
  type(row, 'に');
  type(row, '日本');
  same(input(0), row);
  same(document.activeElement, row);
  assert.ok(addRow(), 'a new empty row follows');
  await settle();
  assert.deepEqual(server.notes.get('a').items.map((i) => i.text), ['日本']);
  $('ed-list').querySelector('button[title="Delete item"]').click();
  assert.deepEqual(texts(), []);
});

test('changes to items carry the old items for the server to merge', async () => {
  const items = [{ id: 'x', text: 'x', done: false }];
  const { server } = await startApp({ notes: [{ id: 'a', checklist: true, items }] });
  card('a').querySelector('.check').click();
  await settle();
  assert.deepEqual(server.requests.at(-1).body.base, { items });

  card('a').querySelector('.card-list li').click();
  type(input(0), 'x2');
  await settle();
  assert.deepEqual(server.requests.at(-1).body.base, { items: [{ ...items[0], done: true }] });
  // Switching to text replaces everything.
  tool('Show as text').click();
  await settle();
  assert.equal(server.requests.at(-1).body.base, undefined);
});
