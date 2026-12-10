// Map engine. createMapView(el, store) mounts a MapLibre globe with
// imagery, terrain, a space atmosphere and the sun layers, and keeps it in sync
// with the store. Basemaps switch by layout visibility only (never setStyle).
import * as maplibregl from 'maplibre-gl';
// MapLibre 6 runs its tile worker as an ES module next to its own file, which a
// bundled app does not ship. Have Vite bundle the worker and hand MapLibre its URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Map as MLMap } from 'maplibre-gl';
import type { AppState, Store } from '../state';
import type { SunLayer } from '../layers/types';
import { nightLayer } from '../layers/night';
import { subsolarLayer } from '../layers/subsolar';
import { observerLayer } from '../layers/observer';
import { sunPosition } from '../sun';
import { buildStyle, applyBasemap, applyImagery, validImageryKey, LAYER, SRC, SKY } from './style';
import { applyLighting, type SunFn } from './lighting';
import { createCoalescer } from './frame';
import { POWER_PREFERENCE } from '../gpu';
import { guardRequest, scrubUrl } from './guard';

maplibregl.setWorkerUrl(workerUrl);

export interface MapView {
  map: MLMap;
  flyTo(lat: number, lon: number, zoom?: number): void;
  /** Use the user's own map key for every basemap (null or invalid: NASA GIBS). */
  setImageryKey(key: string | null): void;
  onPick(cb: (lat: number, lon: number) => void): void; // user clicked the map
  /** Run cb once the style has loaded and the sun layers are on the map (at once if they already are). */
  whenLoaded(cb: (map: MLMap) => void): void;
  /** Hear about every map tile that loads or fails: (map source id, ok, HTTP status). */
  onTile(cb: (sourceId: string, ok: boolean, httpStatus?: number) => void): void;
  destroy(): void;
}

export const INITIAL_ZOOM = 2.2;
export const FLY_ZOOM = 12;
export const FLY_PITCH_3D = 60;
export const TERRAIN_EXAGGERATION = 1.3;

const sunFn: SunFn = (d, lat, lon) => sunPosition(d, lat, lon);

