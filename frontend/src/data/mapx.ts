// The small part of MapLibre the data layers use, so they can be tested with a
// fake map, plus the fixed stacking order of everything drawn over the base map.
import type { LayerSpecification, SourceSpecification } from 'maplibre-gl';

export interface MapLike {
  getSource(id: string): unknown;
  addSource(id: string, source: SourceSpecification): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: LayerSpecification, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
  getLayersOrder(): string[];
  getZoom(): number;
  getCenter(): { lat: number; lng: number };
  getBounds(): { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number };
  on(type: string, listener: (e: never) => void): unknown;
  off(type: string, listener: (e: never) => void): unknown;
}

/**
 * Bottom to top. A group's layers go under the first layer of any later group,
 * whenever they are added. 'ov-' (daily imagery) also stays under the base
 * map's coastline layer.
 */
const ORDER = ['ov-', 'night-', 'wx-', 'aurora-', 'storms-', 'quakes-', 'sats-', 'subsolar-', 'observer-'] as const;
export type Group = (typeof ORDER)[number];

/** The id of the layer a new layer of this group must be inserted before (undefined: on top). */
export function beforeFor(map: MapLike, group: Group): string | undefined {
  const later: string[] = ORDER.slice(ORDER.indexOf(group) + 1);
  if (group === 'ov-') later.push('basemap-labels');
  return map.getLayersOrder().find((id) => later.some((p) => id.startsWith(p)));
}

export function addLayerIn(map: MapLike, group: Group, layer: LayerSpecification): void {
  if (!layer.id.startsWith(group)) throw new Error(`layer ${layer.id} is not in group ${group}`);
  if (!map.getLayer(layer.id)) map.addLayer(layer, beforeFor(map, group));
}

/** Remove layers, then the sources they used. Missing ones are skipped. */
export function removeAll(map: MapLike, layers: readonly string[], sources: readonly string[]): void {
  for (const id of layers) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of sources) if (map.getSource(id)) map.removeSource(id);
}

export function setVisible(map: MapLike, layer: string, on: boolean): void {
  if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', on ? 'visible' : 'none');
}

type TileSource = { setTiles?(tiles: string[]): unknown };
type DataSource = { setData?(data: unknown): unknown };

/** Point an existing raster source at new tiles. */
export function setTiles(map: MapLike, source: string, url: string): void {
  (map.getSource(source) as TileSource | undefined)?.setTiles?.([url]);
}

export function setData(map: MapLike, source: string, data: GeoJSON.GeoJSON): void {
  (map.getSource(source) as DataSource | undefined)?.setData?.(data);
}

export const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
