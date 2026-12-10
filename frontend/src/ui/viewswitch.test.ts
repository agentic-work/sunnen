// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createStore, type AppState } from '../state';
import { mountViewSwitch } from './viewswitch';
import type { Backend } from '../types';

const base: AppState = {
  time: new Date('2026-10-05T12:00:00Z'), live: false, playing: false, speed: 3600,
  location: { lat: 51.4779, lon: -0.0015, name: 'Greenwich', timeZone: 'Europe/London' },
  basemap: 'hybrid', showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true,
  view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
};

describe('view switcher', () => {
  it('switches the store view and reflects it', () => {
    const store = createStore(base);
    const el = document.createElement('div');
    const c = mountViewSwitch(el, { store, backend: {} as Backend, flyTo() {} });
    el.querySelector<HTMLButtonElement>('[data-testid="view-split"]')!.click();
    expect(store.get().view).toBe('split');
    expect(el.querySelector('[data-testid="view-split"]')!.classList.contains('is-active')).toBe(true);
    store.set({ view: 'sky' });
    expect(el.querySelector('[data-testid="view-sky"]')!.getAttribute('aria-pressed')).toBe('true');
    c.destroy();
    expect(el.children.length).toBe(0);
  });
});
