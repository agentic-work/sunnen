// Which data sources are switched on. Not secret, so it is remembered in
// localStorage; keys never are (they live in the system key store, Go side).
import { SOURCES, defaultOn, sourceById } from './registry';

export interface SourcePrefs {
  /** source id -> switched on */
  on: Record<string, boolean>;
  /** optional layer id -> shown (sources that offer a choice of layers) */
  layers: Record<string, boolean>;
}

type Listener = (p: SourcePrefs, prev: SourcePrefs) => void;

export const PREFS_KEY = 'sunnen.sources.v1';

interface Storage { getItem(k: string): string | null; setItem(k: string, v: string): void }

function clean(raw: unknown): SourcePrefs {
  const on = defaultOn();
  const layers: Record<string, boolean> = {};
  if (raw && typeof raw === 'object') {
    const r = raw as { on?: unknown; layers?: unknown };
    if (r.on && typeof r.on === 'object') {
      for (const [id, v] of Object.entries(r.on)) {
        const s = sourceById(id);
        if (s && !s.planned && typeof v === 'boolean') on[id] = v;
      }
    }
    if (r.layers && typeof r.layers === 'object') {
      const known = new Set(SOURCES.flatMap((s) => (s.layers ?? []).map((l) => l.id)));
      for (const [id, v] of Object.entries(r.layers)) if (known.has(id) && typeof v === 'boolean') layers[id] = v;
    }
  }
  return { on, layers };
}

export function createSourcePrefs(storage?: Storage | null) {
  let prefs: SourcePrefs;
  try { prefs = clean(JSON.parse(storage?.getItem(PREFS_KEY) ?? 'null')); } catch { prefs = clean(null); }
  const subs = new Set<Listener>();
  const commit = (next: SourcePrefs) => {
    const prev = prefs;
    prefs = next;
    try { storage?.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
    subs.forEach((f) => f(prefs, prev));
  };
  return {
    get: () => prefs,
    isOn: (id: string) => prefs.on[id] === true,
    setOn(id: string, on: boolean) {
      const s = sourceById(id);
      if (!s || (s.planned && on) || prefs.on[id] === on) return;
      commit({ ...prefs, on: { ...prefs.on, [id]: on } });
    },
    setLayer(id: string, on: boolean) {
      if ((prefs.layers[id] === true) === on) return;
      commit({ ...prefs, layers: { ...prefs.layers, [id]: on } });
    },
    /** Ids of every source that is switched on. */
    enabledIds: () => SOURCES.filter((s) => prefs.on[s.id]).map((s) => s.id),
    subscribe(f: Listener) { subs.add(f); return () => { subs.delete(f); }; },
  };
}

export type SourcePrefsStore = ReturnType<typeof createSourcePrefs>;

function browserStorage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

/** The app-wide preferences. */
export const sourcePrefs: SourcePrefsStore = createSourcePrefs(browserStorage());
