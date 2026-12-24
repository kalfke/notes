// Client for the notes server.

import { prepareImage } from './images.js';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// A request that stops without an error, for example when Wi-Fi drops, must
// not wait forever: later saves wait for it.
const TIMEOUTS = { request: 15_000, upload: 120_000 };

async function check(res) {
  if (!res.ok) throw new ApiError((await res.text()).trim() || res.statusText, res.status);
  return res;
}

// createApi returns functions that call the server. clientId lets the page
// ignore the echo of its own changes on the event stream.
export function createApi(clientId, fetchFn = (...args) => fetch(...args), timeouts = TIMEOUTS) {
  async function send(path, init, ms, read) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      return await read(await check(await fetchFn(path, { ...init, signal: ctl.signal })));
    } catch (e) {
      throw ctl.signal.aborted ? new Error('the server did not answer') : e;
    } finally {
      clearTimeout(timer);
    }
  }

  function request(method, path, body) {
    return send(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Client-ID': clientId },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, timeouts.request, (res) => (res.status === 204 ? null : res.json()));
  }

  // uploadImage scales the file if needed, uploads it and returns the image
  // entry to store in a note.
  async function uploadImage(file) {
    const { blob, type, width, height } = await prepareImage(file);
    const { id } = await send('/api/images', {
      method: 'POST',
      headers: { 'Content-Type': type || 'application/octet-stream', 'X-Client-ID': clientId },
      body: blob,
    }, timeouts.upload, (res) => res.json());
    return { id, width, height };
  }

  return { request, uploadImage };
}
