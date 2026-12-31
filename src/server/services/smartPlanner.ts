import { db } from '../db/connection.js';
import { localDateStr } from '../../shared/chores.js';
import {
  assignDates,
  choosePlan,
  DIETS,
  matchThemes,
  reviewCandidates,
  ruleChecker,
  isHighProtein,
  usesPreferred,
  type PlanCandidate,
  type PlanParams,
  type RejectReason,
} from '../../shared/mealOptimizer.js';
import { COOK_METHODS, type CookMethod } from '../../shared/cookMethods.js';
import { isSoupy } from '../../shared/kidFriendly.js';
import type { Recipe } from '../../shared/types.js';
import { openRecipePages, rankByTitleMatch, wordpressRecipeLinks, type FoundRecipe } from './recipes.js';

/**
 * Builds a dinner plan from the family's parameters:
 *  1. gather recipes that pass every rule (Recipe Box + real recipes from food blogs' own search),
 *  2. choose the set that uses up what it buys,
 *  3. look at what would still be left over and search again for dinners that use it, with the same rules,
 *  4. choose again from everything found.
 * No Gemini needed. The review itself runs in the browser too (shared code), so swaps re-check instantly.
 */

export interface SmartPlan {
  params: PlanParams;
  picks: Array<{ dateStr: string; id: string }>;
  /** Everything that fits, including the picks, for swapping */
  candidates: PlanCandidate[];
  /** Plain-language remarks: too few recipes, sites unreachable, ... */
  notes: string[];
}

export interface RecipeSource {
  links: (query: string) => Promise<Array<{ title: string; url: string }>>;
  open: typeof openRecipePages;
}
const liveSource: RecipeSource = { links: (q) => wordpressRecipeLinks(q), open: openRecipePages };

const BUDGET_MS = 60_000;
const MAX_WEB = 28;
const ANYTHING = ['chicken dinner', 'ground beef dinner', 'pasta dinner', 'soup', 'sheet pan dinner'];
const ANYTHING_VEGETARIAN = ['vegetarian pasta', 'vegetarian tacos', 'chickpea curry', 'vegetarian soup', 'vegetarian stir fry'];

const cleanList = (v: unknown, max: number): string[] => {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : [];
  return [...new Set(list.map((x) => String(x).trim().toLowerCase().slice(0, 60)).filter(Boolean))].slice(0, max);
};

const methods = (v: unknown): CookMethod[] => COOK_METHODS.map((m) => m.id).filter((id) => Array.isArray(v) && v.includes(id));

export function normalizeParams(raw: unknown): PlanParams {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const minutes = Number(b.maxMinutes);
  const missing = methods(b.missing).filter((m) => COOK_METHODS.find((x) => x.id === m)!.gear);
  return {
    prefer: methods(b.prefer).filter((m) => !missing.includes(m)),
    missing,
    highProtein: b.highProtein === true,
    kidFriendly: b.kidFriendly === true,
    dates: cleanList(b.dates, 14).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().slice(0, 7),
    people: Math.min(20, Math.max(1, Math.round(Number(b.people)) || 4)),
    themes: cleanList(b.themes, 5),
    // Never cut the list of foods to avoid short: it may hold allergies.
    avoid: cleanList(b.avoid, 100),
    diets: DIETS.filter((d) => Array.isArray(b.diets) && b.diets.includes(d)),
    maxMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : null,
    useWeb: b.useWeb !== false,
  };
}

const totalMinutes = (r: Pick<Recipe, 'prepMinutes' | 'cookMinutes'>): number | null =>
  r.prepMinutes === null && r.cookMinutes === null ? null : (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0);

/** Recipes planned within two weeks of the first night, before or after. */
function recentRecipeIds(firstDate: string): Set<string> {
  const shift = (days: number) => {
    const d = new Date(`${firstDate}T12:00:00`);
    d.setDate(d.getDate() + days);
    return localDateStr(d);
  };
  const rows = db
    .prepare('SELECT DISTINCT recipe_id FROM meal_plans WHERE recipe_id IS NOT NULL AND date_str >= ? AND date_str <= ?')
    .all(shift(-14), shift(14)) as Array<{ recipe_id: string }>;
  return new Set(rows.map((r) => r.recipe_id));
}

