// RainViewer adapter: the worldwide radar mosaic for the last two hours.
// Checked on 2026-12-07 against https://www.rainviewer.com/api/weather-maps-api.html
// and https://www.rainviewer.com/api/transition-faq.html:
// - Since 1 January 2026 there are no future (nowcast) or satellite frames, one
//   colour scheme ("Universal Blue", id 2), zoom 7 at most, and 100 requests
//   per IP per minute. Personal and educational use only; credit required.
// - Tiles: {host}{path}/{size}/{z}/{x}/{y}/{color}/{smooth}_{snow}.png
import type { Net } from './net';
import { saneTime } from './sane';

export const RAINVIEWER_INDEX_URL = 'https://api.rainviewer.com/public/weather-maps.json';
export const RAINVIEWER_TILE_HOST = 'https://tilecache.rainviewer.com';
export const RAINVIEWER_MAXZOOM = 7;
export const RAINVIEWER_TILE_SIZE = 512;
const STEP_MS = 10 * 60_000;
/** Two hours of 10-minute frames is 13; keep a generous ceiling. */
export const MAX_FRAMES = 64;

export interface RadarFrame { time: number; path: string }
export interface RadarIndex { frames: RadarFrame[] }

/**
 * Read weather-maps.json. The tile host and every path are checked rather
 * than trusted: only the known host and plain /v2/radar/{id} paths are kept,
 * so the file cannot point the map anywhere else.
 */
export function parseRadarIndex(doc: unknown): RadarIndex {
  const d = doc as { host?: unknown; radar?: { past?: unknown } } | null;
  if (!d || d.host !== RAINVIEWER_TILE_HOST) throw new Error('RainViewer changed its tile host; update needed');
  const past = Array.isArray(d.radar?.past) ? d.radar.past : [];
  const frames: RadarFrame[] = [];
  for (const f of past as { time?: unknown; path?: unknown }[]) {
    if (typeof f?.time !== 'number' || !saneTime(f.time * 1000)) continue;
    if (typeof f.path !== 'string' || !/^\/v2\/radar\/[A-Za-z0-9_]{1,64}$/.test(f.path)) continue;
    frames.push({ time: f.time * 1000, path: f.path });
  }
  frames.sort((a, b) => a.time - b.time);
  if (!frames.length) throw new Error('RainViewer lists no radar frames');
  return { frames: frames.slice(-MAX_FRAMES) };
}

/** The frame nearest t, if t is inside the two hours RainViewer keeps (one step of slack). */
export function radarFrameFor(t: number, index: RadarIndex | undefined): RadarFrame | null {
  const frames = index?.frames;
  if (!frames?.length || !Number.isFinite(t)) return null;
  if (t < frames[0].time - STEP_MS / 2 || t > frames[frames.length - 1].time + STEP_MS) return null;
  let best = frames[0];
  for (const f of frames) if (Math.abs(f.time - t) < Math.abs(best.time - t)) best = f;
  return best;
}

/** MapLibre tile template: 512 px tiles (fewer requests), Universal Blue, smoothed, snow shown. */
export function radarTileUrl(frame: RadarFrame): string {
  if (!/^\/v2\/radar\/[A-Za-z0-9_]{1,64}$/.test(frame.path)) throw new Error('bad frame path');
  return `${RAINVIEWER_TILE_HOST}${frame.path}/${RAINVIEWER_TILE_SIZE}/{z}/{x}/{y}/2/1_1.png`;
}

export async function fetchRadarIndex(net: Net): Promise<RadarIndex> {
  return parseRadarIndex(await net.getJSON('rainviewer', RAINVIEWER_INDEX_URL, { maxBytes: 256 * 1024 }));
}
