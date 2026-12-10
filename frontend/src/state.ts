// Single app store. The UI and the map layers both
// read/write through this. Keep it dependency-free.
export type Basemap = 'satellite' | 'hybrid' | 'streets' | 'dark';
/** Main view: the 2D/3D map, the 3D space scene, the observer's sky, or space + sky side by side. */
export type ViewMode = 'map' | 'space' | 'sky' | 'split';
/** What the space scene shows: Earth (+ Moon), the solar system, or the Milky Way. */
export type SpaceScale = 'earth' | 'orbit' | 'galaxy';
/** Space camera reference: the Sun held still (24 h day) or the stars held still (23 h 56 m day). */
export type SpaceFrame = 'sun' | 'stars';

export interface Location {
  lat: number; lon: number; name: string; timeZone: string;
}

export interface AppState {
  time: Date;            // simulated instant being displayed
  live: boolean;         // true => time tracks the wall clock
  playing: boolean;      // time-lapse playback active (live=false)
  speed: number;         // simulated seconds per real second during playback
  location: Location;    // selected observer point
  basemap: Basemap;
  showNight: boolean;    // terminator + twilight bands
  showSunPath: boolean;  // today's sun path arc around the observer
  showRays: boolean;     // sun azimuth ray / shadow direction at observer
  show3D: boolean;       // terrain + sun-lit relief
  globe: boolean;        // globe vs mercator projection
  view: ViewMode;
  spaceScale: SpaceScale;
  spaceFrame: SpaceFrame;
}

type Listener = (s: AppState, prev: AppState) => void;

export function createStore(init: AppState) {
  let state = init;
  const subs = new Set<Listener>();
  return {
    get: () => state,
    set(patch: Partial<AppState>) {
      const prev = state;
      state = { ...state, ...patch };
      subs.forEach((f) => f(state, prev));
    },
    subscribe(f: Listener) { subs.add(f); return () => subs.delete(f); },
  };
}
export type Store = ReturnType<typeof createStore>;

export const store = createStore({
  time: new Date(),
  live: true,
  playing: false,
  speed: 3600,
  location: { lat: 39.7392, lon: -104.9903, name: 'Denver, Colorado', timeZone: 'America/Denver' },
  basemap: 'hybrid',
  showNight: true,
  showSunPath: true,
  showRays: true,
  show3D: true,
  globe: true,
  view: 'map',
  spaceScale: 'earth',
  spaceFrame: 'sun',
});
