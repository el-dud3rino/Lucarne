import { groceryCost, proteinOf, reviewPlan, type PlanRecipe, type ReviewLine } from './storePackages.js';
import { busyMinutes, cookMethodsOf, needsMissingGear, type CookMethod } from './cookMethods.js';
import { kidProblem } from './kidFriendly.js';
import { HIGH_PROTEIN_PER_100, proteinPer100Cal } from './nutrition.js';
import type { Recipe } from './types.js';

/**
 * Chooses a set of dinners that fit what the family asked for AND use up what they buy.
 * What was asked for always comes first: rules (diet, foods to avoid, time) remove a recipe outright,
 * then come the wishes (what sounds good, how to cook). Using up perishables is best effort and only
 * decides between dinners that fit equally well.
 */

export type Diet = 'vegetarian' | 'gluten-free' | 'dairy-free';
export const DIETS: Diet[] = ['vegetarian', 'gluten-free', 'dairy-free'];

export interface PlanParams {
  /** Nights to fill (YYYY-MM-DD) */
  dates: string[];
  people: number;
  /** What sounds good: "tacos", "soup", "chicken" (empty = anything) */
  themes: string[];
  /** Foods to leave out: "mushrooms", "fish", "nuts" */
  avoid: string[];
  diets: Diet[];
  /** Total time limit in minutes; null = any */
  maxMinutes: number | null;
  /** Ways of cooking to favor this week */
  prefer: CookMethod[];
  /** Favor dinners with about 10 g of protein per 100 calories */
  highProtein: boolean;
  /** Leave out soups, stews and spicy dishes */
  kidFriendly: boolean;
  /** Equipment this kitchen doesn't have */
  missing: CookMethod[];
  /** Look for new recipes online, or only use the Recipe Box */
  useWeb: boolean;
}

export interface PlanCandidate {
  /** Recipe id when saved, else "web:<url>" */
  id: string;
  source: 'box' | 'web';
  site: string;
  recipe: Omit<Recipe, 'id' | 'createdAt'>;
  minutes: number | null;
  /** Which themes it fits (index into PlanParams.themes) */
  themes: number[];
  /** Cooked or planned in the last two weeks */
  recent: boolean;
}

const MEAT = 'chicken|beef|pork|ham|bacon|sausages?|turkey|lamb|veal|steaks?|meatballs?|chorizo|pancetta|prosciutto|pepperoni|salami|brisket|duck|kielbasa|andouille|gelatin|lard';
const FISH = 'fish|salmon|tuna|cod|tilapia|halibut|trout|mahi|anchov(?:y|ies)|sardines?|snapper|haddock|sea bass|worcestershire';
const SHELLFISH = 'shellfish|shrimps?|prawns?|crabs?|lobsters?|clams?|mussels?|scallops?|oysters?|crawfish';
const DAIRY = "dairy|milk|butter|buttermilk|cheeses?|cream|creme fraiche|yogh?urt|half[- ]and[- ]half|parmesan|parmigiano|pecorino|cheddar|mozzarella|feta|ricotta|mascarpone|brie|gouda|provolone|monterey jack|ghee|queso|paneer";
const GLUTEN = 'gluten|wheat|flour|breads?|breadcrumbs?|bread crumbs?|panko|pasta|spaghetti|penne|macaroni|rigatoni|fettuccine|linguine|orzo|ziti|lasagna|noodles?|couscous|barley|bulgur|farro|soy sauce|tortillas?|buns?|rolls?|pita|naan|crackers?|croutons?|beer|seitan|baguettes?|ravioli|tortellini|gnocchi|ramen|udon|teriyaki sauce|hoisin';

