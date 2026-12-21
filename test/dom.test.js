import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, teardownDom } from './setup.js';
import { h, icon, iconBtn, linkify } from '../static/js/dom.js';

beforeEach(() => setupDom());
afterEach(teardownDom);

test('h sets attributes, properties, listeners and children', () => {
  let clicked = 0;
  const el = h('input', {
    class: 'a b', value: 'v', checked: true, disabled: false, 'data-x': 1, hidden: true, title: null,
    onclick: () => clicked++,
  });
  assert.equal(el.className, 'a b');
  assert.equal(el.value, 'v');
  assert.equal(el.checked, true);
  assert.equal(el.disabled, false);
  assert.equal(el.getAttribute('data-x'), '1');
  assert.equal(el.getAttribute('hidden'), '');
  assert.equal(el.hasAttribute('title'), false);
  el.click();
  assert.equal(clicked, 1);

  const div = h('div', null, 'text', null, false, [h('b', null, 'x'), 'y']);
  assert.equal(div.innerHTML, 'text<b>x</b>y');
});

test('h never parses markup', () => {
  assert.equal(h('div', null, '<img src=x onerror=alert(1)>').children.length, 0);
});

test('icon and iconBtn', () => {
  const svg = icon('pin');
  assert.equal(svg.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
  assert.ok(svg.querySelector('path').getAttribute('d').startsWith('M'));

  let n = 0;
  const b = iconBtn('trash', 'Delete', () => n++, 'small');
  assert.equal(b.className, 'icon-btn small');
  assert.equal(b.getAttribute('aria-label'), 'Delete');
  assert.equal(iconBtn('trash', 'x', null).className, 'icon-btn');
  b.click();
  assert.equal(n, 1);
});

test('linkify', () => {
  const div = h('div', null, linkify('see https://a.example/x?y=1, and http://b.example. done'));
  const links = [...div.querySelectorAll('a')];
  assert.deepEqual(links.map((a) => a.getAttribute('href')), ['https://a.example/x?y=1', 'http://b.example']);
  assert.equal(links[0].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(div.textContent, 'see https://a.example/x?y=1, and http://b.example. done');
  assert.equal(h('div', null, linkify('javascript:alert(1)')).querySelector('a'), null);
});
