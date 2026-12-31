import test from 'node:test';
import assert from 'node:assert/strict';
import { findRule, parseAmount, recipeScale, reviewPlan, toRuleAmount } from '../../src/shared/storePackages.js';
import { assignDates, choosePlan, ruleChecker, type PlanCandidate } from '../../src/shared/mealOptimizer.js';
import { proteinPer100Cal } from '../../src/shared/nutrition.js';
import { kidProblem } from '../../src/shared/kidFriendly.js';
import { cookMethodsOf } from '../../src/shared/cookMethods.js';
import type { RecipeIngredient } from '../../src/shared/types.js';

const ing = (name: string, quantity: number | null = null, unit = '', notes = ''): RecipeIngredient => ({ name, quantity, unit, notes, category: 'Other' });
const cand = (title: string, ingredients: RecipeIngredient[], extra: Partial<PlanCandidate> = {}): PlanCandidate => ({
  id: title, source: 'box', site: '', minutes: 30, themes: [], recent: false,
  recipe: { title, description: '', imageUrl: null, sourceUrl: null, prepMinutes: 10, cookMinutes: 20, servings: 4, tags: [], ingredients, instructions: ['Cook'], favorite: false },
  ...extra,
});
const line = (recipes: PlanCandidate[], key: string, people = 4) => reviewPlan(recipes.map((r) => r.recipe), people).find((l) => l.key === key);

test('Real recipe lines become amounts in store units', () => {
  const cases: Array<[RecipeIngredient, string, number]> = [
    [ing('14-ounce can reduced sodium black beans', 1), 'beans-black', 14 / 15],
    [ing('28-ounce can crushed tomatoes', 1), 'canned-tomatoes', 28],
    [ing('/ 25oz pork mince', 700, 'g'), 'ground-pork', 24.69],
    [ing('6-8 small flour tortillas'), 'tortillas', 8],
    [ing('Zest of 1 medium lemon'), 'lemons', 1],
    [ing('boneless', 1.5, 'lb', 'skinless chicken thighs'), 'chicken-thighs', 24],
    [ing('garlic cloves', 3), 'garlic', 3],
    [ing('stock / broth', 4, 'cups'), 'broth', 4],
  ];
  for (const [i, key, want] of cases) {
    const rule = findRule(i);
    assert.equal(rule?.key, key, i.name);
    assert.ok(Math.abs(toRuleAmount(rule!, parseAmount(i)!)! - want) < 0.05, `${i.name}: ${toRuleAmount(rule!, parseAmount(i)!)}`);
  }
  assert.equal(findRule(ing('sugar snap peas'))?.key === 'staple', false);
  assert.equal(findRule(ing('no salt added black beans'))?.key, 'beans-black');
  assert.equal(findRule(ing('garlic powder'))?.key, 'staple');
});

test('Review: 2 eggs leave most of a dozen; more egg dinners complete it', () => {
  const fried = cand('Fried rice', [ing('large eggs', 2)]);
  const alone = line([fried], 'eggs')!;
  assert.equal(alone.status, 'leftover');
  assert.equal(alone.buy, '1 dozen');
  assert.equal(alone.left, '10 eggs');
  const full = line([fried, cand('Frittata', [ing('eggs', 8)])], 'eggs')!;
  assert.equal(full.status, 'complete');
  assert.equal(full.used, '10 of 12 eggs');
});

test('Review: staples never count as waste, garnishes do not hide a measured item, unknowns are admitted', () => {
  const r = cand('Soup', [ing('salt', 1, 'tsp'), ing('cilantro', 1, 'bunch'), ing('Fresh cilantro for serving'), ing('gochujang', 2, 'tbsp')]);
  assert.equal(line([r], 'staple:salt')!.status, 'staple');
  assert.notEqual(line([r], 'cilantro')!.status, 'unknown');
  const odd = line([r], 'other:gochujang')!;
  assert.equal(odd.status, 'unknown');
  assert.equal(odd.buy, '2 tbsp');
});

test('Recipes are never scaled below the people eating', () => {
  assert.equal(recipeScale(4, 4), 1);
  assert.equal(recipeScale(6, 4), 1);
  assert.equal(recipeScale(8, 4), 0.5);
  assert.equal(recipeScale(4, 6), 1.5);
  assert.equal(recipeScale(null, 4), 1);
  for (let s = 2; s <= 12; s++) for (let p = 1; p <= 8; p++) {
    const k = recipeScale(s, p);
    if (k < 3) assert.ok(k * s >= p * 0.9, `${s} servings for ${p}: ${k}`);
  }
});

