// The data engine: keeps the map's live-data layers in step with the selected
// time, the map view and the data-source switches.
//
// - A source that is off has no layers, no cached data and makes no requests.
// - Everything remote goes through Net (allow-list, timeout, size limit) and a
//   Resource (time-to-live, one request at a time, no retry storms).
// - The engine writes each source's live status and a readout of what is on
//   the map, which the settings panel and the weather bar display.
import type { Store } from '../state';
import { SourceError, type Net } from '../sources/net';
import type { SourcePrefsStore } from '../sources/prefs';
import { NO_WEATHER, type LiveReadout, type ReadoutStore, type SourceStatus, type StatusStore } from '../sources/status';
import { createResource, type Resource } from '../sources/resource';
import { sourceById } from '../sources/registry';
import { hhmmUtc, saneTime } from '../sources/sane';
import { OVERLAYS, fetchImergLatest, fetchOverlayLatest, overlayDay } from '../sources/gibs';
import { fetchHrrrRun, fetchNexradLatest } from '../sources/iem';
import { fetchRadarIndex, type RadarIndex } from '../sources/rainviewer';
import {
  createCallBudget, fetchForecast, forecastDots, forecastGrid, type CallBudget, type Forecast, type GridSpec,
} from '../sources/openmeteo';
import { fetchQuakes, quakesAt, strongQuakes, type Quake } from '../sources/usgs';
import { auroraPolygons, auroraValidAt, fetchAurora, type AuroraGrid } from '../sources/swpc';
import { pickWeatherFrame, type Need, type Product, type WeatherFrame } from '../weather/frames';
import { createWeatherLayer } from './weatherLayer';
import { createAuroraLayer, createOverlayLayers, createQuakeLayer } from './featureLayers';
import type { MapLike } from './mapx';
import type { Feature } from './features';

const MIN = 60_000;

/** How long to wait before switching a product's tiles again (RainViewer allows 100 requests a minute). */
const SWITCH_MS: Record<Product, number> = { imerg: 200, nexrad: 200, hrrr: 200, rainviewer: 1200, openmeteo: 0 };
/** A new forecast grid is only asked for once the view has rested this long. */
const GRID_SETTLE_MS = 900;
const MAX_GRIDS = 6;

export interface EngineDeps {
  map: MapLike;
  store: Store;
  prefs: SourcePrefsStore;
  net: Net;
  status: StatusStore;
  readout: ReadoutStore;
  now?: () => number;
  budget?: CallBudget;
  /** Extra features (storm tracks, satellites): see ./features. */
  features?: ((ctx: FeatureCtx) => Feature)[];
}

export interface FeatureCtx {
  map: MapLike;
  net: Net;
  now: () => number;
  /** Ask the engine to look again (data arrived). */
  kick: () => void;
}

export interface DataEngine {
  /** Re-evaluate now (tests; the engine also does this on every change). */
  refresh(): void;
  /** A tile of one of the engine's map sources loaded or failed. */
  noteTile(sourceId: string, ok: boolean, httpStatus?: number): void;
  destroy(): void;
}

const hhmm = hhmmUtc;
const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

