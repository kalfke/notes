import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeEventSource, fullNote, settle, sleep, waitFor } from './setup.js';
import { $, btn, card, cards, editorOpen, navigate, same, startApp, stopApp, toastText, tool, type } from './app-helpers.js';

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

test('the open note is brought up to date on reconnect', async () => {
  const { es, server } = await startApp({ notes: [{ id: 'a', title: 'A', body: 'old' }] });
  open('a');
  es.fail();
  server.notes.get('a').body = 'new';
  es.open();
  await settle();
  assert.equal($('ed-body').value, 'new');
});

test('a remote change to another field is merged into unsaved typing', async () => {
  const { app, es, server } = await startApp({ notes: [{ id: 'a', body: 'x' }], options: { saveDelay: 10_000 } });
  card('a').querySelector('.card-body').click();
  type($('ed-body'), '');
  server.notes.get('a').title = 'theirs';
  upsert(es, server.notes.get('a'));
  assert.equal($('ed-title').value, 'theirs');
  assert.equal($('ed-body').value, '');
  await app.closeEditor();
  assert.equal(server.notes.get('a').title, 'theirs', 'the note is not blank, so it is kept');
});

test('a change that arrives only with the save response is merged too', async () => {
  const { app, server } = await startApp({ notes: [{ id: 'a', body: 'x' }], options: { saveDelay: 10_000 } });
  card('a').querySelector('.card-body').click();
  type($('ed-body'), '');
  server.notes.get('a').title = 'theirs';
  await app.closeEditor();
  assert.equal(server.notes.get('a')?.title, 'theirs');
});

test('a remote change keeps the cursor in a list and open popups', async () => {
  const items = [{ id: 'x', text: 'milk', done: false }];
  const { es } = await startApp({ notes: [{ id: 'a', title: 'A', checklist: true, items }] });
  open('a');
  const input = (sel) => $('ed-list').querySelector(`${sel} .item-text`);
  input('[data-id="x"]').focus();
  input('[data-id="x"]').setSelectionRange(2, 2);
  upsert(es, { id: 'a', title: 'A2', checklist: true, items });
  same(document.activeElement, input('[data-id="x"]'));
  assert.equal(document.activeElement.selectionStart, 2);
  // When the item is gone, the cursor goes to the row for a new item.
  upsert(es, { id: 'a', title: 'A2', checklist: true, items: [] });
  same(document.activeElement, input('.add'));

  tool('Labels').click();
  upsert(es, { id: 'a', title: 'A3', checklist: true });
  assert.equal($('label-pop').hidden, false);
  tool('Background options').click();
  upsert(es, { id: 'a', title: 'A3', checklist: true, color: 'red' });
  assert.ok(btn($('palette-pop'), 'Coral').classList.contains('selected'));
  upsert(es, { id: 'a', title: 'A3', checklist: true, trashed: true });
  assert.equal($('palette-pop').hidden, true);
});

test('an older version never replaces a newer one', async () => {
  const { es } = await startApp({ notes: [{ id: 'a', title: 'A', rev: 1 }] });
  upsert(es, { id: 'a', title: 'third', rev: 3 });
  upsert(es, { id: 'a', title: 'second', rev: 2 });
  assert.equal(card('a').querySelector('.card-title').textContent, 'third');
});

test('a late change does not bring back a deleted note', async () => {
  const { es, server } = await startApp({ notes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] });
  es.emit({ type: 'delete', origin: 'other', ids: ['a'] });
  upsert(es, { id: 'a', title: 'late', rev: 9 });
  same(card('a'), null);

  // The same when the deletion is noticed by a reload.
  server.notes.delete('b');
  es.open();
  await settle();
  upsert(es, { id: 'b', title: 'late', rev: 9 });
  same(card('b'), null);

  // The server's list decides, e.g. after a backup was restored.
  server.notes.set('b', fullNote({ id: 'b', title: 'restored' }));
  es.open();
  await settle();
  assert.equal(card('b').querySelector('.card-title').textContent, 'restored');
});

