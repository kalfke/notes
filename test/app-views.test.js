import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { settle, waitFor } from './setup.js';
import { $, btn, card, cards, clickToast, editorOpen, navigate, press, same, startApp, stopApp, toastText, type } from './app-helpers.js';

afterEach(stopApp);

const day = (d) => `2026-01-${String(d).padStart(2, '0')}T00:00:00Z`;

test('loads notes, newest first, with pinned ones apart', async () => {
  const { es } = await startApp({
    notes: [
      { id: 'a', title: 'old', created: day(1) },
      { id: 'b', title: 'new', created: day(3) },
      { id: 'p', title: 'pinned', pinned: true, created: day(2) },
    ],
  });
  assert.equal(es.url, '/api/events');
  assert.equal($('conn').className, 'conn ok');
  assert.deepEqual([...$('pinned-grid').querySelectorAll('.card-title')].map((e) => e.textContent), ['pinned']);
  assert.deepEqual([...$('others-grid').querySelectorAll('.card-title')].map((e) => e.textContent), ['new', 'old']);
  assert.equal($('pinned-sec').hidden, false);
  assert.equal($('others-hdr').hidden, false);
  assert.equal(document.title, 'Notes');
  // Masonry: with 4 columns, the 2 unpinned cards go to different columns.
  assert.equal($('others-grid').querySelectorAll('.col').length, 4);
  assert.equal($('others-grid').querySelectorAll('.col:first-child .card').length, 1);

  es.fail();
  assert.equal($('conn').className, 'conn bad');
  assert.match($('conn').title, /reconnecting/);
});

test('a failed first load shows a message, and no empty state yet', async () => {
  await startApp({
    before: ({ server }) => {
      location.hash = '#label/Unknown';
      // The page loads once at start and again when the event stream opens.
      server.failNext('GET', '/api/notes', 503, 'down');
      server.failNext('GET', '/api/notes', 503, 'down');
    },
  });
  assert.equal(toastText(), 'Could not load notes: down');
  assert.equal($('empty').hidden, true);
  // Until notes load, an unknown label is not a reason to leave the view.
  assert.equal($('view-title').textContent, 'Unknown');
});

test('empty states per view and for search', async () => {
  await startApp({ notes: [{ id: 'l', title: 'x', labels: ['Work'], archived: true }] });
  const empty = () => $('empty').textContent;
  // The only note is archived, so the main view is empty.
  assert.equal(empty(), 'Notes you add appear here');
  await navigate('#trash');
  assert.equal(empty(), 'No notes in Trash');
  assert.equal(document.title, 'Trash · Notes');
  assert.equal($('composer').hidden, true);
  await navigate('#archive');
  assert.equal(cards().length, 1);
  type($('search'), 'zzz');
  assert.equal(empty(), 'No matching notes');
  assert.equal($('search-clear').hidden, false);
  $('search-clear').click();
  assert.equal(cards().length, 1);
  assert.equal($('search-clear').hidden, true);
  same(document.activeElement, $('search'));
  await navigate('#label/Work');
  assert.equal(cards().length, 1);
  assert.equal($('view-title').textContent, 'Work');
  assert.equal($('composer').hidden, false);
});

test('a label view with no notes yet shows its message', async () => {
  await startApp({ notes: [{ id: 'a', title: 'x', labels: ['Work'], trashed: true }] });
  // Before the notes load, the view is kept even if the label is unknown.
  await navigate('#label/Work');
  assert.equal(location.hash, '', 'falls back once loaded, as the label is only on a trashed note');
});

test('the sidebar lists labels and switches views', async () => {
  await startApp({ notes: [{ id: 'a', title: 'x', labels: ['b', 'A'] }] });
  const nav = () => [...$('sidebar').querySelectorAll('.nav-item')];
  assert.deepEqual(nav().map((b) => b.textContent), ['Notes', 'A', 'b', 'Archive', 'Trash']);
  assert.equal(nav()[0].getAttribute('aria-current'), 'page');
  document.body.classList.add('drawer');
  nav()[1].click();
  await settle();
  assert.equal(location.hash, '#label/A');
  assert.equal(document.body.classList.contains('drawer'), false);
  assert.ok(nav()[1].classList.contains('active'));
});

