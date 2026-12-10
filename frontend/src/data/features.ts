// A pluggable live-data feature (storm tracks, satellites). The engine calls
// sync() on every evaluation; a feature whose source is off must hold no data,
// draw nothing and make no requests.
import type { Location } from '../state';
import type { LiveReadout, SourceStatus } from '../sources/status';

export interface FeatureInput {
  /** Is the feature's source switched on? */
  on: boolean;
  /** The selected instant and the wall clock, Unix ms. */
  t: number;
  now: number;
  location: Location;
}

export interface Feature {
  /** Registry id of the source behind the feature. */
  source: string;
  sync(inp: FeatureInput, out: LiveReadout): void;
  /** Is anything of it on the map right now (so its credit must show)? */
  visible(): boolean;
  status(): SourceStatus;
  remove(): void;
}
