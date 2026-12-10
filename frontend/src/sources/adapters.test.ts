// Source adapters against small recorded answers (see __fixtures__). No test
// here touches the network: every adapter takes a Net, and these are fakes.
import { describe, it, expect } from 'vitest';
import type { Net } from './net';
import imergDomains from './__fixtures__/gibs_imerg_domains.xml?raw';
import truecolorDomains from './__fixtures__/gibs_truecolor_domains.xml?raw';
import nexradMeta from './__fixtures__/iem_n0q.json';
import hrrrMeta from './__fixtures__/iem_hrrr.json';
import radarMaps from './__fixtures__/rainviewer_weather_maps.json';
import omPoints from './__fixtures__/openmeteo_point.json';
import usgsWeek from './__fixtures__/usgs_week.json';
import ovationCells from './__fixtures__/ovation_cells_10plus.json';
import {
  IMERG_LAYER, IMERG_TMS, OVERLAYS, domainsUrl, fetchImergLatest, fetchOverlayLatest, imergFrameTime, imergTileUrl,
  isoDay, isoSeconds, overlayById, overlayDay, overlayTileUrl, parseDomainEnd,
} from './gibs';
import {
  HRRR_META_URL, NEXRAD_META_URL, fetchHrrrRun, fetchNexradLatest, hrrrFrame, hrrrTileUrl, inConus, nexradFrameTime,
  nexradTileUrl, parseHrrrMeta, parseNexradMeta, stamp,
} from './iem';
import { RAINVIEWER_INDEX_URL, fetchRadarIndex, parseRadarIndex, radarFrameFor, radarTileUrl } from './rainviewer';
import {
  BUDGET_KEY, MAX_POINTS, createCallBudget, fetchForecast, forecastDots, forecastGrid, forecastHour, forecastUrl,
  parseForecast, type GridSpec,
} from './openmeteo';
import { USGS_WEEK_URL, fetchQuakes, parseQuakes, quakesAt, strongQuakes } from './usgs';
import { OVATION_URL, auroraPolygons, auroraValidAt, fetchAurora, parseOvation } from './swpc';
import { urlBelongsTo } from './registry';

const utc = (s: string) => Date.parse(s);
const H = 3_600_000;

/** A Net that answers from a table and records what was asked. */
function fakeNet(answers: Record<string, unknown>) {
  const asked: { id: string; url: string; maxBytes?: number }[] = [];
  const find = (id: string, url: string, maxBytes?: number) => {
    asked.push({ id, url, maxBytes });
    const key = Object.keys(answers).find((k) => url.startsWith(k));
    if (!key) throw new Error(`unexpected request ${url}`);
    return answers[key];
  };
  const net: Net = {
    getText: async (id, url, o) => String(find(id, url, o?.maxBytes)),
    getJSON: async <T>(id: string, url: string, o?: { maxBytes?: number }) => find(id, url, o?.maxBytes) as T,
  };
  return { net, asked };
}

