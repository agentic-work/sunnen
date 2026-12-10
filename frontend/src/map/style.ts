// Sunnen base style, built in code. Basemaps are raster layers that are
// switched ONLY by layout visibility (never setStyle), so overlay sources and
// layers added by SunLayers survive basemap changes.
//
// Every default map source is NASA GIBS: free, no key, no watermark. With the
// user's own MapTiler key the same four basemaps come from MapTiler instead,
// which adds place labels, streets and detail down to street level.
import type {
  StyleSpecification, LayerSpecification, SourceSpecification, SkySpecification,
} from 'maplibre-gl';
import type { Basemap } from '../state';

export const SPACE_COLOR = '#02040b';

export const SRC = {
  satellite: 'imagery',
  hybrid: 'imagery-labelled',
  streets: 'map-light',
  dark: 'map-dark',
  labels: 'map-lines',
  dem: 'terrarium-dem',
  hillshadeDem: 'terrarium-dem-hillshade',
} as const;

export const LAYER = {
  background: 'space-background',
  satellite: 'basemap-satellite',
  hybrid: 'basemap-hybrid',
  streets: 'basemap-streets',
  dark: 'basemap-dark',
  labels: 'basemap-labels',
  hillshade: 'terrain-hillshade',
} as const;

export const BASEMAPS: readonly Basemap[] = ['satellite', 'hybrid', 'streets', 'dark'];

/** Raster layer ids that must be visible for each basemap with the default (NASA) sources. */
export const BASEMAP_LAYERS: Record<Basemap, readonly string[]> = {
  satellite: [LAYER.satellite],
  hybrid: [LAYER.satellite, LAYER.labels],
  streets: [LAYER.streets, LAYER.labels],
  dark: [LAYER.dark],
};

/** The same with the user's own key: each basemap is one complete map. */
export const KEYED_BASEMAP_LAYERS: Record<Basemap, readonly string[]> = {
  satellite: [LAYER.satellite],
  hybrid: [LAYER.hybrid],
  streets: [LAYER.streets],
  dark: [LAYER.dark],
};

/** Every raster layer that participates in basemap switching, bottom to top. */
export const ALL_BASEMAP_LAYERS: readonly string[] =
  [LAYER.satellite, LAYER.hybrid, LAYER.streets, LAYER.dark, LAYER.labels];

/** The raster sources behind those layers. */
export const BASEMAP_SOURCES: readonly string[] = [SRC.satellite, SRC.hybrid, SRC.streets, SRC.dark, SRC.labels];

export const GIBS_ATTRIB =
  'Imagery: <a href="https://earthdata.nasa.gov/gibs">NASA EOSDIS GIBS</a>';
export const MAPTILER_ATTRIB =
  '&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const DEM_ATTRIB = 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a>';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
/** NASA Blue Marble (shaded relief and bathymetry): about 500 m per pixel. */
export const GIBS_TILES =
  `${GIBS}/BlueMarble_ShadedRelief_Bathymetry/default/2004-08-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`;
/** NASA Black Marble: the Earth at night (VIIRS, 2016). */
export const GIBS_NIGHT_TILES =
  `${GIBS}/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`;
/** A plain land and water map (from OpenStreetMap data, served by GIBS). */
export const GIBS_LAND_WATER_TILES =
  `${GIBS}/OSM_Land_Water_Map/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png`;
/** Coastlines, drawn over the imagery and the plain map. */
export const GIBS_COASTLINE_TILES =
  `${GIBS}/Coastlines_15m/default/GoogleMapsCompatible_Level13/{z}/{y}/{x}.png`;
export const GIBS_MAXZOOM = 8;
export const MAPTILER_MAXZOOM = 20;
export const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/** A MapTiler key is URL-safe letters and digits; anything else is refused rather than put in a URL. */
export function validImageryKey(key: unknown): key is string {
  return typeof key === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(key);
}

function gibs(tiles: string, maxzoom: number): SourceSpecification {
  return { type: 'raster', tiles: [tiles], tileSize: 256, maxzoom, attribution: GIBS_ATTRIB };
}

function mapTilerMap(map: string, ext: 'png' | 'jpg', key: string): SourceSpecification {
  return {
    type: 'raster', tiles: [`https://api.maptiler.com/maps/${map}/256/{z}/{x}/{y}.${ext}?key=${key}`],
    tileSize: 256, maxzoom: MAPTILER_MAXZOOM, attribution: MAPTILER_ATTRIB,
  };
}

/**
 * The satellite imagery source. NASA GIBS by default; with the user's own
 * MapTiler key, MapTiler Satellite, which goes down to street level.
 */
