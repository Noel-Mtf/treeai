'use strict';
/**
 * Időjárás (Open-Meteo, API kulcs nélkül) + a chatben megjelenő időjárás-kártya adatai.
 * Ha nincs internet, a hívó egyértelmű hibaüzenetet kap; a demó bemutatóhoz külön minta-kártya készül.
 */
const geo = require('./geo');

let fetchImpl = geo.fetchJson;
function _setFetch(fn) { fetchImpl = typeof fn === 'function' ? fn : geo.fetchJson; }

/* WMO időjárás-kódok → magyar leírás és emoji (nappal / éjszaka). */
const WMO = {
  0: ['Derült', '☀️', '🌙'], 1: ['Túlnyomóan derült', '🌤️', '🌙'], 2: ['Részben felhős', '⛅', '☁️'], 3: ['Borult', '☁️', '☁️'],
  45: ['Köd', '🌫️', '🌫️'], 48: ['Zúzmarás köd', '🌫️', '🌫️'],
  51: ['Szitáló eső', '🌦️', '🌧️'], 53: ['Gyenge szitálás', '🌦️', '🌧️'], 55: ['Erős szitálás', '🌧️', '🌧️'],
  56: ['Fagyos szitálás', '🌧️', '🌧️'], 57: ['Erős fagyos szitálás', '🌧️', '🌧️'],
  61: ['Gyenge eső', '🌦️', '🌧️'], 63: ['Eső', '🌧️', '🌧️'], 65: ['Erős eső', '🌧️', '🌧️'],
  66: ['Fagyos eső', '🌧️', '🌧️'], 67: ['Erős fagyos eső', '🌧️', '🌧️'],
  71: ['Gyenge havazás', '🌨️', '🌨️'], 73: ['Havazás', '🌨️', '🌨️'], 75: ['Erős havazás', '❄️', '❄️'], 77: ['Hószemcse', '🌨️', '🌨️'],
  80: ['Gyenge zápor', '🌦️', '🌧️'], 81: ['Zápor', '🌧️', '🌧️'], 82: ['Heves zápor', '⛈️', '⛈️'],
  85: ['Gyenge hózápor', '🌨️', '🌨️'], 86: ['Erős hózápor', '❄️', '❄️'],
  95: ['Zivatar', '⛈️', '⛈️'], 96: ['Zivatar jégesővel', '⛈️', '⛈️'], 99: ['Heves zivatar jégesővel', '⛈️', '⛈️']
};
function wmo(code, isDay = true) {
  const w = WMO[Number(code)] || ['Ismeretlen', '🌡️', '🌡️'];
  return { desc: w[0], emoji: isDay ? w[1] : w[2] };
}

const DAY_SHORT = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'];
const DAY_LONG = ['vasárnap', 'hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat'];
function dayShort(iso) { const d = new Date(`${iso}T12:00:00`); return DAY_SHORT[d.getDay()] || ''; }
function dayLong(iso) { const d = new Date(`${iso}T12:00:00`); return DAY_LONG[d.getDay()] || ''; }
function hhmm(iso) { const m = /T(\d{2}:\d{2})/.exec(String(iso || '')); return m ? m[1] : ''; }

