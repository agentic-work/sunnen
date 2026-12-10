// Iowa Environmental Mesonet adapter: the NEXRAD composite mosaic (5-minute,
// archived) and HRRR model reflectivity. Checked on 2026-12-07 against
//   https://mesonet.agron.iastate.edu/ogc/
// - Timestamped layer names are stable, so they go to /c/ (cached 14 days), as
//   the page asks: ridge::USCOMP-N0Q-YYYYMMDDHHMI, minute modulo 5.
// - HRRR is served on /cache/ only: hrrr::REFD-F{forecast minute, 4 digits}-
//   {run YYYYMMDDHHMI}. Forecast minutes run 0 to 1080 (18 h) in steps of 15.
// - Two tiny JSON files say what exists right now.
import type { Net } from './net';
import { saneTime } from './sane';

const IEM = 'https://mesonet.agron.iastate.edu';
export const NEXRAD_STEP_MS = 5 * 60_000;
export const NEXRAD_MAXZOOM = 10;
export const HRRR_STEP_MIN = 15;
export const HRRR_MAX_MIN = 1080;
export const HRRR_MAXZOOM = 8;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** YYYYMMDDHHMI in UTC. */
export function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}

/** The mosaic is only over the contiguous United States. */
export function inConus(lat: number, lon: number): boolean {
  return lat >= 23.5 && lat <= 50.5 && lon >= -126 && lon <= -65.5;
}

/** The mosaic frame for t: the 5-minute step it falls in, never later than the newest one. Null without one. */
export function nexradFrameTime(t: number, latest: number): number | null {
  if (!Number.isFinite(t) || !Number.isFinite(latest) || latest <= 0) return null;
  return Math.floor(Math.min(t, latest) / NEXRAD_STEP_MS) * NEXRAD_STEP_MS;
}

export function nexradTileUrl(frameMs: number): string {
  return `${IEM}/c/tile.py/1.0.0/ridge::USCOMP-N0Q-${stamp(frameMs)}/{z}/{x}/{y}.png`;
}

export const NEXRAD_META_URL = `${IEM}/data/gis/images/4326/USCOMP/n0q_0.json`;
export const HRRR_META_URL = `${IEM}/data/gis/images/4326/hrrr/refd_0000.json`;

/** {"meta": {"valid": "2026-12-07T15:20:00Z", ...}} -> Unix ms */
export function parseNexradMeta(doc: unknown): number {
  const valid = (doc as { meta?: { valid?: unknown } } | null)?.meta?.valid;
  const ms = typeof valid === 'string' ? Date.parse(valid) : NaN;
  if (!saneTime(ms)) throw new Error('IEM sent no valid time for the radar mosaic');
  return Math.floor(ms / NEXRAD_STEP_MS) * NEXRAD_STEP_MS;
}

/** {"model_init_utc": "2026-12-07T13:00:00Z", ...} -> Unix ms */
export function parseHrrrMeta(doc: unknown): number {
  const init = (doc as { model_init_utc?: unknown } | null)?.model_init_utc;
  const ms = typeof init === 'string' ? Date.parse(init) : NaN;
  if (!saneTime(ms)) throw new Error('IEM sent no run time for the HRRR forecast');
  return ms;
}

export interface HrrrFrame { minute: number; valid: number }

/** The HRRR forecast step nearest t for a run, or null when t is outside the run's 18 hours. */
export function hrrrFrame(t: number, runMs: number): HrrrFrame | null {
  if (!Number.isFinite(t) || !Number.isFinite(runMs)) return null;
  const minute = Math.round((t - runMs) / 60_000 / HRRR_STEP_MIN) * HRRR_STEP_MIN;
  if (minute < 0 || minute > HRRR_MAX_MIN) return null;
  return { minute, valid: runMs + minute * 60_000 };
}

export function hrrrTileUrl(runMs: number, minute: number): string {
  if (!Number.isInteger(minute) || minute < 0 || minute > HRRR_MAX_MIN || minute % HRRR_STEP_MIN !== 0) throw new Error('bad forecast minute');
  return `${IEM}/cache/tile.py/1.0.0/hrrr::REFD-F${pad(minute, 4)}-${stamp(runMs)}/{z}/{x}/{y}.png`;
}

export async function fetchNexradLatest(net: Net): Promise<number> {
  return parseNexradMeta(await net.getJSON('iem', NEXRAD_META_URL, { maxBytes: 16 * 1024 }));
}

export async function fetchHrrrRun(net: Net): Promise<number> {
  return parseHrrrMeta(await net.getJSON('iem', HRRR_META_URL, { maxBytes: 16 * 1024 }));
}
