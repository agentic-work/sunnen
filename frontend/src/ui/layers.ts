// Compact layer control: overlay toggles + basemap picker, two-way bound to the store.
import './layers.css';
import { h, type Mount } from './component';
import type { AppState, Basemap } from '../state';

type ToggleKey = 'showNight' | 'showSunPath' | 'showRays' | 'show3D' | 'globe';

const TOGGLES: { key: ToggleKey; testid: string; label: string }[] = [
  { key: 'showNight', testid: 'layer-night', label: 'Day / night & twilight' },
  { key: 'showSunPath', testid: 'layer-sunpath', label: 'Sun path' },
  { key: 'showRays', testid: 'layer-rays', label: 'Sun & shadow direction' },
  { key: 'show3D', testid: 'layer-3d', label: '3D terrain' },
  { key: 'globe', testid: 'layer-globe', label: 'Globe view' },
];

export const BASEMAPS: { value: Basemap; label: string }[] = [
  { value: 'satellite', label: 'Satellite' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'streets', label: 'Map' },
  { value: 'dark', label: 'Dark' },
];

export const mountLayers: Mount = (el, ctx) => {
  const { store } = ctx;

  const select = h('select', { class: 'ge-layers-select', 'data-testid': 'basemap-select', 'aria-label': 'Basemap' },
    ...BASEMAPS.map((b) => h('option', { value: b.value }, b.label)));
  select.addEventListener('change', () => store.set({ basemap: select.value as Basemap }));

  const thumbs = BASEMAPS.map((b) => {
    const btn = h('button', {
      type: 'button', class: `ge-layers-thumb ge-layers-thumb-${b.value}`,
      'data-testid': `basemap-${b.value}`, title: b.label,
    }, h('span', { class: 'ge-layers-thumb-img' }), h('span', { class: 'ge-layers-thumb-label' }, b.label));
    btn.addEventListener('click', () => store.set({ basemap: b.value }));
    return { value: b.value, btn };
  });

  const inputs = TOGGLES.map((t) => {
    const input = h('input', { type: 'checkbox', class: 'ge-layers-input', 'data-testid': t.testid });
    input.addEventListener('change', () => store.set({ [t.key]: input.checked } as Partial<AppState>));
    const label = h('label', { class: 'ge-layers-toggle' },
      h('span', { class: 'ge-layers-toggle-label' }, t.label),
      input,
      h('span', { class: 'ge-layers-switch', 'aria-hidden': 'true' }));
    return { key: t.key, input, label };
  });

  el.append(h('div', { class: 'ge-layers' },
    h('div', { class: 'ge-layers-label' }, 'Map style'),
    h('div', { class: 'ge-layers-thumbs' }, ...thumbs.map((t) => t.btn)),
    select,
    h('div', { class: 'ge-layers-label' }, 'Layers'),
    h('div', { class: 'ge-layers-toggles' }, ...inputs.map((i) => i.label)),
  ));

  function render(s: AppState) {
    for (const i of inputs) i.input.checked = !!s[i.key];
    if (select.value !== s.basemap) select.value = s.basemap;
    for (const t of thumbs) {
      const on = t.value === s.basemap;
      t.btn.classList.toggle('ge-layers-thumb-active', on);
      t.btn.setAttribute('aria-pressed', String(on));
    }
  }

  render(store.get());
  const unsub = store.subscribe((s) => render(s));

  return {
    destroy() {
      unsub();
      el.replaceChildren();
    },
  };
};
