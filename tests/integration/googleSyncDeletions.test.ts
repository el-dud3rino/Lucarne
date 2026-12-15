import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { MockGoogleServer, type MockEvent } from '../mocks/googleMockServer.js';

// Regression: events deleted in Google stayed on the wall. Full syncs (expired token, first sync)
// never removed anything, and a cancelled repeating series didn't match its stored occurrences.
test('Events deleted in Google are removed from Lucarne', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-gdeletions-'));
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
    const { initSchema } = await import('../../src/server/db/schema.js');
    const { seedIfNeeded } = await import('../../src/server/db/seed.js');
    const { db } = await import('../../src/server/db/connection.js');
    const { exchangeCodeAndSaveAccount, syncAllEnabledCalendars } = await import('../../src/server/services/google.js');
    initSchema();
    seedIfNeeded();

    const accId = await exchangeCodeAndSaveAccount('code_parent1', 'http://localhost:3001');
    db.prepare('UPDATE calendar_sources SET enabled = 0 WHERE google_account_id = ?').run(accId);
    const src = db
      .prepare("SELECT id FROM calendar_sources WHERE google_account_id = ? AND external_calendar_id = 'primary'")
      .get(accId) as { id: string };
    db.prepare('UPDATE calendar_sources SET enabled = 1, sync_token = NULL, last_full_sync_at = NULL WHERE id = ?').run(src.id);
    db.prepare('DELETE FROM events WHERE calendar_source_id = ?').run(src.id);

    const soon = (days: number, hour = 15) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      d.setHours(hour, 0, 0, 0);
      return d.toISOString();
    };
    const ev = (id: string, days: number, summary = id): MockEvent => ({
      id,
      summary,
      start: { dateTime: soon(days) },
      end: { dateTime: soon(days, 16) },
    });
    const ids = () =>
      (db.prepare('SELECT external_event_id FROM events WHERE calendar_source_id = ? ORDER BY external_event_id').all(src.id) as Array<{
        external_event_id: string;
      }>).map((r) => r.external_event_id);
    const lastEventsUrl = () =>
      [...mockServer.recordedRequests].reverse().find((r) => r.url.includes('/calendars/primary/events'))!.url;

    // First sync is a full one: two events plus two occurrences of a weekly series.
    mockServer.eventsByCalendar.set('primary', [
      ev('keep1', 1),
      ev('gone1', 2),
      ev('series1_20261222', 3, 'Swim'),
      ev('series1_20261229', 10, 'Swim'),
    ]);
    await syncAllEnabledCalendars();
    assert.deepEqual(ids(), ['gone1', 'keep1', 'series1_20261222', 'series1_20261229']);
    const fullAt = (db.prepare('SELECT last_full_sync_at FROM calendar_sources WHERE id = ?').get(src.id) as any).last_full_sync_at;
    assert.ok(fullAt, 'a full sync is recorded');

    // 1. Deleting a whole repeating series: Google reports the SERIES id as cancelled.
    mockServer.eventsByCalendar.set('primary', [{ ...ev('series1', 3), status: 'cancelled' }]);
    await syncAllEnabledCalendars();
    assert.match(lastEventsUrl(), /syncToken=/, 'incremental sync within the day');
    assert.deepEqual(ids(), ['gone1', 'keep1'], 'every stored occurrence of the series is removed');

    // 2. Incremental syncs never remove events Google just didn't mention.
    mockServer.eventsByCalendar.set('primary', [ev('keep1', 1)]);
    await syncAllEnabledCalendars();
    assert.deepEqual(ids(), ['gone1', 'keep1']);

    // 3. The daily full sync removes what Google no longer has, but keeps older history.
    db.prepare(
      `INSERT INTO events (id, title, start_iso, end_iso, all_day, member_ids_json, calendar_source_id, external_event_id, updated_at)
       VALUES ('old-row', 'Last spring', '2026-03-01T15:00:00.000Z', '2026-03-01T16:00:00.000Z', 0, '[]', ?, 'old1', ?)`
    ).run(src.id, new Date().toISOString());
    db.prepare("UPDATE calendar_sources SET last_full_sync_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(src.id);
    await syncAllEnabledCalendars();
    assert.match(lastEventsUrl(), /timeMin=/, 'a full listing was requested');
    assert.doesNotMatch(lastEventsUrl(), /syncToken=/);
    assert.deepEqual(ids(), ['keep1', 'old1'], 'gone1 removed; history before the sync window kept');

    // 4. An expired token (410) also triggers a reconciling full sync.
    mockServer.eventsByCalendar.set('primary', [ev('keep2', 4)]);
    mockServer.syncTokenExpired = true;
    await syncAllEnabledCalendars();
    mockServer.syncTokenExpired = false;
    assert.deepEqual(ids(), ['keep2', 'old1'], 'keep1 removed after the 410 full resync');

    // 5. An empty full listing while many events are on the wall is not trusted.
    mockServer.eventsByCalendar.set('primary', [1, 2, 3, 4, 5, 6, 7].map((n) => ev(`many${n}`, n)));
    await syncAllEnabledCalendars(); // incremental: adds them
    assert.equal(ids().length, 9);
    mockServer.eventsByCalendar.set('primary', []);
    db.prepare("UPDATE calendar_sources SET last_full_sync_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(src.id);
    const res = await syncAllEnabledCalendars();
    assert.equal(ids().length, 9, 'nothing removed');
    assert.equal(res.failed.length, 1, 'reported as a sync problem instead');
    assert.match(res.failed[0].message, /listed no events/);
  } finally {
    await mockServer.stop();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore (the database is still open on Windows)
    }
  }
});