export function imagerySource(key?: string | null): SourceSpecification {
  if (validImageryKey(key)) {
    return {
      type: 'raster', tiles: [`https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${key}`],
      tileSize: 512, maxzoom: MAPTILER_MAXZOOM, attribution: MAPTILER_ATTRIB,
    };
  }
  return gibs(GIBS_TILES, GIBS_MAXZOOM);
}

/** Every basemap raster source: NASA GIBS by default, MapTiler with the user's own key. */
export function basemapSources(key?: string | null): Record<string, SourceSpecification> {
  const lines = gibs(GIBS_COASTLINE_TILES, 13);
  if (validImageryKey(key)) {
    return {
      [SRC.satellite]: imagerySource(key),
      [SRC.hybrid]: mapTilerMap('hybrid', 'jpg', key),
      [SRC.streets]: mapTilerMap('streets-v2', 'png', key),
      [SRC.dark]: mapTilerMap('dataviz-dark', 'png', key),
      [SRC.labels]: lines, // not shown with a key: each keyed basemap is complete
    };
  }
  return {
    [SRC.satellite]: imagerySource(null),
    [SRC.hybrid]: imagerySource(null), // not shown without a key: Hybrid is imagery + coastlines
    [SRC.streets]: gibs(GIBS_LAND_WATER_TILES, 9),
    [SRC.dark]: gibs(GIBS_NIGHT_TILES, GIBS_MAXZOOM),
    [SRC.labels]: lines,
  };
}

/** The footer credit for the map sources in use. */
/** MapTiler's own logo, as its terms ask for on maps drawn with a Free-plan key. */
export const MAPTILER_LOGO_URL = 'https://api.maptiler.com/resources/logo.svg';

export function imageryCredit(key?: string | null): string {
  return validImageryKey(key) ? 'Maps and imagery © MapTiler © OpenStreetMap contributors' : 'Imagery and maps: NASA EOSDIS GIBS';
}

/** Raster layer ids visible for a basemap, with or without the user's own key. */
export function basemapLayers(b: Basemap, keyed = false): readonly string[] {
  const table = keyed ? KEYED_BASEMAP_LAYERS : BASEMAP_LAYERS;
  return table[b] ?? table.hybrid;
}

/** Layer ids → 'visible' | 'none' for the given basemap. */
export function basemapVisibility(b: Basemap, keyed = false): Record<string, 'visible' | 'none'> {
  const on = new Set(basemapLayers(b, keyed));
  const out: Record<string, 'visible' | 'none'> = {};
  for (const id of ALL_BASEMAP_LAYERS) out[id] = on.has(id) ? 'visible' : 'none';
  return out;
}

