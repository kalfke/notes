import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { GIF, JPEG, PNG, WEBP, WEBP_ALPHA, WEBP_ANIMATED, imageFile, setupDom, teardownDom } from './setup.js';
import { IMAGE_MAX_DIM, imageFiles, imageGrid, imgEl, pastedImages, prepareImage, sniffType } from '../static/js/images.js';

let stubs;
beforeEach(() => { stubs = setupDom(); });
afterEach(teardownDom);

test('sniffType reads the file signature', async () => {
  assert.equal(await sniffType(imageFile(PNG, { type: '' })), 'image/png');
  assert.equal(await sniffType(imageFile(JPEG, { type: 'image/png' })), 'image/jpeg');
  assert.equal(await sniffType(imageFile(GIF)), 'image/gif');
  assert.equal(await sniffType(imageFile(WEBP)), 'image/webp');
  assert.equal(await sniffType(new Blob(['RIFF0000WAVE'])), '');
  assert.equal(await sniffType(new Blob([])), '');
});

test('small known images are sent as they are', async () => {
  const f = imageFile(PNG, { width: 300, height: 200 });
  const out = await prepareImage(f);
  assert.equal(out.blob, f);
  assert.deepEqual([out.type, out.width, out.height], ['image/png', 300, 200]);
  assert.equal(stubs.closed, 1);
});

test('big photos are scaled down to JPEG', async () => {
  const out = await prepareImage(imageFile(JPEG, { type: 'image/jpeg', width: 4000, height: 3000 }));
  assert.deepEqual([out.type, out.width, out.height], ['image/jpeg', IMAGE_MAX_DIM, 1920]);
  assert.equal(out.blob.type, 'image/jpeg');
});

test('big PNG and WebP keep their type; tall images scale by height', async () => {
  const png = await prepareImage(imageFile(PNG, { width: 1000, height: 5120 }));
  assert.deepEqual([png.type, png.width, png.height], ['image/png', 500, IMAGE_MAX_DIM]);
  const webp = await prepareImage(imageFile(WEBP, { type: 'image/webp', width: 3000, height: 100 }));
  assert.equal(webp.type, 'image/webp');
});

test('GIFs keep their animation even when big, whatever the stated type', async () => {
  const f = imageFile(GIF, { type: '', width: 5000, height: 5000 });
  const out = await prepareImage(f);
  assert.equal(out.blob, f);
  assert.equal(out.type, 'image/gif');
});

test('animated WebP files keep their animation even when big', async () => {
  const f = imageFile(WEBP_ANIMATED, { type: 'image/webp', width: 3000, height: 1500 });
  const out = await prepareImage(f);
  assert.equal(out.blob, f);
  assert.deepEqual([out.type, out.width, out.height], ['image/webp', 3000, 1500]);

  const still = imageFile(WEBP_ALPHA, { type: 'image/webp', width: 5120, height: 1000 });
  const scaled = await prepareImage(still);
  assert.notEqual(scaled.blob, still);
  assert.deepEqual([scaled.type, scaled.width, scaled.height], ['image/webp', IMAGE_MAX_DIM, 500]);
});

test('unknown types are converted to JPEG at their own size', async () => {
  const out = await prepareImage(imageFile([0, 1, 2], { type: 'image/heic', width: 800, height: 600 }));
  assert.deepEqual([out.type, out.width, out.height], ['image/jpeg', 800, 600]);
});

test('prepareImage errors', async () => {
  await assert.rejects(prepareImage(imageFile(PNG, { name: 'x.png', unreadable: true })), /cannot read x\.png/);
  await assert.rejects(prepareImage(imageFile(PNG, { name: '', unreadable: true })), /cannot read the image/);
  stubs.toBlobFails = true;
  await assert.rejects(prepareImage(imageFile(JPEG, { width: 9000, height: 10 })), /could not resize/);
  assert.equal(stubs.closed, 1); // the bitmap is released on failure too
});

test('imgEl reserves space only when the size is known', () => {
  const el = imgEl({ id: 'a.png', width: 4, height: 3 });
  assert.equal(el.getAttribute('src'), '/api/images/a.png');
  assert.equal(el.getAttribute('width'), '4');
  assert.equal(el.getAttribute('draggable'), 'false');
  assert.equal(imgEl({ id: 'b.png', width: 0, height: 0 }).hasAttribute('width'), false);
});

test('imageGrid', () => {
  const imgs = (n) => Array.from({ length: n }, (_, i) => ({ id: `${i}.png`, width: 1, height: 1 }));
  assert.equal(imageGrid(imgs(1), 6).dataset.n, '1');
  assert.equal(imageGrid(imgs(2), 6).dataset.n, '2');
  const many = imageGrid(imgs(9), 6);
  assert.equal(many.dataset.n, '3');
  assert.equal(many.querySelectorAll('.img').length, 6);
  assert.equal(many.querySelector('.img:last-child .img-more').textContent, '+3');
  assert.equal(imageGrid(imgs(6), 6).querySelector('.img-more'), null);
  const extra = document.createElement('div');
  assert.equal(imageGrid([], Infinity, [extra]).lastChild, extra);
});

test('imageFiles keeps images and untyped files', () => {
  const files = [new File([''], 'a', { type: 'image/png' }), new File([''], 'b', { type: 'text/plain' }), new File([''], 'c')];
  assert.deepEqual(imageFiles(files).map((f) => f.name), ['a', 'c']);
  assert.deepEqual(imageFiles(null), []);
});

test('pastedImages prefers text from office apps', () => {
  const png = new File([''], 'a.png', { type: 'image/png' });
  const clip = (data) => ({ files: [png], getData: (t) => data[t] ?? '' });
  assert.deepEqual(pastedImages(clip({})), [png], 'screenshot');
  assert.deepEqual(pastedImages(clip({ 'text/html': '<img src=x>' })), [png], 'browser "Copy image"');
  assert.deepEqual(pastedImages(clip({ 'text/plain': 'photo.png' })), [png], 'file manager copy');
  assert.deepEqual(pastedImages(clip({ 'text/plain': '1\t2', 'text/html': '<table>' })), [], 'spreadsheet');
  assert.deepEqual(pastedImages(null), []);
});
