// Wake-on-motion hook: HA motion/presence entity 'on' lifts the night overlay for N seconds.
// Photos is manual, so a wake does not close it. (Physically waking a blanked Android screen is done from HA via ADB/kiosk endpoint.)
import config from '../config.js';
import { onStateChange } from './ha.js';
import { wakeNight } from './night.js';
import { wakeSleep } from './sleep.js';
export function wakeScreen(src) {
  wakeNight(); if (config.sleep.wakeOnMotion) wakeSleep(); void src;
}
export function initWake() {
  window.__wake = wakeScreen;
  onStateChange(function (entity, ns, os) { if (entity === config.wake.entity && ns && ns.state === 'on' && (!os || os.state !== 'on')) wakeScreen(); });
}
