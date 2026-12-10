import { test, expect } from '@playwright/test';
import { openApp, pixelStats, NATIVE } from './helpers';

test('app loads: store, map canvas renders, no console errors', async ({ page }) => {
  const s = await openApp(page);

  const hasStore = await page.evaluate(() => typeof (window as any).__sunnen?.store?.get === 'function');
  expect(hasStore, 'window.__sunnen.store').toBe(true);

  const canvas = page.locator('#map canvas.maplibregl-canvas, #map canvas').first();
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box!.width).toBeGreaterThan(800);
  expect(box!.height).toBeGreaterThan(500);

  // Give imagery a moment, then require a non-blank, textured image.
  await page.waitForTimeout(3000);
  const st = await pixelStats(page, canvas);
  expect(st.distinctColors, `canvas looks blank: ${JSON.stringify(st)}`).toBeGreaterThan(50);
  expect(st.std, `canvas has no contrast: ${JSON.stringify(st)}`).toBeGreaterThan(5);

  if (NATIVE) {
    const hasGo = await page.evaluate(() => typeof (window as any).go?.main?.App?.SunAt === 'function');
    expect(hasGo, 'window.go.main.App (Wails bindings)').toBe(true);
  }

  expect(s.errors, s.errors.join('\n')).toEqual([]);
});
