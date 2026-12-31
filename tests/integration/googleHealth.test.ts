import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { startHealthMock } from '../mocks/healthMock.js';

test('Google Health: link a person, log a meal once, undo it, and never touch the calendar sign-in', async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-ghealth-'));
  const mock = await startHealthMock();
  try {
    const { initSchema } = await import('../../src/server/db/schema.js');
    const { seedIfNeeded } = await import('../../src/server/db/seed.js');
    const { db } = await import('../../src/server/db/connection.js');
    const { macrosRouter } = await import('../../src/server/routes/macros.js');
    const { buildHealthAuthUrl, finishHealthLink } = await import('../../src/server/services/googleHealth.js');
    initSchema();
    seedIfNeeded();
    const app = new Hono().route('/api/macros', macrosRouter);
    const api = async (method: string, url: string, body?: unknown) => {
      const res = await app.request(`/api/macros${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, json: (await res.json()) as any };
    };
    const addRecipe = (id: string, nutrition: object | null) =>
      db.prepare("INSERT INTO recipes (id, title, description, tags_json, ingredients_json, instructions_json, favorite, created_at, nutrition_json) VALUES (?, 'Lemon chicken', '', '[]', '[]', '[]', 0, '2026-01-01', ?)")
        .run(id, nutrition && JSON.stringify(nutrition));
    addRecipe('r1', { calories: 370, proteinG: 37, carbsG: null, fatG: 8 });
    addRecipe('r2', null);
    const link = async () => {
      const url = new URL(buildHealthAuthUrl('mem-dad', 'http://localhost:3001'));
      await finishHealthLink(url.searchParams.get('state')!, 'code', 'http://localhost:3001');
      return url;
    };
    const entry = (id: string, extra = {}) => ({ id, memberId: 'mem-dad', recipeId: 'r1', servings: 1.5, meal: 'DINNER', ...extra });

    // Sign-in problems are explained and leave nothing linked
    await assert.rejects(finishHealthLink('health-forged', 'code', 'http://localhost:3001'), /expired/);
    mock.linked = false;
    await assert.rejects(link(), /Google Health app/);
    mock.linked = true;
    mock.scope = 'openid email';
    await assert.rejects(link(), /nutrition box/);
    assert.deepEqual((await api('GET', '/links')).json, []);

    mock.scope = 'openid email https://www.googleapis.com/auth/googlehealth.nutrition.writeonly';
    const url = await link();
    assert.doesNotMatch(url.searchParams.get('scope')!, /calendar|readonly/, 'asks only to add nutrition');
    assert.deepEqual((await api('GET', '/links')).json, [{ memberId: 'mem-dad', email: 'dad@example.com' }]);

    // Values scale with servings; carbs weren't published, so they're left out
    const first = await api('POST', '/logs', entry('entry-0001'));
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.status, 'ok');
    const [saved] = [...mock.points.values()];
    assert.equal(saved.energy.kcal, 555);
    assert.deepEqual(saved.nutrients, [{ nutrient: 'PROTEIN', quantity: { grams: 55.5 } }]);
    assert.deepEqual(saved.totalFat, { grams: 12 });
    assert.equal('totalCarbohydrate' in saved, false);
    assert.equal(saved.mealType, 'DINNER');
    assert.ok(saved.interval.startTime < saved.interval.endTime);

    await api('POST', '/logs', entry('entry-0001'));
    assert.equal(mock.points.size, 1, 'a double tap logs once');
    assert.equal((await api('GET', '/logs?recipeId=r1')).json.length, 1);

    assert.equal((await api('DELETE', '/logs/entry-0001')).status, 200);
    assert.equal(mock.points.size, 0, 'undo removes it from Google');

    // Refused: nothing kept. Connection lost: flagged, and a retry doesn't add a second one.
    mock.mode = 'refuse';
    assert.equal((await api('POST', '/logs', entry('entry-0002'))).status, 400);
    assert.deepEqual((await api('GET', '/logs?recipeId=r1')).json, []);
    mock.mode = 'drop';
    assert.equal((await api('POST', '/logs', entry('entry-0003'))).json.status, 'unsure');
    mock.mode = 'ok';
    const sent = mock.points.size;
    assert.equal((await api('POST', '/logs', entry('entry-0003'))).json.status, 'unsure');
    assert.equal(mock.points.size, sent);

    // Old sign-ins renew themselves; bad requests are turned away
    db.prepare('UPDATE health_links SET expiry_date = 0').run();
    assert.equal((await api('POST', '/logs', entry('entry-0004'))).status, 200);
    assert.equal(mock.refreshed, 1);
    for (const bad of [{ servings: 0 }, { servings: 99 }, { meal: 'FEAST' }, { recipeId: 'r2' }, { memberId: 'mem-mom' }]) {
      assert.equal((await api('POST', '/logs', entry('entry-0005', bad))).status, 400, JSON.stringify(bad));
    }

    await api('DELETE', '/links/mem-dad');
    assert.deepEqual((await api('GET', '/links')).json, []);
    assert.equal(mock.revoked, 0, 'disconnecting must not revoke: that would sign the calendars out too');
  } finally {
    await mock.stop();
  }
});
