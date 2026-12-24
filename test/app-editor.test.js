import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeEventSource, settle, sleep, waitFor } from './setup.js';
import { $, card, clickToast, editorOpen, meta, navigate, press, same, startApp, stopApp, toastText, tool, type } from './app-helpers.js';

afterEach(stopApp);

const posts = (server) => server.requests.filter((r) => r.method === 'POST' && r.path === '/api/notes');
const patches = (server) => server.requests.filter((r) => r.method === 'PATCH');

test('a new note is created once with every field, then patched field by field', async () => {
  const { server } = await startApp();
  $('new-note').click();
  assert.ok(editorOpen());
  same(document.activeElement, $('ed-body'));
  type($('ed-title'), 'Hello');
  type($('ed-body'), 'World');
  await settle();
  assert.equal(posts(server).length, 1);
  assert.deepEqual(Object.keys(posts(server)[0].body).sort(),
    ['archived', 'body', 'checklist', 'color', 'id', 'images', 'items', 'labels', 'pinned', 'title', 'trashed']);
  assert.equal(posts(server)[0].body.body, 'World');

  type($('ed-body'), 'World!');
  await settle();
  assert.deepEqual(patches(server).at(-1).body, { body: 'World!', base: { body: 'World' } });
  assert.match(meta(), /^Edited /);

  $('ed-close').click();
  await settle();
  assert.equal(editorOpen(), false);
  assert.equal(document.querySelector('.card .card-title').textContent, 'Hello');
});

test('typing fast saves once, after the pause', async () => {
  const { server } = await startApp({ options: { saveDelay: 20 } });
  $('new-note').click();
  for (const t of ['a', 'ab', 'abc']) type($('ed-body'), t);
  await sleep(5);
  assert.equal(posts(server).length, 0);
  await waitFor(() => posts(server).length === 1, 'the save');
  assert.equal(posts(server)[0].body.body, 'abc');
});

test('a blank draft is never saved', async () => {
  const { server } = await startApp();
  $('new-note').click();
  type($('ed-title'), '  ');
  await settle();
  $('ed-close').click();
  await settle();
  assert.equal(posts(server).length, 0);
  assert.equal(editorOpen(), false);
});

test('a note emptied in the editor goes to the trash with its old text', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x', body: 'y', pinned: true }] });
  card('a').querySelector('.card-title').click();
  type($('ed-title'), '');
  type($('ed-body'), '');
  await settle();
  $('ed-close').click();
  await settle();
  const a = () => server.notes.get('a');
  assert.deepEqual([a().trashed, a().title, a().body], [true, 'x', 'y']);
  assert.equal(toastText(), 'Empty note moved to TrashUndo');
  clickToast();
  await settle();
  assert.deepEqual([a().trashed, a().pinned], [false, true]);
});

test('a new note that is emptied again is deleted on close', async () => {
  const { server } = await startApp();
  $('new-note').click();
  type($('ed-body'), 'x');
  await settle();
  assert.equal(server.notes.size, 1);
  type($('ed-body'), '');
  $('ed-close').click();
  await settle();
  assert.equal(server.notes.size, 0);
});

test('typing while the editor closes is saved too', async () => {
  const { server, stubs } = await startApp({ notes: [{ id: 'a', title: 'x' }], options: { saveDelay: 10_000 } });
  let asked = 0;
  globalThis.confirm = () => { asked++; return stubs.confirm; };
  card('a').querySelector('.card-title').click();
  type($('ed-body'), 'one');
  const release = server.hold();
  $('ed-close').click();
  await settle();
  type($('ed-body'), 'one two');
  release();
  await settle();
  assert.equal(asked, 0);
  assert.equal(editorOpen(), false);
  assert.equal(server.notes.get('a').body, 'one two');
  assert.deepEqual(patches(server).at(-1).body.base, { body: 'one' });
});

test('a change that the server refuses is not sent again until the next edit', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x' }] });
  card('a').querySelector('.card-title').click();
  server.failNext('PATCH', '/api/notes/a', 400, 'note is too long');
  type($('ed-body'), 'long');
  await sleep(40);
  assert.equal(patches(server).length, 1);
  assert.equal(meta(), 'Not saved: note is too long');
  type($('ed-body'), 'short');
  await settle();
  assert.equal(server.notes.get('a').body, 'short');
});

test('the focus returns to the card when the editor closes', async () => {
  const { app } = await startApp({ notes: [{ id: 'a', title: 'x' }] });
  card('a').focus();
  press(card('a'), 'Enter');
  $('ed-title').focus();
  await app.closeEditor();
  same(document.activeElement, card('a'));
});

