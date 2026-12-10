import { describe, it, expect, beforeEach } from 'vitest';
import type { Map } from 'maplibre-gl';
import type { AppState } from '../state';
import {
  createObserverLayer, localDay, localMidnight, shadowLength,
  OBSERVER_LAYER_IDS, OBSERVER_SOURCE_IDS, SUNPATH_LAYER_IDS, RAYS_LAYER_IDS,
  SUN_SRC, SHADOW_SRC, PATH_SRC, SHADOW, RAY, RING_PX, GNOMON,
  type MarkerFactory, type MarkerHandle, type ObserverLayer,
} from './observer';
import { bearing, distance, metersPerPixel } from './geodesy';

// ---------- fake map ----------
type Feature = GeoJSON.Feature;
class FakeMap {
  sources: Record<string, { data: GeoJSON.FeatureCollection; setData(d: GeoJSON.FeatureCollection): void }> = {};
  layers: Record<string, { spec: any; vis: string }> = {};
  handlers: Record<string, Set<() => void>> = {};
  zoom = 14;
  addSource(id: string, spec: any) {
    if (this.sources[id]) throw new Error(`dup source ${id}`);
    const src = { data: spec.data, setData(d: any) { src.data = d; } };
    this.sources[id] = src;
  }
  getSource(id: string) { return this.sources[id]; }
  removeSource(id: string) { if (!this.sources[id]) throw new Error(`no source ${id}`); delete this.sources[id]; }
  addLayer(spec: any) {
    if (this.layers[spec.id]) throw new Error(`dup layer ${spec.id}`);
    if (!this.sources[spec.source]) throw new Error(`missing source ${spec.source}`);
    this.layers[spec.id] = { spec, vis: spec.layout?.visibility ?? 'visible' };
  }
  getLayer(id: string) { return this.layers[id]; }
  removeLayer(id: string) { if (!this.layers[id]) throw new Error(`no layer ${id}`); delete this.layers[id]; }
  getLayoutProperty(id: string, p: string) { return p === 'visibility' ? this.layers[id]?.vis : undefined; }
  setLayoutProperty(id: string, p: string, v: string) { if (p === 'visibility') this.layers[id].vis = v; }
  getZoom() { return this.zoom; }
  on(ev: string, f: () => void) { (this.handlers[ev] ??= new Set()).add(f); }
  off(ev: string, f: () => void) { this.handlers[ev]?.delete(f); }
  fire(ev: string) { this.handlers[ev]?.forEach((f) => f()); }
  feats(src: string): Feature[] { return this.sources[src].data.features; }
  vis(id: string) { return this.layers[id].vis; }
}

interface FakeMarker extends MarkerHandle { kind: string; ll: [number, number] | null; visible: boolean; removed: boolean; html: string }
function fakeFactory(log: FakeMarker[]): MarkerFactory {
  return (_map, kind, html) => {
    const m: FakeMarker = {
      kind, html, ll: null, visible: true, removed: false,
      setLngLat(ll) { m.ll = ll; }, setHTML(h) { m.html = h; },
      setVisible(v) { m.visible = v; }, remove() { m.removed = true; },
    };
    log.push(m);
    return m;
  };
}

const DENVER = { lat: 39.7392, lon: -104.9903, name: 'Denver', timeZone: 'America/Denver' };
function state(p: Partial<AppState> = {}): AppState {
  return {
    time: new Date('2026-06-21T19:00:00Z'), live: false, playing: false, speed: 1,
    location: DENVER, basemap: 'hybrid', showNight: true, showSunPath: true, showRays: true,
    show3D: false, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun', ...p,
  };
}
const asMap = (m: FakeMap) => m as unknown as Map;
const lineEnd = (f: Feature) => {
  const c = (f.geometry as GeoJSON.LineString).coordinates;
  return c[c.length - 1] as [number, number];
};

let map: FakeMap;
let markers: FakeMarker[];
let layer: ObserverLayer;
beforeEach(() => {
  map = new FakeMap();
  markers = [];
  layer = createObserverLayer({ markerFactory: fakeFactory(markers) });
});

