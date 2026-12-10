// Which weather picture belongs on the map for a given instant.
//
// The timeline runs one week either side of now. The past is OBSERVED: NEXRAD
// when the map is zoomed in over the United States, RainViewer for the last
// two hours, otherwise NASA IMERG. The future is FORECAST: HRRR model
// reflectivity over the United States (18 hours), otherwise Open-Meteo. Radar
// cannot see the future, so a forecast frame is never labelled or drawn as
// radar. This module only decides; it makes no requests.
import { IMERG_MAXZOOM, IMERG_STEP_MS, imergFrameTime, imergTileUrl } from '../sources/gibs';
import {
  HRRR_MAXZOOM, HRRR_MAX_MIN, NEXRAD_MAXZOOM, NEXRAD_STEP_MS, hrrrFrame, hrrrTileUrl, inConus, nexradFrameTime, nexradTileUrl,
} from '../sources/iem';
import { RAINVIEWER_MAXZOOM, RAINVIEWER_TILE_SIZE, radarFrameFor, radarTileUrl, type RadarIndex } from '../sources/rainviewer';
import { forecastHour, type Forecast } from '../sources/openmeteo';

export const WEEK_MS = 7 * 86_400_000;
/** Within this of now, the selected time counts as "now" rather than the future. */
export const NOW_SLACK_MS = 150_000;
/** NEXRAD replaces the global picture from this zoom, over the United States. */
export const NEXRAD_MIN_ZOOM = 4;
const RADAR_KEEP_MS = 2 * 3_600_000 + 15 * 60_000;

export type Product = 'imerg' | 'nexrad' | 'rainviewer' | 'hrrr' | 'openmeteo';
export type Need = 'imergLatest' | 'nexradLatest' | 'radarIndex' | 'hrrrRun' | 'forecast';

export interface TileSpec { url: string; tileSize: number; maxzoom: number }

export interface WeatherFrame {
  kind: 'observed' | 'forecast';
  /** Registry id of the source the picture comes from. */
  source: 'gibs-imerg' | 'iem' | 'rainviewer' | 'openmeteo';
  product: Product;
  /** Valid time of the picture, Unix ms. */
  time: number;
  label: string;
  /** A caveat worth showing, or ''. */
  note: string;
  /** Raster products. */
  tiles?: TileSpec;
  /** Open-Meteo: index of the forecast hour. */
  hour?: number;
}

export interface NoFrame { kind: 'none'; note: string }

export interface PickInput {
  /** The selected instant and the wall clock, Unix ms. */
  t: number;
  now: number;
  zoom: number;
  lat: number;
  lon: number;
  /** Which weather sources are switched on. */
  on: { imerg: boolean; iem: boolean; rainviewer: boolean; openmeteo: boolean };
  /** What is known to exist right now (undefined: not loaded). */
  avail: {
    imergLatest?: number;
    nexradLatest?: number;
    radar?: RadarIndex;
    hrrrRun?: number;
    forecast?: Forecast;
  };
  /** Why something that was needed could not be loaded, by need. */
  errors?: Partial<Record<Need, string>>;
}

export interface Pick {
  frame: WeatherFrame | NoFrame;
  /** What must be loaded (or kept fresh) to answer this instant. */
  needs: Need[];
}

export const PRODUCT_LABEL: Record<Product, string> = {
  imerg: 'IMERG satellite precipitation',
  nexrad: 'NEXRAD radar mosaic',
  rainviewer: 'RainViewer radar mosaic',
  hrrr: 'HRRR model reflectivity',
  openmeteo: 'Open-Meteo model precipitation',
};

function ago(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 90) return `${min} min`;
  const h = ms / 3_600_000;
  return h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
}

