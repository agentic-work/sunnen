import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import './charts/charts.css';

import { store } from './state';
import { backend } from './backend';
import { createMapView, type MapView } from './map';
import { bootApp } from './ui/app';
import { startClock } from './ui/clock';
import { mountSearch } from './ui/search';
import { mountLayers } from './ui/layers';
import { mountInfo } from './ui/info';
import { mountTimebar } from './ui/timebar';
import { mountPolarChart } from './charts/polar';
import { mountYearChart } from './charts/year';
import { mountAnalemmaChart } from './charts/analemma';
import { mountViewSwitch } from './ui/viewswitch';
import { mountMotion } from './ui/motion';
import { createSettingsMount } from './ui/settings';
import { mountWeatherBar } from './ui/weatherbar';
import { sourcePrefs } from './sources/prefs';
import { liveReadout, sourceStatus } from './sources/status';
import { createNet, nativeFetchOf } from './sources/net';
import { createKeyController } from './sources/keys';
import { createDataEngine, type DataEngine } from './data/engine';
import type { MapLike } from './data/mapx';

declare global {
  interface Window { __sunnen?: { store: typeof store; view: unknown } }
}

// The backend refuses requests to sources that are off, so it is told about
// every switch change before the next request goes out.
let synced: Promise<void> = Promise.resolve();
const net = createNet({
  isOn: (id) => sourcePrefs.isOn(id),
  native: () => {
    const f = nativeFetchOf(window);
    return f ? async (url) => { await synced; return f(url); } : null;
  },
});
const keys = createKeyController({
  backend, prefs: sourcePrefs, status: sourceStatus,
  onChange: (id) => { if (id === 'maptiler') app.refreshImagery(); },
});

let mapView: MapView | undefined;
const app = bootApp(document.getElementById('app')!, {
  store,
  backend,
  createMapView: (el, s) => (mapView = createMapView(el, s)),
  credits: { get: () => liveReadout.get().attributions, subscribe: (f) => liveReadout.subscribe(f) },
  startClock: (s) => startClock(s),
  mounts: {
    search: mountSearch, layers: mountLayers, info: mountInfo, timebar: mountTimebar,
    polar: mountPolarChart, year: mountYearChart, analemma: mountAnalemmaChart,
    viewSwitch: mountViewSwitch, motion: mountMotion,
    settings: createSettingsMount({ prefs: sourcePrefs, status: sourceStatus, keys }), weatherbar: mountWeatherBar,
  },
  loadSpace: () => import('./space'),
});

const pushEnabled = () => {
  synced = backend.SetSourcesEnabled(sourcePrefs.enabledIds()).catch(() => { /* browser mode */ });
  void synced.then(() => app.refreshImagery());
};
sourcePrefs.subscribe(pushEnabled);
pushEnabled();
void keys.refresh();

window.__sunnen = { store, view: app.view };
mapView?.whenLoaded((map) => {
  const engine = createDataEngine({
    map: map as unknown as MapLike, store, prefs: sourcePrefs, net, status: sourceStatus, readout: liveReadout,
  });
  mapView!.onTile((id, ok, http) => engine.noteTile(id, ok, http));
  (window as unknown as { __sunnenData?: DataEngine }).__sunnenData = engine;
});
