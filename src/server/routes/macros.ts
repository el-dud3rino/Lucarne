import { Hono } from 'hono';
import { db } from '../db/connection.js';
import { buildHealthAuthUrl, healthLinks, logMeal, recentLogs, removeHealthLink, undoLog } from '../services/googleHealth.js';
import { normalizeNutrition } from '../../shared/nutrition.js';
import type { MacroMeal } from '../../shared/macros.js';

/** Logging meals to Google Health. */
export const macrosRouter = new Hono();
const message = (err: unknown) =>
  err instanceof Error ? (/fetch failed|timeout/i.test(err.message) ? "Couldn't reach Google. Check the internet connection and try again." : err.message) : String(err);

macrosRouter.get('/links', (c) => c.json(healthLinks()));

macrosRouter.get('/auth-url', (c) => {
  try {
    return c.json({ url: buildHealthAuthUrl(c.req.query('memberId') || '', new URL(c.req.url).origin) });
  } catch (err) {
    return c.json({ error: message(err) }, 400);
  }
});

macrosRouter.delete('/links/:memberId', (c) => {
  removeHealthLink(c.req.param('memberId'));
  return c.json({ ok: true });
});

macrosRouter.get('/logs', (c) => c.json(recentLogs(c.req.query('recipeId') || '')));

macrosRouter.post('/logs', async (c) => {
  const b = await c.req.json<{ id?: string; memberId?: string; recipeId?: string; servings?: number; meal?: MacroMeal }>();
  if (!/^[\w-]{8,64}$/.test(b.id || '')) return c.json({ error: 'Missing entry id' }, 400);
  const row = db.prepare('SELECT id, title, nutrition_json FROM recipes WHERE id = ?').get(b.recipeId || '') as
    | { id: string; title: string; nutrition_json: string | null }
    | undefined;
  if (!row) return c.json({ error: 'Recipe not found' }, 404);
  try {
    const nutrition = row.nutrition_json ? normalizeNutrition(JSON.parse(row.nutrition_json)) : null;
    return c.json(
      await logMeal({ id: b.id!, memberId: b.memberId || '', recipe: { id: row.id, title: row.title, nutrition }, servings: Number(b.servings), meal: b.meal as MacroMeal })
    );
  } catch (err) {
    return c.json({ error: message(err) }, 400);
  }
});

macrosRouter.delete('/logs/:id', async (c) => {
  try {
    await undoLog(c.req.param('id'));
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: message(err) }, 400);
  }
});
