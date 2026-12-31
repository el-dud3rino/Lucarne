import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, Browser } from 'playwright';
import { startHealthMock } from '../mocks/healthMock.js';
import { startTestServer, TestServerInstance } from './testServer.js';

test('Google Health: connect in Settings, log a meal in cook mode, undo', async () => {
  const mock = await startHealthMock();
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:4096/api/google/callback';
  let server: TestServerInstance | null = null;
  let browser: Browser | null = null;
  try {
    server = await startTestServer(4096);
    await fetch(`${server.url}/api/meals/recipes`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Zebra chicken', servings: 4, instructions: ['Cook'], ingredients: [{ name: 'chicken', quantity: 1, unit: 'lb', notes: '', category: 'Other' }], nutrition: { calories: 370, proteinG: 37, carbsG: 10, fatG: 8 } }),
    });
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(server.url, { waitUntil: 'networkidle' });
    // Before anyone connects, cook mode says where to do it
    await page.locator('aside button', { hasText: 'Meals' }).click();
    await page.getByRole('button', { name: /^Recipe Box/ }).click();
    await page.getByText('Zebra chicken').first().click();
    await page.locator('[data-testid="ate-this-setup"]').waitFor();
    await page.getByRole('button', { name: 'Exit' }).click();
    await page.locator('aside button', { hasText: 'Settings' }).click();
    const section = page.locator('[data-testid="google-health-section"]');
    await section.getByRole('button', { name: 'Connect Google Health for Dad' }).click();
    await page.waitForURL(/oauth=success/);
    await page.locator('aside button', { hasText: 'Settings' }).click();
    await section.getByText('Connected · dad@example.com').waitFor();
    if (process.env.SHOTS) { await section.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/health-settings.png` }); }

    await page.locator('aside button', { hasText: 'Meals' }).click();
    await page.getByRole('button', { name: /^Recipe Box/ }).click();
    await page.getByText('Zebra chicken').first().click();
    const card = page.locator('[data-testid="ate-this"]');
    await card.getByRole('button', { name: 'More servings' }).click();
    assert.match(await card.innerText(), /555 cal · 56 g protein/);
    await card.getByRole('button', { name: 'Log to Google Health' }).click();
    await card.locator('[data-testid="macro-entry"]').waitFor();
    assert.match(await card.innerText(), /✓ Logged Dad · 1 1\/2 servings · 555 cal/);
    assert.equal(mock.points.size, 1);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/health-cook.png` });
    await card.getByRole('button', { name: 'Undo' }).click();
    await card.locator('[data-testid="macro-entry"]').waitFor({ state: 'detached' });
    assert.equal(mock.points.size, 0);
  } finally {
    await browser?.close();
    await server?.stop();
    await mock.stop();
  }
});
