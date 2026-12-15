import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Hono } from 'hono';
import { MockGoogleServer } from '../mocks/googleMockServer.js';

test('Google Tasks come into the To-Do list, and changes on the wall go back', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-gtasks-'));
  const mock = new MockGoogleServer();
  const mockUrl = await mock.start();
  process.env.DATA_DIR = tempDir;
  process.env.GOOGLE_OAUTH_BASE_URL = mockUrl;
  process.env.GOOGLE_API_BASE_URL = mockUrl;
  process.env.GOOGLE_PHOTOS_PICKER_BASE_URL = mockUrl;
  process.env.GOOGLE_AUTH_BASE_URL = `${mockUrl}/auth`;
  process.env.GOOGLE_CLIENT_ID = 'test_client_id';
  process.env.GOOGLE_CLIENT_SECRET = 'test_client_secret';

  try {
    const { initSchema } = await import('../../src/server/db/schema.js');
    const { seedIfNeeded } = await import('../../src/server/db/seed.js');
    const { db } = await import('../../src/server/db/connection.js');
    const { listsRouter } = await import('../../src/server/routes/lists.js');
    const { settingsRouter } = await import('../../src/server/routes/settings.js');
    const { keepRouter } = await import('../../src/server/routes/keep.js');
    const { exchangeCodeAndSaveAccount } = await import('../../src/server/services/google.js');
    const { syncGoogleTasks } = await import('../../src/server/services/googleTasks.js');
    initSchema();
    seedIfNeeded();
    const app = new Hono();
    app.route('/api/lists', listsRouter);
    app.route('/api/settings', settingsRouter);
    app.route('/api/keep', keepRouter);
    const api = async (method: string, url: string, body?: unknown) => {
      const res = await app.request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json()) as any };
    };

    mock.tasklists = [
      { id: 'tl_main', title: 'My Tasks' },
      { id: 'tl_house', title: 'House' },
    ];
    mock.tasksByList.set('tl_main', [
      { id: 't_mortgage', title: 'Pay the mortgage', status: 'needsAction', due: '2026-12-20T00:00:00.000Z' },
      { id: 't_oil', title: 'Oil change', status: 'needsAction' },
      { id: 't_old', title: 'Done long ago', status: 'completed', completed: '2025-01-01T00:00:00.000Z' },
      { id: 't_blank', title: '', status: 'needsAction' },
    ]);
    mock.tasksByList.set('tl_house', [{ id: 't_filter', title: 'Replace furnace filter', status: 'needsAction' }]);

    // An account linked before Tasks existed can't turn it on until it's linked again.
    mock.grantedScope = 'openid email profile https://www.googleapis.com/auth/calendar';
    const accId = await exchangeCodeAndSaveAccount('code_parent1', 'http://localhost:3001');
    let accounts = (await api('GET', '/api/settings/google/accounts')).json.accounts;
    assert.equal(accounts[0].tasksAllowed, false);
    assert.equal((await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { enabled: true })).status, 400);

    mock.grantedScope = 'openid email profile https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks';
    await exchangeCodeAndSaveAccount('code_parent1', 'http://localhost:3001');
    accounts = (await api('GET', '/api/settings/google/accounts')).json.accounts;
    assert.equal(accounts[0].tasksAllowed, true, 'linking again records the Tasks permission');

    // Turning it on makes a To-Do list, tags Dad (the account's name), and imports open tasks.
    const on = await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { enabled: true });
    assert.equal(on.status, 200, JSON.stringify(on.json));
    assert.deepEqual(on.json.failed, []);
    accounts = (await api('GET', '/api/settings/google/accounts')).json.accounts;
    assert.equal(accounts[0].tasksEnabled, true);
    assert.equal(accounts[0].tasksMemberId, 'mem-dad');
    const listId: string = accounts[0].tasksListId;
    const list = db.prepare('SELECT name, is_grocery FROM lists WHERE id = ?').get(listId) as { name: string; is_grocery: number };
    assert.deepEqual({ ...list }, { name: 'To-Do', is_grocery: 0 });

    const items = async () => (await api('GET', `/api/lists/${listId}/items`)).json as Array<any>;
    let got = await items();
    assert.equal(got.length, 3, 'open tasks from both task lists; old completed and blank ones skipped');
    assert.equal(got[0].text, 'Pay the mortgage', 'tasks with a due date come first');
    assert.equal(got[0].dueDate, '2026-12-20');
    assert.ok(got.every((i) => i.addedByMemberId === 'mem-dad' && i.fromGoogleTasks));

    // Syncing again changes nothing.
    await syncGoogleTasks();
    assert.equal((await items()).length, 3);

    // Checking off on the wall completes it in Google.
    const mortgage = got.find((i) => i.text === 'Pay the mortgage');
    await api('PUT', `/api/lists/items/${mortgage.id}`, { checked: true });
    await syncGoogleTasks();
    const gMortgage = mock.tasksByList.get('tl_main')!.find((t) => t.id === 't_mortgage')!;
    assert.equal(gMortgage.status, 'completed');
    assert.equal((await items()).find((i) => i.id === mortgage.id).checked, true, 'still checked after the pull');

    // Un-checking reopens it; renaming renames it.
    await api('PUT', `/api/lists/items/${mortgage.id}`, { checked: false, text: 'Pay the mortgage (Dec)' });
    await syncGoogleTasks();
    assert.equal(gMortgage.status, 'needsAction');
    assert.equal(gMortgage.title, 'Pay the mortgage (Dec)');

    // Changes in Google come in: completed there, renamed there, added there, deleted there.
    const gOil = mock.tasksByList.get('tl_main')!.find((t) => t.id === 't_oil')!;
    gOil.status = 'completed';
    gOil.completed = new Date().toISOString();
    mock.tasksByList.get('tl_house')![0].title = 'Replace furnace filter (16x25)';
    mock.tasksByList.get('tl_main')!.push({ id: 't_new', title: 'Call the plumber', status: 'needsAction' });
    await syncGoogleTasks();
    got = await items();
    assert.equal(got.find((i) => i.text === 'Oil change').checked, true);
    assert.ok(got.some((i) => i.text === 'Replace furnace filter (16x25)'));
    assert.ok(got.some((i) => i.text === 'Call the plumber'));

    mock.tasksByList.set(
      'tl_main',
      mock.tasksByList.get('tl_main')!.filter((t) => t.id !== 't_new')
    );
    await syncGoogleTasks();
    assert.ok(!(await items()).some((i) => i.text === 'Call the plumber'), 'deleted in Google -> removed');

    // Clearing a checked item doesn't delete it in Google (it's done there already).
    await api('POST', `/api/lists/${listId}/clear-checked`);
    await syncGoogleTasks();
    assert.ok(mock.tasksByList.get('tl_main')!.some((t) => t.id === 't_oil'), 'completed task kept in Google');
    assert.ok(!(await items()).some((i) => i.text === 'Oil change'), 'and not re-imported');

    // Checking then clearing before a sync still completes it in Google, and it doesn't come back.
    const filter = (await items()).find((i) => i.text.startsWith('Replace furnace filter'));
    await api('PUT', `/api/lists/items/${filter.id}`, { checked: true });
    await api('POST', `/api/lists/${listId}/clear-checked`);
    await syncGoogleTasks();
    assert.equal(mock.tasksByList.get('tl_house')![0].status, 'completed');
    assert.ok(!(await items()).some((i) => i.text.startsWith('Replace furnace filter')));

    // Deleting an open imported item deletes the task in Google.
    const m2 = (await items()).find((i) => i.text.startsWith('Pay the mortgage'));
    await api('DELETE', `/api/lists/items/${m2.id}`);
    await syncGoogleTasks();
    assert.ok(!mock.tasksByList.get('tl_main')!.some((t) => t.id === 't_mortgage'));

    // To-dos added on the wall stay local.
    await api('POST', `/api/lists/${listId}/items`, { text: 'Buy wrapping paper' });
    await syncGoogleTasks();
    assert.ok((await items()).some((i) => i.text === 'Buy wrapping paper' && !i.fromGoogleTasks));
    assert.ok(![...mock.tasksByList.values()].flat().some((t) => t.title === 'Buy wrapping paper'));

    // Only tasks due within the window (4 weeks by default) come onto the wall.
    const inDays = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T00:00:00.000Z`;
    };
    assert.equal(accounts[0].tasksHorizonDays, 28);
    mock.tasksByList.get('tl_main')!.push(
      { id: 't_far', title: 'Renew passports', status: 'needsAction', due: inDays(300) },
      { id: 't_soon', title: 'Return library books', status: 'needsAction', due: inDays(10) },
      { id: 't_late', title: 'Send thank-you cards', status: 'needsAction', due: inDays(-3) }
    );
    await syncGoogleTasks();
    let texts = (await items()).map((i) => i.text);
    assert.ok(!texts.includes('Renew passports'), 'due in 300 days waits in Google');
    assert.ok(texts.includes('Return library books') && texts.includes('Send thank-you cards'), 'soon and overdue show');

    assert.equal((await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { horizonDays: 0 })).status, 200);
    assert.ok((await items()).some((i) => i.text === 'Renew passports'), '"Any time" shows everything');

    await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { horizonDays: 7 });
    texts = (await items()).map((i) => i.text);
    assert.ok(!texts.includes('Renew passports') && !texts.includes('Return library books'), 'a shorter window takes them off');
    assert.ok(texts.includes('Send thank-you cards'), 'overdue still shows');
    assert.ok(texts.includes('Buy wrapping paper'), 'local to-dos untouched');
    assert.ok(mock.tasksByList.get('tl_main')!.some((t) => t.id === 't_far'), 'nothing deleted in Google');
    assert.equal((await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { horizonDays: 5 })).status, 400);
    await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { horizonDays: 28 });

    // A list can't sync with both Google Tasks and Keep.
    const keepTry = await api('PUT', `/api/keep/links/${listId}`, { keepNoteId: 'note1', keepNoteTitle: 'To-Do' });
    assert.equal(keepTry.status, 400);
    assert.match(keepTry.json.error, /Google Tasks/);
    const groceries = db.prepare("SELECT id FROM lists WHERE is_grocery = 1 LIMIT 1").get() as { id: string };
    db.prepare("INSERT INTO keep_list_links (list_id, keep_note_id, keep_note_title, created_at) VALUES (?, 'note2', 'Shopping', ?)").run(groceries.id, new Date().toISOString());
    const tasksTry = await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { listId: groceries.id });
    assert.equal(tasksTry.status, 400);
    assert.match(tasksTry.json.error, /Google Keep/);
    db.prepare('DELETE FROM keep_list_links WHERE list_id = ?').run(groceries.id);

    // Another person can be chosen; imported items move with it.
    await api('PUT', `/api/settings/google/accounts/${accId}/tasks`, { memberId: 'mem-mom' });
    mock.tasksByList.get('tl_main')!.push({ id: 't_mom', title: 'Book dentist', status: 'needsAction' });
    await syncGoogleTasks();
    assert.equal((await items()).find((i) => i.text === 'Book dentist').addedByMemberId, 'mem-mom');

    // An empty answer from Google while several open tasks are on the wall is not trusted.
    for (let n = 0; n < 6; n++) mock.tasksByList.get('tl_main')!.push({ id: `t_many${n}`, title: `Task ${n}`, status: 'needsAction' });
    await syncGoogleTasks();
    const before = (await items()).length;
    const saved = new Map(mock.tasksByList);
    mock.tasksByList.set('tl_main', []);
    mock.tasksByList.set('tl_house', []);
    const res = await syncGoogleTasks();
    assert.equal((await items()).length, before, 'nothing removed');
    assert.match(res.failed[0]?.message || '', /listed no open tasks/);
    for (const [k, v] of saved) mock.tasksByList.set(k, v);

    // Deleting the To-Do list turns Tasks off rather than recreating it.
    await api('DELETE', `/api/lists/${listId}`);
    accounts = (await api('GET', '/api/settings/google/accounts')).json.accounts;
    assert.equal(accounts[0].tasksEnabled, false);
    await syncGoogleTasks();
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM lists WHERE name = 'To-Do'").get() as { n: number }).n, 0);
    assert.ok(mock.tasksByList.get('tl_main')!.length > 0, 'nothing deleted in Google');
  } finally {
    await mock.stop();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore (the database is still open on Windows)
    }
  }
});
