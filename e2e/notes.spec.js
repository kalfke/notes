// Behavior that needs a real browser: layout, focus, dialogs and live sync.
import { addNote, expect, notes, test } from './fixtures.js';

const card = (page, text) => page.locator('.card', { hasText: text });
const editor = (page) => page.locator('#editor');

async function edges(locator) {
  const box = await locator.boundingBox();
  return [box.x, box.x + box.width].map(Math.round);
}

test('the editor lines up with the field above it', async ({ page }) => {
  await page.goto('/');
  for (const width of [1400, 1000, 820]) {
    await page.setViewportSize({ width, height: 800 });
    for (const collapsed of [false, true]) {
      await page.locator('body').evaluate((b, on) => b.classList.toggle('collapsed', on), collapsed);
      const field = page.locator('#composer');
      await expect.poll(async () => { // the sidebar moves for a moment
        const a = await edges(field);
        await page.waitForTimeout(50);
        return JSON.stringify(a) === JSON.stringify(await edges(field));
      }).toBe(true);
      await page.locator('#new-note').click();
      expect(await edges(editor(page)), `${width}px, collapsed: ${collapsed}`).toEqual(await edges(field));
      await page.locator('#ed-close').click();
      await expect(editor(page)).toBeHidden();
    }
  }
});

test('the editor fills a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 700 });
  await page.goto('/');
  await page.locator('#new-note').click();
  expect(await editor(page).boundingBox()).toEqual({ x: 0, y: 0, width: 400, height: 700 });
});

test('a list typed with the keyboard is still there after a reload', async ({ page, request }) => {
  await page.goto('/');
  await page.keyboard.press('l');
  await page.keyboard.type('milk');
  await page.keyboard.press('Enter');
  await page.keyboard.type('eggs');
  await page.keyboard.press('Escape');
  await expect(editor(page)).toBeHidden();
  await page.reload();
  await expect(card(page, 'milk')).toContainText('eggs');
  expect((await notes(request))[0].items.map((i) => i.text)).toEqual(['milk', 'eggs']);
});

test('selecting text past the edge keeps the editor open, a click outside closes it', async ({ page, request }) => {
  await addNote(request, { body: 'some text' });
  await page.goto('/');
  await card(page, 'some text').click();
  const box = await page.locator('#ed-body').boundingBox();
  await page.mouse.move(box.x + 60, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(1190, 790, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await expect(editor(page)).toBeVisible();
  await page.mouse.click(1190, 790);
  await expect(editor(page)).toBeHidden();
});

test('the keyboard focus stays on the cards', async ({ page, request }) => {
  await addNote(request, { title: 'List', checklist: true, items: [{ id: 'a', text: 'one' }, { id: 'b', text: 'two' }] });
  await page.goto('/');
  await card(page, 'List').getByTitle('Check', { exact: true }).first().focus();
  await page.keyboard.press('Enter');
  await expect(card(page, 'List')).toContainText('1 checked item');
  await expect(card(page, 'List').getByTitle('Check', { exact: true })).toBeFocused();

  await card(page, 'List').focus();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeVisible();
  await page.locator('#ed-title').fill('List 2');
  await page.locator('#ed-close').click();
  await expect(card(page, 'List 2')).toBeFocused();
});

test('a cleared note goes to the trash and undo brings it back', async ({ page, request }) => {
  await addNote(request, { body: 'keep me' });
  await page.goto('/');
  await card(page, 'keep me').click();
  await page.locator('#ed-body').fill('');
  await page.locator('#ed-close').click();
  await expect(page.locator('#toast')).toContainText('Empty note moved to Trash');
  await page.locator('#toast button').click();
  await expect(card(page, 'keep me')).toBeVisible();
  await expect.poll(async () => (await notes(request))[0].trashed).toBe(false);
});

test('two devices see and merge each other\'s changes', async ({ page, browser, baseURL, request }) => {
  await addNote(request, { title: 'Shopping', checklist: true, items: [{ id: 'a', text: 'milk' }, { id: 'b', text: 'eggs' }] });
  const other = await (await browser.newContext({ baseURL })).newPage();
  await page.goto('/');
  await other.goto('/');
  await expect(card(page, 'Shopping')).toBeVisible();

  // One device sends its change late, based on the list before the other tick.
  let release;
  const held = new Promise((r) => { release = r; });
  await other.route('**/api/notes/*', async (route) => { await held; await route.continue(); });
  const tick = (p, text) => p.locator('.card-list li', { hasText: text }).locator('.check').click();
  await tick(other, 'eggs');
  await tick(page, 'milk');
  await expect.poll(async () => (await notes(request))[0].items[0].done).toBe(true);
  release();
  for (const p of [page, other]) await expect(card(p, 'Shopping')).toContainText('2 checked items');
  await other.context().close();
});

test('an image can be added and is shown', async ({ page }) => {
  await page.goto('/');
  const buffer = await page.locator('#composer').screenshot();
  await page.locator('#file-input').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer });
  await expect(page.locator('#ed-images img')).toBeVisible();
  await page.locator('#ed-close').click();
  const img = page.locator('.card img');
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
});
