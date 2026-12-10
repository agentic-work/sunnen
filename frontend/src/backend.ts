// Backend adapter: Wails Go bindings when running natively (window.go.main.App),
// otherwise a pure-TS fallback (ephemeris from ./sun, geocoding via Nominatim).
// Bindings are looked up by name at call time; wailsjs is never imported.
import type { AppInfo, Backend, Day, DaySummary, KeyTest, Place, Sample, SourceKey, Sun, TimeZone } from './types';
import { analemma, dayEvents, sunPath, sunPosition, yearDaylight } from './sun';
import { SOURCES, sourceById } from './sources/registry';
import { openInSystemBrowser } from './ui/links';

export const NO_KEY_STORE = 'Keys are kept in the system key store, which only the desktop app can use.';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
type GoWindow = { go?: { main?: { App?: Record<string, unknown> } } };

export type TimeZoneResolver =
  (lat: number, lon: number, unixMs: number) => TimeZone | null | undefined | Promise<TimeZone | null | undefined>;

let tzResolver: TimeZoneResolver | null = null;

/** Plug in a smarter browser-mode timezone resolver (null restores the fixed-offset fallback). */
export function setTimeZoneResolver(fn: TimeZoneResolver | null): void {
  tzResolver = fn;
}

/** Normalize anything thrown/rejected (Go errors arrive as strings) to an Error. */
export function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  if (typeof e === 'string' && e) return new Error(e);
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') {
    return new Error((e as { message: string }).message);
  }
  return new Error('Unknown backend error');
}

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const SEARCH_LIMIT = 8;
const MIN_SPACING_MS = 1000;
const TIMEOUT_MS = 10_000;
const CACHE_MAX = 64;

/** Fixed offset round(lon/15)h clamped to [-12,14], named like Go's fmt "UTC%+d". */
function fixedZone(lon: number): TimeZone {
  let h = Number.isFinite(lon) ? Math.round(lon / 15) : 0;
  h = Math.max(-12, Math.min(14, h)) + 0; // +0 turns -0 into 0
  const name = `UTC${h < 0 ? '-' : '+'}${Math.abs(h)}`;
  return { name, offsetMinutes: h * 60, abbrev: name };
}

/** YYYY-MM-DD of the instant at a fixed UTC offset. */
function localDateISO(unixMs: number, offMin: number): string {
  return new Date(unixMs + offMin * 60_000).toISOString().slice(0, 10);
}

/** Unix ms of local midnight starting dateISO at a fixed UTC offset. */
function localMidnight(dateISO: string, offMin: number): number {
  return Date.parse(`${dateISO}T00:00:00Z`) - offMin * 60_000;
}

interface NominatimItem {
  name?: string; display_name?: string; lat?: string; lon?: string;
  addresstype?: string; type?: string; category?: string;
  address?: Record<string, string>; boundingbox?: string[]; error?: string;
}

