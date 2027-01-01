import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Check, CheckCircle2, ExternalLink, Loader2, Minus, Plus, Repeat, ShoppingCart, Sparkles, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { addDays, toDateStr } from '../lib/dates.js';
import { formatMinutes } from '../lib/time.js';
import { NoticeBanner } from './NoticeBanner.js';
import { Sheet, fieldLabel, inputClass, primaryBtn, secondaryBtn } from './Sheet.js';
import { rankSwaps, reviewCandidates, type Diet, type PlanCandidate, type PlanParams } from '../../shared/mealOptimizer.js';
import { formatQuantityNumber } from '../../shared/ingredientAggregator.js';
import { recipeScale, type ReviewLine, type ReviewStatus } from '../../shared/storePackages.js';
import { busyMinutes, COOK_METHODS, cookMethodsOf, type CookMethod } from '../../shared/cookMethods.js';
import { KID_PROTEIN_WARNING } from '../../shared/kidFriendly.js';
import { proteinPer100Cal } from '../../shared/nutrition.js';
import type { MealPlanEntry } from '../../shared/types.js';

interface PlanResponse {
  params: PlanParams;
  picks: Array<{ dateStr: string; id: string }>;
  candidates: PlanCandidate[];
  notes: string[];
}

interface Prefs {
  people: number;
  themes: string;
  avoid: string;
  diets: Diet[];
  maxMinutes: number | null;
  prefer: CookMethod[];
  missing: CookMethod[];
  highProtein: boolean;
  kidFriendly: boolean;
  useWeb: boolean;
}

const PREFS_KEY = 'lucarne.smartPlan';
const DEFAULTS: Prefs = { people: 4, themes: '', avoid: '', diets: [], maxMinutes: null, prefer: [], missing: [], highProtein: false, kidFriendly: false, useWeb: true };
function loadPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return DEFAULTS;
  }
}

const TIMES: Array<[number | null, string]> = [[null, 'Any'], [30, '30 min'], [45, '45 min'], [60, '1 hour']];
const DIET_LABELS: Array<[Diet, string]> = [['vegetarian', 'Vegetarian'], ['gluten-free', 'Gluten-free'], ['dairy-free', 'Dairy-free']];
const toggle = <T,>(list: T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
const splitList = (s: string) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const timeText = (c: PlanCandidate) => {
  const busy = busyMinutes(c.recipe, c.minutes);
  if (busy !== c.minutes && busy) return `${formatMinutes(busy)} prep`;
  return c.minutes ? formatMinutes(c.minutes) : '';
};
const methodText = (c: PlanCandidate) => {
  const found = cookMethodsOf(c.recipe);
  return COOK_METHODS.filter((m) => found.includes(m.id)).map((m) => m.label).slice(0, 2).join(', ');
};
const proteinText = (c: PlanCandidate) => {
  const d = proteinPer100Cal(c.recipe.nutrition);
  return d === null ? '' : `${d} g protein / 100 cal`;
};
const dayName = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: 'short' });
const dayDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });

const chip = (on: boolean) =>
  `h-11 min-h-[44px] px-4 rounded-2xl border-2 font-bold text-sm transition active:scale-95 disabled:opacity-40 ${
    on ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-stone-50 border-stone-200 text-stone-600'
  }`;

const GROUPS: Array<{ status: ReviewStatus; title: string; hint: string }> = [
  { status: 'leftover', title: 'Fresh food left over', hint: 'Fine to leave; good for lunches, or swap a dinner' },
  { status: 'complete', title: 'Used up', hint: 'Bought and finished this week' },
  { status: 'keeps', title: 'Some left, but it keeps', hint: 'Cupboard, fridge or freezer' },
  { status: 'unknown', title: "Couldn't check", hint: 'No amount in the recipe, or no known package size' },
  { status: 'staple', title: 'You probably have these', hint: 'Tick any you need to buy' },
];