test('ways to close: backdrop, Escape, and closing twice', async () => {
  await startApp({ notes: [{ id: 'a', title: 'x' }] });
  const open = () => card('a').querySelector('.card-title').click();

  open();
  const mouse = (el, name) => el.dispatchEvent(new MouseEvent(name, { bubbles: true }));
  mouse($('ed-body'), 'mousedown');
  mouse($('editor'), 'click');
  await settle();
  assert.ok(editorOpen(), 'a text selection that ends on the backdrop');
  mouse($('editor'), 'mousedown');
  mouse($('editor'), 'click');
  await settle();
  assert.equal(editorOpen(), false, 'backdrop click');

  open();
  tool('Background options').click();
  assert.equal($('palette-pop').hidden, false);
  const esc = () => $('editor').dispatchEvent(new Event('cancel', { cancelable: true }));
  esc();
  assert.equal($('palette-pop').hidden, true, 'Escape closes the popup first');
  assert.ok(editorOpen());
  esc();
  await settle();
  assert.equal(editorOpen(), false);

  open();
  $('ed-close').click();
  $('ed-close').click();
  await settle();
  assert.equal(editorOpen(), false);
});

test('a failed save is shown and retried', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x' }], options: { retryDelay: 60 } });
  card('a').querySelector('.card-title').click();
  server.failNext('PATCH', '/api/notes/a', 500, 'disk full');
  type($('ed-title'), 'y');
  await settle();
  assert.equal(meta(), 'Not saved: disk full');
  await waitFor(() => server.notes.get('a').title === 'y', 'the retry');
  await settle();
  assert.match(meta(), /^Edited/);
});

test('closing with unsaved changes asks first', async () => {
  const { server, stubs } = await startApp({ notes: [{ id: 'a', title: 'x' }], options: { retryDelay: 10_000 } });
  card('a').querySelector('.card-title').click();
  server.failNext('PATCH', '/api/notes/a');
  server.failNext('PATCH', '/api/notes/a');
  server.failNext('PATCH', '/api/notes/a');
  type($('ed-title'), 'y');
  await settle();

  stubs.confirm = false;
  $('ed-close').click();
  await settle();
  assert.ok(editorOpen(), 'kept open');

  stubs.confirm = true;
  $('ed-close').click();
  await settle();
  assert.equal(editorOpen(), false);
});

test('a save that fails after the editor closed is not retried', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x' }], options: { saveDelay: 10_000 } });
  card('a').querySelector('.card-title').click();
  type($('ed-title'), 'y');
  const release = server.hold();
  server.failNext('PATCH', '/api/notes/a');
  const closing = $('ed-close').click();
  void closing;
  await settle();
  // The editor waits for the save; another device deletes the note meanwhile.
  release();
  await settle();
  const before = patches(server).length;
  await sleep(20);
  assert.equal(patches(server).length, before);
});

test('pin, archive and trash from the editor', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x', archived: true }] });
  await navigate('#archive');
  card('a').querySelector('.card-title').click();
  $('ed-pin').click();
  assert.equal($('ed-pin').title, 'Unpin note');
  await settle();
  assert.equal(server.notes.get('a').pinned, true);
  assert.equal(server.notes.get('a').archived, false);
  $('ed-pin').click();
  await settle();
  assert.equal(server.notes.get('a').pinned, false);
  $('ed-close').click();
  await settle();

  await navigate('');
  card('a').querySelector('.card-title').click();
  $('ed-pin').click();
  tool('Archive').click();
  await settle();
  assert.equal(editorOpen(), false);
  assert.equal(toastText(), 'Note archivedUndo');
  assert.equal(server.notes.get('a').archived, true);
  assert.equal(server.notes.get('a').pinned, false);
  clickToast();
  await settle();
  assert.equal(server.notes.get('a').archived, false);

  await navigate('#archive');
  await navigate('');
  card('a').querySelector('.card-title').click();
  tool('Delete note').click();
  await settle();
  assert.equal(toastText(), 'Note moved to TrashUndo');
  clickToast();
  await settle();
  assert.equal(server.notes.get('a').trashed, false);
});

test('unarchive from the editor', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x', archived: true }] });
  await navigate('#archive');
  card('a').querySelector('.card-title').click();
  tool('Unarchive').click();
  await settle();
  assert.equal(toastText(), 'Note unarchivedUndo');
  assert.equal(server.notes.get('a').archived, false);
  clickToast();
  await settle();
  assert.equal(server.notes.get('a').archived, true);
});

test('archiving a blank draft shows no toast', async () => {
  await startApp();
  $('new-note').click();
  tool('Archive').click();
  await settle();
  assert.equal(editorOpen(), false);
  assert.equal(toastText(), '');
  $('new-note').click();
  tool('Delete note').click();
  await settle();
  assert.equal(toastText(), '');
});

