import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { MockGoogleServer, type MockEvent } from '../mocks/googleMockServer.js';

// Regression: Google pages calendar results and puts nextSyncToken only on the last page.
// Lucarne used to read page 1 only, keep the old sync token, and never see later events.
test('Google Calendar sync: every page, no rewrites of unchanged events, holiday calendars throttled', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-googlepaging-'));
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
    const { exchangeCodeAndSaveAccount, syncAllEnabledCalendars } = await import(
      '../../src/server/services/google.js'
    );
    initSchema();
    seedIfNeeded();

    const accId = await exchangeCodeAndSaveAccount('code_parent1', 'http://localhost:3001');
    db.prepare('UPDATE calendar_sources SET enabled = 0 WHERE google_account_id = ?').run(accId);
    const src = db
      .prepare("SELECT id FROM calendar_sources WHERE google_account_id = ? AND external_calendar_id = 'primary'")
      .get(accId) as { id: string };
    db.prepare('UPDATE calendar_sources SET enabled = 1, sync_token = NULL WHERE id = ?').run(src.id);
    db.prepare('DELETE FROM events WHERE calendar_source_id = ?').run(src.id); // linking already synced the defaults

    const event = (n: number): MockEvent => ({
      id: `evt_page_${n}`,
      summary: `Event ${n}`,
      start: { dateTime: `2026-12-${String(10 + (n % 10)).padStart(2, '0')}T15:00:00-05:00` },
      end: { dateTime: `2026-12-${String(10 + (n % 10)).padStart(2, '0')}T16:00:00-05:00` },
    });
    mockServer.eventsByCalendar.set('primary', [1, 2, 3, 4, 5].map(event));
    mockServer.eventsPageSize = 2; // 3 pages: [1,2] [3,4] [5]
    mockServer.nextSyncToken = 'token_after_full';

    const first = await syncAllEnabledCalendars();
    assert.equal(first.failed.length, 0, JSON.stringify(first.failed));

    const titles = () =>
      (db.prepare('SELECT title FROM events WHERE calendar_source_id = ? ORDER BY title').all(src.id) as Array<{
        title: string;
      }>).map((r) => r.title);
    assert.deepEqual(titles(), ['Event 1', 'Event 2', 'Event 3', 'Event 4', 'Event 5'], 'every page imported');
    const tok = () =>
      (db.prepare('SELECT sync_token FROM calendar_sources WHERE id = ?').get(src.id) as { sync_token: string })
        .sync_token;
    assert.equal(tok(), 'token_after_full', 'sync token comes from the last page');

    // Incremental sync whose changes span two pages: the event on page 2 must arrive too.
    mockServer.eventsByCalendar.set('primary', [event(6), event(7), { ...event(8), summary: 'Hills licence apt' }]);
    mockServer.nextSyncToken = 'token_after_incremental';
    const second = await syncAllEnabledCalendars();
    assert.equal(second.failed.length, 0, JSON.stringify(second.failed));
    assert.ok(titles().includes('Hills licence apt'), 'event on a later page of an incremental sync is imported');
    assert.equal(tok(), 'token_after_incremental');

    const pagedRequests = mockServer.recordedRequests.filter(
      (r) => r.url.includes('/calendars/primary/events') && r.url.includes('pageToken=')
    );
    assert.ok(pagedRequests.length >= 2, 'later pages were requested with pageToken');

    // Unchanged events that Google sends again are not rewritten.
    const stamp = () =>
      (db.prepare("SELECT updated_at FROM events WHERE external_event_id = 'evt_page_6'").get() as { updated_at: string })
        .updated_at;
    const before = stamp();
    await new Promise((r) => setTimeout(r, 5));
    await syncAllEnabledCalendars();
    assert.equal(stamp(), before, 'an unchanged event is not rewritten');
    // ...but a real change still is.
    mockServer.eventsByCalendar.set('primary', [{ ...event(6), summary: 'Event 6 moved' }]);
    await syncAllEnabledCalendars();
    assert.ok(titles().includes('Event 6 moved'), 'a changed event is updated');

    // Holiday calendars are checked twice a day, not every run, unless forced.
    db.prepare("UPDATE calendar_sources SET category = 'holiday' WHERE id = ?").run(src.id);
    mockServer.eventsByCalendar.set('primary', [{ ...event(9), summary: 'New holiday' }]);
    const fetchesBefore = mockServer.recordedRequests.filter((r) => r.url.includes('/calendars/primary/events')).length;
    await syncAllEnabledCalendars();
    const fetchesAfter = mockServer.recordedRequests.filter((r) => r.url.includes('/calendars/primary/events')).length;
    assert.equal(fetchesAfter, fetchesBefore, 'a recently synced holiday calendar is skipped');
    assert.ok(!titles().includes('New holiday'));
    await syncAllEnabledCalendars(true);
    assert.ok(titles().includes('New holiday'), 'Sync Now (force) still syncs holiday calendars');
  } finally {
    await mockServer.stop();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore (the database is still open on Windows)
    }
  }
});
