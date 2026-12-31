import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import { serve } from '@hono/node-server';
import { initSchema } from './db/schema.js';
import { seedIfNeeded } from './db/seed.js';
import { MEDIA_ART_DIR, MEDIA_PHOTOS_DIR, MEDIA_RECIPES_DIR, backupIfDue, db } from './db/connection.js';
import { registerSSEClient } from './sse.js';
import { familyRouter } from './routes/family.js';
import { eventsRouter } from './routes/events.js';
import { choresRouter } from './routes/chores.js';
import { listsRouter } from './routes/lists.js';
import { macrosRouter } from './routes/macros.js';
import { finishHealthLink, isHealthState } from './services/googleHealth.js';
import { mealsRouter } from './routes/meals.js';
import { photosRouter } from './routes/photos.js';
import { handleGoogleOAuthCallbackRoute, settingsRouter } from './routes/settings.js';
import { syncAllEnabledCalendars } from './services/google.js';
import { keepRouter } from './routes/keep.js';
import { startKeepSyncLoop } from './services/keepSync.js';
import { syncGoogleTasks } from './services/googleTasks.js';
import { themeFilesRouter, themesRouter } from './routes/themes.js';
import { revertHolidayThemeIfOver } from './services/holidayThemes.js';
import { startSharedAlbumLoop } from './services/sharedAlbums.js';
import { startIcsFeedLoop } from './services/icsFeeds.js';
import { countdownsRouter } from './routes/countdowns.js';
import { rewardsRouter } from './routes/rewards.js';
import { routinesRouter } from './routes/routines.js';
import { feedsRouter } from './routes/feeds.js';
import { todayRouter } from './routes/today.js';
import { artRouter } from './routes/art.js';
import { mapsRouter } from './routes/maps.js';
import { refreshUpcomingDriveTimes } from './services/driveTimes.js';

initSchema();
seedIfNeeded();

const app = new Hono();

// Health & LAN info (used by QR code handoff so phones on home Wi-Fi can connect easily!)
/** Last successful Google / feed sync and any current errors, for the "showing saved data" badge. */
function syncHealth() {
  const g = db.prepare("SELECT MAX(last_synced_at) AS last, SUM(CASE WHEN sync_status = 'error' THEN 1 ELSE 0 END) AS errors, COUNT(*) AS n FROM google_accounts").get() as {
    last: string | null;
    errors: number | null;
    n: number;
  };
  const f = db.prepare('SELECT MAX(last_synced_at) AS last, SUM(CASE WHEN sync_error IS NOT NULL THEN 1 ELSE 0 END) AS errors, COUNT(*) AS n FROM ics_feeds WHERE enabled = 1').get() as {
    last: string | null;
    errors: number | null;
    n: number;
  };
  return {
    googleAccounts: Number(g.n),
    googleLastSyncedAt: g.last,
    googleErrors: Number(g.errors || 0),
    feeds: Number(f.n),
    feedsLastSyncedAt: f.last,
    feedErrors: Number(f.errors || 0),
  };
}

app.get('/api/health', (c) => {
  const nets = os.networkInterfaces();
  const lanIps: string[] = [];
  for (const iface of Object.values(nets)) {
    for (const addr of iface || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        lanIps.push(addr.address);
      }
    }
  }
  return c.json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    lanIps,
    hostname: os.hostname(),
    sync: syncHealth(),
  });
});

// Real-time Server-Sent Events stream
app.get('/api/stream', (c) => {
  c.header('Content-Type', 'text/event-stream');
  c.header('Cache-Control', 'no-cache');
  c.header('Connection', 'keep-alive');
  return stream(c, async (s) => {
    const clientId = crypto.randomUUID();
    await s.write(`data: ${JSON.stringify({ type: 'connected', clientId })}\n\n`);
    const unregister = registerSSEClient(clientId, (chunk) => {
      s.write(chunk).catch(() => {});
    });
    s.onAbort(() => {
      unregister();
    });
    // Keep stream open until client disconnects
    await new Promise(() => {});
  });
});

// Themes: the list for Settings, and each theme's files (theme.css, fonts, images)
app.route('/api/themes', themesRouter);
app.route('/themes', themeFilesRouter);