export function createMapView(el: HTMLElement, store: Store, layers: SunLayer[] = [nightLayer, subsolarLayer, observerLayer]): MapView {
  const s0 = store.get();
  const map = new maplibregl.Map({
    container: el,
    style: buildStyle({ basemap: s0.basemap, globe: s0.globe, showHillshade: s0.show3D }),
    center: [s0.location.lon, s0.location.lat],
    zoom: INITIAL_ZOOM,
    maxPitch: 85,
    attributionControl: { compact: true },
    canvasContextAttributes: { antialias: true, powerPreference: POWER_PREFERENCE },
    transformRequest: (url) => guardRequest(url),
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

  const picks: ((lat: number, lon: number) => void)[] = [];
  const ready: ((map: MLMap) => void)[] = [];
  const tileCbs: ((sourceId: string, ok: boolean, httpStatus?: number) => void)[] = [];
  const added: SunLayer[] = [];
  let loaded = false;
  let destroyed = false;
  let imageryKey: string | null = null;
  let imageryApplied: string | null = null;

  const safe = (what: string, f: () => void) => {
    try { f(); } catch (e) { console.error(`[map] ${what}`, e); }
  };

  const setTerrain = (on: boolean) => safe('terrain', () => {
    map.setTerrain(on ? { source: SRC.dem, exaggeration: TERRAIN_EXAGGERATION } : null);
    if (map.getLayer(LAYER.hillshade)) map.setLayoutProperty(LAYER.hillshade, 'visibility', on ? 'visible' : 'none');
  });
  const setProjection = (globe: boolean) => safe('projection', () => map.setProjection({ type: globe ? 'globe' : 'mercator' }));
  const syncImagery = () => {
    if (!loaded || destroyed || imageryKey === imageryApplied) return;
    safe('imagery', () => { applyImagery(map, imageryKey, store.get().basemap); imageryApplied = imageryKey; });
  };
  const relight = () => safe('lighting', () => applyLighting(map, store.get().time, LAYER.hillshade, sunFn));

  function flush(s: AppState, prev: AppState) {
    if (!loaded || destroyed) return;
    if (s.basemap !== prev.basemap) safe('basemap', () => applyBasemap(map, s.basemap, imageryApplied !== null));
    if (s.globe !== prev.globe) setProjection(s.globe);
    if (s.show3D !== prev.show3D) setTerrain(s.show3D);
    if (s.time !== prev.time) relight();
    for (const l of added) safe(`${l.id}.update`, () => l.update(map, s, prev));
  }
  const frame = createCoalescer(flush);
  const unsub = store.subscribe((s, prev) => frame.push(s, prev));

  map.on('load', () => {
    if (destroyed) return;
    loaded = true;
    const s = store.get();
    safe('sky', () => map.setSky(SKY));
    // Every credit is always on screen in the app's own line above the time
    // bar. The map's own control starts folded so it does not lie on top of it.
    safe('attribution', () => {
      const ctl = el.querySelector('.maplibregl-ctrl-attrib');
      ctl?.classList.remove('maplibregl-compact-show');
      ctl?.removeAttribute('open');
    });
    // State may have changed between construction and load: re-sync everything.
    syncImagery();
    safe('basemap', () => applyBasemap(map, s.basemap, imageryApplied !== null));
    setProjection(s.globe);
    setTerrain(s.show3D);
    relight();
    for (const l of layers) safe(`${l.id}.add`, () => { l.add(map, s); added.push(l); });
    for (const cb of ready.splice(0)) safe('whenLoaded', () => cb(map));
  });
  // Tile results feed the data sources' live status. Errors are logged without
  // their URL, which can carry the user's map key.
  map.on('sourcedata', (e) => {
    if (e.tile && e.sourceId) for (const cb of tileCbs) safe('onTile', () => cb(e.sourceId, true));
  });
  map.on('error', (e) => {
    const err = (e as { error?: { message?: string; status?: number } }).error;
    const sourceId = (e as { sourceId?: string }).sourceId;
    if (sourceId) for (const cb of tileCbs) safe('onTile', () => cb(sourceId, false, err?.status));
    console.error(`[map] ${sourceId ?? 'error'}: ${scrubUrl(err?.message ?? 'unknown error')}`);
  });
  attachTips(map);
  // The sun is evaluated at the map centre, so re-light after camera moves too.
  map.on('moveend', () => { if (loaded) relight(); });
  map.on('click', (e) => {
    const { lat, lng } = e.lngLat;
    const lon = ((((lng + 180) % 360) + 360) % 360) - 180;
    for (const cb of picks) safe('onPick', () => cb(lat, lon));
  });

  return {
    map,
    flyTo(lat, lon, zoom = FLY_ZOOM) {
      // MapLibre throws on a centre outside its range; never let that abort the caller.
      safe('flyTo', () => map.flyTo({ center: [lon, lat], zoom, pitch: store.get().show3D ? FLY_PITCH_3D : 0, essential: true }));
    },
    setImageryKey(key) { imageryKey = validImageryKey(key) ? key : null; syncImagery(); },
    onPick(cb) { picks.push(cb); },
    whenLoaded(cb) { if (loaded && !destroyed) safe('whenLoaded', () => cb(map)); else ready.push(cb); },
    onTile(cb) { tileCbs.push(cb); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsub();
      frame.cancel();
      picks.length = 0;
      ready.length = 0;
      tileCbs.length = 0;
      for (const l of added.splice(0).reverse()) safe(`${l.id}.remove`, () => l.remove(map));
      safe('map.remove', () => map.remove());
    },
  };
}

/** Layers whose features carry a "tip" line shown while the pointer is over them. */
const TIP_LAYERS = ['quakes-dot', 'storms-points', 'sats-points', 'wx-forecast-dots'];

function attachTips(map: MLMap): void {
  let popup: maplibregl.Popup | null = null;
  let frame = 0;
  map.on('mousemove', (e) => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const layers = TIP_LAYERS.filter((id) => map.getLayer(id));
      const f = layers.length ? map.queryRenderedFeatures(e.point, { layers })[0] : undefined;
      const tip = typeof f?.properties?.tip === 'string' ? f.properties.tip : '';
      if (!tip) { popup?.remove(); popup = null; return; }
      popup ??= new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'ge-tip' }).addTo(map);
      popup.setLngLat(e.lngLat).setText(tip);
    });
  });
  map.on('mouseout', () => { popup?.remove(); popup = null; });
}
