import React from 'react';
import type { Recipe } from '../../shared/types.js';
import { CopyButton } from './NoticeBanner.js';

/**
 * Helps log a meal in MyFitnessPal, whose API is closed: copies the recipe's web link for its own
 * recipe importer, next to the numbers to check the import against.
 */
export const MacroLog: React.FC<{ recipe: Pick<Recipe, 'sourceUrl' | 'servings' | 'nutrition'> }> = ({ recipe }) => {
  if (!recipe.sourceUrl || !/^https?:\/\//.test(recipe.sourceUrl)) return null;
  const n = recipe.nutrition;
  const macros = n
    ? [
        n.calories !== null && `${n.calories} cal`,
        n.proteinG !== null && `${n.proteinG} g protein`,
        n.carbsG !== null && `${n.carbsG} g carbs`,
        n.fatG !== null && `${n.fatG} g fat`,
      ].filter(Boolean)
    : [];
  return (
    <div data-testid="macro-log" className="rounded-2xl border border-stone-200 bg-stone-50 p-3 space-y-2">
      <div className="text-xs text-stone-600">
        {macros.length > 0 && <div className="font-bold text-slate-700">Per serving: {macros.join(' · ')}</div>}
        To log it, paste the link into MyFitnessPal's recipe importer
        {recipe.servings ? ` and set ${recipe.servings} servings` : ''}. Its numbers may differ a little.
      </div>
      <CopyButton text={recipe.sourceUrl} label="Copy link for MyFitnessPal" className="text-slate-700" />
      <div className="text-[11px] text-stone-500">Untested: some sites may not import.</div>
    </div>
  );
};
