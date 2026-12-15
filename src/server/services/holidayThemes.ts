import { db } from '../db/connection.js';
import { broadcastInvalidate } from '../sse.js';
import { daysBetween, localToday, upcomingHoliday } from '../../shared/holidays.js';
import { DEFAULT_THEME_ID, findTheme, listThemes } from './themes.js';

/**
 * Holiday themes (theme.json "holiday"):
 * - From offerDaysBefore days ahead, Home offers to switch to the theme ("Switch", "Not this
 *   year", "Don't ask again").
 * - Whenever a holiday theme is switched on (from the offer or in Settings), the theme before it
 *   is remembered, and the day after the holiday (plus keepDaysAfter) Lucarne switches back.
 *
 * Kept in app_settings: themeBeforeHoliday, holidayRevertAfter (the last day to keep it),
 * holidayOffers (on/off), holidayNeverAsk (theme ids), holidayDismissed ("id:YYYY-MM-DD").
 */

function read<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, JSON.stringify(value));
}

export interface HolidayOffer {
  themeId: string;
  themeName: string;
  holidayName: string;
  /** The holiday's date (YYYY-MM-DD). */
  date: string;
  daysUntil: number;
  /** The theme it would switch back to afterwards. */
  returnTo: string;
  returnToName: string;
}

/** The holiday theme Home should offer today, if any (the soonest, when two overlap). */
export function currentHolidayOffer(today = localToday()): HolidayOffer | null {
  if (read<boolean>('holidayOffers', true) === false) return null;
  const currentId = read<string>('themeId', DEFAULT_THEME_ID);
  const neverAsk = new Set(read<string[]>('holidayNeverAsk', []));
  const dismissed = new Set(read<string[]>('holidayDismissed', []));
  const themes = listThemes();
  const current = themes.find((t) => t.id === currentId);
  let best: HolidayOffer | null = null;
  for (const t of themes) {
    if (!t.holiday || t.error || t.id === currentId || neverAsk.has(t.id)) continue;
    const next = upcomingHoliday(t.holiday, today);
    if (today < next.offerFrom || dismissed.has(`${t.id}:${next.date}`)) continue;
    // While another holiday theme is on, offer to go back to the same everyday theme.
    const returnTo = current?.holiday ? read<string>('themeBeforeHoliday', DEFAULT_THEME_ID) : currentId;
    const offer: HolidayOffer = {
      themeId: t.id,
      themeName: t.name || t.id,
      holidayName: t.holiday.name,
      date: next.date,
      daysUntil: daysBetween(today, next.date),
      returnTo,
      returnToName: themes.find((x) => x.id === returnTo)?.name || returnTo,
    };
    if (!best || offer.date < best.date) best = offer;
  }
  return best;
}

/**
 * Bookkeeping when the household's theme changes (call before saving the new id). Switching
 * from an everyday theme to a holiday theme remembers the everyday one; switching between
 * holiday themes keeps it; choosing an everyday theme forgets it.
 */
export function noteThemeChange(fromId: string, toId: string, today = localToday()): void {
  if (fromId === toId) return;
  const to = findTheme(toId);
  if (!to?.holiday) {
    write('themeBeforeHoliday', null);
    write('holidayRevertAfter', null);
    return;
  }
  const from = findTheme(fromId);
  if (!from?.holiday) write('themeBeforeHoliday', fromId);
  write('holidayRevertAfter', upcomingHoliday(to.holiday, today).lastDay);
}

/** Answer the offer on Home. */
export function answerHolidayOffer(action: 'accept' | 'dismiss' | 'never', themeId: string, date: string): void {
  if (action === 'accept') {
    const from = read<string>('themeId', DEFAULT_THEME_ID);
    noteThemeChange(from, themeId);
    write('themeId', themeId);
  } else if (action === 'dismiss') {
    // Remembered for this year's date only; keep the list short.
    const list = read<string[]>('holidayDismissed', []).filter((k) => k.slice(-10) >= localToday().slice(0, 4) + '-01-01');
    write('holidayDismissed', [...new Set([...list, `${themeId}:${date}`])]);
  } else {
    write('holidayNeverAsk', [...new Set([...read<string[]>('holidayNeverAsk', []), themeId])]);
  }
  broadcastInvalidate(['settings']);
}

/** After the holiday, go back to the everyday theme. Returns the theme switched to, if any. */
export function revertHolidayThemeIfOver(today = localToday()): string | null {
  const lastDay = read<string | null>('holidayRevertAfter', null);
  if (!lastDay || today <= lastDay) return null;
  const back = read<string | null>('themeBeforeHoliday', null);
  const target = back && findTheme(back) && !findTheme(back)?.error ? back : DEFAULT_THEME_ID;
  const current = read<string>('themeId', DEFAULT_THEME_ID);
  write('holidayRevertAfter', null);
  write('themeBeforeHoliday', null);
  // Only if a holiday theme is still on (someone may have picked an everyday one meanwhile).
  if (!findTheme(current)?.holiday) return null;
  write('themeId', target);
  broadcastInvalidate(['settings']);
  return target;
}
