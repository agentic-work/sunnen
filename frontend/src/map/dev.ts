// Standalone map dev harness (map-dev.html): full-screen map + tiny debug panel.
import 'maplibre-gl/dist/maplibre-gl.css';
import { store, type Basemap, type AppState } from '../state';
import { createMapView } from './index';
import { BASEMAPS } from './style';

declare global {
  interface Window { __sunnen?: { store: typeof store; view: unknown } }
}

const view = createMapView(document.getElementById('map')!, store);
window.__sunnen = { store, view };
view.onPick((lat, lon) => {
  store.set({ location: { ...store.get().location, lat, lon, name: `${lat.toFixed(4)}, ${lon.toFixed(4)}` } });
});

const panel = document.getElementById('dbg')!;
const dayStart = (() => { const d = new Date(store.get().time); d.setUTCHours(0, 0, 0, 0); return d.getTime(); })();
const toggles: (keyof AppState)[] = ['showNight', 'showSunPath', 'showRays', 'show3D', 'globe'];
panel.innerHTML = `
  <label>UTC <span id="dbg-time"></span><br>
    <input id="dbg-slider" type="range" min="0" max="1439" step="5"></label>
  <label>Basemap <select id="dbg-basemap">${BASEMAPS.map((b) => `<option>${b}</option>`).join('')}</select></label>
  ${toggles.map((k) => `<label><input type="checkbox" data-k="${k}"> ${k}</label>`).join('')}
  <button id="dbg-fly" type="button">Fly to Rockies</button>`;

const slider = panel.querySelector<HTMLInputElement>('#dbg-slider')!;
const timeEl = panel.querySelector<HTMLElement>('#dbg-time')!;
const basemap = panel.querySelector<HTMLSelectElement>('#dbg-basemap')!;

function render(s: AppState) {
  slider.value = String(Math.round((s.time.getTime() - dayStart) / 60000));
  timeEl.textContent = s.time.toISOString().slice(0, 16).replace('T', ' ');
  basemap.value = s.basemap;
  panel.querySelectorAll<HTMLInputElement>('input[data-k]').forEach((i) => { i.checked = Boolean(s[i.dataset.k as keyof AppState]); });
}
render(store.get());
store.subscribe((s) => render(s));

slider.addEventListener('input', () => store.set({ live: false, time: new Date(dayStart + Number(slider.value) * 60000) }));
basemap.addEventListener('change', () => store.set({ basemap: basemap.value as Basemap }));
panel.querySelectorAll<HTMLInputElement>('input[data-k]').forEach((i) =>
  i.addEventListener('change', () => store.set({ [i.dataset.k!]: i.checked } as Partial<AppState>)));
panel.querySelector('#dbg-fly')!.addEventListener('click', () => view.flyTo(39.74, -105.6));
