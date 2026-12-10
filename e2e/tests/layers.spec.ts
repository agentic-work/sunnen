import { test, expect } from '@playwright/test';
import { openApp, layerIds, layerVisibility, waitMapIdle } from './helpers';

const NIGHT = /night|twilight|terminator/i;

test('layer-night toggles the night/twilight layers', async ({ page }) => {
  await openApp(page);
  const ids = await layerIds(page, NIGHT);
  expect(ids.length, 'night layers present in style').toBeGreaterThan(0);
  const toggle = page.getByTestId('layer-night');
  await expect(toggle).toBeChecked();

  await toggle.click();
  expect(await page.evaluate(() => (window as any).__sunnen.store.get().showNight)).toBe(false);
  await expect.poll(async () => {
    const vis = await layerVisibility(page);
    return (await layerIds(page, NIGHT)).every((id) => vis[id] === 'none');
  }).toBe(true);

  await toggle.click();
  await expect.poll(async () => {
    const vis = await layerVisibility(page);
    const now = await layerIds(page, NIGHT);
    return now.length > 0 && now.every((id) => vis[id] === 'visible');
  }).toBe(true);
});

test('basemap-select switches basemap layer visibility', async ({ page }) => {
  await openApp(page);
  const sel = page.getByTestId('basemap-select');
  const snapshots: Record<string, string[]> = {};
  for (const b of ['satellite', 'dark', 'streets', 'hybrid']) {
    await sel.selectOption(b);
    expect(await page.evaluate(() => (window as any).__sunnen.store.get().basemap)).toBe(b);
    await page.waitForTimeout(800);
    await waitMapIdle(page, 10_000);
    const vis = await layerVisibility(page);
    snapshots[b] = Object.entries(vis).filter(([id, v]) => v === 'visible' && !NIGHT.test(id)).map(([id]) => id).sort();
  }
  // Each basemap must produce a different set of visible base layers.
  const sigs = new Set(Object.values(snapshots).map((x) => x.join(',')));
  expect(sigs.size, JSON.stringify(snapshots, null, 1)).toBe(4);
});

test('layer-globe toggles globe/mercator projection', async ({ page }) => {
  await openApp(page);
  const proj = () => page.evaluate(() => {
    const m = (window as any).__sunnen.view.map;
    const p = m.getProjection?.() ?? m.style?.projection ?? m.getStyle()?.projection;
    return (p?.type ?? p?.name ?? String(p)) as string;
  });
  const toggle = page.getByTestId('layer-globe');
  await expect(toggle).toBeChecked();
  await expect.poll(proj).toBe('globe');
  await toggle.click();
  await expect.poll(proj).toBe('mercator');
  await toggle.click();
  await expect.poll(proj).toBe('globe');
});
