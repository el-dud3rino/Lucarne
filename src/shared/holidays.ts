/**
 * Holiday dates for holiday themes (theme.json "holiday"). A date is one of:
 *   "12-25"                                   the same day every year (MM-DD)
 *   "easter"                                  Easter Sunday (Western)
 *   { "month": 11, "weekday": 4, "nth": 4 }   the 4th Thursday of November (weekday 0 = Sunday;
 *                                             nth -1 = the last one, e.g. Memorial Day)
 * Dates here are local calendar dates as YYYY-MM-DD strings.
 */
export type HolidayDate = string | { month: number; weekday: number; nth: number };

export interface ThemeHoliday {
  /** What to call it: "Christmas". */
  name: string;
  date: HolidayDate;
  /** Offer the theme this many days before (default 21). */
  offerDaysBefore: number;
  /** Keep the theme this many days after the holiday before switching back (default 0). */
  keepDaysAfter: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + days));
}

export function daysBetween(from: string, to: string): number {
  const [a, b] = [from, to].map((s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  });
  return Math.round((b - a) / 86_400_000);
}

/** Easter Sunday (Gregorian calendar; the "anonymous" algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Whether a theme.json holiday date is well formed (for validation). */
export function holidayDateProblem(date: unknown): string | null {
  if (date === 'easter') return null;
  if (typeof date === 'string') {
    const m = date.match(/^(\d{2})-(\d{2})$/);
    if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return null;
    return 'must be "MM-DD", "easter", or { "month", "weekday", "nth" }';
  }
  if (date && typeof date === 'object') {
    const { month, weekday, nth } = date as Record<string, unknown>;
    const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
    if (int(month, 1, 12) && int(weekday, 0, 6) && (int(nth, 1, 5) || nth === -1)) return null;
    return 'needs month 1-12, weekday 0-6 (0 = Sunday) and nth 1-5 or -1 (last)';
  }
  return 'must be "MM-DD", "easter", or { "month", "weekday", "nth" }';
}

/** The holiday's date in a given year. */
export function holidayOn(date: HolidayDate, year: number): string {
  if (date === 'easter') return easterSunday(year);
  if (typeof date === 'string') return `${year}-${date}`;
  const { month, weekday, nth } = date;
  if (nth === -1) {
    const last = new Date(year, month, 0); // last day of the month
    const back = (last.getDay() - weekday + 7) % 7;
    return ymd(new Date(year, month - 1, last.getDate() - back));
  }
  const first = new Date(year, month - 1, 1);
  const ahead = (weekday - first.getDay() + 7) % 7;
  return ymd(new Date(year, month - 1, 1 + ahead + (nth - 1) * 7));
}

/**
 * This holiday's next occurrence that hasn't finished yet on `today` (its date plus the
 * keepDaysAfter days): the one to offer, or to switch back after.
 */
export function upcomingHoliday(h: ThemeHoliday, today: string): { date: string; offerFrom: string; lastDay: string } {
  const year = Number(today.slice(0, 4));
  for (const y of [year - 1, year, year + 1]) {
    const date = holidayOn(h.date, y);
    const lastDay = addDays(date, h.keepDaysAfter);
    if (lastDay >= today) return { date, offerFrom: addDays(date, -h.offerDaysBefore), lastDay };
  }
  const date = holidayOn(h.date, year + 2);
  return { date, offerFrom: addDays(date, -h.offerDaysBefore), lastDay: addDays(date, h.keepDaysAfter) };
}

/** Today's local date (on the server: the TZ setting). */
export function localToday(now = new Date()): string {
  return ymd(now);
}
