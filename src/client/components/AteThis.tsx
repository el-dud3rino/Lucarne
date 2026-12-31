import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse, Loader2, Minus, Plus } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { proteinPer100Cal } from '../../shared/nutrition.js';
import { formatQuantityNumber } from '../../shared/ingredientAggregator.js';
import { MACRO_MEALS, type MacroLogEntry, type MacroMeal } from '../../shared/macros.js';
import type { AppSettings, FamilyMember, Recipe } from '../../shared/types.js';
import { NoticeBanner } from './NoticeBanner.js';
import { MemberChips } from './Sheet.js';

function mealNow(): MacroMeal {
  const h = new Date().getHours();
  return h < 11 ? 'BREAKFAST' : h < 15 ? 'LUNCH' : 'DINNER';
}
// crypto.randomUUID needs https; phones open Lucarne over plain http.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

/** "I ate this": adds this recipe's calories and macros to someone's Google Health. */
export const AteThis: React.FC<{ recipe: Recipe }> = ({ recipe }) => {
  const queryClient = useQueryClient();
  const { data: links } = useQuery({ queryKey: ['settings', 'health-links'], queryFn: () => apiFetch<Array<{ memberId: string }>>('/api/macros/links') });
  const { data: family = [] } = useQuery({ queryKey: ['family'], queryFn: () => apiFetch<FamilyMember[]>('/api/family') });
  const { data: logs = [] } = useQuery({ queryKey: ['macros', recipe.id], queryFn: () => apiFetch<MacroLogEntry[]>(`/api/macros/logs?recipeId=${recipe.id}`) });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => apiFetch<AppSettings>('/api/settings') });
  const people = family.filter((m) => links?.some((l) => l.memberId === m.id));
  const [who, setWho] = useState<string | null>(null);
  const [servings, setServings] = useState(1);
  const [meal, setMeal] = useState<MacroMeal>(mealNow);
  const [entryId, setEntryId] = useState(newId);
  const memberId = who ?? (people.length === 1 ? people[0].id : null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['macros'] });

  const log = useMutation({
    // The same id is reused if a try fails, so a retry can't add the meal twice.
    mutationFn: () => apiFetch<MacroLogEntry>('/api/macros/logs', { method: 'POST', body: JSON.stringify({ id: entryId, memberId, recipeId: recipe.id, servings, meal }) }),
    onSuccess: () => setEntryId(newId()),
    onSettled: refresh,
  });
  const undo = useMutation({ mutationFn: (id: string) => apiFetch(`/api/macros/logs/${id}`, { method: 'DELETE' }), onSettled: refresh });

  const n = recipe.nutrition;
  if (!n || !links) return null;
  if (people.length === 0) {
    // Only worth mentioning where Google sign-in is set up.
    if (!settings?.googleClientId) return null;
    return (
      <p data-testid="ate-this-setup" className="text-xs text-stone-500 flex items-center gap-1.5">
        <HeartPulse className="w-4 h-4 shrink-0" /> Want to log this meal? Connect Google Health in Settings.
      </p>
    );
  }
  if (!n.calories) return <p className="text-xs text-stone-500">This recipe doesn't list calories, so it can't be logged to Google Health.</p>;
  const x = (v: number | null, label: string) => (v === null ? '' : ` · ${Math.round(v * servings)} g ${label}`);
  const error = log.error ?? undo.error;
  const step = 'w-11 h-11 rounded-xl bg-surface border border-stone-200 flex items-center justify-center text-slate-700 disabled:opacity-40';

  return (
    <div data-testid="ate-this" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 space-y-3">
      <div className="font-extrabold text-emerald-900 flex items-center gap-2"><HeartPulse className="w-4 h-4" /> I ate this</div>
      <MemberChips members={people} value={memberId ? [memberId] : []} onChange={(ids) => setWho(ids[0] ?? null)} single />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label="Fewer servings" disabled={servings <= 0.5} onClick={() => setServings((s) => s - 0.5)} className={step}><Minus className="w-4 h-4" /></button>
        <span className="min-w-[5.5rem] text-center text-sm font-bold text-slate-800">{formatQuantityNumber(servings)} serving{servings > 1 ? 's' : ''}</span>
        <button type="button" aria-label="More servings" disabled={servings >= 10} onClick={() => setServings((s) => s + 0.5)} className={step}><Plus className="w-4 h-4" /></button>
        <select aria-label="Meal" value={meal} onChange={(e) => setMeal(e.target.value as MacroMeal)} className="h-11 px-3 rounded-xl bg-surface border border-stone-200 text-sm font-bold text-slate-800">
          {MACRO_MEALS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>
      <div className="text-xs text-stone-600">{Math.round(n.calories * servings)} cal{x(n.proteinG, 'protein')}{x(n.carbsG, 'carbs')}{x(n.fatG, 'fat')}, as published by the recipe site</div>
      {n.proteinG !== null && proteinPer100Cal(n) === null && <p className="text-xs font-bold text-amber-800">The site's numbers don't add up (too much protein for the calories), so check them first.</p>}
      <button type="button" onClick={() => log.mutate()} disabled={!memberId || log.isPending} className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2">
        {log.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
        {memberId ? 'Log to Google Health' : 'Pick who ate it'}
      </button>
      {error && <NoticeBanner tone="error" text={error.message} onDismiss={() => { log.reset(); undo.reset(); }} />}
      {logs.map((l) => (
        <div key={l.id} data-testid="macro-entry" className="flex items-center justify-between gap-2 text-xs text-slate-700">
          <span>
            {l.status === 'ok' ? '✓ Logged' : '⚠ May not have been logged. Check Google Health:'} {family.find((m) => m.id === l.memberId)?.name} · {formatQuantityNumber(l.servings)} serving{l.servings > 1 ? 's' : ''} · {l.calories} cal
          </span>
          <button type="button" disabled={undo.isPending} onClick={() => undo.mutate(l.id)} className="h-10 min-h-[40px] px-3 rounded-xl bg-surface border border-stone-200 font-bold shrink-0">{l.status === 'ok' ? 'Undo' : 'Dismiss'}</button>
        </div>
      ))}
    </div>
  );
};
