import { describe, it, expect } from 'vitest';
import {
  buildStyle, basemapVisibility, basemapLayers, basemapSources, applyBasemap, applyImagery, imageryCredit,
  imagerySource, validImageryKey, BASEMAPS, BASEMAP_LAYERS, BASEMAP_SOURCES, GIBS_TILES, ALL_BASEMAP_LAYERS,
  LAYER, SRC, SPACE_COLOR, SKY, type VisibilityTarget,
} from './style';
import type { Basemap } from '../state';

function fakeMap(style = buildStyle({ basemap: 'hybrid' })) {
  const vis: Record<string, unknown> = {};
  for (const l of style.layers) vis[l.id] = (l as any).layout?.visibility;
  const calls: [string, unknown][] = [];
  const map: VisibilityTarget & { calls: typeof calls; vis: typeof vis } = {
    calls, vis,
    getLayer: (id) => (id in vis ? { id } : undefined),
    getLayoutProperty: (id) => vis[id],
    setLayoutProperty: (id, _n, v) => { vis[id] = v; calls.push([id, v]); },
  };
  return map;
}

describe('map sources', () => {
  const KEY = 'AbCd1234efGH5678ijkl';
  const tilesOf = (style: ReturnType<typeof buildStyle>) =>
    Object.values(style.sources).flatMap((s: any) => s.tiles as string[]);

  it('every default source is NASA GIBS or the terrain bucket: no key, no watermarked service', () => {
    for (const key of [undefined, null, '', 'short', 'bad key&x=1', 'a/../b12345678']) {
      expect((imagerySource(key) as any).tiles).toEqual([GIBS_TILES]);
      expect(imageryCredit(key)).toContain('NASA');
      for (const b of BASEMAPS) {
        for (const t of tilesOf(buildStyle({ basemap: b, imageryKey: key }))) {
          expect(t).toMatch(/^https:\/\/(gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\/|s3\.amazonaws\.com\/elevation-tiles-prod\/)/);
          expect(t).not.toMatch(/key=|arcgis|esri|carto/i);
        }
      }
    }
  });

  it('each default basemap has its own NASA layer', () => {
    const src = basemapSources() as any;
    expect(src[SRC.satellite].tiles[0]).toContain('BlueMarble_ShadedRelief_Bathymetry');
    expect(src[SRC.streets].tiles[0]).toContain('OSM_Land_Water_Map');
    expect(src[SRC.dark].tiles[0]).toContain('VIIRS_Black_Marble');
    expect(src[SRC.labels].tiles[0]).toContain('Coastlines_15m');
    for (const id of BASEMAP_SOURCES) expect(src[id].attribution).toContain('NASA EOSDIS GIBS');
  });

  it("uses the user's own key for every basemap when one is supplied", () => {
    const src = basemapSources(KEY) as any;
    expect(src[SRC.satellite].tiles[0]).toBe(`https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${KEY}`);
    expect(src[SRC.hybrid].tiles[0]).toBe(`https://api.maptiler.com/maps/hybrid/256/{z}/{x}/{y}.jpg?key=${KEY}`);
    expect(src[SRC.streets].tiles[0]).toBe(`https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=${KEY}`);
    expect(src[SRC.dark].tiles[0]).toBe(`https://api.maptiler.com/maps/dataviz-dark/256/{z}/{x}/{y}.png?key=${KEY}`);
    expect(src[SRC.satellite].maxzoom).toBe(20);
    expect(src[SRC.satellite].attribution).toContain('MapTiler');
    expect(imageryCredit(KEY)).toContain('© MapTiler');
    expect(validImageryKey(KEY)).toBe(true);
  });

  it('with a key each basemap is one complete layer', () => {
    expect(basemapVisibility('hybrid', true)).toEqual({
      [LAYER.satellite]: 'none', [LAYER.hybrid]: 'visible', [LAYER.streets]: 'none', [LAYER.dark]: 'none', [LAYER.labels]: 'none',
    });
    const sigs = new Set(BASEMAPS.map((b) => [...basemapLayers(b, true)].sort().join(',')));
    expect(sigs.size).toBe(4);
    const plain = new Set(BASEMAPS.map((b) => [...basemapLayers(b)].sort().join(',')));
    expect(plain.size).toBe(4);
  });

  it('swaps every basemap source in place and puts each layer back where it was', () => {
    const style = buildStyle({ basemap: 'streets' });
    let order = [...style.layers.map((l) => l.id), 'night-fill', 'sun-path'];
    const vis = new Map<string, unknown>(style.layers.map((l) => [l.id, (l as any).layout?.visibility]));
    const sources = new Map<string, any>(Object.entries(style.sources));
    const map = {
      getStyle: () => ({ layers: order.map((id) => ({ id })) }),
      getLayer: (id: string) => (order.includes(id) ? { id } : undefined),
      getLayoutProperty: (id: string) => vis.get(id),
      setLayoutProperty: (id: string, _n: string, v: unknown) => { vis.set(id, v); },
      getSource: (id: string) => sources.get(id),
      removeLayer: (id: string) => { order = order.filter((x) => x !== id); },
      removeSource: (id: string) => { sources.delete(id); },
      addSource: (id: string, s: any) => { sources.set(id, s); },
      addLayer: (l: any, before?: string) => {
        const at = before ? order.indexOf(before) : order.length;
        expect(at).toBeGreaterThanOrEqual(0);
        order.splice(at, 0, l.id);
        vis.set(l.id, l.layout.visibility);
      },
    };
    const before = [...order];
    applyImagery(map, KEY, 'streets');
    expect(order).toEqual(before);
    expect(sources.get(SRC.streets).tiles[0]).toContain('maps/streets-v2');
    expect(sources.get(SRC.dem)).toBe(style.sources[SRC.dem]);
    expect(ALL_BASEMAP_LAYERS.filter((id) => vis.get(id) === 'visible')).toEqual([LAYER.streets]);

    // And back to NASA when the key goes away.
    applyImagery(map, null, 'hybrid');
    expect(order).toEqual(before);
    expect(sources.get(SRC.streets).tiles[0]).toContain('OSM_Land_Water_Map');
    expect(ALL_BASEMAP_LAYERS.filter((id) => vis.get(id) === 'visible')).toEqual([LAYER.satellite, LAYER.labels]);
  });
});

