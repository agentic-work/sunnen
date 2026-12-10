// Local observer overlay (suncalc.org-style sun-path diagram on the ground).
// The sky dome is projected onto a ground disc around the picked point: zenith at
// the centre, horizon on a ring ~140 screen px in radius (re-sized on zoom).
import * as maplibregl from 'maplibre-gl';
import type { Map, GeoJSONSource, AddLayerObject } from 'maplibre-gl';
import type { AppState } from '../state';
import type { SunLayer } from './types';
import { sunPosition } from '../sun';
import { utcMs } from '../utc';
import { destination, circle, metersPerPixel, polarToGround } from './geodesy';

// ---------- ids ----------
export const RING_SRC = 'observer-ring-src';
export const PATH_SRC = 'observer-path-src';
export const DOTS_SRC = 'observer-dots-src';
export const SEASONS_SRC = 'observer-seasons-src';
export const EVENTS_SRC = 'observer-events-src';
export const SUN_SRC = 'observer-sun-src';
export const RAY_SRC = 'observer-ray-src';
export const SHADOW_SRC = 'observer-shadow-src';

export const DISC = 'observer-disc';
export const RING = 'observer-ring';
export const SEASONS = 'observer-seasons';
export const PATH = 'observer-path';
export const PATH_DOTS = 'observer-path-dots';
export const SUNRISE = 'observer-sunrise';
export const SUNSET = 'observer-sunset';
export const SHADOW = 'observer-shadow';
export const RAY = 'observer-ray';
export const SUN_GLOW = 'observer-sun-glow';
export const SUN = 'observer-sun';

export const OBSERVER_SOURCE_IDS = [RING_SRC, PATH_SRC, DOTS_SRC, SEASONS_SRC, EVENTS_SRC, SUN_SRC, RAY_SRC, SHADOW_SRC];
/** Bottom → top draw order. */
export const OBSERVER_LAYER_IDS = [DISC, RING, SEASONS, PATH, PATH_DOTS, SUNRISE, SUNSET, SHADOW, RAY, SUN_GLOW, SUN];
/** Layers controlled by state.showSunPath. */
export const SUNPATH_LAYER_IDS = [SEASONS, PATH, PATH_DOTS, SUNRISE, SUNSET];
/** Layers controlled by state.showRays (shadow additionally needs el > 0). */
export const RAYS_LAYER_IDS = [RAY, SHADOW];

// ---------- tunables ----------
export const RING_PX = 140;
/** Path sample spacing (minutes). */
export const STEP_MIN = 5;
/** Virtual gnomon height as a fraction of the ring radius: shadow = H / tan(el). */
export const GNOMON = 0.3;
/** Zoom buckets per zoom level; ring geometry is rebuilt when the bucket changes. */
export const ZOOM_BUCKETS = 8;

const D2R = Math.PI / 180;
const DAY_MS = 86_400_000;
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

type LngLat = [number, number];
type FC = GeoJSON.FeatureCollection;

// ---------- local calendar day ----------
export interface LocalDay { y: number; m: number; d: number; offsetMin: number }

const fmtCache = new globalThis.Map<string, Intl.DateTimeFormat | null>();
function formatter(tz: string): Intl.DateTimeFormat | null {
  if (fmtCache.has(tz)) return fmtCache.get(tz)!;
  let f: Intl.DateTimeFormat | null = null;
  if (tz) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    } catch { f = null; }
  }
  fmtCache.set(tz, f);
  return f;
}

