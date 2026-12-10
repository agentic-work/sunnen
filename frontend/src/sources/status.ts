// Live status of each data source, and what the weather layer is showing.
// Small observable stores: the settings panel and the weather bar read them,
// the data engine writes them.

export type SourceState = 'off' | 'waiting' | 'loading' | 'ok' | 'needs-key' | 'error';

export interface SourceStatus {
  state: SourceState;
  /** Why (errors), or what (ok): one short line. Never contains a key. */
  detail?: string;
  /** When the state was last confirmed, Unix ms. */
  at?: number;
}

function createObservable<T>(init: T) {
  let value = init;
  const subs = new Set<(v: T) => void>();
  return {
    get: () => value,
    set(next: T) { value = next; subs.forEach((f) => f(value)); },
    subscribe(f: (v: T) => void) { subs.add(f); return () => { subs.delete(f); }; },
  };
}

export function createStatusStore() {
  const o = createObservable<Record<string, SourceStatus>>({});
  return {
    get: o.get,
    of: (id: string): SourceStatus => o.get()[id] ?? { state: 'off' },
    set(id: string, status: SourceStatus) {
      const cur = o.get()[id];
      if (cur && cur.state === status.state && cur.detail === status.detail) return;
      o.set({ ...o.get(), [id]: status });
    },
    subscribe: o.subscribe,
  };
}
export type StatusStore = ReturnType<typeof createStatusStore>;

/** What the weather layer is drawing right now. */
export interface WeatherReadout {
  /** 'none': nothing is drawn; reason says why. */
  kind: 'observed' | 'forecast' | 'none';
  /** Source id from the registry ('' when none). */
  source: string;
  /** Product name, e.g. "NEXRAD radar mosaic". */
  label: string;
  /** Valid time of the frame on the map, Unix ms (0 when none). */
  time: number;
  /** An honest caveat or the reason nothing is shown. */
  note: string;
}

export interface LiveReadout {
  weather: WeatherReadout;
  /** Earthquakes on the map at the selected time, and all of the past week. */
  quakes: { shown: number; total: number; strong: { time: number; mag: number }[] } | null;
  aurora: { time: number; shown: boolean; peak: number } | null;
  storms: { count: number; names: string[] } | null;
  satellites: { count: number; nextPass: string } | null;
  /** Attribution lines for everything visible on the map right now. */
  attributions: string[];
}

export const NO_WEATHER: WeatherReadout = { kind: 'none', source: '', label: '', time: 0, note: '' };

export function createReadoutStore() {
  return createObservable<LiveReadout>({
    weather: NO_WEATHER, quakes: null, aurora: null, storms: null, satellites: null, attributions: [],
  });
}
export type ReadoutStore = ReturnType<typeof createReadoutStore>;

export const sourceStatus: StatusStore = createStatusStore();
export const liveReadout: ReadoutStore = createReadoutStore();
