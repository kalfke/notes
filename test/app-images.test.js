import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG, imageFile, settle, waitFor } from './setup.js';
import { $, btn, card, cards, editorOpen, meta, navigate, startApp, stopApp, toastText, tool } from './app-helpers.js';

afterEach(stopApp);

const tiles = () => [...$('ed-images').querySelectorAll('.img:not(.uploading)')];
const uploading = () => $('ed-images').querySelectorAll('.uploading').length;
const uploads = (server) => server.requests.filter((r) => r.path === '/api/images');

function send(name, props, target = document.body) {
  const e = new Event(name, { bubbles: true, cancelable: true });
  Object.assign(e, props);
  target.dispatchEvent(e);
  return e;
}
const paste = (files, target, data = {}) => send('paste', { clipboardData: { files, getData: (t) => data[t] ?? '' } }, target);
const drop = (files, types = ['Files']) => send('drop', { dataTransfer: { files, types } });

function pick(...files) {
  Object.defineProperty($('file-input'), 'files', { configurable: true, value: files });
  $('file-input').dispatchEvent(new Event('change'));
}

test('paste on the page starts a note with the image', async () => {
  const { server } = await startApp();
  const e = paste([imageFile(PNG, { width: 640, height: 480 })]);
  assert.ok(e.defaultPrevented);
  assert.ok(editorOpen());
  assert.equal(uploading(), 1);
  assert.equal(meta(), 'Uploading 1 image…');
  await waitFor(() => server.notes.size === 1, 'the save');
  await settle();
  assert.equal(uploading(), 0);
  assert.equal(tiles().length, 1);
  const [n] = server.notes.values();
  assert.deepEqual(n.images.map((i) => [i.width, i.height]), [[640, 480]]);
  assert.equal(tiles()[0].querySelector('a').getAttribute('href'), `/api/images/${n.images[0].id}`);

  $('ed-close').click();
  await settle();
  assert.ok(cards()[0].classList.contains('has-imgs'));
});

test('paste is left alone for text, and in the search field', async () => {
  const { server } = await startApp();
  assert.equal(paste([]).defaultPrevented, false);
  assert.equal(paste([imageFile(PNG)], document.body, { 'text/plain': '1', 'text/html': '<b>1</b>' }).defaultPrevented, false);
  assert.equal(paste([imageFile(PNG)], $('search')).defaultPrevented, false);
  await settle();
  assert.equal(editorOpen(), false);
  assert.equal(uploads(server).length, 0);
});

test('paste into the open note adds to it, and an image can be removed', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  card('a').querySelector('.card-title').click();
  paste([imageFile(PNG), imageFile(PNG)], $('ed-body'));
  assert.equal(meta(), 'Uploading 2 images…');
  await waitFor(() => server.notes.get('a').images.length === 2, 'both images');
  await settle();
  const [first, second] = server.notes.get('a').images;
  assert.notEqual(first.id, second.id);
  btn(tiles()[0], 'Remove image').click();
  assert.equal(tiles().length, 1);
  await settle();
  assert.deepEqual(server.notes.get('a').images.map((i) => i.id), [second.id]);
});

test('both image buttons open the picker, also inside the open editor', async () => {
  const { server } = await startApp();
  let clicks = 0;
  $('file-input').click = () => { clicks++; };
  // Outside the dialog the input would be inert while the editor is open.
  assert.ok($('editor').contains($('file-input')));
  $('new-image').click();
  assert.equal(clicks, 1);
  pick(imageFile(PNG));
  assert.ok(editorOpen());
  tool('Add image').click();
  assert.equal(clicks, 2);
  pick(imageFile(PNG));
  await waitFor(() => [...server.notes.values()][0]?.images.length === 2, 'both images');
  pick(); // cancelled
  assert.equal(uploading(), 0);
});

test('cancelling the file picker keeps the note open', async () => {
  await startApp({ notes: [{ id: 'a', title: 'A' }] });
  card('a').querySelector('.card-title').click();
  $('file-input').dispatchEvent(new Event('cancel', { bubbles: true }));
  await settle();
  assert.ok(editorOpen());
});

test('drag and drop', async () => {
  const { server } = await startApp();
  assert.ok(send('dragover', { dataTransfer: { types: ['Files'] } }).defaultPrevented);
  assert.equal(send('dragover', { dataTransfer: { types: ['text/plain'] } }).defaultPrevented, false);
  assert.equal(drop([], ['text/plain']).defaultPrevented, false);
  assert.ok(drop([imageFile(PNG)]).defaultPrevented);
  await waitFor(() => server.notes.size === 1, 'the save');
});

test('no images in the trash or the archive', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A', trashed: true, images: [{ id: 'x.png', width: 1, height: 1 }] }] });
  await navigate('#trash');
  assert.equal(paste([imageFile(PNG)]).defaultPrevented, false);
  assert.equal(editorOpen(), false);
  card('a').querySelector('.card-title').click();
  assert.equal(tiles().length, 1);
  assert.equal(btn(tiles()[0], 'Remove image'), null);
  assert.equal(paste([imageFile(PNG)]).defaultPrevented, false);
  await settle();
  assert.equal(uploads(server).length, 0);
});

test('a failed upload is shown and leaves the note as it was', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  card('a').querySelector('.card-title').click();
  server.failNext('POST', '/api/images', 413, 'image too large');
  paste([imageFile(PNG)]);
  await waitFor(() => toastText(), 'the message');
  assert.equal(toastText(), 'Could not add image: image too large');
  await settle();
  assert.equal(uploading(), 0);
  assert.deepEqual(server.notes.get('a').images, []);
});

test('closing waits for uploads, so the image is kept', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  card('a').querySelector('.card-title').click();
  const release = server.hold();
  paste([imageFile(PNG)]);
  $('ed-close').click();
  await settle();
  assert.ok(editorOpen());
  release();
  await waitFor(() => !editorOpen(), 'the editor to close');
  assert.equal(server.notes.get('a').images.length, 1);
});

test('an upload that ends after the note is gone is dropped', async () => {
  const { server, es } = await startApp({ notes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] });
  card('a').querySelector('.card-title').click();
  const release = server.hold();
  paste([imageFile(PNG)]);
  $('ed-close').click(); // waits for the upload
  await settle();
  es.emit({ type: 'delete', origin: 'other', ids: ['a'] });
  card('b').querySelector('.card-title').click();
  release();
  await settle();
  assert.ok(editorOpen(), 'the other note stays open');
  assert.equal(tiles().length, 0);
  assert.deepEqual(server.notes.get('b').images, []);
});
