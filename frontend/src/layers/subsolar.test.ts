// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Map as MLMap } from 'maplibre-gl';
import type { AppState } from '../state';

const { markers, FakeMarker } = vi.hoisted(() => {
  const markers: any[] = [];
  class FakeMarker {
    opts: any;
    lngLat: [number, number] | null = null;
    added = false;
    removeCalls = 0;
    constructor(opts: any) {
      this.opts = opts;
      markers.push(this);
    }
    setLngLat(ll: [number, number]) {
      this.lngLat = ll;
      return this;
    }
    addTo() {
      this.added = true;
      return this;
    }
    remove() {
      this.added = false;
      this.removeCalls++;
      return this;
    }
    getElement() {
      return this.opts.element as HTMLElement;
    }
  }
  return { markers: markers as InstanceType<typeof FakeMarker>[], FakeMarker };
});
vi.mock('maplibre-gl', () => ({ default: { Marker: FakeMarker }, Marker: FakeMarker }));

import {
  createSubsolarLayer,
  subsolarLayer,
  SUBSOLAR_LAYER_IDS,
  SUBSOLAR_SOURCE_IDS,
  SUBSOLAR_SRC,
  PARALLEL_SRC,
  labelText,
} from './subsolar';
import { subsolarPoint } from '../sun';

class FakeMap {
  sources = new globalThis.Map<string, { data: any; setDataCalls: number }>();
  layers: { id: string; spec: any }[] = [];
  calls: { fn: string; args: any[] }[] = [];
  constructor(pre: string[] = []) {
    for (const id of pre) this.layers.push({ id, spec: { id } });
  }
  count(fn: string) {
    return this.calls.filter((c) => c.fn === fn).length;
  }
  getSource(id: string) {
    const s = this.sources.get(id);
    if (!s) return undefined;
    return {
      setData: (d: any) => {
        this.calls.push({ fn: 'setData', args: [id, d] });
        s.data = d;
        s.setDataCalls++;
      },
    };
  }
  addSource(id: string, spec: any) {
    this.calls.push({ fn: 'addSource', args: [id] });
    if (this.sources.has(id)) throw new Error(`source ${id} exists`);
    this.sources.set(id, { data: spec.data, setDataCalls: 0 });
  }
  removeSource(id: string) {
    this.calls.push({ fn: 'removeSource', args: [id] });
    if (!this.sources.delete(id)) throw new Error(`no source ${id}`);
  }
  getLayer(id: string) {
    return this.layers.find((l) => l.id === id);
  }
  addLayer(spec: any, before?: string) {
    this.calls.push({ fn: 'addLayer', args: [spec.id, before] });
    if (this.getLayer(spec.id)) throw new Error(`layer ${spec.id} exists`);
    const i = before ? this.layers.findIndex((l) => l.id === before) : -1;
    if (i >= 0) this.layers.splice(i, 0, { id: spec.id, spec });
    else this.layers.push({ id: spec.id, spec });
  }
  removeLayer(id: string) {
    this.calls.push({ fn: 'removeLayer', args: [id] });
    const i = this.layers.findIndex((l) => l.id === id);
    if (i < 0) throw new Error(`no layer ${id}`);
    this.layers.splice(i, 1);
  }
  getLayersOrder() {
    return this.layers.map((l) => l.id);
  }
  getStyle() {
    return { layers: this.layers.map((l) => l.spec) };
  }
  asMap() {
    return this as unknown as MLMap;
  }
}

const SOLSTICE = new Date('2026-06-21T08:24:00Z'); // June solstice 2026

function state(patch: Partial<AppState> = {}): AppState {
  return {
    time: SOLSTICE,
    live: false,
    playing: false,
    speed: 3600,
    location: { lat: 0, lon: 0, name: 'x', timeZone: 'UTC' },
    basemap: 'hybrid',
    showNight: true,
    showSunPath: true,
    showRays: true,
    show3D: false,
    globe: true,
    view: 'map',
    spaceScale: 'earth',
    spaceFrame: 'sun',
    ...patch,
  };
}

beforeEach(() => {
  markers.length = 0;
});

