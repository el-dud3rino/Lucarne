import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, Browser } from 'playwright';
import { startTestServer, TestServerInstance } from './testServer.js';

test('Smart plan: rules -> review -> swap -> dinners and groceries saved (wall and phone)', async () => {
  let server: TestServerInstance | null = null;
  let browser: Browser | null = null;
  try {
    server = await startTestServer(4094);
    const post = (url: string, body: unknown) =>
      fetch(server!.url + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const recipe = (title: string, ings: Array<[string, number]>) =>
      post('/api/meals/recipes', {
        title: `Zebra ${title}`, servings: 4, prepMinutes: 10, cookMinutes: 10, tags: ['Dinner'], instructions: ['Cook'],
        ingredients: ings.map(([name, quantity]) => ({ name, quantity, unit: '', notes: '', category: 'Other' })),
      });
    // The starter data plans some dinners; begin with an empty week.
    for (const e of (await (await fetch(`${server.url}/api/meals/plan`)).json()) as any[]) {
      await fetch(`${server.url}/api/meals/plan/${e.id}`, { method: 'DELETE' });
    }
    await recipe('fried rice', [['eggs', 4], ['bell pepper', 1]]);
    await recipe('frittata', [['eggs', 8], ['zucchini', 1]]);
    await recipe('sandwich', [['egg', 1], ['cucumber', 1]]);

    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(server.url, { waitUntil: 'networkidle' });
    await page.locator('aside button', { hasText: 'Meals' }).click();
    await page.getByRole('button', { name: 'Plan my week' }).click();
    const sheet = page.locator('[data-testid="smart-plan"]');
    // Keep two nights, match only this test's recipes, no internet.
    const nights = sheet.locator('button[aria-pressed="true"][aria-label*=" "]');
    await sheet.getByRole('button', { name: /^Build 7/ }).waitFor();
    for (let i = 0; i < 5; i++) await nights.last().click();
    await sheet.getByLabel('What sounds good?').fill('zebra');
    await sheet.getByLabel(/Find new recipes online/).uncheck();
    // Missing equipment can't also be favored
    await sheet.getByRole('button', { name: 'Air fryer', exact: true }).click();
    await sheet.getByRole('button', { name: 'No Air fryer' }).click();
    assert.equal(await sheet.getByRole('button', { name: 'Air fryer', exact: true }).count(), 0);
    await sheet.getByRole('button', { name: /^High protein/ }).click();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rules-wall.png` });
    await sheet.getByRole('button', { name: 'Build 2 dinners' }).click();

    await sheet.locator('[data-testid="plan-dinner"]').first().waitFor();
    assert.equal(await sheet.locator('[data-testid="plan-dinner"]').count(), 2);
    assert.match(await sheet.locator('[data-testid="plan-dinner"]').first().innerText(), /protein not listed/);
    assert.match(await sheet.locator('[data-testid="review-complete"]').innerText(), /Eggs · 1 dozen/);
    assert.match(await sheet.locator('[data-testid="plan-verdict"]').innerText(), /No fresh leftovers/);

    // Swapping in the 1-egg dinner re-checks straight away
    await sheet.getByRole('button', { name: 'Swap Zebra frittata' }).click();
    await sheet.getByRole('button', { name: /^Zebra sandwich/ }).click();
    assert.match(await sheet.locator('[data-testid="review-leftover"]').innerText(), /7 eggs left/);
    await sheet.getByRole('button', { name: 'Swap Zebra sandwich' }).click();
    await sheet.getByRole('button', { name: /^Zebra frittata/ }).click();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/review-wall.png` });

    // Same review on a phone: no sideways overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await sheet.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, `sheet overflows by ${overflow}px on a phone`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/review-phone.png` });
    await page.setViewportSize({ width: 1920, height: 1080 });

    await sheet.getByRole('button', { name: /^Save \+ add/ }).click();
    await sheet.getByText(/Planned 2 dinners/).waitFor();
    const plan = (await (await fetch(`${server.url}/api/meals/plan`)).json()) as any[];
    assert.equal(plan.filter((p) => p.slot === 'dinner' && /^Zebra/.test(p.recipe?.title)).length, 2);
    const lists = JSON.stringify(await (await fetch(`${server.url}/api/lists/list-groceries/items`)).json());
    assert.match(lists, /"text":"Eggs","quantity":"[^"]*dozen/);

    // Recipes from the web offer their link for MyFitnessPal's importer
    await post('/api/meals/recipes', {
      title: 'Zebra link stew', servings: 6, sourceUrl: 'https://blog.test/stew', instructions: ['Cook'], ingredients: [],
      nutrition: { calories: 370, proteinG: 37, carbsG: 10, fatG: 8 },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('nav.md\\:hidden button', { hasText: 'Meals' }).click();
    await page.getByRole('button', { name: /^Recipes \(/ }).click();
    await page.getByText('Zebra link stew').first().click();
    const log = page.locator('[data-testid="macro-log"]');
    await log.scrollIntoViewIfNeeded();
    assert.match(await log.innerText(), /370 cal · 37 g protein[\s\S]*6 servings/);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mfp-phone.png` });
    await log.getByRole('button', { name: 'Copy link for MyFitnessPal' }).click();
    await log.getByRole('button', { name: 'Copied' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://blog.test/stew');
  } finally {
    await browser?.close();
    await server?.stop();
  }
});
