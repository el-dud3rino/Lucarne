import crypto from 'node:crypto';
import { db, runTransaction } from '../db/connection.js';
import { broadcastInvalidate } from '../sse.js';
import { getGoogleApiBaseUrl, getValidAccessToken, TASKS_SCOPE } from './google.js';
import { googleApiError } from './googleErrors.js';
import { beyondHorizon } from '../../shared/tasksHorizon.js';
export { beyondHorizon, TASKS_HORIZON_CHOICES } from '../../shared/tasksHorizon.js';

/**
 * Google Tasks -> a Lucarne list.
 *
 * Open tasks from every task list of an account come into one Lucarne list (a "To-Do" list by
 * default), tagged with one person. Checking off, un-checking, renaming or deleting an imported
 * item in Lucarne goes back to Google. Items added in Lucarne stay in Lucarne.
 *
 * Each sync: push local changes first (outbox, then edited items), then read Google and apply it.
 * Pushing first means a pull never undoes something just done on the wall.
 */

/** Completed tasks are read back this far, to see tasks checked off in Google. */
const COMPLETED_LOOKBACK_DAYS = 7;
const MAX_PAGES = 20;
/** A listing with no open tasks while this many open imported items would go is not trusted. */
const EMPTY_LISTING_GUARD = 5;
const DEFAULT_LIST = { name: 'To-Do', emoji: '✅', color: '#16A34A' };

export interface GoogleTask {
  id: string;
  title?: string;
  status?: 'needsAction' | 'completed';
  due?: string;
  deleted?: boolean;
  hidden?: boolean;
}

interface AccountRow {
  id: string;
  email: string;
  granted_scopes: string | null;
  tasks_enabled: number;
  tasks_list_id: string | null;
  tasks_member_id: string | null;
  tasks_horizon_days: number;
}

interface LinkRow {
  item_id: string;
  account_id: string;
  tasklist_id: string;
  task_id: string;
  last_title: string;
  last_status: string;
  last_due: string | null;
  dirty: number;
}

export function hasTasksScope(grantedScopes: string | null | undefined): boolean {
  return (grantedScopes || '').split(/\s+/).includes(TASKS_SCOPE);
}

/** Google's `due` is midnight UTC of the due day ("2026-12-20T00:00:00.000Z"); we keep the date. */
export function dueDateFromGoogle(due: string | undefined | null): string | null {
  return due && /^\d{4}-\d{2}-\d{2}/.test(due) ? due.slice(0, 10) : null;
}

const tasksBase = () => `${getGoogleApiBaseUrl()}/tasks/v1`;

async function googleJson<T>(token: string, url: string, init: RequestInit = {}): Promise<T | null> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw await googleApiError('Google Tasks', res);
  if (res.status === 204) return {} as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

async function listAll<T>(token: string, url: string): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const u = new URL(url);
    u.searchParams.set('maxResults', '100');
    if (pageToken) u.searchParams.set('pageToken', pageToken);
    const body = await googleJson<{ items?: T[]; nextPageToken?: string }>(token, u.toString());
    if (!body) return out;
    out.push(...(body.items || []));
    if (!body.nextPageToken) return out;
    pageToken = body.nextPageToken;
  }
  throw new Error(`Google Tasks returned more than ${MAX_PAGES} pages; sync stopped`);
}

/** The Lucarne list tasks go into, created ("✅ To-Do") when missing. */
export function ensureTasksList(accountId: string): string {
  const acc = db.prepare('SELECT tasks_list_id FROM google_accounts WHERE id = ?').get(accountId) as
    | { tasks_list_id: string | null }
    | undefined;
  if (acc?.tasks_list_id && db.prepare('SELECT 1 FROM lists WHERE id = ?').get(acc.tasks_list_id)) return acc.tasks_list_id;

  // Reuse a non-grocery list already called To-Do (or Todo / To Do) before making one.
  const existing = (
    db
      .prepare('SELECT id, name FROM lists WHERE is_grocery = 0 AND id NOT IN (SELECT list_id FROM keep_list_links)')
      .all() as Array<{ id: string; name: string }>
  ).find(
    (l) => l.name.toLowerCase().replace(/[^a-z]/g, '') === 'todo'
  );
  let listId = existing?.id;
  if (!listId) {
    listId = crypto.randomUUID();
    const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM lists').get() as { m: number };
    db.prepare('INSERT INTO lists (id, name, emoji, color_accent, is_grocery, sort_order) VALUES (?, ?, ?, ?, 0, ?)').run(
      listId,
      DEFAULT_LIST.name,
      DEFAULT_LIST.emoji,
      DEFAULT_LIST.color,
      max.m + 1
    );
  }
  db.prepare('UPDATE google_accounts SET tasks_list_id = ? WHERE id = ?').run(listId, accountId);
  return listId;
}

