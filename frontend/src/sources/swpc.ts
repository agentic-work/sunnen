// NOAA SWPC OVATION aurora adapter. Checked on 2026-12-07 against
//   https://www.spaceweather.gov/products/aurora-30-minute-forecast
//   https://services.swpc.noaa.gov/json/ovation_aurora_latest.json
// The file is a 1-degree grid, [longitude 0..359, latitude -90..90, value],
// where the value (0 to 100) is the chance of seeing aurora overhead, valid
// for "Forecast Time", 30 to 90 minutes after "Observation Time". There is no
// archive in this feed, so the oval is only drawn near that time.
import type { Net } from './net';
import { saneTime } from './sane';

export const OVATION_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
/** The oval is shown when the selected time is within this of the forecast time. */
export const AURORA_VALID_MS = 2 * 3_600_000;
/** Chance (%) below which nothing is drawn. */
export const AURORA_MIN = 5;
/** Bucket lower bounds, in percent. */
export const AURORA_LEVELS = [5, 15, 30, 50, 70] as const;

export interface AuroraGrid {
  observed: number;
  forecast: number;
  /** value[(lat + 90) * 360 + lon], lon 0..359 east, lat -90..90 */
  value: Uint8Array;
  peak: number;
}

export function parseOvation(doc: unknown): AuroraGrid {
  const d = doc as { 'Observation Time'?: unknown; 'Forecast Time'?: unknown; coordinates?: unknown } | null;
  const observed = typeof d?.['Observation Time'] === 'string' ? Date.parse(d['Observation Time']) : NaN;
  const forecast = typeof d?.['Forecast Time'] === 'string' ? Date.parse(d['Forecast Time']) : NaN;
  if (!saneTime(forecast) || !Array.isArray(d?.coordinates)) throw new Error('NOAA SWPC sent no aurora grid');
  const value = new Uint8Array(360 * 181);
  let peak = 0;
  let seen = 0;
  for (const c of d.coordinates as unknown[]) {
    if (!Array.isArray(c) || c.length < 3) continue;
    const [lon, lat, v] = c as number[];
    if (!Number.isInteger(lon) || !Number.isInteger(lat) || lon < 0 || lon > 359 || lat < -90 || lat > 90) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const x = Math.max(0, Math.min(100, Math.round(v)));
    value[(lat + 90) * 360 + lon] = x;
    if (x > peak) peak = x;
    seen++;
  }
  if (seen < 360 * 90) throw new Error('NOAA SWPC sent an incomplete aurora grid');
  return { observed: saneTime(observed) ? observed : forecast, forecast, value, peak };
}

/** True when the oval describes instant t. */
export function auroraValidAt(grid: AuroraGrid, t: number): boolean {
  return Math.abs(t - grid.forecast) <= AURORA_VALID_MS;
}

function level(v: number): number {
  let l = -1;
  for (let i = 0; i < AURORA_LEVELS.length; i++) if (v >= AURORA_LEVELS[i]) l = i;
  return l;
}

/**
 * The oval as GeoJSON: each run of neighbouring 1-degree cells on a row of
 * latitude that share a level becomes one rectangle. Cells are centred on the
 * grid points; longitudes run -180..180 and no rectangle crosses the
 * antimeridian. Rows beyond 85 degrees are left out (the map cannot draw the poles).
 */
export function auroraPolygons(grid: AuroraGrid): GeoJSON.FeatureCollection<GeoJSON.Polygon, { level: number; pct: number }> {
  const features: GeoJSON.Feature<GeoJSON.Polygon, { level: number; pct: number }>[] = [];
  for (let lat = -85; lat <= 85; lat++) {
    const row = (lat + 90) * 360;
    // Walk west to east from -180: grid longitude 180..359 then 0..179.
    let runStart = -1;
    let runLevel = -1;
    const flush = (endIdx: number) => {
      if (runLevel < 0) return;
      const w = runStart - 180 - 0.5;
      const e = endIdx - 180 - 0.5;
      const west = Math.max(-180, w);
      const east = Math.min(180, e);
      features.push({
        type: 'Feature',
        properties: { level: runLevel, pct: AURORA_LEVELS[runLevel] },
        geometry: { type: 'Polygon', coordinates: [[[west, lat - 0.5], [east, lat - 0.5], [east, lat + 0.5], [west, lat + 0.5], [west, lat - 0.5]]] },
      });
    };
    for (let i = 0; i < 360; i++) {
      const lon = (i + 180) % 360;
      const l = level(grid.value[row + lon]);
      if (l !== runLevel) {
        flush(i);
        runStart = i;
        runLevel = l;
      }
    }
    flush(360);
    // The cell centred on -180 also covers the last half degree before +180.
    const edge = level(grid.value[row + 180]);
    if (edge >= 0) {
      features.push({
        type: 'Feature',
        properties: { level: edge, pct: AURORA_LEVELS[edge] },
        geometry: { type: 'Polygon', coordinates: [[[179.5, lat - 0.5], [180, lat - 0.5], [180, lat + 0.5], [179.5, lat + 0.5], [179.5, lat - 0.5]]] },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

export async function fetchAurora(net: Net): Promise<AuroraGrid> {
  return parseOvation(await net.getJSON('swpc', OVATION_URL, { maxBytes: 3 * 1024 * 1024 }));
}
