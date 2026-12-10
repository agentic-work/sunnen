// The weather-frame picker, the map layers (on a fake map) and the engine
// that ties switches, time and view to requests and layers. No network.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStore, type AppState } from '../state';
import { createSourcePrefs } from '../sources/prefs';
import { createReadoutStore, createStatusStore } from '../sources/status';
import { createCallBudget, parseForecast, type GridSpec } from '../sources/openmeteo';
import { parseRadarIndex } from '../sources/rainviewer';
import { SourceError, type Net } from '../sources/net';
import { pickWeatherFrame, type PickInput, type WeatherFrame } from '../weather/frames';
import { beforeFor, type MapLike } from './mapx';
import { createWeatherLayer } from './weatherLayer';
import { createAuroraLayer, createOverlayLayers, createQuakeLayer } from './featureLayers';
import { createDataEngine } from './engine';
import imergDomains from '../sources/__fixtures__/gibs_imerg_domains.xml?raw';
import truecolorDomains from '../sources/__fixtures__/gibs_truecolor_domains.xml?raw';
import nexradMeta from '../sources/__fixtures__/iem_n0q.json';
import hrrrMeta from '../sources/__fixtures__/iem_hrrr.json';
import radarMaps from '../sources/__fixtures__/rainviewer_weather_maps.json';
import omPoints from '../sources/__fixtures__/openmeteo_point.json';
import usgsWeek from '../sources/__fixtures__/usgs_week.json';

const utc = (s: string) => Date.parse(s);
const H = 3_600_000;
const MIN = 60_000;
/** Five minutes after the newest recorded RainViewer frame. */
const NOW = utc('2026-12-07T15:15:00Z');
const radar = parseRadarIndex(radarMaps);
const grid3: GridSpec = { step: 15, lats: [51.48, 0, -30], lons: [0, 10, 150], key: 'test' };
const forecast = parseForecast(omPoints, grid3);

// ---------------------------------------------------------------------------

