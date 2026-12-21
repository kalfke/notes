import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fullNote, settle } from './setup.js';
import { $, card, cards, editorOpen, same, startApp, stopApp, toastText, type } from './app-helpers.js';

afterEach(stopApp);

const open = (id) => card(id).querySelector('.card-title').click();
const upsert = (es, note) => es.emit({ type: 'upsert', origin: 'other', note: fullNote(note) });

test('the connection dot follows the event stream', async () => {
  const { es, app } = await startApp();
  assert.ok($('conn').classList.contains('ok'));
  es.fail();
  assert.ok($('conn').classList.contains('bad'));
  assert.match($('conn').title, /^Disconnected/);
  es.open();
  assert.ok($('conn').classList.contains('ok'));
  await settle(); // opening the stream reloads the notes
  app.stop();
  assert.ok(es.closed);
});

test('changes from other devices show up', async () => {
  const { es } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  upsert(es, { id: 'b', title: 'B' });
  assert.equal(cards().length, 2);
  upsert(es, { id: 'a', title: 'A2' });
  assert.equal(card('a').querySelector('.card-title').textContent, 'A2');
  es.emit({ type: 'delete', origin: 'other', ids: ['a', 'b'] });
  assert.equal(cards().length, 0);
});

test('events caused by this tab are ignored', async () => {
  const { server, es } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  open('a');
  type($('ed-title'), 'mine');
  await settle();
  const sent = server.requests.find((r) => r.method === 'PATCH');
  const origin = Object.entries(sent.headers).find(([k]) => /client/i.test(k))[1];
  es.emit({ type: 'delete', origin, ids: ['a'] });
  assert.ok(card('a'));
  assert.ok(editorOpen());
});

test('the open note follows remote changes and keeps the cursor', async () => {
  const { es } = await startApp({ notes: [{ id: 'a', title: 'A', body: 'hello' }] });
  open('a');
  $('ed-body').focus();
  $('ed-body').setSelectionRange(2, 4);
  upsert(es, { id: 'a', title: 'A2', body: 'hello world' });
  assert.equal($('ed-title').value, 'A2');
  assert.equal($('ed-body').value, 'hello world');
  assert.deepEqual([$('ed-body').selectionStart, $('ed-body').selectionEnd], [2, 4]);
  same(document.activeElement, $('ed-body'));

  $('ed-body').blur();
  upsert(es, { id: 'a', title: 'A3', body: 'x' });
  assert.equal($('ed-title').value, 'A3');
});

test('a remote change does not overwrite unsaved typing', async () => {
  const { es, server } = await startApp({ notes: [{ id: 'a', title: 'A' }], options: { saveDelay: 10_000 } });
  open('a');
  type($('ed-title'), 'mine');
  upsert(es, { id: 'a', title: 'theirs' });
  assert.equal($('ed-title').value, 'mine');
  $('ed-close').click();
  await settle();
  assert.equal(server.notes.get('a').title, 'mine');
});

test('the editor closes when another device deletes the note', async () => {
  const { es } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  open('a');
  es.emit({ type: 'delete', origin: 'other', ids: ['a'] });
  assert.equal(editorOpen(), false);
  assert.equal(toastText(), 'This note was deleted on another device');
});

test('a note deleted while offline closes on reconnect', async () => {
  const { es, server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  open('a');
  es.fail();
  server.notes.delete('a');
  es.open();
  await settle();
  assert.equal(editorOpen(), false);
  assert.equal(toastText(), 'This note was deleted on another device');
});
