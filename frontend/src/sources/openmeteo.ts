// Open-Meteo adapter: forecast precipitation on a coarse grid. Open-Meteo
// serves points, not map tiles, so the app asks for a small grid of points in
// one request and draws each as a dot. Checked on 2026-12-07 against
//   https://open-meteo.com/en/docs and https://open-meteo.com/en/terms
// - /v1/forecast takes comma separated latitude and longitude lists and
//   answers with one object per point; hourly "precipitation" is the sum of
//   the preceding hour in mm; forecast_days goes up to 16.
// - Free use is non-commercial only: under 10,000 calls a day, 5,000 an hour,
//   600 a minute, and every point counts as a call. So the grid is small, it is
//   kept for three hours, and the app keeps its own count for the day.
import type { Net } from './net';
import { saneTime } from './sane';

export const OPEN_METEO_FORECAST = 'https://api.open-meteo.com/v1/forecast';
export const FORECAST_DAYS = 8;
/** Never ask for more points than this in one request. */
export const MAX_POINTS = 280;
/** The app's own ceiling, well under Open-Meteo's 10,000 a day. */
export const DAILY_POINT_BUDGET = 5000;
/** Precipitation below this (mm in the hour) is not drawn. */
export const WET_MM = 0.2;
/** Hours in an answer: the days asked for, with a day of slack. */
const MAX_HOURS = (FORECAST_DAYS + 1) * 24;
/** No hour on Earth has had more rain than this (mm); a larger value is clamped. */
const MAX_MM = 500;

export interface ViewBox { zoom: number; west: number; south: number; east: number; north: number }

export interface GridSpec {
  /** Degrees between neighbouring points. */
  step: number;
  /** One entry per point, row by row from the south-west. */
  lats: number[];
  lons: number[];
  /** Identifies the grid for caching. */
  key: string;
}

/** Finest first. */
const STEPS = [0.25, 0.5, 1, 2.5, 5, 10];
/** The widest area sampled around the middle of a view, in degrees. */
const WIDE_LON = 100;
const WIDE_LAT = 80;
const round2 = (v: number) => Math.round(v * 100) / 100;
const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** The whole world at 15 degrees: 24 x 11 points. */
function globalGrid(): GridSpec {
  const lats: number[] = [];
  const lons: number[] = [];
  for (let la = -75; la <= 75; la += 15) for (let lo = -180; lo < 180; lo += 15) { lats.push(la); lons.push(lo); }
  return { step: 15, lats, lons, key: 'global-15' };
}

/**
 * The grid for a map view. Zoomed out it is the fixed global grid. Zoomed in
 * it covers the view at the finest step that keeps it to about 10 x 8 points,
 * snapped to multiples of the step so small pans reuse the same grid.
 */
export function forecastGrid(view: ViewBox): GridSpec {
  let width = view.east - view.west;
  if (!Number.isFinite(width) || !Number.isFinite(view.north - view.south)) return globalGrid();
  if (width < 0) width += 360;
  if (!(view.zoom >= 3) || width > 360) return globalGrid();
  let west = view.west;
  let south = Math.max(-85, Math.min(85, view.south));
  let north = Math.max(-85, Math.min(85, view.north));
  // A wide view (a continent on the globe) is sampled around its middle at
  // the coarsest step, rather than falling back to the whole world at 15
  // degrees: closer dots where the user is looking, and fewer points asked for.
  if (width > WIDE_LON) { west += (width - WIDE_LON) / 2; width = WIDE_LON; }
  if (north - south > WIDE_LAT) {
    const mid = (south + north) / 2;
    south = Math.max(-85, mid - WIDE_LAT / 2);
    north = Math.min(85, mid + WIDE_LAT / 2);
  }
  const height = Math.max(0, north - south);
  const step = STEPS.find((s) => width / s <= 10 && height / s <= 8) ?? STEPS[STEPS.length - 1];
  const lat0 = Math.floor(south / step) * step;
  const lon0 = Math.floor(west / step) * step;
  const nLat = Math.min(10, Math.floor((north - lat0) / step) + 2);
  const nLon = Math.min(12, Math.floor(width / step) + 2);
  const lats: number[] = [];
  const lons: number[] = [];
  for (let i = 0; i < nLat; i++) {
    const la = round2(lat0 + i * step);
    if (la < -89 || la > 89) continue;
    for (let j = 0; j < nLon; j++) { lats.push(la); lons.push(round2(wrapLon(lon0 + j * step))); }
  }
  if (!lats.length || lats.length > MAX_POINTS) return globalGrid();
  return { step, lats, lons, key: `${step}:${round2(lat0)}:${round2(wrapLon(lon0))}:${nLat}x${nLon}` };
}

export function forecastUrl(grid: GridSpec): string {
  if (!grid.lats.length || grid.lats.length !== grid.lons.length || grid.lats.length > MAX_POINTS) throw new Error('bad forecast grid');
  return `${OPEN_METEO_FORECAST}?latitude=${grid.lats.join(',')}&longitude=${grid.lons.join(',')}`
    + `&hourly=precipitation&forecast_days=${FORECAST_DAYS}&timeformat=unixtime&timezone=GMT`;
}

