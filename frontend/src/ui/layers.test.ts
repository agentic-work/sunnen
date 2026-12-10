// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountLayers } from './layers';
import { createStore } from '../state';
import type { Backend } from '../types';

function setup() {
  const store = createStore({
    time: new Date(0), live: true, playing: false, speed: 3600,
    location: { lat: 0, lon: 0, name: 'x', timeZone: 'UTC' },
    basemap: 'hybrid', showNight: true, showSunPath: true, showRays: false, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
  });
  const el = document.createElement('div');
  document.body.append(el);
  const comp = mountLayers(el, { store, backend: {} as Backend, flyTo: vi.fn() });
  const get = <T extends Element>(id: string) => el.querySelector<T & Element>(`[data-testid="${id}"]`)! as unknown as T;
  return { store, el, comp, get };
}

describe('mountLayers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

  const cases = [
    ['layer-night', 'showNight'], ['layer-sunpath', 'showSunPath'], ['layer-rays', 'showRays'],
    ['layer-3d', 'show3D'], ['layer-globe', 'globe'],
  ] as const;

  it('reflects initial state', () => {
    const { get } = setup();
    expect(get<HTMLInputElement>('layer-night').checked).toBe(true);
    expect(get<HTMLInputElement>('layer-rays').checked).toBe(false);
    expect(get<HTMLInputElement>('layer-rays').type).toBe('checkbox');
    expect(get<HTMLSelectElement>('basemap-select').value).toBe('hybrid');
  });

  it.each(cases)('%s toggles store.%s and reflects external updates', (testid, key) => {
    const { store, get } = setup();
    const input = get<HTMLInputElement>(testid);
    const before = store.get()[key];
    input.click();
    expect(store.get()[key]).toBe(!before);
    expect(input.checked).toBe(!before);
    store.set({ [key]: before });
    expect(input.checked).toBe(before);
  });

  it('basemap select is two-way bound', () => {
    const { store, get } = setup();
    const sel = get<HTMLSelectElement>('basemap-select');
    expect(Array.from(sel.options).map((o) => o.value)).toEqual(['satellite', 'hybrid', 'streets', 'dark']);
    sel.value = 'dark';
    sel.dispatchEvent(new Event('change'));
    expect(store.get().basemap).toBe('dark');
    store.set({ basemap: 'satellite' });
    expect(sel.value).toBe('satellite');
    expect(get<HTMLButtonElement>('basemap-satellite').getAttribute('aria-pressed')).toBe('true');
    get<HTMLButtonElement>('basemap-streets').click();
    expect(store.get().basemap).toBe('streets');
    expect(sel.value).toBe('streets');
  });

  it('destroy unsubscribes', () => {
    const { store, comp, el } = setup();
    comp.destroy();
    expect(el.childElementCount).toBe(0);
    expect(() => store.set({ showNight: false })).not.toThrow();
  });
});
