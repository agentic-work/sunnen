// Every sun overlay implements SunLayer.
// The map engine (map/index.ts) calls add() once after the style loads, and
// update() on every store change (coalesced to one call per animation frame).
// Basemap switches toggle raster-layer visibility and NEVER call setStyle, so
// overlay sources/layers persist across basemap changes.
import type { Map } from 'maplibre-gl';
import type { AppState } from '../state';

export interface SunLayer {
  id: string;
  add(map: Map, s: AppState): void;
  update(map: Map, s: AppState, prev: AppState): void;
  remove(map: Map): void;
}
