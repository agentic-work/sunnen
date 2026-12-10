// The registry, the allow-list and its Content-Security-Policy, switches,
// keys, the guarded fetch and the cache. No network.
import { describe, it, expect, vi } from 'vitest';
import {
  ALLOWED_HOSTS, CORE_HOSTS, CORE_PATHS, SOURCES, defaultOn, httpsHost, urlAllowed, urlBelongsTo, validSourceKey,
} from './registry';
import { buildCsp } from './csp.mts';
import { PREFS_KEY, createSourcePrefs } from './prefs';
import { createStatusStore } from './status';
import { BAD_KEY, createKeyController } from './keys';
import { SourceError, createNet, nativeFetchOf } from './net';
import { createResource } from './resource';
import { guardRequest, scrubUrl } from '../map/guard';
import type { Backend, SourceKey } from '../types';

const memStorage = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, dump: () => Object.fromEntries(m) };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('source registry', () => {
  it('lists every source once, with what the settings row needs', () => {
    expect(SOURCES.map((s) => s.id)).toEqual([
      'maptiler', 'gibs-imerg', 'gibs-overlays', 'iem', 'rainviewer', 'openmeteo', 'accuweather', 'usgs', 'swpc', 'nhc', 'celestrak',
    ]);
    for (const s of SOURCES) {
      for (const text of [s.name, s.provider, s.what, s.coverage, s.licence, s.attribution]) expect(text.length).toBeGreaterThan(3);
      expect(s.docsUrl).toMatch(/^https:\/\//);
      expect(s.attributionUrl).toMatch(/^https:\/\//);
      expect(s.hosts.length).toBeGreaterThan(0);
    }
  });

  it('gives the sources that need a key a pattern, numbered steps and a sign-up page', () => {
    const keyed = SOURCES.filter((s) => s.key);
    expect(keyed.map((s) => s.id)).toEqual(['maptiler', 'accuweather']);
    for (const s of keyed) {
      expect(s.key!.steps.length).toBeGreaterThanOrEqual(3);
      expect(s.key!.signupUrl).toMatch(/^https:\/\//);
      expect(s.key!.env).toMatch(/^SUNNEN_[A-Z]+_KEY$/);
      expect(s.key!.allowance.length).toBeGreaterThan(10);
    }
  });

  it('starts with only what the app already used switched on, and never AccuWeather', () => {
    const on = Object.entries(defaultOn()).filter(([, v]) => v).map(([k]) => k);
    expect(on.sort()).toEqual(['maptiler', 'openmeteo']);
  });

  it('keeps sources that are not built yet off the allow-list', () => {
    const planned = SOURCES.filter((s) => s.planned).map((s) => s.id);
    expect(planned).toEqual(['nhc', 'celestrak']);
    expect(ALLOWED_HOSTS).not.toContain('celestrak.org');
    expect(ALLOWED_HOSTS).not.toContain('mapservices.weather.noaa.gov');
    expect(urlBelongsTo('celestrak', 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544')).toBe(false);
  });

  it('validates keys by shape: 8 to 64 URL-safe characters for MapTiler', () => {
    expect(validSourceKey('maptiler', 'AbCd1234')).toBe(true);
    expect(validSourceKey('maptiler', 'a-b_c-D_0123456789')).toBe(true);
    expect(validSourceKey('maptiler', 'x'.repeat(64))).toBe(true);
    for (const bad of ['', 'short', 'x'.repeat(65), 'has space1', 'semi;colon1', 'key&evil=1', 'k/../../etc', 'ключключ', ' AbCd1234', 'AbCd1234\n', null, undefined, 12345678]) {
      expect(validSourceKey('maptiler', bad)).toBe(false);
    }
    expect(validSourceKey('accuweather', 'x'.repeat(128))).toBe(true);
    expect(validSourceKey('accuweather', 'x'.repeat(129))).toBe(false);
    expect(validSourceKey('usgs', 'AbCd1234')).toBe(false); // takes no key
    expect(validSourceKey('nope', 'AbCd1234')).toBe(false);
  });
});

describe('allow-list', () => {
  it('accepts only https on the standard port, without credentials', () => {
    expect(httpsHost('https://Earthquake.USGS.gov/x')).toBe('earthquake.usgs.gov');
    for (const bad of ['http://earthquake.usgs.gov/x', 'https://earthquake.usgs.gov:8443/x', 'https://user:pw@earthquake.usgs.gov/x', 'ftp://earthquake.usgs.gov', '//earthquake.usgs.gov/x', 'earthquake.usgs.gov', '']) {
      expect(httpsHost(bad)).toBeNull();
    }
  });

  it('matches whole host names', () => {
    expect(urlAllowed('https://gibs.earthdata.nasa.gov/wmts/x')).toBe(true);
    expect(urlAllowed('https://nominatim.openstreetmap.org/search')).toBe(true);
    for (const bad of ['https://evil.gibs.earthdata.nasa.gov/', 'https://earthdata.nasa.gov/', 'https://gibs.earthdata.nasa.gov.example.com/', 'https://example.com/?u=https://gibs.earthdata.nasa.gov/']) {
      expect(urlAllowed(bad)).toBe(false);
    }
  });

  it('ties each URL to its own source', () => {
    expect(urlBelongsTo('usgs', 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson')).toBe(true);
    expect(urlBelongsTo('usgs', 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json')).toBe(false);
    expect(urlBelongsTo('rainviewer', 'https://tilecache.rainviewer.com/v2/radar/x/512/0/0/0/2/1_1.png')).toBe(true);
    expect(urlBelongsTo('openmeteo', 'https://archive-api.open-meteo.com/v1/archive?x=1')).toBe(true);
    expect(urlBelongsTo('nope', 'https://earthquake.usgs.gov/')).toBe(false);
  });

  it('is the core hosts plus the built sources, sorted and unique', () => {
    expect([...ALLOWED_HOSTS]).toEqual([...new Set(ALLOWED_HOSTS)].sort());
    for (const h of CORE_HOSTS) expect(ALLOWED_HOSTS).toContain(h);
    expect(ALLOWED_HOSTS).toEqual([
      'api.maptiler.com', 'api.open-meteo.com', 'api.rainviewer.com', 'archive-api.open-meteo.com', 'dataservice.accuweather.com',
      'earthquake.usgs.gov', 'gibs.earthdata.nasa.gov', 'mesonet.agron.iastate.edu', 'nominatim.openstreetmap.org',
      's3.amazonaws.com', 'services.swpc.noaa.gov', 'tilecache.rainviewer.com',
    ]);
  });
});

describe('Content-Security-Policy', () => {
  const csp = buildCsp(ALLOWED_HOSTS, CORE_PATHS);
  const directive = (name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `))!;

  it('lets the page connect to the allow-list and nowhere else', () => {
    expect(directive('connect-src')).toBe(`connect-src 'self' wails: ${ALLOWED_HOSTS.map((h) => `https://${h}${CORE_PATHS[h] ?? ''}`).join(' ')}`);
    // The shared S3 host is open for the terrain bucket only, not for every bucket on it.
    expect(csp).toContain('https://s3.amazonaws.com/elevation-tiles-prod/');
    expect(csp).not.toMatch(/https:\/\/s3\.amazonaws\.com(?!\/elevation-tiles-prod\/)/);
    expect(directive('img-src')).toContain('https://gibs.earthdata.nasa.gov');
    expect(csp).not.toContain('*');
    expect(csp).not.toContain('http://');
  });

  it('allows no remote, inline or evaluated script, no frames, plugins or form posts', () => {
    // 'self' is http://wails.localhost on Windows; macOS serves the app on the wails: scheme.
    expect(directive('script-src')).toBe("script-src 'self' wails:");
    expect(directive('default-src')).toBe("default-src 'self' wails:");
    expect(csp).not.toMatch(/script-src[^;]*(unsafe-inline|https:|data:|blob:)/);
    expect(csp).not.toContain('unsafe-eval');
    for (const d of ['object-src', 'frame-src', 'base-uri', 'form-action', 'media-src', 'manifest-src']) expect(directive(d)).toBe(`${d} 'none'`);
    expect(directive('worker-src')).toBe("worker-src 'self' wails: blob:");
  });

  it('refuses anything that is not a plain host name', () => {
    for (const bad of ['*.example.com', 'example.com; script-src *', 'https://example.com', 'example.com/path', 'EXAMPLE.com', 'localhost', "a.b'"]) {
      expect(() => buildCsp([bad])).toThrow(/not a plain host/);
    }
    for (const bad of ['/a b/', '/a/;script-src *', 'a/', '/a', '/', "/a'/", '/../']) {
      expect(() => buildCsp(['example.com'], { 'example.com': bad })).toThrow(/not a plain folder/);
    }
    expect(() => buildCsp(['example.com'], { 'other.example.com': '/a/' })).toThrow(/not listed/);
  });
});

describe('map request guard', () => {
  it('lets through the app itself and the allow-list, and blanks everything else', () => {
    const here = 'http://wails.localhost';
    expect(guardRequest('http://wails.localhost/assets/x.js', here).url).toBe('http://wails.localhost/assets/x.js');
    expect(guardRequest('blob:http://wails.localhost/1234', here).url).toBe('blob:http://wails.localhost/1234');
    expect(guardRequest('https://gibs.earthdata.nasa.gov/wmts/a/1/2/3.png', here).url).toContain('gibs.earthdata.nasa.gov');
    expect(guardRequest('https://tiles.example.com/1/2/3.png', here).url).toBe('about:blank');
    expect(guardRequest('http://gibs.earthdata.nasa.gov/wmts/a/1/2/3.png', here).url).toBe('about:blank');
    expect(guardRequest('https://celestrak.org/x', here).url).toBe('about:blank');
    // The shared S3 host: the terrain bucket and nothing else on it.
    expect(guardRequest('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/1/2/3.png', here).url).toContain('elevation-tiles-prod');
    expect(guardRequest('https://s3.amazonaws.com/some-other-bucket/x.png', here).url).toBe('about:blank');
    expect(guardRequest('https://s3.amazonaws.com/elevation-tiles-prod/../other-bucket/x.png', here).url).toBe('about:blank');
    expect(guardRequest('https://s3.amazonaws.com/elevation-tiles-prodx/x.png', here).url).toBe('about:blank');
  });

  it('takes addresses (and with them any key) out of error text', () => {
    const msg = 'AJAXError: Forbidden (403): https://api.maptiler.com/tiles/satellite-v2/3/1/2.jpg?key=EXAMPLEKEY0123456789';
    expect(scrubUrl(msg)).toBe('AJAXError: Forbidden (403): api.maptiler.com');
    expect(scrubUrl(msg)).not.toContain('EXAMPLEKEY');
    expect(scrubUrl('nothing to hide')).toBe('nothing to hide');
  });
});

describe('source switches', () => {
  it('starts from the defaults and remembers changes', () => {
    const st = memStorage();
    const p = createSourcePrefs(st);
    expect(p.enabledIds()).toEqual(['maptiler', 'openmeteo']);
    const seen = vi.fn();
    p.subscribe(seen);
    p.setOn('usgs', true);
    p.setOn('usgs', true); // no change, no event
    p.setLayer('fires', true);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(p.isOn('usgs')).toBe(true);
    expect(createSourcePrefs(st).enabledIds()).toEqual(['maptiler', 'openmeteo', 'usgs']);
    expect(createSourcePrefs(st).get().layers).toEqual({ fires: true });
  });

  it('ignores unknown ids, bad values, broken storage and sources that are not built', () => {
    const p = createSourcePrefs(memStorage({ [PREFS_KEY]: JSON.stringify({ on: { usgs: 'yes', bogus: true, swpc: true, celestrak: true }, layers: { fires: true, nope: true } }) }));
    expect(p.enabledIds()).toEqual(['maptiler', 'openmeteo', 'swpc']);
    expect(p.get().layers).toEqual({ fires: true });
    p.setOn('bogus', true);
    p.setOn('nhc', true);
    expect(p.isOn('bogus')).toBe(false);
    expect(p.isOn('nhc')).toBe(false);
    expect(createSourcePrefs(memStorage({ [PREFS_KEY]: '{not json' })).enabledIds()).toEqual(['maptiler', 'openmeteo']);
    expect(createSourcePrefs(null).enabledIds()).toEqual(['maptiler', 'openmeteo']);
  });

  it('never writes anything but switches to storage', () => {
    const st = memStorage();
    const p = createSourcePrefs(st);
    p.setOn('accuweather', true);
    expect(Object.keys(st.dump())).toEqual([PREFS_KEY]);
    expect(Object.keys(JSON.parse(st.dump()[PREFS_KEY]))).toEqual(['on', 'layers']);
  });
});

describe('guarded fetch', () => {
  const USGS = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';
  const res = (body: string, status = 200) => new Response(body, { status });

  it('makes no request at all for a source that is off', async () => {
    const fetchImpl = vi.fn();
    const native = vi.fn();
    const net = createNet({ isOn: () => false, native: () => native, fetchImpl });
    await expect(net.getJSON('usgs', USGS)).rejects.toMatchObject({ code: 'off' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(native).not.toHaveBeenCalled();
  });

  it('refuses unknown sources and addresses that are not the source\'s own', async () => {
    const fetchImpl = vi.fn();
    const net = createNet({ isOn: () => true, fetchImpl });
    await expect(net.getText('nope', USGS)).rejects.toMatchObject({ code: 'refused' });
    await expect(net.getText('usgs', 'https://example.com/feed.json')).rejects.toMatchObject({ code: 'refused' });
    await expect(net.getText('usgs', USGS.replace('https:', 'http:'))).rejects.toMatchObject({ code: 'refused' });
    await expect(net.getText('usgs', 'https://services.swpc.noaa.gov/json/x.json')).rejects.toMatchObject({ code: 'refused' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fetches without cookies or a referrer, and parses JSON', async () => {
    const fetchImpl = vi.fn(async () => res('{"a":1}'));
    const net = createNet({ isOn: () => true, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await net.getJSON('usgs', USGS)).toEqual({ a: 1 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(USGS);
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports HTTP errors, bad JSON, unreachable hosts and oversized answers by reason, never by address', async () => {
    const mk = (f: () => Promise<Response>) => createNet({ isOn: () => true, fetchImpl: f as unknown as typeof fetch });
    const e1 = await mk(async () => res('busy', 503)).getText('usgs', USGS).catch((e) => e);
    expect(e1).toBeInstanceOf(SourceError);
    expect(e1).toMatchObject({ code: 'http', status: 503, message: 'U.S. Geological Survey answered HTTP 503' });
    await expect(mk(async () => res('<html>')).getJSON('usgs', USGS)).rejects.toMatchObject({ code: 'parse' });
    const e3 = await mk(async () => { throw new TypeError(`Failed to fetch ${USGS}`); }).getText('usgs', USGS).catch((e) => e);
    expect(e3).toMatchObject({ code: 'network' });
    expect(e3.message).not.toContain('http');
    await expect(mk(async () => res('x'.repeat(2000))).getText('usgs', USGS, { maxBytes: 1000 })).rejects.toMatchObject({ code: 'too-large' });
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = (_u: string, init: RequestInit) => new Promise<Response>((_ok, fail) => {
        init.signal!.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')));
      });
      const net = createNet({ isOn: () => true, fetchImpl: fetchImpl as unknown as typeof fetch });
      const p = net.getText('usgs', USGS, { timeoutMs: 5000 }).catch((e) => e);
      await vi.advanceTimersByTimeAsync(5001);
      expect(await p).toMatchObject({ code: 'timeout', message: 'timed out after 5 s' });
    } finally { vi.useRealTimers(); }
  });

  it('uses the backend fetcher in the desktop app, with the same checks first', async () => {
    const native = vi.fn(async () => ({ status: 200, body: '{"ok":true}' }));
    const fetchImpl = vi.fn();
    const net = createNet({ isOn: (id) => id === 'usgs', native: () => native, fetchImpl });
    expect(await net.getJSON('usgs', USGS)).toEqual({ ok: true });
    expect(native).toHaveBeenCalledWith(USGS);
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(net.getText('usgs', 'https://example.com/x')).rejects.toMatchObject({ code: 'refused' });
    await expect(net.getText('swpc', 'https://services.swpc.noaa.gov/json/x.json')).rejects.toMatchObject({ code: 'off' });
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('turns backend refusals and statuses into reasons', async () => {
    const mk = (f: () => Promise<{ status: number; body: string }>) => createNet({ isOn: () => true, native: () => f });
    await expect(mk(async () => ({ status: 404, body: '' })).getText('usgs', USGS)).rejects.toMatchObject({ code: 'http', status: 404 });
    await expect(mk(async () => { throw 'earthquake.usgs.gov: timed out'; }).getText('usgs', USGS)).rejects.toMatchObject({ code: 'timeout' });
    await expect(mk(async () => { throw 'earthquake.usgs.gov: too many requests, slow down'; }).getText('usgs', USGS)).rejects.toMatchObject({ code: 'network', message: 'earthquake.usgs.gov: too many requests, slow down' });
    await expect(mk(async () => ({ status: 200, body: 'x'.repeat(50) })).getText('usgs', USGS, { maxBytes: 10 })).rejects.toMatchObject({ code: 'too-large' });
  });

  it('finds the backend fetcher only when it is there', () => {
    const f = async () => ({ status: 200, body: '' });
    expect(nativeFetchOf({ go: { main: { App: { FetchSource: f } } } })).toBe(f);
    expect(nativeFetchOf({ go: { main: { App: {} } } })).toBeNull();
    expect(nativeFetchOf({})).toBeNull();
    expect(nativeFetchOf(undefined)).toBeNull();
  });
});

describe('cached resource', () => {
  it('loads once, reuses the value for its lifetime, then refreshes', async () => {
    const load = vi.fn(async () => load.mock.calls.length);
    const onChange = vi.fn();
    const r = createResource(load, { ttlMs: 1000, retryMs: 500, onChange });
    expect(r.state()).toBe('empty');
    expect(r.ensure(0)).toBe(true);
    expect(r.ensure(0)).toBe(false); // one request at a time
    expect(r.state()).toBe('loading');
    await tick();
    expect(r.peek()).toBe(1);
    expect(r.state()).toBe('ok');
    expect(r.fetchedAt()).toBe(0);
    expect(r.ensure(999)).toBe(false);
    expect(r.ensure(1000)).toBe(true);
    await tick();
    expect(r.peek()).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenCalled();
  });

  it('waits before retrying a failure, and keeps the last good value meanwhile', async () => {
    let fail = false;
    const load = vi.fn(async () => { if (fail) throw new Error('USGS answered HTTP 503'); return 'good'; });
    const r = createResource(load, { ttlMs: 100, retryMs: 500 });
    r.ensure(0);
    await tick();
    fail = true;
    r.ensure(200);
    await tick();
    expect(r.state()).toBe('error');
    expect(r.error()).toBe('USGS answered HTTP 503');
    expect(r.peek()).toBe('good');
    expect(r.ensure(600)).toBe(false); // no retry storm
    expect(r.ensure(700)).toBe(true);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('forgets everything when cleared, including an answer still on its way', async () => {
    let finish!: (v: string) => void;
    const r = createResource(() => new Promise<string>((ok) => { finish = ok; }), { ttlMs: 1000, retryMs: 1000 });
    r.ensure(0);
    r.clear();
    finish('late');
    await tick();
    expect(r.peek()).toBeUndefined();
    expect(r.state()).toBe('empty');
  });
});

describe('key controller', () => {
  const KEY = 'EXAMPLEKEY0123456789';
  function setup(over: Partial<Backend> = {}) {
    const stored = new Map<string, string>();
    const rows = (): SourceKey[] => [
      { id: 'maptiler', hasKey: stored.has('maptiler'), from: stored.has('maptiler') ? 'keystore' : '', env: 'SUNNEN_MAPTILER_KEY' },
      { id: 'accuweather', hasKey: stored.has('accuweather'), from: stored.has('accuweather') ? 'keystore' : '', env: 'SUNNEN_ACCUWEATHER_KEY' },
    ];
    const backend = {
      SourceKeys: vi.fn(async () => rows()),
      SetSourceKey: vi.fn(async (id: string, k: string) => { stored.set(id, k); }),
      ClearSourceKey: vi.fn(async (id: string) => { stored.delete(id); }),
      TestSourceKey: vi.fn(async () => ({ ok: true, message: 'MapTiler accepted the key.' })),
      ...over,
    } as unknown as Backend;
    const prefs = createSourcePrefs(memStorage());
    const status = createStatusStore();
    const onChange = vi.fn();
    const keys = createKeyController({ backend, prefs, status, onChange });
    return { backend, prefs, status, keys, onChange, stored };
  }

  it('shows a keyed source as needing a key until one is saved', async () => {
    const { keys, status, prefs } = setup();
    await keys.refresh();
    expect(status.of('maptiler')).toEqual({ state: 'needs-key', detail: 'Needs your key.' });
    expect(status.of('accuweather').state).toBe('off');
    prefs.setOn('accuweather', true);
    expect(status.of('accuweather').state).toBe('needs-key');
  });

  it('refuses a malformed key before it reaches the backend', async () => {
    const { keys, backend } = setup();
    await expect(keys.save('maptiler', 'bad key!')).rejects.toThrow(BAD_KEY);
    await expect(keys.save('maptiler', '')).rejects.toThrow(BAD_KEY);
    expect(await keys.test('maptiler', 'bad key!')).toEqual({ ok: false, message: BAD_KEY });
    expect(backend.SetSourceKey).not.toHaveBeenCalled();
    expect(backend.TestSourceKey).not.toHaveBeenCalled();
  });

  it('saves a trimmed key, then knows only that one exists', async () => {
    const { keys, backend, status, onChange, stored } = setup();
    await keys.save('maptiler', `  ${KEY}\n`);
    expect(backend.SetSourceKey).toHaveBeenCalledWith('maptiler', KEY);
    expect(stored.get('maptiler')).toBe(KEY);
    expect(keys.info('maptiler')).toEqual({ id: 'maptiler', hasKey: true, from: 'keystore', env: 'SUNNEN_MAPTILER_KEY' });
    expect(JSON.stringify([keys.info('maptiler'), status.get()])).not.toContain(KEY);
    expect(status.of('maptiler').state).toBe('waiting');
    expect(onChange).toHaveBeenCalledWith('maptiler');
  });

  it('records the result of testing the saved key as the source status', async () => {
    const { keys, status, backend } = setup();
    await keys.save('maptiler', KEY);
    expect(await keys.test('maptiler', '')).toEqual({ ok: true, message: 'MapTiler accepted the key.' });
    expect(backend.TestSourceKey).toHaveBeenCalledWith('maptiler', '');
    expect(status.of('maptiler')).toEqual({ state: 'ok', detail: 'Working. MapTiler accepted the key.' });
    // Testing a typed, unsaved key says nothing about the saved one.
    (backend.TestSourceKey as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, message: 'MapTiler refused this key.' });
    expect((await keys.test('maptiler', 'OTHERKEY12345')).ok).toBe(false);
    expect(status.of('maptiler').state).toBe('ok');
  });

  it('shows a refused key as an error with the reason', async () => {
    const { keys, status } = setup({ TestSourceKey: vi.fn(async () => ({ ok: false, message: 'MapTiler refused this key.' })) as never });
    await keys.save('maptiler', KEY);
    await keys.test('maptiler', '');
    expect(status.of('maptiler')).toEqual({ state: 'error', detail: 'MapTiler refused this key.' });
  });

  it('removes a key and goes back to needing one', async () => {
    const { keys, status, onChange } = setup();
    await keys.save('maptiler', KEY);
    await keys.clear('maptiler');
    expect(keys.info('maptiler')!.hasKey).toBe(false);
    expect(status.of('maptiler').state).toBe('needs-key');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('passes on why the key store refused, and says when an environment variable wins', async () => {
    const a = setup({ SetSourceKey: vi.fn(async () => { throw 'the system key store is not available'; }) as never });
    await expect(a.keys.save('maptiler', KEY)).rejects.toThrow('the system key store is not available');
    const b = setup({ SourceKeys: vi.fn(async () => [{ id: 'maptiler', hasKey: true, from: 'env', env: 'SUNNEN_MAPTILER_KEY' }]) as never });
    await b.keys.refresh();
    expect(b.status.of('maptiler').detail).toContain('SUNNEN_MAPTILER_KEY');
  });
});
