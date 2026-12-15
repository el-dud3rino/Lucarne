import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Hono } from 'hono';

test('Themes: built-ins and household themes are listed, checked, served and chosen', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-themes-'));
  process.env.DATA_DIR = tempDir;
  try {
    const userThemes = path.join(tempDir, 'themes');
    const add = (id: string, manifest: unknown, css: string, files: Record<string, string> = {}) => {
      fs.mkdirSync(path.join(userThemes, id), { recursive: true });
      fs.writeFileSync(path.join(userThemes, id, 'theme.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
      fs.writeFileSync(path.join(userThemes, id, 'theme.css'), css);
      for (const [f, body] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(userThemes, id, f)), { recursive: true });
        fs.writeFileSync(path.join(userThemes, id, f), body);
      }
    };
    add('harbor', { id: 'harbor', name: 'Harbor', mode: 'dark', author: 'Us' }, '@font-face{font-family:H;src:url(fonts/h.woff2)} :root{--color-canvas:#0f1a2b}', {
      'fonts/h.woff2': 'wOF2fake',
      'notes.txt': 'not served',
      'evil.svg': '<svg onload="alert(1)"/>',
    });
    add('sneaky', { id: 'sneaky', name: 'Sneaky', mode: 'light' }, ':root{background:url(https://evil.example/x.png)}');
    add('broken', '{ not json', ':root{}');
    add('night', { id: 'night', name: 'My Night', mode: 'dark' }, ':root{}');

    const { initSchema } = await import('../../src/server/db/schema.js');
    const { seedIfNeeded } = await import('../../src/server/db/seed.js');
    const { themesRouter, themeFilesRouter } = await import('../../src/server/routes/themes.js');
    const { settingsRouter } = await import('../../src/server/routes/settings.js');
    initSchema();
    seedIfNeeded();
    const app = new Hono();
    app.route('/api/themes', themesRouter);
    app.route('/themes', themeFilesRouter);
    app.route('/api/settings', settingsRouter);

    const list = (await (await app.request('/api/themes')).json()) as Array<any>;
    const byId = Object.fromEntries(list.map((t) => [t.id + (t.builtIn ? '' : ':user'), t]));
    assert.deepEqual(
      list.filter((t) => t.builtIn).map((t) => t.id),
      ['classic', 'night', 'sage'],
      'built-ins, Classic first'
    );
    assert.ok(list.filter((t) => t.builtIn).every((t) => !t.error), 'built-in themes pass their own checks');
    assert.equal(byId['harbor:user'].error, undefined);
    assert.equal(byId['harbor:user'].author, 'Us');
    assert.match(byId['sneaky:user'].error, /web addresses/);
    assert.match(byId['broken:user'].error, /not valid JSON/);
    assert.match(byId['night:user'].error, /built-in theme/);

    // Files: theme.css and allowed assets only.
    const get = (u: string) => app.request(u);
    let res = await get('/themes/night/theme.css');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type')!, /text\/css/);
    assert.match(await res.text(), /color-scheme: dark/);
    res = await get('/themes/harbor/fonts/h.woff2');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'font/woff2');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    for (const bad of [
      '/themes/harbor/notes.txt',
      '/themes/harbor/evil.svg',
      '/themes/harbor/theme.json',
      '/themes/harbor/%2e%2e/%2e%2e/lucarne.db',
      '/themes/harbor/..%2F..%2Flucarne.db',
      '/themes/sneaky/theme.css',
      '/themes/nope/theme.css',
      '/themes/Harbor/theme.css',
    ]) {
      assert.equal((await get(bad)).status, 404, bad);
    }

    // Choosing: only a usable theme.
    const put = (body: unknown) =>
      app.request('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(((await (await app.request('/api/settings')).json()) as any).themeId, 'classic', 'Classic by default');
    assert.equal((await put({ themeId: 'sneaky' })).status, 400);
    assert.equal((await put({ themeId: 'missing' })).status, 400);
    assert.equal((await put({ themeId: '../x' })).status, 400);
    const ok = await put({ themeId: 'harbor' });
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as any).themeId, 'harbor');
    assert.equal((await put({ themeId: 'night' })).status, 200, 'the built-in Night wins over a household folder of the same name');
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore (the database is still open on Windows)
    }
  }
});
