// Map | Space | Sky | Split switcher, two-way bound to store.view.
import './viewswitch.css';
import { h, type Mount } from './component';
import type { ViewMode } from '../state';

export const VIEWS: { value: ViewMode; label: string; title: string }[] = [
  { value: 'map', label: 'Map', title: 'Satellite map with the day/night line' },
  { value: 'space', label: 'Space', title: 'Earth from space: spin it, see the Moon, the planets and the galaxy' },
  { value: 'sky', label: 'Sky', title: 'Stand at the selected place and look at the sky' },
  { value: 'split', label: 'Split', title: 'Space and sky side by side' },
];

export const mountViewSwitch: Mount = (el, ctx) => {
  const { store } = ctx;
  const btns = VIEWS.map((v) => {
    const b = h('button', { type: 'button', title: v.title, 'data-testid': `view-${v.value}` }, v.label);
    b.addEventListener('click', () => store.set({ view: v.value }));
    return { v: v.value, b };
  });
  const wrap = h('div', { class: 'ge-viewswitch', role: 'group', 'aria-label': 'View' }, ...btns.map((x) => x.b));
  el.append(wrap);
  const render = () => {
    const cur = store.get().view;
    for (const { v, b } of btns) { b.classList.toggle('is-active', v === cur); b.setAttribute('aria-pressed', String(v === cur)); }
  };
  render();
  const unsub = store.subscribe((s, p) => { if (s.view !== p.view) render(); });
  return { destroy() { unsub(); wrap.remove(); } };
};
