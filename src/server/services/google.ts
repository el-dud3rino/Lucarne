import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, MEDIA_PHOTOS_DIR, runTransaction } from '../db/connection.js';
import { broadcastInvalidate } from '../sse.js';
import { describeGoogleError, googleApiError } from './googleErrors.js';
import { categoryForCalendar, categoryForEvent, isEventCategory } from '../../shared/eventCategories.js';

export function getGoogleOAuthBaseUrl(): string {
  return (process.env.GOOGLE_OAUTH_BASE_URL || 'https://oauth2.googleapis.com').replace(/\/+$/, '');
}

export function getGoogleApiBaseUrl(): string {
  return (process.env.GOOGLE_API_BASE_URL || 'https://www.googleapis.com').replace(/\/+$/, '');
}

export function getGooglePhotosPickerBaseUrl(): string {
  return (
    process.env.GOOGLE_PHOTOS_PICKER_BASE_URL || 'https://photospicker.googleapis.com'
  ).replace(/\/+$/, '');
}

export function getGoogleAuthBaseUrl(): string {
  return (
    process.env.GOOGLE_AUTH_BASE_URL || 'https://accounts.google.com/o/oauth2/v2/auth'
  ).replace(/\/+$/, '');
}

function getSettingString(key: string, envFallback = ''): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (row) {
    try {
      const parsed = JSON.parse(row.value);
      if (typeof parsed === 'string' && parsed.trim()) return parsed.trim();
    } catch {
      // ignore
    }
  }
  return envFallback.trim();
}

export function getGoogleOAuthConfig(originFallback?: string) {
  const clientId = getSettingString('googleClientId', process.env.GOOGLE_CLIENT_ID || '');
  const clientSecret = getSettingString(
    'googleClientSecret',
    process.env.GOOGLE_CLIENT_SECRET || ''
  );
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI ||
    `${originFallback || 'http://localhost:3001'}/api/google/callback`;
  return { clientId, clientSecret, redirectUri };
}

/**
 * All-day date conventions:
 * - Google: `end.date` is EXCLUSIVE (a one-day event on Nov 2 has end.date = Nov 3).
 * - Lucarne: endIso is the INCLUSIVE last day at T23:59:59.000Z (compared by date string).
 */
function shiftDateStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function googleAllDayToLocal(
  startDate: string,
  endDateExclusive?: string
): { startIso: string; endIso: string } {
  let lastDay = startDate;
  if (endDateExclusive) {
    const inclusive = shiftDateStr(endDateExclusive, -1);
    if (inclusive > startDate) lastDay = inclusive;
  }
  return { startIso: `${startDate}T00:00:00.000Z`, endIso: `${lastDay}T23:59:59.000Z` };
}

export function localAllDayToGoogle(
  startIso: string,
  endIso: string
): { start: { date: string }; end: { date: string } } {
  const startDate = startIso.slice(0, 10);
  let lastDay = endIso.slice(0, 10);
  if (lastDay < startDate) lastDay = startDate;
  return { start: { date: startDate }, end: { date: shiftDateStr(lastDay, 1) } };
}

const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
  'https://www.googleapis.com/auth/tasks',
].join(' ');

export const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';

export function buildGoogleAuthUrl(origin: string): string {
  const { clientId, redirectUri } = getGoogleOAuthConfig(origin);
  if (!clientId) {
    throw new Error('Google Client ID is not configured yet.');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    include_granted_scopes: 'true',
    access_type: 'offline',
    prompt: 'consent select_account',
  });
  return `${getGoogleAuthBaseUrl()}?${params.toString()}`;
}

