// NASA GIBS adapter: IMERG precipitation (30-minute) and the optional daily
// overlays. Checked against the live WMTS capabilities on 2026-12-07:
//   https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml
// - Tiles: {layer}/default/{time}/{TileMatrixSet}/{z}/{y}/{x}.{ext}; a time
//   inside a period is served from that period's start, a time GIBS does not
//   have yet is a 404, so the latest time is asked for first (DescribeDomains).
// - Fires exist only as vector tiles in a projection the map cannot use, so
//   they are drawn through GIBS's WMS, which renders the same layer as PNG.
import type { Net } from './net';
import { saneTime } from './sane';

export const GIBS_WMTS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
export const GIBS_WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi';

export const IMERG_LAYER = 'IMERG_Precipitation_Rate_30min';
export const IMERG_TMS = 'GoogleMapsCompatible_Level6';
export const IMERG_MAXZOOM = 6;
export const IMERG_STEP_MS = 30 * 60_000;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 2026-12-07T09:30:00Z */
export function isoSeconds(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}Z`;
}

/** 2026-12-07 (UTC) */
export function isoDay(ms: number): string {
  return isoSeconds(ms).slice(0, 10);
}

/** The IMERG frame that covers t: the half hour it falls in, never later than the latest one GIBS has. Null before any data. */
export function imergFrameTime(t: number, latest: number): number | null {
  if (!Number.isFinite(t) || !Number.isFinite(latest) || latest <= 0) return null;
  return Math.floor(Math.min(t, latest) / IMERG_STEP_MS) * IMERG_STEP_MS;
}

/** MapLibre tile template for an IMERG frame (frameMs must be on a half hour). */
export function imergTileUrl(frameMs: number): string {
  return `${GIBS_WMTS}/${IMERG_LAYER}/default/${isoSeconds(frameMs)}/${IMERG_TMS}/{z}/{y}/{x}.png`;
}

/** DescribeDomains: the times a layer has between two instants. */
export function domainsUrl(layer: string, tms: string, startMs: number, endMs: number, subdaily: boolean): string {
  const f = subdaily ? isoSeconds : isoDay;
  return `${GIBS_WMTS}/1.0.0/${layer}/default/${tms}/all/${f(startMs)}--${f(endMs)}.xml`;
}

/**
 * The latest time in a DescribeDomains answer, Unix ms. The answer lists one
 * or more "start/end/period" ranges, comma separated. Null if there is none.
 */
export function parseDomainEnd(xml: string): number | null {
  let latest: number | null = null;
  for (const m of xml.matchAll(/<Domain>([^<]*)<\/Domain>/g)) {
    for (const range of m[1].split(',')) {
      const end = range.trim().split('/')[1];
      if (!end) continue;
      const ms = Date.parse(/T/.test(end) ? end : `${end}T00:00:00Z`);
      if (saneTime(ms) && (latest === null || ms > latest)) latest = ms;
    }
  }
  return latest;
}

/** Ask GIBS for the newest IMERG frame (a few hundred bytes). */
export async function fetchImergLatest(net: Net, now: number): Promise<number> {
  const xml = await net.getText('gibs-imerg', domainsUrl(IMERG_LAYER, IMERG_TMS, now - 2 * 86_400_000, now + 86_400_000, true), { maxBytes: 64 * 1024 });
  const latest = parseDomainEnd(xml);
  if (latest === null) throw new Error('NASA GIBS lists no recent IMERG frames');
  return latest;
}

// ---------------------------------------------------------------------------
// Daily overlays

export interface OverlayDef {
  /** Layer id in the registry (sources.json). */
  id: string;
  layer: string;
  tms: string;
  ext: 'png' | 'jpg';
  maxzoom: number;
  /** Drawn through WMS instead of WMTS tiles. */
  wms?: boolean;
  opacity: number;
}

export const OVERLAYS: readonly OverlayDef[] = [
  { id: 'truecolor', layer: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', tms: 'GoogleMapsCompatible_Level9', ext: 'jpg', maxzoom: 9, opacity: 1 },
  { id: 'nightlights', layer: 'VIIRS_NOAA20_DayNightBand', tms: 'GoogleMapsCompatible_Level7', ext: 'png', maxzoom: 7, opacity: 1 },
  { id: 'clouds', layer: 'MODIS_Aqua_Cloud_Fraction_Day', tms: 'GoogleMapsCompatible_Level6', ext: 'png', maxzoom: 6, opacity: 0.7 },
  { id: 'snow', layer: 'VIIRS_NOAA20_NDSI_Snow_Cover', tms: 'GoogleMapsCompatible_Level8', ext: 'png', maxzoom: 8, opacity: 0.85 },
  { id: 'seaice', layer: 'GHRSST_L4_MUR25_Sea_Ice_Concentration', tms: 'GoogleMapsCompatible_Level6', ext: 'png', maxzoom: 6, opacity: 0.85 },
  { id: 'fires', layer: 'VIIRS_NOAA20_Thermal_Anomalies_375m_All', tms: 'GoogleMapsCompatible_Level8', ext: 'png', maxzoom: 8, wms: true, opacity: 1 },
];

export function overlayById(id: string): OverlayDef | undefined {
  return OVERLAYS.find((o) => o.id === id);
}

/**
 * The day to show for instant t: t's UTC day, but never later than the newest
 * day GIBS has, and for "now" the day that is at least nine hours old, so the
 * picture is mostly filled in rather than a few fresh swaths.
 */
export function overlayDay(t: number, now: number, latestDayMs: number | null): string {
  let ms = Math.min(t, now - 9 * 3_600_000);
  if (latestDayMs !== null) ms = Math.min(ms, latestDayMs + 86_399_000);
  return isoDay(ms);
}

/** MapLibre tile template for an overlay on a day (YYYY-MM-DD). */
export function overlayTileUrl(def: OverlayDef, day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('bad day');
  if (def.wms) {
    return `${GIBS_WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${def.layer}&STYLES=&FORMAT=image%2Fpng&TRANSPARENT=true`
      + `&CRS=EPSG:3857&WIDTH=512&HEIGHT=512&BBOX={bbox-epsg-3857}&TIME=${day}`;
  }
  return `${GIBS_WMTS}/${def.layer}/default/${day}/${def.tms}/{z}/{y}/{x}.${def.ext}`;
}

/** Ask GIBS for the newest day an overlay has. */
export async function fetchOverlayLatest(net: Net, def: OverlayDef, now: number): Promise<number> {
  const xml = await net.getText('gibs-overlays', domainsUrl(def.layer, def.tms, now - 10 * 86_400_000, now + 86_400_000, false), { maxBytes: 64 * 1024 });
  const latest = parseDomainEnd(xml);
  if (latest === null) throw new Error(`NASA GIBS lists no recent days for ${def.layer}`);
  return latest;
}