/** Local Y-M-D and UTC offset (minutes) at instant `ms` in `tz`; falls back to round(lon/15) h. */
export function localDay(ms: number, tz: string, lon: number): LocalDay {
  const f = formatter(tz);
  if (f) {
    const p: Record<string, number> = {};
    for (const part of f.formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = Number(part.value);
    const asUTC = utcMs(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
    const offsetMin = Math.round((asUTC - Math.floor(ms / 1000) * 1000) / 60000);
    return { y: p.year, m: p.month, d: p.day, offsetMin };
  }
  const offsetMin = Math.round(lon / 15) * 60;
  const t = new Date(ms + offsetMin * 60000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), offsetMin };
}

/** UTC ms of local midnight starting calendar day y-m-d in tz (DST-safe to one correction). */
export function localMidnight(y: number, m: number, d: number, tz: string, lon: number): number {
  const wall = utcMs(y, m - 1, d);
  let guess = wall - localDay(wall + DAY_MS / 2, tz, lon).offsetMin * 60000;
  const off = localDay(guess, tz, lon).offsetMin;
  guess = wall - off * 60000;
  return guess;
}

// ---------- sun-path geometry ----------
export interface Sample { t: number; az: number; el: number }

export function sampleDay(startMs: number, endMs: number, lat: number, lon: number, stepMin = STEP_MIN): Sample[] {
  const out: Sample[] = [];
  const step = stepMin * 60000;
  for (let t = startMs; t <= endMs + 1; t += step) {
    const p = sunPosition(new Date(t), lat, lon);
    out.push({ t, az: p.azimuth, el: p.elevation });
  }
  return out;
}

/** Interpolate the horizon crossing between two samples (azimuth via shortest arc). */
function crossing(a: Sample, b: Sample): Sample {
  const f = a.el / (a.el - b.el);
  let daz = b.az - a.az;
  if (daz > 180) daz -= 360;
  if (daz < -180) daz += 360;
  return { t: a.t + f * (b.t - a.t), az: (a.az + f * daz + 360) % 360, el: 0 };
}

/** Above-horizon runs of a sample list, each clipped exactly at el=0. */
export function aboveHorizonRuns(samples: Sample[]): Sample[][] {
  const runs: Sample[][] = [];
  let cur: Sample[] | null = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const prev = samples[i - 1];
    if (s.el >= 0) {
      if (!cur) {
        cur = [];
        if (prev && prev.el < 0) cur.push(crossing(prev, s));
      }
      cur.push(s);
    } else if (cur) {
      if (prev) cur.push(crossing(prev, s));
      if (cur.length > 1) runs.push(cur);
      cur = null;
    }
  }
  if (cur && cur.length > 1) runs.push(cur);
  return runs;
}

/** Horizon crossings (rise: below→above, set: above→below) within the samples. */
export function horizonEvents(samples: Sample[]): { rise: Sample | null; set: Sample | null } {
  let rise: Sample | null = null, set: Sample | null = null;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    if (!rise && a.el < 0 && b.el >= 0) rise = crossing(a, b);
    if (!set && a.el >= 0 && b.el < 0) set = crossing(a, b);
  }
  return { rise, set };
}

/** Shadow length on the ground for elevation el, capped at the ring. */
export function shadowLength(el: number, radiusM: number): number {
  if (el <= 0) return 0;
  return Math.min(radiusM, (GNOMON * radiusM) / Math.tan(el * D2R));
}

const line = (coords: LngLat[], props: GeoJSON.GeoJsonProperties = {}): GeoJSON.Feature<GeoJSON.LineString> => ({
  type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords },
});
const point = (c: LngLat, props: GeoJSON.GeoJsonProperties = {}): GeoJSON.Feature<GeoJSON.Point> => ({
  type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: c },
});
const fc = (features: GeoJSON.Feature[]): FC => ({ type: 'FeatureCollection', features });

export function ringData(lat: number, lon: number, r: number): FC {
  const feats: GeoJSON.Feature[] = [
    { type: 'Feature', properties: { kind: 'disc' }, geometry: { type: 'Polygon', coordinates: [circle(lat, lon, r, 180)] } },
    line(circle(lat, lon, r, 180), { kind: 'horizon' }),
  ];
  for (let b = 0; b < 360; b += 15) {
    const major = b % 90 === 0;
    const inner = destination(lat, lon, b, r * (major ? 0.88 : 0.94));
    feats.push(line([inner, destination(lat, lon, b, r)], { kind: 'tick', major }));
  }
  // Elevation guides at 30° and 60° (faint).
  for (const e of [30, 60]) feats.push(line(circle(lat, lon, (r * (90 - e)) / 90, 120), { kind: 'elev', elevation: e }));
  return fc(feats);
}

function runsToLines(runs: Sample[][], lat: number, lon: number, r: number, props: GeoJSON.GeoJsonProperties): GeoJSON.Feature[] {
  return runs.map((run) => line(run.map((s) => polarToGround(lat, lon, s.az, s.el, r)), props));
}

// ---------- markers (injectable for tests) ----------
export interface MarkerHandle {
  setLngLat(ll: LngLat): void;
  setHTML(html: string): void;
  setVisible(v: boolean): void;
  remove(): void;
}
export type MarkerFactory = (map: Map, kind: string, html: string) => MarkerHandle | null;

