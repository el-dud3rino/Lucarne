import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';

test('Smart plan: searches again for leftovers within the rules, then saves dinners and whole packages', async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-smart-'));
  const { initSchema } = await import('../../src/server/db/schema.js');
  const { db } = await import('../../src/server/db/connection.js');
  const { mealsRouter } = await import('../../src/server/routes/meals.js');
  const { buildSmartPlan, normalizeParams } = await import('../../src/server/services/smartPlanner.js');
  const { reviewCandidates } = await import('../../src/shared/mealOptimizer.js');
  initSchema();
  const app = new Hono();
  app.route('/api/meals', mealsRouter);
  const post = (url: string, body: unknown) => app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  // A pretend recipe web: each page has a title, minutes and ingredients.
  const page = (slug: string, title: string, minutes: number, items: Array<[string, number]>) => ({
    url: `https://blog.test/${slug}`,
    recipe: {
      title, description: '', imageUrl: null, sourceUrl: `https://blog.test/${slug}`, prepMinutes: 5, cookMinutes: minutes - 5, servings: 4, tags: ['Dinner'],
      ingredients: items.map(([name, quantity]) => ({ name, quantity, unit: '', notes: '', category: 'Other' as const })),
      instructions: ['Cook it'], favorite: false, site: 'blog.test', alreadySaved: false,
    },
  });
  const rice = page('rice', 'Bowl of fried rice', 20, [['eggs', 4], ['bell pepper', 1]]);
  const beans = page('beans', 'Bean bowl', 20, [['cans black beans', 2], ['avocado', 1]]);
  const frittata = page('frittata', 'Veggie egg bowl', 30, [['eggs', 8], ['zucchini', 1]]);
  const slowEggs = page('slow', 'Slow egg bowl', 120, [['eggs', 8]]);
  const fishEggs = page('fish', 'Salmon egg bowl', 20, [['eggs', 8], ['salmon fillets', 2]]);
  const queries: string[] = [];
  const all = [rice, beans, frittata, slowEggs, fishEggs];
  const source = {
    links: async (q: string) => {
      queries.push(q);
      return (q.startsWith('egg ') ? [fishEggs, slowEggs, frittata] : [rice, beans]).map((p) => ({ title: p.recipe.title, url: p.url }));
    },
    open: async (links: Array<{ url: string }>, opts: any) =>
      links.map((l) => all.find((p) => p.url === l.url)!.recipe).filter((r) => opts.accept(r)),
  };
  const params = normalizeParams({ dates: ['2027-01-04', '2027-01-05', 'junk'], people: 4, themes: ['bowl'], avoid: 'fish', maxMinutes: 45 });
  assert.deepEqual(params.dates, ['2027-01-04', '2027-01-05']);
  const plan = await buildSmartPlan(params, [], source as any);

  assert.ok(queries.includes('egg bowl'), `searched for the leftover eggs with the same theme: ${queries}`);
  const picks = plan.picks.map((p) => plan.candidates.find((c) => c.id === p.id)!);
  assert.deepEqual(picks.map((p) => p.recipe.title).sort(), ['Bowl of fried rice', 'Veggie egg bowl']);
  assert.ok(!plan.candidates.some((c) => /Slow|Salmon/.test(c.recipe.title)), 'gap-filling never breaks the rules');
  const eggs = reviewCandidates(picks, 4).find((l) => l.key === 'eggs')!;
  assert.equal(eggs.status, 'complete');

  // Kid friendly wins over asking for soup: no soup searches, no soup picked, and it says why.
  const soup = page('soup', 'Egg drop soup bowl', 20, [['eggs', 4]]);
  all.push(soup);
  queries.length = 0;
  const kidSource = { ...source, links: async (q: string) => (queries.push(q), [soup, rice, beans].map((p) => ({ title: p.recipe.title, url: p.url }))) };
  const kids = await buildSmartPlan(normalizeParams({ dates: ['2027-01-04'], themes: ['soup', 'bowl'], kidFriendly: true }), [], kidSource as any);
  assert.ok(kids.candidates.length > 0 && !kids.candidates.some((c) => /soup/i.test(c.recipe.title)));
  assert.ok(!queries.some((q) => /soup/.test(q)), queries.join());
  assert.match(kids.notes.join(' '), /"soup" was skipped/);

  // Save: a night that is already planned is left alone, and new recipes land in the Recipe Box once.
  db.prepare("INSERT INTO meal_plans (id, date_str, slot, custom_title, notes) VALUES ('x', '2027-01-05', 'dinner', 'Pizza night', '')").run();
  const dinners = plan.picks.map((p, i) => ({ dateStr: p.dateStr, recipe: picks[i].recipe, notes: 'Make 1.5×' }));
  const applied = (await (await post('/api/meals/smart-plan/apply', { dinners })).json()) as any;
  assert.deepEqual(applied, { savedDates: ['2027-01-04'], newRecipes: 1 });
  const week = (await (await app.request('/api/meals/plan?start=2027-01-04&end=2027-01-05')).json()) as any[];
  assert.equal(week[0].notes, 'Make 1.5×');
  assert.equal(week[1].customTitle, 'Pizza night');

  // Whole packages go to the grocery list and merge with what's there.
  db.prepare("INSERT OR IGNORE INTO lists (id, name, emoji, is_grocery, sort_order) VALUES ('g', 'Groceries', '🛒', 1, 0)").run();
  const items = [{ name: eggs.label, quantity: eggs.buy, unit: '', notes: '', category: eggs.category, recipeTitle: 'A, B' }];
  await post('/api/meals/send-to-groceries', { listId: 'g', items });
  await post('/api/meals/send-to-groceries', { listId: 'g', items });
  const rows = db.prepare("SELECT text, quantity, category FROM list_items WHERE list_id = 'g'").all() as any[];
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0] }, { text: 'Eggs', quantity: '2 dozen', category: 'Dairy & Eggs' });

  // Clear answers when nothing can be planned.
  assert.equal((await post('/api/meals/smart-plan', { dates: [] })).status, 400);
  const none = await post('/api/meals/smart-plan', { dates: ['2027-01-04'], avoid: ['eggs'], useWeb: false });
  assert.equal(none.status, 400);
  assert.match(((await none.json()) as any).error, /Recipe Box/);
});