// Google OAuth2 callback redirect
app.get('/api/google/callback', async (c) => {
  const code = c.req.query('code');
  const origin = new URL(c.req.url).origin;
  if (!code) {
    return c.html('<h2>Missing authorization code.</h2><a href="/">Return to Lucarne</a>', 400);
  }
  try {
    const state = c.req.query('state');
    if (isHealthState(state)) await finishHealthLink(state, code, origin);
    else await handleGoogleOAuthCallbackRoute(code, origin);
    return c.redirect('/?tab=settings&oauth=success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OAuth error';
    const safe = msg.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return c.html(`<h2>Google Connection Error</h2><p>${safe}</p><a href="/">Back</a>`, 400);
  }
});

// Mount domain routers
app.route('/api/family', familyRouter);
app.route('/api/events', eventsRouter);
app.route('/api/chores', choresRouter);
app.route('/api/lists', listsRouter);
app.route('/api/meals', mealsRouter);
app.route('/api/macros', macrosRouter);
app.route('/api/photos', photosRouter);
app.route('/api/settings', settingsRouter);
app.route('/api/keep', keepRouter);
app.route('/api/countdowns', countdownsRouter);
app.route('/api/rewards', rewardsRouter);
app.route('/api/routines', routinesRouter);
app.route('/api/feeds', feedsRouter);
app.route('/api/today', todayRouter);
app.route('/api/art', artRouter);
app.route('/api/maps', mapsRouter);

// Serve locally cached media (photos & recipe images) with immutable cache headers for 0ms repeat loads
app.get('/media/:bucket/:file', (c) => {
  const bucket = c.req.param('bucket');
  const file = path.basename(c.req.param('file'));
  const baseDir =
    bucket === 'photos' ? MEDIA_PHOTOS_DIR : bucket === 'recipes' ? MEDIA_RECIPES_DIR : bucket === 'art' ? MEDIA_ART_DIR : null;
  if (!baseDir) return c.notFound();

  const fullPath = path.join(baseDir, file);
  if (!fs.existsSync(fullPath)) return c.notFound();

  const ext = path.extname(file).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
      ? 'image/webp'
      : 'image/jpeg';

  const buf = fs.readFileSync(fullPath);
  return new Response(buf, {
    headers: {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});

// Serve compiled React SPA in production
const clientDist = path.resolve('./dist/client');
if (fs.existsSync(clientDist)) {
  app.get('*', (c) => {
    const reqPath = new URL(c.req.url).pathname;
    const candidate = path.join(clientDist, reqPath === '/' ? 'index.html' : reqPath);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const ext = path.extname(candidate).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.webp': 'image/webp',
        '.ico': 'image/x-icon',
      };
      return new Response(fs.readFileSync(candidate), {
        headers: { 'Content-Type': mimeMap[ext] || 'application/octet-stream' },
      });
    }
    return new Response(fs.readFileSync(path.join(clientDist, 'index.html')), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  });
}

// Background incremental Google Calendar sync every 90s
setInterval(() => {
  syncAllEnabledCalendars().catch(() => {});
}, 90_000).unref();

// Holiday themes: switch back to the everyday theme the day after the holiday
setInterval(() => {
  try {
    revertHolidayThemeIfOver();
  } catch {
    // try again next hour
  }
}, 60 * 60 * 1000).unref();
setTimeout(() => {
  try {
    revertHolidayThemeIfOver();
  } catch {
    // ignore
  }
}, 5_000).unref();

// Google Tasks into the To-Do list (no-op until turned on for an account in Settings)
setInterval(() => {
  syncGoogleTasks().catch(() => {});
}, 120_000).unref();
setTimeout(() => syncGoogleTasks().catch(() => {}), 15_000).unref();

// Two-way Google Keep list sync (no-op until a Keep list is linked)
startKeepSyncLoop();

// Daily re-sync of shared Google Photos albums (new photos appear on the frame automatically)
startSharedAlbumLoop();

// Read-only calendar feeds (school, sports, iCloud/Outlook links) refresh every 30 min
startIcsFeedLoop();

// Daily SQLite backup (keeps the newest 14). Checked at startup and every 30 min, so it still
// happens when the device is restarted more often than once a day.
const runBackupIfDue = () => {
  try {
    backupIfDue();
  } catch (err) {
    console.error('Backup failed:', err instanceof Error ? err.message : err);
  }
};
setTimeout(runBackupIfDue, 60_000).unref();
setInterval(runBackupIfDue, 30 * 60 * 1000).unref();

// Google Maps drive times for the coming week's events (no-op without a Maps key + home address)
setTimeout(() => refreshUpcomingDriveTimes().catch(() => {}), 10_000).unref();
setInterval(() => refreshUpcomingDriveTimes().catch(() => {}), 15 * 60 * 1000).unref();

const port = Number(process.env.PORT || 3001);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`✨ Lucarne server listening on http://localhost:${info.port}`);
});