describe('weather frame picker', () => {
  const allOn = { imerg: true, iem: true, rainviewer: true, openmeteo: true };
  const avail = {
    imergLatest: utc('2026-12-07T10:30:00Z'), nexradLatest: utc('2026-12-07T16:05:00Z'), radar,
    hrrrRun: utc('2026-12-07T14:00:00Z'), forecast,
  };
  const world = { zoom: 2, lat: 20, lon: 0 };
  const kansas = { zoom: 5, lat: 39, lon: -98 };
  const pick = (over: Partial<PickInput>) => pickWeatherFrame({ t: NOW, now: NOW, ...world, on: allOn, avail, ...over });
  const frame = (over: Partial<PickInput>) => pick(over).frame as WeatherFrame;

  it('shows RainViewer radar for now and the last two hours, world-wide', () => {
    const f = frame({});
    expect(f).toMatchObject({ kind: 'observed', source: 'rainviewer', product: 'rainviewer', label: 'RainViewer radar mosaic' });
    expect(f.time).toBe(radar.frames[12].time);
    expect(f.tiles!.url).toContain('https://tilecache.rainviewer.com/v2/radar/');
    expect(frame({ t: NOW - 90 * MIN }).product).toBe('rainviewer');
  });

  it('shows IMERG for the older past, on the half hour, and says when it lags', () => {
    const f = frame({ t: utc('2026-12-03T08:47:00Z') });
    expect(f).toMatchObject({ kind: 'observed', source: 'gibs-imerg', product: 'imerg', time: utc('2026-12-03T08:30:00Z'), note: '' });
    expect(f.tiles!.url).toContain('/2026-12-03T08:30:00Z/');
    // Three hours ago is older than RainViewer keeps and newer than IMERG has.
    const lag = frame({ t: NOW - 3 * H, on: { ...allOn, rainviewer: false } });
    expect(lag.time).toBe(utc('2026-12-07T10:30:00Z'));
    expect(lag.note).toMatch(/IMERG arrives about 5 to 6 hours late.*2 h older/);
  });

  it('shows NEXRAD when zoomed in over the United States, for any past time', () => {
    const f = frame({ ...kansas, t: utc('2026-12-02T03:33:00Z') });
    expect(f).toMatchObject({ kind: 'observed', source: 'iem', product: 'nexrad', time: utc('2026-12-02T03:30:00Z') });
    expect(f.tiles!.url).toContain('USCOMP-N0Q-202612020330');
    expect(frame({ ...kansas }).time).toBe(utc('2026-12-07T15:15:00Z'));
    expect(frame({ ...kansas, avail: { ...avail, nexradLatest: utc('2026-12-07T15:05:00Z') } }).time).toBe(utc('2026-12-07T15:05:00Z'));
    // Not over the US, or zoomed out: no NEXRAD.
    expect(frame({ zoom: 5, lat: 51.48, lon: 0, t: NOW - 5 * H }).product).toBe('imerg');
    expect(frame({ ...kansas, zoom: 3, t: NOW - 5 * H }).product).toBe('imerg');
  });

  it('never shows an observation for the future, or a forecast for the past', () => {
    for (const hours of [1, 6, 30, 100, 167]) {
      const f = pick({ t: NOW + hours * H }).frame;
      if (f.kind !== 'none') expect(f.kind).toBe('forecast');
      const us = pick({ ...kansas, t: NOW + hours * H }).frame;
      if (us.kind !== 'none') expect(us.kind).toBe('forecast');
    }
    for (const hours of [0, 1, 6, 30, 100, 167]) {
      expect(pick({ t: NOW - hours * H }).frame.kind).toBe('observed');
      expect(pick({ ...kansas, t: NOW - hours * H }).frame.kind).toBe('observed');
    }
  });

  it('shows HRRR for the next 18 hours over the United States, labelled as a model', () => {
    const f = frame({ ...kansas, t: NOW + 4 * H });
    expect(f).toMatchObject({ kind: 'forecast', source: 'iem', product: 'hrrr', label: 'HRRR model reflectivity' });
    expect(f.note).toMatch(/model forecast.*not a radar picture/);
    expect(f.time).toBe(utc('2026-12-07T19:15:00Z'));
    expect(f.tiles!.url).toContain('hrrr::REFD-F0315-202612071400');
  });

  it('shows Open-Meteo for the rest of the future', () => {
    const f = frame({ t: forecast.times[20] - 10 * MIN, now: forecast.times[0] });
    expect(f).toMatchObject({ kind: 'forecast', source: 'openmeteo', product: 'openmeteo', hour: 20, time: forecast.times[20] });
    expect(f.note).toMatch(/not a radar picture/);
    expect(f.tiles).toBeUndefined();
    // Past the end of HRRR over the US it falls back to Open-Meteo.
    const late = frame({ ...kansas, now: forecast.times[0], t: forecast.times[0] + 30 * H, avail: { ...avail, hrrrRun: forecast.times[0] } });
    expect(late.product).toBe('openmeteo');
  });

  it('explains an empty map instead of drawing the wrong thing', () => {
    const none = (over: Partial<PickInput>) => { const f = pick(over).frame; expect(f.kind).toBe('none'); return (f as { note: string }).note; };
    const off = { imerg: false, iem: false, rainviewer: false, openmeteo: false };
    expect(none({ on: off })).toBe('No weather source is switched on.');
    expect(none({ t: NOW + 9 * 24 * H })).toMatch(/one week either side/);
    expect(none({ t: NOW - 9 * 24 * H })).toMatch(/one week either side/);
    expect(none({ t: NaN })).toMatch(/one week/);
    expect(none({ t: NOW + 2 * H, on: { ...off, imerg: true, rainviewer: true } })).toMatch(/cannot see the future/);
    expect(none({ t: NOW + 2 * H, on: { ...off, iem: true } })).toMatch(/Zoom in over the United States for the HRRR forecast/);
    expect(none({ ...kansas, t: NOW + 40 * H, on: { ...off, iem: true } })).toMatch(/reaches 18 hours ahead/);
    expect(none({ t: NOW - 5 * H, on: { ...off, rainviewer: true } })).toMatch(/only the last two hours.*IMERG/);
    expect(none({ t: NOW - 5 * H, on: { ...off, iem: true } })).toMatch(/Zoom in over the United States to see NEXRAD/);
    expect(none({ t: NOW - 5 * H, on: { ...off, openmeteo: true } })).toMatch(/nothing for the past/);
    expect(none({ t: NOW + 5 * H, on: { ...off, openmeteo: true }, avail: {} })).toBe('Loading the forecast…');
    expect(none({ t: NOW + 5 * H, on: { ...off, openmeteo: true }, avail: {}, errors: { forecast: 'Open-Meteo answered HTTP 429' } }))
      .toBe('the forecast is not available: Open-Meteo answered HTTP 429');
    expect(none({ t: NOW - 5 * H, on: { ...off, imerg: true }, avail: {} })).toBe('Loading IMERG precipitation…');
  });

  it('lists what must be loaded for the selected instant, and nothing else', () => {
    expect(pick({ avail: {} }).needs).toEqual(['radarIndex', 'imergLatest']);
    expect(pick({ ...kansas, avail: {} }).needs).toEqual(['nexradLatest', 'radarIndex', 'imergLatest']);
    expect(pick({ t: NOW - 3 * 24 * H, avail: {} }).needs).toEqual(['imergLatest']);
    expect(pick({ t: NOW + 3 * H, avail: {} }).needs).toEqual(['forecast']);
    expect(pick({ ...kansas, t: NOW + 3 * H, avail: {} }).needs).toEqual(['hrrrRun', 'forecast']);
    expect(pick({ on: { imerg: false, iem: false, rainviewer: false, openmeteo: false }, avail: {} }).needs).toEqual([]);
    expect(pick({}).needs).toEqual(['radarIndex']);
  });
});

