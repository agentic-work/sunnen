// Shared formatting helpers for the UI. Pure functions, no DOM.

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** 0..360 azimuth -> 16-point compass label. */
export function compass(azDeg: number): string {
  const a = ((azDeg % 360) + 360) % 360;
  return COMPASS[Math.round(a / 22.5) % 16];
}

/** Degrees with fixed decimals and a degree sign, e.g. "42.1°". */
export function deg(v: number, digits = 1): string {
  return `${v.toFixed(digits)}°`;
}

/** 39.7392, -104.9903 -> "39.7392° N, 104.9903° W" */
export function latLon(lat: number, lon: number, digits = 4): string {
  return `${Math.abs(lat).toFixed(digits)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(digits)}° ${lon >= 0 ? 'E' : 'W'}`;
}

/** Seconds -> "13h 42m". */
export function duration(sec: number): string {
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** Unix ms -> "HH:MM" in an IANA zone; 0 -> "—". */
export function clock(unixMs: number, timeZone: string, seconds = false): string {
  if (!unixMs) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: safeZone(timeZone), hour: '2-digit', minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}), hourCycle: 'h23',
  }).format(new Date(unixMs));
}

/** Unix ms -> "Sat, 4 Oct 2026" in an IANA zone. */
export function dateLabel(unixMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: safeZone(timeZone), weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(unixMs));
}

/** Short zone abbreviation for an instant, e.g. "MDT" / "GMT+2". */
export function zoneAbbrev(unixMs: number, timeZone: string): string {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: safeZone(timeZone), timeZoneName: 'short' })
    .formatToParts(new Date(unixMs)).find((x) => x.type === 'timeZoneName');
  return p?.value ?? 'UTC';
}

/** Validate an IANA zone, falling back to UTC. */
export function safeZone(tz: string): string {
  if (!tz) return 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { /* try fixed offset */ }
  // Browser-fallback backend names fixed-offset zones "UTC+10" / "UTC-7".
  // IANA spells these Etc/GMT with the sign inverted (Etc/GMT-10 = UTC+10).
  const m = /^UTC([+-])(\d{1,2})$/.exec(tz);
  if (m) {
    const h = Number(m[2]);
    if (h === 0) return 'Etc/GMT';
    const name = `Etc/GMT${m[1] === '+' ? '-' : '+'}${h}`;
    try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return name; } catch { /* out of range */ }
  }
  return 'UTC';
}
