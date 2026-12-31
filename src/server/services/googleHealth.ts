import crypto from 'node:crypto';
import { db } from '../db/connection.js';
import { broadcastInvalidate } from '../sse.js';
import { describeGoogleError } from './googleErrors.js';
import { getGoogleApiBaseUrl, getGoogleAuthBaseUrl, getGoogleOAuthBaseUrl, getGoogleOAuthConfig } from './google.js';
import { MACRO_MEALS, type MacroLogEntry, type MacroMeal } from '../../shared/macros.js';
import type { RecipeNutrition } from '../../shared/nutrition.js';

/**
 * Logs what someone ate (calories, protein, carbs, fat) to their Google Health account.
 *
 * Each person links their own account, with its own sign-in that can only add nutrition and remove
 * what Lucarne added. It is kept apart from the calendar sign-in on purpose. Never revoke a Health
 * token: Google cancels ALL of Lucarne's access for that person, calendars included.
 */

export const HEALTH_SCOPE = 'https://www.googleapis.com/auth/googlehealth.nutrition.writeonly';
const LOGS = 'users/me/dataTypes/nutrition-log/dataPoints';
const RELINK = 'Google Health needs you to sign in again. Open Settings → Google Health and tap Connect.';
const healthBase = () => (process.env.GOOGLE_HEALTH_BASE_URL || 'https://health.googleapis.com').replace(/\/+$/, '');

/** Sign-ins in progress: random state -> who it's for. */
const pending = new Map<string, { memberId: string; until: number }>();
const STATE_PREFIX = 'health-';

export const isHealthState = (state: string | undefined): state is string => Boolean(state?.startsWith(STATE_PREFIX));

export function buildHealthAuthUrl(memberId: string, origin: string): string {
  const { clientId, redirectUri } = getGoogleOAuthConfig(origin);
  if (!clientId) throw new Error('Google Client ID is not configured yet.');
  if (!db.prepare('SELECT 1 FROM family_members WHERE id = ?').get(memberId)) throw new Error('Family member not found');
  for (const [k, v] of pending) if (v.until < Date.now()) pending.delete(k);
  const state = STATE_PREFIX + crypto.randomBytes(18).toString('base64url');
  pending.set(state, { memberId, until: Date.now() + 15 * 60_000 });
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: `openid email ${HEALTH_SCOPE}`,
    access_type: 'offline', prompt: 'consent select_account', state,
  });
  return `${getGoogleAuthBaseUrl()}?${params.toString()}`;
}

/** Google answered and refused, so nothing was changed. */
class Refused extends Error {}

/** Short, useful message for a failed Google Health call. */
function healthError(status: number, text: string): Error {
  if (text.includes('ACCOUNT_NOT_LINKED')) {
    return new Refused('This Google account has no Google Health profile yet. Sign in to the Google Health app on a phone with it once, then try again.');
  }
  if (status === 401 || text.includes('invalid_grant') || text.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) return new Refused(RELINK);
  const msg = describeGoogleError('Google Health', status, text);
  return status >= 500 ? new Error(msg) : new Refused(msg);
}