test('a note in the trash is read-only, and can be restored or deleted', async () => {
  const { server, stubs } = await startApp({ notes: [{ id: 'a', title: 'x', trashed: true, labels: ['L'] }, { id: 'b', title: 'y', trashed: true }] });
  await navigate('#trash');
  card('a').querySelector('.card-title').click();
  assert.equal($('ed-title').readOnly, true);
  assert.equal($('ed-pin').hidden, true);
  assert.equal(meta(), 'Note in Trash');
  same($('ed-labels').querySelector('button'), null);
  tool('Restore').click();
  await settle();
  assert.equal(server.notes.get('a').trashed, false);
  assert.equal(toastText(), 'Note restored');

  card('b').querySelector('.card-title').click();
  stubs.confirm = false;
  tool('Delete forever').click();
  await settle();
  assert.ok(editorOpen());
  stubs.confirm = true;
  tool('Delete forever').click();
  await settle();
  assert.equal(editorOpen(), false);
  assert.ok(!server.notes.has('b'));
});

test('restoring fails quietly when the save cannot finish', async () => {
  const { server, stubs } = await startApp({ notes: [{ id: 'a', title: 'x', trashed: true }], options: { retryDelay: 10_000 } });
  await navigate('#trash');
  card('a').querySelector('.card-title').click();
  server.failNext('PATCH', '/api/notes/a');
  stubs.confirm = false;
  tool('Restore').click();
  await settle();
  assert.ok(editorOpen());
  assert.notEqual(toastText(), 'Note restored');
});

test('colors', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x' }] });
  card('a').querySelector('.card-title').click();
  tool('Background options').click();
  const swatches = [...$('palette-pop').querySelectorAll('.swatch')];
  assert.equal(swatches.length, 11);
  assert.equal(swatches[0].getAttribute('aria-pressed'), 'true');
  swatches.find((s) => s.dataset.color === 'blue').click();
  assert.equal($('editor').dataset.color, 'blue');
  assert.equal($('palette-pop').querySelector('.selected').dataset.color, 'blue');
  await settle();
  assert.equal(server.notes.get('a').color, 'blue');
  // A click inside the editor, outside the popup, closes it.
  $('ed-body').click();
  assert.equal($('palette-pop').hidden, true);
  tool('Background options').click();
  tool('Background options').click();
  assert.equal($('palette-pop').hidden, true, 'the button toggles');
});

test('labels', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x' }, { id: 'b', title: 'y', labels: ['Home', 'work'] }] });
  card('a').querySelector('.card-title').click();
  tool('Labels').click();
  same(document.activeElement, $('label-input'));
  const options = () => [...$('label-options').children].map((o) => o.textContent);
  assert.deepEqual(options(), ['Home', 'work']);

  type($('label-input'), 'WO');
  assert.deepEqual(options(), ['work', 'Create "WO"'], 'filtered');
  type($('label-input'), 'WORK');
  assert.deepEqual(options(), ['work'], 'no "Create" for a case-only match');
  type($('label-input'), '  New   one ');
  assert.deepEqual(options(), ['Create "New one"']);
  $('label-options').querySelector('.create').click();
  assert.equal($('label-input').value, '');
  assert.deepEqual([...$('ed-labels').children].map((c) => c.textContent), ['New one']);

  $('label-options').querySelector('input[type=checkbox]').click(); // Home
  type($('label-input'), 'Typed');
  press($('label-input'), 'Enter');
  type($('label-input'), 'Typed');
  press($('label-input'), 'Enter'); // already there
  type($('label-input'), 'HOME');
  press($('label-input'), 'Enter'); // the same label as Home
  type($('label-input'), ' ');
  press($('label-input'), 'Enter');
  press($('label-input'), 'a');
  press($('label-input'), 'Enter', { isComposing: true });
  await settle();
  assert.deepEqual(server.notes.get('a').labels, ['New one', 'Home', 'Typed']);

  // Unticking and removing a chip, with the popup open.
  type($('label-input'), '');
  [...$('label-options').querySelectorAll('label')].find((l) => l.textContent === 'Home').querySelector('input').click();
  $('ed-labels').querySelector('button[aria-label="Remove label Typed"]').click();
  await settle();
  assert.deepEqual(server.notes.get('a').labels, ['New one']);

  tool('Labels').click();
  $('ed-labels').querySelector('button').click(); // popup closed now
  await settle();
  assert.deepEqual(server.notes.get('a').labels, []);
});

test('a new note in a label view gets that label', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'x', labels: ['Work'] }] });
  await navigate('#label/Work');
  $('new-note').click();
  type($('ed-body'), 'hi');
  await settle();
  assert.deepEqual(posts(server)[0].body.labels, ['Work']);
});

