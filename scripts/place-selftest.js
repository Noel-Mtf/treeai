'use strict';
/*
 * Hely / időjárás / útvonal / árfolyam önteszt – hálózat nélkül, utánzat fetch-csel.
 * Lefedi: geo (geocode, reverse, ipLocate, gpsLocate, route + tartalék, mapsUrl),
 * weather (WMO magyar, előrejelzés-feldolgozás, kártya-adat, összefoglaló, minta adat, hiba),
 * rates (árfolyam + idősor, diagram-spec, Markdown táblázat, összefoglaló, hibák),
 * place (engedélykérés, tartós engedélyezés, mód, kézi hely, detektálás, törlés).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-place-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');

const config = require('../src/main/config');
const store = require('../src/main/store');
const geo = require('../src/main/geo');
const weather = require('../src/main/weather');
const rates = require('../src/main/rates');
const place = require('../src/main/place');

config.initPaths(path.join(tmp, 'userData'));
store.initStore();

/* ------------------------------ utánzat hálózat ------------------------------ */
const flags = { failForecast: false, failAir: false, failOsrm: false, failIp: false, failFx: false };
let calls = 0;

function forecastJson() {
  const hours = []; for (let i = 0; i < 36; i++) hours.push(`2026-12-${28 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
  const days = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
  return {
    timezone: 'Europe/Budapest',
    current: { time: '2026-12-28T15:00', temperature_2m: 3.6, apparent_temperature: 1.2, relative_humidity_2m: 81, wind_speed_10m: 9.4, weather_code: 3, is_day: 1, precipitation: 0.24, pressure_msl: 1017.6 },
    hourly: {
      time: hours,
      temperature_2m: hours.map((_, i) => 3 + (i % 4)),
      weather_code: hours.map((_, i) => ((i % 24) < 4 ? 3 : (i % 24) < 10 ? 61 : 0)),
      precipitation_probability: hours.map((_, i) => ((i % 24) < 4 ? 10 : 55)),
      is_day: hours.map((_, i) => (i % 24 >= 7 && i % 24 <= 15 ? 1 : 0))
    },
    daily: {
      time: days,
      weather_code: [3, 61, 0, 2, 71],
      temperature_2m_max: [5.4, 7.2, 4.1, 3.3, 0.4],
      temperature_2m_min: [-1.2, 1.8, -2.4, -3.0, -5.6],
      precipitation_probability_max: [20, 80, 5, 15, 70],
      wind_speed_10m_max: [14.2, 22.6, 9.1, 12.4, 18.9],
      sunrise: days.map(() => '2026-12-28T07:31'),
      sunset: days.map(() => '2026-12-28T16:02')
    }
  };
}

function fakeFetch(url) {
  calls++;
  try { const data = fakeData(url); return Promise.resolve({ ok: true, status: 200, json: async () => data }); } catch (err) { return Promise.reject(err); }
}
function fakeData(url) {
  const u = String(url);
  if (u.includes('geocoding-api.open-meteo.com')) {
    const q = decodeURIComponent((/name=([^&]+)/.exec(u) || [])[1] || '').toLowerCase();
    if (q.startsWith('budapest')) return { results: [{ name: 'Budapest', latitude: 47.4979, longitude: 19.0402, country: 'Magyarország', country_code: 'HU', admin1: 'Budapest', timezone: 'Europe/Budapest', population: 1741041 }] };
    if (q.startsWith('bécs') || q.startsWith('becs') || q.startsWith('vienna')) return { results: [
      { name: 'Bécs', latitude: 48.20849, longitude: 16.37208, country: 'Ausztria', country_code: 'AT', admin1: 'Bécs', timezone: 'Europe/Vienna', population: 1691468 },
      { name: 'Bécsújhely', latitude: 47.80496, longitude: 16.23196, country: 'Ausztria', country_code: 'AT', admin1: 'Alsó-Ausztria', timezone: 'Europe/Vienna', population: 42473 }
    ] };
    return { generationtime_ms: 0.2 };
  }
  if (u.includes('ipwho.is')) {
    if (flags.failIp) throw new Error('hálózati hiba (ipwho.is teszt)');
    return { success: true, city: 'Budapest', country: 'Magyarország', region: 'Budapest', latitude: 47.4983459, longitude: 19.0404484, timezone: { id: 'Europe/Budapest' } };
  }
  if (u.includes('bigdatacloud.net')) return { city: 'Budapest', countryName: 'Magyarország', principalSubdivision: 'Budapest' };
  if (u.includes('router.project-osrm.org')) {
    if (flags.failOsrm) throw new Error('OSRM nem elérhető (teszt)');
    assert.ok(/\/route\/v1\/driving\/19\.0402,47\.4979;16\.37208,48\.20849\?/.test(u), 'OSRM URL (lon,lat sorrend): ' + u);
    return { code: 'Ok', routes: [{ distance: 243512.4, duration: 9180.5 }] };
  }
  if (u.includes('api.open-meteo.com/v1/forecast')) {
    if (flags.failForecast) throw new Error('nincs internet (teszt)');
    assert.ok(/latitude=47\.4979/.test(u) && /wind_speed_unit=kmh/.test(u) && /forecast_days=\d+/.test(u), 'előrejelzés URL: ' + u);
    const j = forecastJson();
    const n = Number((/forecast_days=(\d+)/.exec(u) || [])[1] || 5);
    for (const k of Object.keys(j.daily)) if (Array.isArray(j.daily[k])) j.daily[k] = j.daily[k].slice(0, n);
    return j;
  }
  if (u.includes('air-quality-api.open-meteo.com')) {
    if (flags.failAir) throw new Error('nincs levegőadat (teszt)');
    return { current: { european_aqi: 42.4, pm2_5: 12.34, uv_index: 1.64 } };
  }
  if (u.includes('api.frankfurter.dev/v1/latest')) {
    if (flags.failFx) throw new Error('nincs frankfurter (teszt)');
    assert.ok(/base=EUR&symbols=HUF,USD/.test(u), 'árfolyam URL: ' + u);
    return { amount: 1, base: 'EUR', date: '2026-12-24', rates: { HUF: 365.58, USD: 1.0695 } };
  }
  if (u.includes('api.frankfurter.dev/v1/')) {
    return { base: 'EUR', start_date: '2026-12-10', end_date: '2026-12-24', rates: { '2026-12-10': { HUF: 360.0, USD: 1.06 }, '2026-12-18': { HUF: 363.2, USD: 1.065 }, '2026-12-24': { HUF: 365.58, USD: 1.0695 } } };
  }
  throw new Error('váratlan URL a tesztben: ' + u);
}

// a geo.fetchJson nyers választ vár; a weather és a rates közvetlenül a feldolgozott JSON-t kapja
async function fakeJsonFetch(url) { calls++; return fakeData(url); }
geo._setFetch(fakeFetch);
weather._setFetch(fakeJsonFetch);
rates._setFetch(fakeJsonFetch);

(async () => {
  /* 1) WMO-kódok magyarul, nappal/éjszaka */
  assert.deepStrictEqual(weather.wmo(0, true), { desc: 'Derült', emoji: '☀️' });
  assert.deepStrictEqual(weather.wmo(0, false), { desc: 'Derült', emoji: '🌙' });
  assert.strictEqual(weather.wmo(95).desc, 'Zivatar');
  assert.strictEqual(weather.wmo(71).desc, 'Gyenge havazás');
  assert.strictEqual(weather.wmo(12345).desc, 'Ismeretlen');
  assert.strictEqual(weather.aqiLabel(15), 'kiváló'); assert.strictEqual(weather.aqiLabel(42), 'megfelelő'); assert.strictEqual(weather.aqiLabel(120), 'nagyon rossz');
  console.log('OK WMO magyar leírások és levegőminőség-címkék');

  /* 2) Helykeresés, visszakeresés, hálózati hely */
  const bp = await geo.geocode('Budapest');
  assert.strictEqual(bp.length, 1); assert.strictEqual(bp[0].lat, 47.4979); assert.strictEqual(bp[0].country, 'Magyarország'); assert.strictEqual(bp[0].timezone, 'Europe/Budapest');
  assert.deepStrictEqual(await geo.geocode('x'), [], '1 betűs keresés: üres');
  assert.deepStrictEqual(await geo.geocode('Ismeretlenhely'), [], 'nincs találat: üres tömb');
  const rev = await geo.reverse(47.4979, 19.0402);
  assert.strictEqual(rev.label, 'Budapest, Magyarország');
  const ip = await geo.ipLocate();
  assert.strictEqual(ip.ok, true); assert.strictEqual(ip.label, 'Budapest, Magyarország'); assert.strictEqual(ip.accuracy, 'city'); assert.strictEqual(ip.lat, 47.4983);
  const gps = await geo.gpsLocate();
  assert.strictEqual(gps.ok, false);
  if (process.platform !== 'win32') assert.ok(/csak Windowson/.test(gps.error), 'nem Windowson: érthető üzenet');
  console.log('OK geokódolás, visszakeresés, hálózati hely, GPS-üzenet');

  /* 3) Időjárás-előrejelzés feldolgozása + kártya + összefoglaló */
  const fc = await weather.forecast({ lat: 47.4979, lon: 19.0402, days: 3, place: { label: 'Budapest, Magyarország', lat: 47.4979, lon: 19.0402, source: 'manual' } });
  assert.strictEqual(fc.ok, true); assert.strictEqual(fc.demo, false); assert.strictEqual(fc.source, 'Open-Meteo');
  assert.strictEqual(fc.current.temp, 4); assert.strictEqual(fc.current.feels, 1); assert.strictEqual(fc.current.humidity, 81); assert.strictEqual(fc.current.wind, 9);
  assert.strictEqual(fc.current.desc, 'Borult'); assert.strictEqual(fc.current.emoji, '☁️'); assert.strictEqual(fc.current.precip, 0.2); assert.strictEqual(fc.current.pressure, 1018);
  assert.strictEqual(fc.hourly.length, 12, '12 órás előrejelzés');
  assert.strictEqual(fc.hourly[0].time, '15:00', 'a mostani órától indul'); assert.strictEqual(fc.hourly[0].pop, 55); assert.strictEqual(fc.hourly[0].temp, 6); assert.strictEqual(fc.hourly[0].desc, 'Derült'); assert.strictEqual(fc.hourly[0].emoji, '☀️');
  assert.strictEqual(fc.daily.length, 3); assert.strictEqual(fc.daily[0].min, -1); assert.strictEqual(fc.daily[0].max, 5); assert.strictEqual(fc.daily[0].short, 'H');
  assert.strictEqual(fc.daily[0].sunrise, '07:31'); assert.strictEqual(fc.daily[1].desc, 'Gyenge eső'); assert.strictEqual(fc.daily[2].emoji, '☀️');
  assert.deepStrictEqual(fc.air, { aqi: 42, pm25: 12.3, uv: 1.6 });
  const card = weather.cardFromForecast(fc, { sourceLabel: 'beállított hely' });
  assert.strictEqual(card.type, 'weather'); assert.strictEqual(card.place.label, 'Budapest, Magyarország'); assert.strictEqual(card.place.source, 'beállított hely');
  assert.strictEqual(card.demo, false); assert.strictEqual(card.source, 'Open-Meteo'); assert.strictEqual(card.airLabel, 'megfelelő');
  assert.strictEqual(card.today.max, 5); assert.strictEqual(card.today.min, -1); assert.strictEqual(card.today.pop, 20); assert.strictEqual(card.today.windMax, 14);
  assert.ok(card.hourly.length === 12 && card.daily.length === 3 && card.updatedAt === '2026-12-28T15:00');
  fc.place.sourceLabel = 'beállított hely';
  const sum = weather.summary(fc);
  assert.ok(sum.includes('Hely: Budapest, Magyarország (beállított hely)') && sum.includes('Most (15:00): 4 °C') && sum.includes('Borult') && sum.includes('levegő: 42 (megfelelő)') && sum.includes('UV 1.6'), 'összefoglaló: ' + sum);
  assert.ok(!/minta adat/i.test(sum), 'valós adatnál nincs minta-figyelmeztetés');
  console.log('OK időjárás: előrejelzés, kártya-adat, összefoglaló');

  /* 4) Időjárás hiba és levegőadat nélkül; minta adat */
  flags.failAir = true;
  const fcNoAir = await weather.forecast({ lat: 47.4979, lon: 19.0402, days: 5 });
  assert.strictEqual(fcNoAir.ok, true); assert.strictEqual(fcNoAir.air, null, 'levegőadat hibánál a kártya nélküle is kész');
  flags.failAir = false;
  flags.failForecast = true;
  const fcErr = await weather.forecast({ lat: 47.4979, lon: 19.0402 });
  assert.strictEqual(fcErr.ok, false); assert.ok(/Nem értem el az időjárás-szolgáltatást/.test(fcErr.error), fcErr.error);
  flags.failForecast = false;
  assert.strictEqual((await weather.forecast({})).ok, false, 'koordináta nélkül hiba');
  const sample = weather.sample({ now: new Date('2026-12-28T15:00:00') });
  assert.strictEqual(sample.demo, true); assert.strictEqual(sample.daily.length, 5); assert.strictEqual(sample.hourly.length, 12);
  const sc = weather.cardFromForecast(sample);
  assert.strictEqual(sc.demo, true); assert.strictEqual(sc.daily.length, 5); assert.ok(sc.current && sc.current.temp !== undefined && sc.current.emoji);
  assert.ok(/minta adat/i.test(weather.summary(sample)), 'a minta összefoglaló jelzi, hogy minta');
  console.log('OK időjárás: hibaüzenet, levegőadat nélküli eset, minta adat (demo: true)');

  /* 5) Árfolyamok: napi + idősor, diagram, táblázat, összefoglaló */
  const fx = await rates.fx({ base: 'EUR', symbols: ['HUF', 'USD'], days: 14 });
  assert.strictEqual(fx.ok, true); assert.strictEqual(fx.date, '2026-12-24'); assert.strictEqual(fx.rates.HUF, 365.58); assert.strictEqual(fx.rates.USD, 1.0695);
  assert.deepStrictEqual(fx.series.dates, ['2026-12-10', '2026-12-18', '2026-12-24']);
  assert.deepStrictEqual(fx.series.values.HUF, [360.0, 363.2, 365.58]);
  assert.strictEqual(fx.change.HUF.pct, 1.55, 'HUF változás %'); assert.strictEqual(fx.change.USD.pct, 0.9);
  const spec = rates.chartSpec(fx);
  assert.strictEqual(spec.type, 'line'); assert.strictEqual(spec.title, 'EUR árfolyam (HUF, USD)'); assert.deepStrictEqual(spec.labels, ['12.10.', '12.18.', '12.24.']);
  assert.strictEqual(spec.series[0].name, 'HUF (magyar forint)'); assert.deepStrictEqual(spec.series[0].values, [360.0, 363.2, 365.58]); assert.strictEqual(spec.yUnit, '1 EUR =');
  const md = rates.markdownTable(fx);
  assert.ok(md.includes('| Átváltás | Célpénznem | Árfolyam | Változás az időszakban |') && md.includes('| 1 EUR | 🇭🇺 HUF | 365.58 | +1.55% |') && md.includes('| 1 EUR | 🇺🇸 USD | 1.0695 | +0.9% |'), md);
  const rsum = rates.summary(fx);
  assert.ok(rsum.includes('1 EUR = 365.58 HUF (magyar forint), változás: +1.55%'), rsum);
  assert.strictEqual(rates.fmtRate(1.0695, 'USD'), '1.0695'); assert.strictEqual(rates.fmtRate(0.01234, 'GBP'), '0.01234');
  const badBase = await rates.fx({ base: 'XYZ', symbols: ['HUF'] });
  assert.strictEqual(badBase.ok, false); assert.ok(/Nem támogatott alappénznem/.test(badBase.error));
  const badSym = await rates.fx({ base: 'EUR', symbols: ['EUR', 'XXX'] });
  assert.strictEqual(badSym.ok, false); assert.ok(/legalább egy érvényes/.test(badSym.error));
  flags.failFx = true;
  const fxErr = await rates.fx({ base: 'EUR', symbols: ['HUF'] });
  assert.strictEqual(fxErr.ok, false); assert.ok(/Nem értem el az árfolyam-szolgáltatást/.test(fxErr.error));
  flags.failFx = false;
  console.log('OK árfolyamok: napi + idősor, diagram-spec, Markdown táblázat, összefoglaló, hibák');

  /* 6) Útvonal: OSRM és légvonalas tartalék, Google Maps link */
  const from = { label: 'Budapest, Magyarország', lat: 47.4979, lon: 19.0402 };
  const to = { label: 'Bécs, Ausztria', lat: 48.20849, lon: 16.37208 };
  const r1 = await geo.route({ from, to, mode: 'driving' });
  assert.deepStrictEqual(r1, { ok: true, mode: 'driving', distanceKm: 243.5, durationMin: 153, approx: false });
  flags.failOsrm = true;
  const r2 = await geo.route({ from, to, mode: 'driving' });
  assert.strictEqual(r2.ok, true); assert.strictEqual(r2.approx, true, 'OSRM hiba → légvonalas becslés');
  const straight = geo.haversineKm(from, to);
  assert.ok(Math.abs(straight - 214) < 10, 'légvonal Budapest–Bécs ~214 km: ' + straight);
  assert.ok(Math.abs(r2.distanceKm - Math.round(straight * 1.28 * 10) / 10) < 0.01 && r2.durationMin > 150 && r2.durationMin < 330, 'becsült értékek: ' + JSON.stringify(r2));
  const rWalk = await geo.route({ from, to, mode: 'walking' });
  assert.ok(rWalk.durationMin > r2.durationMin, 'gyalog lassabb, mint autóval');
  flags.failOsrm = false;
  const url = geo.mapsUrl({ from, to, mode: 'driving' });
  assert.ok(url.startsWith('https://www.google.com/maps/dir/?') && url.includes('origin=47.4979%2C19.0402') && url.includes('destination=48.20849%2C16.37208') && url.includes('travelmode=driving') && url.includes('api=1'), url);
  assert.ok(geo.mapsUrl({ to, mode: 'cycling' }).includes('travelmode=bicycling'));
  assert.strictEqual(geo.MODE_LABEL.transit, 'tömegközlekedéssel');
  console.log('OK útvonal: OSRM, tartalék becslés, Google Maps link');

  /* 7) Helyadat: engedélykérés, tartós engedélyezés, mód, kézi hely, törlés */
  const reqs = []; let approvalResult = { approved: false };
  const placeEvents = [];
  place.init({ requestApproval: async (req) => { reqs.push(req); return approvalResult; }, emit: (ch, p) => placeEvents.push({ ch, p }) });
  const st0 = place.publicState();
  assert.strictEqual(st0.enabled, false); assert.strictEqual(st0.mode, 'ask'); assert.strictEqual(st0.place, null);
  assert.ok(st0.providers.weather.includes('Open-Meteo') && st0.providers.route.includes('Google Maps'), 'szolgáltatók listája');

  // 7a) elutasítás → hiba, az engedély nem kapcsol be
  const denied = await place.resolveForAgent({ agentId: 'bit', agentName: 'Bit', reason: 'időjárás' });
  assert.strictEqual(denied.ok, false); assert.ok(/nem engedélyezte/.test(denied.error));
  assert.strictEqual(reqs.length, 1);
  assert.strictEqual(reqs[0].kind, 'location'); assert.strictEqual(reqs[0].title, 'Helyadat-hozzáférés'); assert.strictEqual(reqs[0].allowRememberLocation, true);
  assert.ok(reqs[0].detail.includes('Bit a helyzetedet kéri: időjárás'), reqs[0].detail);
  assert.strictEqual(place.cfg().enabled, false);

  // 7b) engedélyezés „tartósan” nélkül → megkapja a helyet (Windows nélkül hálózati hely), de nem lesz tartós
  approvalResult = { approved: true };
  const once = await place.resolveForAgent({ agentId: 'bit', agentName: 'Bit' });
  assert.strictEqual(once.ok, true); assert.strictEqual(once.place.source, 'ip'); assert.strictEqual(once.place.label, 'Budapest, Magyarország');
  assert.strictEqual(once.place.sourceLabel, 'hálózati hely (város szint)');
  assert.strictEqual(place.cfg().enabled, false, 'tartós jelölés nélkül nem kapcsol be');
  assert.strictEqual(place.publicState().place.label, 'Budapest, Magyarország', 'a megtalált hely elmentve');

  // 7c) engedélyezés „tartósan” → enabled, legközelebb már nem kérdez
  approvalResult = { approved: true, rememberLocation: true };
  const second = await place.resolveForAgent({ agentId: 'byte', agentName: 'Byte' });
  assert.strictEqual(second.ok, true); assert.strictEqual(place.cfg().enabled, true); assert.ok(place.cfg().grantedAt);
  assert.strictEqual(reqs.length, 3);
  const third = await place.resolveForAgent({ agentId: 'bit', agentName: 'Bit' });
  assert.strictEqual(third.ok, true); assert.strictEqual(reqs.length, 3, 'engedélyezve már nem kérdez');
  assert.ok(placeEvents.some((e) => e.ch === 'place:changed'), 'állapotváltozás esemény');

  // 7d) mód váltás
  assert.strictEqual((await place.setMode('auto')).mode, 'auto');
  assert.strictEqual(place.publicState().mode, 'auto');
  assert.strictEqual((await place.setMode('valami')).mode, 'ask', 'ismeretlen mód → ask');

  // 7e) kézi hely: keresés, találat, további találatok; hibás bemenet
  assert.strictEqual((await place.setManual('')).ok, false);
  assert.strictEqual((await place.setManual('a')).ok, false);
  const nf = await place.setManual('Nemletezohely');
  assert.strictEqual(nf.ok, false); assert.ok(/Nem találom ezt a helyet/.test(nf.error), nf.error);
  const manual = await place.setManual('Bécs');
  assert.strictEqual(manual.ok, true); assert.strictEqual(manual.place.label, 'Bécs, Ausztria'); assert.strictEqual(manual.place.source, 'manual'); assert.strictEqual(manual.place.lat, 48.2085);
  assert.ok(Array.isArray(manual.alternatives) && manual.alternatives.length === 1 && manual.alternatives[0].label.includes('Bécsújhely'), 'további találatok');
  assert.strictEqual(place.publicState().sourceLabel, 'beállított hely');

  // 7f) kézi hely megmarad: a resolveForAgent nem írja felül; hálózat nélkül is megvan
  flags.failIp = true;
  const manualRes = await place.resolveForAgent({ agentId: 'bit', agentName: 'Bit' });
  assert.strictEqual(manualRes.ok, true); assert.strictEqual(manualRes.place.label, 'Bécs, Ausztria'); assert.strictEqual(manualRes.place.source, 'manual');
  // 7g) detect(): GPS nincs, hálózat hibás → a mentett kézi helyet adja vissza
  const det = await place.detect();
  assert.strictEqual(det.ok, true); assert.strictEqual(det.place.label, 'Bécs, Ausztria'); assert.ok(/hálózati hely sem érhető el/.test(det.note || ''), det.note);
  flags.failIp = false;
  // 7h) detect() hálózattal: hálózati hely felülírja a kézi helyet
  const det2 = await place.detect();
  assert.strictEqual(det2.ok, true); assert.strictEqual(det2.place.source, 'ip'); assert.strictEqual(det2.sourceLabel, 'hálózati hely (város szint)');
  // 7i) clearPlace + kikapcsolás → újra kérdez
  const cleared = await place.clearPlace();
  assert.strictEqual(cleared.place, null);
  assert.strictEqual((await place.setEnabled(false)).enabled, false);
  approvalResult = { approved: false };
  const again = await place.resolveForAgent({ agentId: 'bit', agentName: 'Bit' });
  assert.strictEqual(again.ok, false); assert.strictEqual(reqs.length, 4, 'kikapcsolva újra engedélyt kér');
  // 7j) nincs engedély és nincs hálózat → érthető hiba
  approvalResult = { approved: true, rememberLocation: true };
  flags.failIp = true;
  const nowhere = await place.resolveForAgent({ agentId: 'bit', agentName: 'Bit' });
  assert.strictEqual(nowhere.ok, false); assert.ok(/Nem sikerült helyet meghatározni/.test(nowhere.error) && nowhere.error.includes('Beállítások › Hely'), nowhere.error);
  flags.failIp = false;
  // 7k) a beállítás a tárolóban is megvan
  assert.ok(store.getSettings().place && typeof store.getSettings().place.enabled === 'boolean', 'settings.place a tárolóban');
  console.log('OK helyadat: engedélykérés, tartós engedély, mód, kézi hely, detektálás, törlés (hálózat nélkül, utánzat fetch-csel)');

  assert.ok(calls > 20, 'a teszt valóban sok hálózati hívást szimulált: ' + calls);
  console.log('OK place-önteszt: geo, weather, rates, place – mind hálózat nélkül, utánzat fetch-csel.');
  process.exit(0);
})().catch((err) => { console.error('FAIL place-önteszt:', err && err.stack ? err.stack : err); process.exit(1); });