test('a change during a reload is not lost', async () => {
  const { es, server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  const real = globalThis.fetch;
  let release;
  globalThis.fetch = async (...args) => {
    const res = await real(...args); // the list as it was before the change
    await new Promise((r) => { release = r; });
    return res;
  };
  es.open();
  await settle();
  globalThis.fetch = real;
  const b = fullNote({ id: 'b', title: 'B' });
  server.notes.set('b', b);
  upsert(es, b);
  release();
  await settle();
  assert.ok(card('b'));
});

test('a slow reload does not replace a later one', async () => {
  const { es, server } = await startApp({ notes: [{ id: 'a', title: 'old' }] });
  const real = globalThis.fetch;
  let release;
  globalThis.fetch = async (...args) => {
    const res = await real(...args);
    await new Promise((r) => { release = r; });
    return res;
  };
  es.open();
  await settle();
  globalThis.fetch = real;
  server.notes.get('a').title = 'new';
  es.open();
  await settle();
  release();
  await settle();
  assert.equal(card('a').querySelector('.card-title').textContent, 'new');
});

test('a card change that ends after the note was deleted does not bring it back', async () => {
  const { es, server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  const release = server.hold();
  btn(card('a'), 'Pin note').click();
  es.emit({ type: 'delete', origin: 'other', ids: ['a'] });
  release();
  await settle();
  assert.equal(cards().length, 0);
});

test('items ticked faster than the server answers all stay ticked', async () => {
  const items = ['1', '2', '3'].map((id) => ({ id, text: `t${id}`, done: false }));
  const { server } = await startApp({ notes: [{ id: 'a', checklist: true, items }] });
  const real = globalThis.fetch;
  const waiting = [];
  globalThis.fetch = async (...args) => {
    const res = await real(...args);
    await new Promise((r) => { waiting.push(r); });
    return res;
  };
  const tick = (text) => [...card('a').querySelectorAll('.card-list li')]
    .find((li) => li.textContent === text).querySelector('.check').click();
  tick('t1');
  await settle();
  tick('t2');
  await settle();
  waiting.shift()(); // the first answer does not know about the second tick
  await settle();
  tick('t3');
  for (let i = 0; i < 3; i++) {
    await settle();
    waiting.shift()?.();
  }
  await settle();
  assert.deepEqual(server.notes.get('a').items.map((i) => i.done), [true, true, true]);
});

test('a new note is created once when the response is lost', async () => {
  const { server } = await startApp();
  const send = globalThis.fetch;
  let lost = 0;
  globalThis.fetch = async (path, init) => {
    const res = await send(path, init);
    if (init?.method === 'POST' && !lost++) throw new TypeError('network error');
    return res;
  };
  $('new-note').click();
  type($('ed-body'), 'hello');
  await waitFor(() => lost > 1, 'the second try');
  await settle();
  assert.equal(server.notes.size, 1);
  assert.equal(cards().length, 1);
  assert.equal([...server.notes.values()][0].body, 'hello');

  // Later changes go to the same note, and the next draft is a new one.
  type($('ed-body'), 'hello again');
  await settle();
  assert.deepEqual([...server.notes.values()].map((n) => n.body), ['hello again']);
  $('ed-close').click();
  await settle();
  $('new-note').click();
  type($('ed-body'), 'second');
  await settle();
  assert.equal(server.notes.size, 2);
});

test('empty trash waits for a restore that is still being sent', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', trashed: true }, { id: 'b', trashed: true }] });
  await navigate('#trash');
  const send = globalThis.fetch;
  globalThis.fetch = async (path, init) => {
    if (init?.method === 'PATCH') await sleep(20); // a slow request
    return send(path, init);
  };
  btn(card('a'), 'Restore').click();
  $('empty-trash').click();
  await waitFor(() => !server.notes.has('b'), 'the trash to be empty');
  await settle();
  assert.equal(server.notes.get('a')?.trashed, false);
  await navigate('#');
  assert.ok(card('a'));
});

test('empty trash deletes nothing when a restore failed', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', trashed: true }, { id: 'b', trashed: true }] });
  await navigate('#trash');
  server.failNext('PATCH', '/api/notes/a');
  btn(card('a'), 'Restore').click();
  $('empty-trash').click();
  await settle();
  assert.equal(server.notes.size, 2);
  assert.equal(toastText(), 'Could not empty Trash: a restored note was not saved');
  assert.equal(cards().length, 2);
});