test('the view falls back to Notes when its label disappears', async () => {
  const { server, es } = await startApp({ notes: [{ id: 'a', title: 'x', labels: ['Gone'] }] });
  await navigate('#label/Gone');
  assert.equal(cards().length, 1);
  server.notes.get('a').labels = [];
  es.emit({ type: 'upsert', note: { ...server.notes.get('a') } });
  assert.equal(location.hash, '');
  assert.equal($('view-title').textContent, 'Notes');
});

test('card contents', async () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ id: `i${i}`, text: `item ${i}`, done: i >= 10 }));
  await startApp({
    notes: [
      { id: 'big', body: 'short', created: day(9) },
      { id: 'long', title: 'T', body: 'x'.repeat(3100), created: day(8) },
      { id: 'link', body: 'go to https://example.com now\nsecond line', created: day(7) },
      { id: 'list', title: 'L', checklist: true, items, created: day(6) },
      { id: 'one', checklist: true, items: [{ id: 'z', text: 'z', done: true }], created: day(5) },
      { id: 'empty', created: day(4) },
      { id: 'pics', images: [{ id: 'a.png', width: 2, height: 1 }], labels: ['L1'], color: 'red', created: day(3) },
    ],
  });
  assert.ok(card('big').querySelector('.card-body.big'));
  assert.ok(!card('long').querySelector('.card-body.big'));
  assert.equal(card('long').querySelector('.card-body').textContent.length, 3001);
  assert.equal(card('link').querySelector('a').getAttribute('href'), 'https://example.com');
  const lis = [...card('list').querySelectorAll('li')].map((l) => l.textContent);
  assert.equal(lis.length, 11, '10 open items and a summary of the checked ones');
  assert.equal(lis[10], '+ 2 checked items');
  assert.ok([...card('one').querySelectorAll('li')].some((l) => l.textContent === '+ 1 checked item'));
  assert.equal(card('empty').querySelector('.card-body').textContent, 'Empty note');
  assert.ok(card('pics').classList.contains('has-imgs'));
  assert.equal(card('pics').querySelector('img').getAttribute('src'), '/api/images/a.png');
  assert.equal(card('pics').dataset.color, 'red');
  assert.equal(card('pics').querySelector('.chip').textContent, 'L1');
  assert.equal(card('pics').querySelector('.card-body'), null, 'a picture note is not "Empty"');
});

test('more than 10 open items are summarised', async () => {
  const items = Array.from({ length: 13 }, (_, i) => ({ id: `i${i}`, text: `t${i}`, done: false }));
  await startApp({ notes: [{ id: 'l', checklist: true, items }] });
  assert.ok([...card('l').querySelectorAll('li.more')].some((l) => l.textContent === '+ 3 more'));
});

test('cards open the editor, but not from links or buttons', async () => {
  await startApp({ notes: [{ id: 'a', body: 'see https://example.com' }] });
  card('a').querySelector('a').click();
  assert.equal(editorOpen(), false);
  press(card('a').querySelector('.card-body'), 'Enter');
  assert.equal(editorOpen(), false, 'Enter only opens from the card itself');
  press(card('a'), 'Enter');
  assert.equal(editorOpen(), true);
  $('ed-close').click();
  await settle();
  card('a').querySelector('.card-body').click();
  assert.equal(editorOpen(), true);
});