export function pickWeatherFrame(inp: PickInput): Pick {
  const { t, now, on, avail } = inp;
  const needs: Need[] = [];
  const none = (note: string): Pick => ({ frame: { kind: 'none', note }, needs });
  const failed = (need: Need, what: string): string =>
    (inp.errors?.[need] ? `${what} is not available: ${inp.errors[need]}` : `Loading ${what}…`);

  if (!on.imerg && !on.iem && !on.rainviewer && !on.openmeteo) return none('No weather source is switched on.');
  if (!Number.isFinite(t) || Math.abs(t - now) > WEEK_MS + 3_600_000) {
    return none('The weather timeline covers one week either side of now.');
  }
  const overUS = on.iem && inp.zoom >= NEXRAD_MIN_ZOOM && inConus(inp.lat, inp.lon);

  // ---- The future: forecasts only.
  if (t > now + NOW_SLACK_MS) {
    let pending = '';
    if (overUS && t <= now + (HRRR_MAX_MIN + 60) * 60_000) {
      needs.push('hrrrRun');
      if (avail.hrrrRun !== undefined) {
        const f = hrrrFrame(t, avail.hrrrRun);
        if (f) {
          return {
            needs,
            frame: {
              kind: 'forecast', source: 'iem', product: 'hrrr', time: f.valid, label: PRODUCT_LABEL.hrrr,
              note: 'A model forecast of what radar might show, not a radar picture.',
              tiles: { url: hrrrTileUrl(avail.hrrrRun, f.minute), tileSize: 256, maxzoom: HRRR_MAXZOOM },
            },
          };
        }
      } else {
        pending = failed('hrrrRun', 'the HRRR forecast');
      }
    }
    if (on.openmeteo) {
      needs.push('forecast');
      if (avail.forecast) {
        const h = forecastHour(avail.forecast, t);
        if (h) {
          return {
            needs,
            frame: {
              kind: 'forecast', source: 'openmeteo', product: 'openmeteo', time: h.valid, label: PRODUCT_LABEL.openmeteo,
              note: 'A model forecast sampled at the dots, not a radar picture.', hour: h.index,
            },
          };
        }
        return none('This is beyond the forecast that was loaded.');
      }
      return none(failed('forecast', 'the forecast'));
    }
    if (pending) return none(pending);
    if (on.iem) {
      return none(overUS
        ? 'The HRRR forecast reaches 18 hours ahead. Switch on Open-Meteo for the rest of the week.'
        : 'Zoom in over the United States for the HRRR forecast, or switch on Open-Meteo for the whole world.');
    }
    return none('Radar and satellites cannot see the future. Switch on a forecast source (Open-Meteo) to look ahead.');
  }

  // ---- Now and the past: observations only.
  let pending = '';
  if (overUS) {
    needs.push('nexradLatest');
    const frame = avail.nexradLatest !== undefined ? nexradFrameTime(t, avail.nexradLatest) : null;
    if (frame !== null) {
      const late = t - frame;
      return {
        needs,
        frame: {
          kind: 'observed', source: 'iem', product: 'nexrad', time: frame, label: PRODUCT_LABEL.nexrad,
          note: late > 3 * NEXRAD_STEP_MS ? `The newest radar picture is ${ago(late)} older than the selected time.` : '',
          tiles: { url: nexradTileUrl(frame), tileSize: 256, maxzoom: NEXRAD_MAXZOOM },
        },
      };
    }
    pending = failed('nexradLatest', 'NEXRAD radar');
  }
  if (on.rainviewer && t >= now - RADAR_KEEP_MS) {
    needs.push('radarIndex');
    const frame = radarFrameFor(t, avail.radar);
    if (frame) {
      return {
        needs,
        frame: {
          kind: 'observed', source: 'rainviewer', product: 'rainviewer', time: frame.time, label: PRODUCT_LABEL.rainviewer, note: '',
          tiles: { url: radarTileUrl(frame), tileSize: RAINVIEWER_TILE_SIZE, maxzoom: RAINVIEWER_MAXZOOM },
        },
      };
    }
    if (!avail.radar) pending ||= failed('radarIndex', 'RainViewer radar');
  }
  if (on.imerg) {
    needs.push('imergLatest');
    const frame = avail.imergLatest !== undefined ? imergFrameTime(t, avail.imergLatest) : null;
    if (frame !== null) {
      const late = t - frame;
      return {
        needs,
        frame: {
          kind: 'observed', source: 'gibs-imerg', product: 'imerg', time: frame, label: PRODUCT_LABEL.imerg,
          note: late > 2 * IMERG_STEP_MS
            ? `IMERG arrives about 5 to 6 hours late: this is the newest picture, ${ago(late)} older than the selected time.`
            : '',
          tiles: { url: imergTileUrl(frame), tileSize: 256, maxzoom: IMERG_MAXZOOM },
        },
      };
    }
    pending ||= failed('imergLatest', 'IMERG precipitation');
  }
  if (pending) return none(pending);
  if (on.iem && !overUS && !on.rainviewer) return none('Zoom in over the United States to see NEXRAD radar.');
  if (on.rainviewer) {
    return none(on.iem
      ? 'RainViewer keeps only the last two hours. Zoom in over the United States for older radar, or switch on IMERG.'
      : 'RainViewer keeps only the last two hours. Switch on IMERG to look further back.');
  }
  return none('Only a forecast source is on: it has nothing for the past. Switch on IMERG or a radar source.');
}