describe('NASA GIBS', () => {
  it('formats times in UTC', () => {
    expect(isoSeconds(utc('2026-12-07T09:30:00Z'))).toBe('2026-12-07T09:30:00Z');
    expect(isoDay(utc('2026-12-07T23:59:59Z'))).toBe('2026-12-07');
  });

  it('snaps an instant to its half-hour IMERG frame, never past the newest one', () => {
    const latest = utc('2026-12-07T10:30:00Z');
    expect(imergFrameTime(utc('2026-12-06T04:47:13Z'), latest)).toBe(utc('2026-12-06T04:30:00Z'));
    expect(imergFrameTime(utc('2026-12-06T05:00:00Z'), latest)).toBe(utc('2026-12-06T05:00:00Z'));
    expect(imergFrameTime(utc('2026-12-07T15:00:00Z'), latest)).toBe(latest);
    expect(imergFrameTime(NaN, latest)).toBeNull();
    expect(imergFrameTime(utc('2026-12-06T05:00:00Z'), 0)).toBeNull();
  });

  it('builds the IMERG tile address on the GIBS host with row before column', () => {
    const url = imergTileUrl(utc('2026-12-06T04:30:00Z'));
    expect(url).toBe('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/IMERG_Precipitation_Rate_30min/default/2026-12-06T04:30:00Z/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png');
    expect(urlBelongsTo('gibs-imerg', url.replace(/\{.\}/g, '0'))).toBe(true);
  });

  it('reads the newest time from a recorded DescribeDomains answer', () => {
    expect(parseDomainEnd(imergDomains)).toBe(utc('2026-12-07T10:30:00Z'));
    expect(parseDomainEnd(truecolorDomains)).toBe(utc('2026-12-07T00:00:00Z'));
    expect(parseDomainEnd('<Domains><Domain>2026-12-01/2026-12-02/P1D,2026-12-04/2026-12-05/P1D</Domain></Domains>')).toBe(utc('2026-12-05T00:00:00Z'));
    expect(parseDomainEnd('<Domains></Domains>')).toBeNull();
    expect(parseDomainEnd('<html>busy</html>')).toBeNull();
  });

  it('asks DescribeDomains for a window around now, with seconds only for sub-daily layers', () => {
    const now = utc('2026-12-07T15:00:00Z');
    expect(domainsUrl(IMERG_LAYER, IMERG_TMS, now - 48 * H, now + 24 * H, true))
      .toBe('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/IMERG_Precipitation_Rate_30min/default/GoogleMapsCompatible_Level6/all/2026-12-05T15:00:00Z--2026-12-08T15:00:00Z.xml');
    expect(domainsUrl('L', 'T', now - 48 * H, now, false)).toMatch(/\/all\/2026-12-05--2026-12-07\.xml$/);
  });

  it('fetches the newest IMERG frame, and says so when GIBS lists none', async () => {
    const now = utc('2026-12-07T15:00:00Z');
    const ok = fakeNet({ 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/IMERG': imergDomains });
    expect(await fetchImergLatest(ok.net, now)).toBe(utc('2026-12-07T10:30:00Z'));
    expect(ok.asked[0].id).toBe('gibs-imerg');
    expect(ok.asked[0].maxBytes).toBeLessThanOrEqual(64 * 1024);
    const empty = fakeNet({ 'https://gibs.earthdata.nasa.gov/': '<Domains/>' });
    await expect(fetchImergLatest(empty.net, now)).rejects.toThrow(/no recent IMERG/);
  });

  it('chooses the overlay day: the selected UTC day, held back from today and from days GIBS lacks', () => {
    const now = utc('2026-12-07T15:00:00Z');
    const latest = utc('2026-12-07T00:00:00Z');
    expect(overlayDay(utc('2026-12-03T22:00:00Z'), now, latest)).toBe('2026-12-03');
    expect(overlayDay(now, now, latest)).toBe('2026-12-07'); // 06:00 UTC: nine hours back is still today
    expect(overlayDay(utc('2026-12-07T05:00:00Z'), utc('2026-12-07T05:00:00Z'), latest)).toBe('2026-12-06');
    expect(overlayDay(utc('2026-12-10T00:00:00Z'), now, latest)).toBe('2026-12-07'); // the future has no imagery
    expect(overlayDay(utc('2026-12-06T12:00:00Z'), now, utc('2026-12-04T00:00:00Z'))).toBe('2026-12-04');
  });

  it('builds overlay tile addresses: WMTS tiles, and WMS for the fire layer', () => {
    const tc = overlayById('truecolor')!;
    expect(overlayTileUrl(tc, '2026-12-06'))
      .toBe('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/2026-12-06/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg');
    const fires = overlayTileUrl(overlayById('fires')!, '2026-12-06');
    expect(fires).toContain('https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi?');
    expect(fires).toContain('LAYERS=VIIRS_NOAA20_Thermal_Anomalies_375m_All');
    expect(fires).toContain('BBOX={bbox-epsg-3857}');
    expect(fires).toContain('TIME=2026-12-06');
    expect(() => overlayTileUrl(tc, '2026-12-06&x=1')).toThrow();
    expect(() => overlayTileUrl(tc, 'today')).toThrow();
    for (const def of OVERLAYS) expect(urlBelongsTo('gibs-overlays', overlayTileUrl(def, '2026-12-06').replace(/\{[^}]+\}/g, '0'))).toBe(true);
  });

  it('fetches the newest day of an overlay', async () => {
    const n = fakeNet({ 'https://gibs.earthdata.nasa.gov/': truecolorDomains });
    expect(await fetchOverlayLatest(n.net, overlayById('truecolor')!, utc('2026-12-07T15:00:00Z'))).toBe(utc('2026-12-07T00:00:00Z'));
    expect(n.asked[0].id).toBe('gibs-overlays');
    expect(n.asked[0].url).toMatch(/VIIRS_NOAA20_CorrectedReflectance_TrueColor\/default\/GoogleMapsCompatible_Level9\/all\/2026-11-27--2026-12-08\.xml$/);
  });
});

describe('Iowa Environmental Mesonet', () => {
  it('stamps times as YYYYMMDDHHMI in UTC', () => {
    expect(stamp(utc('2026-01-02T03:05:00Z'))).toBe('202601020305');
  });

  it('knows the contiguous United States', () => {
    expect(inConus(39, -98)).toBe(true);
    expect(inConus(51.48, 0)).toBe(false); // Greenwich
    expect(inConus(21.3, -157.8)).toBe(false);
    expect(inConus(61, -150)).toBe(false);
  });

  it('snaps to the 5-minute mosaic, never past the newest one', () => {
    const latest = utc('2026-12-07T16:05:00Z');
    expect(nexradFrameTime(utc('2026-12-04T11:58:40Z'), latest)).toBe(utc('2026-12-04T11:55:00Z'));
    expect(nexradFrameTime(utc('2026-12-07T16:30:00Z'), latest)).toBe(latest);
    expect(nexradFrameTime(NaN, latest)).toBeNull();
  });

  it('builds a timestamped archive tile address on the long-cache endpoint', () => {
    const url = nexradTileUrl(utc('2026-12-04T11:55:00Z'));
    expect(url).toBe('https://mesonet.agron.iastate.edu/c/tile.py/1.0.0/ridge::USCOMP-N0Q-202612041155/{z}/{x}/{y}.png');
    expect(urlBelongsTo('iem', url.replace(/\{.\}/g, '0'))).toBe(true);
  });

  it('reads the recorded metadata files', () => {
    expect(parseNexradMeta(nexradMeta)).toBe(utc('2026-12-07T16:05:00Z'));
    expect(parseHrrrMeta(hrrrMeta)).toBe(utc('2026-12-07T14:00:00Z'));
    expect(() => parseNexradMeta({ meta: {} })).toThrow(/no valid time/);
    expect(() => parseNexradMeta(null)).toThrow();
    expect(() => parseHrrrMeta({ model_init_utc: 'soon' })).toThrow(/no run time/);
  });

  it('picks the HRRR step nearest an instant, inside the 18 hours of a run only', () => {
    const run = utc('2026-12-07T14:00:00Z');
    expect(hrrrFrame(utc('2026-12-07T20:07:00Z'), run)).toEqual({ minute: 360, valid: utc('2026-12-07T20:00:00Z') });
    expect(hrrrFrame(utc('2026-12-07T20:08:00Z'), run)).toEqual({ minute: 375, valid: utc('2026-12-07T20:15:00Z') });
    expect(hrrrFrame(run + 18 * H, run)).toEqual({ minute: 1080, valid: run + 18 * H });
    expect(hrrrFrame(run + 18 * H + 10 * 60_000, run)).toBeNull();
    expect(hrrrFrame(run - 20 * 60_000, run)).toBeNull();
  });

  it('builds forecast tile addresses and refuses steps that do not exist', () => {
    const run = utc('2026-12-07T14:00:00Z');
    expect(hrrrTileUrl(run, 360)).toBe('https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFD-F0360-202612071400/{z}/{x}/{y}.png');
    expect(hrrrTileUrl(run, 0)).toContain('REFD-F0000-');
    for (const bad of [-15, 7, 1095, 1.5, NaN]) expect(() => hrrrTileUrl(run, bad)).toThrow();
  });

  it('fetches both metadata files as the iem source', async () => {
    const n = fakeNet({ [NEXRAD_META_URL]: nexradMeta, [HRRR_META_URL]: hrrrMeta });
    expect(await fetchNexradLatest(n.net)).toBe(utc('2026-12-07T16:05:00Z'));
    expect(await fetchHrrrRun(n.net)).toBe(utc('2026-12-07T14:00:00Z'));
    expect(n.asked.map((a) => a.id)).toEqual(['iem', 'iem']);
  });
});

describe('RainViewer', () => {
  const index = parseRadarIndex(radarMaps);
  const first = index.frames[0];
  const last = index.frames[index.frames.length - 1];

  it('reads the recorded index: 13 past frames ten minutes apart, no future frames', () => {
    expect(index.frames).toHaveLength(13);
    expect(last.time - first.time).toBe(2 * H);
    expect(first.time).toBe(1796649000_000);
    expect((radarMaps as { radar: { nowcast: unknown[] } }).radar.nowcast).toEqual([]);
  });

  it('refuses an index that points at another host or at odd paths', () => {
    expect(() => parseRadarIndex({ ...radarMaps, host: 'https://tiles.example.com' })).toThrow(/tile host/);
    expect(() => parseRadarIndex({ host: 'https://tilecache.rainviewer.com', radar: { past: [{ time: 1, path: '/v2/radar/../../x' }, { time: 2, path: 'https://example.com/a' }, { time: 'x', path: '/v2/radar/abc' }] } })).toThrow(/no radar frames/);
    expect(() => parseRadarIndex(null)).toThrow();
  });

  it('picks the frame nearest an instant, only inside the two hours kept', () => {
    expect(radarFrameFor(first.time + 14 * 60_000, index)).toBe(index.frames[1]);
    expect(radarFrameFor(last.time + 9 * 60_000, index)).toBe(last);
    expect(radarFrameFor(last.time + 11 * 60_000, index)).toBeNull();
    expect(radarFrameFor(first.time - 6 * 60_000, index)).toBeNull();
    expect(radarFrameFor(first.time, undefined)).toBeNull();
    expect(radarFrameFor(NaN, index)).toBeNull();
  });

  it('builds 512 px Universal Blue tile addresses on the tile host', () => {
    const url = radarTileUrl(first);
    expect(url).toBe(`https://tilecache.rainviewer.com${first.path}/512/{z}/{x}/{y}/2/1_1.png`);
    expect(urlBelongsTo('rainviewer', url.replace(/\{.\}/g, '0'))).toBe(true);
    expect(() => radarTileUrl({ time: 0, path: '/v2/radar/a/../b' })).toThrow();
  });

  it('fetches the index as the rainviewer source', async () => {
    const n = fakeNet({ [RAINVIEWER_INDEX_URL]: radarMaps });
    expect((await fetchRadarIndex(n.net)).frames).toHaveLength(13);
    expect(n.asked[0].id).toBe('rainviewer');
  });
});

describe('Open-Meteo', () => {
  // The recorded answer is for three points: Greenwich, the Gulf of Guinea and eastern Australia.
  const grid: GridSpec = { step: 15, lats: [51.48, 0, -30], lons: [0, 10, 150], key: 'test' };
  const fc = parseForecast(omPoints, grid);

  it('uses the fixed global grid when zoomed out', () => {
    const g = forecastGrid({ zoom: 1.5, west: -180, south: -80, east: 180, north: 80 });
    expect(g.key).toBe('global-15');
    expect(g.lats).toHaveLength(24 * 11);
    expect(g.lats.length).toBeLessThanOrEqual(MAX_POINTS);
    expect(Math.min(...g.lats)).toBe(-75);
    expect(Math.max(...g.lons)).toBe(165);
    expect(forecastGrid({ zoom: 5, west: NaN, south: 0, east: 1, north: 1 }).key).toBe('global-15');
    expect(forecastGrid({ zoom: NaN, west: 0, south: 0, east: 1, north: 1 }).key).toBe('global-15');
  });

  it('samples the middle of a wide view more closely than the world grid, with fewer points', () => {
    // A continent on the globe: the bounds span most of a hemisphere.
    const g = forecastGrid({ zoom: 3.4, west: -170, south: -20, east: -20, north: 85 });
    expect(g.step).toBe(10);
    expect(g.lats.length).toBeLessThan(24 * 11);
    expect(g.lats.length).toBeGreaterThanOrEqual(100);
    // Centred on the middle of the view (95 W), not on its western edge.
    expect(Math.min(...g.lons)).toBe(-150);
    expect(Math.max(...g.lons)).toBe(-40);
    expect(Math.max(...g.lats) - Math.min(...g.lats)).toBeLessThanOrEqual(90);
    // A small pan keeps the same grid.
    expect(forecastGrid({ zoom: 3.4, west: -168, south: -19, east: -18, north: 85 }).key).toBe(g.key);
  });

  it('covers a zoomed-in view with a snapped grid that small pans reuse', () => {
    const a = forecastGrid({ zoom: 5, west: -8.2, south: 42.1, east: 14.7, north: 56.3 });
    const b = forecastGrid({ zoom: 5, west: -8.0, south: 42.3, east: 14.9, north: 56.5 });
    expect(a.step).toBe(2.5);
    expect(a.key).toBe(b.key);
    expect(a.lats.length).toBeLessThanOrEqual(MAX_POINTS);
    expect(Math.min(...a.lons)).toBeLessThanOrEqual(-8.2);
    expect(Math.max(...a.lons)).toBeGreaterThanOrEqual(14.7);
    expect(Math.min(...a.lats)).toBeLessThanOrEqual(42.1);
    expect(Math.max(...a.lats)).toBeGreaterThanOrEqual(56.3);
  });

  it('handles a view across the antimeridian', () => {
    const g = forecastGrid({ zoom: 5, west: 170, south: -20, east: -170, north: -5 });
    expect(g.lons.every((lon) => lon >= -180 && lon <= 180)).toBe(true);
    expect(g.lons).toContain(-175);
    expect(g.lons).toContain(175);
  });

  it('builds one request for every point, with Unix times in GMT', () => {
    const url = forecastUrl(grid);
    expect(url).toBe('https://api.open-meteo.com/v1/forecast?latitude=51.48,0,-30&longitude=0,10,150&hourly=precipitation&forecast_days=8&timeformat=unixtime&timezone=GMT');
    expect(urlBelongsTo('openmeteo', url)).toBe(true);
    expect(forecastUrl(forecastGrid({ zoom: 1, west: -180, south: -80, east: 180, north: 80 })).length).toBeLessThan(8192);
    expect(() => forecastUrl({ ...grid, lons: [0] })).toThrow();
    expect(() => forecastUrl({ step: 1, lats: [], lons: [], key: '' })).toThrow();
  });

  it('reads the recorded three-point answer', () => {
    expect(fc.times).toHaveLength(48);
    expect(fc.times[0]).toBe(1796601600_000);
    expect(fc.mm).toHaveLength(3);
    expect(Math.max(...fc.mm[1])).toBe(2.8);
  });

  it('refuses answers that do not match the request', () => {
    expect(() => parseForecast(omPoints, { ...grid, lats: [0], lons: [0] })).toThrow(/different number/);
    expect(() => parseForecast({ error: true, reason: 'Daily API request limit exceeded.' }, grid)).toThrow(/refused.*Daily API request limit/);
    expect(() => parseForecast([{}, {}, {}], grid)).toThrow(/no hourly/);
    expect(() => parseForecast([{ hourly: { time: ['x'], precipitation: [1] } }], { ...grid, lats: [0], lons: [0] })).toThrow(/bad times/);
  });

  it('finds the forecast hour that contains an instant', () => {
    const t0 = fc.times[0];
    expect(forecastHour(fc, t0)).toEqual({ index: 0, valid: t0 });
    expect(forecastHour(fc, t0 + 1)).toEqual({ index: 1, valid: t0 + H });
    expect(forecastHour(fc, t0 + 5.5 * H)).toEqual({ index: 6, valid: t0 + 6 * H });
    expect(forecastHour(fc, fc.times[47] + 1)).toBeNull();
    expect(forecastHour(fc, t0 - H)).toBeNull();
    expect(forecastHour(fc, NaN)).toBeNull();
  });

  it('draws only the wet points of an hour', () => {
    const dots = forecastDots(fc, 0);
    expect(dots.features.map((f) => f.geometry.coordinates)).toEqual([[10, 0]]);
    expect(dots.features[0].properties.mm).toBeGreaterThanOrEqual(0.2);
    expect(dots.features[0].properties.step).toBe(15);
    expect(dots.features[0].properties.tip).toMatch(/^Forecast: /);
    expect(forecastDots(fc, 999).features).toEqual([]);
  });

  it('fetches a grid as the openmeteo source', async () => {
    const n = fakeNet({ 'https://api.open-meteo.com/v1/forecast': omPoints });
    expect((await fetchForecast(n.net, grid)).mm).toHaveLength(3);
    expect(n.asked[0].id).toBe('openmeteo');
  });

  it('keeps its own daily count of points, resetting at 00:00 UTC', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const day1 = utc('2026-12-07T10:00:00Z');
    const b = createCallBudget(storage, 500);
    expect(b.allows(264, day1)).toBe(true);
    b.spend(264, day1);
    expect(b.used(day1)).toBe(264);
    expect(b.allows(264, day1)).toBe(false);
    expect(JSON.parse(mem.get(BUDGET_KEY)!)).toEqual({ day: '2026-12-07', used: 264 });
    expect(createCallBudget(storage, 500).used(day1)).toBe(264); // survives a restart
    expect(b.allows(264, utc('2026-12-08T00:00:01Z'))).toBe(true);
    mem.set(BUDGET_KEY, 'not json');
    expect(createCallBudget(storage, 500).used(day1)).toBe(0);
    const noStore = createCallBudget(null, 10);
    noStore.spend(8, day1);
    expect(noStore.allows(3, day1)).toBe(false);
  });
});

