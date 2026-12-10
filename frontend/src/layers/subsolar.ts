// Subsolar point (sun directly overhead) as a stacked glowing "sun" of
// circle layers, a dashed line along the subsolar parallel (declination), and
// an HTML marker label (no glyphs needed in the style).
import * as maplibregl from 'maplibre-gl';
import type { Map, GeoJSONSource, AddLayerObject, Marker } from 'maplibre-gl';
import type { AppState } from '../state';
import type { SunLayer } from './types';
import { subsolarPoint } from '../sun';
import { observerBeforeId } from './night';

export const SUBSOLAR_SRC = 'subsolar-src';
export const PARALLEL_SRC = 'subsolar-parallel-src';
export const PARALLEL_LINE = 'subsolar-parallel';
export const SUN_GLOW = 'subsolar-glow';
export const SUN_HALO = 'subsolar-halo';
export const SUN_CORE = 'subsolar-core';

export const SUBSOLAR_LAYER_IDS = [PARALLEL_LINE, SUN_GLOW, SUN_HALO, SUN_CORE];
export const SUBSOLAR_SOURCE_IDS = [SUBSOLAR_SRC, PARALLEL_SRC];

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export function fmtLat(lat: number): string {
  return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'}`;
}
export function fmtLon(lon: number): string {
  return `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
}

/** Text of the HTML label for a given subsolar point. */
export function labelText(p: { lat: number; lon: number }): { title: string; coords: string; decl: string } {
  return {
    title: 'Sun overhead',
    coords: `${fmtLat(p.lat)}, ${fmtLon(p.lon)}`,
    decl: `Declination ${fmtLat(p.lat)}`,
  };
}

export function pointData(p: { lat: number; lon: number }): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { lat: p.lat, lon: p.lon }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }],
  };
}

/** Densely sampled parallel at `lat` so it follows the curve on the globe. */
export function parallelData(lat: number): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const coords: number[][] = [];
  for (let lon = -180; lon <= 180; lon += 2) coords.push([lon, lat]);
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { declination: lat }, geometry: { type: 'LineString', coordinates: coords } }],
  };
}

function layerSpecs(): AddLayerObject[] {
  return [
    {
      id: PARALLEL_LINE,
      type: 'line',
      source: PARALLEL_SRC,
      paint: { 'line-color': '#ffc04d', 'line-width': 1.25, 'line-opacity': 0.6, 'line-dasharray': [3, 3] },
    },
    {
      id: SUN_GLOW,
      type: 'circle',
      source: SUBSOLAR_SRC,
      paint: { 'circle-color': '#ffcc33', 'circle-radius': 34, 'circle-blur': 1, 'circle-opacity': 0.35 },
    },
    {
      id: SUN_HALO,
      type: 'circle',
      source: SUBSOLAR_SRC,
      paint: { 'circle-color': '#ff8c1a', 'circle-radius': 13, 'circle-blur': 0.6, 'circle-opacity': 0.7 },
    },
    {
      id: SUN_CORE,
      type: 'circle',
      source: SUBSOLAR_SRC,
      paint: {
        'circle-color': '#ffd84a',
        'circle-radius': 6,
        'circle-stroke-color': '#fff6cc',
        'circle-stroke-width': 1.5,
      },
    },
  ];
}

export interface SubsolarLayer extends SunLayer {
  /** Last subsolar point pushed to the map (for tests/diagnostics). */
  readonly last: { lat: number; lon: number } | null;
}

export function createSubsolarLayer(): SubsolarLayer {
  let last: { lat: number; lon: number } | null = null;
  let marker: Marker | null = null;
  let labelEl: HTMLElement | null = null;

  function ensureMarker(map: Map) {
    if (marker || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.className = 'ge-subsolar-label';
    el.setAttribute('data-testid', 'subsolar-label');
    el.style.cssText =
      'pointer-events:none;font:600 11px/1.3 system-ui,sans-serif;color:#ffe9a8;' +
      'text-shadow:0 1px 3px #000,0 0 6px #000;white-space:nowrap;text-align:left;';
    labelEl = el;
    marker = new maplibregl.Marker({ element: el, anchor: 'left', offset: [18, 0] });
    marker.setLngLat([0, 0]).addTo(map);
  }

  function render(map: Map, s: AppState) {
    const p = subsolarPoint(s.time);
    last = { lat: p.lat, lon: p.lon };
    map.getSource<GeoJSONSource>(SUBSOLAR_SRC)?.setData(pointData(p));
    map.getSource<GeoJSONSource>(PARALLEL_SRC)?.setData(parallelData(p.lat));
    if (marker && labelEl) {
      const t = labelText(p);
      labelEl.innerHTML = `<div>${t.title}</div><div style="font-weight:400">${t.coords}</div>` +
        `<div style="font-weight:400;opacity:.8">${t.decl}</div>`;
      marker.setLngLat([p.lon, p.lat]);
    }
  }

  return {
    id: 'subsolar',
    get last() {
      return last;
    },
    add(map, s) {
      for (const id of SUBSOLAR_SOURCE_IDS)
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY });
      const before = observerBeforeId(map);
      for (const spec of layerSpecs()) if (!map.getLayer(spec.id)) map.addLayer(spec, before);
      ensureMarker(map);
      render(map, s);
    },
    update(map, s) {
      if (!map.getSource(SUBSOLAR_SRC)) return;
      render(map, s);
    },
    remove(map) {
      for (const id of [...SUBSOLAR_LAYER_IDS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of SUBSOLAR_SOURCE_IDS) if (map.getSource(id)) map.removeSource(id);
      marker?.remove();
      marker = null;
      labelEl = null;
      last = null;
    },
  };
}

export const subsolarLayer: SubsolarLayer = createSubsolarLayer();