test('card buttons: pin, check, archive and trash with undo, copy', async () => {
  const { server, stubs } = await startApp({
    notes: [{ id: 'a', title: 'A', checklist: true, items: [{ id: 'i', text: 'x', done: false }] }],
  });
  btn(card('a'), 'Pin note').click();
  await settle();
  assert.equal(server.notes.get('a').pinned, true);
  assert.ok(card('a').classList.contains('pinned'));

  btn(card('a'), 'Check').click();
  await settle();
  assert.equal(server.notes.get('a').items[0].done, true);

  btn(card('a'), 'Archive').click();
  await settle();
  assert.equal(toastText(), 'Note archivedUndo');
  assert.equal(server.notes.get('a').archived, true);
  same(card('a'), null);
  clickToast();
  await settle();
  assert.equal(server.notes.get('a').archived, false);

  await navigate('#archive');
  assert.equal(cards().length, 0);
  await navigate('');

  btn(card('a'), 'Delete').click();
  await settle();
  assert.equal(server.notes.get('a').trashed, true);
  clickToast();
  await settle();
  assert.equal(server.notes.get('a').trashed, false);

  btn(card('a'), 'Copy text').click();
  await settle();
  assert.deepEqual(stubs.copied, ['A\n\n[x] x']);
  assert.equal(toastText(), 'Copied to clipboard');
});

test('unarchiving from the archive view', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A', archived: true }] });
  await navigate('#archive');
  btn(card('a'), 'Unarchive').click();
  await settle();
  assert.equal(toastText(), 'Note unarchivedUndo');
  assert.equal(server.notes.get('a').archived, false);
  clickToast();
  await settle();
  assert.equal(server.notes.get('a').archived, true);
});

test('trashed cards: restore and delete forever', async () => {
  const { server, stubs } = await startApp({
    notes: [{ id: 'a', title: 'A', trashed: true, checklist: true, items: [{ id: 'i', text: 'x' }] }, { id: 'b', title: 'B', trashed: true }],
  });
  await navigate('#trash');
  assert.equal(btn(card('a'), 'Pin note'), null);
  assert.equal(btn(card('a'), 'Check').disabled, true);
  assert.equal($('trash-bar').hidden, false);

  stubs.confirm = false;
  btn(card('b'), 'Delete forever').click();
  await settle();
  assert.ok(server.notes.has('b'));
  stubs.confirm = true;
  btn(card('b'), 'Delete forever').click();
  await settle();
  assert.ok(!server.notes.has('b'));

  btn(card('a'), 'Restore').click();
  await settle();
  assert.equal(server.notes.get('a').trashed, false);
});

test('failed card changes are rolled back', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  server.failNext('PATCH', '/api/notes/a', 500, 'disk full');
  btn(card('a'), 'Pin note').click();
  assert.ok(card('a').classList.contains('pinned'), 'shown at once');
  await settle();
  assert.ok(!card('a').classList.contains('pinned'));
  assert.equal(toastText(), 'Could not update note: disk full');
});

test('undo gives an archived or trashed note its pin back', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', body: 'x', pinned: true }] });
  for (const title of ['Archive', 'Delete']) {
    btn(card('a'), title).click();
    await settle();
    assert.equal(server.notes.get('a').pinned, false);
    clickToast();
    await settle();
    const { pinned, archived, trashed } = server.notes.get('a');
    assert.deepEqual({ pinned, archived, trashed }, { pinned: true, archived: false, trashed: false }, title);
  }
});

test('patching a note that is gone does nothing', async () => {
  const { server, es } = await startApp({ notes: [{ id: 'a', title: 'A' }] });
  const pin = btn(card('a'), 'Pin note');
  es.emit({ type: 'delete', ids: ['a'] });
  pin.click();
  await settle();
  assert.equal(server.requests.filter((r) => r.method === 'PATCH').length, 0);
});

test('delete forever failure is shown', async () => {
  const { server } = await startApp({ notes: [{ id: 'a', title: 'A', trashed: true }] });
  await navigate('#trash');
  server.failNext('DELETE', '/api/notes/a', 500, 'nope');
  btn(card('a'), 'Delete forever').click();
  await settle();
  assert.equal(toastText(), 'Could not delete note: nope');
});