describe('buildStyle', () => {
  it('has a deep-space background first', () => {
    const s = buildStyle({ basemap: 'hybrid' });
    expect(s.layers[0]).toMatchObject({ id: LAYER.background, type: 'background' });
    expect((s.layers[0] as any).paint['background-color']).toBe(SPACE_COLOR);
  });

  it('contains every basemap raster layer, hillshade and DEM sources', () => {
    const s = buildStyle({ basemap: 'satellite' });
    const ids = s.layers.map((l) => l.id);
    for (const b of BASEMAPS) for (const id of BASEMAP_LAYERS[b]) expect(ids).toContain(id);
    expect(ids).toContain(LAYER.hillshade);
    expect(s.sources[SRC.dem]).toMatchObject({ type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 15 });
    expect(s.sources[SRC.satellite]).toMatchObject({ type: 'raster', maxzoom: 8, tileSize: 256 });
    expect((s.sources[SRC.satellite] as any).tiles[0]).toContain('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble');
    expect((s.sources[SRC.satellite] as any).attribution).toContain('NASA EOSDIS GIBS');
  });

  it('labels draw above hillshade, which draws above imagery', () => {
    const ids = buildStyle({ basemap: 'hybrid' }).layers.map((l) => l.id);
    expect(ids.indexOf(LAYER.satellite)).toBeLessThan(ids.indexOf(LAYER.hillshade));
    expect(ids.indexOf(LAYER.hillshade)).toBeLessThan(ids.indexOf(LAYER.labels));
  });

  it('tunes satellite saturation and contrast', () => {
    const sat = buildStyle({ basemap: 'hybrid' }).layers.find((l) => l.id === LAYER.satellite) as any;
    expect(sat.paint['raster-saturation']).toBeGreaterThan(0);
    expect(sat.paint['raster-contrast']).toBeGreaterThan(0);
  });

  it('projection follows the globe option', () => {
    expect(buildStyle({ basemap: 'hybrid' }).projection).toEqual({ type: 'globe' });
    expect(buildStyle({ basemap: 'hybrid', globe: false }).projection).toEqual({ type: 'mercator' });
  });

  it('keeps the zoomed-out atmosphere below full blend so it does not haze the disk', () => {
    // Measured: blend 1 lifts the dark basemap centre from [45,45,45] to [109,137,158].
    const a = SKY['atmosphere-blend'] as unknown[];
    expect(a.slice(0, 3)).toEqual(['interpolate', ['linear'], ['zoom']]);
    const stops = a.slice(3) as number[];
    expect(stops[1]).toBeGreaterThan(0.3);
    expect(stops[1]).toBeLessThanOrEqual(0.55);
    expect(stops[stops.length - 1]).toBe(0);
  });

  it.each(BASEMAPS)('initial visibility for %s matches the basemap', (b) => {
    const s = buildStyle({ basemap: b });
    for (const id of ALL_BASEMAP_LAYERS) {
      const l = s.layers.find((x) => x.id === id) as any;
      expect(l.layout.visibility).toBe(BASEMAP_LAYERS[b].includes(id) ? 'visible' : 'none');
    }
  });
});

describe('basemap switching', () => {
  it('hybrid = satellite + coastlines only', () => {
    expect(basemapVisibility('hybrid')).toEqual({
      [LAYER.satellite]: 'visible', [LAYER.hybrid]: 'none', [LAYER.streets]: 'none', [LAYER.dark]: 'none', [LAYER.labels]: 'visible',
    });
  });

  it('exactly the chosen layers are visible after each switch', () => {
    const m = fakeMap();
    const seq: Basemap[] = ['dark', 'streets', 'satellite', 'hybrid', 'dark'];
    for (const b of seq) {
      applyBasemap(m, b);
      const visible = ALL_BASEMAP_LAYERS.filter((id) => m.vis[id] === 'visible');
      expect(visible.sort()).toEqual([...BASEMAP_LAYERS[b]].sort());
    }
  });

  it('only touches layers whose visibility changes', () => {
    const m = fakeMap();
    expect(applyBasemap(m, 'hybrid')).toEqual([]);
    expect(applyBasemap(m, 'satellite')).toEqual([LAYER.labels]);
    expect(m.calls).toEqual([[LAYER.labels, 'none']]);
  });

  it('skips layers that are missing from the map', () => {
    const m = fakeMap();
    delete m.vis[LAYER.dark];
    expect(() => applyBasemap(m, 'dark')).not.toThrow();
  });
});
