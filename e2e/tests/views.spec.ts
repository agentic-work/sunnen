import { test, expect } from '@playwright/test';
import { openApp, freeze, pixelStats } from './helpers';

const GREENWICH = { lat: 51.4779, lon: -0.0015, name: 'Greenwich, London', timeZone: 'Europe/London' };

test('Space, Sky and Split views render and stay in sync with the clock', async ({ page }) => {
  const s = await openApp(page);
  await freeze(page, '2026-10-05T16:10:00Z', GREENWICH);

  for (const view of ['space', 'sky', 'split'] as const) {
    await page.getByTestId(`view-${view}`).click();
    const canvases = page.locator('#space .ge-space-pane:not([hidden]) canvas');
    await expect(canvases).toHaveCount(view === 'split' ? 2 : 1, { timeout: 20_000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < (await canvases.count()); i++) {
      const st = await pixelStats(page, canvases.nth(i));
      expect(st.distinctColors, `${view} pane ${i} looks blank: ${JSON.stringify(st)}`).toBeGreaterThan(20);
    }
  }

  // Each space scale renders.
  await page.getByTestId('view-space').click();
  for (const scale of ['orbit', 'galaxy', 'earth'] as const) {
    await page.getByTestId(`space-scale-${scale}`).click();
    await page.waitForTimeout(1000);
    const st = await pixelStats(page, page.locator('#space .ge-space-pane--space canvas'));
    expect(st.distinctColors, `${scale} looks blank`).toBeGreaterThan(20);
  }

  // The frame toggle flips between the solar and the sidereal day.
  const frame = page.getByTestId('space-frame');
  await expect(frame).toContainText('24 h');
  await frame.click();
  await expect(frame).toContainText('23 h 56 m');

  // Dragging Earth spins it and moves the clock forward.
  const t0 = await page.evaluate(() => (window as any).__sunnen.store.get().time.getTime());
  const box = (await page.locator('#space .ge-space-pane--space canvas').boundingBox())!;
  const cx = box.x + box.width / 2 - 196, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 120, cy, { steps: 8 });
  await page.mouse.up();
  const t1 = await page.evaluate(() => (window as any).__sunnen.store.get().time.getTime());
  expect(t1 - t0, 'drag right should move time forward').toBeGreaterThan(10 * 60_000);

  // Seasons bar: dragging to late June puts the north toward the Sun; constellations toggle.
  const track = page.locator('[data-testid="seasons-bar"] .ge-seasons-track');
  const tb = (await track.boundingBox())!;
  await page.mouse.click(tb.x + tb.width * (172 / 365), tb.y + tb.height / 2);
  await expect(page.getByTestId('seasons-lean')).toContainText('North leans toward the Sun by 23.');
  const cbtn = page.getByTestId('space-constellations');
  const before = await cbtn.textContent();
  await cbtn.click();
  await expect(cbtn).not.toHaveText(before ?? '');
  await cbtn.click();

  // The "Earth in motion" cross-check agrees to well under an arcminute.
  const diff = await page.getByTestId('motion-model-diff').textContent();
  expect(parseFloat(diff ?? 'NaN')).toBeLessThan(60);

  expect(s.errors, s.errors.join('\n')).toEqual([]);
});