/** Called before a list item is deleted in Lucarne: queue what Google needs to hear. */
export function queueTaskChangeForDeletedItems(itemIds: string[]): boolean {
  let queued = false;
  const nowIso = new Date().toISOString();
  for (const itemId of itemIds) {
    const row = db
      .prepare(
        `SELECT l.*, i.checked FROM google_task_links l JOIN list_items i ON i.id = l.item_id WHERE l.item_id = ?`
      )
      .get(itemId) as unknown as (LinkRow & { checked: number }) | undefined;
    if (!row) continue;
    // Deleting an open task deletes it in Google. Clearing a checked one only needs Google to
    // know it's done (it may not have heard yet); Google keeps its completed history.
    const op = row.checked ? (row.last_status === 'completed' ? null : 'complete') : 'delete';
    if (!op) continue;
    db.prepare('INSERT INTO google_task_outbox (account_id, tasklist_id, task_id, op, created_at) VALUES (?, ?, ?, ?, ?)').run(
      row.account_id,
      row.tasklist_id,
      row.task_id,
      op,
      nowIso
    );
    queued = true;
  }
  if (queued) scheduleGoogleTasksSync();
  return queued;
}

/** Called after an item is edited in Lucarne: imported items get pushed on the next sync. */
export function markTaskItemDirty(itemId: string): void {
  const r = db.prepare('UPDATE google_task_links SET dirty = 1 WHERE item_id = ?').run(itemId);
  if (Number(r.changes) > 0) scheduleGoogleTasksSync();
}

let pushTimer: NodeJS.Timeout | null = null;
/** Sync soon (debounced) after a change on the wall. */
export function scheduleGoogleTasksSync(delayMs = 2000): void {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    syncGoogleTasks().catch(() => {});
  }, delayMs);
  pushTimer.unref?.();
}

let running: Promise<TasksSyncSummary> | null = null;

export interface TasksSyncSummary {
  synced: number;
  failed: Array<{ account: string; message: string }>;
}

/** Syncs every account that has Google Tasks turned on. Runs one at a time. */
export function syncGoogleTasks(): Promise<TasksSyncSummary> {
  if (running) return running.then(() => syncGoogleTasks());
  running = doSync().finally(() => {
    running = null;
  });
  return running;
}

async function doSync(): Promise<TasksSyncSummary> {
  const accounts = db
    .prepare('SELECT id, email, granted_scopes, tasks_enabled, tasks_list_id, tasks_member_id, tasks_horizon_days FROM google_accounts WHERE tasks_enabled = 1')
    .all() as unknown as AccountRow[];
  const summary: TasksSyncSummary = { synced: 0, failed: [] };
  for (const acc of accounts) {
    try {
      if (!hasTasksScope(acc.granted_scopes)) {
        throw new Error('Lucarne isn\'t allowed to read Google Tasks for this account yet. Tap "Allow Google Tasks" in Settings.');
      }
      const changed = await syncAccount(acc);
      db.prepare('UPDATE google_accounts SET tasks_last_synced_at = ?, tasks_sync_error = NULL WHERE id = ?').run(
        new Date().toISOString(),
        acc.id
      );
      if (changed) broadcastInvalidate(['lists']);
      summary.synced += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      db.prepare('UPDATE google_accounts SET tasks_sync_error = ? WHERE id = ?').run(message, acc.id);
      summary.failed.push({ account: acc.email, message });
    }
  }
  broadcastInvalidate(['settings']);
  return summary;
}

