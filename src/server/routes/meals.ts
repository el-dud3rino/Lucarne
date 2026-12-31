import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db, runTransaction } from '../db/connection.js';
import { broadcastInvalidate } from '../sse.js';
import {
  extractRecipeFromUrl,
  importMealsSeedJson,
  cacheRecipeImages,
  cacheRemoteImageLocally,
  searchOrGenerateMealsWithGemini,
} from '../services/recipes.js';
import { classifyGroceryItem } from '../../shared/groceryClassifier.js';
import { normalizeNutrition } from '../../shared/nutrition.js';
import { rememberedAisle } from '../services/aisles.js';
import { planDinners } from '../services/mealPlanner.js';
import { buildSmartPlan, normalizeParams } from '../services/smartPlanner.js';

function saveNutrition(recipeId: string, raw: unknown): void {
  const n = normalizeNutrition(raw);
  if (n) db.prepare('UPDATE recipes SET nutrition_json = ? WHERE id = ?').run(JSON.stringify(n), recipeId);
}
import {
  aggregateIngredients,
  normalizeIngredientName,
  mergeQuantities,
} from '../../shared/ingredientAggregator.js';
import type { MealPlanEntry, Recipe, RecipeIngredient } from '../../shared/types.js';

export const mealsRouter = new Hono();

function mapRecipeRow(row: Record<string, unknown>): Recipe {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description || ''),
    imageUrl: row.image_url ? String(row.image_url) : null,
    sourceUrl: row.source_url ? String(row.source_url) : null,
    prepMinutes: row.prep_minutes !== null ? Number(row.prep_minutes) : null,
    cookMinutes: row.cook_minutes !== null ? Number(row.cook_minutes) : null,
    servings: row.servings !== null ? Number(row.servings) : null,
    tags: JSON.parse(String(row.tags_json || '[]')),
    ingredients: JSON.parse(String(row.ingredients_json || '[]')),
    instructions: JSON.parse(String(row.instructions_json || '[]')),
    favorite: Boolean(row.favorite),
    createdAt: String(row.created_at),
    nutrition: (() => {
      try {
        return row.nutrition_json ? normalizeNutrition(JSON.parse(String(row.nutrition_json))) : null;
      } catch {
        return null;
      }
    })(),
  };
}

mealsRouter.get('/recipes', (c) => {
  const q = (c.req.query('q') || '').trim().toLowerCase();
  const rows = db
    .prepare('SELECT * FROM recipes ORDER BY favorite DESC, title ASC')
    .all() as Record<string, unknown>[];
  let recipes = rows.map(mapRecipeRow);
  if (q) {
    recipes = recipes.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q)) ||
        r.ingredients.some((i) => i.name.toLowerCase().includes(q))
    );
  }
  return c.json(recipes);
});