async function tokenRequest(fields: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; expires_in: number; scope?: string }> {
  const { clientId, clientSecret } = getGoogleOAuthConfig();
  const res = await fetch(`${getGoogleOAuthBaseUrl()}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw healthError(res.status, await res.text());
  return (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
}
const expiryOf = (seconds: number) => Date.now() + (seconds - 60) * 1000;

/** Finishes the sign-in Google redirected back from. */
export async function finishHealthLink(state: string, code: string, origin: string): Promise<void> {
  const started = pending.get(state);
  pending.delete(state);
  if (!started || started.until < Date.now()) throw new Error('That sign-in expired. Go back to Settings → Google Health and tap Connect again.');
  const tokens = await tokenRequest({ code, redirect_uri: getGoogleOAuthConfig(origin).redirectUri, grant_type: 'authorization_code' });
  if (tokens.scope && !tokens.scope.split(/\s+/).includes(HEALTH_SCOPE)) {
    throw new Error("The nutrition box on Google's screen wasn't ticked, so Lucarne can't add meals. Connect again and tick it.");
  }
  if (!tokens.refresh_token) throw new Error("Google didn't return a lasting sign-in. Please connect again.");
  const auth = { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(20_000) };

  // Catches "no Google Health profile" now instead of at the first meal. Other failures don't matter here.
  const identity = await fetch(`${healthBase()}/v4/users/me/identity`, auth).catch(() => null);
  if (identity && !identity.ok) {
    const text = await identity.text();
    if (/ACCOUNT_NOT_LINKED|SERVICE_DISABLED/.test(text)) throw healthError(identity.status, text);
  }
  const user = await fetch(`${getGoogleApiBaseUrl()}/oauth2/v2/userinfo`, auth);
  const email = user.ok ? String(((await user.json()) as { email?: string }).email ?? '') : '';
  db.prepare(
    `INSERT INTO health_links (member_id, email, access_token, refresh_token, expiry_date, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(member_id) DO UPDATE SET email = excluded.email, access_token = excluded.access_token,
       refresh_token = excluded.refresh_token, expiry_date = excluded.expiry_date`
  ).run(started.memberId, email, tokens.access_token, tokens.refresh_token, expiryOf(tokens.expires_in), new Date().toISOString());
  broadcastInvalidate(['settings']);
}

export function healthLinks(): Array<{ memberId: string; email: string }> {
  return (db.prepare('SELECT member_id, email FROM health_links').all() as Array<{ member_id: string; email: string }>).map((r) => ({
    memberId: r.member_id,
    email: r.email,
  }));
}

/** Forgets the sign-in on this device only (see the note at the top about revoking). */
export function removeHealthLink(memberId: string): void {
  db.prepare('DELETE FROM health_links WHERE member_id = ?').run(memberId);
  broadcastInvalidate(['settings']);
}

async function accessToken(memberId: string): Promise<string> {
  const link = db.prepare('SELECT * FROM health_links WHERE member_id = ?').get(memberId) as
    | { access_token: string; refresh_token: string; expiry_date: number }
    | undefined;
  if (!link) throw new Error('Connect Google Health for this person in Settings first.');
  if (Date.now() < link.expiry_date) return link.access_token;
  const t = await tokenRequest({ refresh_token: link.refresh_token, grant_type: 'refresh_token' });
  db.prepare('UPDATE health_links SET access_token = ?, expiry_date = ? WHERE member_id = ?').run(t.access_token, expiryOf(t.expires_in), memberId);
  return t.access_token;
}

async function call(memberId: string, path: string, body: unknown): Promise<{ response?: { name?: string }; name?: string; error?: unknown }> {
  const res = await fetch(`${healthBase()}/v4/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken(memberId)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) throw healthError(res.status, text);
  const out = JSON.parse(text || '{}');
  // Changes come back as an "operation", which can report a failure with HTTP 200.
  if (out.error) throw healthError(Number(out.error.code) || 400, JSON.stringify(out));
  return out;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** The Google Health entry for some servings of a recipe. Numbers the site didn't publish are left out, never guessed. */
export function nutritionLog(title: string, n: RecipeNutrition, servings: number, meal: MacroMeal, at: Date) {
  const grams = (v: number) => ({ grams: round1(v * servings) });
  const offset = `${-at.getTimezoneOffset() * 60}s`;
  return {
    nutritionLog: {
      interval: {
        startTime: new Date(at.getTime() - 60_000).toISOString(), startUtcOffset: offset,
        endTime: at.toISOString(), endUtcOffset: offset,
      },
      foodDisplayName: title.slice(0, 120),
      mealType: meal,
      energy: { kcal: Math.round((n.calories ?? 0) * servings) },
      ...(n.carbsG !== null && { totalCarbohydrate: grams(n.carbsG) }),
      ...(n.fatG !== null && { totalFat: grams(n.fatG) }),
      ...(n.proteinG !== null && { nutrients: [{ nutrient: 'PROTEIN', quantity: grams(n.proteinG) }] }),
    },
  };
}

type LogRow = { id: string; member_id: string; recipe_id: string; title: string; servings: number; meal: MacroMeal; calories: number; logged_at: string; point_name: string | null; status: string };
const mapRow = (r: LogRow): MacroLogEntry => ({
  id: r.id, memberId: r.member_id, recipeId: r.recipe_id, title: r.title, servings: r.servings, meal: r.meal,
  calories: r.calories, loggedAt: r.logged_at, status: r.status === 'ok' ? 'ok' : 'unsure',
});

export function recentLogs(recipeId: string): MacroLogEntry[] {
  const since = new Date(Date.now() - 18 * 3600_000).toISOString();
  return (db.prepare('SELECT * FROM macro_logs WHERE recipe_id = ? AND logged_at >= ? ORDER BY logged_at DESC').all(recipeId, since) as LogRow[]).map(mapRow);
}

/**
 * Logs a meal once. Google has no way to spot a repeat, so `id` (made by the screen) does: a double
 * tap or retry returns the first entry instead of adding another.
 */
export async function logMeal(v: { id: string; memberId: string; recipe: { id: string; title: string; nutrition: RecipeNutrition | null }; servings: number; meal: MacroMeal }): Promise<MacroLogEntry> {
  const get = () => db.prepare('SELECT * FROM macro_logs WHERE id = ?').get(v.id) as LogRow | undefined;
  const before = get();
  if (before) return mapRow(before);
  const n = v.recipe.nutrition;
  if (!n?.calories) throw new Error("This recipe's site doesn't list calories, so there's nothing to log.");
  if (!MACRO_MEALS.some((m) => m.id === v.meal)) throw new Error('Pick a meal.');
  if (!(v.servings >= 0.25 && v.servings <= 10)) throw new Error('Pick between ¼ and 10 servings.');

  const at = new Date();
  await accessToken(v.memberId); // sign-in problems surface before anything is recorded
  if (get()) return mapRow(get()!);
  const body = nutritionLog(v.recipe.title, n, v.servings, v.meal, at);
  db.prepare(
    `INSERT INTO macro_logs (id, member_id, recipe_id, title, servings, meal, calories, logged_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sending')`
  ).run(v.id, v.memberId, v.recipe.id, v.recipe.title, v.servings, v.meal, body.nutritionLog.energy.kcal, at.toISOString());
  try {
    const out = await call(v.memberId, LOGS, body);
    db.prepare("UPDATE macro_logs SET status = 'ok', point_name = ? WHERE id = ?").run(out.response?.name ?? out.name ?? null, v.id);
  } catch (err) {
    if (err instanceof Refused) {
      db.prepare('DELETE FROM macro_logs WHERE id = ?').run(v.id);
      throw err;
    }
    // No clear answer (dropped connection, Google error page): it may or may not be there, so say so instead of risking a duplicate.
    db.prepare("UPDATE macro_logs SET status = 'unsure' WHERE id = ?").run(v.id);
  }
  broadcastInvalidate(['macros']);
  return mapRow(get()!);
}

/** Takes a logged meal back out of Google Health. */
export async function undoLog(id: string): Promise<void> {
  const row = db.prepare('SELECT * FROM macro_logs WHERE id = ?').get(id) as LogRow | undefined;
  if (!row) return;
  // An entry stuck on 'sending' means Lucarne stopped midway; treat it as unsure.
  if (row.status === 'sending' && Date.now() - Date.parse(row.logged_at) < 60_000) throw new Error('Still sending. Try again in a moment.');
  if (row.status === 'ok') {
    if (!row.point_name) throw new Error("Google didn't say which entry this is. Delete it in the Google Health app.");
    await call(row.member_id, `${LOGS}:batchDelete`, { names: [row.point_name] });
  }
  db.prepare('DELETE FROM macro_logs WHERE id = ?').run(id);
  broadcastInvalidate(['macros']);
}