export async function exchangeCodeAndSaveAccount(code: string, origin: string): Promise<string> {
  const { clientId, clientSecret, redirectUri } = getGoogleOAuthConfig(origin);
  const tokenRes = await fetch(`${getGoogleOAuthBaseUrl()}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) {
    const errTxt = await tokenRes.text();
    throw new Error(describeGoogleError('Google sign-in', tokenRes.status, errTxt));
  }
  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  };

  const userRes = await fetch(`${getGoogleApiBaseUrl()}/oauth2/v2/userinfo`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!userRes.ok) {
    throw new Error('Failed to fetch Google user profile');
  }
  const profile = (await userRes.json()) as {
    email: string;
    name?: string;
    picture?: string;
  };

  const existing = db
    .prepare('SELECT id, refresh_token FROM google_accounts WHERE email = ?')
    .get(profile.email) as { id: string; refresh_token: string } | undefined;

  const accountId = existing?.id || crypto.randomUUID();
  const refreshToken = tokens.refresh_token || existing?.refresh_token || '';
  const expiryDate = Date.now() + (tokens.expires_in - 60) * 1000;

  db.prepare(
    `INSERT INTO google_accounts (id, email, display_name, avatar_url, access_token, refresh_token, expiry_date, sync_status, granted_scopes)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ok', ?)
     ON CONFLICT(email) DO UPDATE SET
       granted_scopes = COALESCE(excluded.granted_scopes, google_accounts.granted_scopes),
       display_name = excluded.display_name,
       avatar_url = excluded.avatar_url,
       access_token = excluded.access_token,
       refresh_token = CASE WHEN excluded.refresh_token != '' THEN excluded.refresh_token ELSE google_accounts.refresh_token END,
       expiry_date = excluded.expiry_date,
       sync_status = 'ok',
       sync_error = NULL`
  ).run(
    accountId,
    profile.email,
    profile.name || profile.email,
    profile.picture || null,
    tokens.access_token,
    refreshToken,
    expiryDate,
    tokens.scope ?? null
  );

  await discoverAccountCalendars(accountId);
  await syncAllEnabledCalendars();
  broadcastInvalidate(['settings', 'events']);
  return accountId;
}

export async function getValidAccessToken(accountId: string): Promise<string> {
  const acc = db
    .prepare('SELECT * FROM google_accounts WHERE id = ?')
    .get(accountId) as
    | {
        id: string;
        access_token: string;
        refresh_token: string;
        expiry_date: number;
      }
    | undefined;

  if (!acc) throw new Error('Google account not found');
  if (Date.now() < acc.expiry_date && acc.access_token) {
    return acc.access_token;
  }
  if (!acc.refresh_token) {
    throw new Error('Refresh token missing; please reconnect Google account');
  }

  const { clientId, clientSecret } = getGoogleOAuthConfig();
  const res = await fetch(`${getGoogleOAuthBaseUrl()}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: acc.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) {
    throw await googleApiError('Google sign-in refresh', res);
  }
  const data = (await res.json()) as { access_token: string; expires_in: number; scope?: string };
  const expiry = Date.now() + (data.expires_in - 60) * 1000;
  db.prepare(
    'UPDATE google_accounts SET access_token = ?, expiry_date = ?, granted_scopes = COALESCE(?, granted_scopes) WHERE id = ?'
  ).run(data.access_token, expiry, data.scope ?? null, accountId);
  return data.access_token;
}