// ---------------------------------------------------------------------------

interface FakeLayer { id: string; type: string; source: string; paint?: Record<string, unknown>; layout: Record<string, unknown> }
function fakeMap(base: string[] = ['basemap-satellite', 'basemap-labels', 'night-fill', 'subsolar-dot', 'observer-dot']) {
  const sources = new Map<string, { spec: Record<string, unknown>; setTiles: ReturnType<typeof vi.fn>; setData: ReturnType<typeof vi.fn> }>();
  const layers: FakeLayer[] = base.map((id) => ({ id, type: 'background', source: '', layout: {} }));
  const handlers = new Map<string, Set<(e: never) => void>>();
  const view = { zoom: 2, lat: 20, lng: 0, west: -180, south: -80, east: 180, north: 80 };
  const map: MapLike = {
    getSource: (id) => sources.get(id),
    addSource(id, spec) {
      if (sources.has(id)) throw new Error(`source ${id} exists`);
      const s = { spec: spec as unknown as Record<string, unknown>, setTiles: vi.fn((t: string[]) => { s.spec.tiles = t; }), setData: vi.fn((d: unknown) => { s.spec.data = d; }) };
      sources.set(id, s);
    },
    removeSource(id) {
      if (layers.some((l) => l.source === id)) throw new Error(`source ${id} is in use`);
      sources.delete(id);
    },
    getLayer: (id) => layers.find((l) => l.id === id),
    addLayer(layer, before) {
      const l = layer as unknown as FakeLayer;
      if (layers.some((x) => x.id === l.id)) throw new Error(`layer ${l.id} exists`);
      if (!sources.has(l.source)) throw new Error(`no source ${l.source}`);
      const at = before ? layers.findIndex((x) => x.id === before) : -1;
      const entry = { ...l, layout: {} };
      if (at >= 0) layers.splice(at, 0, entry); else layers.push(entry);
    },
    removeLayer(id) { const i = layers.findIndex((l) => l.id === id); if (i >= 0) layers.splice(i, 1); },
    setLayoutProperty(id, name, value) { layers.find((l) => l.id === id)!.layout[name] = value; },
    getLayersOrder: () => layers.map((l) => l.id),
    getZoom: () => view.zoom,
    getCenter: () => ({ lat: view.lat, lng: view.lng }),
    getBounds: () => ({ getWest: () => view.west, getSouth: () => view.south, getEast: () => view.east, getNorth: () => view.north }),
    on(type, f) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type)!.add(f); },
    off(type, f) { handlers.get(type)?.delete(f); },
  };
  const visible = (id: string) => !!layers.find((l) => l.id === id) && layers.find((l) => l.id === id)!.layout.visibility !== 'none';
  return {
    map, sources, layers, view, visible,
    order: () => layers.map((l) => l.id),
    mine: () => layers.map((l) => l.id).filter((id) => /^(wx|ov|quakes|aurora)-/.test(id)),
    shown: () => layers.map((l) => l.id).filter((id) => /^(wx|ov|quakes|aurora)-/.test(id) && visible(id)),
    fire: (type: string) => handlers.get(type)?.forEach((f) => f(undefined as never)),
    listeners: (type: string) => handlers.get(type)?.size ?? 0,
  };
}