export function createDataEngine(d: EngineDeps): DataEngine {
  const { map, store, prefs, net, status, readout } = d;
  const now = d.now ?? Date.now;
  const budget = d.budget ?? createCallBudget(typeof localStorage !== 'undefined' ? localStorage : null);
  let destroyed = false;
  let queued = false;
  const kick = () => {
    if (destroyed || queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      if (destroyed) return;
      // One bad answer must not stop the other layers from updating.
      try { evaluate(); } catch (e) { console.error(`[data] ${e instanceof Error ? e.message : 'evaluation failed'}`); }
    }, 0);
  };
  const res = <T>(load: () => Promise<T>, ttlMs: number, retryMs = MIN): Resource<T> =>
    createResource(load, { ttlMs, retryMs, onChange: kick });

  // ---- remote state
  const imergLatest = res(() => fetchImergLatest(net, now()), 10 * MIN);
  const nexradLatest = res(() => fetchNexradLatest(net), 2 * MIN);
  const radarIndex = res<RadarIndex>(() => fetchRadarIndex(net), 5 * MIN);
  const hrrrRun = res(() => fetchHrrrRun(net), 15 * MIN);
  const quakes = res<Quake[]>(() => fetchQuakes(net), 5 * MIN);
  const aurora = res<AuroraGrid>(() => fetchAurora(net), 5 * MIN);
  const overlayLatest = new Map(OVERLAYS.map((def) => [def.id, res(() => fetchOverlayLatest(net, def, now()), 60 * MIN, 5 * MIN)]));
  const forecasts = new Map<string, Resource<Forecast>>();
  let lastForecast: Forecast | undefined;
  let gridKey = '';
  let gridSince = 0;
  let gridTimer: ReturnType<typeof setTimeout> | undefined;

  const forecastFor = (grid: GridSpec): Resource<Forecast> => {
    let r = forecasts.get(grid.key);
    if (!r) {
      r = createResource(async () => {
        const n = grid.lats.length;
        if (!budget.allows(n, now())) {
          throw new Error(`today's allowance of ${budget.limit} forecast points is used up; it resets at 00:00 UTC`);
        }
        budget.spend(n, now());
        try {
          return await fetchForecast(net, grid);
        } catch (e) {
          // A request that never left this computer cost nothing at Open-Meteo:
          // being offline must not use up the day's allowance.
          if (e instanceof SourceError && (e.code === 'network' || e.code === 'off' || e.code === 'refused')) budget.refund(n, now());
          throw e;
        }
      }, { ttlMs: 180 * MIN, retryMs: 5 * MIN, onChange: kick });
      forecasts.set(grid.key, r);
      if (forecasts.size > MAX_GRIDS) forecasts.delete(forecasts.keys().next().value as string);
    }
    return r;
  };

  // ---- map layers
  const weather = createWeatherLayer(map);
  const overlays = createOverlayLayers(map);
  const quakeLayer = createQuakeLayer(map);
  const auroraLayer = createAuroraLayer(map);
  const extras = (d.features ?? []).map((make) => make({ map, net, now, kick }));

  // ---- weather frame switching (rate limited per product)
  let wanted: { frame: WeatherFrame | null; dots?: GeoJSON.FeatureCollection; key: string } = { frame: null, key: '' };
  let applied = '';
  let lastSwitch = 0;
  let switchTimer: ReturnType<typeof setTimeout> | undefined;
  const applyWanted = () => {
    switchTimer = undefined;
    if (destroyed || wanted.key === applied) return;
    weather.show(wanted.frame, wanted.dots);
    applied = wanted.key;
    lastSwitch = now();
  };
  const want = (frame: WeatherFrame | null, dots?: GeoJSON.FeatureCollection) => {
    const key = !frame ? '' : frame.product === 'openmeteo'
      ? `openmeteo#${frame.hour}@${frame.time}@${dots?.features.length ?? 0}` : `${frame.product}#${frame.tiles!.url}`;
    wanted = { frame, dots, key };
    if (key === applied) { if (switchTimer) { clearTimeout(switchTimer); switchTimer = undefined; } return; }
    const wait = frame ? Math.max(0, SWITCH_MS[frame.product] - (now() - lastSwitch)) : 0;
    if (wait <= 0) { if (switchTimer) clearTimeout(switchTimer); applyWanted(); return; }
    if (!switchTimer) switchTimer = setTimeout(applyWanted, wait);
  };

  // ---- tile health, per map source id
  const tileErrors = new Map<string, { n: number; http?: number }>();

  let quakeKey = '';
  let shownQuakes = 0;
  let auroraKey = '';
  let wasOn: Record<string, boolean> = {};

  const describe = (r: Resource<unknown>, okText: () => string, waiting = 'On.'): SourceStatus => {
    switch (r.state()) {
      case 'loading': return r.peek() !== undefined ? { state: 'ok', detail: okText(), at: r.fetchedAt() } : { state: 'loading', detail: 'Checking…' };
      case 'error': return { state: 'error', detail: r.error() };
      case 'ok': return { state: 'ok', detail: okText(), at: r.fetchedAt() };
      default: return { state: 'waiting', detail: waiting };
    }
  };
  const withTiles = (s: SourceStatus, mapSources: string[]): SourceStatus => {
    for (const id of mapSources) {
      const e = tileErrors.get(id);
      if (e && e.n >= 4) return { state: 'error', detail: `Map tiles are not loading${e.http ? ` (HTTP ${e.http})` : ''}.` };
    }
    return s;
  };

  function evaluate() {
    if (destroyed) return;
    const n = now();
    const s = store.get();
    const t = s.time.getTime();
    const p = prefs.get();
    const on = (id: string) => p.on[id] === true;
    const out: LiveReadout = { weather: NO_WEATHER, quakes: null, aurora: null, storms: null, satellites: null, attributions: [] };
    const credit = (id: string) => {
      const a = sourceById(id)?.attribution;
      if (a && !out.attributions.includes(a)) out.attributions.push(a);
    };

    // Sources that were just switched off: forget their data and remove their layers.
    const turnedOff = (id: string) => wasOn[id] === true && !on(id);
    if (turnedOff('gibs-imerg')) { imergLatest.clear(); weather.drop('imerg'); }
    if (turnedOff('iem')) { nexradLatest.clear(); hrrrRun.clear(); weather.drop('nexrad'); weather.drop('hrrr'); }
    if (turnedOff('rainviewer')) { radarIndex.clear(); weather.drop('rainviewer'); }
    if (turnedOff('openmeteo')) { forecasts.forEach((r) => r.clear()); forecasts.clear(); lastForecast = undefined; gridKey = ''; weather.drop('openmeteo'); }
    if (turnedOff('usgs')) { quakes.clear(); quakeLayer.remove(); quakeKey = ''; }
    if (turnedOff('swpc')) { aurora.clear(); auroraLayer.remove(); auroraKey = ''; }
    if (turnedOff('gibs-overlays')) { overlayLatest.forEach((r) => r.clear()); overlays.remove(); }
    if (Object.keys(wasOn).some(turnedOff)) tileErrors.clear();
    wasOn = { ...p.on };

    // ---- weather
    const wxOn = { imerg: on('gibs-imerg'), iem: on('iem'), rainviewer: on('rainviewer'), openmeteo: on('openmeteo') };
    const anyWx = wxOn.imerg || wxOn.iem || wxOn.rainviewer || wxOn.openmeteo;
    let forecastRes: Resource<Forecast> | undefined;
    if (anyWx) {
      const c = map.getCenter();
      const zoom = map.getZoom();
      type Simple = Exclude<Need, 'forecast'>;
      const needsState: Record<Simple, Resource<unknown>> = { imergLatest, nexradLatest, radarIndex, hrrrRun };
      let grid: GridSpec | undefined;
      if (wxOn.openmeteo) {
        const b = map.getBounds();
        grid = forecastGrid({ zoom, west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() });
        if (grid.key !== gridKey) { gridKey = grid.key; gridSince = n; }
        forecastRes = forecasts.get(grid.key);
        const loaded = forecastRes?.peek();
        if (loaded) lastForecast = loaded;
      }
      const errors: Partial<Record<Need, string>> = {};
      for (const [need, r] of Object.entries(needsState) as [Simple, Resource<unknown>][]) {
        if (r.state() === 'error') errors[need] = r.error();
      }
      if (forecastRes?.state() === 'error') errors.forecast = forecastRes.error();
      const pick = pickWeatherFrame({
        t, now: n, zoom, lat: c.lat, lon: wrapLon(c.lng), on: wxOn, errors,
        avail: {
          imergLatest: imergLatest.peek(), nexradLatest: nexradLatest.peek(), radar: radarIndex.peek(),
          hrrrRun: hrrrRun.peek(), forecast: forecastRes?.peek() ?? lastForecast,
        },
      });
      for (const need of pick.needs) {
        if (need === 'forecast') {
          if (!grid) continue;
          // Only ask for a new grid once the view has stopped moving.
          if (n - gridSince >= GRID_SETTLE_MS || forecasts.has(grid.key)) forecastFor(grid).ensure(n);
          else if (!gridTimer) gridTimer = setTimeout(() => { gridTimer = undefined; kick(); }, GRID_SETTLE_MS);
        } else {
          needsState[need].ensure(n);
        }
      }
      // One small request when a source is first switched on, so its status is real.
      if (wxOn.imerg && imergLatest.state() === 'empty') imergLatest.ensure(n);
      if (wxOn.iem && nexradLatest.state() === 'empty') nexradLatest.ensure(n);
      if (wxOn.rainviewer && radarIndex.state() === 'empty') radarIndex.ensure(n);

      if (pick.frame.kind === 'none') {
        want(null);
        out.weather = { kind: 'none', source: '', label: '', time: 0, note: pick.frame.note };
      } else {
        const f = pick.frame;
        const fc = forecastRes?.peek() ?? lastForecast;
        want(f, f.product === 'openmeteo' && fc && f.hour !== undefined ? forecastDots(fc, f.hour) : undefined);
        out.weather = { kind: f.kind, source: f.source, label: f.label, time: f.time, note: f.note };
        credit(f.source);
      }
    } else {
      want(null);
      out.weather = { ...NO_WEATHER, note: 'No weather source is switched on.' };
    }

    // ---- daily imagery overlays
    if (on('gibs-overlays')) {
      const days = new Map<string, string>();
      for (const def of OVERLAYS) {
        if (p.layers[def.id] !== true) continue;
        const r = overlayLatest.get(def.id)!;
        r.ensure(n);
        const latest = r.peek();
        // No satellite picture exists for a date outside this century.
        if (latest !== undefined && saneTime(t)) days.set(def.id, overlayDay(t, n, latest));
      }
      overlays.sync(days);
      if (days.size) credit('gibs-overlays');
    }

    // ---- earthquakes
    if (on('usgs')) {
      quakes.ensure(n);
      const list = quakes.peek();
      if (list) {
        const key = `${quakes.fetchedAt()}|${Math.floor(t / MIN)}`;
        const fc = key !== quakeKey ? quakesAt(list, t) : null;
        if (fc) { quakeLayer.set(fc); quakeKey = key; shownQuakes = fc.features.length; }
        out.quakes = { shown: shownQuakes, total: list.length, strong: strongQuakes(list) };
        credit('usgs');
      }
    }

    // ---- aurora
    if (on('swpc')) {
      aurora.ensure(n);
      const grid = aurora.peek();
      if (grid) {
        const show = auroraValidAt(grid, t);
        const key = `${grid.forecast}|${show}`;
        if (key !== auroraKey) { auroraLayer.set(show ? auroraPolygons(grid) : null); auroraKey = key; }
        out.aurora = { time: grid.forecast, shown: show, peak: grid.peak };
        if (show) credit('swpc');
      }
    }

    // ---- extra features
    for (const f of extras) {
      const isOn = on(f.source);
      f.sync({ on: isOn, t, now: n, location: s.location }, out);
      if (isOn && f.visible()) credit(f.source);
    }

    // ---- status of every source
    const set = (id: string, st: SourceStatus) => status.set(id, on(id) ? st : { state: 'off' });
    set('gibs-imerg', withTiles(describe(imergLatest, () => `Working. Newest picture ${hhmm(imergLatest.peek() as number)}.`), ['wx-imerg']));
    set('iem', withTiles(describe(nexradLatest, () => `Working. Newest radar mosaic ${hhmm(nexradLatest.peek() as number)}.`), ['wx-nexrad', 'wx-hrrr']));
    set('rainviewer', withTiles(describe(radarIndex, () => {
      const fr = radarIndex.peek()!.frames;
      return `Working. ${fr.length} pictures, newest ${hhmm(fr[fr.length - 1].time)}.`;
    }), ['wx-rainviewer']));
    const fcAny = forecastRes ?? [...forecasts.values()].pop();
    set('openmeteo', fcAny
      ? describe(fcAny, () => `Working. ${budget.used(n)} of ${budget.limit} forecast points used today.`)
      : { state: 'waiting', detail: 'On. The forecast loads when the timeline moves into the future.' });
    set('usgs', describe(quakes, () => `Working. ${quakes.peek()!.length} earthquakes in the past week.`));
    set('swpc', describe(aurora, () => `Working. Forecast for ${hhmm(aurora.peek()!.forecast)}.`));
    {
      const chosen = OVERLAYS.filter((def) => p.layers[def.id] === true);
      const rs = chosen.map((def) => overlayLatest.get(def.id)!);
      const bad = rs.find((r) => r.state() === 'error');
      const st: SourceStatus = !chosen.length ? { state: 'waiting', detail: 'On. Choose a layer below.' }
        : bad ? { state: 'error', detail: bad.error() }
        : rs.some((r) => r.peek() === undefined) ? { state: 'loading', detail: 'Checking…' }
        : !saneTime(t) ? { state: 'waiting', detail: 'On. There is no satellite picture for this date.' }
        : { state: 'ok', detail: `Working. Showing ${chosen.map((c) => overlayDay(t, n, overlayLatest.get(c.id)!.peek()!)).sort().pop()}.` };
      set('gibs-overlays', withTiles(st, chosen.map((c) => `ov-${c.id}`)));
    }
    for (const f of extras) set(f.source, f.status());

    readout.set(out);
  }

  const unsubStore = store.subscribe((s, prev) => { if (s.time !== prev.time || s.location !== prev.location) kick(); });
  const unsubPrefs = prefs.subscribe(kick);
  const onMove = () => kick();
  map.on('moveend', onMove as never);
  const ticker = setInterval(kick, 30_000);
  kick();

  return {
    refresh: evaluate,
    noteTile(sourceId, ok, http) {
      if (!/^(wx|ov)-/.test(sourceId)) return;
      if (ok) {
        if (tileErrors.delete(sourceId)) kick();
        return;
      }
      const e = tileErrors.get(sourceId) ?? { n: 0 };
      e.n++;
      if (http) e.http = http;
      tileErrors.set(sourceId, e);
      if (e.n === 4) kick();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearInterval(ticker);
      if (switchTimer) clearTimeout(switchTimer);
      if (gridTimer) clearTimeout(gridTimer);
      unsubStore();
      unsubPrefs();
      map.off('moveend', onMove as never);
      weather.remove();
      overlays.remove();
      quakeLayer.remove();
      auroraLayer.remove();
      for (const f of extras) f.remove();
    },
  };
}
