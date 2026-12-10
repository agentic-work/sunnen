// The simple data layers: daily imagery overlays, earthquakes and the aurora
// oval. Each one adds its sources and layers when first shown and removes them
// completely when its source is switched off.
import type { LayerSpecification } from 'maplibre-gl';
import { OVERLAYS, overlayTileUrl, type OverlayDef } from '../sources/gibs';
import { EMPTY, addLayerIn, beforeFor, removeAll, setData, setTiles, setVisible, type MapLike } from './mapx';

// ---------------------------------------------------------------------------
// Daily imagery overlays (NASA GIBS)

export interface OverlayLayers {
  /** Show exactly these overlays, each for its day (YYYY-MM-DD). */
  sync(days: ReadonlyMap<string, string>): void;
  shown(): string[];
  remove(): void;
}

export function createOverlayLayers(map: MapLike): OverlayLayers {
  const urls = new Map<string, string>();
  const idOf = (def: OverlayDef) => `ov-${def.id}`;
  return {
    sync(days) {
      // Add bottom-up so the stacking follows OVERLAYS (imagery under data layers).
      for (const def of OVERLAYS) {
        const id = idOf(def);
        const day = days.get(def.id);
        if (!day) {
          removeAll(map, [id], [id]);
          urls.delete(def.id);
          continue;
        }
        const url = overlayTileUrl(def, day);
        if (!map.getSource(id)) {
          map.addSource(id, { type: 'raster', tiles: [url], tileSize: def.wms ? 512 : 256, maxzoom: def.maxzoom });
        } else if (urls.get(def.id) !== url) {
          setTiles(map, id, url);
        }
        urls.set(def.id, url);
        if (!map.getLayer(id)) {
          // Keep the stacking of OVERLAYS whatever order they are switched on in.
          const above = OVERLAYS.slice(OVERLAYS.indexOf(def) + 1).map(idOf).find((x) => map.getLayer(x));
          map.addLayer({
            id, type: 'raster', source: id, paint: { 'raster-opacity': def.opacity, 'raster-fade-duration': 200 },
          } as LayerSpecification, above ?? beforeFor(map, 'ov-'));
        }
      }
    },
    shown: () => [...urls.keys()],
    remove() {
      for (const def of OVERLAYS) removeAll(map, [idOf(def)], [idOf(def)]);
      urls.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Earthquakes (USGS)

export const QUAKES_SRC = 'quakes-points';
const QUAKE_RADIUS = ['interpolate', ['exponential', 1.6], ['get', 'mag'], 2.5, 2.5, 4.5, 5, 6, 10, 7, 17, 8, 26, 9, 36];
/** Newest are red, a week old are pale yellow and faint. */
const QUAKE_COLOR = ['interpolate', ['linear'], ['get', 'ageH'], 0, '#ff3b30', 6, '#ff6a2a', 24, '#ff9f1c', 72, '#ffd166', 168, '#ffe9a8'];
const QUAKE_OPACITY = ['interpolate', ['linear'], ['get', 'ageH'], 0, 0.9, 24, 0.7, 168, 0.3];

export interface GeoLayer {
  set(data: GeoJSON.FeatureCollection | null): void;
  remove(): void;
}

export function createQuakeLayer(map: MapLike): GeoLayer {
  const layers = ['quakes-dot', 'quakes-pulse'];
  return {
    set(data) {
      if (!data) { for (const l of layers) setVisible(map, l, false); return; }
      if (!map.getSource(QUAKES_SRC)) map.addSource(QUAKES_SRC, { type: 'geojson', data });
      else setData(map, QUAKES_SRC, data);
      addLayerIn(map, 'quakes-', {
        id: 'quakes-dot', type: 'circle', source: QUAKES_SRC,
        paint: {
          'circle-radius': QUAKE_RADIUS, 'circle-color': QUAKE_COLOR, 'circle-opacity': QUAKE_OPACITY,
          'circle-stroke-color': 'rgba(20,10,5,0.75)', 'circle-stroke-width': 0.8,
        },
      } as unknown as LayerSpecification);
      // A ring around the ones that have just happened at the selected time.
      addLayerIn(map, 'quakes-', {
        id: 'quakes-pulse', type: 'circle', source: QUAKES_SRC, filter: ['==', ['get', 'fresh'], true],
        paint: {
          'circle-radius': ['+', QUAKE_RADIUS, 5], 'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.6, 'circle-stroke-opacity': 0.9,
        },
      } as unknown as LayerSpecification);
      for (const l of layers) setVisible(map, l, true);
    },
    remove() { removeAll(map, [...layers].reverse(), [QUAKES_SRC]); },
  };
}

// ---------------------------------------------------------------------------
// Aurora oval (NOAA SWPC OVATION)

export const AURORA_SRC = 'aurora-oval';
const AURORA_COLOR = ['match', ['get', 'level'], 0, '#35d07f', 1, '#5fe36a', 2, '#c8ec4a', 3, '#ffc93c', 4, '#ff5a4d', '#35d07f'];
const AURORA_OPACITY = ['match', ['get', 'level'], 0, 0.22, 1, 0.34, 2, 0.46, 3, 0.56, 4, 0.66, 0.3];

export function createAuroraLayer(map: MapLike): GeoLayer {
  return {
    set(data) {
      if (!data) { setVisible(map, 'aurora-fill', false); return; }
      if (!map.getSource(AURORA_SRC)) map.addSource(AURORA_SRC, { type: 'geojson', data });
      else setData(map, AURORA_SRC, data);
      addLayerIn(map, 'aurora-', {
        id: 'aurora-fill', type: 'fill', source: AURORA_SRC,
        paint: { 'fill-color': AURORA_COLOR, 'fill-opacity': AURORA_OPACITY, 'fill-antialias': false },
      } as unknown as LayerSpecification);
      setVisible(map, 'aurora-fill', true);
    },
    remove() { removeAll(map, ['aurora-fill'], [AURORA_SRC]); },
  };
}

export { EMPTY };
