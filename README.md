# Frame Home

<img src="assets/logo/logo.svg" alt="Frame Home" width="96" height="96">

A kiosk dashboard for an Android photo frame, plus Frame Home, a phone app that feeds it photos, notes, events and settings.

The frame is a static web app (vanilla JavaScript, Vite) meant to run fullscreen in a WebView at 1280×800. Frame Home is a small Python server you run on your home network, or install as a community app on [Umbrel](https://umbrel.com). Sample people in the demo are Alex and Sam; change the names in `src/config.js` and in Frame Home to yours.

The logo and wordmark are original to this project. See [docs/ROADMAP.md](docs/ROADMAP.md) for what is already in this tree and what still needs a generic port.

## Features

- A Today view with the next events, tonight's dinner, countdowns, a note, who's home, packages and the week's weather
- A shared calendar, coloured per person, with a shared colour for events that belong to both
- Meals, recipes and a grocery list with store tabs
- Optional Home Assistant devices, a doorbell popup and a lightning map
- Photo of the day from a shared album that Frame Home keeps in sync
- Settings for theme, layout, brightness, snow and when the screen sleeps

## Screenshots

Captured from the demo build, with sample data and no live accounts.

Today:

![Today](docs/screenshots/home.png)

Calendar:

![Calendar](docs/screenshots/calendar.png)

Lists and Frame Home on a phone-sized view:

![Lists](docs/screenshots/lists.png)
![Frame Home](docs/screenshots/frame-home.png)

## Quick start (demo)

You need Node 20+ for the dashboard. Python 3.11+ is enough to try Frame Home locally.

    npm install
    npm test
    npm run dev

Then open `http://127.0.0.1:5173`. `npm run dev` turns on demo mode: sample events, meals, packages and notes, with the clock fixed to 18 October 2026 (the time of day stays real). Add `?at=2026-10-18T19:00` to pin the time for a screenshot.

For a live build with no sample data:

    npm run dev:live
    npm run build

`npm run build:demo` makes a demo bundle, useful for a first look on the frame.

## Configure the frame

Copy `config/.env.example` to `.env.local` in the repo root and edit `src/config.js`.

- `calendars` and `people`: names and colours. Do not put calendar URLs in the page. Keep the secret links on the frame, one per line in `device/frame-bridge/calendars.conf` (see `calendars.conf.example` and [docs/CALENDAR.md](docs/CALENDAR.md)).
- `weather`: latitude, longitude and timezone. The checked-in default is New York, NY, as an example. Weather comes from [Open-Meteo](https://open-meteo.com) and needs no key.
- `frameHome.live` and `phoneSite`: your Frame Home origin, default `http://127.0.0.1:8706`.
- `homeAssistant`, `immich`, `door` and `lightning`: optional. Tokens and API keys belong in an uncommitted `.env.local` or in files under Frame Home's data directory, never in the repo.

On the frame, install the on-device bridge in `device/frame-bridge/` (BusyBox `httpd` on `127.0.0.1:8765`). It serves calendar, weather, photos, Wi-Fi status and settings to the WebView. Set `FH_URL` in `frame-home-sync.sh` to your Frame Home origin before you run the sync loop. The default is `http://127.0.0.1:8706`. Set `KIOSK` to your Android kiosk app's package name if you want the `reload` command to reopen the dashboard.

## Frame Home

From `server/`:

    FRAME_HOME_DEMO=1 FRAME_HOME_OPEN=1 FRAME_HOME_TRUST_LOOPBACK=1 \
      FRAME_HOME_HOST=127.0.0.1 FRAME_HOME_PORT=8706 FRAME_HOME_DATA=./data \
      python3 hooks/app.py

Open `http://127.0.0.1:8706`. `FRAME_HOME_TRUST_LOOPBACK=1` lets you open the page from this machine; without it, Frame Home only answers on your LAN. `FRAME_HOME_OPEN=1` skips device pairing for a local look. Demo mode writes a grocery list and a couple of notes and events when those files are missing. It still creates `data/frame.key`, `data/live.key` and `data/grocery.token` on first start; those files are gitignored.

For a real install, leave `FRAME_HOME_DEMO` unset and add, under the data directory (mode 0600):

- `calendar.url` — one public calendar link (`webcal://` or `https://`)
- `albums.json` — shared album links
- `ha.token` — a Home Assistant long-lived token, if you use the doorbell or camera tiles
- `hub.token` — optional, if you use a local ADB hub to send the frame key

`server/docker-compose.yml` and `server/umbrel-app.yml` package the same app for Docker or Umbrel. Bind it to your LAN only. Do not put it on the public internet, a funnel or a router port-forward. Proxied requests are refused.

`python3 -m unittest discover -s server/hooks -p 'test_*.py'` (or `npm run test:server`) runs the Frame Home tests.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Licence

MIT, see `LICENSE`. Third-party fonts, icons and generated art are listed in `NOTICE`. The dock and weather icons are a static MIT subset of Kubai Icons; the Kubai drawing skill is not included. The Frame Home logo in `assets/logo/` is original to this project.
