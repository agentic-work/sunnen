import { test, expect } from '@playwright/test';
import { openApp, freeze, readDeg, DENVER } from './helpers';

const storeTime = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as any).__sunnen.store.get().time.getTime() as number);

test('live mode ticks the info panel', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => (window as any).__sunnen.store.set({ live: true, playing: false }));
  const az = page.getByTestId('info-azimuth');
  const el = page.getByTestId('info-elevation');
  await expect(az).toHaveText(/\d+\.\d°/);
  const t0 = await storeTime(page);
  const sub = page.getByTestId('info-subsolar');
  await expect(sub).toHaveText(/\d+\.\d\d°/);
  // The subsolar longitude (2 decimals) moves 0.01° every ~2.4 s, so the info
  // panel must visibly change within 3 s in live mode.
  const snap = async () => `${await az.textContent()}|${await el.textContent()}|${await sub.textContent()}`;
  const before = await snap();
  await expect.poll(snap, { timeout: 3_000, intervals: [250] }).not.toBe(before);
  const t1 = await storeTime(page);
  expect(t1 - t0).toBeGreaterThan(0);
  expect(Math.abs(t1 - Date.now())).toBeLessThan(5000);
});

test('play advances time faster than real time', async ({ page }) => {
  await openApp(page);
  await freeze(page, '2026-06-21T15:00:00Z', DENVER);
  const t0 = await storeTime(page);
  await page.getByTestId('time-play').click();
  await page.waitForTimeout(2000);
  const t1 = await storeTime(page);
  const s = await page.evaluate(() => (window as any).__sunnen.store.get());
  expect(s.playing).toBe(true);
  expect(t1 - t0, 'simulated ms over 2 s real').toBeGreaterThan(20_000);
});

test('time-speed select changes playback speed', async ({ page }) => {
  await openApp(page);
  const sel = page.getByTestId('time-speed');
  const opts = await sel.locator('option').evaluateAll((o) => (o as HTMLOptionElement[]).map((x) => x.value));
  expect(opts.length).toBeGreaterThan(1);
  await sel.selectOption(opts[opts.length - 1]);
  const speed = await page.evaluate(() => (window as any).__sunnen.store.get().speed);
  expect(String(speed)).toBe(String(Number(opts[opts.length - 1])));
});

test('time slider changes the azimuth', async ({ page }) => {
  await openApp(page);
  await freeze(page, '2026-06-21T15:00:00Z', DENVER); // 09:00 MDT
  const az = page.getByTestId('info-azimuth');
  await expect(az).toHaveText(/\d+\.\d°/);
  await expect.poll(() => readDeg(az)).toBeLessThan(120);
  const before = await readDeg(az);

  const slider = page.getByTestId('time-slider');
  await slider.evaluate((el: HTMLInputElement) => {
    const min = Number(el.min || 0), max = Number(el.max || 100);
    el.value = String(Math.round(min + (max - min) * 0.75)); // ~18:00 local
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const s = await page.evaluate(() => (window as any).__sunnen.store.get());
  expect(s.live).toBe(false);
  await expect.poll(async () => Math.abs((await readDeg(az)) - before)).toBeGreaterThan(30);
});

test('date input changes the sunrise', async ({ page }) => {
  await openApp(page);
  await freeze(page, '2026-06-21T18:00:00Z', DENVER);
  const sunrise = page.getByTestId('info-sunrise');
  await expect(sunrise).toHaveText(/^\d\d:\d\d$/);
  const june = await sunrise.textContent();
  expect(june).toMatch(/^05:3\d$/); // Denver: 05:32 MDT on the solstice

  const date = page.getByTestId('date-input');
  await date.fill('2026-12-21');
  await date.dispatchEvent('change');
  await expect.poll(() => page.evaluate(() => {
    const s = (window as any).__sunnen.store.get();
    return new Intl.DateTimeFormat('en-CA', { timeZone: s.location.timeZone }).format(s.time);
  })).toBe('2026-12-21');
  await expect(sunrise).toHaveText(/^07:1\d$/); // 07:18 MST
});