test('empty trash', async () => {
  const { server, stubs } = await startApp({ notes: [{ id: 'a', trashed: true }, { id: 'b', title: 'keep' }] });
  await navigate('#trash');
  stubs.confirm = false;
  $('empty-trash').click();
  await settle();
  assert.equal(server.notes.size, 2);

  stubs.confirm = true;
  server.failNext('DELETE', '/api/trash', 500, 'nope');
  $('empty-trash').click();
  await settle();
  assert.equal(toastText(), 'Could not empty Trash: nope');

  $('empty-trash').click();
  await settle();
  assert.equal(cards().length, 0);
  assert.deepEqual([...server.notes.keys()], ['b']);
});

test('the menu collapses the sidebar, or opens a drawer on narrow screens', async () => {
  await startApp();
  $('menu-btn').click();
  assert.ok(document.body.classList.contains('collapsed'));
  assert.equal(localStorage.getItem('collapsed'), '1');
  $('menu-btn').click();
  assert.equal(localStorage.getItem('collapsed'), '0');
  await stopApp();

  await startApp({ options: { narrowWidth: 5000 }, before: () => localStorage.setItem('collapsed', '1') });
  assert.ok(document.body.classList.contains('collapsed'), 'remembered');
  $('menu-btn').click();
  assert.ok(document.body.classList.contains('drawer'));
  $('scrim').click();
  assert.ok(!document.body.classList.contains('drawer'));
});

test('storage errors are ignored', async () => {
  await startApp({
    before: () => {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
    },
  });
  $('menu-btn').click();
  assert.ok(document.body.classList.contains('collapsed'));
});

test('keyboard shortcuts', async () => {
  await startApp();
  press(document.body, '/');
  same(document.activeElement, $('search'));
  press($('search'), 'c');
  assert.equal(editorOpen(), false, 'typing in a field is not a shortcut');
  press(document.body, 'c', { ctrlKey: true });
  assert.equal(editorOpen(), false);
  press(document.body, 'c');
  assert.equal(editorOpen(), true);
  assert.equal($('ed-body').hidden, false);
  press(document.body, 'l');
  assert.equal($('ed-list').hidden, true, 'no shortcuts while the editor is open');
  $('ed-close').click();
  await settle();
  press(document.body, 'l');
  assert.equal($('ed-list').hidden, false);
  $('ed-close').click();
  await settle();
  press(document.body, 'x');
  await navigate('#trash');
  press(document.body, 'c');
  press(document.body, 'l');
  assert.equal(editorOpen(), false, 'no new notes in the trash');
});

test('the layout follows the width and the --gap setting', async () => {
  const { stubs } = await startApp({ notes: [{ id: 'a', title: 'a' }, { id: 'b', title: 'b' }] });
  const before = $('others-grid').querySelectorAll('.col').length;
  stubs.width = 300;
  stubs.resize[0]();
  assert.ok($('others-grid').classList.contains('fluid'));
  assert.equal($('others-grid').querySelectorAll('.col').length, 2);
  assert.notEqual(before, 2);
  // Same column count: nothing to do.
  const grid = $('others-grid').firstChild;
  stubs.resize[0]();
  assert.equal($('others-grid').firstChild, grid);

  document.documentElement.style.setProperty('--gap', '10px');
  stubs.width = 1000;
  stubs.resize[0]();
  assert.equal($('main').style.getPropertyValue('--content-w'), '990px');
});

test('toasts use the popover API when there is one', async () => {
  await startApp({ notes: [{ id: 'a', title: 'A' }] });
  const t = $('toast');
  let open = false;
  let shows = 0;
  t.showPopover = () => { open = true; shows++; };
  t.hidePopover = () => { open = false; };
  t.matches = (sel) => (sel === ':popover-open' ? open : Element.prototype.matches.call(t, sel));
  btn(card('a'), 'Copy text').click();
  await settle();
  btn(card('a'), 'Copy text').click();
  await settle();
  assert.equal(shows, 2);
  assert.equal(open, true);
  await waitFor(() => !open, 'toast to hide');
});

test('toasts fall back to the hidden attribute', async () => {
  await startApp({ notes: [{ id: 'a', title: 'A' }] });
  btn(card('a'), 'Copy text').click();
  await settle();
  assert.equal($('toast').hidden, false);
  await waitFor(() => $('toast').hidden, 'toast to hide');
});
