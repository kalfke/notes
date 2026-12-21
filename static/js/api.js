// Client for the notes server.

import { prepareImage } from './images.js';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function check(res) {
  if (!res.ok) throw new ApiError((await res.text()).trim() || res.statusText, res.status);
  return res;
}

// createApi returns functions that call the server. clientId lets the page
// ignore the echo of its own changes on the event stream.
export function createApi(clientId, fetchFn = (...args) => fetch(...args)) {
  async function request(method, path, body) {
    const res = await check(await fetchFn(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Client-ID': clientId },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    return res.status === 204 ? null : res.json();
  }

  // uploadImage scales the file if needed, uploads it and returns the image
  // entry to store in a note.
  async function uploadImage(file) {
    const { blob, type, width, height } = await prepareImage(file);
    const res = await check(await fetchFn('/api/images', {
      method: 'POST',
      headers: { 'Content-Type': type || 'application/octet-stream', 'X-Client-ID': clientId },
      body: blob,
    }));
    const { id } = await res.json();
    return { id, width, height };
  }

  return { request, uploadImage };
}
