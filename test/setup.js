// Test helpers: a browser DOM (happy-dom), a fake notes server that follows
// the Go server's rules, and stubs for browser APIs happy-dom lacks.

import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../static/index.html', import.meta.url), 'utf8');
const pageBody = html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('<script'));

export const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const JPEG = [0xff, 0xd8, 0xff, 0xe0];
export const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
export const WEBP = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0)));

// A WebP file with the extended header; flag 0x02 means that it is animated.
const webpX = (flags) => [...WEBP, ...[...'VP8X'].map((c) => c.charCodeAt(0)), 10, 0, 0, 0, flags];
export const WEBP_ANIMATED = webpX(0x12); // animation and transparency
export const WEBP_ALPHA = webpX(0x10);    // transparency only

// imageFile makes a File whose first bytes are a real signature. The fake
// createImageBitmap reports width and height from the options.
export function imageFile(sig, { type = 'image/png', name = 'pic', width = 100, height = 80, unreadable = false } = {}) {
  const f = new File([new Uint8Array([...sig, 0, 0, 0, 0])], name, { type });
  f.dims = { width, height, unreadable };
  return f;
}

export const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// settle lets promise chains and zero-delay timers run.
export async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) await sleep(1);
}

// waitFor polls until check returns a truthy value.
export async function waitFor(check, what = 'condition', ms = 1000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(2);
  }
}

export class FakeEventSource {
  static last = null;
  constructor(url) {
    this.url = url;
    this.closed = false;
    this.readyState = 1;
    FakeEventSource.last = this;
  }
  open() { this.onopen?.(); }
  fail(readyState = 0) { this.readyState = readyState; this.onerror?.(); }
  emit(ev) { this.onmessage?.({ data: JSON.stringify(ev) }); }
  close() { this.closed = true; }
}

const now = () => new Date().toISOString();
let serial = 0;
const hex16 = () => (++serial).toString(16).padStart(16, '0');

// FakeServer answers the app's fetch calls the way the Go server does.
export class FakeServer {
  constructor(notes = []) {
    this.notes = new Map(notes.map((n) => [n.id, fullNote(n)]));
    this.images = new Set();
    this.requests = [];
    this.failures = [];  // [{ method, path, status, message }] used once each
    this.gate = null;    // while set, requests wait for it
  }

  // failNext makes the next matching request fail.
  failNext(method, path, status = 500, message = 'internal error') {
    this.failures.push({ method, path, status, message });
  }

  // hold makes requests wait until the returned function is called.
  hold() {
    let release;
    this.gate = new Promise((r) => { release = r; });
    return () => { this.gate = null; release(); };
  }

  reply(status, body) {
    if (status === 204) return new Response(null, { status });
    if (typeof body === 'string') return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }

  async fetch(path, init = {}) {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    this.requests.push({ method, path, body, headers: init.headers });
    if (this.gate) await this.gate;
    const f = this.failures.findIndex((x) => x.method === method && path.startsWith(x.path));
    if (f >= 0) {
      const [x] = this.failures.splice(f, 1);
      return this.reply(x.status, x.message);
    }
    const id = path.split('/')[3];
    if (method === 'GET' && path === '/api/notes') return this.reply(200, [...this.notes.values()]);
    if (method === 'POST' && path === '/api/notes') {
      const n = this.notes.get(body.id) ?? fullNote({ id: body.id ?? hex16(), created: now() });
      patch(n, body, this.images);
      this.notes.set(n.id, n);
      return this.reply(201, n);
    }
    if (method === 'PATCH' && path.startsWith('/api/notes/')) {
      const n = this.notes.get(id);
      if (!n) return this.reply(404, 'note not found');
      patch(n, body, this.images);
      return this.reply(200, structuredClone(n));
    }
    if (method === 'DELETE' && path.startsWith('/api/notes/')) {
      if (!this.notes.delete(id)) return this.reply(404, 'note not found');
      return this.reply(204);
    }
    if (method === 'DELETE' && path === '/api/trash') {
      for (const [k, n] of this.notes) if (n.trashed) this.notes.delete(k);
      return this.reply(204);
    }
    if (method === 'POST' && path === '/api/images') {
      const name = `${hex16()}.png`;
      this.images.add(name);
      return this.reply(201, { id: name });
    }
    return this.reply(404, '404 page not found');
  }
}

export function fullNote(n) {
  return {
    id: hex16(), title: '', body: '', checklist: false, items: [], images: [], color: '', labels: [],
    pinned: false, archived: false, trashed: false, created: now(), updated: now(), ...n,
  };
}

function patch(n, p, images) {
  Object.assign(n, p, { base: undefined, updated: now(), rev: (n.rev ?? 0) + 1 });
  if (p.images) n.images = p.images.filter((img) => images.has(img.id) || img.keep);
  if (p.archived) n.pinned = false;
  if (p.pinned) n.archived = false;
  if (p.trashed) n.pinned = false;
}

// setupDom gives each test a fresh page with the app's markup and stubs.
export function setupDom({ width = 1200 } = {}) {
  GlobalRegistrator.register({
    url: 'http://notes.test/',
    width,
    height: 900,
    // Tests must never reach the network: links open no pages, and no
    // scripts or styles are fetched.
    settings: {
      navigation: { disableMainFrameNavigation: true, disableChildFrameNavigation: true, disableChildPageNavigation: true },
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      handleDisabledFileLoadingAsSuccess: true,
    },
  });
  document.body.innerHTML = pageBody;

  globalThis.EventSource = FakeEventSource;
  FakeEventSource.last = null;

  const stubs = {
    confirm: true,
    clipboard: null,     // null: writeText works; an Error: it rejects
    execCommand: true,
    copied: [],
    resize: [],
    toBlobFails: false,
  };
  globalThis.confirm = () => stubs.confirm;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (t) => {
        if (stubs.clipboard) throw stubs.clipboard;
        stubs.copied.push(t);
      },
    },
  });
  document.execCommand = () => stubs.execCommand;
  globalThis.ResizeObserver = class {
    constructor(cb) { stubs.resize.push(cb); }
    observe() {}
  };
  globalThis.scrollTo = () => {};

  // Layout: every element is as wide as the window, and a column is as
  // tall as the number of cards in it, so the masonry code has real input.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => stubs.width ?? width });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return this.childElementCount * 100; } });

  globalThis.createImageBitmap = async (file) => {
    const d = file.dims ?? { width: 10, height: 10 };
    if (d.unreadable) throw new Error('cannot decode');
    return { width: d.width, height: d.height, close() { stubs.closed = (stubs.closed ?? 0) + 1; } };
  };
  HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
  HTMLCanvasElement.prototype.toBlob = function (cb, type) {
    setTimeout(() => cb(stubs.toBlobFails ? null : new Blob([new Uint8Array(PNG)], { type })));
  };
  return stubs;
}

export async function teardownDom() {
  await GlobalRegistrator.unregister();
}