export const domMarkerFactory: MarkerFactory = (map, kind, html) => {
  if (typeof document === 'undefined') return null;
  const el = document.createElement('div');
  el.className = `ge-observer-${kind}`;
  el.setAttribute('data-testid', `observer-${kind}`);
  const base = 'pointer-events:none;white-space:nowrap;font:600 11px/1.2 system-ui,sans-serif;';
  if (kind === 'pin') {
    el.style.cssText = base + 'width:14px;height:14px;border-radius:50%;background:#fff;' +
      'border:3px solid #ff5a36;box-shadow:0 0 0 2px rgba(0,0,0,.45),0 0 10px rgba(255,90,54,.8);';
  } else if (kind === 'below') {
    el.style.cssText = base + 'color:#c9d3ff;opacity:.85;text-shadow:0 1px 3px #000,0 0 6px #000;';
  } else {
    el.style.cssText = base + 'color:#fff;font-weight:700;font-size:12px;text-shadow:0 1px 3px #000,0 0 6px #000;';
  }
  el.innerHTML = html;
  const anchor = kind === 'below' ? 'top' : 'center';
  const m = new maplibregl.Marker({ element: el, anchor, offset: kind === 'below' ? [0, 10] : [0, 0] });
  m.setLngLat([0, 0]).addTo(map);
  return {
    setLngLat: (ll) => { m.setLngLat(ll); },
    setHTML: (h) => { el.innerHTML = h; },
    setVisible: (v) => { el.style.display = v ? '' : 'none'; },
    remove: () => { m.remove(); },
  };
};

// ---------- layer specs ----------
function layerSpecs(): AddLayerObject[] {
  const round = { 'line-join': 'round', 'line-cap': 'round' } as const;
  return [
    { id: DISC, type: 'fill', source: RING_SRC, filter: ['==', ['get', 'kind'], 'disc'],
      paint: { 'fill-color': '#0b1430', 'fill-opacity': 0.18 } },
    { id: RING, type: 'line', source: RING_SRC, filter: ['!=', ['get', 'kind'], 'disc'], layout: { ...round },
      paint: {
        'line-color': ['match', ['get', 'kind'], 'elev', 'rgba(255,255,255,0.35)', '#ffffff'],
        'line-width': ['match', ['get', 'kind'], 'horizon', 1.6, 'tick', ['case', ['get', 'major'], 2, 1.2], 0.8],
        'line-opacity': 0.85,
      } },
    { id: SEASONS, type: 'line', source: SEASONS_SRC, layout: { ...round },
      paint: {
        'line-color': ['match', ['get', 'season'], 'june', '#ffe08a', '#8ec5ff'],
        'line-width': 1.4, 'line-opacity': 0.45, 'line-dasharray': [2, 2],
      } },
    { id: PATH, type: 'line', source: PATH_SRC, layout: { ...round },
      paint: { 'line-color': '#ffc83d', 'line-width': 3, 'line-opacity': 0.95 } },
    { id: PATH_DOTS, type: 'circle', source: DOTS_SRC,
      paint: { 'circle-color': '#ffc83d', 'circle-radius': 3, 'circle-stroke-color': '#3a2600', 'circle-stroke-width': 1 } },
    { id: SUNRISE, type: 'line', source: EVENTS_SRC, filter: ['==', ['get', 'kind'], 'sunrise'], layout: { ...round },
      paint: { 'line-color': '#ffa52e', 'line-width': 2.5, 'line-opacity': 0.9 } },
    { id: SUNSET, type: 'line', source: EVENTS_SRC, filter: ['==', ['get', 'kind'], 'sunset'], layout: { ...round },
      paint: { 'line-color': '#ff5a2a', 'line-width': 2.5, 'line-opacity': 0.9 } },
    { id: SHADOW, type: 'line', source: SHADOW_SRC, layout: { ...round },
      paint: { 'line-color': '#2b2b2b', 'line-width': 4, 'line-opacity': 0.85, 'line-dasharray': [1.5, 1] } },
    { id: RAY, type: 'line', source: RAY_SRC, layout: { ...round },
      paint: {
        'line-color': ['case', ['get', 'below'], '#9aa6c8', '#ffd84a'],
        'line-width': 2.5, 'line-opacity': ['case', ['get', 'below'], 0.4, 0.95],
      } },
    { id: SUN_GLOW, type: 'circle', source: SUN_SRC,
      paint: {
        'circle-color': '#ffcc33', 'circle-radius': 22, 'circle-blur': 1,
        'circle-opacity': ['case', ['get', 'below'], 0, 0.55],
      } },
    { id: SUN, type: 'circle', source: SUN_SRC,
      paint: {
        'circle-color': '#ffd84a', 'circle-radius': 8,
        'circle-opacity': ['case', ['get', 'below'], 0, 1],
        'circle-stroke-color': ['case', ['get', 'below'], '#9aa6c8', '#fff6cc'],
        'circle-stroke-width': 2,
        'circle-stroke-opacity': ['case', ['get', 'below'], 0.7, 1],
      } },
  ];
}

