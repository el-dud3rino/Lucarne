/** Choices for "Show tasks due within" (days; 0 = any time). */
export const TASKS_HORIZON_CHOICES = [7, 14, 28, 0] as const;
export const DEFAULT_TASKS_HORIZON_DAYS = 28;

/** Local YYYY-MM-DD `days` from now. */
export function localDatePlus(days: number, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whether an open task due on `due` is far enough off to stay off the wall for now. */
export function beyondHorizon(due: string | null, horizonDays: number, now = new Date()): boolean {
  if (!due || !horizonDays) return false;
  return due > localDatePlus(horizonDays, now);
}