/** Smart plan: set the rules, get dinners that share ingredients, review what's left over, send it to the list. */
export const SmartPlanSheet: React.FC<{
  startDate: string;
  groceryListId: string;
  modeSwitch: React.ReactNode;
  onClose: () => void;
}> = ({ startDate, groceryListId, modeSwitch, onClose }) => {
  const queryClient = useQueryClient();
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const set = (p: Partial<Prefs>) => setPrefs((cur) => ({ ...cur, ...p }));

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => toDateStr(addDays(new Date(`${startDate}T12:00:00`), i))), [startDate]);
  const { data: existing } = useQuery({
    queryKey: ['meals', days[0], days[6]],
    queryFn: () => apiFetch<MealPlanEntry[]>(`/api/meals/plan?start=${days[0]}&end=${days[6]}`),
  });
  const taken = new Set((existing ?? []).filter((e) => e.slot === 'dinner').map((e) => e.dateStr));
  const [skippedDays, setSkippedDays] = useState<string[]>([]);
  const dates = days.filter((d) => !taken.has(d) && !skippedDays.includes(d));

  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [swapping, setSwapping] = useState<number | null>(null);
  /** Lines the user turned on or off, against the default (everything but staples) */
  const [flipped, setFlipped] = useState<string[]>([]);
  const [busy, setBusy] = useState<'plan' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const byId = useMemo(() => new Map((plan?.candidates ?? []).map((c) => [c.id, c])), [plan]);
  const picks = useMemo(() => (plan?.picks ?? []).map((p) => byId.get(p.id)!), [plan, byId]);
  const people = plan?.params.people ?? prefs.people;
  const review = useMemo(() => reviewCandidates(picks, people), [picks, people]);
  const swaps = useMemo(
    () => (plan && swapping !== null ? rankSwaps(plan.candidates, picks, swapping, plan.params).slice(0, 8) : []),
    [plan, picks, swapping]
  );
  const wanted = (l: ReviewLine) => (l.status !== 'staple') !== flipped.includes(l.key);
  const leftovers = review.filter((l) => l.status === 'leftover');
  const toBuy = review.filter(wanted);

  const build = async () => {
    setBusy('plan');
    setError(null);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // private browsing: just don't remember
    }
    try {
      const res = await apiFetch<PlanResponse>('/api/meals/smart-plan', {
        method: 'POST',
        body: JSON.stringify({ ...prefs, dates, themes: splitList(prefs.themes), avoid: splitList(prefs.avoid) }),
      });
      setPlan(res);
      setSwapping(null);
      setFlipped([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const change = (index: number, id: string | null) => {
    setPlan((p) => p && { ...p, picks: id === null ? p.picks.filter((_, i) => i !== index) : p.picks.map((x, i) => (i === index ? { ...x, id } : x)) });
    setSwapping(null);
  };

  const save = async (withGroceries: boolean) => {
    if (!plan) return;
    setBusy('save');
    setError(null);
    let saved: string[] = [];
    try {
      const res = await apiFetch<{ savedDates: string[]; newRecipes: number }>('/api/meals/smart-plan/apply', {
        method: 'POST',
        body: JSON.stringify({
          dinners: plan.picks.map((p, i) => {
            const c = picks[i];
            const scale = recipeScale(c.recipe.servings, people);
            return {
              dateStr: p.dateStr,
              ...(c.source === 'box' ? { recipeId: c.id } : { recipe: c.recipe }),
              notes: scale === 1 ? '' : `Make ${formatQuantityNumber(scale)}× the recipe for ${people}`,
            };
          }),
        }),
      });
      saved = res.savedDates;
      const parts = [`Planned ${saved.length} dinner${saved.length === 1 ? '' : 's'}`];
      if (res.newRecipes > 0) parts.push(`saved ${res.newRecipes} new recipe${res.newRecipes === 1 ? '' : 's'} to your Recipe Box`);
      const missed = plan.picks.length - saved.length;
      if (withGroceries && saved.length > 0) {
        // Someone may have filled a night meanwhile: shop only for the dinners that were saved.
        const lines = missed ? reviewCandidates(picks.filter((_, i) => saved.includes(plan.picks[i].dateStr)), people).filter(wanted) : toBuy;
        if (lines.length > 0) {
          await apiFetch('/api/meals/send-to-groceries', {
            method: 'POST',
            body: JSON.stringify({
              listId: groceryListId,
              items: lines.map((l) => ({ name: l.label, quantity: l.buy || null, unit: '', notes: '', category: l.category, recipeTitle: l.recipes.join(', ') })),
            }),
          });
          parts.push(`added ${lines.length} items to your grocery list`);
        }
      }
      setDone(
        `${parts.join(', ')}.` +
          (missed > 0 ? ` ${missed} night${missed === 1 ? ' was' : 's were'} already taken and left alone.` : '') +
          (withGroceries ? ' No need to use “Send Week to Groceries” for these dinners.' : '')
      );
      setPlan(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (saved.length > 0) {
        // Saving again would find the nights taken, so point to the other way to get the groceries.
        setPlan(null);
        setDone(`The dinners were saved, but the groceries weren't added (${msg}). Use “Send Week to Groceries” instead.`);
      } else setError(msg);
    } finally {
      queryClient.invalidateQueries({ queryKey: ['meals'] });
      queryClient.invalidateQueries({ queryKey: ['recipes'] });
      queryClient.invalidateQueries({ queryKey: ['lists'] });
      setBusy(null);
    }
  };

  return (
    <Sheet
      title={
        <>
          <CalendarCheck className="w-5 h-5 text-emerald-600" /> {plan ? 'Review your plan' : 'Plan my week'}
        </>
      }
      subtitle={plan ? undefined : 'Finds dinners that fit your rules and share ingredients, so fresh food gets used up where it can.'}
      onClose={onClose}
      maxWidth={plan ? 'max-w-5xl' : 'max-w-2xl'}
      testId="smart-plan"
      footer={
        plan ? (
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" onClick={() => setPlan(null)} disabled={busy !== null} className={secondaryBtn}>
              Change rules
            </button>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => save(false)} disabled={busy !== null || picks.length === 0} className={secondaryBtn}>
                Save dinners only
              </button>
              <button type="button" onClick={() => save(true)} disabled={busy !== null || picks.length === 0} className={`${primaryBtn} flex items-center gap-2`}>
                {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />}
                Save + add {toBuy.length} groceries
              </button>
            </div>
          </div>
        ) : done ? (
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className={primaryBtn}>Done</button>
          </div>
        ) : undefined
      }
    >
      {error && <NoticeBanner tone="error" text={error} onDismiss={() => setError(null)} />}
      {done && <NoticeBanner tone="success" text={done} />}

      {!plan && !done && (
        <>
          {modeSwitch}
          <div>
            <div className={fieldLabel}>Nights to plan</div>
            <div className="flex flex-wrap gap-2">
              {days.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={dates.includes(d)}
                  aria-label={`${dayName(d)} ${dayDate(d)}${taken.has(d) ? ', already planned' : ''}`}
                  disabled={taken.has(d) || !existing}
                  onClick={() => setSkippedDays((s) => (s.includes(d) ? s.filter((x) => x !== d) : [...s, d]))}
                  className={chip(dates.includes(d))}
                >
                  {dayName(d)}
                </button>
              ))}
            </div>
            {taken.size > 0 && <p className="text-xs text-stone-500 mt-1.5">Greyed-out nights already have a dinner and stay as they are.</p>}
          </div>
          <label className="block">
            <span className={fieldLabel}>What sounds good?</span>
            <input value={prefs.themes} onChange={(e) => set({ themes: e.target.value })} placeholder="tacos, soup, chicken (blank = anything)" className={inputClass} />
          </label>
          <label className="block">
            <span className={fieldLabel}>Leave out</span>
            <input value={prefs.avoid} onChange={(e) => set({ avoid: e.target.value })} placeholder="mushrooms, fish, nuts" className={inputClass} />
          </label>
          <div className="flex flex-wrap gap-x-8 gap-y-4">
            <div>
              <div className={fieldLabel}>People eating</div>
              <div className="flex items-center gap-3">
                <button type="button" aria-label="Fewer people" onClick={() => set({ people: Math.max(1, prefs.people - 1) })} className={chip(false)}><Minus className="w-4 h-4" /></button>
                <span className="w-8 text-center text-xl font-extrabold text-slate-800" data-testid="people">{prefs.people}</span>
                <button type="button" aria-label="More people" onClick={() => set({ people: Math.min(20, prefs.people + 1) })} className={chip(false)}><Plus className="w-4 h-4" /></button>
              </div>
            </div>
            <div>
              <div className={fieldLabel}>Time limit</div>
              <div className="flex flex-wrap gap-2">
                {TIMES.map(([m, label]) => (
                  <button key={label} type="button" aria-pressed={prefs.maxMinutes === m} onClick={() => set({ maxMinutes: m })} className={chip(prefs.maxMinutes === m)}>{label}</button>
                ))}
              </div>
            </div>
          </div>
          <div>
            <div className={fieldLabel}>Cook mostly with (this week)</div>
            <div className="flex flex-wrap gap-2">
              {COOK_METHODS.filter((m) => !prefs.missing.includes(m.id)).map((m) => (
                <button key={m.id} type="button" aria-pressed={prefs.prefer.includes(m.id)} onClick={() => set({ prefer: toggle(prefs.prefer, m.id) })} className={chip(prefs.prefer.includes(m.id))}>{m.label}</button>
              ))}
            </div>
            {prefs.maxMinutes !== null && !prefs.missing.includes('slow-cooker') && <p className="text-xs text-stone-500 mt-1.5">For crockpot dinners, the time limit counts prep only.</p>}
          </div>
          <div>
            <div className={fieldLabel}>We don't have</div>
            <div className="flex flex-wrap gap-2">
              {COOK_METHODS.filter((m) => m.gear).map((m) => (
                <button key={m.id} type="button" aria-pressed={prefs.missing.includes(m.id)} aria-label={`No ${m.label}`} onClick={() => set({ missing: toggle(prefs.missing, m.id), prefer: prefs.prefer.filter((x) => x !== m.id) })} className={chip(prefs.missing.includes(m.id))}>{m.label}</button>
              ))}
            </div>
          </div>
          <div>
            <div className={fieldLabel}>Diet and family (pick any)</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={prefs.highProtein} onClick={() => set({ highProtein: !prefs.highProtein })} className={chip(prefs.highProtein)}>High protein (~10 g / 100 cal)</button>
              <button type="button" aria-pressed={prefs.kidFriendly} onClick={() => set({ kidFriendly: !prefs.kidFriendly })} className={chip(prefs.kidFriendly)}>Kid friendly</button>
              {DIET_LABELS.map(([d, label]) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={prefs.diets.includes(d)}
                  onClick={() => set({ diets: prefs.diets.includes(d) ? prefs.diets.filter((x) => x !== d) : [...prefs.diets, d] })}
                  className={chip(prefs.diets.includes(d))}
                >
                  {label}
                </button>
              ))}
            </div>
            {prefs.kidFriendly && prefs.highProtein && <div className="mt-2" data-testid="kid-protein-warning"><NoticeBanner tone="warning" text={KID_PROTEIN_WARNING} /></div>}
            {prefs.kidFriendly && <p className="text-xs text-stone-500 mt-1.5">Kid friendly leaves out soups, stews, chili and spicy dishes, going by the recipe's name, tags and steps. Cut food to a safe size for toddlers.</p>}
            {(prefs.diets.length > 0 || prefs.avoid.trim()) && (
              <p className="text-xs text-stone-500 mt-1.5">Checked by ingredient names only. For an allergy, read the recipe and labels too.</p>
            )}
          </div>
          <label className="flex items-center gap-3 min-h-[44px] font-bold text-sm text-slate-700">
            <input type="checkbox" checked={prefs.useWeb} onChange={(e) => set({ useWeb: e.target.checked })} className="w-6 h-6 accent-emerald-600" />
            Find new recipes online too (off = only my Recipe Box)
          </label>
          <button
            type="button"
            onClick={build}
            disabled={busy !== null || !existing || dates.length === 0}
            className="w-full min-h-[52px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold flex items-center justify-center gap-2"
          >
            {busy === 'plan' ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5" />}
            {busy === 'plan' ? (prefs.useWeb ? 'Searching and matching ingredients… up to a minute' : 'Matching ingredients…') : `Build ${dates.length} dinner${dates.length === 1 ? '' : 's'}`}
          </button>
        </>
      )}

      {plan && (
        <>
          {plan.params.kidFriendly && plan.params.highProtein && <div data-testid="kid-protein-warning"><NoticeBanner tone="warning" text={KID_PROTEIN_WARNING} /></div>}
          {plan.notes.map((n) => <NoticeBanner key={n} tone="info" text={n} />)}
          <div className="grid md:grid-cols-2 gap-5 items-start">
            <section className="space-y-2" aria-label="Dinners">
              {plan.picks.map((p, i) => {
                const c = picks[i];
                const scale = recipeScale(c.recipe.servings, people);
                return (
                  <div key={p.dateStr} data-testid="plan-dinner" className="rounded-2xl border border-stone-200 bg-surface p-2.5">
                    <div className="flex items-center gap-3">
                      {c.recipe.imageUrl ? (
                        <img src={c.recipe.imageUrl} alt="" className="w-14 h-14 rounded-xl object-cover shrink-0" />
                      ) : (
                        <span className="w-14 h-14 rounded-xl bg-stone-100 flex items-center justify-center text-xl shrink-0">🍽️</span>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-extrabold uppercase text-stone-400">{dayName(p.dateStr)} {dayDate(p.dateStr)}</div>
                        <div className="font-bold text-slate-800 leading-snug">{c.recipe.title}</div>
                        <div className="text-xs text-stone-500 flex flex-wrap items-center gap-x-2">
                          {timeText(c) && <span>{timeText(c)}</span>}
                          {methodText(c) && <span>{methodText(c)}</span>}
                          {plan.params.highProtein && <span className="font-bold">{proteinText(c) || 'protein not listed'}</span>}
                          {scale !== 1 && <span className="font-bold text-amber-700">make {formatQuantityNumber(scale)}×</span>}
                          {c.source === 'web' && c.recipe.sourceUrl ? (
                            <a href={c.recipe.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">{c.site} <ExternalLink className="w-3 h-3" /></a>
                          ) : (
                            <span>Recipe Box</span>
                          )}
                        </div>
                      </div>
                      <button type="button" aria-label={`Swap ${c.recipe.title}`} aria-expanded={swapping === i} onClick={() => setSwapping(swapping === i ? null : i)} className="w-11 h-11 rounded-xl bg-stone-100 flex items-center justify-center text-stone-600 shrink-0"><Repeat className="w-4 h-4" /></button>
                      <button type="button" aria-label={`Remove ${c.recipe.title}`} onClick={() => change(i, null)} className="w-11 h-11 rounded-xl bg-stone-100 flex items-center justify-center text-stone-600 shrink-0"><Trash2 className="w-4 h-4" /></button>
                    </div>
                    {swapping === i && (
                      <div className="mt-2 pt-2 border-t border-stone-100 space-y-1">
                        <div className="text-xs font-bold text-stone-400">{swaps.length ? 'Swap for (best use of your groceries first)' : 'No other recipes fit your rules'}</div>
                        {swaps.map((s) => (
                          <button key={s.id} type="button" onClick={() => change(i, s.id)} className="w-full min-h-[44px] px-3 py-1.5 rounded-xl bg-stone-50 hover:bg-emerald-50 text-left text-sm font-semibold text-slate-700">
                            {s.recipe.title}
                            <span className="text-xs text-stone-500 font-normal"> · {timeText(s) ? `${timeText(s)} · ` : ''}{methodText(s) ? `${methodText(s)} · ` : ''}{plan.params.highProtein ? `${proteinText(s) || 'protein not listed'} · ` : ''}{s.source === 'web' ? s.site : 'Recipe Box'}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>

            <section className="space-y-3" aria-label="Grocery check">
              <div className={`rounded-2xl border p-3 flex gap-3 text-sm font-semibold ${leftovers.length ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
                {leftovers.length ? <Repeat className="w-5 h-5 shrink-0" /> : <CheckCircle2 className="w-5 h-5 shrink-0" />}
                <span data-testid="plan-verdict">
                  {leftovers.length
                    ? `${leftovers.length} fresh item${leftovers.length === 1 ? '' : 's'} will have some left. Your choices came first; swap a dinner if you'd like to use more.`
                    : 'No fresh leftovers among the items Lucarne could check.'}
                </span>
              </div>
              {GROUPS.map(({ status, title, hint }) => {
                const lines = review.filter((l) => l.status === status);
                if (lines.length === 0) return null;
                return (
                  <div key={status} data-testid={`review-${status}`}>
                    <div className="text-sm font-extrabold text-slate-700">{title} ({lines.length})</div>
                    <div className="text-xs text-stone-500 mb-1">{hint}</div>
                    {lines.map((l) => (
                      <button
                        key={l.key}
                        type="button"
                        role="checkbox"
                        aria-checked={wanted(l)}
                        onClick={() => setFlipped((f) => (f.includes(l.key) ? f.filter((k) => k !== l.key) : [...f, l.key]))}
                        className="w-full min-h-[44px] py-1.5 flex items-center gap-3 text-left border-b border-stone-100"
                      >
                        <span className={`w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 ${wanted(l) ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-300'}`}>
                          {wanted(l) && <Check className="w-4 h-4" />}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="font-bold text-sm text-slate-800">{l.label}</span>
                          {l.buy && <span className="text-sm text-stone-600"> · {l.buy}</span>}
                          <span className="block text-xs text-stone-500 truncate">
                            {[l.left ? `${l.left} left` : l.used && `uses ${l.used}`, l.recipes.length > 1 ? `${l.recipes.length} dinners` : l.recipes[0]].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </section>
          </div>
        </>
      )}
    </Sheet>
  );
};
