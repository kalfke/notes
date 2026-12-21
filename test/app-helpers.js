// Helpers to run the whole app against the fake server.

import assert from 'node:assert/strict';
import { FakeEventSource, FakeServer, settle, setupDom, teardownDom } from './setup.js';
import { createApp } from '../static/js/app.js';

let running = null;

export async function startApp({ notes = [], options = {}, width, before } = {}) {
  const stubs = setupDom({ width });
  const server = new FakeServer(notes);
  globalThis.fetch = (...a) => server.fetch(...a);
  before?.({ stubs, server });
  const app = createApp({ saveDelay: 0, retryDelay: 5, toastDelay: 40, toastActionDelay: 40, ...options });
  app.start();
  running = app;
  const es = FakeEventSource.last;
  es.open();
  await settle();
  return { app, server, es, stubs };
}

export async function stopApp() {
  running?.stop();
  running = null;
  await teardownDom();
}

export const $ = (id) => document.getElementById(id);
export const cards = () => [...document.querySelectorAll('.card')];
export const card = (id) => document.querySelector(`.card[data-id="${id}"]`);
export const btn = (root, title) => root.querySelector(`button[title="${title}"]`);
export const editorOpen = () => $('editor').open;
export const toastText = () => $('toast').textContent;
export const meta = () => $('ed-meta').textContent;

export function type(el, value) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function press(el, key, init = {}) {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
}

export function tool(title) {
  return btn($('ed-tools'), title);
}

// clickToast presses the action button in the toast, e.g. "Undo".
export function clickToast() {
  $('toast').querySelector('button').click();
}

export async function navigate(hash) {
  location.hash = hash;
  await settle();
}

// same checks that two elements (or null) are the same object. Never pass
// elements to assert.equal: when it fails, it prints the whole DOM graph
// and uses all the memory of the machine.
export function same(actual, expected, message) {
  const name = (e) => (e ? `<${e.localName} id="${e.id}" class="${e.className}">` : String(e));
  assert.ok(actual === expected, `${message ?? 'not the same element'}: got ${name(actual)}, want ${name(expected)}`);
}
