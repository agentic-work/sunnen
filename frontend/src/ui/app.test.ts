// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { createStore } from '../state';
import { bootApp, type AppDeps } from './app';
import type { Backend } from '../types';

function setup(over: Partial<Backend> = {}) {
  const store = createStore({
    time: new Date(Date.UTC(2026, 5, 21, 18)), live: false, playing: false, speed: 3600,
    location: { lat: 0, lon: 0, name: 'X', timeZone: 'UTC' }, basemap: 'hybrid',
    showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
  });
  let pick: (lat: number, lon: number) => void = () => {};
  const view = { flyTo: vi.fn(), setImageryKey: vi.fn(), onPick: (cb: typeof pick) => { pick = cb; }, destroy: vi.fn() };
  const backend = {
    TimeZoneAt: vi.fn().mockResolvedValue({ name: 'Europe/Paris', offsetMinutes: 120, abbrev: 'CEST' }),
    Reverse: vi.fn().mockResolvedValue({ name: 'Paris', displayName: 'Paris, France' }),
    ...over,
  } as unknown as Backend;
  const destroyed: string[] = [];
  const mk = (name: string) => vi.fn((el: HTMLElement) => { el.dataset.mounted = name; return { destroy: () => destroyed.push(name) }; });
  const stopClock = vi.fn();
  const deps: AppDeps = {
    store, backend, createMapView: () => view, startClock: () => stopClock,
    mounts: { search: mk('search'), layers: mk('layers'), info: mk('info'), timebar: mk('timebar'),
      polar: mk('polar'), year: mk('year'), analemma: mk('analemma') },
  };
  const root = document.createElement('div');
  document.body.append(root);
  const app = bootApp(root, deps);
  return { store, root, app, view, deps, destroyed, stopClock, pick: (a: number, b: number) => pick(a, b) };
}