describe('observer layer', () => {
  it('uses only observer- ids and a ~140px ring radius at the current zoom', () => {
    layer.add(asMap(map), state());
    expect(layer.id).toBe('observer');
    for (const id of [...Object.keys(map.layers), ...Object.keys(map.sources)]) expect(id.startsWith('observer-')).toBe(true);
    expect(Object.keys(map.layers).sort()).toEqual([...OBSERVER_LAYER_IDS].sort());
    expect(layer.debug.radiusM).toBeCloseTo(RING_PX * metersPerPixel(DENVER.lat, 14), 6);
    const pin = markers.find((m) => m.kind === 'pin')!;
    expect(pin.ll).toEqual([DENVER.lon, DENVER.lat]);
    expect(markers.filter((m) => m.kind.startsWith('cardinal-')).map((m) => m.html)).toEqual(['N', 'E', 'S', 'W']);
  });

  it('Denver, June, solar noon: sun and highest path point are due south', () => {
    // Find solar noon (max elevation) from the layer's own day samples, then refine.
    layer.add(asMap(map), state());
    const top = layer.debug.today.reduce((a, b) => (b.el > a.el ? b : a));
    expect(top.az).toBeGreaterThan(170);
    expect(top.az).toBeLessThan(190);
    expect(top.el).toBeCloseTo(90 - 39.74 + 23.44, 0); // ≈ 73.7°
    // Refine noon to the minute and check the sun dot sits due south of the pin.
    let best = { t: top.t, el: -99 };
    for (let t = top.t - 10 * 60000; t <= top.t + 10 * 60000; t += 15000) {
      layer.update(asMap(map), state({ time: new Date(t) }), state());
      if (layer.debug.sun!.elevation > best.el) best = { t, el: layer.debug.sun!.elevation };
    }
    layer.update(asMap(map), state({ time: new Date(best.t) }), state());
    expect(layer.debug.sun!.azimuth).toBeCloseTo(180, 0);
    const [slon, slat] = (map.feats(SUN_SRC)[0].geometry as GeoJSON.Point).coordinates;
    expect(bearing(DENVER.lat, DENVER.lon, slat, slon)).toBeCloseTo(180, 0);
    // The today path contains a point due south of the observer.
    const pts = map.feats(PATH_SRC).flatMap((f) => (f.geometry as GeoJSON.LineString).coordinates);
    const south = pts.map(([lo, la]) => bearing(DENVER.lat, DENVER.lon, la, lo)).filter((b) => Math.abs(b - 180) < 3);
    expect(south.length).toBeGreaterThan(0);
  });

  it('shadow points opposite the sun with length ∝ 1/tan(el), capped at the ring', () => {
    layer.add(asMap(map), state({ time: new Date('2026-06-21T16:00:00Z') })); // ~10:00 MDT
    const { azimuth, elevation } = layer.debug.sun!;
    expect(elevation).toBeGreaterThan(0);
    const r = layer.debug.radiusM;
    const [lo, la] = lineEnd(map.feats(SHADOW_SRC)[0]);
    const b = bearing(DENVER.lat, DENVER.lon, la, lo);
    expect(Math.abs(((b - (azimuth + 180) + 540) % 360) - 180)).toBeLessThan(0.01);
    expect(distance(DENVER.lat, DENVER.lon, la, lo)).toBeCloseTo(Math.min(r, (GNOMON * r) / Math.tan((elevation * Math.PI) / 180)), 2);
    expect(map.vis(SHADOW)).toBe('visible');
    // Ray points toward the sun.
    const [rl, rt] = lineEnd(map.feats('observer-ray-src')[0]);
    expect(bearing(DENVER.lat, DENVER.lon, rt, rl)).toBeCloseTo(azimuth, 2);
    expect(shadowLength(1, 100)).toBe(100);
    expect(shadowLength(-5, 100)).toBe(0);
  });

  it('hides the shadow and shows a hollow "below horizon" sun at night', () => {
    layer.add(asMap(map), state({ time: new Date('2026-06-21T08:00:00Z') })); // 02:00 MDT
    expect(layer.debug.sun!.elevation).toBeLessThan(0);
    expect(map.feats(SHADOW_SRC)).toHaveLength(0);
    expect(map.vis(SHADOW)).toBe('none');
    expect(map.vis(RAY)).toBe('visible');
    const sunF = map.feats(SUN_SRC)[0];
    expect(sunF.properties!.below).toBe(true);
    const [lo, la] = (sunF.geometry as GeoJSON.Point).coordinates;
    expect(distance(DENVER.lat, DENVER.lon, la, lo)).toBeCloseTo(layer.debug.radiusM, 2); // on the ring
    const below = markers.find((m) => m.kind === 'below')!;
    expect(below.visible).toBe(true);
    expect(below.html).toBe('below horizon');
    // Back to daytime: shadow returns, label hides.
    layer.update(asMap(map), state(), state());
    expect(map.vis(SHADOW)).toBe('visible');
    expect(below.visible).toBe(false);
  });

  it('toggles: showSunPath hides path/seasons/sunrise/sunset; showRays hides ray/shadow', () => {
    layer.add(asMap(map), state());
    layer.update(asMap(map), state({ showSunPath: false }), state());
    for (const id of SUNPATH_LAYER_IDS) expect(map.vis(id)).toBe('none');
    for (const id of RAYS_LAYER_IDS) expect(map.vis(id)).toBe('visible');
    expect(map.vis('observer-sun')).toBe('visible');
    layer.update(asMap(map), state({ showRays: false }), state());
    for (const id of SUNPATH_LAYER_IDS) expect(map.vis(id)).toBe('visible');
    for (const id of RAYS_LAYER_IDS) expect(map.vis(id)).toBe('none');
    expect(map.vis('observer-ring')).toBe('visible');
  });

  it('recomputes paths only on location / local-date / zoom-bucket change', () => {
    layer.add(asMap(map), state());
    expect(layer.computeCount).toBe(1);
    // Same local day (Denver June 21 MDT = 06:00Z..06:00Z next day): only the sun moves.
    for (const iso of ['2026-06-21T20:00:00Z', '2026-06-22T05:59:00Z']) {
      layer.update(asMap(map), state({ time: new Date(iso) }), state());
    }
    expect(layer.computeCount).toBe(1);
    layer.update(asMap(map), state({ time: new Date('2026-06-22T06:01:00Z') }), state()); // local date rolls over
    expect(layer.computeCount).toBe(2);
    const moved = { ...DENVER, lat: 40, lon: -105 };
    layer.update(asMap(map), state({ time: new Date('2026-06-22T06:01:00Z'), location: moved }), state());
    expect(layer.computeCount).toBe(3);
    // Zoom: tiny change in the same bucket is ignored; a real change rebuilds via the zoom event.
    map.zoom = 14.01; map.fire('zoom');
    expect(layer.computeCount).toBe(3);
    const r0 = layer.debug.radiusM;
    map.zoom = 15; map.fire('zoom');
    expect(layer.computeCount).toBe(4);
    expect(layer.debug.radiusM).toBeCloseTo(r0 / 2, 6);
  });

  it('local day uses the location time zone, falling back to round(lon/15) when invalid', () => {
    const t = Date.parse('2026-06-21T05:30:00Z');
    expect(localDay(t, 'America/Denver', -105)).toEqual({ y: 2026, m: 6, d: 20, offsetMin: -360 });
    expect(localDay(t, 'Asia/Kolkata', 77)).toEqual({ y: 2026, m: 6, d: 21, offsetMin: 330 });
    expect(localDay(t, 'Not/AZone', -105)).toEqual({ y: 2026, m: 6, d: 20, offsetMin: -420 });
    expect(localDay(t, '', 150)).toEqual({ y: 2026, m: 6, d: 21, offsetMin: 600 });
  });

  it('local day and midnight are right for years 0 to 99', () => {
    const noon = new Date('0050-06-21T12:00:00Z').getTime();
    expect(localDay(noon, 'UTC', 0)).toEqual({ y: 50, m: 6, d: 21, offsetMin: 0 });
    expect(localMidnight(50, 6, 21, 'UTC', 0)).toBe(noon - 12 * 3600_000);
  });

  it('remove() cleans up everything and is idempotent; add() after remove works', () => {
    layer.add(asMap(map), state());
    layer.add(asMap(map), state()); // idempotent add
    expect(markers.filter((m) => m.kind === 'pin')).toHaveLength(1);
    layer.remove(asMap(map));
    expect(Object.keys(map.layers)).toHaveLength(0);
    expect(Object.keys(map.sources)).toHaveLength(0);
    expect(markers.every((m) => m.removed)).toBe(true);
    expect(map.handlers.zoom?.size ?? 0).toBe(0);
    expect(() => layer.remove(asMap(map))).not.toThrow();
    expect(() => layer.update(asMap(map), state(), state())).not.toThrow();
    layer.add(asMap(map), state());
    expect(Object.keys(map.sources).sort()).toEqual([...OBSERVER_SOURCE_IDS].sort());
    expect(map.handlers.zoom.size).toBe(1);
  });
});