/** Adds a recipe to the Recipe Box and returns its id. */
async function insertRecipe(body: Partial<Recipe>): Promise<string> {
  const id = crypto.randomUUID();
  // Recipes saved from meal search carry the site's photo link: keep a local copy (works offline, never expires).
  const imageUrl =
    typeof body.imageUrl === 'string' && body.imageUrl.startsWith('http')
      ? await cacheRemoteImageLocally(body.imageUrl)
      : body.imageUrl || null;

  db.prepare(
    `INSERT INTO recipes (
      id, title, description, image_url, source_url, prep_minutes, cook_minutes, servings,
      tags_json, ingredients_json, instructions_json, favorite, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    (body.title || 'Untitled Recipe').trim(),
    body.description || '',
    imageUrl,
    body.sourceUrl || null,
    body.prepMinutes ?? null,
    body.cookMinutes ?? null,
    body.servings ?? 4,
    JSON.stringify(body.tags || []),
    JSON.stringify(body.ingredients || []),
    JSON.stringify(body.instructions || []),
    body.favorite ? 1 : 0,
    new Date().toISOString()
  );
  saveNutrition(id, body.nutrition);
  return id;
}

mealsRouter.post('/recipes', async (c) => {
  const id = await insertRecipe(await c.req.json<Partial<Recipe>>());
  broadcastInvalidate(['recipes']);
  const created = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  return c.json(mapRecipeRow(created), 201);
});

mealsRouter.put('/recipes/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<Partial<Recipe>>();
  const existing = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return c.json({ error: 'Not found' }, 404);

  const cur = mapRecipeRow(existing);
  db.prepare(
    `UPDATE recipes
     SET title = ?, description = ?, image_url = ?, source_url = ?, prep_minutes = ?, cook_minutes = ?,
         servings = ?, tags_json = ?, ingredients_json = ?, instructions_json = ?, favorite = ?
     WHERE id = ?`
  ).run(
    (body.title ?? cur.title).trim(),
    body.description ?? cur.description,
    body.imageUrl !== undefined ? body.imageUrl : cur.imageUrl,
    body.sourceUrl !== undefined ? body.sourceUrl : cur.sourceUrl,
    body.prepMinutes !== undefined ? body.prepMinutes : cur.prepMinutes,
    body.cookMinutes !== undefined ? body.cookMinutes : cur.cookMinutes,
    body.servings !== undefined ? body.servings : cur.servings,
    JSON.stringify(body.tags ?? cur.tags),
    JSON.stringify(body.ingredients ?? cur.ingredients),
    JSON.stringify(body.instructions ?? cur.instructions),
    (body.favorite !== undefined ? body.favorite : cur.favorite) ? 1 : 0,
    id
  );

  broadcastInvalidate(['recipes', 'meals']);
  const updated = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  return c.json(mapRecipeRow(updated));
});

mealsRouter.delete('/recipes/:id', (c) => {
  const id = c.req.param('id');
  db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
  broadcastInvalidate(['recipes', 'meals']);
  return c.json({ ok: true });
});

mealsRouter.post('/recipes/import-url', async (c) => {
  const { url } = await c.req.json<{ url: string }>();
  if (!url?.trim()) return c.json({ error: 'URL is required' }, 400);
  try {
    const extracted = await extractRecipeFromUrl(url.trim());
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO recipes (
        id, title, description, image_url, source_url, prep_minutes, cook_minutes, servings,
        tags_json, ingredients_json, instructions_json, favorite, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      id,
      extracted.title,
      extracted.description,
      extracted.imageUrl,
      extracted.sourceUrl,
      extracted.prepMinutes,
      extracted.cookMinutes,
      extracted.servings,
      JSON.stringify(extracted.tags),
      JSON.stringify(extracted.ingredients),
      JSON.stringify(extracted.instructions),
      nowIso
    );
    saveNutrition(id, extracted.nutrition);
    broadcastInvalidate(['recipes']);
    const created = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    return c.json(mapRecipeRow(created), 201);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Failed to extract recipe' },
      400
    );
  }
});

mealsRouter.post('/recipes/search-ai', async (c) => {
  const { query } = await c.req.json<{ query: string }>();
  if (!query?.trim()) return c.json({ error: 'Search query required' }, 400);
  try {
    const suggestions = await searchOrGenerateMealsWithGemini(query.trim());
    return c.json(suggestions);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'AI search failed' },
      400
    );
  }
});

mealsRouter.post('/recipes/import-json', async (c) => {
  try {
    const payload = await c.req.json();
    const result = importMealsSeedJson(payload);
    broadcastInvalidate(['recipes']);
    // Save photos locally (like URL import) so they keep working offline and never expire.
    const imagesCached = await cacheRecipeImages(result.imageIds);
    return c.json({ ...result, imagesCached });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Invalid JSON payload' },
      400
    );
  }
});

mealsRouter.get('/plan', (c) => {
  const start = c.req.query('start');
  const end = c.req.query('end');

  let rows: Record<string, unknown>[];
  if (start && end) {
    rows = db
      .prepare('SELECT * FROM meal_plans WHERE date_str >= ? AND date_str <= ? ORDER BY date_str ASC')
      .all(start, end) as Record<string, unknown>[];
  } else {
    rows = db.prepare('SELECT * FROM meal_plans ORDER BY date_str ASC').all() as Record<
      string,
      unknown
    >[];
  }

  const recipeStmt = db.prepare('SELECT * FROM recipes WHERE id = ?');
  const entries: MealPlanEntry[] = rows.map((row) => {
    const recRow = row.recipe_id
      ? (recipeStmt.get(String(row.recipe_id)) as Record<string, unknown> | undefined)
      : undefined;
    return {
      id: String(row.id),
      dateStr: String(row.date_str),
      slot: row.slot as MealPlanEntry['slot'],
      recipeId: row.recipe_id ? String(row.recipe_id) : null,
      customTitle: String(row.custom_title || ''),
      notes: String(row.notes || ''),
      recipe: recRow ? mapRecipeRow(recRow) : null,
    };
  });

  return c.json(entries);
});

mealsRouter.post('/plan', async (c) => {
  const body = await c.req.json<{
    dateStr: string;
    slot: MealPlanEntry['slot'];
    recipeId?: string | null;
    customTitle?: string;
    notes?: string;
  }>();

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO meal_plans (id, date_str, slot, recipe_id, custom_title, notes)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(date_str, slot) DO UPDATE SET
       recipe_id = excluded.recipe_id,
       custom_title = excluded.custom_title,
       notes = excluded.notes`
  ).run(
    id,
    body.dateStr,
    body.slot || 'dinner',
    body.recipeId || null,
    (body.customTitle || '').trim(),
    (body.notes || '').trim()
  );

  broadcastInvalidate(['meals']);
  return c.json({ ok: true });
});