function createBrowserBackend(): Backend {
  // Per-instance 1 req/s gate (Nominatim usage policy) + small LRU cache.
  let gate: Promise<void> = Promise.resolve();
  let lastStart = -Infinity;
  const cache = new Map<string, unknown>();

  const cacheGet = (k: string): unknown => {
    if (!cache.has(k)) return undefined;
    const v = cache.get(k);
    cache.delete(k);
    cache.set(k, v);
    return v;
  };
  const cachePut = (k: string, v: unknown): void => {
    cache.set(k, v);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  };

  async function waitTurn(): Promise<void> {
    const turn = gate.then(async () => {
      const wait = lastStart + MIN_SPACING_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastStart = Date.now();
    });
    gate = turn.catch(() => {});
    return turn;
  }

  async function nominatim(kind: 'search' | 'reverse', params: Record<string, string>): Promise<unknown> {
    const url = new URL(`${NOMINATIM}/${kind}`);
    for (const [k, v] of Object.entries({ ...params, format: 'jsonv2', addressdetails: '1' })) {
      url.searchParams.set(k, v);
    }
    await waitTurn();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      let res: Response;
      try {
        res = await fetch(url.toString(), { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      } catch (e) {
        if (ctrl.signal.aborted) throw new Error(`Nominatim ${kind} timed out after ${TIMEOUT_MS / 1000}s`);
        throw new Error(`Nominatim ${kind} failed: ${toError(e).message}`);
      }
      if (!res.ok) throw new Error(`Nominatim ${kind} failed: HTTP ${res.status} ${res.statusText}`.trimEnd());
      let body: unknown;
      try {
        body = await res.json();
      } catch (e) {
        if (ctrl.signal.aborted) throw new Error(`Nominatim ${kind} timed out after ${TIMEOUT_MS / 1000}s`);
        throw new Error(`Nominatim ${kind} failed: invalid JSON (${toError(e).message})`);
      }
      const err = body && typeof body === 'object' && !Array.isArray(body) ? (body as NominatimItem).error : undefined;
      if (err) throw new Error(`Nominatim ${kind} failed: ${err}`);
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  async function toPlace(x: NominatimItem): Promise<Place> {
    const lat = Number(x.lat);
    const lon = Number(x.lon);
    const bb = (x.boundingbox ?? []).map(Number); // [south, north, west, east]
    const bbox: Place['bbox'] = bb.length === 4 && bb.every(Number.isFinite)
      ? [bb[2], bb[0], bb[3], bb[1]] // -> [west, south, east, north]
      : [0, 0, 0, 0];
    const display = x.display_name ?? '';
    const tz = await b.TimeZoneAt(lat, lon, Date.now());
    return {
      name: x.name || display.split(',')[0].trim(),
      displayName: display,
      lat, lon,
      kind: x.addresstype || x.type || '',
      country: x.address?.country ?? '',
      bbox,
      timeZone: tz.name,
    };
  }

  const b: Backend = {
    async SunAt(lat, lon, unixMs): Promise<Sun> {
      const p = sunPosition(new Date(unixMs), lat, lon);
      return {
        unixMs,
        azimuth: p.azimuth,
        elevation: p.elevation,
        geometricElevation: p.geometricElevation,
        declination: p.declination,
        equationOfTime: p.eot,
        hourAngle: p.hourAngle,
        subsolarLat: p.subsolarLat,
        subsolarLon: p.subsolarLon,
        distanceAU: p.distanceAU,
        obliquity: p.obliquity,
      };
    },

    async DayAt(lat, lon, unixMs): Promise<Day> {
      const tz = await b.TimeZoneAt(lat, lon, unixMs);
      const dateISO = localDateISO(unixMs, tz.offsetMinutes);
      // dayEvents labels the zone "UTC±H"; report the resolved zone name like Go does.
      return { ...dayEvents(dateISO, lat, lon, tz.offsetMinutes), dateISO, timeZone: tz.name };
    },

    async SunPath(lat, lon, unixMs, stepMin): Promise<Sample[]> {
      const step = Math.max(1, Math.min(60, Math.round(Number.isFinite(stepMin) ? stepMin : 1)));
      const { offsetMinutes } = await b.TimeZoneAt(lat, lon, unixMs);
      const start = localMidnight(localDateISO(unixMs, offsetMinutes), offsetMinutes);
      return sunPath(start, lat, lon, step);
    },

    async Analemma(lat, lon, unixMs): Promise<Sample[]> {
      const { offsetMinutes } = await b.TimeZoneAt(lat, lon, unixMs);
      const clock = new Date(unixMs + offsetMinutes * 60_000);
      return analemma(clock.getUTCFullYear(), lat, lon, clock.getUTCHours(), clock.getUTCMinutes(), offsetMinutes);
    },

    async YearDaylight(lat, lon, year): Promise<DaySummary[]> {
      const { offsetMinutes } = await b.TimeZoneAt(lat, lon, Date.UTC(year, 0, 1));
      return yearDaylight(year, lat, lon, offsetMinutes);
    },

    async Search(query): Promise<Place[]> {
      const q = String(query ?? '').trim();
      if (!q) return [];
      const key = `s:${q.toLowerCase()}`;
      const hit = cacheGet(key) as Place[] | undefined;
      if (hit) return hit.map((p) => ({ ...p }));
      const body = await nominatim('search', { q, limit: String(SEARCH_LIMIT) });
      if (!Array.isArray(body)) throw new Error('Nominatim search failed: unexpected response');
      const places = await Promise.all((body as NominatimItem[]).slice(0, SEARCH_LIMIT).map(toPlace));
      cachePut(key, places);
      return places.map((p) => ({ ...p }));
    },

    async Reverse(lat, lon): Promise<Place> {
      const key = `r:${lat.toFixed(5)},${lon.toFixed(5)}`;
      const hit = cacheGet(key) as Place | undefined;
      if (hit) return { ...hit };
      const body = await nominatim('reverse', { lat: String(lat), lon: String(lon), zoom: '14' });
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new Error('Nominatim reverse failed: unexpected response');
      }
      const place = await toPlace(body as NominatimItem);
      cachePut(key, place);
      return { ...place };
    },

    async TimeZoneAt(lat, lon, unixMs): Promise<TimeZone> {
      if (tzResolver) {
        try {
          const tz = await tzResolver(lat, lon, unixMs);
          if (tz && typeof tz.name === 'string' && Number.isFinite(tz.offsetMinutes)) return tz;
        } catch {
          /* fall through to the fixed-offset zone */
        }
      }
      return fixedZone(lon);
    },

    async AppInfo(): Promise<AppInfo> {
      return { version: '1.2.1', build: 'browser', geocoderProvider: 'nominatim (browser)', go: 'n/a', imageryProvider: 'gibs', imageryKey: '' };
    },

    // A plain browser has no system key store, so no key can be saved or used here.
    async SourceKeys(): Promise<SourceKey[]> {
      return SOURCES.filter((s) => s.key).map((s) => ({ id: s.id, hasKey: false, from: '', env: s.key!.env }));
    },
    async SetSourceKey(): Promise<void> { throw new Error(NO_KEY_STORE); },
    async ClearSourceKey(): Promise<void> { throw new Error(NO_KEY_STORE); },
    async TestSourceKey(): Promise<KeyTest> { return { ok: false, message: NO_KEY_STORE }; },
    async SetSourcesEnabled(): Promise<void> { /* the frontend guard is the only gate in a browser */ },
    async OpenSourceLink(id, kind): Promise<void> {
      const s = sourceById(id);
      const link = kind === 'signup' ? s?.key?.signupUrl : kind === 'docs' ? s?.docsUrl : kind === 'attribution' ? s?.attributionUrl : undefined;
      if (!link) throw new Error('unknown link');
      if (typeof window !== 'undefined') openInSystemBrowser(link);
    },
  };
  return b;
}

const METHODS = [
  'SunAt', 'DayAt', 'SunPath', 'Analemma', 'YearDaylight', 'Search', 'Reverse', 'TimeZoneAt', 'AppInfo',
  'SourceKeys', 'SetSourceKey', 'ClearSourceKey', 'TestSourceKey', 'SetSourcesEnabled', 'OpenSourceLink',
] as const satisfies readonly (keyof Backend)[];

/**
 * Backend bound to `win`. Each call routes to win.go.main.App[name] if that
 * binding exists at call time (late injection is fine), else the TS fallback.
 * All rejections are normalized to Error.
 */
export function createBackend(win: Window = window): Backend {
  const fallback = createBrowserBackend();
  const out = {} as Record<string, AnyFn>;
  for (const name of METHODS) {
    out[name] = async (...args: unknown[]) => {
      const fn = (win as unknown as GoWindow).go?.main?.App?.[name];
      try {
        if (typeof fn === 'function') return await (fn as AnyFn)(...args);
        return await (fallback[name] as unknown as AnyFn)(...args);
      } catch (e) {
        throw toError(e);
      }
    };
  }
  return out as unknown as Backend;
}

const globalWin: Window = typeof window !== 'undefined' ? window : ({} as Window);

/** True when running inside Wails with Go bindings available at load time. */
export const isNative: boolean = Boolean((globalWin as unknown as GoWindow).go?.main?.App);

/** The app-wide backend singleton. */
export const backend: Backend = createBackend(globalWin);
