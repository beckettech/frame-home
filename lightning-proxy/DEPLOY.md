# ⚡ Lightning proxy: deploy steps

This tiny Vercel function checks free NOAA GOES-19 lightning data and tells the frame "lightning within 10 miles: yes/no" plus the last 30 minutes of strikes **as miles east/north of your home**. No NOAA account or key. Your home location and the secret token live **only** in Vercel environment variables (and the token also in the frame's own uncommitted build config).

> 🔒 **Never paste your coordinates or your token in chat, in the repo, in a screenshot, or in a commit.** Type them straight into Vercel yourself.

## 📍 1. Find your coordinates (privately)
- 🗺️ Open your maps app on your phone, **long-press** your house, then tap/copy the coordinates (two numbers like `NN.NNNN, -NN.NNNN`).
- 🔢 About **4 decimals** is plenty (about 30 ft).
- 🙈 Want a little extra privacy? Round to **2 decimals** (about 0.7 mi). The 10 mile alert barely changes.
- ✍️ Keep them in your own notes. Don't send them anywhere.

## 🔑 2. Make a secret token (this keeps the URL private)
- 🎲 In a terminal: `openssl rand -hex 16` (gives 32 random characters). Or have your **password manager** generate a 32-character random string (letters and numbers only).
- 📋 Copy it somewhere safe. You need it twice: once in Vercel (step 3), once in the frame's `.env.local` (step 5).
- ♻️ Lost it or think it leaked? Make a new one, change it in Vercel, redeploy, update `.env.local`, rebuild the frame. The old URL stops working immediately.

## ⚙️ 3. Set the environment variables (you do this, in Vercel)
- 🌐 Vercel dashboard → your project → **Settings → Environment Variables**.
- ➕ Add these for **Production**, and tick **Sensitive** if offered:
  - **`HOME_LAT`**: your latitude (e.g. `NN.NN`)
  - **`HOME_LON`**: your longitude (e.g. `-NN.NN`)
  - **`LIGHTNING_TOKEN`**: the token from step 2 (at least 16 characters; shorter is refused)
  - **`HOME_MARKER`**: `1` (see "Home marker" below; this is the chosen setting)
- 🎚️ Optional (good defaults, skip if unsure): `LIGHTNING_MILES` alert distance (default `10`), `STRIKE_WINDOW_MIN` minutes of strike history (default `30`, 5 to 60), `STRIKE_RADIUS_MI` how far out strikes are listed (default `40`).
- 🚀 Then **redeploy** (Deployments → ⋯ on the latest → Redeploy). Env vars only apply to new deployments.

## ✅ 4. Check it works
- 🔗 Open `https://YOUR-PROJECT.vercel.app/api/lightning?k=YOUR_TOKEN` in a browser.
- 📄 You should see JSON like `{"alert":false,"nearestMiles":125.7,...,"strikes":[...],"home":{...}}`. `alert:false` with a big distance is normal on a clear day.
- 🚫 Without `?k=...` (or with a wrong one) you get `{"error":"not_found"}`. That is correct.
- ❌ `{"alert":false,"error":"not_configured"}` means a variable is missing, the token is under 16 characters, or you didn't redeploy.

## 🖼️ 5. Tell the frame the URL (token included)
- 📝 In the dashboard folder create `.env.local` (it is git-ignored, never committed) with one line:
  `VITE_LIGHTNING_API_URL=https://YOUR-PROJECT.vercel.app/api/lightning?k=YOUR_TOKEN`
- 🔨 Rebuild the dashboard and update the frame as usual. The popup sends the token with every check.
- 🤫 The URL is inside the frame's page code only. Don't share the build or screenshots of the config.

## 🏠 Home marker (`HOME_MARKER=1`, chosen)
The response **never** contains your coordinates or any strike's real latitude/longitude. Strikes are offsets (miles east/north of home, rounded to 0.1 mi). With `HOME_MARKER=1` the proxy also returns **your home's offset from the public map centre (New York, NY)** to 0.1 mi, so the ring, strikes and a "Home" marker land on the right spot of the map.
- ⚠️ Trade-off you accepted: anyone who has the API URL can work out your home to about 0.1 mi. That is why the URL carries the secret token; treat the whole URL like a password.
- 🧯 To undo: delete `HOME_MARKER` (or set it to anything but `1`), redeploy. The ring then centres on the screen middle with no marker.
- 🔁 The map centre is written in two places that must match (`CENTER` in `src/lib/lightning.js`, `MAP_CENTER` in `api/lightning.js`); a test checks it.

## 🧪 Local testing (no deploy, no Vercel account)
- `npm install` then `npm test` (uses a recorded real GLM file and a fake home).
- `HOME_LAT=<fake> HOME_LON=<fake> LIGHTNING_TOKEN=<any 16+ chars> HOME_MARKER=1 npm run dev`, then open `http://localhost:3010/api/lightning?k=<same token>`.

## ⏱️ How it behaves
- 🛰️ Reads the newest ~92 GOES-19 GLM files (30 min x 3 per minute), parses them in pure JavaScript (jsfive), caches 25 s at Vercel's edge (the cache is per full URL, so a wrong token never sees a cached answer).
- 📡 If NOAA is slow or down it answers `alert:false` with an `error` and the frame shows nothing.
- 📜 Vercel request logs can show the URL path and query. Don't share log screenshots, and rotate the token if they leak.
- 💸 Free (Hobby) tier is plenty: the frame asks every 2 minutes, only when the screen is awake and online.