/** Words people use for whole groups of foods. */
const GROUPS: Array<{ names: RegExp; words: string; except?: RegExp }> = [
  { names: /^(?:meat|red meat)$/, words: MEAT },
  { names: /^(?:fish|seafood)$/, words: `${FISH}|${SHELLFISH}` },
  { names: /^shellfish$/, words: SHELLFISH },
  { names: /^pork$/, words: 'pork|ham|bacon|pancetta|prosciutto|sausages?|chorizo|pepperoni|salami|lard|kielbasa|andouille' },
  { names: /^(?:nuts?|tree nuts?)$/, words: 'nuts?|almonds?|walnuts?|pecans?|cashews?|pistachios?|hazelnuts?|macadamias?|peanuts?|pine nuts?|praline|marzipan' },
  { names: /^(?:dairy|lactose)$/, words: DAIRY, except: /\b(?:coconut|almond|oat|soy|cashew) (?:milk|cream|yogurt)\b|\b(?:peanut|almond|cashew|apple|cocoa) butter\b|\bbutter (?:beans?|lettuce)\b|\bcream of tartar\b|\b(?:dairy[- ]free|vegan) [\w-]+( cheese)?/g },
  { names: /^(?:gluten|wheat)$/, words: GLUTEN, except: /\bgluten[- ]free [\w-]+( [\w-]+)?|\b(?:almond|coconut|rice|corn|tapioca|chickpea) flour\b|\bcorn tortillas?\b|\brice (?:noodles?|paper)\b|\bspring rolls?\b/g },
  { names: /^(?:eggs?)$/, words: "eggs?|mayo|mayonnaise|egg noodles?" },
  { names: /^(?:soy)$/, words: 'soy|soy sauce|tofu|tempeh|edamame|miso|tamari' },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function foodMatcher(food: string): (text: string) => boolean {
  const f = food.toLowerCase().trim();
  const group = GROUPS.find((g) => g.names.test(f));
  const stem = f.replace(/ies$/, 'y').replace(/(?<=o|ch|sh|x)es$/, '').replace(/(?<!s)s$/, '');
  const plural = stem.endsWith('y') ? `${escape(stem.slice(0, -1))}(?:y|ies)` : `${escape(stem)}(?:s|es)?`;
  const re = new RegExp(`\\b(?:${group ? group.words : plural})\\b`);
  return (text) => re.test(group?.except ? text.replace(group.except, ' ') : text);
}

const MAIN = /\b(main|dinner|entr[eé]e|supper)/i;
const NOT_DINNER_TAG = /\b(dessert|breakfast|brunch|snack|drink|beverage|cocktail|side|appetizer|sauce|condiment|dressing|bread|baking|dip)/i;
const NOT_DINNER_TITLE = /\b(cookies?|brownies?|cupcakes?|cheesecakes?|muffins?|smoothies?|cocktails?|frosting|ice cream|dressing|seasoning|fudge|pancakes|waffles|dip|lemonade|marinade|how to)\b/i;

export type RejectReason = 'avoid' | 'diet' | 'time' | 'no-time' | 'not-dinner' | 'gear' | 'kid';

/** Compiled once per plan: why a recipe breaks the family's rules, or null if it's fine. */
export function ruleChecker(params: Pick<PlanParams, 'avoid' | 'diets' | 'maxMinutes' | 'missing' | 'kidFriendly'>) {
  const avoid = params.avoid.map((a) => a.trim()).filter(Boolean).map(foodMatcher);
  const meatless = params.diets.includes('vegetarian') ? [foodMatcher('meat'), foodMatcher('fish')] : [];
  const diets = params.diets.filter((d) => d !== 'vegetarian').map((d) => foodMatcher(d === 'gluten-free' ? 'gluten' : 'dairy'));
  return (recipe: PlanCandidate['recipe'], minutes: number | null): RejectReason | null => {
    const tags = recipe.tags.join(' ');
    if (NOT_DINNER_TITLE.test(recipe.title) || (NOT_DINNER_TAG.test(tags) && !MAIN.test(tags))) return 'not-dinner';
    // Checks everything, including "(or chicken broth)": for allergies, skipping a recipe too many is the safe mistake.
    const texts = recipe.ingredients.map((i) => `${i.name} ${i.notes || ''}`.toLowerCase());
    if (avoid.some((hit) => hit(recipe.title.toLowerCase()) || texts.some(hit))) return 'avoid';
    // Vegetarian is about the dish itself, so "vegetable broth (or chicken broth)" is fine.
    const main = texts.map((t) => t.replace(/\([^)]*\)*/g, ' ').replace(/ or .*/, ''));
    if (meatless.some((hit) => main.some(hit))) return 'diet';
    if (diets.some((hit) => texts.some(hit))) return 'diet';
    if (params.kidFriendly && kidProblem(recipe)) return 'kid';
    if (needsMissingGear(recipe, params.missing)) return 'gear';
    if (params.maxMinutes !== null) {
      const busy = busyMinutes(recipe, minutes);
      if (busy === null) return 'no-time';
      if (busy > params.maxMinutes) return 'time';
    }
    return null;
  };
}

const FILLER = new Set(['easy', 'quick', 'best', 'simple', 'good', 'healthy', 'something', 'anything', 'food', 'dinner', 'dinners', 'recipe', 'recipes', 'with', 'and', 'the', 'for', 'night']);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !FILLER.has(w)).map((w) => w.replace(/ies$/, 'y').replace(/s$/, ''));

/** Which of the asked-for themes a recipe fits, judged by its title, tags and ingredients. */
export function matchThemes(recipe: Pick<PlanCandidate['recipe'], 'title' | 'tags' | 'ingredients'>, themes: string[]): number[] {
  const have = new Set(words([recipe.title, ...recipe.tags, ...recipe.ingredients.map((i) => i.name)].join(' ')));
  return themes.flatMap((t, i) => {
    const want = words(t);
    return want.every((w) => have.has(w)) ? [i] : [];
  });
}

const toPlanRecipe = (c: PlanCandidate): PlanRecipe => c.recipe;
export const reviewCandidates = (picks: PlanCandidate[], people: number): ReviewLine[] => reviewPlan(picks.map(toPlanRecipe), people);

