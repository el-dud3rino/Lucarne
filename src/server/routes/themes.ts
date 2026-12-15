import fs from 'node:fs';
import { Hono } from 'hono';
import { findTheme, listThemes, themeFilePath } from '../services/themes.js';
import { answerHolidayOffer, currentHolidayOffer } from '../services/holidayThemes.js';

/** /api/themes: every theme, with why one can't be used. */
export const themesRouter = new Hono();
themesRouter.get('/', (c) => c.json(listThemes()));

/** The holiday theme to offer on Home today (or null). */
themesRouter.get('/holiday-offer', (c) => c.json(currentHolidayOffer()));

/** Answer the offer: { action: "accept" | "dismiss" | "never", themeId, date }. */
themesRouter.post('/holiday-offer', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { action?: string; themeId?: string; date?: string };
  if (!['accept', 'dismiss', 'never'].includes(body.action ?? '')) return c.json({ error: 'action must be accept, dismiss or never' }, 400);
  const theme = typeof body.themeId === 'string' ? findTheme(body.themeId) : undefined;
  if (!theme?.holiday || theme.error) return c.json({ error: 'Not a holiday theme' }, 400);
  if (typeof body.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);
  answerHolidayOffer(body.action as 'accept' | 'dismiss' | 'never', theme.id, body.date);
  return c.json({ ok: true });
});

/** /themes/<id>/<file>: a theme's theme.css, fonts and pictures (nothing else). */
export const themeFilesRouter = new Hono();
themeFilesRouter.get('/:id/*', (c) => {
  const id = c.req.param('id');
  const prefix = `/themes/${id}/`;
  const rest = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : '';
  let file: string;
  try {
    file = decodeURIComponent(rest);
  } catch {
    return c.text('Not found', 404);
  }
  const found = themeFilePath(id, file);
  if (!found) return c.text('Not found', 404);
  return new Response(fs.readFileSync(found.filePath), {
    headers: {
      'Content-Type': found.type,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      // Even opened on its own, a theme file can't run scripts or load anything.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; sandbox",
    },
  });
});
