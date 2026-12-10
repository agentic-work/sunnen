import { test, expect, type Page, type Locator } from '@playwright/test';

export const NATIVE = process.env.E2E_NATIVE === '1';

export const DENVER = { lat: 39.7392, lon: -104.9903, name: 'Denver, Colorado', timeZone: 'America/Denver' };
export const TROMSO = { lat: 69.6492, lon: 18.9553, name: 'Tromsø', timeZone: 'Europe/Oslo' };

/** Console noise that is not an app failure: missing map tiles / network glitches. */
const IGNORED = [
  /Failed to load resource.*(404|net::ERR)/i,
  /AJAXError/i,
  /\b404\b/,
  /tile/i,
  /favicon/i,
];

export interface Session { errors: string[] }

/** Open the app, record console errors, and wait for the store + map style. */
export async function openApp(page: Page): Promise<Session> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = `${m.text()} @ ${m.location()?.url ?? ''}`;
    if (!IGNORED.some((re) => re.test(text))) errors.push(text);
  });
  page.on('pageerror', (e) => {
    // Wails' own injected dev runtime (/wails/ipc.js, a Svelte overlay) throws
    // "Cannot read properties of null (reading 'nodes')" in a plain browser.
    // That is framework code, not Sunnen's; anything else is a real failure.
    if (/\/wails\/ipc\.js/.test(e.stack ?? '')) return;
    errors.push(`pageerror: ${e.message}`);
  });
  // `wails dev` / Vite can full-reload the page when sources change mid-run,
  // which resets the store. Flag it so such a failure is not misread as an app bug.
  let navs = 0;
  page.on('framenavigated', (f) => {
    if (f !== page.mainFrame() || ++navs <= 1) return;
    test.info().annotations.push({ type: 'page-reload', description: `main frame reloaded (${navs - 1}x) during the test` });
    console.warn(`[e2e] page reloaded mid-test in "${test.info().title}"`);
  });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__sunnen?.store, null, { timeout: 30_000 });
  await waitMapIdle(page);
  return { errors };
}

/** Wait until MapLibre's style is loaded and the map is idle (tiles may still trickle). */
export async function waitMapIdle(page: Page, timeout = 30_000) {
  await page.waitForFunction(() => {
    const m = (window as any).__sunnen?.view?.map;
    return !!m && m.isStyleLoaded() && m.loaded();
  }, null, { timeout }).catch(() => { /* tiles may never fully settle offline; callers assert what they need */ });
}

/** Freeze the simulated clock at an instant (and optionally a location). */
export async function freeze(page: Page, iso: string, location?: typeof DENVER) {
  await page.evaluate(({ iso, location }) => {
    const { store } = (window as any).__sunnen;
    store.set({ live: false, playing: false, time: new Date(iso), ...(location ? { location } : {}) });
  }, { iso, location });
}

/** Parse "123.4°" -> 123.4. */
export function parseDeg(text: string | null): number {
  const m = /(-?\d+(?:\.\d+)?)\s*°/.exec(text ?? '');
  return m ? Number(m[1]) : NaN;
}

export async function readDeg(loc: Locator): Promise<number> {
  return parseDeg(await loc.textContent());
}

/** Wait until a degree readout parses to a number close to `want`. */
export async function expectDegNear(loc: Locator, want: number, tol: number) {
  await expect.poll(async () => readDeg(loc), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(want - tol);
  await expect.poll(async () => readDeg(loc), { timeout: 15_000 })
    .toBeLessThanOrEqual(want + tol);
}

/**
 * Pixel statistics of an element via a real screenshot (WebGL canvases are not
 * readable through toDataURL without preserveDrawingBuffer).
 */
export async function pixelStats(page: Page, loc: Locator) {
  const png = (await loc.screenshot()).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const colors = new Set<number>();
    let sum = 0, sum2 = 0, n = 0;
    const step = 4 * 37; // sample ~every 37th pixel
    for (let i = 0; i < d.length; i += step) {
      const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += lum; sum2 += lum * lum; n++;
      colors.add(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
    }
    const mean = sum / n;
    return { width: c.width, height: c.height, distinctColors: colors.size, mean, std: Math.sqrt(sum2 / n - mean * mean) };
  }, png);
}

/**
 * Independent NOAA solar position (Spencer/NOAA spreadsheet formulation) used as
 * the browser-mode reference. Returns azimuth (deg from N, clockwise) and
 * refraction-corrected elevation.
 */
export function noaaSun(lat: number, lon: number, unixMs: number) {
  const rad = Math.PI / 180;
  const jd = unixMs / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * rad) * (1.914602 - T * (0.004817 + 0.000014 * T))
    + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * rad) * 0.000289;
  const trueLon = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const appLon = trueLon - 0.00569 - 0.00478 * Math.sin(omega * rad);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * rad);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(appLon * rad)) / rad;
  const y = Math.tan((eps / 2) * rad) ** 2;
  const eot = 4 / rad * (y * Math.sin(2 * L0 * rad) - 2 * e * Math.sin(M * rad)
    + 4 * e * y * Math.sin(M * rad) * Math.cos(2 * L0 * rad)
    - 0.5 * y * y * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad));
  const minutesUtc = ((unixMs % 86400000) + 86400000) % 86400000 / 60000;
  const tst = ((minutesUtc + eot + 4 * lon) % 1440 + 1440) % 1440;
  let ha = tst / 4 - 180;
  if (ha < -180) ha += 360;
  const cosZ = Math.sin(lat * rad) * Math.sin(decl * rad) + Math.cos(lat * rad) * Math.cos(decl * rad) * Math.cos(ha * rad);
  const zen = Math.acos(Math.min(1, Math.max(-1, cosZ))) / rad;
  const el0 = 90 - zen;
  let refr = 0;
  if (el0 <= 85) {
    const te = Math.tan(el0 * rad);
    if (el0 > 5) refr = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
    else if (el0 > -0.575) refr = 1735 + el0 * (-518.2 + el0 * (103.4 + el0 * (-12.79 + el0 * 0.711)));
    else refr = -20.772 / te;
    refr /= 3600;
  }
  const azDen = Math.cos(lat * rad) * Math.sin(zen * rad);
  let az: number;
  if (Math.abs(azDen) > 1e-3) {
    const c = ((Math.sin(lat * rad) * Math.cos(zen * rad)) - Math.sin(decl * rad)) / azDen;
    const a = 180 - Math.acos(Math.min(1, Math.max(-1, c))) / rad;
    az = ha > 0 ? (360 - a) % 360 : (a + 360) % 360;
  } else az = lat > 0 ? 180 : 0;
  return { azimuth: az, elevation: el0 + refr, declination: decl };
}

/** All style layer ids whose id matches `re`. */
export async function layerIds(page: Page, re: RegExp): Promise<string[]> {
  const ids: string[] = await page.evaluate(() =>
    ((window as any).__sunnen.view.map.getStyle()?.layers ?? []).map((l: any) => l.id));
  return ids.filter((id) => re.test(id));
}

/** id -> effective visibility ('visible' | 'none' | 'absent') for every style layer. */
export async function layerVisibility(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const m = (window as any).__sunnen.view.map;
    const out: Record<string, string> = {};
    for (const l of m.getStyle()?.layers ?? []) out[l.id] = m.getLayoutProperty(l.id, 'visibility') ?? 'visible';
    return out;
  });
}