describe('USGS earthquakes', () => {
  const quakes = parseQuakes(usgsWeek);
  const newest = Math.max(...quakes.map((q) => q.time));
  const oldest = Math.min(...quakes.map((q) => q.time));

  it('reads the recorded feed', () => {
    expect(quakes).toHaveLength(6);
    const big = quakes.find((q) => q.mag === 5.2)!;
    expect(big.place).toBe('57 km NW of Baa, Indonesia');
    expect(big.time).toBe(1796578437347);
    expect(Number.isFinite(big.lat) && Number.isFinite(big.lon) && Number.isFinite(big.depthKm)).toBe(true);
    expect(USGS_WEEK_URL).toBe('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson');
  });

  it('skips features it cannot place and refuses something that is not a feed', () => {
    const doc = { type: 'FeatureCollection', features: [
      { id: 'a', properties: { mag: 4, place: 'x', time: 1796600000000 }, geometry: { coordinates: [0, 0, 10] } },
      { id: 'b', properties: { mag: null, place: 'x', time: 1796600000000 }, geometry: { coordinates: [0, 0, 10] } },
      { id: 'c', properties: { mag: 4, place: 'x', time: 1796600000000 }, geometry: { coordinates: [0, 95, 10] } },
      { id: 'd', properties: { mag: 4, place: 'x', time: 'then' }, geometry: { coordinates: [0, 0, 10] } },
      { id: 'e', properties: { mag: 4, place: 'x', time: 1796600000000 }, geometry: null },
    ] };
    expect(parseQuakes(doc).map((q) => q.id)).toEqual(['a']);
    expect(() => parseQuakes({ hello: 1 })).toThrow();
    expect(() => parseQuakes(null)).toThrow();
  });

  it('shows only the earthquakes that had happened by the selected time', () => {
    expect(quakesAt(quakes, newest).features).toHaveLength(6);
    expect(quakesAt(quakes, oldest - 1).features).toHaveLength(0);
    const mid = quakesAt(quakes, oldest + 1);
    expect(mid.features).toHaveLength(1);
    expect(mid.features[0].properties.fresh).toBe(true);
    expect(mid.features[0].properties.tip).toMatch(/^M 5\.2 · 57 km NW of Baa, Indonesia · 2026-12-0\d \d\d:\d\d UTC · \d+ km deep$/);
    const later = quakesAt(quakes, oldest + 30 * H).features.find((f) => f.properties.mag === 5.2)!;
    expect(later.properties.fresh).toBe(false);
    expect(later.properties.ageH).toBe(30);
  });

  it('lists the stronger ones for the timeline marks', () => {
    expect(strongQuakes(quakes, 5).map((q) => q.mag).sort()).toEqual([5, 5, 5.2]);
    expect(strongQuakes(quakes)).toEqual([]);
  });

  it('fetches the week feed as the usgs source', async () => {
    const n = fakeNet({ [USGS_WEEK_URL]: usgsWeek });
    expect(await fetchQuakes(n.net)).toHaveLength(6);
    expect(n.asked[0].id).toBe('usgs');
  });
});

