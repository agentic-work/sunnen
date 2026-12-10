// Pure spherical-Earth geodesy helpers for the observer overlay.

export const EARTH_RADIUS_M = 6371008.8;

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** Normalise a longitude into [-180, 180). */
export function wrapLon(lon: number): number {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w;
}

/**
 * Great-circle destination from (lat, lon) along an initial bearing (deg,
 * clockwise from true north) for distM metres. Returns [lon, lat] (GeoJSON order).
 */
export function destination(lat: number, lon: number, bearingDeg: number, distM: number): [number, number] {
  const d = distM / EARTH_RADIUS_M;
  const p1 = lat * D2R;
  const l1 = lon * D2R;
  const b = bearingDeg * D2R;
  const sinP2 = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b);
  const p2 = Math.asin(Math.max(-1, Math.min(1, sinP2)));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [wrapLon(l2 * R2D), p2 * R2D];
}

/** Haversine distance in metres. */
export function distance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * D2R, p2 = lat2 * D2R;
  const dp = p2 - p1, dl = (lon2 - lon1) * D2R;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing (deg, [0,360)) from point 1 to point 2. */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lon2 - lon1) * D2R;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * R2D) + 360) % 360;
}

/** Closed ring of n+1 [lon,lat] points at radiusM around (lat, lon). */
export function circle(lat: number, lon: number, radiusM: number, n = 128): [number, number][] {
  const steps = Math.max(3, Math.floor(n));
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) ring.push(destination(lat, lon, (360 * i) / steps, radiusM));
  ring.push(ring[0]);
  return ring;
}

/** Ground metres per CSS pixel for MapLibre's 512px tiles at a latitude and zoom. */
export function metersPerPixel(lat: number, zoom: number): number {
  const equatorial = (2 * Math.PI * EARTH_RADIUS_M) / 512;
  return (equatorial * Math.cos(lat * D2R)) / Math.pow(2, zoom);
}

/**
 * Sun-path diagram projection: sky dome → ground disc around the observer.
 * Zenith maps to the centre, the horizon (elev 0) to radiusM, along bearing = azimuth.
 * Elevations below 0 are clamped to the horizon ring.
 */
export function polarToGround(lat: number, lon: number, azimuth: number, elevation: number, radiusM: number): [number, number] {
  const e = Math.max(0, Math.min(90, elevation));
  return destination(lat, lon, azimuth, (radiusM * (90 - e)) / 90);
}
