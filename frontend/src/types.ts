// Mirrors Go DTOs in app.go. All times are Unix ms (0 = no event).
export interface Sun {
  unixMs: number; azimuth: number; elevation: number; geometricElevation: number;
  declination: number; equationOfTime: number; hourAngle: number;
  subsolarLat: number; subsolarLon: number; distanceAU: number; obliquity: number;
}
export interface Day {
  dateISO: string; timeZone: string; solarNoon: number; sunrise: number; sunset: number;
  civilDawn: number; civilDusk: number; nauticalDawn: number; nauticalDusk: number;
  astroDawn: number; astroDusk: number; goldenAmEnd: number; goldenPmStart: number;
  dayLengthSec: number; noonElevation: number; noonAzimuth: number;
  polarDay: boolean; polarNight: boolean;
}
export interface Sample { unixMs: number; azimuth: number; elevation: number }
export interface DaySummary {
  dateISO: string; sunrise: number; sunset: number; solarNoon: number;
  dayLengthSec: number; noonElevation: number; polarDay: boolean; polarNight: boolean;
}
export interface Place {
  name: string; displayName: string; lat: number; lon: number; kind: string;
  country: string; bbox: [number, number, number, number]; timeZone: string;
}
export interface TimeZone { name: string; offsetMinutes: number; abbrev: string }
export interface AppInfo {
  version: string; geocoderProvider: string; go: string;
  /** Which build of that version this is ('dev' outside a release build). */
  build?: string;
  /** 'gibs' (NASA, the default) or 'maptiler' (the user's own key). */
  imageryProvider?: string;
  /** The user's own imagery key; empty when the default imagery is in use. */
  imageryKey?: string;
}

/** Whether a source that needs a key has one. The key itself is never sent to the page here. */
export interface SourceKey {
  id: string;
  hasKey: boolean;
  /** 'env' (an environment variable overrides the saved key), 'keystore' (the system key store) or ''. */
  from: string;
  /** The environment variable that overrides the saved key. */
  env: string;
  /** False when the system key store cannot be used (missing or locked). */
  storeOk?: boolean;
}
export interface KeyTest { ok: boolean; message: string }

export interface Backend {
  /** Sources that take a key, and whether each has one. */
  SourceKeys(): Promise<SourceKey[]>;
  /** Validate a key and save it in the system key store. */
  SetSourceKey(id: string, key: string): Promise<void>;
  ClearSourceKey(id: string): Promise<void>;
  /** Check a key with its provider ('' checks the saved one). */
  TestSourceKey(id: string, key: string): Promise<KeyTest>;
  /** Tell the backend which sources are switched on; it refuses requests to the rest. */
  SetSourcesEnabled(ids: string[]): Promise<void>;
  /** Open one of a source's own links ('signup' | 'docs' | 'attribution') in the system browser. */
  OpenSourceLink(id: string, kind: string): Promise<void>;
  SunAt(lat: number, lon: number, unixMs: number): Promise<Sun>;
  DayAt(lat: number, lon: number, unixMs: number): Promise<Day>;
  SunPath(lat: number, lon: number, unixMs: number, stepMin: number): Promise<Sample[]>;
  Analemma(lat: number, lon: number, unixMs: number): Promise<Sample[]>;
  YearDaylight(lat: number, lon: number, year: number): Promise<DaySummary[]>;
  Search(query: string): Promise<Place[]>;
  Reverse(lat: number, lon: number): Promise<Place>;
  TimeZoneAt(lat: number, lon: number, unixMs: number): Promise<TimeZone>;
  AppInfo(): Promise<AppInfo>;
}
