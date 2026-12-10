// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountSearch, zoomFor, parseLatLon } from './search';
import { createStore, type AppState } from '../state';
import type { Backend, Place } from '../types';

const initState = (): AppState => ({
  time: new Date(0), live: true, playing: false, speed: 3600,
  location: { lat: 0, lon: 0, name: 'Init', timeZone: 'UTC' },
  basemap: 'hybrid', showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
});

const place = (over: Partial<Place> = {}): Place => ({
  name: 'Paris', displayName: 'Paris, Île-de-France, France', lat: 48.8566, lon: 2.3522,
  kind: 'city', country: 'France', bbox: [0, 0, 0, 0], timeZone: 'Europe/Paris', ...over,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Let pending promise callbacks run. */
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

// Type-ahead is for MapTiler only; the existing behaviour tests run with it.
async function setup(geocoderProvider = 'maptiler') {
  const backend = {
    Search: vi.fn<(q: string) => Promise<Place[]>>(async () => [place()]),
    TimeZoneAt: vi.fn(async () => ({ name: 'Europe/Berlin', offsetMinutes: 60, abbrev: 'CET' })),
    AppInfo: vi.fn(async () => ({ version: '1.2.0', build: 'dev', geocoderProvider, go: 'go', imageryProvider: 'gibs', imageryKey: '' })),
  };
  const store = createStore(initState());
  const flyTo = vi.fn();
  const el = document.createElement('div');
  document.body.append(el);
  const comp = mountSearch(el, { store, backend: backend as unknown as Backend, flyTo });
  const input = el.querySelector<HTMLInputElement>('[data-testid="search-input"]')!;
  const type = (v: string) => {
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const key = (k: string) => input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const results = () => Array.from(el.querySelectorAll<HTMLElement>('[data-testid="search-result"]'));
  await flush();
  return { backend, store, flyTo, el, comp, input, type, key, results };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('zoomFor / parseLatLon', () => {
  it('maps kinds to zoom', async () => {
    expect(zoomFor('country')).toBe(4);
    expect(zoomFor('state')).toBe(6);
    expect(zoomFor('region')).toBe(6);
    expect(zoomFor('city')).toBe(10);
    expect(zoomFor('town')).toBe(10);
    expect(zoomFor('village')).toBe(13);
    expect(zoomFor('suburb')).toBe(13);
    expect(zoomFor('house')).toBe(15);
    expect(zoomFor('')).toBe(15);
  });
  it('parses coordinate pairs', async () => {
    expect(parseLatLon('39.7392, -104.9903')).toEqual({ lat: 39.7392, lon: -104.9903 });
    expect(parseLatLon('-33.9 18.4')).toEqual({ lat: -33.9, lon: 18.4 });
    expect(parseLatLon('10,20')).toEqual({ lat: 10, lon: 20 });
    expect(parseLatLon('91, 0')).toBe('out-of-range');
    expect(parseLatLon('0, -181')).toBe('out-of-range');
    expect(parseLatLon('Paris')).toBeNull();
    expect(parseLatLon('12')).toBeNull();
  });
});

describe('mountSearch', () => {
  it('renders input with placeholder', async () => {
    const { input, comp } = await setup();
    expect(input.placeholder).toBe('Search places or enter lat, lon');
    comp.destroy();
  });

  it('debounces 300ms and calls Search once with the final query', async () => {
    const { backend, type, results } = await setup();
    type('P'); type('Pa'); type('Par'); type('Pari');
    vi.advanceTimersByTime(299);
    expect(backend.Search).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(backend.Search).toHaveBeenCalledTimes(1);
    expect(backend.Search).toHaveBeenCalledWith('Pari');
    await flush();
    expect(results()).toHaveLength(1);
    expect(results()[0].textContent).toContain('Paris');
    expect(results()[0].textContent).toContain('France');
  });

  it('does not search below 2 chars', async () => {
    const { backend, type } = await setup();
    type('P');
    vi.advanceTimersByTime(1000);
    expect(backend.Search).not.toHaveBeenCalled();
  });

  it('ignores stale responses', async () => {
    const { backend, type, results } = await setup();
    const first = deferred<Place[]>();
    const second = deferred<Place[]>();
    backend.Search.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    type('Lon');
    vi.advanceTimersByTime(300);
    type('Berlin');
    vi.advanceTimersByTime(300);
    expect(backend.Search).toHaveBeenCalledTimes(2);
    second.resolve([place({ name: 'Berlin', displayName: 'Berlin, Germany' })]);
    await flush();
    first.resolve([place({ name: 'London' }), place({ name: 'Londonderry' })]);
    await flush();
    expect(results()).toHaveLength(1);
    expect(results()[0].textContent).toContain('Berlin');
  });

  it('shows loading, then No results / error', async () => {
    const { backend, type, el } = await setup();
    const d = deferred<Place[]>();
    backend.Search.mockReturnValueOnce(d.promise).mockRejectedValueOnce(new Error('offline'));
    type('zzzz');
    vi.advanceTimersByTime(300);
    expect(el.querySelector<HTMLElement>('.ge-search-spinner')!.hidden).toBe(false);
    d.resolve([]);
    await flush();
    expect(el.querySelector<HTMLElement>('.ge-search-spinner')!.hidden).toBe(true);
    expect(el.querySelector('[data-testid="search-status"]')!.textContent).toBe('No results');
    type('yyyy');
    vi.advanceTimersByTime(300);
    await flush();
    expect(el.querySelector('[data-testid="search-status"]')!.textContent).toContain('offline');
  });

  it('Enter selects highlighted result: sets store and flies', async () => {
    const { backend, store, flyTo, type, key, input, el } = await setup();
    backend.Search.mockResolvedValueOnce([
      place(),
      place({ name: 'Paris', displayName: 'Paris, Texas', lat: 33.66, lon: -95.55, kind: 'town', country: 'USA', timeZone: 'America/Chicago' }),
    ]);
    type('Paris');
    vi.advanceTimersByTime(300);
    await flush();
    key('ArrowDown'); key('ArrowDown');
    key('Enter');
    await flush();
    expect(store.get().location).toEqual({ lat: 33.66, lon: -95.55, name: 'Paris', timeZone: 'America/Chicago' });
    expect(flyTo).toHaveBeenCalledWith(33.66, -95.55, 10);
    expect(backend.TimeZoneAt).not.toHaveBeenCalled();
    expect(input.value).toBe('Paris');
    expect(el.querySelector<HTMLElement>('.ge-search-dropdown')!.hidden).toBe(true);
  });

  it('Enter without highlight selects the first result', async () => {
    const { store, flyTo, type, key } = await setup();
    type('Paris');
    vi.advanceTimersByTime(300);
    await flush();
    key('Enter');
    await flush();
    expect(store.get().location.name).toBe('Paris');
    expect(flyTo).toHaveBeenCalledWith(48.8566, 2.3522, 10);
  });

  it('click selects and falls back to TimeZoneAt when timeZone empty', async () => {
    const { backend, store, flyTo, type, results } = await setup();
    backend.Search.mockResolvedValueOnce([
      place({ name: '', displayName: 'Somewhere, Germany', lat: 52.5, lon: 13.4, kind: 'country', timeZone: '' }),
    ]);
    type('somewhere');
    vi.advanceTimersByTime(300);
    await flush();
    results()[0].click();
    await flush();
    expect(backend.TimeZoneAt).toHaveBeenCalledWith(52.5, 13.4, expect.any(Number));
    expect(store.get().location).toEqual({ lat: 52.5, lon: 13.4, name: 'Somewhere, Germany', timeZone: 'Europe/Berlin' });
    expect(flyTo).toHaveBeenCalledWith(52.5, 13.4, 4);
  });

  it('TimeZoneAt failure falls back to UTC', async () => {
    const { backend, store, type, key } = await setup();
    backend.Search.mockResolvedValueOnce([place({ timeZone: '' })]);
    backend.TimeZoneAt.mockRejectedValueOnce(new Error('nope'));
    type('Paris');
    vi.advanceTimersByTime(300);
    await flush();
    key('Enter');
    await flush();
    expect(store.get().location.timeZone).toBe('UTC');
  });

  it('Escape and outside click close the dropdown', async () => {
    const { type, key, el } = await setup();
    const dd = el.querySelector<HTMLElement>('.ge-search-dropdown')!;
    type('Paris');
    vi.advanceTimersByTime(300);
    await flush();
    expect(dd.hidden).toBe(false);
    key('Escape');
    expect(dd.hidden).toBe(true);
    type('Paris!');
    vi.advanceTimersByTime(300);
    await flush();
    expect(dd.hidden).toBe(false);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(dd.hidden).toBe(true);
  });

  it('coordinate input offers a Go to result without calling Search', async () => {
    const { backend, store, flyTo, type, key, results } = await setup();
    type('39.7392, -104.9903');
    vi.advanceTimersByTime(1000);
    expect(backend.Search).not.toHaveBeenCalled();
    expect(results()).toHaveLength(1);
    expect(results()[0].textContent).toContain('Go to 39.7392° N, 104.9903° W');
    key('Enter');
    await flush();
    expect(backend.TimeZoneAt).toHaveBeenCalled();
    expect(store.get().location).toMatchObject({ lat: 39.7392, lon: -104.9903, timeZone: 'Europe/Berlin' });
    expect(flyTo).toHaveBeenCalledWith(39.7392, -104.9903, 15);
  });

  it('out-of-range coordinates show an error and no results', async () => {
    const { backend, type, results, el } = await setup();
    type('95, 200');
    vi.advanceTimersByTime(1000);
    expect(backend.Search).not.toHaveBeenCalled();
    expect(results()).toHaveLength(0);
    expect(el.querySelector('[data-testid="search-status"]')!.textContent).toMatch(/out of range/i);
  });

  it('clear button empties input', async () => {
    const { type, input, el } = await setup();
    type('Paris');
    const clear = el.querySelector<HTMLButtonElement>('[data-testid="search-clear"]')!;
    expect(clear.hidden).toBe(false);
    clear.click();
    expect(input.value).toBe('');
    expect(clear.hidden).toBe(true);
  });

  it('destroy removes DOM, timers, and listeners', async () => {
    const { backend, type, comp, el, input } = await setup();
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    type('Paris');
    comp.destroy();
    vi.advanceTimersByTime(1000);
    await flush();
    expect(backend.Search).not.toHaveBeenCalled();
    expect(el.querySelector('.ge-search')).toBeNull();
    expect(removeSpy).toHaveBeenCalledWith('mousedown', expect.any(Function), true);
    // input listener detached: typing on the detached input does nothing
    input.value = 'Berlin';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(1000);
    expect(backend.Search).not.toHaveBeenCalled();
    removeSpy.mockRestore();
  });

  it('refuses a geocoder result whose position is not on Earth', async () => {
    const { backend, store, flyTo, type, results, el } = await setup();
    const before = store.get().location;
    for (const bad of [{ lat: 95, lon: 10 }, { lat: 10, lon: 200 }, { lat: NaN, lon: 10 }, { lat: 10, lon: Infinity }]) {
      backend.Search.mockResolvedValueOnce([place({ name: 'Nowhere', ...bad })]);
      type(`nowhere ${bad.lat} ${bad.lon} x`);
      vi.advanceTimersByTime(300);
      await flush();
      results()[0].click();
      await flush();
      expect(store.get().location, JSON.stringify(bad)).toBe(before);
      expect(flyTo).not.toHaveBeenCalled();
      expect(el.querySelector('[data-testid="search-status"]')!.textContent).toContain('no usable position');
    }
    // A sound result still works afterwards.
    type('Paris');
    vi.advanceTimersByTime(300);
    await flush();
    results()[0].click();
    await flush();
    expect(store.get().location.name).toBe('Paris');
    expect(flyTo).toHaveBeenCalledTimes(1);
  });
});

// The public Nominatim server's usage policy forbids client-side autocomplete:
// with any geocoder but MapTiler, nothing is sent until the user presses Enter.
describe('mountSearch without type-ahead', () => {
  for (const provider of ['nominatim', 'nominatim (browser)']) {
    it(`${provider}: typing sends nothing; Enter searches once`, async () => {
      const { backend, type, key, results, el } = await setup(provider);
      type('de'); type('denv'); type('denver c'); type('denver colorado');
      vi.advanceTimersByTime(5000);
      await flush();
      expect(backend.Search).not.toHaveBeenCalled();
      expect(el.querySelector('[data-testid="search-status"]')!.textContent).toBe('Press Enter to search');
      key('Enter');
      expect(backend.Search).toHaveBeenCalledTimes(1);
      expect(backend.Search).toHaveBeenCalledWith('denver colorado');
      await flush();
      expect(results()).toHaveLength(1);
    });
  }

  it('Enter while that search is still running does not send it again', async () => {
    const { backend, type, key } = await setup('nominatim');
    const d = deferred<Place[]>();
    backend.Search.mockReturnValueOnce(d.promise);
    type('Paris');
    key('Enter'); key('Enter');
    expect(backend.Search).toHaveBeenCalledTimes(1);
    d.resolve([]);
    await flush();
  });

  it('Enter below 2 characters or on coordinates sends nothing', async () => {
    const { backend, type, key } = await setup('nominatim');
    type('P'); key('Enter');
    type('95, 200'); key('Enter');
    expect(backend.Search).not.toHaveBeenCalled();
  });

  it('an unknown provider (AppInfo failed) is treated as no type-ahead', async () => {
    const { backend, type, input } = await setup('maptiler');
    backend.AppInfo.mockRejectedValue(new Error('no backend'));
    input.dispatchEvent(new Event('focus'));
    await flush();
    type('Paris');
    vi.advanceTimersByTime(1000);
    expect(backend.Search).not.toHaveBeenCalled();
  });

  it('switching to MapTiler in Settings turns type-ahead on at the next focus', async () => {
    const { backend, type, input } = await setup('nominatim');
    backend.AppInfo.mockResolvedValue({ version: '1.2.0', build: 'dev', geocoderProvider: 'maptiler', go: 'go', imageryProvider: 'maptiler', imageryKey: '' });
    input.dispatchEvent(new Event('focus'));
    await flush();
    type('Paris');
    vi.advanceTimersByTime(300);
    expect(backend.Search).toHaveBeenCalledWith('Paris');
  });
});