const titleWords = new Map<string, Set<string>>();
function wordSet(title: string): Set<string> {
  let w = titleWords.get(title);
  if (!w) {
    if (titleWords.size > 2000) titleWords.clear();
    titleWords.set(title, (w = new Set(words(title))));
  }
  return w;
}
function similarTitles(a: string, b: string): boolean {
  const x = wordSet(a);
  const y = wordSet(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(1, Math.min(x.size, y.size)) >= 0.67;
}

export type ScoreParams = Pick<PlanParams, 'people' | 'themes' | 'prefer' | 'highProtein'>;
export const isHighProtein = (c: PlanCandidate) => (proteinPer100Cal(c.recipe.nutrition) ?? 0) >= HIGH_PROTEIN_PER_100;
export const usesPreferred = (c: PlanCandidate, prefer: CookMethod[]) => cookMethodsOf(c.recipe).some((m) => prefer.includes(m));

/** Lower is better. Missing what was asked for costs far more than any amount of leftovers. */
export function scorePlan(picks: PlanCandidate[], params: ScoreParams): number {
  let cost = groceryCost(picks.map(toPlanRecipe), params.people);
  const proteins = new Map<string, number>();
  for (const [i, c] of picks.entries()) {
    if (params.themes.length > 0 && c.themes.length === 0) cost += 12;
    if (params.prefer.length > 0 && !usesPreferred(c, params.prefer)) cost += 8;
    if (params.highProtein && !isHighProtein(c)) {
      // A near miss is better than a big one; no published numbers counts as a miss.
      const density = proteinPer100Cal(c.recipe.nutrition);
      cost += density === null ? 9 : Math.min(9, 3 + 1.5 * (HIGH_PROTEIN_PER_100 - density));
    }
    if (c.recent) cost += 0.8;
    if (c.recipe.favorite) cost -= 0.2;
    const p = proteinOf(c.recipe);
    if (p) proteins.set(p, (proteins.get(p) ?? 0) + 1);
    for (const other of picks.slice(i + 1)) if (similarTitles(c.recipe.title, other.recipe.title)) cost += 3;
  }
  // The same protein twice is fine; three times or more gets dull.
  for (const n of proteins.values()) cost += 0.25 * (n - 1) + (n > 2 ? 0.6 * (n - 2) : 0);
  // Asked for tacos AND soup: try to include both.
  const covered = new Set(picks.flatMap((c) => c.themes)).size;
  cost += 3 * Math.max(0, Math.min(params.themes.length, picks.length) - covered);
  return cost;
}

/** Best set of `count` dinners: greedy from several starting points, then swaps until nothing improves. */
export function choosePlan(pool: PlanCandidate[], count: number, params: ScoreParams): PlanCandidate[] {
  const n = Math.min(count, pool.length);
  if (n === 0) return [];
  const starts = pool
    .map((c) => ({ c, s: scorePlan([c], params) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, 10)
    .map((x) => x.c);
  let best: PlanCandidate[] = [];
  let bestScore = Infinity;
  for (const start of starts) {
    let picks = [start];
    while (picks.length < n) {
      const next = pool
        .filter((c) => !picks.includes(c))
        .map((c) => ({ c, s: scorePlan([...picks, c], params) }))
        .reduce((a, b) => (b.s < a.s ? b : a));
      picks.push(next.c);
    }
    let score = scorePlan(picks, params);
    for (let improved = true; improved; ) {
      improved = false;
      for (let i = 0; i < picks.length; i++) {
        for (const c of pool) {
          if (picks.includes(c)) continue;
          const trial = picks.map((p, j) => (j === i ? c : p));
          const s = scorePlan(trial, params);
          if (s < score - 1e-9) {
            picks = trial;
            score = s;
            improved = true;
          }
        }
      }
    }
    if (score < bestScore) {
      best = picks;
      bestScore = score;
    }
  }
  return best;
}

/** Quick dinners on weeknights, longer ones on the weekend. Returns one pick per date, in date order. */
export function assignDates(picks: PlanCandidate[], dates: string[]): Array<{ dateStr: string; id: string }> {
  const isWeekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00`).getDay());
  const used = [...dates].sort().slice(0, picks.length);
  const byTime = [...picks].sort((a, b) => (busyMinutes(a.recipe, a.minutes) ?? 45) - (busyMinutes(b.recipe, b.minutes) ?? 45));
  return [...used.filter((d) => !isWeekend(d)), ...used.filter(isWeekend)]
    .map((dateStr, i) => ({ dateStr, id: byTime[i].id }))
    .sort((a, b) => a.dateStr.localeCompare(b.dateStr));
}

/** Other dinners for one night, best fit with the rest of the plan first. */
export function rankSwaps(pool: PlanCandidate[], picks: PlanCandidate[], index: number, params: ScoreParams): PlanCandidate[] {
  return pool
    .filter((c) => !picks.includes(c))
    .map((c) => ({ c, s: scorePlan(picks.map((p, i) => (i === index ? c : p)), params) }))
    .sort((a, b) => a.s - b.s)
    .map((x) => x.c);
}
