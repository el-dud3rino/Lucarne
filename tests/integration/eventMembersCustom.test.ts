import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Hono } from 'hono';
import { MockGoogleServer, type MockEvent } from '../mocks/googleMockServer.js';

// Regression: a Family-calendar event re-tagged to Mom in Lucarne went back to Family as soon as
// the event changed in Google (a location was added), because sync always reset the people.
test('People picked in Lucarne survive Google changes and calendar re-mapping', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-evmembers-'));
  const mockServer = new MockGoogleServer();
  const mockUrl = await mockServer.start();
  process.env.DATA_DIR = tempDir;
  process.env.GOOGLE_OAUTH_BASE_URL = mockUrl;
  process.env.GOOGLE_API_BASE_URL = mockUrl;
  process.env.GOOGLE_PHOTOS_PICKER_BASE_URL = mockUrl;
  process.env.GOOGLE_AUTH_BASE_URL = `${mockUrl}/auth`;
  process.env.GOOGLE_CLIENT_ID = 'test_client_id';
  process.env.GOOGLE_CLIENT_SECRET = 'test_client_secret';

  try {
    const { initSchema, migrations } = await import('../../src/server/db/schema.js');
    const { seedIfNeeded } = await import('../../src/server/db/seed.js');
    const { db } = await import('../../src/server/db/connection.js');
    const { eventsRouter } = await import('../../src/server/routes/events.js');
    const { settingsRouter } = await import('../../src/server/routes/settings.js');
    const { exchangeCodeAndSaveAccount, syncAllEnabledCalendars, flushOutboxMutations } = await import(
      '../../src/server/services/google.js'
    );
    initSchema();
    seedIfNeeded();

    const app = new Hono();
    app.route('/api/events', eventsRouter);
    app.route('/api/settings', settingsRouter);
    const json = (method: string, body?: unknown) => ({
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    // A "Family" Google calendar mapped to the Family member.
    const accId = await exchangeCodeAndSaveAccount('code_parent1', 'http://localhost:3001');
    db.prepare('UPDATE calendar_sources SET enabled = 0 WHERE google_account_id = ?').run(accId);
    const src = db
      .prepare("SELECT id FROM calendar_sources WHERE google_account_id = ? AND external_calendar_id = 'primary'")
      .get(accId) as { id: string };
    db.prepare(
      `UPDATE calendar_sources SET enabled = 1, sync_token = NULL, member_ids_json = '["mem-family"]', member_id = 'mem-family' WHERE id = ?`
    ).run(src.id);
    db.prepare('DELETE FROM events WHERE calendar_source_id = ?').run(src.id);

    const licence: MockEvent = {
      id: 'g-licence',
      summary: 'Licence appointment',
      start: { dateTime: '2026-12-15T15:30:00-05:00' },
      end: { dateTime: '2026-12-15T16:30:00-05:00' },
    };
    const picnic: MockEvent = {
      id: 'g-picnic',
      summary: 'Picnic',
      start: { dateTime: '2026-12-16T12:00:00-05:00' },
      end: { dateTime: '2026-12-16T13:00:00-05:00' },
    };
    mockServer.eventsByCalendar.set('primary', [licence, picnic]);
    await syncAllEnabledCalendars();

    const row = (ext: string) =>
      db
        .prepare('SELECT id, location, member_ids_json, members_custom FROM events WHERE external_event_id = ?')
        .get(ext) as { id: string; location: string; member_ids_json: string; members_custom: number };
    assert.deepEqual(JSON.parse(row('g-licence').member_ids_json), ['mem-family'], 'starts with the calendar default');
    assert.equal(row('g-licence').members_custom, 0);

    // 1. Re-tag it to Mom in Lucarne.
    const put = await app.request(`/api/events/${row('g-licence').id}`, json('PUT', { memberIds: ['mem-mom'] }));
    assert.equal(put.status, 200);
    assert.equal(row('g-licence').members_custom, 1, 'people that differ from the calendar default are remembered');
    await flushOutboxMutations(true);

    // 2. A location is added in Google; the change syncs in but Mom stays.
    mockServer.eventsByCalendar.set('primary', [{ ...licence, location: '123 Main St' }, picnic]);
    await syncAllEnabledCalendars();
    assert.equal(row('g-licence').location, '123 Main St', 'the Google change arrives');
    assert.deepEqual(JSON.parse(row('g-licence').member_ids_json), ['mem-mom'], 'the Lucarne pick is kept');

    // 3. Editing the location in Lucarne (the form sends the same people) keeps Mom too.
    await app.request(`/api/events/${row('g-licence').id}`, json('PUT', { location: '456 Oak Ave', memberIds: ['mem-mom'] }));
    assert.equal(row('g-licence').members_custom, 1);

    // 4. Re-mapping the calendar moves the other events, not the hand-picked one.
    const remap = await app.request(`/api/settings/google/sources/${src.id}`, json('PUT', { memberIds: ['mem-dad'] }));
    assert.equal(remap.status, 200);
    assert.deepEqual(JSON.parse(row('g-picnic').member_ids_json), ['mem-dad'], 'other events follow the calendar');
    assert.deepEqual(JSON.parse(row('g-licence').member_ids_json), ['mem-mom'], 'the hand-picked event does not');

    // 5. Choosing the calendar's default again hands the event back to the calendar.
    await app.request(`/api/events/${row('g-licence').id}`, json('PUT', { memberIds: ['mem-dad'] }));
    assert.equal(row('g-licence').members_custom, 0);

    // 6. An event created in Lucarne on that calendar with other people keeps them after syncing.
    const created = await app.request(
      '/api/events',
      json('POST', {
        title: 'Haircut',
        startIso: '2026-12-17T15:00:00.000Z',
        endIso: '2026-12-17T16:00:00.000Z',
        memberIds: ['mem-kid1'],
        calendarSourceId: src.id,
      })
    );
    assert.equal(created.status, 201);
    const createdId = ((await created.json()) as { id: string }).id;
    const custom = db.prepare('SELECT members_custom FROM events WHERE id = ?').get(createdId) as { members_custom: number };
    assert.equal(custom.members_custom, 1);

    // 7. Migration 13 backfills the flag for events already re-tagged before this fix.
    db.prepare('UPDATE events SET members_custom = 0').run();
    db.prepare("UPDATE events SET member_ids_json = '[\"mem-mom\"]' WHERE external_event_id = 'g-licence'").run();
    migrations.find((m) => m.version === 13)!.up(db);
    assert.equal(row('g-licence').members_custom, 1, 'differs from the calendar default -> custom');
    assert.equal(row('g-picnic').members_custom, 0, 'matches the calendar default -> not custom');
  } finally {
    await mockServer.stop();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore (the database is still open on Windows)
    }
  }
});