async function syncAccount(acc: AccountRow): Promise<boolean> {
  const token = await getValidAccessToken(acc.id);
  const base = tasksBase();
  const taskUrl = (tl: string, task: string) => `${base}/lists/${encodeURIComponent(tl)}/tasks/${encodeURIComponent(task)}`;

  // 1. Deletions and completions of items no longer in Lucarne.
  const outbox = db.prepare('SELECT * FROM google_task_outbox WHERE account_id = ? ORDER BY id').all(acc.id) as Array<{
    id: number;
    tasklist_id: string;
    task_id: string;
    op: string;
  }>;
  for (const o of outbox) {
    if (o.op === 'delete') {
      await googleJson(token, taskUrl(o.tasklist_id, o.task_id), { method: 'DELETE' });
    } else if (o.op === 'complete') {
      await googleJson(token, taskUrl(o.tasklist_id, o.task_id), {
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed' }),
      });
    }
    db.prepare('DELETE FROM google_task_outbox WHERE id = ?').run(o.id);
  }

  // 2. Items checked off, un-checked or renamed on the wall.
  const dirty = db
    .prepare(
      `SELECT l.*, i.text, i.checked FROM google_task_links l JOIN list_items i ON i.id = l.item_id
       WHERE l.account_id = ? AND l.dirty = 1`
    )
    .all(acc.id) as unknown as Array<LinkRow & { text: string; checked: number }>;
  for (const d of dirty) {
    const status = d.checked ? 'completed' : 'needsAction';
    const patch: Record<string, unknown> = { title: d.text, status };
    if (status === 'needsAction') patch.completed = null;
    const updated = await googleJson<GoogleTask>(token, taskUrl(d.tasklist_id, d.task_id), {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (!updated) {
      // Gone in Google: keep the item on the wall, just stop linking it.
      db.prepare('DELETE FROM google_task_links WHERE item_id = ?').run(d.item_id);
      continue;
    }
    db.prepare('UPDATE google_task_links SET dirty = 0, last_title = ?, last_status = ? WHERE item_id = ?').run(
      d.text,
      status,
      d.item_id
    );
  }

  // 3. Read Google: every open task, plus the last week's completed ones.
  const tasklists = await listAll<{ id: string; title?: string }>(token, `${base}/users/@me/lists`);
  const completedMin = new Date(Date.now() - COMPLETED_LOOKBACK_DAYS * 86_400_000).toISOString();
  const seen = new Map<string, { task: GoogleTask; tasklistId: string }>();
  for (const tl of tasklists) {
    const tasksUrl = `${base}/lists/${encodeURIComponent(tl.id)}/tasks`;
    const open = await listAll<GoogleTask>(token, `${tasksUrl}?showCompleted=false`);
    const done = await listAll<GoogleTask>(
      token,
      `${tasksUrl}?showCompleted=true&showHidden=true&completedMin=${encodeURIComponent(completedMin)}`
    );
    for (const task of [...open, ...done]) {
      if (task.deleted) continue;
      seen.set(task.id, { task, tasklistId: tl.id });
    }
  }

  // 4. Apply it.
  let changed = false;
  runTransaction(() => {
    const listId = ensureTasksList(acc.id);
    const links = db.prepare('SELECT * FROM google_task_links WHERE account_id = ?').all(acc.id) as unknown as LinkRow[];
    const byTask = new Map(links.map((l) => [l.task_id, l]));
    const nowIso = new Date().toISOString();

    const openSeen = [...seen.values()].filter((s) => s.task.status !== 'completed').length;
    const goners = links.filter((l) => !seen.has(l.task_id));
    const openGoners = goners.filter(
      (l) => (db.prepare('SELECT checked FROM list_items WHERE id = ?').get(l.item_id) as { checked: number } | undefined)?.checked === 0
    );
    if (openSeen === 0 && openGoners.length > EMPTY_LISTING_GUARD) {
      throw new Error(`Google Tasks listed no open tasks but ${openGoners.length} are on the wall; not removing them (will retry)`);
    }

    for (const { task, tasklistId } of seen.values()) {
      const title = (task.title || '').trim();
      const status = task.status === 'completed' ? 'completed' : 'needsAction';
      const due = dueDateFromGoogle(task.due);
      const link = byTask.get(task.id);
      // Open tasks due further out than the chosen window wait in Google until they get close.
      const later = status === 'needsAction' && beyondHorizon(due, acc.tasks_horizon_days);

      if (later) {
        if (link && !link.dirty) {
          // Its date moved out (or the window shrank): take it off the wall only.
          db.prepare('DELETE FROM list_items WHERE id = ?').run(link.item_id);
          changed = true;
        }
        continue;
      }

      if (!link) {
        if (status === 'completed' || !title) continue; // old history and blank tasks stay in Google
        const itemId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO list_items (id, list_id, text, quantity, category, checked, added_by_member_id, due_date, updated_at)
           VALUES (?, ?, ?, '', 'Other', 0, ?, ?, ?)`
        ).run(itemId, listId, title, acc.tasks_member_id, due, nowIso);
        db.prepare(
          `INSERT INTO google_task_links (item_id, account_id, tasklist_id, task_id, last_title, last_status, last_due)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(itemId, acc.id, tasklistId, task.id, title, status, due);
        changed = true;
        continue;
      }
      if (link.dirty) continue; // an edit made while this sync ran; it goes out next time
      if (link.last_title === title && link.last_status === status && link.last_due === due && link.tasklist_id === tasklistId) {
        continue;
      }
      // Changed in Google since we last looked: Google wins for the fields it changed.
      const item = db.prepare('SELECT text, checked, due_date FROM list_items WHERE id = ?').get(link.item_id) as
        | { text: string; checked: number; due_date: string | null }
        | undefined;
      if (item) {
        db.prepare('UPDATE list_items SET text = ?, checked = ?, due_date = ?, updated_at = ? WHERE id = ?').run(
          title && link.last_title !== title ? title : item.text,
          link.last_status !== status ? (status === 'completed' ? 1 : 0) : item.checked,
          due,
          nowIso,
          link.item_id
        );
      }
      db.prepare(
        'UPDATE google_task_links SET tasklist_id = ?, last_title = ?, last_status = ?, last_due = ? WHERE item_id = ?'
      ).run(tasklistId, title, status, due, link.item_id);
      changed = true;
    }

    // Linked tasks Google no longer lists were deleted there (or completed over a week ago).
    for (const l of goners) {
      const item = db.prepare('SELECT checked FROM list_items WHERE id = ?').get(l.item_id) as { checked: number } | undefined;
      if (item && !item.checked && !l.dirty) {
        db.prepare('DELETE FROM list_items WHERE id = ?').run(l.item_id); // cascades the link
      } else {
        db.prepare('DELETE FROM google_task_links WHERE item_id = ?').run(l.item_id);
      }
      changed = true;
    }
  });
  return changed;
}