test('Planner picks dinners that finish the package, but never at the cost of what was asked for', () => {
  const pool = [
    cand('Egg fried rice', [ing('eggs', 4), ing('chicken breast', 1, 'lb')], { themes: [0] }),
    cand('Spanish tortilla', [ing('eggs', 8), ing('potatoes', 1, 'lb')], { themes: [0] }),
    cand('Creamy pork', [ing('pork chops', 1, 'lb'), ing('heavy cream', 0.25, 'cup'), ing('buttermilk', 0.5, 'cup')], { themes: [0] }),
  ];
  const picked = choosePlan(pool, 2, { people: 4, themes: ['x'], prefer: [], highProtein: false }).map((c) => c.id).sort();
  assert.deepEqual(picked, ['Egg fried rice', 'Spanish tortilla']);
  // The perfect egg partner no longer matches the request, so the on-request dinner wins despite leftovers.
  const offTheme = pool.map((c) => (c.id === 'Spanish tortilla' ? { ...c, themes: [] } : c));
  assert.ok(!choosePlan(offTheme, 2, { people: 4, themes: ['x'], prefer: [], highProtein: false }).some((c) => c.id === 'Spanish tortilla'));
});

test('Rules: groups of foods, diets, time and non-dinners', () => {
  const why = (c: PlanCandidate, p: Partial<Parameters<typeof ruleChecker>[0]>) => ruleChecker({ avoid: [], diets: [], maxMinutes: null, missing: [], ...p })(c.recipe, c.minutes);
  assert.equal(why(cand('Pad thai', [ing('crushed peanuts')]), { avoid: ['nuts'] }), 'avoid');
  assert.equal(why(cand('Squash', [ing('butternut squash'), ing('nutmeg'), ing('coconut milk')]), { avoid: ['nuts', 'dairy'] }), null);
  assert.equal(why(cand('Bake', [ing('eggplant')]), { avoid: ['eggs'] }), null);
  assert.equal(why(cand('Tacos', [ing('salmon fillets')]), { avoid: ['fish'] }), 'avoid');
  assert.equal(why(cand('Stew', [ing('baby bella mushrooms')]), { avoid: ['mushroom'] }), 'avoid');
  assert.equal(why(cand('Soup', [ing('vegetable broth (or chicken broth)')]), { diets: ['vegetarian'] }), null);
  assert.equal(why(cand('Soup', [ing('chicken broth (or vegetable broth)')]), { diets: ['vegetarian'] }), 'diet');
  assert.equal(why(cand('Stir fry', [ing('soy sauce')]), { diets: ['gluten-free'] }), 'diet');
  assert.equal(why(cand('Tacos', [ing('corn tortillas')]), { diets: ['gluten-free'] }), null);
  assert.equal(why(cand('Roast', [ing('beef')], { minutes: 90 }), { maxMinutes: 45 }), 'time');
  assert.equal(why(cand('Roast', [ing('beef')], { minutes: null }), { maxMinutes: 45 }), 'no-time');
  assert.equal(why(cand('Chocolate chip cookies', [ing('flour')]), {}), 'not-dinner');
});

test('Longer dinners land on the weekend', () => {
  const picks = [cand('Slow', [], { minutes: 120 }), cand('Fast', [], { minutes: 15 }), cand('Mid', [], { minutes: 40 })];
  const out = assignDates(picks, ['2027-01-02', '2027-01-04', '2027-01-05']); // Sat, Mon, Tue
  assert.deepEqual(out.map((o) => o.id), ['Slow', 'Fast', 'Mid']);
});

const cooked = (title: string, steps: string, extra: Partial<PlanCandidate['recipe']> = {}, ings: RecipeIngredient[] = []) => {
  const c = cand(title, ings);
  return { ...c, recipe: { ...c.recipe, instructions: [steps], ...extra } };
};

test('Cooking methods come from the title, tags and steps', () => {
  const of = (title: string, steps: string) => cookMethodsOf(cooked(title, steps).recipe);
  assert.deepEqual(of('Crockpot Chili', 'Brown beef in a skillet. Add to the crock pot.'), ['slow-cooker']);
  assert.deepEqual(of('Lentil soup', 'Heat oil in a large pot. Return to the pot.'), ['one-pan']);
  assert.deepEqual(of('Pasta', 'Boil pasta in a pot. Fry garlic in a skillet.'), []);
  assert.deepEqual(of('Chicken', 'Cook in a skillet. In a separate skillet, warm the sauce.'), []);
  assert.deepEqual(of('Fajitas', 'Spread on a baking sheet and roast.'), ['sheet-pan', 'one-pan']);
  assert.deepEqual(of('Grilled cheese', 'Butter the bread and toast in a skillet.'), ['one-pan']);
});

