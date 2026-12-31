/** Meals as Google Health names them. */
export type MacroMeal = 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'SNACK';
export const MACRO_MEALS: Array<{ id: MacroMeal; label: string }> = [
  { id: 'BREAKFAST', label: 'Breakfast' },
  { id: 'LUNCH', label: 'Lunch' },
  { id: 'DINNER', label: 'Dinner' },
  { id: 'SNACK', label: 'Snack' },
];

/** A meal Lucarne added to someone's Google Health. */
export interface MacroLogEntry {
  id: string;
  memberId: string;
  recipeId: string;
  title: string;
  servings: number;
  meal: MacroMeal;
  calories: number;
  loggedAt: string;
  /** 'unsure' = the connection dropped, so check the Google Health app before logging again */
  status: 'ok' | 'unsure';
}
