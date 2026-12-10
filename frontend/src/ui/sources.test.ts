// @vitest-environment happy-dom
// The settings dialog (data sources) and the live-data timeline.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createStore, type AppState } from '../state';
import type { Backend, SourceKey } from '../types';
import type { Ctx } from './component';
import { SOURCES } from '../sources/registry';
import { createSourcePrefs } from '../sources/prefs';
import { NO_WEATHER, createReadoutStore, createStatusStore, type LiveReadout } from '../sources/status';
import { createKeyController } from '../sources/keys';
import { createSettingsMount, openSettings } from './settings';
import { STEPS, STEP_MS, createWeatherBarMount, relative, sliderValue } from './weatherbar';
import { createBackend } from '../backend';
import { fetchWeather } from './motion';

const KEY = 'EXAMPLEKEY0123456789';
const NOW = Date.parse('2026-12-07T15:15:00Z');
const tick = () => new Promise((r) => setTimeout(r, 0));
const memStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, all: () => [...m.values()].join('|') };
};
const state = (t: number): AppState => ({
  location: { lat: 51.4779, lon: 0, name: 'Greenwich', timeZone: 'UTC' }, time: new Date(t), live: true, playing: false, speed: 1,
  basemap: 'satellite', globe: true, show3D: false,
} as unknown as AppState);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`)!;

afterEach(() => { document.body.innerHTML = ''; });

describe('settings: data sources', () => {
  function setup(over: Partial<Backend> = {}) {
    const stored = new Map<string, string>();
    const backend = {
      SourceKeys: vi.fn(async (): Promise<SourceKey[]> => ['maptiler', 'accuweather'].map((id) => ({
        id, hasKey: stored.has(id), from: stored.has(id) ? 'keystore' : '', env: `SUNNEN_${id.toUpperCase()}_KEY`,
      }))),
      SetSourceKey: vi.fn(async (id: string, k: string) => { stored.set(id, k); }),
      ClearSourceKey: vi.fn(async (id: string) => { stored.delete(id); }),
      TestSourceKey: vi.fn(async () => ({ ok: true, message: 'MapTiler accepted the key.' })),
      OpenSourceLink: vi.fn(async () => {}),
      ...over,
    } as unknown as Backend;
    const storage = memStorage();
    const prefs = createSourcePrefs(storage);
    const status = createStatusStore();
    const keys = createKeyController({ backend, prefs, status });
    const host = document.createElement('div');
    document.body.append(host);
    const comp = createSettingsMount({ prefs, status, keys })(host, { store: createStore(state(NOW)), backend, flyTo() {} } as Ctx);
    return { backend, prefs, status, keys, comp, storage, stored };
  }

  it('opens from the button and closes with Escape', () => {
    const { comp } = setup();
    expect($('settings').hidden).toBe(true);
    $('settings-open').click();
    expect($('settings').hidden).toBe(false);
    expect($('settings').querySelector('[role=dialog]')!.getAttribute('aria-modal')).toBe('true');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('settings').hidden).toBe(true);
    openSettings();
    expect($('settings').hidden).toBe(false);
    $('settings-close').click();
    expect($('settings').hidden).toBe(true);
    comp.destroy();
    expect(document.querySelector('[data-testid=settings]')).toBeNull();
  });

  it('has one row per source with what it shows, coverage, licence, credit and status', () => {
    setup();
    $('settings-open').click();
    for (const s of SOURCES) {
      const row = $(`source-${s.id}`);
      expect(row, s.id).not.toBeNull();
      const text = row.textContent!;
      for (const part of [s.name, s.provider, s.what, s.coverage, s.licence, s.attribution]) expect(text).toContain(part);
      expect($(`source-switch-${s.id}`)).not.toBeNull();
      expect($(`source-status-${s.id}`).textContent!.length).toBeGreaterThan(1);
      expect($(`source-docs-${s.id}`)).not.toBeNull();
    }
  });

  it('says which build this is, the licence and the credits', async () => {
    setup({ AppInfo: vi.fn(async () => ({ version: '1.2.0', build: '20261207.1', geocoderProvider: 'x', go: 'go' })) } as Partial<Backend>);
    $('settings-open').click();
    await vi.waitFor(() => expect($('about-version').textContent).toBe('Sunnen 1.2.0 (build 20261207.1)'));
    const about = $('settings-about').textContent!;
    for (const part of ['AgenticWork LLC', 'MIT licence', 'NASA EOSDIS GIBS', 'AWS Terrain Tiles', 'OpenStreetMap contributors', 'MapLibre GL JS', 'Solar System Scope', 'THIRD_PARTY_NOTICES.md']) {
      expect(about).toContain(part);
    }
  });

  it('keeps the plain name when the backend cannot say which build it is', async () => {
    setup({ AppInfo: vi.fn(async () => { throw new Error('no bridge'); }) } as Partial<Backend>);
    $('settings-open').click();
    await Promise.resolve();
    expect($('about-version').textContent).toBe('Sunnen');
  });

  it('says so when the key store is locked or missing, and points at the environment variable', async () => {
    const { prefs, keys } = setup({
      SourceKeys: vi.fn(async (): Promise<SourceKey[]> => [{ id: 'maptiler', hasKey: false, from: '', env: 'SUNNEN_MAPTILER_KEY', storeOk: false }]),
      SetSourceKey: vi.fn(async () => { throw new Error('the system key store refused to save the key'); }),
    });
    prefs.setOn('maptiler', true);
    $('settings-open').click();
    await keys.refresh();
    expect($('source-status-maptiler').textContent).toBe('Error');
    expect($('source-detail-maptiler').textContent).toContain('key store is locked or missing');
    expect($('source-detail-maptiler').textContent).toContain('SUNNEN_MAPTILER_KEY');
    $<HTMLInputElement>('source-key-maptiler').value = 'AbCd1234efGH5678ijkl';
    $('source-save-maptiler').click();
    await vi.waitFor(() => expect($('source-keynote-maptiler').textContent).toBe('the system key store refused to save the key'));
    // Nothing of the key is left on the page except the field the user typed into.
    expect(document.body.textContent).not.toContain('AbCd1234efGH5678ijkl');
  });

  it('switches a source on and off, and shows the live status with the reason', () => {
    const { prefs, status } = setup();
    $('settings-open').click();
    expect($('source-status-usgs').textContent).toBe('Off');
    expect($('source-detail-usgs').textContent).toBe('Off: this source is not contacted.');
    const sw = $<HTMLInputElement>('source-switch-usgs');
    sw.checked = true;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
    expect(prefs.isOn('usgs')).toBe(true);
    status.set('usgs', { state: 'ok', detail: 'Working. 596 earthquakes in the past week.' });
    expect($('source-status-usgs').textContent).toBe('Working');
    expect($('source-status-usgs').dataset.state).toBe('ok');
    expect($('source-detail-usgs').textContent).toBe('Working. 596 earthquakes in the past week.');
    status.set('usgs', { state: 'error', detail: 'U.S. Geological Survey answered HTTP 503' });
    expect($('source-status-usgs').textContent).toBe('Error');
    expect($('source-detail-usgs').textContent).toBe('U.S. Geological Survey answered HTTP 503');
    prefs.setOn('usgs', false);
    expect(sw.checked).toBe(false);
    expect($('source-status-usgs').textContent).toBe('Off');
  });

  it('cannot switch on a source that is not built yet', () => {
    const { prefs } = setup();
    $('settings-open').click();
    for (const id of ['nhc', 'celestrak']) {
      expect($<HTMLInputElement>(`source-switch-${id}`).disabled).toBe(true);
      expect($(`source-status-${id}`).textContent).toBe('Not built yet');
      expect($(`source-detail-${id}`).textContent).toMatch(/not contacted/);
      expect(prefs.isOn(id)).toBe(false);
    }
  });

  it('offers the imagery layers only while their source is on', () => {
    const { prefs } = setup();
    $('settings-open').click();
    const chip = $<HTMLInputElement>('source-layer-fires');
    expect(chip.disabled).toBe(true);
    prefs.setOn('gibs-overlays', true);
    expect(chip.disabled).toBe(false);
    chip.checked = true;
    chip.dispatchEvent(new Event('change', { bubbles: true }));
    expect(prefs.get().layers.fires).toBe(true);
    expect(['truecolor', 'clouds', 'fires', 'snow', 'seaice', 'nightlights'].every((id) => $(`source-layer-${id}`))).toBe(true);
  });

  it('gives keyed sources a masked field, numbered steps and a sign-up button that leaves the app', async () => {
    const { backend } = setup();
    $('settings-open').click();
    await tick();
    for (const id of ['maptiler', 'accuweather']) {
      const row = $(`source-${id}`);
      const field = $<HTMLInputElement>(`source-key-${id}`);
      expect(field.type).toBe('password');
      expect(field.getAttribute('autocomplete')).toBe('off');
      expect(row.querySelectorAll('ol > li').length).toBeGreaterThanOrEqual(3);
      expect($(`source-status-${id}`).textContent).toBe(id === 'maptiler' ? 'Needs a key' : 'Off');
      $(`source-signup-${id}`).click();
      expect(backend.OpenSourceLink).toHaveBeenLastCalledWith(id, 'signup');
    }
    expect(document.querySelectorAll('[data-testid=settings] a[href], [data-testid=settings] iframe')).toHaveLength(0);
    expect(document.querySelector('[data-testid="source-key-usgs"]')).toBeNull();
    $('source-docs-usgs').click();
    expect(backend.OpenSourceLink).toHaveBeenLastCalledWith('usgs', 'docs');
  });

  it('refuses a malformed key with the reason and sends nothing', async () => {
    const { backend } = setup();
    $('settings-open').click();
    $<HTMLInputElement>('source-key-maptiler').value = 'not a key!';
    $('source-save-maptiler').click();
    await tick();
    expect($('source-keynote-maptiler').textContent).toMatch(/does not look like a valid key/);
    expect($('source-keynote-maptiler').dataset.kind).toBe('bad');
    expect(backend.SetSourceKey).not.toHaveBeenCalled();
  });

  it('saves a key through the backend and keeps no copy of it in the page', async () => {
    const { backend, storage, stored, status } = setup();
    $('settings-open').click();
    const field = $<HTMLInputElement>('source-key-maptiler');
    field.value = KEY;
    $('source-save-maptiler').click();
    await tick(); await tick();
    expect(backend.SetSourceKey).toHaveBeenCalledWith('maptiler', KEY);
    expect(stored.get('maptiler')).toBe(KEY);
    expect(field.value).toBe('');
    expect($('source-keynote-maptiler').textContent).toBe('Saved in the system key store.');
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(storage.all()).not.toContain(KEY);
    expect(JSON.stringify(status.get())).not.toContain(KEY);
    expect($('source-remove-maptiler').hidden).toBe(false);
    expect($('source-status-maptiler').textContent).toBe('On');
  });

  it('tests the saved key and shows the result', async () => {
    const { backend } = setup();
    $('settings-open').click();
    $<HTMLInputElement>('source-key-maptiler').value = KEY;
    $('source-save-maptiler').click();
    await tick(); await tick();
    $('source-test-maptiler').click();
    await tick(); await tick();
    expect(backend.TestSourceKey).toHaveBeenCalledWith('maptiler', '');
    expect($('source-keynote-maptiler').textContent).toBe('MapTiler accepted the key.');
    expect($('source-keynote-maptiler').dataset.kind).toBe('ok');
    expect($('source-status-maptiler').textContent).toBe('Working');
  });

  it('shows why a key was refused, and removes a saved key', async () => {
    const { backend, stored } = setup({ TestSourceKey: vi.fn(async () => ({ ok: false, message: 'MapTiler refused this key.' })) as never });
    $('settings-open').click();
    $<HTMLInputElement>('source-key-maptiler').value = KEY;
    $('source-save-maptiler').click();
    await tick(); await tick();
    $('source-test-maptiler').click();
    await tick(); await tick();
    expect($('source-keynote-maptiler').textContent).toBe('MapTiler refused this key.');
    expect($('source-keynote-maptiler').dataset.kind).toBe('bad');
    expect($('source-status-maptiler').textContent).toBe('Error');
    expect($('source-detail-maptiler').textContent).toBe('MapTiler refused this key.');
    $('source-remove-maptiler').click();
    await tick(); await tick();
    expect(backend.ClearSourceKey).toHaveBeenCalledWith('maptiler');
    expect(stored.has('maptiler')).toBe(false);
    expect($('source-status-maptiler').textContent).toBe('Needs a key');
    expect($('source-remove-maptiler').hidden).toBe(true);
  });

  it('says so when an environment variable supplies the key', async () => {
    setup({ SourceKeys: vi.fn(async () => [{ id: 'maptiler', hasKey: true, from: 'env', env: 'SUNNEN_MAPTILER_KEY' }]) as never });
    $('settings-open').click();
    await tick(); await tick();
    expect($('source-keynote-maptiler').textContent).toMatch(/SUNNEN_MAPTILER_KEY environment variable/);
    expect($('source-remove-maptiler').hidden).toBe(true);
  });

  it('keeps typing in the dialog away from the time bar shortcuts', () => {
    setup();
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    $('settings-open').click();
    $('source-key-maptiler').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
    expect(heard).not.toHaveBeenCalled();
    $('settings-close').click();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
    expect(heard).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', heard);
  });
});

describe('browser fallback for keys', () => {
  const b = createBackend({} as Window);
  it('lists keyed sources without a key, and cannot save one', async () => {
    expect(await b.SourceKeys()).toEqual([
      { id: 'maptiler', hasKey: false, from: '', env: 'SUNNEN_MAPTILER_KEY' },
      { id: 'accuweather', hasKey: false, from: '', env: 'SUNNEN_ACCUWEATHER_KEY' },
    ]);
    await expect(b.SetSourceKey('maptiler', KEY)).rejects.toThrow(/system key store/);
    expect((await b.TestSourceKey('maptiler', KEY)).ok).toBe(false);
    await expect(b.SetSourcesEnabled(['usgs'])).resolves.toBeUndefined();
  });

  it('opens only links from the registry', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await b.OpenSourceLink('maptiler', 'signup');
    expect(open).toHaveBeenCalledWith('https://cloud.maptiler.com/account/keys/', '_blank', 'noopener,noreferrer');
    await expect(b.OpenSourceLink('usgs', 'signup')).rejects.toThrow();
    await expect(b.OpenSourceLink('nope', 'docs')).rejects.toThrow();
    await expect(b.OpenSourceLink('usgs', 'https://example.com')).rejects.toThrow();
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  it('routes the new calls to the desktop bindings when they exist', async () => {
    const App = { SetSourcesEnabled: vi.fn(async () => {}), SetSourceKey: vi.fn(async () => { throw 'that is not a valid key'; }) };
    const w = createBackend({ go: { main: { App } } } as unknown as Window);
    await w.SetSourcesEnabled(['usgs', 'swpc']);
    expect(App.SetSourcesEnabled).toHaveBeenCalledWith(['usgs', 'swpc']);
    await expect(w.SetSourceKey('maptiler', 'x')).rejects.toThrow('that is not a valid key');
  });
});

describe('live-data timeline', () => {
  const readoutOf = (over: Partial<LiveReadout>): LiveReadout => ({ weather: NO_WEATHER, quakes: null, aurora: null, storms: null, satellites: null, attributions: [], ...over });
  function setup(on: string[] = ['gibs-imerg']) {
    const store = createStore(state(NOW));
    const prefs = createSourcePrefs(memStorage());
    prefs.setOn('openmeteo', false);
    for (const id of on) prefs.setOn(id, true);
    const readout = createReadoutStore();
    const open = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const comp = createWeatherBarMount({ prefs, readout, now: () => NOW, openSettings: open, storage: null, viewportHeight: 900 })(host, { store, backend: {} as Backend, flyTo() {} } as Ctx);
    const slide = (v: number) => { const s = $<HTMLInputElement>('wx-slider'); s.value = String(v); s.dispatchEvent(new Event('input', { bubbles: true })); };
    return { store, prefs, readout, open, comp, slide };
  }

  it('folds the timeline away to one line and remembers the choice; a short window starts folded', () => {
    const mount = (storage: ReturnType<typeof memStorage> | null, viewportHeight: number) => {
      const prefs = createSourcePrefs(memStorage());
      const host = document.createElement('div');
      document.body.append(host);
      const comp = createWeatherBarMount({ prefs, readout: createReadoutStore(), now: () => NOW, storage, viewportHeight })(
        host, { store: createStore(state(NOW)), backend: {} as Backend, flyTo() {} } as Ctx);
      const bar = host.querySelector<HTMLElement>('[data-testid=weatherbar]')!;
      const fold = host.querySelector<HTMLButtonElement>('[data-testid=wx-fold]')!;
      return { comp, bar, fold };
    };
    const store = memStorage();
    const tall = mount(store, 900);
    expect(tall.bar.getAttribute('data-folded')).toBe('false');
    expect(tall.fold.getAttribute('aria-expanded')).toBe('true');
    tall.fold.click();
    expect(tall.bar.getAttribute('data-folded')).toBe('true');
    expect(tall.fold.getAttribute('aria-label')).toBe('Show the live-data timeline');
    tall.comp.destroy();
    // The choice outlives the window, whatever its height.
    const again = mount(store, 900);
    expect(again.bar.getAttribute('data-folded')).toBe('true');
    again.fold.click();
    expect(again.bar.getAttribute('data-folded')).toBe('false');
    again.comp.destroy();
    expect(mount(store, 600).bar.getAttribute('data-folded')).toBe('false');
    // No choice yet: a short window starts folded, a tall one open.
    expect(mount(memStorage(), 700).bar.getAttribute('data-folded')).toBe('true');
    expect(mount(null, 700).bar.getAttribute('data-folded')).toBe('true');
    expect(mount(null, 1000).bar.getAttribute('data-folded')).toBe('false');
  });

  it('maps the slider to five-minute steps over a week each side of now', () => {
    expect(STEPS).toBe(2016);
    expect(sliderValue(NOW, NOW)).toBe(0);
    expect(sliderValue(NOW - 7 * 86_400_000, NOW)).toBe(-2016);
    expect(sliderValue(NOW + 3_600_000, NOW)).toBe(12);
    expect(sliderValue(NOW + 8 * 86_400_000, NOW)).toBeNull();
    expect(relative(NOW, NOW)).toBe('now');
    expect(relative(NOW - 26 * 3_600_000, NOW)).toBe('26 h ago');
    expect(relative(NOW + 3 * 86_400_000, NOW)).toBe('in 3 days');
    expect(relative(NOW - 20 * 60_000, NOW)).toBe('20 min ago');
  });

  it('invites choosing sources while none is on, and opens the settings', () => {
    const { open, prefs } = setup([]);
    expect($('weatherbar').dataset.active).toBe('false');
    expect($('wx-off').textContent).toMatch(/are off/);
    $('wx-sources').click();
    expect(open).toHaveBeenCalled();
    prefs.setOn('usgs', true);
    expect($('weatherbar').dataset.active).toBe('true');
  });

  it('has live in the middle and moves the one clock when dragged', () => {
    const { store, slide } = setup();
    const s = $<HTMLInputElement>('wx-slider');
    expect([s.min, s.max, s.value]).toEqual(['-2016', '2016', '0']);
    slide(-24);
    expect(store.get().live).toBe(false);
    expect(store.get().time.getTime()).toBe(NOW - 24 * STEP_MS);
    slide(36);
    expect(store.get().time.getTime()).toBe(NOW + 36 * STEP_MS);
    slide(0);
    expect(store.get().live).toBe(true);
    expect(store.get().time.getTime()).toBe(NOW);
  });

  it('follows the clock when something else moves it, and marks times outside the week', () => {
    const { store } = setup();
    store.set({ live: false, time: new Date(NOW - 2 * 86_400_000) });
    expect($<HTMLInputElement>('wx-slider').value).toBe('-576');
    expect($('weatherbar').dataset.range).toBe('in');
    store.set({ time: new Date(NOW + 30 * 86_400_000) });
    expect($('weatherbar').dataset.range).toBe('after');
    expect($('wx-kind').textContent).toBe('OUT OF RANGE');
    expect($('wx-note').textContent).toMatch(/one week either side/);
  });

  it('says what is on the map: observed or forecast, the product, its source and its time', () => {
    const { readout } = setup();
    readout.set(readoutOf({ weather: { kind: 'observed', source: 'gibs-imerg', label: 'IMERG satellite precipitation', time: NOW - 26 * 3_600_000 - 15 * 60_000, note: '' } }));
    expect($('wx-kind').textContent).toBe('OBSERVED');
    expect($('weatherbar').dataset.kind).toBe('observed');
    expect($('wx-label').textContent).toBe('IMERG satellite precipitation · NASA EOSDIS GIBS');
    expect($('wx-time').textContent).toBe('Sun 6 Dec 13:00 UTC (26 h ago)');
    readout.set(readoutOf({ weather: { kind: 'forecast', source: 'openmeteo', label: 'Open-Meteo model precipitation', time: NOW + 3 * 86_400_000, note: 'A model forecast sampled at the dots, not a radar picture.' } }));
    expect($('wx-kind').textContent).toBe('FORECAST');
    expect($('weatherbar').dataset.kind).toBe('forecast');
    expect($('wx-label').textContent).toBe('Open-Meteo model precipitation · Open-Meteo');
    expect($('wx-time').textContent).toBe('Thu 10 Dec 15:15 UTC (in 3 days)');
    expect($('wx-note').textContent).toMatch(/not a radar picture/);
  });

  it('explains an empty map', () => {
    const { readout } = setup();
    readout.set(readoutOf({ weather: { ...NO_WEATHER, note: 'Radar and satellites cannot see the future. Switch on a forecast source (Open-Meteo) to look ahead.' } }));
    expect($('wx-kind').textContent).toBe('NO PICTURE');
    expect($('wx-note').textContent).toMatch(/cannot see the future/);
    expect($('wx-label').textContent).toBe('');
  });

  it('counts earthquakes and marks the strong ones on the timeline', () => {
    const { readout } = setup(['usgs']);
    readout.set(readoutOf({ quakes: { shown: 596, total: 596, strong: [{ time: NOW - 2 * 86_400_000, mag: 6.8 }, { time: NOW - 5 * 86_400_000, mag: 5.6 }] } }));
    expect($('wx-extras').textContent).toBe('596 earthquakes (M2.5+) in the past week');
    const marks = [...document.querySelectorAll<HTMLElement>('.ge-wx-mark')];
    expect(marks).toHaveLength(2);
    expect(marks[0].className).toContain('ge-wx-mark--big');
    expect(parseFloat(marks[0].style.left)).toBeCloseTo((5 / 14) * 100, 1);
    expect(marks[0].title).toBe('M 6.8 earthquake');
    readout.set(readoutOf({ quakes: { shown: 316, total: 596, strong: [] }, aurora: { time: NOW, shown: false, peak: 20 } }));
    expect($('wx-extras').textContent).toBe("316 of the past week's 596 earthquakes (M2.5+) had happened by this time  ·  Aurora: only forecast for about now");
    expect(document.querySelectorAll('.ge-wx-mark')).toHaveLength(0);
  });

  it('cleans up', () => {
    const { comp, store } = setup();
    comp.destroy();
    expect(document.querySelector('[data-testid=weatherbar]')).toBeNull();
    expect(() => store.set({ time: new Date(NOW + 1000) })).not.toThrow();
  });
});

describe('Earth in motion weather lookup', () => {
  it('still goes only to Open-Meteo hosts on the allow-list', async () => {
    const seen: string[] = [];
    const fetchFn = (async (url: string) => { seen.push(url); return new Response('{}'); }) as unknown as typeof fetch;
    await fetchWeather(51.48, 0, new Date(NOW), fetchFn);
    await fetchWeather(51.48, 0.5, new Date(NOW - 400 * 86_400_000), fetchFn);
    const { urlBelongsTo } = await import('../sources/registry');
    expect(seen).toHaveLength(2);
    for (const u of seen) expect(urlBelongsTo('openmeteo', u)).toBe(true);
  });
});
