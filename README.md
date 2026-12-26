# Weather — clean, ad-free forecast PWA

A personal weather app for planning outdoor and yard work. No ads, no tracking, no account, no API keys, no backend. It is plain static HTML/CSS/JS and runs on GitHub Pages.

## What it does

- **Location by ZIP code (no GPS needed).** Tap the location button and enter a 5-digit US ZIP (looked up with Zippopotam.us) or a city name (Open-Meteo geocoding). Saved locations can be switched or removed, and units toggle between °F/mph/inHg and °C/km/h/hPa. Everything is stored in localStorage.
- **First launch** shows a default location (Raleigh, NC 27601) plus a dismissible "Set your ZIP code →" pill.
- **Refresh on open.** Data refreshes when the app opens, when you come back to it after 15+ minutes, when the connection returns, or when you tap the refresh button. There is no background polling.
- **Offline.** The last forecast is cached, so the app opens instantly and still shows the last forecast with an "Offline · cached" badge when there is no signal. The service worker caches the app shell (network-first).
- **Main screen.** Current temperature, condition, feels-like, today's high/low, sunrise/sunset; tiles for wind (speed, direction, gusts), rain/snow chance and amount, UV index, and barometric pressure in inHg with a 3-hour Rising/Steady/Falling trend; a scrollable next-18-hours strip; and a tappable 7-day list.
- **Hourly drill-down.** Tap any day for all 24 hours: temperature and feels-like, precipitation chance and amount, wind/gusts/direction, humidity, UV, and pressure. A "calm, dry window" read-out summarizes daylight hours with no precipitation and gusts of 10 mph or less (handy before burning yard debris), and those hours are marked with a green dot. Use the arrows to move between days.
- **Severe weather alerts.** Official NWS active alerts for the location are fetched at the same moment as the forecast. Nothing is shown when there are no alerts. When there is one, a color-coded banner appears and expands to show the full NWS text and instructions. If NWS is unavailable, the forecast still loads normally.

Data: [Open-Meteo](https://open-meteo.com/) forecast, [Zippopotam.us](https://www.zippopotam.us/) ZIP lookup, [NOAA / National Weather Service](https://www.weather.gov/documentation/services-web-api) alerts.

## Deploy to GitHub Pages (3 steps)

1. Create a new GitHub repository (for example `weather`) and upload the contents of this folder to the repository root (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png`, `README.md`).
2. In the repository, open **Settings → Pages**, set **Source** to **Deploy from a branch**, choose branch **main** and folder **/ (root)**, then click **Save**.
3. After a minute, open `https://<your-username>.github.io/<repo>/`. On your Pixel, open that URL in Brave, then use the menu → **Add to Home screen** / **Install app**.

All paths are relative, so the app works from a project subpath like `https://<user>.github.io/<repo>/`.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | App shell and markup |
| `styles.css` | Dark-slate mobile-first styling |
| `app.js` | Data fetching, caching, rendering, settings |
| `manifest.json` | PWA manifest (relative start_url and scope) |
| `sw.js` | Network-first service worker for the app shell |
| `icon-192.png`, `icon-512.png` | App icons |
