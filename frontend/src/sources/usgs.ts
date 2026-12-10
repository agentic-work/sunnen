// USGS earthquake feed adapter. Checked on 2026-12-07 against
//   https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php
// The "M2.5+, past 7 days" summary is GeoJSON, updated every minute (about
// 430 kB); properties.time is Unix ms and the third coordinate is depth in km.
import type { Net } from './net';
import { saneTime } from './sane';

export const USGS_WEEK_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';
export const QUAKE_WINDOW_MS = 7 * 86_400_000;
/** A quake counts as "just happened" for this long on the timeline. */
export const QUAKE_FRESH_MS = 6 * 3_600_000;
/** The week's feed holds a few hundred; anything far beyond that is not the feed. */
export const MAX_QUAKES = 5000;

export interface Quake {
  id: string;
  mag: number;
  place: string;
  time: number;
  lat: number;
  lon: number;
  depthKm: number;
  tsunami: boolean;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Read the feed, keeping only well-formed earthquakes. Sorted oldest first. */
export function parseQuakes(doc: unknown): Quake[] {
  const feats = (doc as { features?: unknown } | null)?.features;
  if (!Array.isArray(feats)) throw new Error('USGS sent no earthquake list');
  const out: Quake[] = [];
  for (const f of feats as { id?: unknown; properties?: Record<string, unknown>; geometry?: { coordinates?: unknown } }[]) {
    const p = f?.properties;
    const c = f?.geometry?.coordinates;
    if (!p || !Array.isArray(c) || c.length < 2) continue;
    const [lon, lat, depth] = c as unknown[];
    const mag = p.mag;
    const time = p.time;
    if (typeof mag !== 'number' || typeof time !== 'number' || typeof lon !== 'number' || typeof lat !== 'number') continue;
    if (![mag, lon, lat].every(Number.isFinite) || !saneTime(time) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    if (mag < -2 || mag > 10) continue;
    if (p.type !== undefined && p.type !== 'earthquake') continue;
    out.push({
      id: str(f.id, 40), mag, place: str(p.place, 120), time, lat, lon,
      depthKm: typeof depth === 'number' && Number.isFinite(depth) ? Math.max(-10, Math.min(1000, depth)) : 0,
      tsunami: p.tsunami === 1,
    });
  }
  out.sort((a, b) => a.time - b.time);
  // Keep the newest if the list is absurdly long.
  return out.length > MAX_QUAKES ? out.slice(-MAX_QUAKES) : out;
}

export interface QuakeProps { id: string; mag: number; place: string; time: number; depthKm: number; ageH: number; fresh: boolean; tsunami: boolean; tip: string }

/**
 * The earthquakes to draw at instant t: those that had already happened, from
 * the week before t. Each carries its age so newer ones can be drawn stronger.
 */
export function quakesAt(quakes: readonly Quake[], t: number): GeoJSON.FeatureCollection<GeoJSON.Point, QuakeProps> {
  const features: GeoJSON.Feature<GeoJSON.Point, QuakeProps>[] = [];
  for (const q of quakes) {
    const age = t - q.time;
    if (age < 0) continue;
    features.push({
      type: 'Feature',
      properties: {
        id: q.id, mag: q.mag, place: q.place, time: q.time, depthKm: q.depthKm,
        ageH: Math.round(age / 360_000) / 10, fresh: age <= QUAKE_FRESH_MS, tsunami: q.tsunami,
        tip: `M ${q.mag.toFixed(1)} · ${q.place || 'earthquake'} · ${new Date(q.time).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${Math.round(q.depthKm)} km deep`,
      },
      geometry: { type: 'Point', coordinates: [q.lon, q.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** The larger earthquakes, for marks on the timeline. */
export function strongQuakes(quakes: readonly Quake[], minMag = 5.5): { time: number; mag: number }[] {
  return quakes.filter((q) => q.mag >= minMag).map((q) => ({ time: q.time, mag: q.mag }));
}

export async function fetchQuakes(net: Net): Promise<Quake[]> {
  return parseQuakes(await net.getJSON('usgs', USGS_WEEK_URL, { maxBytes: 4 * 1024 * 1024 }));
}
