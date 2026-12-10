import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import { openApp, freeze, waitMapIdle, pixelStats, DENVER } from './helpers';

const DIR = path.join(__dirname, '..', 'artifacts', 'screens');
fs.mkdirSync(DIR, { recursive: true });

test('visual: global live view', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => (window as any).__sunnen.view.map.jumpTo({ center: [0, 20], zoom: 1.6, pitch: 0, bearing: 0 }));
  await page.waitForTimeout(3000);
  await waitMapIdle(page);
  await page.screenshot({ path: path.join(DIR, '01-global-live.png'), fullPage: true });
  const st = await pixelStats(page, page.locator('#map'));
  expect(st.distinctColors).toBeGreaterThan(50);
});

test('visual: Rockies at sunset, 3D pitch', async ({ page }) => {
  await openApp(page);
  // Sunset in Denver on 2026-06-21 is ~02:32Z on the 22nd; frame just before it.
  await freeze(page, '2026-06-22T02:15:00Z', DENVER);
  await page.evaluate(() => (window as any).__sunnen.store.set({ show3D: true }));
  await page.evaluate(() => (window as any).__sunnen.view.map.jumpTo({
    center: [-105.6, 40.3], zoom: 10.5, pitch: 70, bearing: 250,
  }));
  await page.waitForTimeout(5000);
  await waitMapIdle(page, 45_000);
  await page.screenshot({ path: path.join(DIR, '02-rockies-sunset-3d.png'), fullPage: true });
  expect(await page.evaluate(() => (window as any).__sunnen.view.map.getPitch())).toBeGreaterThan(60);
});

test('visual: charts panel', async ({ page }) => {
  await openApp(page);
  await freeze(page, '2026-06-21T18:00:00Z', DENVER);
  for (const id of ['chart-polar', 'chart-year', 'chart-analemma']) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(DIR, '03-charts-panel.png'), fullPage: true });
  await page.locator('#sidebar').screenshot({ path: path.join(DIR, '03b-sidebar.png') });
});