/** Minimal surface of maplibregl.Map used for basemap switching (testable). */
export interface VisibilityTarget {
  getLayer(id: string): unknown;
  getLayoutProperty(id: string, name: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
}

/** Apply a basemap by toggling layout visibility only. Returns ids changed. */
export function applyBasemap(map: VisibilityTarget, b: Basemap, keyed = false): string[] {
  const changed: string[] = [];
  for (const [id, v] of Object.entries(basemapVisibility(b, keyed))) {
    if (!map.getLayer(id)) continue;
    const cur = map.getLayoutProperty(id, 'visibility') ?? 'visible';
    if (cur !== v) { map.setLayoutProperty(id, 'visibility', v); changed.push(id); }
  }
  return changed;
}

/** Atmosphere tuned for a "from orbit" look: deep blue limb glow, black space. */
export const SKY: SkySpecification = {
  'sky-color': '#0b1a3a',
  'horizon-color': '#7fb4ff',
  'fog-color': '#a9c8f0',
  'fog-ground-blend': 0.6,
  'horizon-fog-blend': 0.6,
  'sky-horizon-blend': 0.7,
  // The v5 atmosphere shader composites over the whole globe disk, not just the
  // limb: blend 1 lifted the dark basemap centre from rgb(45,45,45) to
  // (109,137,158). 0.45 keeps a visible blue limb with only light haze.
  // It fades out as we approach the ground.
  'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.45, 5, 0.45, 9, 0.2, 12, 0],
};

export interface StyleOptions { basemap: Basemap; showHillshade?: boolean; globe?: boolean; imageryKey?: string | null }

// Slightly richer colour and contrast, lifted shadows.
const IMAGERY_PAINT = {
  'raster-saturation': 0.12,
  'raster-contrast': 0.08,
  'raster-brightness-min': 0.02,
  'raster-brightness-max': 1,
  'raster-fade-duration': 200,
} as const;

/** The basemap raster layers, bottom to top, without the hillshade that sits under the top one. */
function basemapRasterLayers(b: Basemap, keyed: boolean): LayerSpecification[] {
  const vis = basemapVisibility(b, keyed);
  const raster = (id: string, source: string, paint: Record<string, number>): LayerSpecification =>
    ({ id, type: 'raster', source, layout: { visibility: vis[id] }, paint } as LayerSpecification);
  return [
    raster(LAYER.satellite, SRC.satellite, IMAGERY_PAINT),
    raster(LAYER.hybrid, SRC.hybrid, IMAGERY_PAINT),
    // The NASA land and water map is two flat greys; lift it to a light, quiet map.
    raster(LAYER.streets, SRC.streets, keyed
      ? { 'raster-fade-duration': 200 }
      : { 'raster-brightness-min': 0.45, 'raster-brightness-max': 1, 'raster-fade-duration': 200 }),
    raster(LAYER.dark, SRC.dark, { 'raster-fade-duration': 200 }),
    raster(LAYER.labels, SRC.labels, { 'raster-opacity': 0.8, 'raster-fade-duration': 200 }),
  ];
}

/** Minimal surface of maplibregl.Map used to swap the basemap sources (testable). */
export interface ImageryTarget extends VisibilityTarget {
  getStyle(): { layers?: { id: string }[] } | undefined;
  getSource(id: string): unknown;
  removeLayer(id: string): unknown;
  removeSource(id: string): unknown;
  addSource(id: string, source: SourceSpecification): unknown;
  addLayer(layer: LayerSpecification, beforeId?: string): unknown;
}

/**
 * Swap every basemap source in place (never setStyle, so the sun overlays
 * survive): NASA GIBS for no key, MapTiler for the user's own key. Each layer
 * goes back where it was in the stack, visible or not as the basemap needs.
 */
export function applyImagery(map: ImageryTarget, key: string | null | undefined, b: Basemap): void {
  const keyed = validImageryKey(key);
  const swap = new Set(ALL_BASEMAP_LAYERS);
  const order = (map.getStyle()?.layers ?? []).map((l) => l.id);
  // The layer each basemap layer sits under: the next one up that stays put.
  const anchor = (id: string) => order.slice(order.indexOf(id) + 1).find((x) => !swap.has(x));
  const anchors = new Map(ALL_BASEMAP_LAYERS.map((id) => [id, order.includes(id) ? anchor(id) : undefined]));
  // A layer that was missing goes under the hillshade, except the top lines layer.
  const fallback = (id: string) => (id === LAYER.labels ? anchor(LAYER.hillshade) : (order.includes(LAYER.hillshade) ? LAYER.hillshade : undefined));

  for (const id of ALL_BASEMAP_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of BASEMAP_SOURCES) if (map.getSource(id)) map.removeSource(id);
  for (const [id, source] of Object.entries(basemapSources(keyed ? key : null))) map.addSource(id, source);
  for (const layer of basemapRasterLayers(b, keyed)) {
    map.addLayer(layer, order.includes(layer.id) ? anchors.get(layer.id) : fallback(layer.id));
  }
}

export function buildStyle(opts: StyleOptions): StyleSpecification {
  const keyed = validImageryKey(opts.imageryKey);
  const sources: Record<string, SourceSpecification> = {
    ...basemapSources(opts.imageryKey),
    // Separate DEM sources for terrain and hillshade: MapLibre recommends this
    // to avoid tile-resolution conflicts between the two consumers.
    [SRC.dem]: {
      type: 'raster-dem', tiles: [DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: DEM_ATTRIB,
    },
    [SRC.hillshadeDem]: {
      type: 'raster-dem', tiles: [DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 15,
    },
  };
  const rasters = basemapRasterLayers(opts.basemap, keyed);
  const layers: LayerSpecification[] = [
    { id: LAYER.background, type: 'background', paint: { 'background-color': SPACE_COLOR } },
    ...rasters.filter((l) => l.id !== LAYER.labels),
    {
      id: LAYER.hillshade, type: 'hillshade', source: SRC.hillshadeDem,
      layout: { visibility: opts.showHillshade === false ? 'none' : 'visible' },
      paint: {
        'hillshade-illumination-anchor': 'map',
        'hillshade-illumination-direction': 135,
        'hillshade-illumination-altitude': 45,
        'hillshade-exaggeration': 0.35,
        'hillshade-shadow-color': 'rgba(4, 8, 24, 0.55)',
        'hillshade-highlight-color': 'rgba(255, 236, 200, 0.18)',
        'hillshade-accent-color': 'rgba(0, 0, 0, 0.25)',
      },
    },
    ...rasters.filter((l) => l.id === LAYER.labels),
  ];
  return {
    version: 8,
    name: 'Sunnen',
    projection: { type: opts.globe === false ? 'mercator' : 'globe' },
    sky: SKY,
    sources,
    layers,
  };
}