/** Időjárás-előrejelzés koordinátákra. Visszaad: {ok:true, ...} vagy {ok:false, error}. */
async function forecast({ lat, lon, days = 5, place = null } = {}) {
  if (lat === null || lat === undefined || lon === null || lon === undefined) return { ok: false, error: 'Nincs megadva hely (koordináta).' };
  const d = Math.max(1, Math.min(7, Number(days) || 5));
  const params = new URLSearchParams({
    latitude: String(lat), longitude: String(lon),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day,precipitation,pressure_msl',
    hourly: 'temperature_2m,weather_code,precipitation_probability,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,wind_speed_10m_max',
    timezone: 'auto', forecast_days: String(d), wind_speed_unit: 'kmh'
  });
  let data;
  try { data = await fetchImpl(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, { timeout: 12000 }); } catch (err) {
    return { ok: false, error: `Nem értem el az időjárás-szolgáltatást (${(err && err.message) || err}). Ellenőrizd az internetkapcsolatot.` };
  }
  if (!data || !data.current) return { ok: false, error: 'Az időjárás-szolgáltatás üres választ adott.' };
  const cur = data.current; const isDay = cur.is_day !== 0;
  const curWmo = wmo(cur.weather_code, isDay);
  const out = {
    ok: true, source: 'Open-Meteo', demo: false, timezone: data.timezone || '',
    place: place || { label: `${lat}, ${lon}`, lat, lon },
    updatedAt: cur.time || new Date().toISOString(),
    current: {
      temp: Math.round(cur.temperature_2m), feels: Math.round(cur.apparent_temperature), humidity: Math.round(cur.relative_humidity_2m),
      wind: Math.round(cur.wind_speed_10m), windDir: null, code: cur.weather_code, desc: curWmo.desc, emoji: curWmo.emoji, isDay,
      precip: Math.round((cur.precipitation || 0) * 10) / 10, pressure: cur.pressure_msl ? Math.round(cur.pressure_msl) : null
    },
    hourly: [], daily: [], air: null
  };
  const H = data.hourly || {};
  if (Array.isArray(H.time)) {
    // a mostani órától a következő 12 óra
    let start = H.time.findIndex((t) => String(t).slice(0, 13) >= String(cur.time || '').slice(0, 13));
    if (start < 0) start = 0;
    for (let i = start; i < Math.min(H.time.length, start + 12); i++) {
      const code = H.weather_code ? H.weather_code[i] : null;
      const day = H.is_day ? H.is_day[i] !== 0 : true;
      const w = wmo(code, day);
      out.hourly.push({ time: hhmm(H.time[i]), temp: Math.round(H.temperature_2m[i]), code, emoji: w.emoji, desc: w.desc, pop: H.precipitation_probability ? Math.round(H.precipitation_probability[i] || 0) : null });
    }
  }
  const D = data.daily || {};
  if (Array.isArray(D.time)) {
    for (let i = 0; i < D.time.length; i++) {
      const w = wmo(D.weather_code[i], true);
      out.daily.push({
        date: D.time[i], short: dayShort(D.time[i]), long: dayLong(D.time[i]), code: D.weather_code[i], emoji: w.emoji, desc: w.desc,
        min: Math.round(D.temperature_2m_min[i]), max: Math.round(D.temperature_2m_max[i]),
        pop: D.precipitation_probability_max ? Math.round(D.precipitation_probability_max[i] || 0) : null,
        windMax: D.wind_speed_10m_max ? Math.round(D.wind_speed_10m_max[i]) : null,
        sunrise: D.sunrise ? hhmm(D.sunrise[i]) : '', sunset: D.sunset ? hhmm(D.sunset[i]) : ''
      });
    }
  }
  // levegőminőség és UV (opcionális, külön végpont; hiba esetén a kártya nélküle is szép)
  try {
    const a = await fetchImpl(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=pm2_5,european_aqi,uv_index`, { timeout: 8000 });
    if (a && a.current) out.air = { aqi: a.current.european_aqi !== undefined ? Math.round(a.current.european_aqi) : null, pm25: a.current.pm2_5 !== undefined ? Math.round(a.current.pm2_5 * 10) / 10 : null, uv: a.current.uv_index !== undefined ? Math.round(a.current.uv_index * 10) / 10 : null };
  } catch (_) { /* nincs levegőadat */ }
  return out;
}

function aqiLabel(aqi) {
  const v = Number(aqi);
  if (!Number.isFinite(v)) return '';
  if (v <= 20) return 'kiváló'; if (v <= 40) return 'jó'; if (v <= 60) return 'megfelelő'; if (v <= 80) return 'rosszabb'; if (v <= 100) return 'rossz'; return 'nagyon rossz';
}

/** A kártya adatstruktúrája (a felület ezt rajzolja ki). */
function cardFromForecast(fc, { sourceLabel = '' } = {}) {
  const d0 = (fc.daily && fc.daily[0]) || {};
  return {
    type: 'weather',
    place: { label: (fc.place && fc.place.label) || '', lat: fc.place && fc.place.lat, lon: fc.place && fc.place.lon, source: sourceLabel || (fc.place && fc.place.sourceLabel) || '' },
    updatedAt: fc.updatedAt || new Date().toISOString(),
    current: fc.current, today: { min: d0.min, max: d0.max, pop: d0.pop, sunrise: d0.sunrise, sunset: d0.sunset, windMax: d0.windMax },
    hourly: fc.hourly || [], daily: (fc.daily || []).slice(0, 5), air: fc.air || null, airLabel: fc.air ? aqiLabel(fc.air.aqi) : '',
    demo: !!fc.demo, source: fc.source || 'Open-Meteo'
  };
}

/** Emberi összefoglaló a modellnek és a demó válasznak. */
function summary(fc) {
  const c = fc.current; const d = fc.daily || [];
  const lines = [];
  lines.push(`Hely: ${(fc.place && fc.place.label) || '?'}${fc.place && fc.place.sourceLabel ? ` (${fc.place.sourceLabel})` : ''}`);
  lines.push(`Most (${hhmm(fc.updatedAt) || ''}): ${c.temp} °C, érzi: ${c.feels} °C, ${c.desc} ${c.emoji}, páratartalom ${c.humidity}%, szél ${c.wind} km/h, csapadék ${c.precip} mm${fc.air ? `, levegő: ${fc.air.aqi} (${aqiLabel(fc.air.aqi)})` : ''}${fc.air && fc.air.uv !== null && fc.air.uv !== undefined ? `, UV ${fc.air.uv}` : ''}`);
  if (d.length) {
    lines.push('Napi előrejelzés:');
    d.forEach((x, i) => lines.push(`- ${i === 0 ? 'ma' : x.long}: ${x.min}…${x.max} °C, ${x.desc}, csapadék ${x.pop === null ? '?' : x.pop}%${x.sunrise ? `, napkelte ${x.sunrise}, napnyugta ${x.sunset}` : ''}`));
  }
  if (fc.hourly && fc.hourly.length) lines.push('Következő órák: ' + fc.hourly.slice(0, 6).map((h) => `${h.time} ${h.temp}° ${h.pop === null ? '' : h.pop + '%'}`).join(', '));
  if (fc.demo) lines.push('FIGYELEM: ez minta adat (a demó bemutatóhoz), nem valós mérés.');
  return lines.join('\n');
}

/** Minta időjárás (offline bemutatóhoz és teszthez): ugyanaz a szerkezet, demo: true jelöléssel. */
function sample({ place = { label: 'Budapest, Magyarország', lat: 47.5, lon: 19.05 }, now = new Date() } = {}) {
  const codes = [51, 3, 1, 0, 2];
  const daily = []; const hourly = [];
  for (let i = 0; i < 5; i++) {
    const dt = new Date(now.getTime() + i * 86400000); const iso = dt.toISOString().slice(0, 10); const w = wmo(codes[i], true);
    daily.push({ date: iso, short: dayShort(iso), long: dayLong(iso), code: codes[i], emoji: w.emoji, desc: w.desc, min: 1 + i, max: 6 + i, pop: [55, 30, 10, 5, 15][i], windMax: 14 + i, sunrise: '07:30', sunset: '16:02' });
  }
  for (let i = 0; i < 12; i++) {
    const dt = new Date(now.getTime() + i * 3600000); const w = wmo(i < 4 ? 51 : 3, dt.getHours() > 7 && dt.getHours() < 16);
    hourly.push({ time: `${String(dt.getHours()).padStart(2, '0')}:00`, temp: 4 + (i % 3), code: i < 4 ? 51 : 3, emoji: w.emoji, desc: w.desc, pop: i < 4 ? 55 : 25 });
  }
  const cw = wmo(51, true);
  return {
    ok: true, source: 'Open-Meteo (minta)', demo: true, timezone: 'Europe/Budapest', place: { ...place, sourceLabel: 'minta hely' },
    updatedAt: now.toISOString(),
    current: { temp: 5, feels: 2, humidity: 84, wind: 12, windDir: null, code: 51, desc: cw.desc, emoji: cw.emoji, isDay: true, precip: 0.1, pressure: 1013 },
    hourly, daily, air: { aqi: 33, pm25: 9.1, uv: 0.1 }
  };
}

module.exports = { forecast, wmo, cardFromForecast, summary, sample, aqiLabel, hhmm, _setFetch };
