// Draws one weather frame on the map. Observed pictures (IMERG, NEXRAD,
// RainViewer) keep the colours their providers gave them. Forecasts never
// look like them: HRRR model reflectivity is drawn hue-shifted to violet and
// more transparent, and Open-Meteo is drawn as ringed violet dots.
import type { LayerSpecification } from 'maplibre-gl';
import type { Product, WeatherFrame } from '../weather/frames';
import { EMPTY, addLayerIn, removeAll, setData, setTiles, setVisible, type MapLike } from './mapx';

const RASTER: Exclude<Product, 'openmeteo'>[] = ['imerg', 'nexrad', 'rainviewer', 'hrrr'];
export const WX_DOTS = 'wx-forecast-dots';
export const WX_DOTS_RING = 'wx-forecast-dots-ring';
export const wxId = (p: Product) => (p === 'openmeteo' ? WX_DOTS : `wx-${p}`);

const PAINT: Record<Exclude<Product, 'openmeteo'>, Record<string, number>> = {
  imerg: { 'raster-opacity': 0.8, 'raster-fade-duration': 150 },
  nexrad: { 'raster-opacity': 0.85, 'raster-fade-duration': 150 },
  rainviewer: { 'raster-opacity': 0.85, 'raster-fade-duration': 150 },
  // Forecast, not radar: shifted to violet and fainter.
  hrrr: { 'raster-opacity': 0.6, 'raster-hue-rotate': 200, 'raster-saturation': -0.25, 'raster-fade-duration': 150 },
};

/**
 * Each dot stands for one sampled grid point, so it is sized to its grid cell
 * (a seventh to a third of the spacing, more for heavier rain, so neighbours never merge into what would look like a rain area) and grows
 * with the map. At zoom z one degree is 512 * 2^z / 360 pixels.
 */
const PX_PER_DEG_Z0 = 512 / 360;
const DOT_SHARE = ['interpolate', ['linear'], ['get', 'mm'], 0.2, 0.14, 2, 0.22, 10, 0.3];
const DOT_RADIUS = ['interpolate', ['exponential', 2], ['zoom'],
  0, ['*', ['get', 'step'], DOT_SHARE, PX_PER_DEG_Z0],
  12, ['*', ['get', 'step'], DOT_SHARE, PX_PER_DEG_Z0 * 4096]];
const DOT_COLOR = ['interpolate', ['linear'], ['get', 'mm'], 0.2, '#d9c7ff', 2, '#a56bff', 8, '#7a2cf0', 25, '#4a0fb8'];

export interface WeatherLayer {
  /** Show a frame (dots: the forecast points for an Open-Meteo frame). Null clears the map. */
  show(frame: WeatherFrame | null, dots?: GeoJSON.FeatureCollection): void;
  /** Remove a product's source and layers entirely (its source was switched off). */
  drop(product: Product): void;
  /** What is on the map: product and tile URL (or forecast hour). */
  current(): string;
  remove(): void;
}

export function createWeatherLayer(map: MapLike): WeatherLayer {
  const urls = new Map<Product, string>();
  let shown = '';

  const ensureRaster = (p: Exclude<Product, 'openmeteo'>, frame: WeatherFrame) => {
    const id = wxId(p);
    const t = frame.tiles!;
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'raster', tiles: [t.url], tileSize: t.tileSize, maxzoom: t.maxzoom });
      urls.set(p, t.url);
    } else if (urls.get(p) !== t.url) {
      setTiles(map, id, t.url);
      urls.set(p, t.url);
    }
    addLayerIn(map, 'wx-', { id, type: 'raster', source: id, paint: PAINT[p] } as LayerSpecification);
  };

  const ensureDots = (data: GeoJSON.FeatureCollection) => {
    if (!map.getSource(WX_DOTS)) map.addSource(WX_DOTS, { type: 'geojson', data });
    else setData(map, WX_DOTS, data);
    addLayerIn(map, 'wx-', {
      id: WX_DOTS, type: 'circle', source: WX_DOTS,
      paint: { 'circle-radius': DOT_RADIUS, 'circle-color': DOT_COLOR, 'circle-opacity': 0.5, 'circle-blur': 0.35, 'circle-pitch-alignment': 'map' },
    } as unknown as LayerSpecification);
    addLayerIn(map, 'wx-', {
      id: WX_DOTS_RING, type: 'circle', source: WX_DOTS,
      paint: {
        'circle-radius': DOT_RADIUS, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#f3ecff',
        'circle-stroke-width': 1.2, 'circle-stroke-opacity': 0.9, 'circle-pitch-alignment': 'map',
      },
    } as unknown as LayerSpecification);
  };

  const hideAllBut = (keep: Product | null) => {
    for (const p of RASTER) setVisible(map, wxId(p), p === keep);
    setVisible(map, WX_DOTS, keep === 'openmeteo');
    setVisible(map, WX_DOTS_RING, keep === 'openmeteo');
  };

  return {
    show(frame, dots) {
      if (!frame) { hideAllBut(null); shown = ''; return; }
      if (frame.product === 'openmeteo') {
        ensureDots(dots ?? EMPTY);
        shown = `openmeteo#${frame.hour}@${frame.time}`;
      } else {
        ensureRaster(frame.product, frame);
        shown = `${frame.product}#${frame.tiles!.url}`;
      }
      hideAllBut(frame.product);
    },
    drop(product) {
      if (product === 'openmeteo') removeAll(map, [WX_DOTS_RING, WX_DOTS], [WX_DOTS]);
      else removeAll(map, [wxId(product)], [wxId(product)]);
      urls.delete(product);
      if (shown.startsWith(`${product}#`)) shown = '';
    },
    current: () => shown,
    remove() {
      removeAll(map, [WX_DOTS_RING, WX_DOTS, ...RASTER.map(wxId)], [WX_DOTS, ...RASTER.map(wxId)]);
      urls.clear();
      shown = '';
    },
  };
}
