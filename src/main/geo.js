'use strict';
/**
 * Földrajzi szolgáltatások – mind kulcs nélküli, nyílt végpontokkal:
 *  - hely keresése névből: Open-Meteo geocoding
 *  - hely meghatározása hálózati címből (város szint): ipwho.is
 *  - pontos helyzet Windowson: Windows.Devices.Geolocation (rendszer helyszolgáltatás)
 *  - visszakeresés koordinátából: BigDataCloud reverse geocode
 *  - útvonal: OSRM (közösségi szerver), valamint Google Maps útvonallink
 * Minden függvény hálózati hibánál null-t / üres eredményt ad, sosem dob, hogy a hívó tudjon tartalékra váltani.
 */
const os = require('os');
const { execFile } = require('child_process');

let fetchImpl = (url, opts) => fetch(url, opts);
function _setFetch(fn) { fetchImpl = typeof fn === 'function' ? fn : ((url, opts) => fetch(url, opts)); }

async function fetchJson(url, { timeout = 12000, headers = {} } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'TreeAI/0.2 (desktop)', ...headers }, signal: ctl.signal });
    if (!res || !res.ok) throw new Error(`HTTP ${res && res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const round = (v, d = 4) => (v === null || v === undefined ? null : Number(Number(v).toFixed(d)));

/** Helynév keresése (Open-Meteo geocoding). Tömb, lehet üres. */
async function geocode(name, { count = 5, lang = 'hu' } = {}) {
  const q = String(name || '').trim();
  if (q.length < 2) return [];
  try {
    const data = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=${count}&language=${lang}&format=json`);
    return (data && Array.isArray(data.results) ? data.results : []).map((r) => ({
      name: r.name, lat: round(r.latitude), lon: round(r.longitude), country: r.country || '', countryCode: r.country_code || '',
      admin1: r.admin1 || '', timezone: r.timezone || '', population: r.population || 0
    }));
  } catch (_) { return []; }
}

/** Visszakeresés: mi van a koordinátán (BigDataCloud, kulcs nélkül). */
async function reverse(lat, lon) {
  try {
    const d = await fetchJson(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&localityLanguage=hu`, { timeout: 10000 });
    const city = d.city || d.locality || d.principalSubdivision || '';
    const country = d.countryName || '';
    const parts = [city, country].filter(Boolean);
    return { label: parts.join(', '), city, country, region: d.principalSubdivision || '' };
  } catch (_) { return null; }
}

/** Hálózati hely (város szintű, kb. 5–50 km). */
async function ipLocate() {
  try {
    const d = await fetchJson('https://ipwho.is/', { timeout: 10000 });
    if (!d || d.success === false) return null;
    const label = [d.city, d.country].filter(Boolean).join(', ');
    return { ok: true, lat: round(d.latitude), lon: round(d.longitude), label, city: d.city || '', region: d.region || '', country: d.country || '', timezone: d.timezone && d.timezone.id ? d.timezone.id : '', accuracy: 'city', source: 'ip' };
  } catch (_) { return null; }
}

function runPowerShell(script, timeout = 15000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(null); return; }
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        if (err) { resolve(null); return; }
        resolve(String(stdout || '').trim());
      });
    } catch (_) { resolve(null); }
  });
}

/** Pontos helyzet Windowson a rendszer helyszolgáltatásán át (Windows.Devices.Geolocation). */
async function gpsLocate() {
  if (process.platform !== 'win32') return { ok: false, error: 'GPS-helyzet csak Windowson érhető el.' };
  const script = [
    "$ErrorActionPreference='Stop'",
    '[void][Windows.Devices.Geolocation.Geolocator,Windows.Devices.Geolocation,ContentType=WindowsRuntime]',
    '$loc = New-Object Windows.Devices.Geolocation.Geolocator',
    '$loc.DesiredAccuracy = [Windows.Devices.Geolocation.PositionAccuracy]::High',
    '$op = $loc.GetGeopositionAsync()',
    "$m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
    '$task = $m.MakeGenericMethod([Windows.Devices.Geolocation.Geoposition]).Invoke($null, @($op))',
    'if (-not $task.Wait(9000)) { Write-Output "TIMEOUT"; exit 0 }',
    '$c = $task.Result.Coordinate',
    'Write-Output ("{0}|{1}|{2}" -f $c.Point.Position.Latitude, $c.Point.Position.Longitude, $c.Accuracy)'
  ].join('; ');
  const out = await runPowerShell(script);
  if (!out || out === 'TIMEOUT') return { ok: false, error: 'A Windows helyszolgáltatása nem adott pozíciót (ki van kapcsolva, vagy az asztali appok számára nem engedélyezett).' };
  const m = /^(-?\d+(?:[.,]\d+)?)\|(-?\d+(?:[.,]\d+)?)\|(\d+(?:[.,]\d+)?)/.exec(out);
  if (!m) return { ok: false, error: 'A helyszolgáltatás válasza nem értelmezhető.' };
  return { ok: true, lat: round(Number(m[1].replace(',', '.'))), lon: round(Number(m[2].replace(',', '.'))), accuracyM: Math.round(Number(m[3].replace(',', '.'))) || null, source: 'gps' };
}

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat); const dLon = toRad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

const OSRM_PROFILE = { driving: 'driving', walking: 'foot', cycling: 'bike', transit: 'driving' };
const MODE_LABEL = { driving: 'autóval', walking: 'gyalog', cycling: 'kerékpárral', transit: 'tömegközlekedéssel' };

/** Útvonal két koordináta között. Visszaad: {ok, distanceKm, durationMin, mode, approx}. */
async function route({ from, to, mode = 'driving' }) {
  const m = MODE_LABEL[mode] ? mode : 'driving';
  const profile = OSRM_PROFILE[m] || 'driving';
  try {
    const url = `https://router.project-osrm.org/route/v1/${profile}/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false&alternatives=false`;
    const d = await fetchJson(url, { timeout: 15000 });
    const r = d && Array.isArray(d.routes) && d.routes[0];
    if (r && r.distance) {
      return { ok: true, mode: m, distanceKm: Math.round(r.distance / 100) / 10, durationMin: Math.round((r.duration || 0) / 60), approx: false };
    }
  } catch (_) { /* tartalék lentebb */ }
  const km = haversineKm(from, to);
  const speed = m === 'walking' ? 4.8 : m === 'cycling' ? 15 : m === 'transit' ? 32 : 62;
  return { ok: true, mode: m, distanceKm: Math.round(km * 1.28 * 10) / 10, durationMin: Math.round(((km * 1.28) / speed) * 60), approx: true };
}

/** Google Maps útvonallink (nem kell hozzá API kulcs). */
function mapsUrl({ from = null, to = null, mode = 'driving' } = {}) {
  const travel = { driving: 'driving', walking: 'walking', cycling: 'bicycling', transit: 'transit' }[mode] || 'driving';
  const p = new URLSearchParams({ api: '1', destination: to ? `${to.lat},${to.lon}` : '', travelmode: travel });
  if (from && from.lat !== undefined) p.set('origin', `${from.lat},${from.lon}`);
  return `https://www.google.com/maps/dir/?${p.toString()}`;
}

module.exports = { fetchJson, geocode, reverse, ipLocate, gpsLocate, route, mapsUrl, haversineKm, MODE_LABEL, _setFetch };