export async function discoverAccountCalendars(accountId: string): Promise<void> {
  const token = await getValidAccessToken(accountId);
  const res = await fetch(`${getGoogleApiBaseUrl()}/calendar/v3/users/me/calendarList`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw await googleApiError('Google Calendar API', res);
  const data = (await res.json()) as {
    items?: Array<{ id: string; summary: string; accessRole: string; primary?: boolean }>;
  };

  const upsert = db.prepare(`
    INSERT INTO calendar_sources (id, google_account_id, external_calendar_id, name, member_id, enabled, is_writable, category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(google_account_id, external_calendar_id) DO UPDATE SET
      name = excluded.name,
      is_writable = excluded.is_writable
  `);

  for (const cal of data.items || []) {
    const writable = cal.accessRole === 'owner' || cal.accessRole === 'writer' ? 1 : 0;
    upsert.run(
      crypto.randomUUID(),
      accountId,
      cal.id,
      cal.summary || cal.id,
      null, // new calendars start unassigned; mapped to people in Settings
      cal.primary ? 1 : 0,
      writable,
      categoryForCalendar(cal.id, cal.summary || cal.id) // holiday/birthday calendars are tagged automatically
    );
  }
}

export function ensureOutboxSchema(): void {
  try {
    const cols = db
      .prepare('PRAGMA table_info(outbox_mutations)')
      .all() as Array<{ name: string }>;
    if (cols.length > 0 && !cols.some((c) => c.name === 'next_retry_at')) {
      db.exec('ALTER TABLE outbox_mutations ADD COLUMN next_retry_at INTEGER DEFAULT NULL');
    }
  } catch {
    // Table may not exist yet
  }
}

export async function flushOutboxMutations(force = false): Promise<void> {
  ensureOutboxSchema();

  const nowMs = Date.now();
  const nowIso = new Date().toISOString();

  const pending = (force
    ? db.prepare('SELECT * FROM outbox_mutations ORDER BY created_at ASC LIMIT 25').all()
    : db
        .prepare(
          `SELECT * FROM outbox_mutations
           WHERE next_retry_at IS NULL
              OR (typeof(next_retry_at) = 'integer' AND next_retry_at <= ?)
              OR (typeof(next_retry_at) = 'text' AND next_retry_at <= ?)
           ORDER BY created_at ASC LIMIT 25`
        )
        .all(nowMs, nowIso)) as Array<{
    id: string;
    entity_type: string;
    entity_id: string;
    action: string;
    payload_json: string;
    attempts: number;
    next_retry_at?: number | string | null;
  }>;

  for (const item of pending) {
    try {
      if (item.entity_type === 'event') {
        const payload = JSON.parse(item.payload_json) as {
          calendarSourceId: string;
          externalEventId?: string | null;
          title: string;
          description: string;
          location: string;
          startIso: string;
          endIso: string;
          allDay: boolean;
        };

        const source = db
          .prepare('SELECT * FROM calendar_sources WHERE id = ?')
          .get(payload.calendarSourceId) as
          | { google_account_id: string; external_calendar_id: string; is_writable: number }
          | undefined;

        if (!source || !source.is_writable) {
          db.prepare('DELETE FROM outbox_mutations WHERE id = ?').run(item.id);
          continue;
        }

        const token = await getValidAccessToken(source.google_account_id);
        const encodedCal = encodeURIComponent(source.external_calendar_id);

        if (item.action === 'delete' && payload.externalEventId) {
          const res = await fetch(
            `${getGoogleApiBaseUrl()}/calendar/v3/calendars/${encodedCal}/events/${encodeURIComponent(
              payload.externalEventId
            )}`,
            {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${token}` },
            }
          );

          // 404 and 410 indicate event was already deleted on remote
          if (!res.ok && res.status !== 404 && res.status !== 410) {
            throw await googleApiError('Google Calendar API', res);
          }
        } else if (item.action === 'upsert') {
          // If event was created offline and subsequently deleted before syncing, discard mutation
          if (!payload.externalEventId) {
            const localEvent = db.prepare('SELECT id FROM events WHERE id = ?').get(item.entity_id);
            if (!localEvent) {
              db.prepare('DELETE FROM outbox_mutations WHERE id = ?').run(item.id);
              continue;
            }
          }

          // Check if preceding mutation in queue already created remote event ID
          let targetExternalId = payload.externalEventId;
          if (!targetExternalId) {
            const ev = db
              .prepare('SELECT external_event_id FROM events WHERE id = ?')
              .get(item.entity_id) as { external_event_id?: string | null } | undefined;
            if (ev?.external_event_id) {
              targetExternalId = ev.external_event_id;
            }
          }

          const gBody = {
            summary: payload.title,
            description: payload.description,
            location: payload.location,
            ...(payload.allDay
              ? localAllDayToGoogle(payload.startIso, payload.endIso)
              : { start: { dateTime: payload.startIso }, end: { dateTime: payload.endIso } }),
          };

          const url = targetExternalId
            ? `${getGoogleApiBaseUrl()}/calendar/v3/calendars/${encodedCal}/events/${encodeURIComponent(
                targetExternalId
              )}`
            : `${getGoogleApiBaseUrl()}/calendar/v3/calendars/${encodedCal}/events`;

          const res = await fetch(url, {
            method: targetExternalId ? 'PUT' : 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(gBody),
          });
          if (res.ok) {
            const created = (await res.json()) as { id: string };
            db.prepare('UPDATE events SET external_event_id = ? WHERE id = ?').run(
              created.id,
              item.entity_id
            );
          } else {
            throw await googleApiError('Google Calendar API', res);
          }
        }
      }

      db.prepare('DELETE FROM outbox_mutations WHERE id = ?').run(item.id);
    } catch (err) {
      const nextAttempt = item.attempts + 1;
      const delaySeconds = Math.min(300, 5 * Math.pow(2, item.attempts));
      const nextRetryAt = Date.now() + delaySeconds * 1000;
      const errMsg = err instanceof Error ? err.message : String(err);

      db.prepare(
        'UPDATE outbox_mutations SET attempts = ?, last_error = ?, next_retry_at = ? WHERE id = ?'
      ).run(nextAttempt, errMsg, nextRetryAt, item.id);
    }
  }
}

/** People a calendar's events belong to (multi-select; falls back to the legacy single member_id). */
export function sourceMemberIds(src: { member_ids_json?: string | null; member_id?: string | null }): string[] {
  try {
    const ids = JSON.parse(src.member_ids_json || '[]');
    if (Array.isArray(ids) && ids.length > 0) return ids.map(String);
  } catch {
    // fall through
  }
  return src.member_id ? [src.member_id] : [];
}

/** Same people, ignoring order and duplicates. */
export function sameMembers(a: string[], b: string[]): boolean {
  const A = new Set(a);
  const B = new Set(b);
  return A.size === B.size && [...A].every((m) => B.has(m));
}

/**
 * True when a synced event's people were chosen in Lucarne, i.e. they differ from its calendar's
 * default people. Such events keep their people when Google sends changes (members_custom = 1).
 */
export function isCustomMembers(memberIds: string[], calendarSourceId: string | null): boolean {
  if (!calendarSourceId) return false;
  const src = db
    .prepare('SELECT member_id, member_ids_json FROM calendar_sources WHERE id = ?')
    .get(calendarSourceId) as { member_id: string | null; member_ids_json: string | null } | undefined;
  if (!src) return false;
  return !sameMembers(memberIds, sourceMemberIds(src));
}

export interface CalendarSyncSummary {
  synced: number;
  failed: Array<{ calendar: string; account: string; message: string }>;
}

interface GoogleSyncEvent {
  id: string;
  status: string;
  summary?: string;
  eventType?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

/** Safety cap on pages per calendar per sync (500 events a page). */
const MAX_SYNC_PAGES = 40;

/**
 * How often each calendar does a full, reconciling sync instead of an incremental one. Incremental
 * syncs only see what Google reports; a full sync also removes events Google no longer has
 * (deleted while a token was stale or expired, or whole repeating series).
 */
export const FULL_RESYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Days of history a full sync asks Google for; older local events are left alone. */
const FULL_SYNC_HISTORY_DAYS = 45;

/** A full listing that comes back empty while this many local events would go is not trusted. */
const EMPTY_LISTING_GUARD = 5;

/** How often holiday calendars are checked by the background sync. */
export const HOLIDAY_SYNC_INTERVAL_MS = 12 * 60 * 60 * 1000;

function isHolidayCalendar(src: { external_calendar_id: string; name: string; category: string | null }): boolean {
  return src.category === 'holiday' || categoryForCalendar(src.external_calendar_id, src.name) === 'holiday';
}

export async function syncAllEnabledCalendars(force = false): Promise<CalendarSyncSummary> {
  await flushOutboxMutations(force);

  const sources = db
    .prepare(
      `SELECT cs.*, ga.email AS account_email FROM calendar_sources cs
       JOIN google_accounts ga ON ga.id = cs.google_account_id
       WHERE cs.enabled = 1`
    )
    .all() as Array<{
    id: string;
    name: string;
    account_email: string;
    google_account_id: string;
    external_calendar_id: string;
    member_id: string | null;
    member_ids_json: string | null;
    category: string | null;
    sync_token: string | null;
    last_synced_at: string | null;
    last_full_sync_at: string | null;
  }>;

  const summary: CalendarSyncSummary = { synced: 0, failed: [] };
  if (sources.length === 0) return summary;
  let anyChanged = false;

  for (const src of sources) {
    // Holiday calendars barely change, and Google's public ones answer every sync with the
    // whole calendar. Check them a couple of times a day unless asked to sync now.
    if (!force && isHolidayCalendar(src) && src.last_synced_at) {
      const age = Date.now() - Date.parse(src.last_synced_at);
      if (age >= 0 && age < HOLIDAY_SYNC_INTERVAL_MS) continue;
    }
    try {
      const token = await getValidAccessToken(src.google_account_id);
      const encodedCal = encodeURIComponent(src.external_calendar_id);

      // Google pages its answer: only the LAST page has nextSyncToken. Read every page,
      // or later changes are never seen and the old token is reused forever.
      const minDate = new Date();
      minDate.setDate(minDate.getDate() - FULL_SYNC_HISTORY_DAYS);
      const timeMin = minDate.toISOString();
      const fetchAllPages = async (syncToken: string | null) => {
        const items: GoogleSyncEvent[] = [];
        let pageToken: string | undefined;
        for (let page = 0; page < MAX_SYNC_PAGES; page++) {
          const params = new URLSearchParams({ singleEvents: 'true', maxResults: '500' });
          if (syncToken) {
            params.set('syncToken', syncToken);
          } else {
            params.set('timeMin', timeMin);
          }
          if (pageToken) params.set('pageToken', pageToken);
          const res = await fetch(
            `${getGoogleApiBaseUrl()}/calendar/v3/calendars/${encodedCal}/events?${params.toString()}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          // 410 Gone means syncToken expired -> caller does a full resync
          if (res.status === 410 && syncToken) return { gone: true as const };
          if (!res.ok) throw await googleApiError('Google Calendar API', res);
          const body = (await res.json()) as {
            nextPageToken?: string;
            nextSyncToken?: string;
            items?: GoogleSyncEvent[];
          };
          items.push(...(body.items || []));
          if (!body.nextPageToken) return { gone: false as const, items, nextSyncToken: body.nextSyncToken };
          pageToken = body.nextPageToken;
        }
        throw new Error(`Google Calendar returned more than ${MAX_SYNC_PAGES} pages; sync stopped`);
      };

      // Once a day (and whenever there's no token or it expired) read the whole calendar so
      // events deleted in Google but never reported to us get removed too.
      const fullDue =
        !src.last_full_sync_at || !(Date.now() - Date.parse(src.last_full_sync_at) < FULL_RESYNC_INTERVAL_MS);
      let full = fullDue || !src.sync_token;
      let result = await fetchAllPages(full ? null : src.sync_token);
      if (result.gone) {
        db.prepare('UPDATE calendar_sources SET sync_token = NULL WHERE id = ?').run(src.id);
        full = true;
        result = await fetchAllPages(null);
      }
      if (result.gone) throw new Error('Google Calendar sync token expired twice');
      const data = { items: result.items, nextSyncToken: result.nextSyncToken };

      // Full listing: anything we have from this calendar (inside the window Google listed)
      // that Google didn't return was deleted there.
      let staleIds: string[] = [];
      if (full) {
        const seen = new Set(data.items.filter((e) => e.status !== 'cancelled').map((e) => e.id));
        const windowStart = Date.parse(timeMin);
        const local = db
          .prepare('SELECT id, external_event_id, end_iso FROM events WHERE calendar_source_id = ? AND external_event_id IS NOT NULL')
          .all(src.id) as Array<{ id: string; external_event_id: string; end_iso: string }>;
        staleIds = local
          .filter((e) => !seen.has(e.external_event_id) && !(Date.parse(e.end_iso) < windowStart))
          .map((e) => e.id);
        if (seen.size === 0 && staleIds.length > EMPTY_LISTING_GUARD) {
          throw new Error(
            `Google Calendar listed no events but ${staleIds.length} are on the wall; not removing them (will retry)`
          );
        }
      }

      const nowIso = new Date().toISOString();
      runTransaction(() => {
        for (const gEv of data.items || []) {
          const existing = db
            .prepare(
              `SELECT id, title, description, location, start_iso, end_iso, all_day, member_ids_json, category, members_custom
               FROM events WHERE calendar_source_id = ? AND external_event_id = ?`
            )
            .get(src.id, gEv.id) as
            | {
                id: string;
                title: string;
                description: string;
                location: string;
                start_iso: string;
                end_iso: string;
                all_day: number;
                member_ids_json: string;
                category: string | null;
                members_custom: number;
              }
            | undefined;

          if (gEv.status === 'cancelled') {
            // A cancelled id may be a whole repeating series: we store each occurrence as
            // "<seriesId>_<date>", so remove those too.
            const removed = db
              .prepare(
                `DELETE FROM events WHERE calendar_source_id = ? AND (external_event_id = ? OR external_event_id LIKE ? ESCAPE '\\')`
              )
              .run(src.id, gEv.id, `${gEv.id.replace(/[\\%_]/g, (c) => `\\${c}`)}\\_%`);
            if (Number(removed.changes) > 0) anyChanged = true;
            continue;
          }

          const allDay = Boolean(gEv.start?.date && !gEv.start?.dateTime);
          let startIso: string;
          let endIso: string;
          if (allDay && gEv.start?.date) {
            ({ startIso, endIso } = googleAllDayToLocal(gEv.start.date, gEv.end?.date));
          } else {
            startIso = gEv.start?.dateTime || nowIso;
            endIso = gEv.end?.dateTime || startIso;
          }
          const memberIds = sourceMemberIds(src);
          const category = categoryForEvent(
            isEventCategory(src.category) ? src.category : null,
            gEv.summary || '',
            gEv.eventType
          );

          const fields = {
            title: gEv.summary || '(Untitled)',
            description: gEv.description || '',
            location: gEv.location || '',
            start_iso: startIso,
            end_iso: endIso,
            all_day: allDay ? 1 : 0,
            // People chosen in Lucarne win over the calendar's default; Google has no field for them.
            member_ids_json:
              existing && existing.members_custom ? existing.member_ids_json : JSON.stringify(memberIds),
            category,
          };
          // Google re-sends events that haven't changed (some calendars, such as public holiday
          // calendars, return everything on every sync). Skip those: no write, no screen refresh.
          if (
            existing &&
            (Object.keys(fields) as Array<keyof typeof fields>).every((k) => existing[k] === fields[k])
          ) {
            continue;
          }

          if (existing) {
            db.prepare(
              `UPDATE events SET title = ?, description = ?, location = ?, start_iso = ?, end_iso = ?, all_day = ?, member_ids_json = ?, category = ?, updated_at = ?
               WHERE id = ?`
            ).run(
              fields.title,
              fields.description,
              fields.location,
              fields.start_iso,
              fields.end_iso,
              fields.all_day,
              fields.member_ids_json,
              fields.category,
              nowIso,
              existing.id
            );
          } else {
            db.prepare(
              `INSERT INTO events (id, title, description, location, start_iso, end_iso, all_day, member_ids_json, calendar_source_id, external_event_id, category, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              crypto.randomUUID(),
              gEv.summary || '(Untitled)',
              gEv.description || '',
              gEv.location || '',
              startIso,
              endIso,
              allDay ? 1 : 0,
              JSON.stringify(memberIds),
              src.id,
              gEv.id,
              category,
              nowIso
            );
          }
          anyChanged = true;
        }

        if (staleIds.length > 0) {
          const del = db.prepare('DELETE FROM events WHERE id = ?');
          for (const id of staleIds) del.run(id);
          anyChanged = true;
        }

        db.prepare(
          'UPDATE calendar_sources SET sync_token = ?, last_synced_at = ?, sync_error = NULL WHERE id = ?'
        ).run(data.nextSyncToken || src.sync_token, nowIso, src.id);
        if (full) db.prepare('UPDATE calendar_sources SET last_full_sync_at = ? WHERE id = ?').run(nowIso, src.id);
      });
      summary.synced += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      db.prepare('UPDATE calendar_sources SET sync_error = ? WHERE id = ?').run(message, src.id);
      summary.failed.push({ calendar: src.name, account: src.account_email, message });
    }
  }

  // Account status reflects ALL of its calendars (one success must not hide another's failure).
  const finishedAt = new Date().toISOString();
  for (const accountId of new Set(sources.map((s) => s.google_account_id))) {
    const email = sources.find((s) => s.google_account_id === accountId)!.account_email;
    const failures = summary.failed.filter((f) => f.account === email);
    if (failures.length === 0) {
      db.prepare(
        "UPDATE google_accounts SET last_synced_at = ?, sync_status = 'ok', sync_error = NULL WHERE id = ?"
      ).run(finishedAt, accountId);
    } else {
      db.prepare("UPDATE google_accounts SET sync_status = 'error', sync_error = ? WHERE id = ?").run(
        failures.map((f) => `${f.calendar}: ${f.message}`).join(' · '),
        accountId
      );
    }
  }

  if (anyChanged) {
    broadcastInvalidate(['events']);
  }
  return summary;
}

/**
 * Google Photos Picker API (2025+ compliant replacement for deprecated Library API)
 */
export async function createPhotosPickerSession(accountId: string): Promise<{
  sessionId: string;
  pickerUri: string;
}> {
  const token = await getValidAccessToken(accountId);
  const res = await fetch(`${getGooglePhotosPickerBaseUrl()}/v1/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  if (!res.ok) throw await googleApiError('Google Photos Picker API', res);
  const data = (await res.json()) as { id: string; pickerUri: string };
  return { sessionId: data.id, pickerUri: data.pickerUri };
}

export interface PickerPollResult {
  ready: boolean;
  importedCount: number;
  alreadyHadCount: number;
  skippedVideoCount: number;
  failedCount: number;
  /** Suggested wait before polling again (from Google's pollingConfig). */
  pollIntervalMs?: number;
}

/**
 * Checks a Photos Picker session; once the user finishes picking, downloads every selected photo
 * (all pages, so whole albums work) as 1920x1080 JPEGs to local storage.
 */
export async function pollAndImportPhotosPickerSession(
  accountId: string,
  sessionId: string
): Promise<PickerPollResult> {
  const token = await getValidAccessToken(accountId);
  const base = getGooglePhotosPickerBaseUrl();
  const sRes = await fetch(`${base}/v1/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!sRes.ok) throw await googleApiError('Google Photos Picker API', sRes);
  const session = (await sRes.json()) as {
    mediaItemsSet?: boolean;
    pollingConfig?: { pollInterval?: string };
  };
  const result: PickerPollResult = {
    ready: false,
    importedCount: 0,
    alreadyHadCount: 0,
    skippedVideoCount: 0,
    failedCount: 0,
  };
  if (!session.mediaItemsSet) {
    const secs = parseFloat(session.pollingConfig?.pollInterval || '');
    if (Number.isFinite(secs) && secs > 0) result.pollIntervalMs = Math.round(secs * 1000);
    return result;
  }
  result.ready = true;

  type PickedItem = {
    id: string;
    type?: string;
    mediaFile?: { baseUrl: string; mimeType?: string; mediaFileMetadata?: { width?: number; height?: number } };
  };
  const items: PickedItem[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({ sessionId, pageSize: '100' });
    if (pageToken) params.set('pageToken', pageToken);
    const mRes = await fetch(`${base}/v1/mediaItems?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!mRes.ok) throw await googleApiError('Google Photos Picker API', mRes);
    const page = (await mRes.json()) as { mediaItems?: PickedItem[]; nextPageToken?: string };
    items.push(...(page.mediaItems || []));
    pageToken = page.nextPageToken || '';
  } while (pageToken);

  const nowIso = new Date().toISOString();
  const insertStmt = db.prepare(`
    INSERT INTO photos (id, url, orientation, caption, source, external_id, created_at)
    VALUES (?, ?, ?, '', 'google_photos', ?, ?)
  `);

  for (const item of items) {
    const baseUrl = item.mediaFile?.baseUrl;
    const isVideo = item.type === 'VIDEO' || (item.mediaFile?.mimeType || '').startsWith('video/');
    if (isVideo) {
      result.skippedVideoCount++;
      continue;
    }
    if (!baseUrl) {
      result.failedCount++;
      continue;
    }
    if (db.prepare('SELECT 1 FROM photos WHERE external_id = ?').get(item.id)) {
      result.alreadyHadCount++;
      continue;
    }

    // Download a 1920x1080 version to local storage so URLs never expire
    const itemDownloadUrl = baseUrl.startsWith('http')
      ? `${baseUrl}=w1920-h1080`
      : `${base}${baseUrl.startsWith('/') ? '' : '/'}${baseUrl}=w1920-h1080`;
    try {
      const dlRes = await fetch(itemDownloadUrl, { headers: { Authorization: `Bearer ${token}` } });
      if (!dlRes.ok) {
        result.failedCount++;
        continue;
      }
      const buf = Buffer.from(await dlRes.arrayBuffer());
      const filename = `${crypto.randomUUID()}.jpg`;
      fs.writeFileSync(path.join(MEDIA_PHOTOS_DIR, filename), buf);

      const w = item.mediaFile?.mediaFileMetadata?.width || 1920;
      const h = item.mediaFile?.mediaFileMetadata?.height || 1080;
      insertStmt.run(crypto.randomUUID(), `/media/photos/${filename}`, h > w ? 'portrait' : 'landscape', item.id, nowIso);
      result.importedCount++;
    } catch {
      result.failedCount++;
    }
  }

  // Google asks apps to delete finished sessions; best effort.
  fetch(`${base}/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});

  if (result.importedCount > 0) broadcastInvalidate(['photos']);
  return result;
}

export async function revokeGoogleToken(token: string): Promise<void> {
  if (!token) return;
  try {
    await fetch(`${getGoogleOAuthBaseUrl()}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
    });
  } catch {
    // Best-effort token revocation
  }
}

