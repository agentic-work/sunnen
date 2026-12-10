// Planet-scale night side: four stacked twilight fills (sunset, civil,
// nautical, astronomical) plus a soft warm-gold terminator line with glow.
import type { Map, GeoJSONSource, AddLayerObject } from 'maplibre-gl';
import type { AppState } from '../state';
import type { SunLayer } from './types';
import { nightPolygons, terminatorRing } from '../sun';

/** Elevation thresholds (deg) of the stacked fills, outermost first. */
export const NIGHT_BANDS = [0, -6, -12, -18] as const;
/** Per-band fill opacity; stacked they reach ~0.55 in true night. */
export const BAND_OPACITY = [0.15, 0.17, 0.19, 0.22] as const;
export const NIGHT_COLOR = '#050a1e';
export const RECOMPUTE_MS = 30_000;
export const RING_POINTS = 360;

export const fillId = (e: number) => `night-fill-${Math.abs(e)}`;
export const fillSrc = (e: number) => `night-src-${Math.abs(e)}`;
export const TERM_SRC = 'night-terminator-src';
export const TERM_GLOW = 'night-terminator-glow';
export const TERM_LINE = 'night-terminator-line';

export const NIGHT_LAYER_IDS = [...NIGHT_BANDS.map(fillId), TERM_GLOW, TERM_LINE];
export const NIGHT_SOURCE_IDS = [...NIGHT_BANDS.map(fillSrc), TERM_SRC];

/** Combined opacity where all four bands overlap (true night). */
export function combinedNightOpacity(): number {
  return 1 - BAND_OPACITY.reduce((p, a) => p * (1 - a), 1);
}

/** First layer id starting with 'observer-' (B5's overlays), if any. */
export function observerBeforeId(map: Map): string | undefined {
  const order: string[] =
    typeof (map as any).getLayersOrder === 'function'
      ? map.getLayersOrder()
      : (map.getStyle()?.layers ?? []).map((l) => l.id);
  return order.find((id) => id.startsWith('observer-'));
}

/** Split a closed [lon,lat] ring wherever it jumps across the antimeridian. */
export function splitAtAntimeridian(ring: number[][]): number[][][] {
  const parts: number[][][] = [];
  let cur: number[][] = [];
  for (const p of ring) {
    const last = cur[cur.length - 1];
    if (last && Math.abs(p[0] - last[0]) > 180) {
      if (cur.length > 1) parts.push(cur);
      cur = [];
    }
    cur.push([p[0], p[1]]);
  }
  if (cur.length > 1) parts.push(cur);
  return parts;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function nightFeature(date: Date, elev: number): GeoJSON.Feature<GeoJSON.MultiPolygon> {
  return {
    type: 'Feature',
    properties: { elevation: elev },
    geometry: { type: 'MultiPolygon', coordinates: nightPolygons(date, elev, RING_POINTS) as number[][][][] },
  };
}

function terminatorFeature(date: Date): GeoJSON.Feature<GeoJSON.MultiLineString> {
  const ring = terminatorRing(date, 0, RING_POINTS) as number[][];
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiLineString', coordinates: splitAtAntimeridian(ring) },
  };
}

function layerSpecs(): AddLayerObject[] {
  const fills: AddLayerObject[] = NIGHT_BANDS.map((e, i) => ({
    id: fillId(e),
    type: 'fill',
    source: fillSrc(e),
    layout: { visibility: 'visible' },
    paint: {
      'fill-color': NIGHT_COLOR,
      'fill-opacity': BAND_OPACITY[i],
      'fill-antialias': false,
    },
  }));
  return [
    ...fills,
    {
      id: TERM_GLOW,
      type: 'line',
      source: TERM_SRC,
      layout: { visibility: 'visible', 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffb84d', 'line-width': 14, 'line-blur': 12, 'line-opacity': 0.35 },
    },
    {
      id: TERM_LINE,
      type: 'line',
      source: TERM_SRC,
      layout: { visibility: 'visible', 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffd27a', 'line-width': 2, 'line-opacity': 0.9 },
    },
  ];
}

export interface NightLayer extends SunLayer {
  /** Number of geometry recomputations so far (for tests/diagnostics). */
  readonly computeCount: number;
}

export function createNightLayer(): NightLayer {
  let lastComputed: number | null = null; // sim-time ms of last geometry
  let lastShow: boolean | null = null;
  let computeCount = 0;
  // At-most-once-per-frame guard (only active where rAF exists).
  let frameLocked = false;
  let deferred: { map: Map; s: AppState } | null = null;

  function setVisibility(map: Map, show: boolean) {
    const v = show ? 'visible' : 'none';
    for (const id of NIGHT_LAYER_IDS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }

  function compute(map: Map, s: AppState) {
    const t = s.time;
    for (const e of NIGHT_BANDS) {
      const src = map.getSource<GeoJSONSource>(fillSrc(e));
      src?.setData({ type: 'FeatureCollection', features: [nightFeature(t, e)] });
    }
    map.getSource<GeoJSONSource>(TERM_SRC)?.setData({
      type: 'FeatureCollection',
      features: [terminatorFeature(t)],
    });
    lastComputed = t.getTime();
    computeCount++;
    if (typeof requestAnimationFrame === 'function') {
      frameLocked = true;
      requestAnimationFrame(() => {
        frameLocked = false;
        if (deferred) {
          const d = deferred;
          deferred = null;
          sync(d.map, d.s);
        }
      });
    }
  }

  function sync(map: Map, s: AppState) {
    const showChanged = lastShow !== s.showNight;
    lastShow = s.showNight;
    if (showChanged) setVisibility(map, s.showNight);
    if (!s.showNight) return;
    const stale = lastComputed === null || Math.abs(s.time.getTime() - lastComputed) >= RECOMPUTE_MS;
    if (!stale && !showChanged) return;
    if (frameLocked) {
      deferred = { map, s };
      return;
    }
    compute(map, s);
  }

  const layer: NightLayer = {
    id: 'night',
    get computeCount() {
      return computeCount;
    },
    add(map, s) {
      for (const id of NIGHT_SOURCE_IDS)
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY });
      const before = observerBeforeId(map);
      for (const spec of layerSpecs()) if (!map.getLayer(spec.id)) map.addLayer(spec, before);
      lastComputed = null;
      lastShow = null;
      sync(map, s);
    },
    update(map, s) {
      if (!map.getSource(TERM_SRC)) return; // not added (or removed)
      sync(map, s);
    },
    remove(map) {
      for (const id of [...NIGHT_LAYER_IDS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of NIGHT_SOURCE_IDS) if (map.getSource(id)) map.removeSource(id);
      lastComputed = null;
      lastShow = null;
      deferred = null;
    },
  };
  return layer;
}

export const nightLayer: NightLayer = createNightLayer();