export async function buildSmartPlan(params: PlanParams, saved: Recipe[], source: RecipeSource = liveSource): Promise<SmartPlan> {
  const deadline = Date.now() + BUDGET_MS;
  const check = ruleChecker(params);
  /** Asked for soup AND kid friendly: the rule wins, so don't spend searches on it. */
  const soupy = params.kidFriendly ? params.themes.filter(isSoupy) : [];
  const themes = params.themes.filter((t) => !soupy.includes(t));
  const skipped = new Map<RejectReason, number>();
  const pool: PlanCandidate[] = [];
  const notes: string[] = [];

  const recent = recentRecipeIds(params.dates[0]);
  for (const { id, createdAt: _created, ...recipe } of saved) {
    if (recipe.ingredients.length === 0) continue; // nothing to shop for or check
    const minutes = totalMinutes(recipe);
    const reason = check(recipe, minutes);
    if (reason) {
      skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
      continue;
    }
    pool.push({ id, source: 'box', site: '', recipe, minutes, themes: matchThemes(recipe, params.themes), recent: recent.has(id) });
  }

  const preferSearch = COOK_METHODS.filter((m) => params.prefer.includes(m.id)).map((m) => m.search);
  const tried = new Set<string>();
  let webCount = 0;
  /** Finds up to `want` more recipes for a search; every one must pass the same rules. */
  const search = async (query: string, want: number) => {
    const links = rankByTitleMatch(query, await source.links(query));
    const found = await source.open(links, {
      want,
      tried,
      maxPages: want * 3 + 4,
      deadline,
      accept: (r: FoundRecipe) => !r.alreadySaved && check(r, totalMinutes(r)) === null,
    });
    for (const { site, alreadySaved: _saved, ...recipe } of found) {
      const id = `web:${recipe.sourceUrl}`;
      if (pool.some((c) => c.id === id)) continue;
      pool.push({ id, source: 'web', site, recipe, minutes: totalMinutes(recipe), themes: matchThemes(recipe, params.themes), recent: false });
      webCount++;
    }
  };

  if (params.useWeb) {
    const vegetarian = params.diets.includes('vegetarian');
    const anything = vegetarian ? ANYTHING_VEGETARIAN : ANYTHING;
    const ideas = themes.length > 0 ? themes : params.kidFriendly ? anything.filter((q) => !isSoupy(q)) : anything;
    // "slow cooker soup" first; plain "soup" still fills in when there aren't enough of those.
    const base = themes.length > 0 ? themes : ['chicken', vegetarian ? 'beans' : 'beef'];
    const favored = base.flatMap((t) => [...preferSearch, ...(params.highProtein ? ['high protein'] : []), ...(params.kidFriendly ? ['kid friendly'] : [])].map((m) => `${m} ${t}`)).slice(0, 5);
    const queries = [...favored, ...ideas.slice(0, favored.length > 0 ? Math.max(1, 6 - favored.length) : 5)];
    const per = Math.ceil(Math.max(12, params.dates.length * 3) / queries.length);
    const ask = (q: string) => (themes.length > 0 && vegetarian ? `vegetarian ${q}` : q);
    await Promise.all(queries.map((q) => search(ask(q), per)));
  }

  let picks = choosePlan(pool, params.dates.length, params);

  // Fill the gaps: what would still spoil? Look for dinners that use it.
  if (params.useWeb && webCount > 0 && picks.length > 0) {
    const searched = new Set<string>();
    for (let round = 0; round < 2 && webCount < MAX_WEB && Date.now() < deadline - 15_000; round++) {
      const leftovers = reviewCandidates(picks, params.people)
        .filter((l) => l.status === 'leftover' && l.waste >= 0.3 && !searched.has(l.key))
        .slice(0, 2);
      if (leftovers.length === 0) break;
      await Promise.all(
        leftovers.map((l, i) => {
          searched.add(l.key);
          const context = themes.length > 0 ? themes : preferSearch.length > 0 ? preferSearch : ['dinner'];
          return search(`${l.search} ${context[(round + i) % context.length]}`, 3);
        })
      );
      picks = choosePlan(pool, params.dates.length, params);
    }
  }

  if (picks.length === 0) {
    throw new Error(
      params.useWeb
        ? 'No recipes fit all of that. Try a longer time limit, fewer foods to avoid, or different ideas.' + (params.kidFriendly ? ' Kid friendly also leaves out soups, stews and spicy dishes.' : '')
        : 'Nothing in your Recipe Box fits all of that. Turn on "Find new recipes" or loosen the limits.' + (params.kidFriendly ? ' Kid friendly also leaves out soups, stews and spicy dishes.' : '')
    );
  }
  if (params.useWeb && webCount === 0) notes.push("No new recipes came back from the recipe sites, so this uses only your Recipe Box.");
  if (picks.length < params.dates.length) notes.push(`Only ${picks.length} recipe${picks.length === 1 ? '' : 's'} fit, so some nights are still open.`);
  if (soupy.length > 0) notes.push(`Kid friendly leaves out soups and stews, so "${soupy.join('", "')}" was skipped. Turn it off to include them.`);
  if (themes.length > 0 && picks.some((p) => p.themes.length === 0)) notes.push("There weren't enough matches for what sounded good, so some nights are other dinners that fit your limits.");
  if (params.prefer.length > 0) {
    const fits = picks.filter((p) => usesPreferred(p, params.prefer)).length;
    if (fits < picks.length) notes.push(`${fits} of ${picks.length} dinners use the way of cooking you asked for; there weren't enough that also fit your other choices.`);
  }
  if (params.highProtein) {
    const high = picks.filter(isHighProtein).length;
    if (high < picks.length) notes.push(`${high} of ${picks.length} dinners reach about 10 g of protein per 100 calories. The rest fall short, or their site doesn't publish usable numbers.`);
  }
  const noTime = skipped.get('no-time') ?? 0;
  if (noTime > 0) notes.push(`${noTime} saved recipe${noTime === 1 ? " doesn't" : "s don't"} list a cooking time, so the time limit left ${noTime === 1 ? 'it' : 'them'} out.`);

  return { params, picks: assignDates(picks, params.dates), candidates: pool, notes };
}
