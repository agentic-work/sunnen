// Hosts the 3D views (Space, Sky, Split) in one container, driven by the store.
// Scenes are created on first use and kept; only visible ones render.
import './space.css';
import type { Store, AppState, SpaceScale } from '../state';
import type { SceneView } from './common';
import { createEarthScene, type EarthSceneView } from './earthScene';
import { createOrbitScene, type OrbitFocus, type OrbitSceneView } from './orbitScene';
import { createGalaxyScene } from './galaxyScene';
import { createSkyScene } from './skyScene';
import { mountSeasonsBar } from './seasonsBar';
import { spacePrefs } from './prefs';

export interface SpaceHostDeps {
  store: Store;
  pick(lat: number, lon: number): void;
}

export interface SpaceHost { destroy(): void }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const HINTS: Record<SpaceScale, string> = {
  earth: 'Drag Earth to spin it (moves the clock) · drag space to look around · click Earth to pick a place · scroll to zoom out to the Moon',
  orbit: 'True positions, centred on the solar system’s centre of mass · bodies drawn at true size with a marker so you can find them · zoom into the Sun to see it wobble',
  galaxy: 'The Sun’s path around the Milky Way · spiral arms are a schematic drawing; distances, speeds and tilts are measured · drag to look around',
};

export function mountSpaceHost(root: HTMLElement, deps: SpaceHostDeps): SpaceHost {
  const { store } = deps;
  root.classList.add('ge-space');
  const left = el('div', 'ge-space-pane ge-space-pane--space');
  const right = el('div', 'ge-space-pane ge-space-pane--sky');
  root.append(left, right);
  const credits = el('div', 'ge-space-credits',
    'Earth & Moon images: Solar System Scope (CC BY 4.0) · Stars: Yale Bright Star Catalogue · Planets & Moon: Astronomy Engine (VSOP87) · Sun: NOAA/Meeus');
  root.append(credits);

  // Toolbar over the space pane.
  const bar = el('div', 'ge-space-bar');
  const scaleBtns = (['earth', 'orbit', 'galaxy'] as SpaceScale[]).map((s) => {
    const b = el('button', 'ge-space-btn', s === 'earth' ? 'Earth & Moon' : s === 'orbit' ? 'Solar system' : 'Galaxy');
    b.type = 'button';
    b.dataset.testid = `space-scale-${s}`;
    b.addEventListener('click', () => store.set({ spaceScale: s }));
    return { s, b };
  });
  const scaleGroup = el('div', 'ge-space-seg');
  scaleGroup.append(...scaleBtns.map((x) => x.b));

  const frameBtn = el('button', 'ge-space-btn ge-space-frame');
  frameBtn.type = 'button';
  frameBtn.dataset.testid = 'space-frame';
  frameBtn.addEventListener('click', () => store.set({ spaceFrame: store.get().spaceFrame === 'sun' ? 'stars' : 'sun' }));

  const recenterBtn = el('button', 'ge-space-btn', 'Recenter');
  recenterBtn.type = 'button';
  recenterBtn.addEventListener('click', () => earth?.recenter());

  const focusGroup = el('div', 'ge-space-seg');
  const FOCUS: [OrbitFocus, string][] = [['inner', 'Inner planets'], ['outer', 'All planets'], ['earth', 'Follow Earth'], ['sun', 'Sun’s wobble']];
  for (const [f, label] of FOCUS) {
    const b = el('button', 'ge-space-btn', label);
    b.type = 'button';
    b.addEventListener('click', () => orbit?.focus(f));
    focusGroup.append(b);
  }
  const constBtn = el('button', 'ge-space-btn ge-space-toggle');
  constBtn.type = 'button';
  constBtn.dataset.testid = 'space-constellations';
  constBtn.title = 'Show or hide the constellation figures';
  constBtn.addEventListener('click', () => spacePrefs.set({ constellations: !spacePrefs.get().constellations }));
  const renderConst = () => {
    const on = spacePrefs.get().constellations;
    constBtn.textContent = on ? '✦ Constellations on' : '✧ Constellations off';
    constBtn.classList.toggle('is-on', on);
  };
  renderConst();
  const unsubPrefs = spacePrefs.subscribe(renderConst);

  bar.append(scaleGroup, frameBtn, recenterBtn, focusGroup, constBtn);
  const hint = el('div', 'ge-space-hint');
  const seasonsBar = mountSeasonsBar(store);
  left.append(bar, seasonsBar.el, hint);

  const skyHint = el('div', 'ge-space-hint', 'Standing at the selected place · drag to look around · scroll to zoom');
  const skyBar = el('div', 'ge-space-bar ge-space-bar--sky');
  const skyConstBtn = el('button', 'ge-space-btn ge-space-toggle');
  skyConstBtn.type = 'button';
  skyConstBtn.addEventListener('click', () => spacePrefs.set({ constellations: !spacePrefs.get().constellations }));
  const renderSkyConst = () => {
    const on = spacePrefs.get().constellations;
    skyConstBtn.textContent = on ? '✦ Constellations on' : '✧ Constellations off';
    skyConstBtn.classList.toggle('is-on', on);
  };
  renderSkyConst();
  const unsubSkyPrefs = spacePrefs.subscribe(renderSkyConst);
  skyBar.append(skyConstBtn);
  right.append(skyBar, skyHint);

  let earth: EarthSceneView | null = null;
  let orbit: OrbitSceneView | null = null;
  let galaxy: SceneView | null = null;
  let sky: SceneView | null = null;
  let activeSpace: SceneView | null = null;

  function spaceScene(scale: SpaceScale): SceneView {
    if (scale === 'earth') return earth ??= createEarthScene({ store, pick: deps.pick });
    if (scale === 'orbit') return orbit ??= createOrbitScene(store);
    return galaxy ??= createGalaxyScene(store);
  }

  function attach(pane: HTMLElement, v: SceneView) {
    if (v.canvas.parentElement !== pane) pane.prepend(v.canvas);
  }

  function layout(s: AppState) {
    const showSpace = s.view === 'space' || s.view === 'split';
    const showSky = s.view === 'sky' || s.view === 'split';
    root.hidden = !(showSpace || showSky);
    root.dataset.view = s.view;
    left.hidden = !showSpace;
    right.hidden = !showSky;
    if (showSpace) {
      const v = spaceScene(s.spaceScale);
      if (activeSpace && activeSpace !== v) activeSpace.canvas.remove();
      activeSpace = v;
      attach(left, v);
    }
    if (showSky) attach(right, sky ??= createSkyScene(store));
    for (const { s: k, b } of scaleBtns) b.classList.toggle('is-active', k === s.spaceScale);
    frameBtn.textContent = s.spaceFrame === 'sun' ? 'Holding: Sun still (24 h day)' : 'Holding: stars still (23 h 56 m day)';
    frameBtn.title = 'Switch between keeping the Sun or the stars fixed on screen';
    frameBtn.hidden = s.spaceScale !== 'earth';
    recenterBtn.hidden = s.spaceScale !== 'earth';
    focusGroup.hidden = s.spaceScale !== 'orbit';
    seasonsBar.el.hidden = s.spaceScale === 'galaxy';
    root.dataset.scale = s.spaceScale;
    hint.textContent = HINTS[s.spaceScale];
    sizeAll();
  }

  const app = root.closest('#app');
  function sidebarShift(): number {
    if (store.get().view !== 'space' || !app || app.classList.contains('ge-sidebar-collapsed') || window.innerWidth < 900) return 0;
    const cs = getComputedStyle(app);
    return (parseFloat(cs.getPropertyValue('--sidebar-w')) + 2 * parseFloat(cs.getPropertyValue('--gap'))) / 2 || 0;
  }
  function size(pane: HTMLElement, v: SceneView | null, shiftX = 0, shiftY = 0) {
    if (!v || pane.hidden) return;
    v.resize(pane.clientWidth, pane.clientHeight, shiftX, shiftY);
  }
  // Lift the picture by half the seasons bar's height so the globe is not behind it.
  const seasonsShift = () => (seasonsBar.el.hidden ? 0 : Math.round(seasonsBar.el.offsetHeight / 2) + 20);
  function sizeAll() { size(left, activeSpace, sidebarShift(), seasonsShift()); size(right, sky); }

  const ro = new ResizeObserver(sizeAll);
  ro.observe(left);
  ro.observe(right);
  ro.observe(seasonsBar.el);
  const mo = app ? new MutationObserver(sizeAll) : null;
  if (app) mo!.observe(app, { attributes: true, attributeFilter: ['class'] });

  let raf = 0;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (root.hidden) return;
    const t = store.get().time;
    if (!left.hidden) activeSpace?.frame(t);
    if (!right.hidden) sky?.frame(t);
  };
  raf = requestAnimationFrame(tick);

  const unsub = store.subscribe((s, prev) => {
    if (s.view !== prev.view || s.spaceScale !== prev.spaceScale || s.spaceFrame !== prev.spaceFrame) layout(s);
  });
  layout(store.get());

  return {
    destroy() {
      cancelAnimationFrame(raf);
      unsub();
      unsubPrefs();
      unsubSkyPrefs();
      seasonsBar.destroy();
      ro.disconnect();
      mo?.disconnect();
      for (const v of [earth, orbit, galaxy, sky]) v?.destroy();
      root.innerHTML = '';
    },
  };
}
