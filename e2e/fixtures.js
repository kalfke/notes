// Every test gets its own server with empty data, so tests can run in parallel.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test as base } from '@playwright/test';
import { BINARY } from './build.js';

export { expect } from '@playwright/test';

export const test = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Playwright needs the braces
  baseURL: async ({}, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'notes-e2e-'));
    const server = spawn(BINARY, ['-addr', '127.0.0.1:0', '-data', join(dir, 'notes.json')], { stdio: ['ignore', 'ignore', 'pipe'] });
    const exited = new Promise((r) => { server.once('exit', r); });
    try {
      const url = await new Promise((resolve, reject) => {
        createInterface(server.stderr).on('line', (line) => {
          const m = line.match(/listening on (http:\S+)/);
          if (m) resolve(m[1]);
        });
        server.once('error', reject);
        exited.then(() => reject(new Error('the server stopped')));
      });
      await use(url);
    } finally {
      server.kill('SIGKILL');
      await exited;
      await rm(dir, { recursive: true });
    }
  },

  // The page must work without errors, e.g. from the content security policy.
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await use(page);
    base.expect(errors).toEqual([]);
  },
});

// addNote stores a note through the API.
export async function addNote(request, note) {
  const res = await request.post('/api/notes', { data: note });
  base.expect(res.status()).toBe(201);
  return res.json();
}

export const notes = async (request) => (await request.get('/api/notes')).json();