test('a stuck request does not block later saves', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] });
  const send = globalThis.fetch;
  let stuck = null;
  globalThis.fetch = (path, init) => {
    if (init.method !== 'PATCH' || stuck) return send(path, init);
    return new Promise((_, reject) => { stuck = () => reject(new Error('the server did not answer')); });
  };
  btn(card('a'), 'Pin note').click();
  await settle();
  open('b');
  type($('ed-title'), 'B2');
  $('ed-close').click();
  await settle();
  assert.equal($('ed-meta').textContent, 'Saving…');
  stuck();
  await settle();
  assert.equal(editorOpen(), false);
  assert.equal(server.notes.get('b').title, 'B2');
});

test('an error in one save does not stop the next ones', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  const send = globalThis.fetch;
  globalThis.fetch = async () => {
    globalThis.fetch = send;
    return new Response('null', { status: 200 }); // an answer that makes the page fail
  };
  open('a');
  type($('ed-title'), 'A2');
  await settle();
  assert.match(toastText(), /^Something went wrong/);
  type($('ed-title'), 'A3');
  await settle();
  assert.equal(server.notes.get('a').title, 'A3');
});

test('after a lost response the page shows what the server stored', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C', trashed: true }] });
  const send = globalThis.fetch;
  globalThis.fetch = async (path, init) => {
    const res = await send(path, init);
    if (init.method !== 'GET') throw new TypeError('network error');
    return res;
  };
  btn(card('a'), 'Pin note').click();
  await settle();
  assert.equal(server.notes.get('a').pinned, true);
  assert.ok(btn(card('a'), 'Unpin note'));
  await navigate('#trash');
  btn(card('c'), 'Delete forever').click();
  await settle();
  same(card('c'), null);
});

test('the event stream is opened again after an error response', async () => {
  const { es } = await startApp({ options: { retryDelay: 20 } });
  es.fail();
  await sleep(30);
  assert.ok(FakeEventSource.last === es, 'the browser retries by itself');
  es.fail(2);
  assert.ok(FakeEventSource.last === es, 'not at once');
  await waitFor(() => FakeEventSource.last !== es, 'a new stream');
  FakeEventSource.last.open();
  await settle();
  assert.ok($('conn').classList.contains('ok'));
});

test('the keyboard focus survives a render', async () => {
  const { es } = await startApp({ notes: [
    { id: 'a', title: 'A', created: '2026-01-03T00:00:00Z' },
    { id: 'b', title: 'B', created: '2026-01-02T00:00:00Z' },
    { id: 'c', title: 'C', created: '2026-01-01T00:00:00Z' },
  ] });
  card('b').focus();
  upsert(es, { id: 'a', title: 'A2', created: '2026-01-03T00:00:00Z' });
  same(document.activeElement, card('b'));

  btn(card('b'), 'Pin note').focus();
  btn(card('b'), 'Pin note').click();
  await settle();
  same(document.activeElement, btn(card('b'), 'Unpin note'));

  btn(card('b'), 'Archive').focus();
  btn(card('b'), 'Archive').click(); // b was first, so the first card is next
  await settle();
  same(document.activeElement, card('a'));

  btn($('sidebar'), 'Archive').focus();
  await navigate('#archive');
  same(document.activeElement, btn($('sidebar'), 'Archive'));
});
