import { test, expect } from '@playwright/test';
import { openApp, freeze, TROMSO } from './helpers';

test('Tromsø on Dec 21 shows polar night', async ({ page }) => {
  await openApp(page);
  await freeze(page, '2026-12-21T11:00:00Z', TROMSO);
  await expect(page.getByTestId('info-location')).toContainText('Troms');
  await expect(page.getByTestId('info-sunrise')).toHaveText(/—|polar night/i);
  await expect(page.getByTestId('info-sunset')).toHaveText(/—|polar night/i);
  await expect(page.getByTestId('info-daylength')).toContainText(/polar night|0h 00m/i);
});
