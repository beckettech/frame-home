# Roadmap

This repository is meant to be a complete, generic version of the frame dashboard and of Frame Home, the phone app that feeds it. The labels stay generic: Frame, Home, Calendar, Lists, and so on. New public work happens in this tree.

## Already here

The first snapshot includes:

- The kiosk dashboard: Today, Calendar, Meals, Lists, Mail, Weather, notes, packages, photo of the day, settings, and seasonal themes
- Frame Home, the companion app, with demo data, Docker and Umbrel packaging
- The on-device bridge that serves calendar, weather, photos, Wi-Fi and settings to the WebView
- The optional lightning proxy and the calendar CORS worker
- Demo mode, a calendar setup guide, and the logo in `assets/logo/`

Sample names in the demo are Alex and Sam. Real calendar links, tokens and device details belong in uncommitted config, as shown in `config/.env.example`.

The first snapshot has been updated with the cleaned-up Settings (Look and Status), dock selection, stale-weather handling, snow and seasonal bar fixes, quieter Us copy, the Kubai Icons 0.13.1 MIT subset, and matching copy in Frame Home.

## Next

Work should land in this order:

1. **Generic guides.** Short public versions of the remaining how-to notes: sleep and brightness, photo of the day, love notes, the lightning map, the doorbell popup, and the data feeds the bridge can push. No household or device-specific detail.
2. **Signed updates, as config.** A generic client for pulling a signed dashboard bundle can ship later. Every host, key path and kiosk package name should come from config or environment variables, never from a baked-in server.
3. **Device adapters.** Scripts that were written for one make of frame stay out. What can ship is documentation and small adapters: how to set the kiosk package (`KIOSK`), how to hook sleep and brightness, and how to install the bridge over ADB, so someone else's frame can use the same app.

## Stays out

These do not belong in a public tree, now or later:

- Secrets, tokens, PINs, and calendar or album links
- Real IP addresses, MAC addresses, serial numbers and private hostnames
- Family photographs and other household details
- The Kubai drawing skill. The static MIT icon subset may stay, with its licence, as it does today
- Exploratory design studies and private operations notes that cannot be rewritten in generic terms
