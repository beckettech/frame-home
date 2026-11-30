// v10 entry: the iOS 6 dashboard (src/v10/dash.js) plus every v9 service (sleep, ambient dim, alerts,
// doorbell, lightning, notes, offline, beat). The v9 app screens open in the dashboard's max panel; they are a lazy chunk (v10/apps-chunk.js), loaded on first use.
import config from './config.js';
import { initFrameSettings } from './lib/frame-settings.js';
import { connectHA } from './lib/ha.js';
import { initDoorbell } from './lib/overlay.js';
import { initLightning } from './components/LightningRadar.js';
import { initNight } from './lib/night.js';
import { initAlerts } from './lib/alerts.js';
import { initSleep } from './lib/sleep.js';
import { initAmbient } from './lib/ambient.js';
import { initTheme } from './lib/theme.js';
import { initWake } from './lib/wake.js';
import { initNotes } from './lib/notes.js';
import { initBeat } from './lib/beat.js';
import { initSettings } from './lib/settings.js';
import { initOffline } from './lib/offline.js';
import { initWifi } from './lib/wifi.js';
import { initDash, currentRoute, lightningUi } from './v10/dash.js';
import { initSnow } from './v10/snow.js';

initTheme(); initDash(); initSettings(); // initSettings() after initDash(): it binds the 3 s hold to the flip clock (#clock)
initBeat(currentRoute);
initFrameSettings(); initSleep(); initNight(); initAmbient();
connectHA(); initDoorbell(); // doorbell popup stays inert until HA + doorbell entity ids are configured
initLightning(lightningUi); // alert card + chime, radar popup: dormant until VITE_LIGHTNING_API_URL / config.lightning.apiUrl is set (see lightning-proxy/)
initSnow(); initAlerts(); initWake(); initNotes(); window.__SYNC_URL = config.syncUrl || ''; initOffline(); initWifi();
