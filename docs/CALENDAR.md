# Calendar

The frame reads calendars as public ICS feeds. The links stay on the device, not in the web app.

1. In your calendar app, publish a read-only link. For iCloud: Calendar, sharing, Public Calendar, copy the link. It looks like `webcal://p00-caldav.icloud.com/published/2/YOUR_PUBLIC_CALENDAR_LINK`.
2. On the frame, copy `device/frame-bridge/calendars.conf.example` to `calendars.conf` (this filename is gitignored). Put one link per line, in the same order as `calendars` in `src/config.js`. Treat each link as a password.
3. Restart the on-device bridge. It fetches the feeds and serves them to the page at `http://127.0.0.1:8765/cgi-bin/ics`.

Frame Home can do the same job: put the link in `data/calendar.url` (one line, mode 0600). The frame then receives a merged today feed from Frame Home and does not need the ICS links on the device.

There is also an optional Cloudflare Worker in `worker/` that can proxy an ICS URL with CORS, if you would rather not use the on-device bridge. It only allows `webcal` and `https` hosts under `icloud.com`.
