import { parseLocalDate, toDateStr } from './dates.js';

export type DueTone = 'overdue' | 'today' | 'soon' | 'later';

/** "Overdue · Dec 12", "Due today", "Due tomorrow", "Due Fri", "Due Dec 20". */
export function dueLabel(dueDate: string, today: Date = new Date()): { text: string; tone: DueTone } {
  const todayStr = toDateStr(today);
  const due = parseLocalDate(dueDate);
  const days = Math.round((due.getTime() - parseLocalDate(todayStr).getTime()) / 86_400_000);
  const monthDay = due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  if (days < 0) return { text: `Overdue · ${monthDay}`, tone: 'overdue' };
  if (days === 0) return { text: 'Due today', tone: 'today' };
  if (days === 1) return { text: 'Due tomorrow', tone: 'soon' };
  if (days < 7) return { text: `Due ${due.toLocaleDateString(undefined, { weekday: 'short' })}`, tone: 'soon' };
  return { text: `Due ${monthDay}`, tone: 'later' };
}
