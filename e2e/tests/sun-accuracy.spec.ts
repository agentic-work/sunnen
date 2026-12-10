import { test, expect } from '@playwright/test';
import { openApp, freeze, readDeg, noaaSun, DENVER, NATIVE } from './helpers';

const T = '2026-06-21T18:00:00Z';
const NOON = '2026-06-21T19:00:00Z';

async function reference(page: import('@playwright/test').Page, iso: string) {
  const ms = Date.parse(iso);
  if (NATIVE) {
    return page.evaluate(({ lat, lon, ms }) => (window as any).go.main.App.SunAt(lat, lon, ms),
      { lat: DENVER.lat, lon: DENVER.lon, ms });
  }
  return noaaSun(DENVER.lat, DENVER.lon, ms);
}

async function setDenverAt(page: import('@playwright/test').Page, iso: string) {
  // Location via the store (no network geocoder dependency); time via the UI:
  // start on a different day, then pick the date in date-input and the local
  // minute on time-slider (whole-minute instants are exact).
  await freeze(page, '2026-03-01T05:00:00Z', DENVER);
  const date = page.getByTestId('date-input');
  await date.fill(iso.slice(0, 10));
  await date.dispatchEvent('change');
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone: DENVER.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(iso)); // "12:00"
  const [hh, mm] = local.split(':').map(Number);
  await page.getByTestId('time-slider').evaluate((el: HTMLInputElement, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, hh * 60 + mm);
  await expect.poll(() => page.evaluate(() => (window as any).__sunnen.store.get().time.toISOString()))
    .toBe(new Date(iso).toISOString());
}

for (const iso of [T, NOON]) {
  test(`info panel matches reference sun position for Denver at ${iso}`, async ({ page }) => {
    await openApp(page);
    await setDenverAt(page, iso);
    const ref = await reference(page, iso);
    const az = page.getByTestId('info-azimuth');
    const el = page.getByTestId('info-elevation');
    // displayed with 1 decimal -> allow 0.1° + rounding 0.05°
    await expect.poll(async () => Math.abs((await readDeg(az)) - ref.azimuth)).toBeLessThanOrEqual(0.15);
    await expect.poll(async () => Math.abs((await readDeg(el)) - ref.elevation)).toBeLessThanOrEqual(0.15);
  });
}

// The reference itself, pinned to JPL Horizons (scripts/accuracy/testdata/
// horizons_denver_hourly_refracted.txt): 18:00Z az 136.699 el 69.116,
// 19:00Z az 178.496 el 73.697.
test('noaaSun reference matches JPL Horizons for Denver', () => {
  const a = noaaSun(DENVER.lat, DENVER.lon, Date.parse(T));
  expect(Math.abs(a.azimuth - 136.699)).toBeLessThan(0.05);
  expect(Math.abs(a.elevation - 69.116)).toBeLessThan(0.05);
  const b = noaaSun(DENVER.lat, DENVER.lon, Date.parse(NOON));
  expect(Math.abs(b.azimuth - 178.496)).toBeLessThan(0.05);
  expect(Math.abs(b.elevation - 73.697)).toBeLessThan(0.05);
});

test('Denver June solstice solar noon elevation ≈ 73°', async ({ page }) => {
  await openApp(page);
  await setDenverAt(page, NOON);
  // 90 - 39.74 + 23.44 = 73.7° (geometric); refraction adds ~0.005°.
  await expect.poll(async () => readDeg(page.getByTestId('info-elevation'))).toBeGreaterThan(73.0);
  expect(await readDeg(page.getByTestId('info-elevation'))).toBeLessThan(74.2);
  // Independent check of the reference itself.
  expect(noaaSun(DENVER.lat, DENVER.lon, Date.parse(NOON)).elevation).toBeCloseTo(73.6, 0);
});
