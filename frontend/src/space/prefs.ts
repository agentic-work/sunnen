// 3D-view display preferences that are not part of the app store.
// Remembered per viewer in localStorage when available.
type Prefs = { constellations: boolean };
type Listener = (p: Prefs) => void;

const KEY = 'sunnen.space.prefs';
function load(): Prefs {
  try { return { constellations: true, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { constellations: true }; }
}

let prefs = load();
const subs = new Set<Listener>();

export const spacePrefs = {
  get: () => prefs,
  set(patch: Partial<Prefs>) {
    prefs = { ...prefs, ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
    subs.forEach((f) => f(prefs));
  },
  subscribe(f: Listener) { subs.add(f); return () => { subs.delete(f); }; },
};
