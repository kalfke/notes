import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeServer, PNG, imageFile, setupDom, teardownDom } from './setup.js';
import { ApiError, createApi } from '../static/js/api.js';

let server;
let api;
beforeEach(() => {
  setupDom();
  server = new FakeServer();
  api = createApi('tab1', (...a) => server.fetch(...a));
});
afterEach(teardownDom);

test('request sends JSON with the client id', async () => {
  const n = await api.request('POST', '/api/notes', { title: 'x' });
  assert.equal(n.title, 'x');
  const req = server.requests[0];
  assert.deepEqual(req.headers, { 'Content-Type': 'application/json', 'X-Client-ID': 'tab1' });
  assert.deepEqual(req.body, { title: 'x' });

  assert.equal((await api.request('GET', '/api/notes')).length, 1);
  assert.equal(server.requests[1].body, undefined);
  assert.equal(await api.request('DELETE', `/api/notes/${n.id}`), null);
});

test('errors carry the server message and status', async () => {
  await assert.rejects(api.request('PATCH', '/api/notes/nope', {}), (e) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.name, 'ApiError');
    assert.equal(e.message, 'note not found');
    assert.equal(e.status, 404);
    return true;
  });
  // An empty body falls back to the status text.
  const bare = createApi('t', async () => new Response('', { status: 502, statusText: 'Bad Gateway' }));
  await assert.rejects(bare.request('GET', '/api/notes'), /Bad Gateway/);
});

test('uploadImage sends the prepared file', async () => {
  const img = await api.uploadImage(imageFile(PNG, { type: '', width: 30, height: 20 }));
  assert.match(img.id, /^[0-9a-f]{16}\.png$/);
  assert.equal(img.width, 30);
  assert.equal(img.height, 20);
  const req = server.requests.at(-1);
  assert.equal(req.headers['Content-Type'], 'image/png');
  assert.ok(req.body instanceof Blob);

  // A converted file of unknown type still gets a content type.
  await api.uploadImage(imageFile([1, 2, 3], { type: '' }));
  assert.equal(server.requests.at(-1).headers['Content-Type'], 'image/jpeg');

  server.failNext('POST', '/api/images', 413, 'image is larger than 25 MB');
  await assert.rejects(api.uploadImage(imageFile(PNG)), /25 MB/);
});

test('the default fetch is the global one', async () => {
  globalThis.fetch = (...a) => server.fetch(...a);
  assert.deepEqual(await createApi('x').request('GET', '/api/notes'), []);
});

test('a request without an answer ends after the time limit', async () => {
  const stuck = (_path, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  const slow = createApi('t', stuck, { request: 5, upload: 5 });
  await assert.rejects(slow.request('GET', '/api/notes'), /the server did not answer/);
  await assert.rejects(slow.uploadImage(imageFile(PNG)), /the server did not answer/);
});