const rasterFrame = (product: 'imerg' | 'nexrad' | 'rainviewer' | 'hrrr', url: string): WeatherFrame => ({
  kind: product === 'hrrr' ? 'forecast' : 'observed', source: 'iem', product, time: 0, label: '', note: '', tiles: { url, tileSize: 256, maxzoom: 6 },
});
const dotFrame: WeatherFrame = { kind: 'forecast', source: 'openmeteo', product: 'openmeteo', time: 0, label: '', note: '', hour: 0 };
const points = (n: number): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: Array.from({ length: n }, (_, i) => ({ type: 'Feature', properties: { mm: 1, step: 15 }, geometry: { type: 'Point', coordinates: [i, 0] } })),
});

describe('map layers', () => {
  it('keeps the stacking order whatever is added first', () => {
    const m = fakeMap();
    createQuakeLayer(m.map).set(points(1));
    createAuroraLayer(m.map).set({ type: 'FeatureCollection', features: [] });
    createWeatherLayer(m.map).show(rasterFrame('imerg', 'https://gibs.earthdata.nasa.gov/a/{z}/{y}/{x}.png'));
    createOverlayLayers(m.map).sync(new Map([['fires', '2026-12-06'], ['truecolor', '2026-12-06']]));
    expect(m.order()).toEqual([
      'basemap-satellite', 'ov-truecolor', 'ov-fires', 'basemap-labels', 'night-fill', 'wx-imerg', 'aurora-fill',
      'quakes-dot', 'quakes-pulse', 'subsolar-dot', 'observer-dot',
    ]);
    expect(beforeFor(m.map, 'wx-')).toBe('aurora-fill');
  });

  it('shows one weather product at a time and re-points tiles instead of rebuilding', () => {
    const m = fakeMap();
    const wx = createWeatherLayer(m.map);
    wx.show(rasterFrame('imerg', 'https://gibs.earthdata.nasa.gov/a/{z}/{y}/{x}.png'));
    wx.show(rasterFrame('imerg', 'https://gibs.earthdata.nasa.gov/b/{z}/{y}/{x}.png'));
    expect(m.sources.get('wx-imerg')!.setTiles).toHaveBeenCalledWith(['https://gibs.earthdata.nasa.gov/b/{z}/{y}/{x}.png']);
    wx.show(rasterFrame('imerg', 'https://gibs.earthdata.nasa.gov/b/{z}/{y}/{x}.png'));
    expect(m.sources.get('wx-imerg')!.setTiles).toHaveBeenCalledTimes(1);
    wx.show(rasterFrame('rainviewer', 'https://tilecache.rainviewer.com/v2/radar/x/512/{z}/{x}/{y}/2/1_1.png'));
    expect(m.shown()).toEqual(['wx-rainviewer']);
    wx.show(null);
    expect(m.shown()).toEqual([]);
    expect(wx.current()).toBe('');
  });

  it('draws forecasts in their own style: violet-shifted model radar and ringed dots', () => {
    const m = fakeMap();
    const wx = createWeatherLayer(m.map);
    wx.show(rasterFrame('nexrad', 'https://mesonet.agron.iastate.edu/c/n/{z}/{x}/{y}.png'));
    wx.show(rasterFrame('hrrr', 'https://mesonet.agron.iastate.edu/cache/h/{z}/{x}/{y}.png'));
    const paint = (id: string) => m.layers.find((l) => l.id === id)!.paint!;
    expect(paint('wx-nexrad')['raster-hue-rotate']).toBeUndefined();
    expect(paint('wx-hrrr')['raster-hue-rotate']).toBe(200);
    expect(paint('wx-hrrr')['raster-opacity']).toBeLessThan(paint('wx-nexrad')['raster-opacity'] as number);
    expect(m.shown()).toEqual(['wx-hrrr']);
    wx.show(dotFrame, points(3));
    expect(m.shown()).toEqual(['wx-forecast-dots', 'wx-forecast-dots-ring']);
    expect(m.layers.find((l) => l.id === 'wx-forecast-dots')!.type).toBe('circle');
    expect((m.sources.get('wx-forecast-dots')!.spec.data as GeoJSON.FeatureCollection).features).toHaveLength(3);
    wx.show(dotFrame, points(1));
    expect(m.sources.get('wx-forecast-dots')!.setData).toHaveBeenCalledTimes(1);
  });

  it('removes a product completely when its source is switched off', () => {
    const m = fakeMap();
    const wx = createWeatherLayer(m.map);
    wx.show(rasterFrame('imerg', 'https://gibs.earthdata.nasa.gov/a/{z}/{y}/{x}.png'));
    wx.show(dotFrame, points(2));
    wx.drop('imerg');
    expect(m.mine()).toEqual(['wx-forecast-dots', 'wx-forecast-dots-ring']);
    expect(m.sources.has('wx-imerg')).toBe(false);
    wx.drop('openmeteo');
    wx.drop('hrrr'); // never shown: nothing to do
    expect(m.mine()).toEqual([]);
    expect([...m.sources.keys()]).toEqual([]);
  });

  it('adds, re-dates and removes daily imagery overlays', () => {
    const m = fakeMap();
    const ov = createOverlayLayers(m.map);
    ov.sync(new Map([['nightlights', '2026-12-05']]));
    ov.sync(new Map([['nightlights', '2026-12-06'], ['fires', '2026-12-06']]));
    expect(m.sources.get('ov-nightlights')!.setTiles).toHaveBeenCalledTimes(1);
    expect((m.sources.get('ov-nightlights')!.spec.tiles as string[])[0]).toContain('/2026-12-06/');
    expect(m.sources.get('ov-fires')!.spec.tileSize).toBe(512);
    expect(ov.shown().sort()).toEqual(['fires', 'nightlights']);
    ov.sync(new Map([['fires', '2026-12-06']]));
    expect(m.mine()).toEqual(['ov-fires']);
    ov.remove();
    expect(m.mine()).toEqual([]);
    expect([...m.sources.keys()]).toEqual([]);
  });

  it('draws earthquakes with a ring on the fresh ones, and the aurora as a fill', () => {
    const m = fakeMap();
    const q = createQuakeLayer(m.map);
    q.set(points(4));
    q.set(points(2));
    expect(m.sources.get('quakes-points')!.setData).toHaveBeenCalledTimes(1);
    expect((m.layers.find((l) => l.id === 'quakes-pulse') as unknown as { filter: unknown }).filter).toEqual(['==', ['get', 'fresh'], true]);
    q.set(null);
    expect(m.shown()).toEqual([]);
    q.remove();
    const a = createAuroraLayer(m.map);
    a.set(points(0));
    expect(m.layers.find((l) => l.id === 'aurora-fill')!.type).toBe('fill');
    a.set(null);
    expect(m.visible('aurora-fill')).toBe(false);
    a.remove();
    expect(m.mine()).toEqual([]);
    expect([...m.sources.keys()]).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe('data engine', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  const memStorage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  };
  const state = (t: number): AppState => ({
    location: { lat: 51.4779, lon: 0, name: 'Greenwich', timeZone: 'UTC' }, time: new Date(t), live: false, playing: false, speed: 1,
    basemap: 'satellite', globe: true, show3D: false, showNight: true, showSunPath: true, showShadow: true,
  } as unknown as AppState);

  function setup(on: string[] = [], opts: { fail?: Record<string, string>; layers?: string[] } = {}) {
    const m = fakeMap();
    const store = createStore(state(NOW));
    const prefs = createSourcePrefs(memStorage());
    prefs.setOn('maptiler', false);
    prefs.setOn('openmeteo', false);
    for (const id of on) prefs.setOn(id, true);
    for (const id of opts.layers ?? []) prefs.setLayer(id, true);
    const status = createStatusStore();
    const readout = createReadoutStore();
    const asked: { id: string; url: string }[] = [];
    const answers: [string, unknown][] = [
      ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/IMERG', imergDomains],
      ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/', truecolorDomains],
      ['https://mesonet.agron.iastate.edu/data/gis/images/4326/USCOMP/', nexradMeta],
      ['https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/', hrrrMeta],
      ['https://api.rainviewer.com/', radarMaps],
      ['https://earthquake.usgs.gov/', usgsWeek],
    ];
    const get = async (id: string, url: string) => {
      if (!prefs.isOn(id)) throw new SourceError('off', 'off');
      asked.push({ id, url });
      if (opts.fail?.[id]) throw new SourceError(opts.fail[id], 'http', 503);
      if (id === 'openmeteo') {
        const n = url.split('latitude=')[1].split('&')[0].split(',').length;
        return Array.from({ length: n }, (_, i) => ({ hourly: { time: forecast.times.map((x) => x / 1000), precipitation: forecast.times.map((_x, hIdx) => (i % 5 === 0 && hIdx > 16 ? 1.5 : 0)) } }));
      }
      const hit = answers.find(([k]) => url.startsWith(k));
      if (!hit) throw new SourceError('could not reach it', 'network');
      return hit[1];
    };
    const net: Net = { getText: async (id, url) => String(await get(id, url)), getJSON: async <T>(id: string, url: string) => (await get(id, url)) as T };
    const engine = createDataEngine({ map: m.map, store, prefs, net, status, readout, budget: createCallBudget(memStorage()) });
    const settle = async (ms = 50) => { await vi.advanceTimersByTimeAsync(ms); };
    return { m, store, prefs, status, readout, asked, engine, settle };
  }

  it('makes no request and draws nothing while every source is off', async () => {
    const { m, asked, readout, status, store, settle } = setup();
    await settle(120_000); // well past the periodic refresh
    store.set({ time: new Date(NOW - 5 * H) });
    m.fire('moveend');
    await settle(5000);
    expect(asked).toEqual([]);
    expect(m.mine()).toEqual([]);
    expect(readout.get().weather).toMatchObject({ kind: 'none', note: 'No weather source is switched on.' });
    expect(readout.get().attributions).toEqual([]);
    for (const id of ['gibs-imerg', 'iem', 'rainviewer', 'openmeteo', 'usgs', 'swpc', 'gibs-overlays']) expect(status.of(id).state).toBe('off');
  });

  it('asks only the sources that are on, and only what the moment needs', async () => {
    const { asked, settle } = setup(['gibs-imerg', 'usgs']);
    await settle();
    expect(asked.map((a) => a.id).sort()).toEqual(['gibs-imerg', 'usgs']);
    await settle(20_000); // nothing is asked twice inside its lifetime
    expect(asked).toHaveLength(2);
  });

  it('shows live radar with its time, source and credit', async () => {
    const { m, readout, status, settle } = setup(['rainviewer', 'gibs-imerg']);
    await settle(2000);
    expect(m.shown()).toEqual(['wx-rainviewer']);
    expect(readout.get().weather).toMatchObject({ kind: 'observed', source: 'rainviewer', label: 'RainViewer radar mosaic', time: radar.frames[12].time });
    expect(readout.get().attributions).toEqual(['Weather data by RainViewer']);
    expect(status.of('rainviewer')).toMatchObject({ state: 'ok', detail: 'Working. 13 pictures, newest 15:10 UTC.' });
    expect(status.of('gibs-imerg')).toMatchObject({ state: 'ok', detail: 'Working. Newest picture 10:30 UTC.' });
  });

  it('follows the selected time: IMERG for yesterday, a forecast for tomorrow', async () => {
    const { m, store, readout, prefs, settle } = setup(['rainviewer', 'gibs-imerg', 'openmeteo']);
    await settle(2000);
    store.set({ time: new Date(utc('2026-12-06T09:10:00Z')) });
    await settle(2000);
    expect(m.shown()).toEqual(['wx-imerg']);
    expect((m.sources.get('wx-imerg')!.spec.tiles as string[])[0]).toContain('/2026-12-06T09:00:00Z/');
    expect(readout.get().weather).toMatchObject({ kind: 'observed', source: 'gibs-imerg', time: utc('2026-12-06T09:00:00Z') });
    expect(readout.get().attributions).toEqual(['Precipitation: NASA GPM IMERG (GIBS)']);

    store.set({ time: new Date(forecast.times[20] - 10 * MIN) });
    await settle(3000);
    expect(m.shown()).toEqual(['wx-forecast-dots', 'wx-forecast-dots-ring']);
    expect(readout.get().weather).toMatchObject({ kind: 'forecast', source: 'openmeteo', time: forecast.times[20] });
    expect(readout.get().weather.note).toMatch(/not a radar picture/);
    expect(readout.get().attributions).toEqual(['Weather data by Open-Meteo.com']);
    expect((m.sources.get('wx-forecast-dots')!.spec.data as GeoJSON.FeatureCollection).features.length).toBeGreaterThan(10);
    expect(prefs.isOn('openmeteo')).toBe(true);
  });

  it('uses NEXRAD and HRRR only when zoomed in over the United States', async () => {
    const { m, store, readout, asked, settle } = setup(['iem', 'gibs-imerg']);
    await settle(2000);
    expect(m.shown()).toEqual(['wx-imerg']);
    Object.assign(m.view, { zoom: 5, lat: 39, lng: -98, west: -110, south: 30, east: -86, north: 48 });
    m.fire('moveend');
    await settle(2000);
    expect(m.shown()).toEqual(['wx-nexrad']);
    expect(readout.get().weather).toMatchObject({ kind: 'observed', source: 'iem', label: 'NEXRAD radar mosaic', time: utc('2026-12-07T15:15:00Z') });
    store.set({ time: new Date(NOW + 4 * H) });
    await settle(2000);
    expect(m.shown()).toEqual(['wx-hrrr']);
    expect(readout.get().weather).toMatchObject({ kind: 'forecast', source: 'iem', label: 'HRRR model reflectivity' });
    expect(asked.filter((a) => a.id === 'iem').map((a) => a.url.split('/').pop())).toEqual(['n0q_0.json', 'refd_0000.json']);
  });

  it('does not hammer RainViewer while the time is dragged', async () => {
    const { m, store, settle } = setup(['rainviewer']);
    await settle(2000);
    const src = m.sources.get('wx-rainviewer')!;
    for (let i = 1; i <= 10; i++) {
      store.set({ time: new Date(NOW - i * 10 * MIN) });
      await settle(100);
    }
    expect(src.setTiles.mock.calls.length).toBeLessThanOrEqual(2);
    await settle(2000);
    expect((src.spec.tiles as string[])[0]).toContain(radar.frames[2].path);
  });

  it('shows the earthquakes that had happened by the selected time', async () => {
    const { m, store, readout, status, settle } = setup(['usgs']);
    await settle();
    expect(m.shown()).toEqual(['quakes-dot', 'quakes-pulse']);
    expect(readout.get().quakes).toMatchObject({ shown: 6, total: 6 });
    expect(readout.get().attributions).toEqual(['Earthquakes: USGS']);
    expect(status.of('usgs')).toMatchObject({ state: 'ok', detail: 'Working. 6 earthquakes in the past week.' });
    store.set({ time: new Date(1796578437347 + 1000) });
    await settle();
    expect(readout.get().quakes!.shown).toBe(1);
    expect((m.sources.get('quakes-points')!.spec.data as GeoJSON.FeatureCollection).features).toHaveLength(1);
  });

  it('shows the chosen daily imagery for the selected day', async () => {
    const { m, store, readout, status, prefs, settle } = setup(['gibs-overlays']);
    await settle();
    expect(status.of('gibs-overlays')).toMatchObject({ state: 'waiting', detail: 'On. Choose a layer below.' });
    expect(m.mine()).toEqual([]);
    prefs.setLayer('truecolor', true);
    store.set({ time: new Date(utc('2026-12-04T12:00:00Z')) });
    await settle();
    expect(m.mine()).toEqual(['ov-truecolor']);
    expect((m.sources.get('ov-truecolor')!.spec.tiles as string[])[0]).toContain('/2026-12-04/');
    expect(readout.get().attributions).toEqual(['Imagery: NASA EOSDIS GIBS']);
    expect(status.of('gibs-overlays')).toMatchObject({ state: 'ok', detail: 'Working. Showing 2026-12-04.' });
    prefs.setLayer('truecolor', false);
    await settle();
    expect(m.mine()).toEqual([]);
  });

  it('reports why a source is failing, and keeps the others working', async () => {
    const { m, status, readout, settle } = setup(['usgs', 'rainviewer'], { fail: { usgs: 'U.S. Geological Survey answered HTTP 503' } });
    await settle(2000);
    expect(status.of('usgs')).toEqual({ state: 'error', detail: 'U.S. Geological Survey answered HTTP 503' });
    expect(status.of('rainviewer').state).toBe('ok');
    expect(m.shown()).toEqual(['wx-rainviewer']);
    expect(readout.get().quakes).toBeNull();
  });

  it('does not retry a failing source in a loop', async () => {
    const { asked, settle } = setup(['usgs'], { fail: { usgs: 'down' } });
    await settle(45_000);
    expect(asked).toHaveLength(1);
    await settle(60_000);
    expect(asked.length).toBeLessThanOrEqual(3);
  });

  it('reports tiles that will not load, and recovers when they do', async () => {
    const { engine, status, settle } = setup(['gibs-imerg']);
    await settle();
    for (let i = 0; i < 4; i++) engine.noteTile('wx-imerg', false, 404);
    engine.noteTile('basemap-satellite', false, 500); // not one of ours
    await settle();
    expect(status.of('gibs-imerg')).toEqual({ state: 'error', detail: 'Map tiles are not loading (HTTP 404).' });
    engine.noteTile('wx-imerg', true);
    await settle();
    expect(status.of('gibs-imerg').state).toBe('ok');
  });

  it('forgets a source that is switched off: layers gone, no further requests', async () => {
    const { m, prefs, asked, status, readout, store, settle } = setup(['rainviewer', 'usgs', 'gibs-overlays'], { layers: ['fires'] });
    await settle(2000);
    expect(m.mine().sort()).toEqual(['ov-fires', 'quakes-dot', 'quakes-pulse', 'wx-rainviewer']);
    for (const id of ['rainviewer', 'usgs', 'gibs-overlays']) prefs.setOn(id, false);
    await settle();
    expect(m.mine()).toEqual([]);
    expect([...m.sources.keys()]).toEqual([]);
    expect(readout.get().attributions).toEqual([]);
    for (const id of ['rainviewer', 'usgs', 'gibs-overlays']) expect(status.of(id).state).toBe('off');
    const before = asked.length;
    store.set({ time: new Date(NOW - 30 * MIN) });
    await settle(300_000);
    expect(asked).toHaveLength(before);
  });

  it('stops everything when destroyed', async () => {
    const { m, engine, asked, store, settle } = setup(['rainviewer', 'usgs']);
    await settle(2000);
    engine.destroy();
    expect(m.mine()).toEqual([]);
    expect(m.listeners('moveend')).toBe(0);
    const before = asked.length;
    store.set({ time: new Date(NOW - 20 * MIN) });
    await settle(600_000);
    expect(asked).toHaveLength(before);
  });
});