describe('NOAA SWPC aurora', () => {
  // The recorded file is 919 kB; the fixture keeps its times and every cell of
  // 10% or more. The rest of the 360 x 181 grid is filled with zeros here.
  const recorded = ovationCells as { 'Observation Time': string; 'Forecast Time': string; coordinates: number[][] };
  const full = (): { 'Observation Time': string; 'Forecast Time': string; coordinates: number[][] } => {
    const have = new Map(recorded.coordinates.map((c) => [`${c[0]},${c[1]}`, c[2]]));
    const coordinates: number[][] = [];
    for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) coordinates.push([lon, lat, have.get(`${lon},${lat}`) ?? 0]);
    return { ...recorded, coordinates };
  };
  const grid = parseOvation(full());

  it('reads the recorded grid and its times', () => {
    expect(grid.forecast).toBe(utc('2026-12-07T15:59:00Z'));
    expect(grid.observed).toBe(utc('2026-12-07T15:12:00Z'));
    expect(grid.peak).toBe(18);
    expect(grid.value).toHaveLength(360 * 181);
  });

  it('refuses a missing or partial grid', () => {
    expect(() => parseOvation({ coordinates: [] })).toThrow(/no aurora grid/);
    expect(() => parseOvation(recorded)).toThrow(/incomplete/);
    expect(() => parseOvation(null)).toThrow();
  });

  it('is shown only near its forecast time', () => {
    expect(auroraValidAt(grid, grid.forecast + H)).toBe(true);
    expect(auroraValidAt(grid, grid.forecast - 2 * H)).toBe(true);
    expect(auroraValidAt(grid, grid.forecast + 2 * H + 1)).toBe(false);
    expect(auroraValidAt(grid, grid.forecast - 3 * 24 * H)).toBe(false);
  });

  it('turns the oval into rectangles that stay inside the map', () => {
    const fc = auroraPolygons(grid);
    expect(fc.features.length).toBeGreaterThan(20);
    expect(fc.features.length).toBeLessThan(recorded.coordinates.length); // runs are merged
    const cells = { n: 0 };
    for (const f of fc.features) {
      const ring = f.geometry.coordinates[0];
      expect(ring).toHaveLength(5);
      expect(ring[0]).toEqual(ring[4]);
      const lons = ring.map((p) => p[0]);
      const lats = ring.map((p) => p[1]);
      expect(Math.min(...lons)).toBeGreaterThanOrEqual(-180);
      expect(Math.max(...lons)).toBeLessThanOrEqual(180);
      expect(Math.max(...lons)).toBeGreaterThan(Math.min(...lons));
      expect(Math.max(...lats.map(Math.abs))).toBeLessThanOrEqual(85.5);
      expect([5, 15]).toContain(f.properties.pct); // the recorded peak is 18%
      cells.n += Math.round(Math.max(...lons) - Math.min(...lons));
    }
    expect(cells.n).toBeGreaterThanOrEqual(recorded.coordinates.filter((c) => Math.abs(c[1]) <= 85).length - 2);
    // Both hemispheres have an oval.
    expect(fc.features.some((f) => f.geometry.coordinates[0][0][1] > 50)).toBe(true);
    expect(fc.features.some((f) => f.geometry.coordinates[0][0][1] < -50)).toBe(true);
  });

  it('draws nothing for a quiet grid, and one strip for one bright row across the antimeridian', () => {
    const quiet = full();
    for (const c of quiet.coordinates) c[2] = 0;
    expect(auroraPolygons(parseOvation(quiet)).features).toEqual([]);
    for (const c of quiet.coordinates) if (c[1] === 65 && (c[0] >= 178 && c[0] <= 182)) c[2] = 40;
    const fc = auroraPolygons(parseOvation(quiet));
    const spans = fc.features.map((f) => [f.geometry.coordinates[0][0][0], f.geometry.coordinates[0][1][0]]).sort((a, b) => a[0] - b[0]);
    expect(spans).toEqual([[-180, -177.5], [177.5, 179.5], [179.5, 180]]);
    expect(fc.features.every((f) => f.properties.pct === 30)).toBe(true);
  });

  it('fetches the grid as the swpc source with a size limit above the real file', async () => {
    const n = fakeNet({ [OVATION_URL]: full() });
    expect((await fetchAurora(n.net)).peak).toBe(18);
    expect(n.asked[0]).toMatchObject({ id: 'swpc', url: OVATION_URL });
    expect(n.asked[0].maxBytes).toBeGreaterThan(919_086);
  });
});
