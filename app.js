/* Weather PWA — keyless Open-Meteo forecast + NWS alerts, refresh on open. */
(function () {
  "use strict";

  const STORE = {
    location: "wx.location.v1",
    saved: "wx.saved.v1",
    units: "wx.units.v1",
    cache: "wx.cache.v1",
    pillDismissed: "wx.pillDismissed.v1",
  };
  const DEFAULT_LOCATION = { name: "Raleigh", admin: "NC", zip: "27601", lat: 35.7727, lon: -78.6324, country: "US" };
  const STALE_MS = 15 * 60 * 1000;
  const FORECAST_TIMEOUT = 12000;
  const ALERT_TIMEOUT = 6000;

  const $ = (id) => document.getElementById(id);

  // ---------- storage ----------
  function load(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
  }
  function save(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }

  const state = {
    location: load(STORE.location, null),
    saved: load(STORE.saved, []),
    units: load(STORE.units, "imperial"),
    cache: null,       // { key, fetchedAt, forecast, alerts, alertsOk }
    offline: false,
    loading: false,
    lastError: null,
    dayIndex: null,
    isDefault: false,
  };
  if (!state.location) { state.location = Object.assign({}, DEFAULT_LOCATION); state.isDefault = true; }

  const locKey = (l) => l.lat.toFixed(3) + "," + l.lon.toFixed(3);

  // ---------- units ----------
  const imperial = () => state.units === "imperial";
  const tUnit = () => (imperial() ? "°" : "°");
  function temp(f) { if (f == null) return "–"; const v = imperial() ? f : (f - 32) * 5 / 9; return Math.round(v) + "°"; }
  function tempNum(f) { const v = imperial() ? f : (f - 32) * 5 / 9; return Math.round(v); }
  function wind(mph) { if (mph == null) return "–"; return Math.round(imperial() ? mph : mph * 1.609344); }
  const windUnit = () => (imperial() ? "mph" : "km/h");
  function precipAmt(inch) {
    if (inch == null) return "–";
    if (imperial()) return (inch < 0.005 ? "0" : inch.toFixed(2).replace(/^0/, "")) + "″";
    const mm = inch * 25.4; return (mm < 0.05 ? "0" : mm.toFixed(1)) + " mm";
  }
  const hpaToInHg = (h) => h * 0.0295299830714;
  function pressure(hpa) {
    if (hpa == null) return "–";
    return imperial() ? hpaToInHg(hpa).toFixed(2) + " inHg" : Math.round(hpa) + " hPa";
  }
  function pressureAlt(hpa) {
    if (hpa == null) return "";
    return imperial() ? Math.round(hpa) + " hPa" : hpaToInHg(hpa).toFixed(2) + " inHg";
  }

  // ---------- weather codes ----------
  const WMO = {
    0: "Clear sky", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Rime fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
    56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain",
    66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Light showers", 81: "Showers", 82: "Heavy showers",
    85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Thunderstorm, hail", 99: "Thunderstorm, hail",
  };
  const condLabel = (c) => WMO[c] || "—";
  function kind(c) {
    if (c === 0) return "clear";
    if (c === 1) return "mostly";
    if (c === 2) return "partly";
    if (c === 3) return "cloud";
    if (c === 45 || c === 48) return "fog";
    if (c >= 51 && c <= 57) return "drizzle";
    if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return "rain";
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return "snow";
    if (c >= 95) return "storm";
    return "cloud";
  }
  const isSnowCode = (c) => kind(c) === "snow";

  // Crisp SVG weather glyphs
  function icon(code, isDay, cls) {
    const k = kind(code);
    const day = isDay !== 0 && isDay !== false;
    const sun = '<circle cx="12" cy="12" r="4.2" fill="#f6c35b"/><g stroke="#f6c35b" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.6v2.3M12 19.1v2.3M2.6 12h2.3M19.1 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></g>';
    const moon = '<path d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z" fill="#d9e4f5"/>';
    const cloud = (fill, dx, dy, s) => '<path transform="translate(' + (dx || 0) + ' ' + (dy || 0) + ') scale(' + (s || 1) + ')" d="M7 18.5h10.2a3.8 3.8 0 0 0 .5-7.57A5.6 5.6 0 0 0 6.9 9.4 4.55 4.55 0 0 0 7 18.5z" fill="' + fill + '"/>';
    let body = "";
    switch (k) {
      case "clear": body = day ? '<g transform="translate(0 0)">' + sun + "</g>" : moon; break;
      case "mostly":
        body = (day ? '<g transform="translate(-2.5 -3) scale(.8)">' + sun + "</g>" : '<g transform="translate(-1 -3) scale(.75)">' + moon + "</g>") + cloud("#b9c8dc", 1.5, 2.5, .92); break;
      case "partly":
        body = (day ? '<g transform="translate(-3 -3.5) scale(.78)">' + sun + "</g>" : '<g transform="translate(-1.5 -3.5) scale(.72)">' + moon + "</g>") + cloud("#c5d1e2", 1, 2.2, .95); break;
      case "cloud": body = cloud("#8fa3bf", -3.5, -3, .8) .replace('fill="#8fa3bf"', 'fill="#7f93ae"') + cloud("#b4c3d8", 0, 1.5, 1); break;
      case "fog":
        body = cloud("#a9b8cc", 0, -2, 1) + '<g stroke="#c9d5e6" stroke-width="1.7" stroke-linecap="round"><path d="M5 19.5h14M7 22h10"/></g>'; break;
      case "drizzle":
        body = cloud("#aebdd1", 0, -2.5, 1) + '<g stroke="#7fb6ff" stroke-width="1.8" stroke-linecap="round"><path d="M8.5 18.5v1.6M12 19.3v1.6M15.5 18.5v1.6"/></g>'; break;
      case "rain":
        body = cloud("#9fb0c7", 0, -2.8, 1) + '<g stroke="#6fb3ff" stroke-width="1.9" stroke-linecap="round"><path d="M8.3 17.6l-1 3.2M12.4 17.6l-1 3.2M16.5 17.6l-1 3.2"/></g>'; break;
      case "snow":
        body = cloud("#b9c8dc", 0, -2.8, 1) + '<g fill="#e3f0ff"><circle cx="8" cy="19.3" r="1.25"/><circle cx="12" cy="20.6" r="1.25"/><circle cx="16" cy="19.3" r="1.25"/></g>'; break;
      case "storm":
        body = cloud("#8b9cb5", 0, -3, 1) + '<path d="M12.8 16.2l-3.2 4.2h2.6l-1 3.2 3.6-4.6h-2.6z" fill="#f6c35b"/>'; break;
      default: body = cloud("#b4c3d8", 0, 0, 1);
    }
    return '<svg class="' + (cls || "") + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + body + "</svg>";
  }
  const dropIco = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5s-6 6.6-6 10.6a6 6 0 0 0 12 0c0-4-6-10.6-6-10.6z"/></svg>';
  const flakeIco = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/></svg>';

  // ---------- time helpers (location-local ISO strings from Open-Meteo) ----------
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function parseLocal(iso) {
    // "2026-12-26T15:00" — treat components as-is (already in location tz)
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(iso || "");
    if (!m) return null;
    return { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0) };
  }
  function dow(iso) { const p = parseLocal(iso); return new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay(); }
  function dateLabel(iso) { const p = parseLocal(iso); return MONTHS[p.mo - 1] + " " + p.d; }
  function hourLabel(h, compact) {
    const ap = h < 12 ? "AM" : "PM";
    let hh = h % 12; if (hh === 0) hh = 12;
    return compact ? hh + '<span class="ampm">' + ap[0].toLowerCase() + "</span>" : hh + " " + ap;
  }
  function clockLabel(iso) { const p = parseLocal(iso); if (!p) return "–"; const ap = p.h < 12 ? "AM" : "PM"; let hh = p.h % 12; if (hh === 0) hh = 12; return hh + ":" + String(p.mi).padStart(2, "0") + " " + ap; }
  function clockShort(iso) { const p = parseLocal(iso); if (!p) return "–"; let hh = p.h % 12; if (hh === 0) hh = 12; return hh + ":" + String(p.mi).padStart(2, "0"); }

  const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const compass = (deg) => (deg == null ? "" : COMPASS[Math.round(deg / 45) % 8]);
  function windArrow(deg, size) {
    // Arrow points the direction the wind is blowing TOWARD.
    const rot = ((deg || 0) + 180) % 360;
    return '<svg class="wind-arrow" viewBox="0 0 24 24" style="transform:rotate(' + rot + 'deg)" aria-hidden="true"><path d="M12 20V5M6.5 10.5L12 5l5.5 5.5" fill="none" stroke="#9fb0c7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function uvLabel(uv) {
    if (uv == null) return "–";
    if (uv < 3) return "Low";
    if (uv < 6) return "Moderate";
    if (uv < 8) return "High";
    if (uv < 11) return "Very High";
    return "Extreme";
  }

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  // ---------- networking ----------
  async function fetchJSON(url, timeout, headers) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: headers || {}, cache: "no-store" });
      if (!res.ok) { const err = new Error("HTTP " + res.status); err.status = res.status; throw err; }
      return await res.json();
    } finally { clearTimeout(t); }
  }

  function forecastURL(l) {
    const p = new URLSearchParams({
      latitude: l.lat.toFixed(4), longitude: l.lon.toFixed(4),
      current: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,snowfall,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day",
      hourly: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation_probability,precipitation,rain,snowfall,weather_code,pressure_msl,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,uv_index_max,precipitation_sum,rain_sum,snowfall_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant",
      temperature_unit: "fahrenheit", wind_speed_unit: "mph", precipitation_unit: "inch",
      timezone: "auto", forecast_days: "7",
    });
    return "https://api.open-meteo.com/v1/forecast?" + p.toString();
  }

  async function fetchAlerts(l) {
    if (l.country && l.country !== "US") return { ok: true, list: [] };
    try {
      const d = await fetchJSON("https://api.weather.gov/alerts/active?point=" + l.lat.toFixed(4) + "," + l.lon.toFixed(4), ALERT_TIMEOUT, { Accept: "application/geo+json" });
      const list = (d.features || []).map((f) => f.properties || {}).filter((p) => !p.status || p.status === "Actual");
      return { ok: true, list };
    } catch (e) {
      return { ok: false, list: null };
    }
  }

  // ---------- refresh ----------
  async function refresh(reason) {
    if (state.loading) return;
    state.loading = true;
    state.lastError = null;
    $("refreshBtn").classList.add("spinning");
    renderStatus();
    const l = state.location;
    const key = locKey(l);
    const alertsP = fetchAlerts(l);
    try {
      const forecast = await fetchJSON(forecastURL(l), FORECAST_TIMEOUT);
      const alerts = await alertsP;
      const prev = state.cache && state.cache.key === key ? state.cache : null;
      state.cache = {
        key, fetchedAt: Date.now(), forecast,
        alerts: alerts.ok ? alerts.list : (prev ? prev.alerts : []),
        alertsOk: alerts.ok,
      };
      save(STORE.cache, state.cache);
      state.offline = false;
    } catch (e) {
      state.lastError = e;
      state.offline = true;
    } finally {
      state.loading = false;
      $("refreshBtn").classList.remove("spinning");
      renderAll();
    }
  }

  function agoText(ts) {
    const m = Math.floor((Date.now() - ts) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + "m ago";
    const h = Math.floor(m / 60);
    if (h < 24) return h + "h ago";
    return Math.floor(h / 24) + "d ago";
  }

  function renderStatus() {
    const el = $("statusText");
    const badge = $("offlineBadge");
    if (state.loading) { el.textContent = "Updating…"; }
    else if (state.cache) { el.textContent = "Updated " + agoText(state.cache.fetchedAt); }
    else { el.textContent = state.lastError ? "Couldn't load forecast" : "Loading…"; }
    badge.hidden = !(state.offline && state.cache);
    if (state.offline && !state.cache && !state.loading) badge.hidden = true;
  }

  // ---------- derived data ----------
  function currentHourIndex(fc) {
    const now = fc.current.time.slice(0, 13); // YYYY-MM-DDTHH
    const t = fc.hourly.time;
    let idx = t.findIndex((x) => x.slice(0, 13) === now);
    if (idx < 0) idx = 0;
    return idx;
  }

  function pressureTrend(fc) {
    const i = currentHourIndex(fc);
    const p = fc.hourly.pressure_msl;
    const nowP = fc.current.pressure_msl != null ? fc.current.pressure_msl : p[i];
    const past = p[Math.max(0, i - 3)];
    if (nowP == null || past == null) return { label: "–", cls: "flat", arrow: "", delta: 0 };
    const d = nowP - past; // hPa over ~3h
    if (d >= 1.0) return { label: "Rising", cls: "up", arrow: "↑", delta: d };
    if (d <= -1.0) return { label: "Falling", cls: "down", arrow: "↓", delta: d };
    return { label: "Steady", cls: "flat", arrow: "→", delta: d };
  }

  function hourEnd(t) { // "YYYY-MM-DDTHH:00" -> next hour string
  const p = parseLocal(t);
  if (p.h === 23) { const d = new Date(Date.UTC(p.y, p.mo - 1, p.d + 1)); return d.toISOString().slice(0, 10) + "T00:00"; }
  return t.slice(0, 11) + String(p.h + 1).padStart(2, "0") + ":00";
}

function dayHours(fc, dayIdx) {
    const date = fc.daily.time[dayIdx];
    const out = [];
    fc.hourly.time.forEach((t, i) => { if (t.slice(0, 10) === date) out.push(i); });
    return out;
  }

  function isDayAt(fc, i) {
    const t = fc.hourly.time[i];
    const dIdx = fc.daily.time.indexOf(t.slice(0, 10));
    if (dIdx < 0) return 1;
    const sr = fc.daily.sunrise[dIdx], ss = fc.daily.sunset[dIdx];
    const hEnd = t; // hour start
    return (hEnd >= sr.slice(0, 13) && hEnd < ss.slice(0, 14)) ? 1 : 0;
  }

  // ---------- rendering: main ----------
  function renderHeader() {
    const l = state.location;
    $("locName").textContent = l.name + (l.admin ? ", " + l.admin : "");
    const bits = [];
    if (l.zip) bits.push(l.zip);
    bits.push(imperial() ? "°F" : "°C");
    $("locSub").textContent = bits.join(" · ");
    const dismissed = load(STORE.pillDismissed, false);
    $("zipPill").hidden = !(state.isDefault && !dismissed);
  }

  const SEV_RANK = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
  function renderAlerts() {
    const box = $("alerts");
    const list = (state.cache && state.cache.alerts) || [];
    if (!list.length) { box.innerHTML = ""; return; }
    const sorted = list.slice().sort((a, b) => (SEV_RANK[a.severity] ?? 5) - (SEV_RANK[b.severity] ?? 5));
    box.innerHTML = sorted.map((a, n) => {
      const sev = (a.severity || "Unknown").toLowerCase();
      const until = a.ends || a.expires;
      const untilTxt = until ? "Until " + fmtAlertTime(until) : "";
      const head = a.headline || "";
      return '<article class="alert sev-' + esc(sev) + '" data-n="' + n + '">' +
        '<button class="alert-head" type="button" aria-expanded="false">' +
        '<svg class="alert-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5L2.5 20h19L12 3.5z"/><path d="M12 10v4.5M12 17.3v.2"/></svg>' +
        '<span class="alert-text"><span class="alert-event">' + esc(a.event || "Weather alert") + (sorted.length > 1 ? "" : "") + '</span>' +
        '<span class="alert-meta">' + esc([a.severity && a.severity !== "Unknown" ? a.severity : "", untilTxt].filter(Boolean).join(" · ")) + ' · tap for details</span></span>' +
        '<svg class="alert-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg>' +
        "</button>" +
        '<div class="alert-body" hidden>' +
        (head ? "<p><strong>" + esc(head) + "</strong></p>" : "") +
        (a.description ? "<h3>Details</h3><p>" + esc(cleanNWS(a.description)) + "</p>" : "") +
        (a.instruction ? "<h3>Instructions</h3><p>" + esc(cleanNWS(a.instruction)) + "</p>" : "") +
        '<div class="src">' + esc(a.senderName || "National Weather Service") + "</div>" +
        "</div></article>";
    }).join("");
  }
  function cleanNWS(s) {
    return String(s).replace(/\n\n/g, "\u0000").replace(/\n/g, " ").replace(/\u0000/g, "\n\n").replace(/^\s+|\s+$/g, "");
  }
  function fmtAlertTime(iso) {
    try {
      const d = new Date(iso);
      const tz = state.cache && state.cache.forecast.timezone;
      return new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: tz || undefined }).format(d);
    } catch (e) { return iso; }
  }

  function renderHero(fc) {
    const c = fc.current;
    const d = fc.daily;
    $("hero").innerHTML =
      '<div class="hero-top"><div class="hero-temp-wrap">' +
      '<div class="hero-temp">' + tempNum(c.temperature_2m) + '<span class="deg">°</span></div>' +
      '<div class="hero-cond">' + esc(condLabel(c.weather_code)) + "</div>" +
      '<div class="hero-feels">Feels like ' + temp(c.apparent_temperature) + " · Humidity " + Math.round(c.relative_humidity_2m) + "%</div>" +
      "</div>" + icon(c.weather_code, c.is_day, "hero-icon") + "</div>" +
      '<div class="hero-bottom">' +
      '<div class="hb"><span class="hb-k">High</span><span class="hb-v">' + temp(d.temperature_2m_max[0]) + "</span></div>" +
      '<div class="hb"><span class="hb-k">Low</span><span class="hb-v">' + temp(d.temperature_2m_min[0]) + "</span></div>" +
      '<div class="hb"><span class="hb-k"><svg viewBox="0 0 24 24"><path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 5v3M5 9l2 2M19 9l-2 2"/></svg>Sunrise</span><span class="hb-v">' + clockLabel(d.sunrise[0]) + "</span></div>" +
      '<div class="hb"><span class="hb-k"><svg viewBox="0 0 24 24"><path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 8V5M5 9l2 2M19 9l-2 2"/></svg>Sunset</span><span class="hb-v">' + clockLabel(d.sunset[0]) + "</span></div>" +
      "</div>";
  }

  function renderMetrics(fc) {
    const c = fc.current, d = fc.daily, h = fc.hourly;
    const i = currentHourIndex(fc);
    // Wind
    const windTile =
      '<div class="metric"><div class="m-k"><svg viewBox="0 0 24 24"><path d="M3 8h11a2.5 2.5 0 1 0-2.5-2.5M3 12h16a2.5 2.5 0 1 1-2.5 2.5M3 16h7"/></svg>Wind</div>' +
      '<div class="m-v">' + wind(c.wind_speed_10m) + "<small>" + windUnit() + " " + compass(c.wind_direction_10m) + "</small>" + windArrow(c.wind_direction_10m) + "</div>" +
      '<div class="m-s">Gusts <b>' + wind(c.wind_gusts_10m) + "</b> · peak today " + wind(d.wind_gusts_10m_max[0]) + "</div></div>";
    // Rain / snow
    const snow = d.snowfall_sum[0] || 0;
    const psum = d.precipitation_sum[0] || 0;
    const prob = d.precipitation_probability_max[0];
    let precipSub;
    if (snow > 0) precipSub = "Snow <b>" + precipAmt(snow) + "</b> · precip " + precipAmt(psum);
    else if (psum > 0) precipSub = "Total <b>" + precipAmt(psum) + "</b> today";
    else precipSub = "No precip expected today";
    const precipTile =
      '<div class="metric"><div class="m-k"><svg viewBox="0 0 24 24"><path d="M12 3.5s-6 6.6-6 10.6a6 6 0 0 0 12 0c0-4-6-10.6-6-10.6z"/></svg>' + (snow > 0 ? "Rain / Snow" : "Rain") + "</div>" +
      '<div class="m-v">' + (prob == null ? "–" : Math.round(prob) + "%") + "<small>chance</small></div>" +
      '<div class="m-s">' + precipSub + "</div></div>";
    // UV
    const uvNow = h.uv_index ? h.uv_index[i] : null;
    const uvMax = d.uv_index_max[0];
    const uvTile =
      '<div class="metric"><div class="m-k"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>UV Index</div>' +
      '<div class="m-v">' + (uvNow == null ? "–" : Math.round(uvNow)) + "<small>now</small></div>" +
      '<div class="m-s"><b>' + uvLabel(uvNow) + "</b> · max today " + (uvMax == null ? "–" : Math.round(uvMax)) + " (" + uvLabel(uvMax) + ")</div></div>";
    // Pressure
    const tr = pressureTrend(fc);
    const pressTile =
      '<div class="metric" title="' + esc(pressureAlt(c.pressure_msl)) + '"><div class="m-k"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 12l4-4M12 7v1"/></svg>Pressure</div>' +
      '<div class="m-v">' + (imperial() ? hpaToInHg(c.pressure_msl).toFixed(2) : Math.round(c.pressure_msl)) + "<small>" + (imperial() ? "inHg" : "hPa") + "</small></div>" +
      '<div class="m-s"><span class="trend ' + tr.cls + '">' + tr.arrow + " " + tr.label + "</span> · past 3 hrs</div>" +
      '<div class="m-s faint">' + esc(pressureAlt(c.pressure_msl)) + " · sea level</div></div>";
    $("metrics").innerHTML = windTile + precipTile + uvTile + pressTile;
  }

  function renderStrip(fc) {
    const start = currentHourIndex(fc);
    const h = fc.hourly;
    let html = "";
    for (let n = 0; n < 18; n++) {
      const i = start + n;
      if (i >= h.time.length) break;
      const p = parseLocal(h.time[i]);
      const prob = h.precipitation_probability[i];
      const snow = (h.snowfall[i] || 0) > 0 || isSnowCode(h.weather_code[i]);
      const wet = prob != null && prob >= 30;
      const label = n === 0 ? "Now" : (p.h === 0 ? DAYS[dow(h.time[i])] : hourLabel(p.h));
      html += '<div class="hc' + (n === 0 ? " now" : "") + '">' +
        '<span class="hc-t">' + label + "</span>" +
        icon(h.weather_code[i], isDayAt(fc, i), "hc-i") +
        '<span class="hc-temp">' + temp(h.temperature_2m[i]) + "</span>" +
        '<span class="hc-p' + (wet ? " wet" : "") + '">' + (snow ? flakeIco : dropIco) + (prob == null ? "–" : Math.round(prob) + "%") + "</span>" +
        '<span class="hc-w">' + wind(h.wind_speed_10m[i]) + " " + compass(h.wind_direction_10m[i]) + "</span>" +
        "</div>";
    }
    $("hourStrip").innerHTML = html;
  }

  function renderDays(fc) {
    const d = fc.daily;
    const wMin = Math.min.apply(null, d.temperature_2m_min);
    const wMax = Math.max.apply(null, d.temperature_2m_max);
    const span = Math.max(1, wMax - wMin);
    const nowIdx = currentHourIndex(fc);
    let html = "";
    for (let k = 0; k < d.time.length; k++) {
      const snow = (d.snowfall_sum[k] || 0) > 0 || isSnowCode(d.weather_code[k]);
      const prob = d.precipitation_probability_max[k];
      const wet = prob != null && prob >= 30;
      const left = ((d.temperature_2m_min[k] - wMin) / span) * 100;
      const width = Math.max(6, ((d.temperature_2m_max[k] - d.temperature_2m_min[k]) / span) * 100);
      let nowDot = "";
      if (k === 0) {
        const ct = fc.current.temperature_2m;
        const pos = Math.min(100, Math.max(0, ((ct - wMin) / span) * 100));
        nowDot = '<span class="bar-now" style="left:' + pos.toFixed(1) + '%"></span>';
      }
      const amt = snow ? d.snowfall_sum[k] : d.precipitation_sum[k];
      const name = k === 0 ? "Today" : DAYS[dow(d.time[k])];
      html += '<button class="day-row" type="button" data-day="' + k + '" aria-label="' + name + " " + dateLabel(d.time[k]) + ', hourly details">' +
        '<span class="dr-day"><span class="dr-name">' + name + '</span><span class="dr-date">' + dateLabel(d.time[k]) + "</span></span>" +
        icon(d.weather_code[k], 1, "dr-icon") +
        '<span class="dr-precip' + (snow ? " snowy" : wet ? " wet" : "") + '"><span class="p1">' + (snow ? flakeIco : dropIco) + (prob == null ? "–" : Math.round(prob) + "%") + "</span>" +
        (amt > 0 ? '<span class="p2">' + precipAmt(amt) + (snow ? " snow" : "") + "</span>" : "") + "</span>" +
        '<span class="dr-range"><span class="dr-lo">' + temp(d.temperature_2m_min[k]) + '</span><span class="bar"><span class="bar-fill" style="left:' + left.toFixed(1) + "%;width:" + Math.min(100 - left, width).toFixed(1) + '%"></span>' + nowDot + '</span><span class="dr-hi">' + temp(d.temperature_2m_max[k]) + "</span></span>" +
        '<span class="dr-wind">Wind ' + wind(d.wind_speed_10m_max[k]) + " " + compass(d.wind_direction_10m_dominant[k]) + "<br>gusts " + wind(d.wind_gusts_10m_max[k]) + "</span>" +
        '<span class="dr-chev" aria-hidden="true">›</span>' +
        "</button>";
    }
    $("dayList").innerHTML = html;
  }

  function renderAll() {
    renderHeader();
    renderStatus();
    renderAlerts();
    const fc = state.cache && state.cache.key === locKey(state.location) ? state.cache.forecast : null;
    if (!fc) {
      $("hero").innerHTML = state.loading ? '<div class="skeleton">Loading forecast…</div>' :
        '<div class="err-card">Couldn\'t load the forecast. Check your connection and tap refresh.</div>';
      $("metrics").innerHTML = ""; $("hourStrip").innerHTML = ""; $("dayList").innerHTML = "";
      return;
    }
    renderHero(fc);
    renderMetrics(fc);
    renderStrip(fc);
    renderDays(fc);
    if (state.dayIndex != null) renderDayView(false);
  }

  // ---------- hourly drill-down ----------
  const GUST_CALM = 10; // mph
  function hourIsCalmDry(fc, i, dayIdx) {
    const h = fc.hourly;
    const t = h.time[i];
    const sr = fc.daily.sunrise[dayIdx], ss = fc.daily.sunset[dayIdx];
    const daylight = hourEnd(t) > sr && t < ss;
    if (!daylight) return false;
    const dry = (h.precipitation[i] || 0) < 0.005 && (h.precipitation_probability[i] || 0) < 30 && (h.snowfall[i] || 0) === 0;
    const calm = (h.wind_gusts_10m[i] || 0) <= GUST_CALM;
    return dry && calm;
  }

  function workSummary(fc, dayIdx) {
    const hrs = dayHours(fc, dayIdx);
    const flags = hrs.map((i) => hourIsCalmDry(fc, i, dayIdx));
    // longest run
    let best = { len: 0, s: -1 }, cur = { len: 0, s: -1 };
    flags.forEach((f, n) => {
      if (f) { if (cur.len === 0) cur.s = n; cur.len++; if (cur.len > best.len) best = { len: cur.len, s: cur.s }; }
      else cur = { len: 0, s: -1 };
    });
    const h = fc.hourly;
    const endHour = (i) => (parseLocal(h.time[i]).h + 1) % 24;
    if (best.len >= 2) {
      const s = parseLocal(h.time[hrs[best.s]]).h;
      const e = endHour(hrs[best.s + best.len - 1]);
      // other windows
      const runs = [];
      let r = null;
      flags.forEach((f, n) => { if (f) { if (!r) r = { s: n, len: 0 }; r.len++; } else { if (r) runs.push(r); r = null; } });
      if (r) runs.push(r);
      const others = runs.filter((x) => x.len >= 2 && !(x.s === best.s && x.len === best.len))
        .map((x) => hourLabel(parseLocal(h.time[hrs[x.s]]).h) + " – " + hourLabel(endHour(hrs[x.s + x.len - 1])));
      return {
        cls: "calm",
        title: "Calm, dry window: " + hourLabel(s) + " – " + hourLabel(e),
        sub: "Daylight hours with no precipitation and gusts ≤ " + wind(GUST_CALM) + " " + windUnit() + "." + (others.length ? " Also: " + others.join(", ") + "." : ""),
      };
    }
    // diagnose
    const dayHrs = hrs.filter((i) => { const t = h.time[i]; return hourEnd(t) > fc.daily.sunrise[dayIdx] && t < fc.daily.sunset[dayIdx]; });
    const wetHrs = dayHrs.filter((i) => (h.precipitation[i] || 0) >= 0.005 || (h.precipitation_probability[i] || 0) >= 30).length;
    const gustyHrs = dayHrs.filter((i) => (h.wind_gusts_10m[i] || 0) > GUST_CALM).length;
    const maxGust = Math.max.apply(null, dayHrs.map((i) => h.wind_gusts_10m[i] || 0));
    let title, sub;
    if (wetHrs > 0 && gustyHrs > dayHrs.length / 2) { title = "Wet and breezy — check hourly gusts"; }
    else if (wetHrs >= dayHrs.length / 2) { title = "Mostly wet during daylight hours"; }
    else if (gustyHrs > dayHrs.length / 2) { title = "Breezy — gusts up to " + wind(maxGust) + " " + windUnit(); }
    else { title = "No long calm, dry window"; }
    if (best.len === 1) {
      const s = parseLocal(h.time[hrs[best.s]]).h;
      sub = "Only a single calm, dry hour around " + hourLabel(s) + ". Check wind, gusts and humidity hour by hour below.";
    } else {
      sub = "No stretch of 2+ daylight hours with gusts ≤ " + wind(GUST_CALM) + " " + windUnit() + " and dry conditions. Check the hourly rows below.";
    }
    return { cls: wetHrs > 0 ? "poor" : "mixed", title, sub };
  }

  function renderDayView(scroll) {
    const fc = state.cache && state.cache.forecast;
    if (!fc || state.dayIndex == null) return;
    const k = state.dayIndex;
    const d = fc.daily, h = fc.hourly;
    const name = k === 0 ? "Today" : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][dow(d.time[k])];
    $("dayTitle").textContent = name + ", " + dateLabel(d.time[k]);
    $("daySub").textContent = state.location.name + (state.location.admin ? ", " + state.location.admin : "") + " · Hour by hour";
    $("dayPrev").disabled = k === 0;
    $("dayNext").disabled = k >= d.time.length - 1;

    const snow = (d.snowfall_sum[k] || 0) > 0;
    const summary =
      '<div class="day-summary card">' +
      '<div class="ds"><span class="ds-k">High / Low</span><span class="ds-v">' + temp(d.temperature_2m_max[k]) + " / " + temp(d.temperature_2m_min[k]) + '</span><span class="ds-s">Feels ' + temp(d.apparent_temperature_max[k]) + "</span></div>" +
      '<div class="ds"><span class="ds-k">' + (snow ? "Rain / Snow" : "Precip") + '</span><span class="ds-v">' + (d.precipitation_probability_max[k] == null ? "–" : Math.round(d.precipitation_probability_max[k]) + "%") + '</span><span class="ds-s">' + (snow ? precipAmt(d.snowfall_sum[k]) + " snow" : precipAmt(d.precipitation_sum[k])) + "</span></div>" +
      '<div class="ds"><span class="ds-k">Wind max</span><span class="ds-v">' + wind(d.wind_speed_10m_max[k]) + " " + compass(d.wind_direction_10m_dominant[k]) + '</span><span class="ds-s">Gusts ' + wind(d.wind_gusts_10m_max[k]) + "</span></div>" +
      '<div class="ds"><span class="ds-k">UV max</span><span class="ds-v">' + (d.uv_index_max[k] == null ? "–" : Math.round(d.uv_index_max[k])) + '</span><span class="ds-s">' + uvLabel(d.uv_index_max[k]) + "</span></div>" +
      "</div>";

    const w = workSummary(fc, k);
    const work = '<div class="work ' + w.cls + '"><svg class="work-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c1 3 4 4.5 4 8.5a4 4 0 0 1-8 0c0-1.6.6-2.7 1.4-3.6.2 1.2.8 2 1.6 2.3C10.6 8 11 5.5 12 3z"/><path d="M5 21h14"/></svg>' +
      '<div><div class="work-title">' + esc(w.title) + '</div><div class="work-sub">' + esc(w.sub) + "</div></div></div>";

    const nowIdx = currentHourIndex(fc);
    const hrs = dayHours(fc, k);
    let rows = '<div class="hrow head"><span>Time</span><span></span><span>Temp</span><span>Precip</span><span>Wind</span><span>Hum</span><span>UV</span><span>' + (imperial() ? "inHg" : "hPa") + "</span></div>";
    hrs.forEach((i) => {
      const p = parseLocal(h.time[i]);
      const day = isDayAt(fc, i);
      const past = k === 0 && i < nowIdx;
      const current = i === nowIdx;
      const calm = hourIsCalmDry(fc, i, k);
      const prob = h.precipitation_probability[i];
      const amt = h.precipitation[i] || 0;
      const sn = (h.snowfall[i] || 0) > 0 || isSnowCode(h.weather_code[i]);
      const wet = prob != null && prob >= 30;
      const pr = h.pressure_msl[i];
      rows += '<div class="hrow' + (!day ? " night" : "") + (past ? " past" : "") + (current ? " current" : "") + (calm ? " calm-hr" : "") + '" data-hour="' + p.h + '" data-i="' + i + '">' +
        '<span class="t-time">' + hourLabel(p.h, true) + (calm ? '<i class="calm-dot" title="Calm & dry"></i>' : "") + "</span>" +
        icon(h.weather_code[i], day, "h-ico") +
        '<span class="c"><span class="p">' + temp(h.temperature_2m[i]) + '</span><span class="s">' + temp(h.apparent_temperature[i]) + "</span></span>" +
        '<span class="c"><span class="p ' + (sn && wet ? "snowy" : wet ? "wet" : "dim") + '">' + (prob == null ? "–" : Math.round(prob) + "%") + '</span><span class="s">' + (amt >= 0.005 ? precipAmt(amt) + (sn ? " sn" : "") : "–") + "</span></span>" +
        '<span class="c"><span class="p">' + wind(h.wind_speed_10m[i]) + " " + compass(h.wind_direction_10m[i]) + '</span><span class="s">g ' + wind(h.wind_gusts_10m[i]) + " " + windUnit() + "</span></span>" +
        '<span class="c"><span class="p" style="font-weight:500">' + Math.round(h.relative_humidity_2m[i]) + "%</span></span>" +
        '<span class="c"><span class="p" style="font-weight:500">' + (h.uv_index[i] == null ? "–" : Math.round(h.uv_index[i])) + "</span></span>" +
        '<span class="c"><span class="s" style="font-size:11.5px;color:#c5d1e2">' + (pr == null ? "–" : imperial() ? hpaToInHg(pr).toFixed(2) : Math.round(pr)) + "</span></span>" +
        "</div>";
    });

    const headEnd = rows.indexOf("</div>") + 6;
    const headRow = rows.slice(0, headEnd), bodyRows = rows.slice(headEnd);
    $("dayBody").innerHTML = '<div class="day-sticky">' + summary + work + '<div class="htable htable-head">' + headRow + "</div></div>" +
      '<div class="htable htable-body">' + bodyRows + "</div>" +
      '<div class="legend"><span><i style="background:var(--good)"></i>Calm &amp; dry daylight hour</span><span><i style="background:var(--accent)"></i>Current hour</span><span>Temp shows feels-like below</span></div>' +
      '<div class="sun-marks"><span>Sunrise ' + clockLabel(d.sunrise[k]) + "</span><span>Sunset " + clockLabel(d.sunset[k]) + "</span></div>";

    if (scroll) {
      requestAnimationFrame(() => {
        let target;
        if (k === 0) target = $("dayBody").querySelector('.hrow[data-i="' + nowIdx + '"]');
        else target = $("dayBody").querySelector('.hrow[data-hour="7"]');
        const body = $("dayBody");
        if (target) {
          const top = target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
          const sticky = $("dayBody").querySelector(".day-sticky");
          body.scrollTop = Math.max(0, top - (sticky ? sticky.offsetHeight : 0) - 12 - 2);
          // Correct for sticky positioning so the target hour sits flush under the pinned header.
          if (sticky) {
            const delta = target.getBoundingClientRect().top - sticky.getBoundingClientRect().bottom;
            if (Math.abs(delta) > 0.5) body.scrollTop = Math.max(0, body.scrollTop + delta);
          }
        } else body.scrollTop = 0;
      });
    }
  }

  function openDay(k) {
    state.dayIndex = k;
    $("dayView").hidden = false;
    document.body.style.overflow = "hidden";
    renderDayView(true);
    try { history.pushState({ view: "day" }, ""); } catch (e) {}
  }
  function closeDay(fromPop) {
    if (state.dayIndex == null) return;
    state.dayIndex = null;
    $("dayView").hidden = true;
    document.body.style.overflow = "";
    if (!fromPop && history.state && history.state.view === "day") history.back();
  }

  // ---------- settings ----------
  function openSettings() {
    $("settings").hidden = false;
    document.body.style.overflow = "hidden";
    $("searchInput").value = "";
    $("searchMsg").textContent = "";
    $("searchMsg").classList.remove("err");
    $("searchResults").innerHTML = "";
    renderSaved();
    renderUnits();
    try { history.pushState({ view: "settings" }, ""); } catch (e) {}
    setTimeout(() => { try { $("searchInput").focus({ preventScroll: true }); } catch (e) {} }, 50);
  }
  function closeSettings(fromPop) {
    if ($("settings").hidden) return;
    $("settings").hidden = true;
    document.body.style.overflow = "";
    if (!fromPop && history.state && history.state.view === "settings") history.back();
  }

  function sameLoc(a, b) { return locKey(a) === locKey(b) || (a.zip && b.zip && a.zip === b.zip); }

  function renderSaved() {
    const box = $("savedList");
    const list = state.saved;
    if (!list.length) { box.innerHTML = '<div class="empty">No saved locations yet. Search a ZIP or city above to add one.</div>'; return; }
    box.innerHTML = list.map((l, n) => {
      const cur = sameLoc(l, state.location) && !state.isDefault;
      return '<div class="saved-item' + (cur ? " current" : "") + '">' +
        '<button class="pick" type="button" data-n="' + n + '"><span class="r-name">' + esc(l.name) + (l.admin ? ", " + esc(l.admin) : "") + '</span><span class="r-sub">' + esc([l.zip, l.country && l.country !== "US" ? l.country : ""].filter(Boolean).join(" · ") || " ") + "</span></button>" +
        (cur ? '<span class="check">Current</span>' : "") +
        '<button class="del" type="button" data-del="' + n + '" aria-label="Remove ' + esc(l.name) + '">✕</button></div>';
    }).join("");
  }
  function renderUnits() {
    document.querySelectorAll(".seg-btn").forEach((b) => b.setAttribute("aria-checked", b.dataset.units === state.units ? "true" : "false"));
  }

  let pendingResults = [];
  async function lookup(q) {
    const msg = $("searchMsg");
    msg.classList.remove("err");
    $("searchResults").innerHTML = "";
    pendingResults = [];
    q = q.trim();
    if (!q) { msg.textContent = "Enter a 5-digit ZIP code or a city name."; return; }
    msg.textContent = "Searching…";
    try {
      if (/^\d{5}$/.test(q)) {
        try {
          const z = await fetchJSON("https://api.zippopotam.us/us/" + q, 8000);
          const p = z.places && z.places[0];
          if (p) {
            pendingResults = [{ name: p["place name"], admin: p["state abbreviation"], zip: q, lat: parseFloat(p.latitude), lon: parseFloat(p.longitude), country: "US" }];
          }
        } catch (e) { /* fall through to geocoding */ }
        if (!pendingResults.length) {
          const g = await fetchJSON("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(q) + "&count=5&language=en&format=json", 8000);
          pendingResults = (g.results || []).map(geoToLoc);
          if (!pendingResults.length) { msg.textContent = "No location found for ZIP " + q + "."; msg.classList.add("err"); return; }
        }
      } else if (/^\d+$/.test(q)) {
        msg.textContent = "US ZIP codes are 5 digits."; msg.classList.add("err"); return;
      } else {
        const g = await fetchJSON("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(q) + "&count=6&language=en&format=json", 8000);
        pendingResults = (g.results || []).map(geoToLoc);
        if (!pendingResults.length) { msg.textContent = 'No places found for "' + q + '".'; msg.classList.add("err"); return; }
      }
    } catch (e) {
      msg.textContent = "Search failed — check your connection and try again."; msg.classList.add("err"); return;
    }
    msg.textContent = pendingResults.length === 1 ? "Found — tap to use this location:" : "Pick a location:";
    $("searchResults").innerHTML = pendingResults.map((l, n) =>
      '<div class="result"><button class="pick" type="button" data-r="' + n + '"><span class="r-name">' + esc(l.name) + (l.admin ? ", " + esc(l.admin) : "") + '</span><span class="r-sub">' +
      esc([l.zip, l.admin1Long, l.countryName].filter(Boolean).join(" · ")) + "</span></button></div>").join("");
  }
  function geoToLoc(r) {
    return {
      name: r.name,
      admin: r.country_code === "US" ? usStateAbbr(r.admin1) : (r.admin1 || ""),
      admin1Long: r.country_code === "US" ? "" : (r.admin1 || ""),
      zip: r.postcodes && r.postcodes.length && r.country_code === "US" ? "" : "",
      lat: r.latitude, lon: r.longitude,
      country: r.country_code || "",
      countryName: r.country_code === "US" ? "" : (r.country || ""),
    };
  }
  const US_STATES = { Alabama:"AL",Alaska:"AK",Arizona:"AZ",Arkansas:"AR",California:"CA",Colorado:"CO",Connecticut:"CT",Delaware:"DE","District of Columbia":"DC",Florida:"FL",Georgia:"GA",Hawaii:"HI",Idaho:"ID",Illinois:"IL",Indiana:"IN",Iowa:"IA",Kansas:"KS",Kentucky:"KY",Louisiana:"LA",Maine:"ME",Maryland:"MD",Massachusetts:"MA",Michigan:"MI",Minnesota:"MN",Mississippi:"MS",Missouri:"MO",Montana:"MT",Nebraska:"NE",Nevada:"NV","New Hampshire":"NH","New Jersey":"NJ","New Mexico":"NM","New York":"NY","North Carolina":"NC","North Dakota":"ND",Ohio:"OH",Oklahoma:"OK",Oregon:"OR",Pennsylvania:"PA","Rhode Island":"RI","South Carolina":"SC","South Dakota":"SD",Tennessee:"TN",Texas:"TX",Utah:"UT",Vermont:"VT",Virginia:"VA",Washington:"WA","West Virginia":"WV",Wisconsin:"WI",Wyoming:"WY","Puerto Rico":"PR" };
  function usStateAbbr(s) { return US_STATES[s] || s || ""; }

  function chooseLocation(l) {
    const clean = { name: l.name, admin: l.admin || "", zip: l.zip || "", lat: l.lat, lon: l.lon, country: l.country || "US" };
    state.location = clean;
    state.isDefault = false;
    save(STORE.location, clean);
    if (!state.saved.some((s) => sameLoc(s, clean))) { state.saved.unshift(clean); state.saved = state.saved.slice(0, 8); }
    save(STORE.saved, state.saved);
    // Use cached data for this location if we have it
    const c = load(STORE.cache, null);
    state.cache = c && c.key === locKey(clean) ? c : null;
    closeSettings();
    renderAll();
    window.scrollTo(0, 0);
    refresh("location");
  }

  // ---------- events ----------
  $("locBtn").addEventListener("click", openSettings);
  $("zipPill").addEventListener("click", (e) => {
    if (e.target && e.target.id === "zipPillDismiss") {
      save(STORE.pillDismissed, true);
      $("zipPill").hidden = true;
      return;
    }
    openSettings();
  });
  $("refreshBtn").addEventListener("click", () => refresh("manual"));
  $("settingsClose").addEventListener("click", () => closeSettings());
  $("searchForm").addEventListener("submit", (e) => { e.preventDefault(); lookup($("searchInput").value); });
  $("searchResults").addEventListener("click", (e) => {
    const b = e.target.closest("[data-r]"); if (!b) return;
    const l = pendingResults[+b.dataset.r]; if (l) chooseLocation(l);
  });
  $("savedList").addEventListener("click", (e) => {
    const del = e.target.closest("[data-del]");
    if (del) { state.saved.splice(+del.dataset.del, 1); save(STORE.saved, state.saved); renderSaved(); return; }
    const pick = e.target.closest("[data-n]");
    if (pick) chooseLocation(state.saved[+pick.dataset.n]);
  });
  document.querySelectorAll(".seg-btn").forEach((b) => b.addEventListener("click", () => {
    state.units = b.dataset.units; save(STORE.units, state.units); renderUnits(); renderAll();
  }));
  $("alerts").addEventListener("click", (e) => {
    const head = e.target.closest(".alert-head"); if (!head) return;
    const art = head.closest(".alert");
    const body = art.querySelector(".alert-body");
    const open = art.classList.toggle("open");
    body.hidden = !open;
    head.setAttribute("aria-expanded", open ? "true" : "false");
  });
  $("dayList").addEventListener("click", (e) => {
    const row = e.target.closest(".day-row"); if (!row) return;
    openDay(+row.dataset.day);
  });
  $("todayHoursBtn").addEventListener("click", () => { if (state.cache) openDay(0); });
  $("dayBack").addEventListener("click", () => closeDay());
  $("dayPrev").addEventListener("click", () => { if (state.dayIndex > 0) { state.dayIndex--; renderDayView(true); } });
  $("dayNext").addEventListener("click", () => { const fc = state.cache.forecast; if (state.dayIndex < fc.daily.time.length - 1) { state.dayIndex++; renderDayView(true); } });

  window.addEventListener("popstate", () => {
    if (!$("settings").hidden) closeSettings(true);
    else if (state.dayIndex != null) closeDay(true);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("settings").hidden) closeSettings();
    else if (state.dayIndex != null) closeDay();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    renderStatus();
    if (!state.cache || Date.now() - state.cache.fetchedAt > STALE_MS) refresh("visible");
  });
  window.addEventListener("online", () => refresh("online"));
  setInterval(renderStatus, 30000);

  // ---------- startup ----------
  (function init() {
    const c = load(STORE.cache, null);
    if (c && c.key === locKey(state.location) && c.forecast) state.cache = c; // instant cached startup
    renderAll();
    refresh("open");
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js").catch(() => {}); });
    }
  })();
})();
