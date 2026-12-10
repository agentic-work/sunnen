// App shell: builds the DOM layout, mounts every widget/chart, wires the map.
// Dependencies are injected so the shell is testable without MapLibre/Wails.
import type { Store } from '../state';
import type { Backend } from '../types';
import { h, type Component, type Ctx, type Mount } from './component';
import { MAPTILER_LOGO_URL, imageryCredit, validImageryKey } from '../map/style';
import { guardExternalLinks, type OpenExternal } from './links';

export interface MapViewLike {
  flyTo(lat: number, lon: number, zoom?: number): void;
  setImageryKey?(key: string | null): void;
  onPick(cb: (lat: number, lon: number) => void): void;
  destroy(): void;
}

export interface AppDeps {
  store: Store;
  backend: Backend;
  createMapView(el: HTMLElement, store: Store): MapViewLike;
  startClock(store: Store): () => void;
  mounts: {
    search: Mount; layers: Mount; info: Mount; timebar: Mount;
    polar: Mount; year: Mount; analemma: Mount;
    /** Optional: Map | Space | Sky | Split switcher and the "Earth in motion" card. */
    viewSwitch?: Mount; motion?: Mount;
    /** Optional: the settings dialog (data sources) and the live-data timeline. */
    settings?: Mount; weatherbar?: Mount;
  };
  /** Optional: credit lines for the live data visible on the map right now. */
  credits?: { get(): string[]; subscribe(f: () => void): () => void };
  /** Optional: loads the 3D views on first use (kept out of the initial bundle). */
  loadSpace?(): Promise<{ mountSpaceHost(el: HTMLElement, deps: { store: Store; pick(lat: number, lon: number): void }): { destroy(): void } }>;
  /** Optional: how a link that leaves the app is opened (default: the system browser). */
  openExternal?: OpenExternal;
}

export interface AppHandle {
  view: MapViewLike;
  toast(msg: string, kind?: 'info' | 'error'): void;
  /** Ask the backend again which map key to use (after a key or its switch changed). */
  refreshImagery(): void;
  destroy(): void;
}

const LOGO = `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
  <defs><radialGradient id="ge-sun" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff3c4"/><stop offset="1" stop-color="#ffb020"/></radialGradient>
  <linearGradient id="ge-globe" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ab0ff"/><stop offset="1" stop-color="#0b3a6b"/></linearGradient></defs>
  <circle cx="22" cy="9" r="6" fill="url(#ge-sun)"/>
  <circle cx="13" cy="19" r="10" fill="url(#ge-globe)" stroke="rgba(255,255,255,.35)" stroke-width=".8"/>
  <path d="M3.5 19h19M13 9c-4 5-4 15 0 20M13 9c4 5 4 15 0 20" fill="none" stroke="rgba(255,255,255,.35)" stroke-width=".8"/>
  <path d="M13 9a10 10 0 0 1 0 20a14 14 0 0 0 0-20z" fill="rgba(5,10,20,.55)"/>
</svg>`;

function card(title: string, slotId: string): HTMLElement {
  return h('section', { class: 'ge-card' }, h('div', { class: 'ge-card-title' }, title), h('div', { id: slotId }));
}