export interface Forecast {
  grid: GridSpec;
  /** End of each hour, Unix ms. The value at index i is the sum for the hour that ends then. */
  times: number[];
  /** mm[point][hour] */
  mm: number[][];
}

/** Read the answer: one object per point (a single object when one point was asked for). */
export function parseForecast(doc: unknown, grid: GridSpec): Forecast {
  const list = Array.isArray(doc) ? doc : [doc];
  if ((doc as { error?: unknown } | null)?.error) {
    const reason = (doc as { reason?: unknown }).reason;
    throw new Error(`Open-Meteo refused the request${typeof reason === 'string' ? `: ${reason.slice(0, 120)}` : ''}`);
  }
  if (list.length !== grid.lats.length) throw new Error('Open-Meteo answered for a different number of points');
  let times: number[] | null = null;
  const mm: number[][] = [];
  for (const p of list as { hourly?: { time?: unknown; precipitation?: unknown } }[]) {
    const t = p?.hourly?.time;
    const v = p?.hourly?.precipitation;
    if (!Array.isArray(t) || !Array.isArray(v) || t.length !== v.length || !t.length) throw new Error('Open-Meteo sent no hourly precipitation');
    if (!times) {
      if (t.length > MAX_HOURS) throw new Error('Open-Meteo sent more hours than were asked for');
      times = (t as unknown[]).map((x) => (typeof x === 'number' ? x * 1000 : NaN));
      // forecastHour() relies on whole hours, one after the other.
      if (times.some((x, i) => !saneTime(x) || (i > 0 && x - times![i - 1] !== 3_600_000))) throw new Error('Open-Meteo sent bad times');
    } else if (t.length !== times.length) {
      throw new Error('Open-Meteo sent points with different time ranges');
    }
    mm.push((v as unknown[]).map((x) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(x, MAX_MM) : 0)));
  }
  return { grid, times: times!, mm };
}

/** The forecast hour that contains t: the index and the end of that hour. Null outside the forecast. */
export function forecastHour(fc: Forecast, t: number): { index: number; valid: number } | null {
  const first = fc.times[0];
  const last = fc.times[fc.times.length - 1];
  if (!Number.isFinite(t) || t <= first - 3_600_000 || t > last) return null;
  let index = Math.ceil((t - first) / 3_600_000);
  index = Math.max(0, Math.min(fc.times.length - 1, index));
  return { index, valid: fc.times[index] };
}

export interface DotProps { mm: number; step: number; tip: string }

/** The wet points of one forecast hour, as GeoJSON for the map's forecast-dot layer. */
export function forecastDots(fc: Forecast, index: number): GeoJSON.FeatureCollection<GeoJSON.Point, DotProps> {
  const features: GeoJSON.Feature<GeoJSON.Point, DotProps>[] = [];
  for (let p = 0; p < fc.mm.length; p++) {
    const v = fc.mm[p][index] ?? 0;
    if (v < WET_MM) continue;
    features.push({
      type: 'Feature',
      properties: { mm: Math.round(v * 10) / 10, step: fc.grid.step, tip: `Forecast: ${v.toFixed(1)} mm in this hour at this point (Open-Meteo model)` },
      geometry: { type: 'Point', coordinates: [fc.grid.lons[p], fc.grid.lats[p]] },
    });
  }
  return { type: 'FeatureCollection', features };
}

export async function fetchForecast(net: Net, grid: GridSpec): Promise<Forecast> {
  return parseForecast(await net.getJSON('openmeteo', forecastUrl(grid), { maxBytes: 4 * 1024 * 1024 }), grid);
}

// ---------------------------------------------------------------------------
// The app's own daily count of points asked for.

interface Storage { getItem(k: string): string | null; setItem(k: string, v: string): void }
export const BUDGET_KEY = 'sunnen.openmeteo.calls.v1';

export function createCallBudget(storage: Storage | null | undefined, limit = DAILY_POINT_BUDGET) {
  const day = (now: number) => new Date(now).toISOString().slice(0, 10);
  const read = (now: number): number => {
    try {
      const v = JSON.parse(storage?.getItem(BUDGET_KEY) ?? 'null') as { day?: unknown; used?: unknown } | null;
      return v && v.day === day(now) && typeof v.used === 'number' && Number.isFinite(v.used) && v.used >= 0 ? v.used : 0;
    } catch { return 0; }
  };
  let mem: { day: string; used: number } = { day: '', used: 0 };
  // Memory is the truth once this session has counted today; storage only seeds it.
  const used = (now: number) => (mem.day === day(now) ? mem.used : read(now));
  return {
    used,
    /** True if n more points fit in today's allowance. */
    allows: (n: number, now: number) => used(now) + n <= limit,
    spend(n: number, now: number) {
      mem = { day: day(now), used: used(now) + n };
      try { storage?.setItem(BUDGET_KEY, JSON.stringify(mem)); } catch { /* private mode */ }
    },
    /** Give back points whose request never reached Open-Meteo (offline, refused locally). */
    refund(n: number, now: number) {
      mem = { day: day(now), used: Math.max(0, used(now) - n) };
      try { storage?.setItem(BUDGET_KEY, JSON.stringify(mem)); } catch { /* private mode */ }
    },
    limit,
  };
}
export type CallBudget = ReturnType<typeof createCallBudget>;
