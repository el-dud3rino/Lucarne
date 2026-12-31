import type { Recipe } from './types.js';

/** Ways to cook that a family can ask for ("a busy week: mostly crockpot") or say they can't do. */
export type CookMethod = 'one-pan' | 'slow-cooker' | 'pressure-cooker' | 'sheet-pan' | 'air-fryer' | 'grill';

export const COOK_METHODS: Array<{ id: CookMethod; label: string; search: string; /** Special equipment not every kitchen has */ gear: boolean }> = [
  { id: 'one-pan', label: 'One pot / pan', search: 'one pot', gear: false },
  { id: 'slow-cooker', label: 'Crockpot', search: 'slow cooker', gear: true },
  { id: 'pressure-cooker', label: 'Instant Pot', search: 'instant pot', gear: true },
  { id: 'sheet-pan', label: 'Sheet pan', search: 'sheet pan', gear: false },
  { id: 'air-fryer', label: 'Air fryer', search: 'air fryer', gear: true },
  { id: 'grill', label: 'Grill', search: 'grilled', gear: true },
];

const NAMED: Array<[CookMethod, RegExp]> = [
  ['slow-cooker', /\b(?:slow[- ]cook(?:er|ed)|crock[- ]?pots?)\b/],
  ['pressure-cooker', /\b(?:instant[- ]?pot|pressure[- ]cook(?:er|ed)?)\b/],
  ['sheet-pan', /\b(?:sheet[- ]pan|baking (?:sheet|tray)|tray ?bake)\b/],
  ['air-fryer', /\bair[- ]?fr(?:yer|ied|y)\b/],
  ['grill', /\b(?:grill(?!ed cheese| pan)(?:ed|ing|s)?|barbecue grill)\b/],
];
const ONE_PAN = /\b(?:one|single|1)[- ](?:pot|pan|skillet)\b/;
const EXTRA_PAN = /\b(?:another|separate|second|different) (?:\w+ )?(?:pan|pot|skillet|saucepan)\b/;
const VESSELS = [/\b(?:skillet|frying pan|fry pan|saut[eé] pan|wok|pan)\b/, /\b(?:pot|dutch oven|saucepan|stockpot)\b/, /\b(?:baking dish|casserole dish|roasting pan)\b/, /\bsheetpan\b/];

type Cookable = Pick<Recipe, 'title' | 'tags' | 'instructions'>;
const cache = new WeakMap<string[], CookMethod[]>();

/** How a recipe is cooked, from its title, tags and steps. */
export function cookMethodsOf(recipe: Cookable): CookMethod[] {
  const cached = cache.get(recipe.instructions);
  if (cached) return cached;
  const name = `${recipe.title} ${recipe.tags.join(' ')}`.toLowerCase();
  const steps = recipe.instructions.join(' ').toLowerCase();
  const found = NAMED.filter(([, re]) => re.test(name) || re.test(steps)).map(([m]) => m);
  // Not labelled "one pot"? It still is one if the steps only ever mention one kind of pan.
  const plain = steps
    .replace(/\b(?:instant[- ]?pot|crock[- ]?pot|slow cooker|pressure cooker)s?\b/g, ' ')
    .replace(/\b(?:sheet[- ]pan|baking (?:sheet|tray))s?\b/g, 'sheetpan')
    .replace(/\broasting pan\b/g, 'baking dish');
  const vessels = VESSELS.filter((re) => re.test(plain)).length;
  const special = found.some((m) => m === 'slow-cooker' || m === 'pressure-cooker' || m === 'air-fryer' || m === 'grill');
  if (ONE_PAN.test(name) || (!special && vessels === 1 && !EXTRA_PAN.test(plain))) found.push('one-pan');
  cache.set(recipe.instructions, found);
  return found;
}

/** True when the recipe needs equipment this kitchen lacks ("slow cooker or Instant Pot" is fine with either). */
export function needsMissingGear(recipe: Cookable, missing: CookMethod[]): boolean {
  const gear = cookMethodsOf(recipe).filter((m) => COOK_METHODS.find((x) => x.id === m)!.gear);
  return gear.length > 0 && gear.every((m) => missing.includes(m));
}

/**
 * The time that matters on a busy night. A slow cooker runs by itself, so only its prep counts;
 * otherwise a "30 minutes" limit would rule out every crockpot dinner.
 */
export function busyMinutes(recipe: Cookable & Pick<Recipe, 'prepMinutes'>, total: number | null): number | null {
  return cookMethodsOf(recipe).includes('slow-cooker') ? recipe.prepMinutes : total;
}