mealsRouter.delete('/plan/:id', (c) => {
  const id = c.req.param('id');
  db.prepare('DELETE FROM meal_plans WHERE id = ?').run(id);
  broadcastInvalidate(['meals']);
  return c.json({ ok: true });
});

mealsRouter.post('/send-to-groceries', async (c) => {
  const body = await c.req.json<{
    listId: string;
    items: Array<RecipeIngredient & { recipeTitle?: string; mealName?: string }>;
  }>();

  const listId = body.listId || 'list-groceries';
  const rawItems = body.items || [];
  if (rawItems.length === 0) {
    return c.json({ added: 0, merged: 0, total: 0 });
  }

  // 1. Run smart ingredient aggregation across all incoming items
  const aggregated = aggregateIngredients(rawItems);

  const nowIso = new Date().toISOString();
  let addedCount = 0;
  let mergedCount = 0;

  runTransaction(() => {
    // 2. Fetch all unchecked items on the target list
    const existingRows = db
      .prepare('SELECT * FROM list_items WHERE list_id = ? AND checked = 0')
      .all(listId) as Record<string, unknown>[];

    const uncheckedMap = new Map<
      string,
      { id: string; text: string; quantity: string; recipeSourceTitle: string | null }
    >();

    for (const row of existingRows) {
      const norm = normalizeIngredientName(String(row.text));
      if (!uncheckedMap.has(norm)) {
        uncheckedMap.set(norm, {
          id: String(row.id),
          text: String(row.text),
          quantity: String(row.quantity || ''),
          recipeSourceTitle: row.recipe_source_title ? String(row.recipe_source_title) : null,
        });
      }
    }

    const insertStmt = db.prepare(
      `INSERT INTO list_items (id, list_id, text, quantity, category, checked, recipe_source_title, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
    );

    const updateStmt = db.prepare(
      `UPDATE list_items
       SET quantity = ?, recipe_source_title = ?, updated_at = ?
       WHERE id = ?`
    );

    for (const agg of aggregated) {
      const norm = normalizeIngredientName(agg.name);
      const existing = uncheckedMap.get(norm);

      if (existing) {
        // Merge quantities with existing unchecked item
        const mergedQty = mergeQuantities(existing.quantity, agg.quantity);

        // Combine contributing recipe source titles
        const sources = new Set<string>();
        if (existing.recipeSourceTitle) {
          existing.recipeSourceTitle.split(',').forEach((s) => {
            const trimmed = s.trim();
            if (trimmed) sources.add(trimmed);
          });
        }
        agg.sourceMeals.forEach((s) => {
          const trimmed = s.trim();
          if (trimmed) sources.add(trimmed);
        });
        const combinedSources = Array.from(sources).filter(Boolean).join(', ') || null;

        updateStmt.run(mergedQty, combinedSources, nowIso, existing.id);

        existing.quantity = mergedQty;
        existing.recipeSourceTitle = combinedSources;
        mergedCount++;
      } else {
        const newId = crypto.randomUUID();
        const sources = agg.sourceMeals.join(', ') || null;

        insertStmt.run(
          newId,
          listId,
          agg.name,
          agg.quantity,
          rememberedAisle(agg.name) ?? agg.category,
          sources,
          nowIso
        );

        uncheckedMap.set(norm, {
          id: newId,
          text: agg.name,
          quantity: agg.quantity,
          recipeSourceTitle: sources,
        });
        addedCount++;
      }
    }
  });

  broadcastInvalidate(['lists']);
  return c.json({
    added: addedCount,
    merged: mergedCount,
    total: addedCount + mergedCount,
  });
});

/** Suggest dinners for the empty nights in a date range, from saved recipes only (nothing is saved yet). */
mealsRouter.post('/plan-week', async (c) => {
  const body = await c.req.json<{ startDate?: string; days?: number; notes?: string }>();
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(body.startDate || '') ? body.startDate! : new Date().toLocaleDateString('en-CA');
  try {
    return c.json(await planDinners(startDate, Number(body.days) || 7, String(body.notes || '')));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not plan the week' }, 400);
  }
});

/** Save accepted suggestions as dinners (only into nights that are still empty). */
mealsRouter.post('/plan-week/apply', async (c) => {
  const { dinners } = await c.req.json<{ dinners: Array<{ dateStr: string; recipeId: string }> }>();
  if (!Array.isArray(dinners)) return c.json({ error: 'Nothing to save' }, 400);
  let saved = 0;
  runTransaction(() => {
    for (const d of dinners.slice(0, 31)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d?.dateStr)) || !db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(String(d.recipeId))) continue;
      const r = db
        .prepare(
          `INSERT INTO meal_plans (id, date_str, slot, recipe_id, custom_title, notes) VALUES (?, ?, 'dinner', ?, '', '')
           ON CONFLICT(date_str, slot) DO NOTHING`
        )
        .run(crypto.randomUUID(), d.dateStr, d.recipeId);
      saved += Number(r.changes);
    }
  });
  broadcastInvalidate(['meals']);
  return c.json({ saved });
});

/**
 * Build a plan around what the family asked for, choosing dinners that use up what they buy.
 * Returns the picks and the other recipes found (for swapping). Nothing is saved.
 */
mealsRouter.post('/smart-plan', async (c) => {
  const params = normalizeParams(await c.req.json().catch(() => null));
  if (params.dates.length === 0) return c.json({ error: 'Pick at least one night to plan.' }, 400);
  try {
    const saved = (db.prepare('SELECT * FROM recipes').all() as Record<string, unknown>[]).map(mapRecipeRow);
    return c.json(await buildSmartPlan(params, saved));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not build a plan' }, 400);
  }
});

/** Save a reviewed plan: new recipes go to the Recipe Box, dinners into nights that are still empty. */
mealsRouter.post('/smart-plan/apply', async (c) => {
  const { dinners } = await c.req.json<{
    dinners: Array<{ dateStr: string; recipeId?: string; recipe?: Partial<Recipe>; notes?: string }>;
  }>();
  if (!Array.isArray(dinners)) return c.json({ error: 'Nothing to save' }, 400);
  const taken = db.prepare("SELECT 1 FROM meal_plans WHERE date_str = ? AND slot = 'dinner'");
  const open = dinners.slice(0, 14).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d?.dateStr)) && !taken.get(d.dateStr));
  const savedDates: string[] = [];
  let newRecipes = 0;
  await Promise.all(
    open.map(async (d) => {
      let id = d.recipeId && db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(d.recipeId) ? d.recipeId : null;
      if (!id && d.recipe?.title && Array.isArray(d.recipe.ingredients)) {
        const same = d.recipe.sourceUrl
          ? (db.prepare('SELECT id FROM recipes WHERE source_url = ?').get(d.recipe.sourceUrl) as { id: string } | undefined)
          : undefined;
        if (same) id = same.id;
        else {
          id = await insertRecipe({ ...d.recipe, favorite: false });
          newRecipes++;
        }
      }
      if (!id) return;
      const r = db
        .prepare(
          `INSERT INTO meal_plans (id, date_str, slot, recipe_id, custom_title, notes) VALUES (?, ?, 'dinner', ?, '', ?)
           ON CONFLICT(date_str, slot) DO NOTHING`
        )
        .run(crypto.randomUUID(), d.dateStr, id, String(d.notes || '').slice(0, 200));
      if (Number(r.changes) > 0) savedDates.push(d.dateStr);
    })
  );
  broadcastInvalidate(['recipes', 'meals']);
  return c.json({ savedDates: savedDates.sort(), newRecipes });
});