test('Crockpot dinners count prep time, and missing equipment rules a recipe out', () => {
  const rules = (p: object) => ruleChecker({ avoid: [], diets: [], maxMinutes: null, missing: [], ...p });
  const chili = cooked('Slow cooker chili', 'Cook on low.', { prepMinutes: 15, cookMinutes: 480 });
  assert.equal(rules({ maxMinutes: 30 })(chili.recipe, 495), null);
  assert.equal(rules({ missing: ['slow-cooker'] })(chili.recipe, 495), 'gear');
  const either = cooked('Slow cooker or Instant Pot chili', 'Cook.');
  assert.equal(rules({ missing: ['pressure-cooker'] })(either.recipe, 60), null);
});

test('Perishables are best effort: the way of cooking asked for beats using everything up', () => {
  const crock = cooked('Crockpot pork', 'Slow cooker on low.', {}, [ing('pork', 1, 'lb'), ing('buttermilk', 0.25, 'cup'), ing('celery stalk', 1), ing('eggs', 1)]);
  const pan = cooked('Egg skillet supper', 'Use two pans: a pot and a skillet.', {}, [ing('eggs', 12)]);
  assert.equal(choosePlan([pan, crock], 1, { people: 4, themes: [], prefer: ['slow-cooker'], highProtein: false })[0].id, 'Crockpot pork');
  assert.equal(choosePlan([pan, crock], 1, { people: 4, themes: [], prefer: [], highProtein: false })[0].id, 'Egg skillet supper');
});

test('High protein goes by published numbers, not the title, and ignores impossible ones', () => {
  const n = (calories: number | null, proteinG: number | null) => ({ calories, proteinG, carbsG: null, fatG: null });
  assert.equal(proteinPer100Cal(n(370, 37)), 10);
  assert.equal(proteinPer100Cal(n(90, 32)), null);
  assert.equal(proteinPer100Cal(n(400, null)), null);
  assert.equal(proteinPer100Cal(null), null);
  const pool = [
    cooked('High Protein Soup', 'Cook.', { nutrition: n(469, 24) }),
    cooked('Odd chicken', 'Cook.', { nutrition: n(90, 32) }),
    cooked('Lemon chicken', 'Cook.', { nutrition: n(370, 37) }),
    cooked('Sheet pan shawarma', 'Cook.', { nutrition: n(302, 26) }),
  ];
  const ids = choosePlan(pool, 2, { people: 4, themes: [], prefer: [], highProtein: true }).map((c) => c.id).sort();
  assert.deepEqual(ids, ['Lemon chicken', 'Sheet pan shawarma']); // 8.6 g is the nearest miss
});

test('Kid friendly leaves out spoon food and spicy dishes, but not dishes that only sound like it', () => {
  const problem = (title: string, tags: string[] = [], steps = 'Cook.', ings: RecipeIngredient[] = []) => kidProblem(cooked(title, steps, { tags }, ings).recipe);
  for (const t of ['Chicken Noodle Soup', 'Beef Stew', 'White Chicken Chili', 'Corn Chowder', 'Slow Cooker Zuppa Toscana', 'Minestrone', 'Easy Ramen', 'Pork Green Chili']) assert.equal(problem(t), 'spoon', t);
  assert.equal(problem('Tuscan White Beans', ['Soup']), 'spoon');
  assert.equal(problem('Creamy Tortellini', [], 'Ladle into warm bowls and serve.'), 'spoon');
  for (const t of ['Spicy Chicken Tacos', 'Buffalo Chicken Wraps', 'Jalapeño Popper Chicken']) assert.equal(problem(t), 'spicy', t);
  assert.equal(problem('Mango chicken', [], 'Cook.', [ing('habanero pepper', 1)]), 'spicy');
  for (const t of ['Chili-Lime Chicken', 'Sweet Chili Salmon', 'Turkey Meatballs', 'Not Spicy Beef Tacos', 'Sheet Pan Chicken Fajitas', 'Chili Mac', 'Green Chile Chicken Enchiladas', 'Serrano Ham Pizza']) assert.equal(problem(t), null, t);
  // Cream-of-something soup as an ingredient is fine
  assert.equal(problem('Chicken and Rice Casserole', [], 'Stir in the soup and bake.', [ing('cream of chicken soup', 1, 'can')]), null);
  const base = { avoid: [], diets: [], maxMinutes: null, missing: [] };
  const soup = cand('Lentil Soup', [ing('lentils', 1, 'cup')]).recipe;
  assert.equal(ruleChecker({ ...base, kidFriendly: true })(soup, 30), 'kid');
  assert.equal(ruleChecker({ ...base, kidFriendly: false })(soup, 30), null);
});
