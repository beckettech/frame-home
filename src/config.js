// Edit this file to configure your frame.
export default {
  syncUrl: '',           // optional POST endpoint for queued checklist edits ('' = local-only)
  // Calendars (read-only iCloud public calendars). calendars[i] <-> line i of /data/local/frame-bridge/calendars.conf
  // on the frame. NO URLs here: the secret links stay on the frame. See docs/CALENDAR.md. Edit names/colors freely.
  // Local data files pushed over adb (recipes.json, packages.json) are served by the same on-device bridge: GET ?f=recipes|packages
  dataBridge: 'http://127.0.0.1:8765/cgi-bin/data',
  calendarBridge: 'http://127.0.0.1:8765/cgi-bin/ics',
  calendars: [
    { name: 'Alex', color: '#4a90d9' },                   // line 1 of calendars.conf (connected)
    { name: 'Sam', color: '#d9546f' },                    // no feed of her own: shown via calendarDisplay below
    // { name: 'X', color: '#...', url: 'https://...' }  // optional direct fetch (needs CORS; iCloud has none). Puts a secret in the page.
  ],
  // Display rule (single ICS feed = Alex's): every event is SHARED (one solid purple chip "A+S") unless its note (ICS DESCRIPTION)
  // names someone: whole-word, case-insensitive. "Alex" -> Alex only, "Sam" -> Sam only, both names -> shared. noteOwners maps name -> calendar index.
  calendarDisplay: { sourceIndex: 0, shareWith: [1], noteOwners: { Alex: 0, Sam: 1 },
    // #8e44c8: white text ~6:1, distinct from Alex blue + Sam rose, fine on light and dark.
    sharedColor: '#8e44c8', sharedLabel: 'A+S' },
  // Grocery stores for the Lists screen (tabs + per-item tag). icon = file in public/img/stores/ (stand-in badges; drop official logos there with the same names).
  groceryStores: [
    { key: 'publix', name: 'Publix', color: '#3f8f3a', icon: 'img/stores/publix.svg' },
    { key: 'target', name: 'Target', color: '#cc0000', icon: 'img/stores/target.svg' },
    { key: 'sprouts', name: 'Sprouts', color: '#4a8f2f', icon: 'img/stores/sprouts.svg' },
  ],
  // Weather + sunrise/sunset location. Open-Meteo, no key. via: 'auto' (direct, then bridge) | 'direct' | 'bridge'. Sun times are computed locally from lat/lon.
  weather: { lat: 40.7128, lon: -74.0060, tz: 'America/New_York', place: 'New York, NY', unit: 'fahrenheit', via: 'auto' }, // example location; change this to yours. tz is informational: sun times use the device clock
  weatherBridge: 'http://127.0.0.1:8765/cgi-bin/weather',
  lightningBridge: 'http://127.0.0.1:8765/cgi-bin/lightning', // keyless strike JSON via fota; the WebView's TLS roots cannot fetch it directly
  // v10 Settings tile: Wi-Fi name + signal from the frame (key=value text, never the password). '' = online/offline only.
  wifiBridge: 'http://127.0.0.1:8765/cgi-bin/wifi',
  // Frame Home (iHome Server). Lane A: today.json arrives through the bridge (dataBridge ?f=today, synced every 5 min).
  // live: lane B base URL for the door camera, cameras tile, and events long-poll. The live key is never here: the
  // page reads it from the bridge (?f=live) and keeps it in memory.
  // v10 look: 'hybrid' (default: the original pink/frosted theme + light iOS 6 accents, src/v10/hybrid.css) | 'ios6' (the full iOS 6 restyle)
  look: 'hybrid',
  frameHome: { live: 'http://127.0.0.1:8706' },
  // Door camera. snapshot: the camera's still-image URL (a direct feed, planned; no password in it: auth stays on Frame Home).
  // '' = no camera: the tile + door view say "No camera yet" and nothing polls.
  door: { snapshot: '' },

  // Photos from self-hosted Immich. Leave url '' for gradient placeholders.
  immich: {
    url: '',               // e.g. 'http://homeserver.local:2283' (no trailing slash)
    apiKey: '',            // create a key with only asset.read (+ album.read) permission
    album: 'favorites',    // an album id (uuid) or 'favorites'
    maxPhotos: 200,
  },

  // Timed screen sleep: black in-page screen. A touch wakes it for touchWakeSeconds, then it sleeps again.
  // Physical backlight-off is a separate on-device piece: set screenHook URLs on the on-device bridge.
  sleep: {
    enabled: true, start: '23:00', end: '05:00', touchWakeSeconds: 120,
    wakeOnMotion: false,   // true: HA motion / sudden light change also wakes the sleep screen (same window)
    screenHook: { off: '', on: '' },  // e.g. http://127.0.0.1:8765/cgi-bin/screen?state=off / ?state=on
  },
  ui: { blur: true },      // backdrop-filter on glass panels; set false if the A33 GPU stutters

  // Ambient light (auto brightness, night dim/ink, wake on light change). Auto theme follows sunset
  // (theme.js), not these lux thresholds. Lux needs the on-device bridge (device/frame-bridge) or a
  // Home Assistant sensor; without it a time-of-day fallback is used.
  ambient: {
    enabled: true,
    bridgeUrl: 'http://127.0.0.1:8765/cgi-bin/lux',  // '' to disable polling
    haEntity: '',            // optional alternative: HA sensor holding lux, e.g. 'sensor.frame_lux'
    pollSeconds: 5, staleSeconds: 60,   // no reading for this long -> time-based fallback
    autoNight: true, darkBelow: 8, lightAbove: 30, dwellSeconds: 600,   // hysteresis: dark <8 lx, light >30 lx, held 10 min (used for dim/ink, not Auto theme)
    autoBrightness: true, minLevel: 0.25, fullLux: 300, darkLevelFactor: 1, // software dim: level 25%..100% on a log curve
    wakeOnChange: true, changeRatio: 4, changeMinLux: 15, cooldownSeconds: 30,
    // fallback estimate [hour, lux]; log-interpolated. Edit to match your windows.
    fallback: [[0, 1], [6, 2], [7, 60], [8, 300], [17, 300], [19, 60], [20, 10], [21, 3], [24, 1]],
  },

  // Screen wake: when this HA entity turns 'on' (motion/presence), dismiss night/idle overlays.
  // To physically wake the Android screen, also run an HA shell_command or ADB wake.
  wake: { entity: '' },   // e.g. 'binary_sensor.frame_motion' (left empty: no wake-on-motion until you set one)
  // Banner alerts: entity -> text when it turns to `state`. NWS weather alerts (US only) optional.
  alerts: {
    seconds: 20,
    weatherAlerts: false,
    rules: [],   // e.g. { entity: 'binary_sensor.front_door_package', state: 'on', icon: '📦', text: 'Package at the front door' }
  },
  // Packages: manual entries + read-only data/packages.json (bridge). Set ha:true to also read Home Assistant Amazon Order Status sensors.
  packages: { ha: false, defaultCarrier: 'Amazon', icons: { Amazon: 'img/stores/amazon.svg' } },
  // Who's home. With an HA person entity set, the state comes from Home Assistant (last known value is shown when offline).
  // With entity '' the card is a manual tap-to-toggle.
  people: [
    { name: 'Alex', color: '#4a90d9', entity: '' },       // e.g. entity: 'person.alex'
    { name: 'Sam', color: '#d9546f', entity: '' },      // e.g. entity: 'person.sam'
  ],

  homeAssistant: {
    url: '',     // e.g. 'ws://homeassistant.local:8123/api/websocket'
    token: '',   // long-lived access token
    // Doorbell popup (Reolink via HA). Stays OFF until url+token above AND personSensor+camera here are set.
    // personSensor: the person-detected binary_sensor (Reolink integration: binary_sensor.<name>_person). camera: camera.<name>_fluent (or _clear).
    doorbell: {
      personSensor: '',      // e.g. 'binary_sensor.front_doorbell_person'
      camera: '',            // e.g. 'camera.front_doorbell_fluent'
      triggerState: 'on',
      mjpegUrl: '',          // optional go2rtc MJPEG, e.g. http://ha.local:1984/api/stream.mjpeg?src=doorbell; default is HA's camera proxy stream
      snapshotUrl: '',       // optional fixed snapshot URL; default is HA's camera proxy
      refreshMs: 1000,       // snapshot loop interval (used if the MJPEG stream fails)
      dismissSeconds: 30, cooldownSeconds: 10, title: 'Someone is at the door',
    },
  },
  // Lightning alert + radar popup (see lightning-proxy/). apiUrl '' = OFF. Prefer VITE_LIGHTNING_API_URL in an uncommitted .env.local.
  lightning: { apiUrl: '' /* LIGHTNING_API_URL placeholder: https://<project>.vercel.app/api/lightning */, pollSeconds: 120, cooldownMinutes: 30, autoCloseMinutes: 5 },
  // Love notes: OFF. When true the Home card shows notes; the LAN post page also needs a PIN set at deploy.
  loveNotes: { enabled: false },
  // Countdowns on Home. {title, date:'YYYY-MM-DD', yearly:true for birthdays/anniversaries, emoji?}. Merged with /data/local/frame-bridge/data/countdowns.json.
  // A yearly anniversary: the card auto-counts 1st, 2nd, 3rd... Anniversary from this date.
  countdowns: [
    { title: 'Anniversary', date: '2025-10-18', yearly: true, anniversary: true, emoji: '💍', image: 'img/countdowns/anniversary.png' },
    { title: 'Christmas', date: '2026-12-25', yearly: true, emoji: '🎄', image: 'img/countdowns/christmas.png' }, // rolls to the next Dec 25; the tile shows it whenever it is the soonest
  ],
  // Photo of the day: off by default (toggle on the Photo screen, #photo, or set enabled:true). Photos live on the frame in /data/local/frame-bridge/photos.
  // 'Next holiday' card: pick which holidays it cycles through (keys from src/lib/holidays.js), or [] for all.
  holidays: { enabled: true, only: [] },
  photoOfDay: { enabled: true },  // the on-frame toggle (#app/photo) can still turn it off
  photoBridge: 'http://127.0.0.1:8765/cgi-bin/photo',
  defaultApp: 'today',
  phoneSite: 'http://127.0.0.1:8706',  // Frame Home on your LAN. Leave '' if unused.
};