export function bootApp(root: HTMLElement, deps: AppDeps): AppHandle {
  const { store, backend } = deps;
  root.innerHTML = '';

  const mapEl = h('div', { id: 'map' });
  const brand = h('div', { class: 'ge-brand' });
  brand.innerHTML = `${LOGO}<span>Sunnen</span><small>Solar Globe</small>`;
  const searchEl = h('div', { id: 'search' });
  const viewEl = h('div', { id: 'viewswitch' });
  const settingsEl = h('div', { id: 'settings-slot' });
  const topbar = h('header', { class: 'ge-topbar' }, brand, viewEl, searchEl, settingsEl);
  const spaceEl = h('div', { id: 'space', hidden: true });
  const layersEl = h('div', { id: 'layers', class: 'ge-float ge-layers-slot' });
  const toggle = h('button', { class: 'ge-sidebar-toggle', type: 'button', title: 'Toggle panel', 'aria-label': 'Toggle panel' });
  toggle.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const infoEl = h('section', { id: 'info' });
  const sidebar = h('aside', { id: 'sidebar', class: 'ge-sidebar' },
    toggle, infoEl,
    ...(deps.mounts.motion ? [card('Earth in motion', 'motion-slot')] : []),
    card('Sun path', 'chart-polar-slot'),
    card('Daylight', 'chart-year-slot'),
    card('Analemma', 'chart-analemma-slot'));
  const timebarEl = h('footer', { id: 'timebar', class: 'ge-bottombar' });
  const credits = (key?: string | null) =>
    `${imageryCredit(key)} · Terrain: AWS Terrain Tiles · Sun: NOAA/Meeus`;
  let imageryKey: string | null = null;
  // MapTiler's Free plan asks for its logo on the map, linked to its site.
  // The picture comes from MapTiler itself and is only requested while the
  // user's MapTiler key is in use; with the source off nothing is asked for.
  const mtLogo = h('a', {
    class: 'ge-maptiler-logo', href: 'https://www.maptiler.com/', title: 'MapTiler', 'aria-label': 'MapTiler',
    'data-testid': 'maptiler-logo', hidden: true,
  });
  const creditText = h('span', {}, credits());
  const attrib = h('div', { class: 'ge-attrib', 'data-testid': 'attribution' }, mtLogo, creditText);
  const showCredits = () => {
    creditText.textContent = [credits(imageryKey), ...(deps.credits?.get() ?? [])].join(' · ');
    const keyed = imageryKey !== null;
    if (keyed && !mtLogo.firstChild) {
      mtLogo.append(h('img', { src: MAPTILER_LOGO_URL, alt: 'MapTiler logo', width: 67, height: 20, referrerpolicy: 'no-referrer' }));
    } else if (!keyed) {
      mtLogo.replaceChildren();
    }
    mtLogo.hidden = !keyed;
  };
  const toastHost = h('div', { class: 'ge-toast-host', role: 'status', 'aria-live': 'polite' });
  const loading = h('div', { class: 'ge-loading' });
  loading.innerHTML = `<div class="ge-loading-logo">${LOGO}</div><div class="ge-loading-name">Sunnen</div>`;
  root.append(mapEl, spaceEl, topbar, layersEl, sidebar, timebarEl, attrib, toastHost, loading);

  const toast = (msg: string, kind: 'info' | 'error' = 'info') => {
    const t = h('div', { class: `ge-toast${kind === 'error' ? ' ge-toast--error' : ''}` }, msg);
    toastHost.append(t);
    setTimeout(() => t.remove(), 4500);
  };

  const collapse = (on: boolean) => {
    sidebar.classList.toggle('ge-sidebar--collapsed', on);
    root.classList.toggle('ge-sidebar-collapsed', on);
  };
  if (typeof window !== 'undefined' && window.innerWidth < 900) collapse(true);
  const onToggle = () => collapse(!sidebar.classList.contains('ge-sidebar--collapsed'));
  toggle.addEventListener('click', onToggle);

  let view: MapViewLike;
  try {
    view = deps.createMapView(mapEl, store);
  } catch (e) {
    console.error(e);
    toast('Map failed to initialise (WebGL unavailable?)', 'error');
    view = { flyTo() {}, onPick() {}, destroy() {} };
  }

  // The app window has no address bar or back button: a link that leaves the
  // app (the map attribution, for one) opens in the system browser instead.
  const unguardLinks = guardExternalLinks(root.ownerDocument, deps.openExternal);

  const ctx: Ctx = {
    store, backend,
    // The map throws on a centre it cannot show; that must not abort the caller.
    flyTo: (lat, lon, z) => { try { view.flyTo(lat, lon, z); } catch (e) { console.error('[map] flyTo', e); } },
  };
  const comps: Component[] = [];
  const mount = (m: Mount, el: HTMLElement, name: string) => {
    try { comps.push(m(el, ctx)); } catch (e) { console.error(name, e); toast(`${name} failed to load`, 'error'); }
  };
  mount(deps.mounts.search, searchEl, 'Search');
  mount(deps.mounts.layers, layersEl, 'Layers');
  mount(deps.mounts.info, infoEl, 'Info panel');
  mount(deps.mounts.timebar, timebarEl, 'Time bar');
  if (deps.mounts.weatherbar) {
    const wxEl = h('div', { id: 'weatherbar' });
    timebarEl.append(wxEl);
    mount(deps.mounts.weatherbar, wxEl, 'Live data bar');
  }
  if (deps.mounts.settings) mount(deps.mounts.settings, settingsEl, 'Settings');
  mount(deps.mounts.polar, root.querySelector<HTMLElement>('#chart-polar-slot')!, 'Sun path chart');
  mount(deps.mounts.year, root.querySelector<HTMLElement>('#chart-year-slot')!, 'Daylight chart');
  mount(deps.mounts.analemma, root.querySelector<HTMLElement>('#chart-analemma-slot')!, 'Analemma chart');
  if (deps.mounts.viewSwitch) mount(deps.mounts.viewSwitch, viewEl, 'View switcher');
  if (deps.mounts.motion) mount(deps.mounts.motion, root.querySelector<HTMLElement>('#motion-slot')!, 'Earth in motion');

  // Map (or 3D globe) click: select the point immediately, then refine name + timezone.
  let pickSeq = 0;
  const pick = async (lat: number, lon: number) => {
    const seq = ++pickSeq;
    const prevTz = store.get().location.timeZone;
    store.set({ location: { lat, lon, name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, timeZone: prevTz } });
    const [tz, place] = await Promise.allSettled([
      backend.TimeZoneAt(lat, lon, store.get().time.getTime()),
      backend.Reverse(lat, lon),
    ]);
    if (seq !== pickSeq) return;
    const cur = store.get().location;
    if (cur.lat !== lat || cur.lon !== lon) return;
    const timeZone = tz.status === 'fulfilled' && tz.value?.name ? tz.value.name : 'UTC';
    const name = place.status === 'fulfilled' && (place.value?.name || place.value?.displayName)
      ? (place.value.name || place.value.displayName) : cur.name;
    store.set({ location: { lat, lon, name, timeZone } });
  };
  view.onPick(pick);

  // Every map source is NASA GIBS unless the user started the app with their own key.
  // The key lives in the system key store; the backend hands it over only while
  // the MapTiler source is switched on.
  let imagerySeq = 0;
  const refreshImagery = () => {
    const seq = ++imagerySeq;
    void Promise.resolve().then(() => backend.AppInfo()).then((info) => {
      if (seq !== imagerySeq) return;
      const key = validImageryKey(info?.imageryKey) ? info.imageryKey : null;
      if (key === imageryKey) return;
      imageryKey = key;
      view.setImageryKey?.(key);
      showCredits();
    }).catch(() => { /* keep the current imagery */ });
  };
  refreshImagery();
  const unsubCredits = deps.credits?.subscribe(showCredits);
  showCredits();

  // 3D views load on first use.
  let space: { destroy(): void } | null = null;
  let spaceLoading = false;
  const ensureSpace = () => {
    if (space || spaceLoading || !deps.loadSpace || store.get().view === 'map') return;
    spaceLoading = true;
    deps.loadSpace()
      .then((m) => { space = m.mountSpaceHost(spaceEl, { store, pick: (lat, lon) => { void pick(lat, lon); } }); })
      .catch((e) => { console.error(e); toast('3D view failed to load (WebGL unavailable?)', 'error'); store.set({ view: 'map' }); })
      .finally(() => { spaceLoading = false; });
  };
  root.dataset.view = store.get().view;
  const unsubView = store.subscribe((s, p) => { if (s.view !== p.view) { root.dataset.view = s.view; ensureSpace(); } });
  ensureSpace();

  // Floating panels have content-driven heights; publish them as CSS vars so
  // the sidebar starts below the layers panel and the attribution / map
  // controls sit above the time bar.
  const syncHeights = () => {
    root.style.setProperty('--layers-h', `${layersEl.offsetHeight}px`);
    root.style.setProperty('--timebar-h', `${timebarEl.offsetHeight}px`);
  };
  syncHeights();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncHeights) : null;
  ro?.observe(layersEl);
  ro?.observe(timebarEl);

  const stopClock = deps.startClock(store);
  requestAnimationFrame(() => root.classList.add('ge-ready'));

  return {
    view,
    toast,
    refreshImagery,
    destroy() {
      imagerySeq++;
      unsubCredits?.();
      stopClock();
      unguardLinks();
      unsubView();
      space?.destroy();
      ro?.disconnect();
      comps.forEach((c) => c.destroy());
      view.destroy();
      toggle.removeEventListener('click', onToggle);
      root.innerHTML = '';
    },
  };
}
