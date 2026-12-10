import { test, expect } from '@playwright/test';
import { openApp, waitMapIdle } from './helpers';

test('search "Eiffel Tower" selects Paris and moves the map', async ({ page }) => {
  await openApp(page);
  const input = page.getByTestId('search-input');
  await input.click();
  await input.pressSequentially('Eiffel Tower', { delay: 30 });
  // With the default geocoder (Nominatim) nothing is sent until Enter.
  await input.press('Enter');

  const first = page.getByTestId('search-result').first();
  await expect(first).toBeVisible({ timeout: 20_000 }); // real geocoder over the network
  await first.click();

  await expect.poll(async () => page.evaluate(() => (window as any).__sunnen.store.get().location))
    .toMatchObject({ lat: expect.closeTo(48.858, 1), lon: expect.closeTo(2.294, 1) });
  const loc = await page.evaluate(() => (window as any).__sunnen.store.get().location);
  expect(Math.abs(loc.lat - 48.858)).toBeLessThan(0.01);
  expect(Math.abs(loc.lon - 2.294)).toBeLessThan(0.01);

  await expect(page.getByTestId('info-location')).toContainText(/Paris|Eiffel/i);

  // Map centre flies there (flyTo is animated).
  await expect.poll(async () => page.evaluate(() => {
    const c = (window as any).__sunnen.view.map.getCenter();
    return Math.hypot(c.lat - 48.858, c.lng - 2.294);
  }), { timeout: 20_000 }).toBeLessThan(0.05);
  await waitMapIdle(page);
});