test('Enter in the title moves to the body', async () => {
  await startApp();
  $('new-note').click();
  $('ed-title').focus();
  press($('ed-title'), 'Enter', { isComposing: true });
  same(document.activeElement, $('ed-title'));
  press($('ed-title'), 'a');
  const e = press($('ed-title'), 'Enter');
  assert.ok(e.defaultPrevented);
  same(document.activeElement, $('ed-body'));
});

test('copy from the editor falls back to execCommand', async () => {
  const { stubs } = await startApp({ notes: [{ id: 'a', title: 'x' }] });
  card('a').querySelector('.card-title').click();
  stubs.clipboard = new Error('insecure context');
  tool('Copy text').click();
  await settle();
  assert.equal(toastText(), 'Copied to clipboard');
  same($('editor').querySelector('textarea:not(#ed-body)'), null, 'helper removed');

  stubs.execCommand = false;
  tool('Copy text').click();
  await settle();
  assert.equal(toastText(), 'Copy failed');

  $('ed-close').click();
  await settle();
  stubs.execCommand = true;
  card('a').querySelector('button[title="Copy text"]').click();
  await settle();
  assert.equal(toastText(), 'Copied to clipboard');
});

test('unsaved changes are flushed when the page is hidden or closed', async () => {
  const { server, es } = await startApp({ notes: [{ id: 'a', title: 'x' }], options: { saveDelay: 10_000 } });
  card('a').querySelector('.card-title').click();
  type($('ed-title'), 'y');
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.equal(server.notes.get('a').title, 'y');
  document.dispatchEvent(new Event('visibilitychange')); // nothing pending
  assert.ok(es.closed, 'a hidden tab gives up its connection');
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  document.dispatchEvent(new Event('visibilitychange'));
  assert.notEqual(FakeEventSource.last.url, undefined);
  assert.ok(FakeEventSource.last !== es, 'connected again');

  type($('ed-title'), 'z');
  const ev = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(ev);
  assert.ok(ev.defaultPrevented, 'the browser asks before leaving');
  await settle();
  assert.equal(server.notes.get('a').title, 'z');
  const ok = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(ok);
  assert.equal(ok.defaultPrevented, false);
});

test('a failed trash or archive does not claim success', async () => {
  for (const title of ['Delete note', 'Archive']) {
    const { server, stubs } = await startApp({ notes: [{ id: 'a', body: 'x' }], options: { retryDelay: 10_000 } });
    const shown = toastText();
    card('a').querySelector('.card-body').click();
    server.failNext('PATCH', '/api/notes/a');
    stubs.confirm = true; // close anyway
    tool(title).click();
    await settle();
    assert.equal(editorOpen(), false);
    assert.equal(toastText(), shown, title);
    await stopApp();
  }
  await startApp(); // afterEach stops it
});

test('declining to close after a failed trash shows the note as trashed', async () => {
  const { server, stubs } = await startApp({ notes: [{ id: 'a', body: 'x' }], options: { retryDelay: 10_000 } });
  card('a').querySelector('.card-body').click();
  server.failNext('PATCH', '/api/notes/a');
  stubs.confirm = false;
  tool('Delete note').click();
  await settle();
  assert.ok(editorOpen());
  assert.ok(tool('Restore'));
  assert.equal($('ed-body').readOnly, true);
});

test('a cleared note that is trashed goes to the trash, and undo works', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', body: 'x', pinned: true }] });
  card('a').querySelector('.card-body').click();
  type($('ed-body'), '');
  tool('Delete note').click();
  await settle();
  assert.equal(server.notes.get('a')?.trashed, true);
  clickToast();
  await settle();
  assert.equal(server.notes.get('a').trashed, false);
  assert.equal(server.notes.get('a').pinned, true);
});

test('popups stay open after a choice, and close on a click elsewhere', async () => {
  await startApp({ notes: [{ id: 'a', body: 'x' }] });
  card('a').querySelector('.card-body').click();
  tool('Background options').click();
  $('palette-pop').querySelector('[data-color="green"]').click();
  assert.equal($('palette-pop').hidden, false);
  tool('Labels').click();
  type($('label-input'), 'Work');
  $('label-options').querySelector('.create').click();
  assert.equal($('label-pop').hidden, false);
  $('ed-title').click();
  assert.equal($('label-pop').hidden, true);
});

test('the label search starts empty for each note', async () => {
  const { app } = await startApp({ notes: [{ id: 'a', body: 'x' }, { id: 'b', body: 'y' }] });
  card('a').querySelector('.card-body').click();
  tool('Labels').click();
  type($('label-input'), 'wo');
  await app.closeEditor();
  card('b').querySelector('.card-body').click();
  tool('Labels').click();
  assert.equal($('label-input').value, '');
});
