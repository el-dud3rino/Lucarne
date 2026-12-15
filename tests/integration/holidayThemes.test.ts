import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Hono } from 'hono';

test('Holiday themes: offered ahead, switched on, and switched back after', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-holiday-'));
  process.env.DATA_DIR = tempDir;
  try {
    const { initSchema } = await import('../../src/server/db/schema.js');
    const { seedIfNeeded } = await import('../../src/server/db/seed.js');
    const { db } = await import('../../src/server/db/connection.js');
    const svc = await import('../../src/server/services/holidayThemes.js');
    const { themesRouter } = await import('../../src/server/routes/themes.js');
    const { settingsRouter } = await import('../../src/server/routes/settings.js');
    initSchema();
    seedIfNeeded();
    const app = new Hono();
    app.route('/api/themes', themesRouter);
    app.route('/api/settings', settingsRouter);
    const settings = async () => (await (await app.request('/api/settings')).json()) as any;
    const put = (body: unknown) =>
      app.request('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const reset = () => db.prepare("DELETE FROM app_settings WHERE key LIKE 'holiday%' OR key = 'themeBeforeHoliday'").run();

    // The household uses Night every day.
    assert.equal((await put({ themeId: 'night' })).status, 200);

    // Nothing to offer in the summer lull before the 4th's window; then the 4th of July.
    assert.equal(svc.currentHolidayOffer('2026-05-20'), null);
    let offer = svc.currentHolidayOffer('2026-06-20')!;
    assert.equal(offer.themeId, 'fourth-of-july');
    assert.equal(offer.daysUntil, 14);
    assert.equal(offer.returnTo, 'night');
    // Easter 2027 is March 28: offered from March 7.
    assert.equal(svc.currentHolidayOffer('2027-03-06'), null);
    assert.equal(svc.currentHolidayOffer('2027-03-07')?.themeId, 'easter');
    // Thanksgiving (Nov 26, 2026) and Christmas don't overlap.
    assert.equal(svc.currentHolidayOffer('2026-11-20')?.themeId, 'thanksgiving');
    assert.equal(svc.currentHolidayOffer('2026-11-27'), null);
    assert.equal(svc.currentHolidayOffer('2026-12-04')?.themeId, 'christmas');

    // "Not this year" hides it until next year's.
    svc.answerHolidayOffer('dismiss', 'christmas', '2026-12-25');
    assert.equal(svc.currentHolidayOffer('2026-12-10'), null);
    assert.equal(svc.currentHolidayOffer('2027-12-10')?.themeId, 'christmas');
    // "Don't ask again" hides it for good; Settings can undo that.
    svc.answerHolidayOffer('never', 'christmas', '2027-12-25');
    assert.equal(svc.currentHolidayOffer('2027-12-10'), null);
    assert.deepEqual((await settings()).holidayNeverAsk, ['christmas']);
    assert.equal((await put({ holidayNeverAsk: [] })).status, 200);
    reset();
    // Offers can be turned off.
    await put({ holidayOffers: false });
    assert.equal(svc.currentHolidayOffer('2026-12-10'), null);
    await put({ holidayOffers: true });

    // Accepting switches the theme and remembers Night until after the 25th.
    svc.noteThemeChange('night', 'christmas', '2026-12-10');
    db.prepare("UPDATE app_settings SET value = '\"christmas\"' WHERE key = 'themeId'").run();
    let s = await settings();
    assert.equal(s.themeId, 'christmas');
    assert.equal(s.themeBeforeHoliday, 'night');
    assert.equal(s.holidayRevertAfter, '2026-12-25');
    assert.equal(svc.currentHolidayOffer('2026-12-10'), null, 'not offered while it is on');
    assert.equal(svc.revertHolidayThemeIfOver('2026-12-25'), null, 'kept through the holiday');
    assert.equal(svc.revertHolidayThemeIfOver('2026-12-26'), 'night', 'back to Night the day after');
    s = await settings();
    assert.equal(s.themeId, 'night');
    assert.equal(s.themeBeforeHoliday, null);
    assert.equal(s.holidayRevertAfter, null);

    // Picking a holiday theme in Settings also comes back afterwards; picking an everyday one forgets.
    assert.equal((await put({ themeId: 'thanksgiving' })).status, 200);
    s = await settings();
    assert.equal(s.themeBeforeHoliday, 'night');
    assert.ok(s.holidayRevertAfter, 'a date to switch back after');
    assert.equal((await put({ themeId: 'easter' })).status, 200);
    assert.equal((await settings()).themeBeforeHoliday, 'night', 'holiday to holiday keeps the everyday theme');
    assert.equal((await put({ themeId: 'sage' })).status, 200);
    s = await settings();
    assert.equal(s.themeBeforeHoliday, null);
    assert.equal(svc.revertHolidayThemeIfOver('2099-01-01'), null, 'nothing to switch back');

    // The Home endpoints.
    const post = (body: unknown) =>
      app.request('/api/themes/holiday-offer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await app.request('/api/themes/holiday-offer')).status, 200);
    assert.equal((await post({ action: 'accept', themeId: 'night', date: '2026-12-25' })).status, 400, 'not a holiday theme');
    assert.equal((await post({ action: 'party', themeId: 'christmas', date: '2026-12-25' })).status, 400);
    assert.equal((await post({ action: 'accept', themeId: 'christmas', date: 'soon' })).status, 400);
    assert.equal((await post({ action: 'accept', themeId: 'christmas', date: '2026-12-25' })).status, 200);
    s = await settings();
    assert.equal(s.themeId, 'christmas');
    assert.equal(s.themeBeforeHoliday, 'sage');
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // the database is still open on Windows
    }
  }
});