describe('subsolarLayer', () => {
  it('exports the singleton with id "subsolar"', () => {
    expect(subsolarLayer.id).toBe('subsolar');
  });

  it('add() creates the expected ids, stacked circles and dashed parallel', () => {
    const m = new FakeMap();
    createSubsolarLayer().add(m.asMap(), state());
    expect(SUBSOLAR_LAYER_IDS).toEqual(['subsolar-parallel', 'subsolar-glow', 'subsolar-halo', 'subsolar-core']);
    expect(m.getLayersOrder()).toEqual(SUBSOLAR_LAYER_IDS);
    expect([...m.sources.keys()].sort()).toEqual([...SUBSOLAR_SOURCE_IDS].sort());
    const spec = (id: string) => m.getLayer(id)!.spec;
    expect(spec('subsolar-parallel').type).toBe('line');
    expect(spec('subsolar-parallel').paint['line-dasharray']).toBeDefined();
    for (const id of ['subsolar-glow', 'subsolar-halo', 'subsolar-core']) expect(spec(id).type).toBe('circle');
    expect(spec('subsolar-glow').paint['circle-radius']).toBeGreaterThan(spec('subsolar-halo').paint['circle-radius']);
    expect(spec('subsolar-halo').paint['circle-radius']).toBeGreaterThan(spec('subsolar-core').paint['circle-radius']);
    expect(spec('subsolar-glow').paint['circle-blur']).toBeGreaterThan(0);
    // no symbol layers (style has no glyphs)
    expect(m.layers.some((l) => l.spec.type === 'symbol')).toBe(false);
    // add twice is guarded
    expect(() => createSubsolarLayer().add(m.asMap(), state())).not.toThrow();
  });

  it('inserts before the first observer- layer', () => {
    const m = new FakeMap(['basemap', 'observer-a']);
    createSubsolarLayer().add(m.asMap(), state());
    expect(m.getLayersOrder()).toEqual(['basemap', ...SUBSOLAR_LAYER_IDS, 'observer-a']);
  });

  it('subsolar point at the 2026 June solstice is ~23.4°N; label + marker reflect it', () => {
    const p = subsolarPoint(SOLSTICE);
    expect(p.lat).toBeCloseTo(23.44, 1);
    const m = new FakeMap();
    const L = createSubsolarLayer();
    L.add(m.asMap(), state());
    expect(L.last!.lat).toBeCloseTo(23.44, 1);
    const pt = m.sources.get(SUBSOLAR_SRC)!.data.features[0].geometry;
    expect(pt.type).toBe('Point');
    expect(pt.coordinates[1]).toBeCloseTo(23.44, 1);
    const par = m.sources.get(PARALLEL_SRC)!.data.features[0].geometry;
    expect(par.type).toBe('LineString');
    expect(par.coordinates[0][0]).toBe(-180);
    expect(par.coordinates[par.coordinates.length - 1][0]).toBe(180);
    for (const [, lat] of par.coordinates) expect(lat).toBe(pt.coordinates[1]);

    expect(markers).toHaveLength(1);
    const mk = markers[0];
    expect(mk.added).toBe(true);
    expect(mk.lngLat![1]).toBeCloseTo(23.44, 1);
    const text = mk.getElement().textContent!;
    expect(text).toContain('Sun overhead');
    expect(text).toContain('Declination 23.4°N');
    expect(labelText({ lat: -23.44, lon: -45 })).toEqual({
      title: 'Sun overhead',
      coords: '23.4°S, 45.0°W',
      decl: 'Declination 23.4°S',
    });
  });

  it('updates on every frame (every update call), even for tiny time changes', () => {
    const m = new FakeMap();
    const L = createSubsolarLayer();
    const s0 = state();
    L.add(m.asMap(), s0);
    const n0 = m.sources.get(SUBSOLAR_SRC)!.setDataCalls;
    const s1 = state({ time: new Date(SOLSTICE.getTime() + 1000) });
    L.update(m.asMap(), s1, s0);
    const s2 = state({ time: new Date(SOLSTICE.getTime() + 6 * 3600_000) });
    L.update(m.asMap(), s2, s1);
    expect(m.sources.get(SUBSOLAR_SRC)!.setDataCalls).toBe(n0 + 2);
    // 6 h later the sun has moved ~90° west
    const lon0 = subsolarPoint(SOLSTICE).lon;
    let d = lon0 - L.last!.lon;
    d = ((d % 360) + 360) % 360;
    expect(d).toBeGreaterThan(85);
    expect(d).toBeLessThan(95);
    expect(markers[0].lngLat![0]).toBeCloseTo(L.last!.lon, 6);
  });

  it('remove() is idempotent, removes the marker, and update() after remove is a no-op', () => {
    const m = new FakeMap(['observer-x']);
    const L = createSubsolarLayer();
    const s0 = state();
    L.add(m.asMap(), s0);
    L.remove(m.asMap());
    expect(m.getLayersOrder()).toEqual(['observer-x']);
    expect(m.sources.size).toBe(0);
    expect(markers[0].removeCalls).toBe(1);
    expect(markers[0].added).toBe(false);
    expect(() => L.remove(m.asMap())).not.toThrow();
    expect(markers[0].removeCalls).toBe(1);
    expect(m.count('removeLayer')).toBe(SUBSOLAR_LAYER_IDS.length);
    expect(m.count('removeSource')).toBe(SUBSOLAR_SOURCE_IDS.length);
    expect(() => L.update(m.asMap(), state({ time: new Date(0) }), s0)).not.toThrow();
    expect(m.count('setData')).toBe(2); // only the initial render
    // re-add creates a fresh marker
    L.add(m.asMap(), s0);
    expect(markers).toHaveLength(2);
    expect(m.getLayersOrder()).toEqual([...SUBSOLAR_LAYER_IDS, 'observer-x']);
  });
});
