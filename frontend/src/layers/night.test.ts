import { describe, it, expect, afterEach, vi } from 'vitest';
import type { Map as MLMap } from 'maplibre-gl';
import type { AppState } from '../state';
import {
  createNightLayer,
  NIGHT_LAYER_IDS,
  NIGHT_SOURCE_IDS,
  NIGHT_BANDS,
  NIGHT_COLOR,
  RECOMPUTE_MS,
  combinedNightOpacity,
  fillSrc,
  TERM_SRC,
  splitAtAntimeridian,
} from './night';
import { nightLayer } from './night';

/** Minimal fake of the maplibre Map surface used by the layers; records calls. */
class FakeMap {
  sources = new globalThis.Map<string, { spec: any; data: any; setDataCalls: number }>();
  layers: { id: string; spec: any; layout: Record<string, any> }[] = [];
  calls: { fn: string; args: any[] }[] = [];

  constructor(preLayers: string[] = []) {
    for (const id of preLayers) this.layers.push({ id, spec: { id }, layout: {} });
  }
  private rec(fn: string, args: any[]) {
    this.calls.push({ fn, args });
  }
  count(fn: string) {
    return this.calls.filter((c) => c.fn === fn).length;
  }
  getSource(id: string) {
    const s = this.sources.get(id);
    if (!s) return undefined;
    return {
      setData: (d: any) => {
        this.rec('setData', [id, d]);
        s.data = d;
        s.setDataCalls++;
      },
    };
  }
  addSource(id: string, spec: any) {
    this.rec('addSource', [id, spec]);
    if (this.sources.has(id)) throw new Error(`source ${id} exists`);
    this.sources.set(id, { spec, data: spec.data, setDataCalls: 0 });
  }
  removeSource(id: string) {
    this.rec('removeSource', [id]);
    if (!this.sources.delete(id)) throw new Error(`no source ${id}`);
  }
  getLayer(id: string) {
    return this.layers.find((l) => l.id === id);
  }
  addLayer(spec: any, before?: string) {
    this.rec('addLayer', [spec, before]);
    if (this.getLayer(spec.id)) throw new Error(`layer ${spec.id} exists`);
    const l = { id: spec.id, spec, layout: { ...(spec.layout ?? {}) } };
    const i = before ? this.layers.findIndex((x) => x.id === before) : -1;
    if (i >= 0) this.layers.splice(i, 0, l);
    else this.layers.push(l);
  }
  removeLayer(id: string) {
    this.rec('removeLayer', [id]);
    const i = this.layers.findIndex((l) => l.id === id);
    if (i < 0) throw new Error(`no layer ${id}`);
    this.layers.splice(i, 1);
  }
  setLayoutProperty(id: string, name: string, value: any) {
    this.rec('setLayoutProperty', [id, name, value]);
    const l = this.getLayer(id);
    if (!l) throw new Error(`no layer ${id}`);
    l.layout[name] = value;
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

const T0 = new Date('2026-06-21T08:24:00Z');

function state(patch: Partial<AppState> = {}): AppState {
  return {
    time: T0,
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
const at = (ms: number) => new Date(T0.getTime() + ms);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('nightLayer', () => {
  it('exports the singleton with id "night"', () => {
    expect(nightLayer.id).toBe('night');
  });

  it('add() creates the expected sources and layers', () => {
    const m = new FakeMap();
    const L = createNightLayer();
    L.add(m.asMap(), state());
    expect(NIGHT_LAYER_IDS).toEqual([
      'night-fill-0',
      'night-fill-6',
      'night-fill-12',
      'night-fill-18',
      'night-terminator-glow',
      'night-terminator-line',
    ]);
    expect(m.getLayersOrder()).toEqual(NIGHT_LAYER_IDS);
    expect([...m.sources.keys()].sort()).toEqual([...NIGHT_SOURCE_IDS].sort());
    for (const id of NIGHT_SOURCE_IDS) expect(m.sources.get(id)!.setDataCalls).toBe(1);
    expect(L.computeCount).toBe(1);
    // calling add twice must not throw (guards) and must not duplicate
    L.add(m.asMap(), state());
    expect(m.getLayersOrder()).toEqual(NIGHT_LAYER_IDS);
  });

  it('styles: 4 fills of #050a1e reaching ~0.55-0.6, 2px gold line + blurred glow', () => {
    const m = new FakeMap();
    createNightLayer().add(m.asMap(), state());
    const fills = m.layers.filter((l) => l.spec.type === 'fill');
    expect(fills).toHaveLength(4);
    for (const f of fills) expect(f.spec.paint['fill-color']).toBe(NIGHT_COLOR);
    const c = combinedNightOpacity();
    expect(c).toBeGreaterThanOrEqual(0.55);
    expect(c).toBeLessThanOrEqual(0.6);
    const line = m.getLayer('night-terminator-line')!.spec;
    expect(line.type).toBe('line');
    expect(line.paint['line-width']).toBe(2);
    const glow = m.getLayer('night-terminator-glow')!.spec;
    expect(glow.paint['line-blur']).toBeGreaterThan(0);
    expect(glow.paint['line-width']).toBeGreaterThan(line.paint['line-width']);
  });

  it('inserts before the first observer- layer', () => {
    const m = new FakeMap(['basemap', 'observer-path', 'observer-ray']);
    createNightLayer().add(m.asMap(), state());
    const addCalls = m.calls.filter((c) => c.fn === 'addLayer');
    for (const c of addCalls) expect(c.args[1]).toBe('observer-path');
    expect(m.getLayersOrder()).toEqual(['basemap', ...NIGHT_LAYER_IDS, 'observer-path', 'observer-ray']);
  });

  it('time change < 30 s does not recompute; >= 30 s does', () => {
    const m = new FakeMap();
    const L = createNightLayer();
    const s0 = state();
    L.add(m.asMap(), s0);
    const setData0 = m.count('setData');
    expect(L.computeCount).toBe(1);

    const s1 = state({ time: at(RECOMPUTE_MS - 1) });
    L.update(m.asMap(), s1, s0);
    const s1b = state({ time: at(-(RECOMPUTE_MS - 1)) });
    L.update(m.asMap(), s1b, s1);
    expect(L.computeCount).toBe(1);
    expect(m.count('setData')).toBe(setData0);

    const s2 = state({ time: at(RECOMPUTE_MS) });
    L.update(m.asMap(), s2, s1b);
    expect(L.computeCount).toBe(2);
    expect(m.count('setData')).toBe(setData0 + NIGHT_SOURCE_IDS.length);

    // backwards jumps count too
    L.update(m.asMap(), state({ time: T0 }), s2);
    expect(L.computeCount).toBe(3);
  });

  it('showNight=false hides every night layer and stops recomputing; true restores', () => {
    const m = new FakeMap();
    const L = createNightLayer();
    const s0 = state();
    L.add(m.asMap(), s0);
    const s1 = state({ showNight: false });
    L.update(m.asMap(), s1, s0);
    for (const id of NIGHT_LAYER_IDS) expect(m.getLayer(id)!.layout.visibility).toBe('none');

    const s2 = state({ showNight: false, time: at(10 * RECOMPUTE_MS) });
    L.update(m.asMap(), s2, s1);
    expect(L.computeCount).toBe(1);

    const s3 = state({ showNight: true, time: at(10 * RECOMPUTE_MS) });
    L.update(m.asMap(), s3, s2);
    for (const id of NIGHT_LAYER_IDS) expect(m.getLayer(id)!.layout.visibility).toBe('visible');
    expect(L.computeCount).toBe(2);
  });

  it('add() with showNight=false starts hidden', () => {
    const m = new FakeMap();
    createNightLayer().add(m.asMap(), state({ showNight: false }));
    for (const id of NIGHT_LAYER_IDS) expect(m.getLayer(id)!.layout.visibility).toBe('none');
  });

  it('recomputes at most once per animation frame', () => {
    const queue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queue.push(cb);
      return queue.length;
    });
    const m = new FakeMap();
    const L = createNightLayer();
    const s0 = state();
    L.add(m.asMap(), s0); // compute #1, locks the frame
    const s1 = state({ time: at(RECOMPUTE_MS) });
    const s2 = state({ time: at(5 * RECOMPUTE_MS) });
    L.update(m.asMap(), s1, s0);
    L.update(m.asMap(), s2, s1);
    expect(L.computeCount).toBe(1);
    queue.shift()!(0); // next frame: latest deferred state applied once
    expect(L.computeCount).toBe(2);
    const termData = m.sources.get(TERM_SRC)!.data;
    expect(termData.features).toHaveLength(1);
  });

  it('GeoJSON fills are valid closed rings and the terminator is a valid line', () => {
    for (const iso of ['2026-06-21T08:24:00Z', '2026-12-21T20:50:00Z', '2026-03-20T14:46:00Z', '2026-10-04T23:59:00Z']) {
      const m = new FakeMap();
      createNightLayer().add(m.asMap(), state({ time: new Date(iso) }));
      for (const e of NIGHT_BANDS) {
        const fc = m.sources.get(fillSrc(e))!.data;
        expect(fc.type).toBe('FeatureCollection');
        expect(fc.features).toHaveLength(1);
        const g = fc.features[0].geometry;
        expect(g.type).toBe('MultiPolygon');
        expect(g.coordinates.length).toBeGreaterThan(0);
        for (const poly of g.coordinates) {
          expect(poly.length).toBeGreaterThan(0);
          for (const ring of poly) {
            expect(ring.length).toBeGreaterThanOrEqual(4);
            expect(ring[0]).toEqual(ring[ring.length - 1]);
            for (const [lon, lat] of ring) {
              expect(Number.isFinite(lon) && Number.isFinite(lat)).toBe(true);
              expect(lon).toBeGreaterThanOrEqual(-180);
              expect(lon).toBeLessThanOrEqual(180);
              expect(lat).toBeGreaterThanOrEqual(-90);
              expect(lat).toBeLessThanOrEqual(90);
            }
          }
        }
      }
      const t = m.sources.get(TERM_SRC)!.data.features[0].geometry;
      expect(t.type).toBe('MultiLineString');
      const pts = t.coordinates.flat();
      expect(pts.length).toBeGreaterThan(300);
      for (const line of t.coordinates) {
        for (let i = 1; i < line.length; i++) expect(Math.abs(line[i][0] - line[i - 1][0])).toBeLessThanOrEqual(180);
      }
    }
  });

  it('splitAtAntimeridian breaks lines at lon jumps', () => {
    const parts = splitAtAntimeridian([
      [170, 0],
      [179, 1],
      [-179, 2],
      [-170, 3],
    ]);
    expect(parts).toEqual([
      [
        [170, 0],
        [179, 1],
      ],
      [
        [-179, 2],
        [-170, 3],
      ],
    ]);
  });

  it('remove() is idempotent and update() after remove is a no-op', () => {
    const m = new FakeMap(['observer-x']);
    const L = createNightLayer();
    const s0 = state();
    L.add(m.asMap(), s0);
    L.remove(m.asMap());
    expect(m.getLayersOrder()).toEqual(['observer-x']);
    expect(m.sources.size).toBe(0);
    expect(() => L.remove(m.asMap())).not.toThrow();
    expect(m.count('removeLayer')).toBe(NIGHT_LAYER_IDS.length);
    expect(m.count('removeSource')).toBe(NIGHT_SOURCE_IDS.length);
    expect(() => L.update(m.asMap(), state({ time: at(RECOMPUTE_MS * 9) }), s0)).not.toThrow();
    // re-adding after removal works
    L.add(m.asMap(), s0);
    expect(m.getLayersOrder()).toEqual([...NIGHT_LAYER_IDS, 'observer-x']);
  });
});