describe('bootApp', () => {
  it('builds shell and mounts every widget into its slot', () => {
    const { root } = setup();
    expect(root.querySelector('#map')).toBeTruthy();
    for (const [sel, name] of [['#search', 'search'], ['#layers', 'layers'], ['#info', 'info'], ['#timebar', 'timebar'],
      ['#chart-polar-slot', 'polar'], ['#chart-year-slot', 'year'], ['#chart-analemma-slot', 'analemma']]) {
      expect((root.querySelector(sel) as HTMLElement).dataset.mounted).toBe(name);
    }
  });

  it('credits NASA imagery by default and never asks the map for a keyed source', async () => {
    const AppInfo = vi.fn().mockResolvedValue({ version: '1.2.0', geocoderProvider: 'nominatim', go: 'go', imageryProvider: 'gibs', imageryKey: '' });
    const { root, view } = setup({ AppInfo });
    await vi.waitFor(() => expect(AppInfo).toHaveBeenCalled());
    await Promise.resolve();
    expect(root.querySelector('.ge-attrib')!.textContent).toContain('Imagery and maps: NASA EOSDIS GIBS');
    expect(root.querySelector('.ge-attrib')!.textContent).not.toMatch(/Esri|CARTO/);
    expect(view.setImageryKey).not.toHaveBeenCalled();
  });

  it("switches to the user's own imagery key when the backend reports one", async () => {
    const AppInfo = vi.fn().mockResolvedValue({ version: '1.2.0', geocoderProvider: 'maptiler', go: 'go', imageryProvider: 'maptiler', imageryKey: 'AbCd1234efGH5678ijkl' });
    const { root, view } = setup({ AppInfo });
    await vi.waitFor(() => expect(view.setImageryKey).toHaveBeenCalledWith('AbCd1234efGH5678ijkl'));
    expect(root.querySelector('.ge-attrib')!.textContent).toContain('© MapTiler');
  });

  it('ctx.flyTo forwards to the map view', () => {
    const { deps, view } = setup();
    const ctx = (deps.mounts.search as any).mock.calls[0][1];
    ctx.flyTo(1, 2, 3);
    expect(view.flyTo).toHaveBeenCalledWith(1, 2, 3);
  });

  it('map pick sets location then refines name and timezone', async () => {
    const { store, pick } = setup();
    pick(48.8566, 2.3522);
    expect(store.get().location).toMatchObject({ lat: 48.8566, lon: 2.3522, timeZone: 'UTC' });
    await vi.waitFor(() => expect(store.get().location.name).toBe('Paris'));
    expect(store.get().location.timeZone).toBe('Europe/Paris');
  });

  it('stale pick is ignored', async () => {
    let resolveFirst!: (v: unknown) => void;
    const TimeZoneAt = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValue({ name: 'Asia/Tokyo', offsetMinutes: 540, abbrev: 'JST' });
    const { store, pick } = setup({ TimeZoneAt } as any);
    pick(10, 10);
    pick(35.68, 139.69);
    await vi.waitFor(() => expect(store.get().location.timeZone).toBe('Asia/Tokyo'));
    resolveFirst({ name: 'Africa/Lagos', offsetMinutes: 60, abbrev: 'WAT' });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.get().location).toMatchObject({ lat: 35.68, timeZone: 'Asia/Tokyo' });
  });

  it('reverse failure keeps coordinate name; tz failure -> UTC', async () => {
    const { store, pick } = setup({ Reverse: vi.fn().mockRejectedValue(new Error('x')), TimeZoneAt: vi.fn().mockRejectedValue(new Error('y')) } as any);
    pick(1.5, 2.5);
    await new Promise((r) => setTimeout(r, 0));
    expect(store.get().location).toMatchObject({ name: '1.5000, 2.5000', timeZone: 'UTC' });
  });

  it('publishes floating panel heights as CSS vars', () => {
    const { root } = setup();
    expect(root.style.getPropertyValue('--layers-h')).toMatch(/^\d+px$/);
    expect(root.style.getPropertyValue('--timebar-h')).toMatch(/^\d+px$/);
  });

  it('sidebar toggle and destroy', () => {
    const { root, app, destroyed, stopClock, view } = setup();
    (root.querySelector('.ge-sidebar-toggle') as HTMLButtonElement).click();
    expect(root.classList.contains('ge-sidebar-collapsed')).toBe(true);
    app.destroy();
    expect(destroyed).toHaveLength(7);
    expect(stopClock).toHaveBeenCalled();
    expect(view.destroy).toHaveBeenCalled();
  });

  it('a throwing mount shows an error toast but others still mount', () => {
    const store = setup();
    void store;
    const s2 = setup();
    const deps = { ...s2.deps, mounts: { ...s2.deps.mounts, year: () => { throw new Error('boom'); } } };
    const root = document.createElement('div');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    bootApp(root, deps);
    expect(root.querySelector('.ge-toast--error')?.textContent).toContain('Daylight chart');
    expect((root.querySelector('#chart-analemma-slot') as HTMLElement).dataset.mounted).toBe('analemma');
  });

  it('sends a link that leaves the app to the system browser, until destroyed', () => {
    const winOpen = vi.spyOn(window, 'open').mockReturnValue(null); // other tests leave their apps mounted
    const s = setup();
    const openExternal = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);
    const app = bootApp(root, { ...s.deps, openExternal });
    // What MapLibre's attribution control writes into the map element.
    const mapEl = root.querySelector('#map')!;
    mapEl.innerHTML = '<div class="maplibregl-ctrl-attrib-inner">Imagery: <a href="https://earthdata.nasa.gov/gibs">NASA EOSDIS GIBS</a></div>';
    const click = () => {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
      root.addEventListener('click', (e) => e.preventDefault(), { once: true }); // keep the test DOM where it is
      mapEl.querySelector('a')!.dispatchEvent(ev);
    };
    click();
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://earthdata.nasa.gov/gibs');
    app.destroy();
    root.append(mapEl);
    click();
    expect(openExternal).toHaveBeenCalledTimes(1);
    winOpen.mockRestore();
  });

  it('a map that rejects a fly-to target does not break the widget that asked', () => {
    const s = setup();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    let ctx: { flyTo(lat: number, lon: number, zoom?: number): void } | undefined;
    const search = vi.fn((_el: HTMLElement, c: typeof ctx) => { ctx = c; return { destroy() {} }; });
    const view = { ...s.view, flyTo: vi.fn(() => { throw new Error('Invalid LngLat latitude value: must be between -90 and 90'); }) };
    bootApp(document.createElement('div'), {
      ...s.deps, createMapView: () => view, mounts: { ...s.deps.mounts, search: search as unknown as AppDeps['mounts']['search'] },
    });
    expect(() => ctx!.flyTo(95, 10, 4)).not.toThrow();
    expect(view.flyTo).toHaveBeenCalledWith(95, 10, 4);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('bootApp: data sources', () => {
  function boot(AppInfo: ReturnType<typeof vi.fn>) {
    const store = createStore({
      time: new Date(Date.UTC(2026, 5, 21, 18)), live: false, playing: false, speed: 3600,
      location: { lat: 0, lon: 0, name: 'X', timeZone: 'UTC' }, basemap: 'hybrid',
      showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
    });
    const view = { flyTo: vi.fn(), setImageryKey: vi.fn(), onPick: vi.fn(), destroy: vi.fn() };
    const mk = (name: string) => vi.fn((el: HTMLElement) => { el.dataset.mounted = name; return { destroy: vi.fn() }; });
    let lines: string[] = [];
    const subs = new Set<() => void>();
    const credits = {
      get: () => lines,
      subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
      set: (next: string[]) => { lines = next; subs.forEach((f) => f()); },
    };
    const root = document.createElement('div');
    document.body.append(root);
    const app = bootApp(root, {
      store, backend: { AppInfo } as unknown as Backend, createMapView: () => view, startClock: () => () => {}, credits,
      mounts: { search: mk('search'), layers: mk('layers'), info: mk('info'), timebar: mk('timebar'),
        polar: mk('polar'), year: mk('year'), analemma: mk('analemma'), settings: mk('settings'), weatherbar: mk('weatherbar') },
    });
    return { root, app, view, credits, subs };
  }
  const info = (imageryKey: string) => ({ version: '1.2.0', geocoderProvider: 'x', go: 'go', imageryProvider: imageryKey ? 'maptiler' : 'gibs', imageryKey });

  it('mounts the settings button in the top bar and the live-data bar under the time bar', () => {
    const { root } = boot(vi.fn().mockResolvedValue(info('')));
    expect(root.querySelector<HTMLElement>('.ge-topbar #settings-slot')!.dataset.mounted).toBe('settings');
    expect(root.querySelector<HTMLElement>('#timebar #weatherbar')!.dataset.mounted).toBe('weatherbar');
  });

  it('credits whatever live data is on the map, and drops the credit when it leaves', async () => {
    const { root, credits, app, subs } = boot(vi.fn().mockResolvedValue(info('')));
    const text = () => root.querySelector('[data-testid=attribution]')!.textContent!;
    expect(text()).toBe('Imagery and maps: NASA EOSDIS GIBS · Terrain: AWS Terrain Tiles · Sun: NOAA/Meeus');
    credits.set(['Weather data by RainViewer', 'Earthquakes: USGS']);
    expect(text()).toMatch(/Sun: NOAA\/Meeus · Weather data by RainViewer · Earthquakes: USGS$/);
    credits.set([]);
    expect(text()).not.toContain('RainViewer');
    app.destroy();
    expect(subs.size).toBe(0);
  });

  it('re-reads the map key when asked: a new key is applied, a removed key goes back to NASA GIBS', async () => {
    const AppInfo = vi.fn().mockResolvedValue(info(''));
    const { root, app, view } = boot(AppInfo);
    await vi.waitFor(() => expect(AppInfo).toHaveBeenCalledTimes(1));
    expect(view.setImageryKey).not.toHaveBeenCalled();
    AppInfo.mockResolvedValue(info('AbCd1234efGH5678ijkl'));
    app.refreshImagery();
    await vi.waitFor(() => expect(view.setImageryKey).toHaveBeenLastCalledWith('AbCd1234efGH5678ijkl'));
    expect(root.querySelector('[data-testid=attribution]')!.textContent).toContain('© MapTiler');
    // MapTiler's Free plan requires its logo on the map while its tiles are shown.
    const logo = root.querySelector<HTMLAnchorElement>('[data-testid=maptiler-logo]')!;
    expect(logo.hidden).toBe(false);
    expect(logo.getAttribute('href')).toBe('https://www.maptiler.com/');
    expect(logo.querySelector('img')!.getAttribute('src')).toBe('https://api.maptiler.com/resources/logo.svg');
    AppInfo.mockResolvedValue(info(''));
    app.refreshImagery();
    await vi.waitFor(() => expect(view.setImageryKey).toHaveBeenLastCalledWith(null));
    expect(root.querySelector('[data-testid=attribution]')!.textContent).toContain('NASA EOSDIS GIBS');
    // With the source off the logo is gone and its picture is no longer requested.
    expect(logo.hidden).toBe(true);
    expect(logo.querySelector('img')).toBeNull();
    expect(root.textContent).not.toContain('AbCd1234efGH5678ijkl');
  });
});