// ---------- the layer ----------
export interface ObserverDebug {
  radiusM: number;
  zoomBucket: number;
  key: string;
  today: Sample[];
  sun: { azimuth: number; elevation: number } | null;
}

export interface ObserverLayer extends SunLayer {
  /** Number of static-geometry (ring/path/seasons/events) rebuilds. */
  readonly computeCount: number;
  readonly debug: ObserverDebug;
}

export interface ObserverOptions { markerFactory?: MarkerFactory }

const CARDINALS: [string, number][] = [['N', 0], ['E', 90], ['S', 180], ['W', 270]];

export function createObserverLayer(opts: ObserverOptions = {}): ObserverLayer {
  const makeMarker = opts.markerFactory ?? domMarkerFactory;
  let added = false;
  let map0: Map | null = null;
  let lastState: AppState | null = null;
  let key = '';
  let computeCount = 0;
  let radiusM = 0;
  let zoomBucket = NaN;
  let today: Sample[] = [];
  let sun: ObserverDebug['sun'] = null;
  let markers: { pin: MarkerHandle | null; below: MarkerHandle | null; cardinals: MarkerHandle[] } = {
    pin: null, below: null, cardinals: [],
  };

  const setData = (map: Map, id: string, data: FC) => map.getSource<GeoJSONSource>(id)?.setData(data);
  function setVis(map: Map, id: string, show: boolean) {
    if (!map.getLayer(id)) return;
    const v = show ? 'visible' : 'none';
    if (map.getLayoutProperty(id, 'visibility') !== v) map.setLayoutProperty(id, 'visibility', v);
  }

  function ensureMarkers(map: Map) {
    if (!markers.pin) markers.pin = makeMarker(map, 'pin', '');
    if (!markers.below) {
      markers.below = makeMarker(map, 'below', 'below horizon');
      markers.below?.setVisible(false);
    }
    if (markers.cardinals.length === 0) {
      for (const [c] of CARDINALS) {
        const m = makeMarker(map, `cardinal-${c}`, c);
        if (m) markers.cardinals.push(m);
      }
    }
  }

  function bucketOf(map: Map): number {
    const z = typeof map.getZoom === 'function' ? map.getZoom() : 0;
    return Math.round(z * ZOOM_BUCKETS) / ZOOM_BUCKETS;
  }

  /** Rebuild ring, today's path, seasons and sunrise/sunset lines. */
  function rebuild(map: Map, s: AppState, day: LocalDay) {
    const { lat, lon, timeZone } = s.location;
    radiusM = RING_PX * metersPerPixel(lat, zoomBucket);
    const r = radiusM;

    setData(map, RING_SRC, ringData(lat, lon, r));
    markers.pin?.setLngLat([lon, lat]);
    CARDINALS.forEach(([, b], i) => markers.cardinals[i]?.setLngLat(destination(lat, lon, b, r * 1.12)));

    const start = localMidnight(day.y, day.m, day.d, timeZone, lon);
    const nd = new Date(utcMs(day.y, day.m - 1, day.d + 1));
    const end = localMidnight(nd.getUTCFullYear(), nd.getUTCMonth() + 1, nd.getUTCDate(), timeZone, lon);
    today = sampleDay(start, end, lat, lon);
    setData(map, PATH_SRC, fc(runsToLines(aboveHorizonRuns(today), lat, lon, r, { kind: 'today' })));

    const dots: GeoJSON.Feature[] = [];
    for (let h = 0, t = start; t < end; h++, t = start + h * 3600000) {
      const p = sunPosition(new Date(t), lat, lon);
      if (p.elevation > 0) dots.push(point(polarToGround(lat, lon, p.azimuth, p.elevation, r), { hour: h }));
    }
    setData(map, DOTS_SRC, fc(dots));

    const seasons: GeoJSON.Feature[] = [];
    for (const [season, mo] of [['june', 6], ['december', 12]] as const) {
      const s0 = localMidnight(day.y, mo, 21, timeZone, lon);
      const s1 = localMidnight(day.y, mo, 22, timeZone, lon);
      seasons.push(...runsToLines(aboveHorizonRuns(sampleDay(s0, s1, lat, lon, 10)), lat, lon, r, { season }));
    }
    setData(map, SEASONS_SRC, fc(seasons));

    const { rise, set } = horizonEvents(today);
    const ev: GeoJSON.Feature[] = [];
    const centre: LngLat = [lon, lat];
    if (rise) ev.push(line([centre, polarToGround(lat, lon, rise.az, 0, r)], { kind: 'sunrise', t: rise.t, azimuth: rise.az }));
    if (set) ev.push(line([centre, polarToGround(lat, lon, set.az, 0, r)], { kind: 'sunset', t: set.t, azimuth: set.az }));
    setData(map, EVENTS_SRC, fc(ev));
    computeCount++;
  }

  /** Per-frame: sun dot, ray, shadow. */
  function moveSun(map: Map, s: AppState) {
    const { lat, lon } = s.location;
    const r = radiusM;
    const p = sunPosition(s.time, lat, lon);
    sun = { azimuth: p.azimuth, elevation: p.elevation };
    const below = p.elevation < 0;
    const centre: LngLat = [lon, lat];
    const sunAt = polarToGround(lat, lon, p.azimuth, p.elevation, r);
    setData(map, SUN_SRC, fc([point(sunAt, { below, azimuth: p.azimuth, elevation: p.elevation })]));
    setData(map, RAY_SRC, fc([line([centre, destination(lat, lon, p.azimuth, r)], { below })]));
    const len = shadowLength(p.elevation, r);
    setData(map, SHADOW_SRC, below || len <= 0 ? EMPTY
      : fc([line([centre, destination(lat, lon, (p.azimuth + 180) % 360, len)], { length: len })]));
    if (markers.below) {
      markers.below.setVisible(below);
      if (below) markers.below.setLngLat(sunAt);
    }
    for (const id of SUNPATH_LAYER_IDS) setVis(map, id, s.showSunPath);
    setVis(map, RAY, s.showRays);
    setVis(map, SHADOW, s.showRays && !below);
  }

  function sync(map: Map, s: AppState) {
    lastState = s;
    const { lat, lon, timeZone } = s.location;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const day = localDay(s.time.getTime(), timeZone, lon);
    zoomBucket = bucketOf(map);
    const k = `${lat},${lon},${timeZone}|${day.y}-${day.m}-${day.d}|${zoomBucket}`;
    if (k !== key) {
      key = k;
      rebuild(map, s, day);
    }
    moveSun(map, s);
  }

  const onZoom = () => {
    if (!added || !map0 || !lastState) return;
    if (bucketOf(map0) !== zoomBucket) sync(map0, lastState);
  };

  return {
    id: 'observer',
    get computeCount() { return computeCount; },
    get debug() { return { radiusM, zoomBucket, key, today, sun }; },
    add(map, s) {
      for (const id of OBSERVER_SOURCE_IDS) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY });
      for (const spec of layerSpecs()) if (!map.getLayer(spec.id)) map.addLayer(spec);
      ensureMarkers(map);
      if (!added) map.on('zoom', onZoom);
      added = true;
      map0 = map;
      key = '';
      sync(map, s);
    },
    update(map, s) {
      if (!added || !map.getSource(SUN_SRC)) return;
      sync(map, s);
    },
    remove(map) {
      if (added) map.off('zoom', onZoom);
      for (const id of [...OBSERVER_LAYER_IDS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of OBSERVER_SOURCE_IDS) if (map.getSource(id)) map.removeSource(id);
      markers.pin?.remove();
      markers.below?.remove();
      markers.cardinals.forEach((m) => m.remove());
      markers = { pin: null, below: null, cardinals: [] };
      added = false;
      map0 = null;
      lastState = null;
      key = '';
      today = [];
      sun = null;
    },
  };
}

export const observerLayer: ObserverLayer = createObserverLayer();
