'use strict';
/**
 * Helyadat (GPS / hálózati hely) – engedélyezés és feloldás.
 *
 * A beállításokban tárolt állapot (settings.place):
 *   enabled  – a felhasználó engedélyezte-e a helyadat-hozzáférést
 *   mode     – 'ask' (minden kérésnél rákérdez, ha nincs engedélyezve) | 'auto'
 *   place    – a legutóbb meghatározott hely {label, lat, lon, source}
 * Amíg az engedély nincs megadva, az ügynök kérésekor a felület engedélykérő kártyát mutat
 * (ugyanaz a jóváhagyási folyamat, mint a géphozzáférésnél), és a „tartósan engedélyezem”
 * bejelölése kapcsolja be az enabled állapotot.
 */
const store = require('./store');
const geo = require('./geo');

let requestApprovalFn = null;
let emitFn = () => {};
let fetchOverride = null;
function init({ requestApproval, emit } = {}) {
  if (typeof requestApproval === 'function') requestApprovalFn = requestApproval;
  if (typeof emit === 'function') emitFn = emit;
  return module.exports;
}

const SOURCE_LABEL = {
  gps: 'pontos helyzet (Windows helyszolgáltatás)',
  ip: 'hálózati hely (város szint)',
  manual: 'beállított hely',
  cache: 'mentett hely'
};

function cfg() {
  const s = store.getSettings();
  const p = s.place || {};
  return { enabled: !!p.enabled, mode: p.mode === 'auto' ? 'auto' : 'ask', place: p.place || null, grantedAt: p.grantedAt || null, updatedAt: p.updatedAt || null };
}

function publicState() {
  const c = cfg();
  return { ok: true, ...c, sourceLabel: c.place ? (SOURCE_LABEL[c.place.source] || '') : '', providers: { weather: 'Open-Meteo (nem kell kulcs)', geocode: 'Open-Meteo', route: 'OSRM + Google Maps link', ip: 'ipwho.is' } };
}

async function patch(p) {
  const res = await store.updateSettings({ place: p });
  emitFn('place:changed', publicState());
  return publicState();
}

async function setEnabled(enabled) { return patch({ enabled: !!enabled, grantedAt: enabled ? (cfg().grantedAt || new Date().toISOString()) : null }); }
async function setMode(mode) { return patch({ mode: mode === 'auto' ? 'auto' : 'ask' }); }

async function savePlace(place) {
  return patch({ place, updatedAt: new Date().toISOString() });
}

/** Kézi hely beállítása névből (pl. „Budapest” vagy „Bécs, Ausztria”). */
async function setManual(query) {
  const q = String(query || '').trim();
  if (q.length < 2) return { ok: false, error: 'Adj meg egy helynevet (legalább 2 betű).' };
  const results = await (fetchOverride ? geo.geocode(q) : geo.geocode(q));
  if (!results.length) return { ok: false, error: `Nem találom ezt a helyet: „${q}”. Próbáld a város nevét (pl. Budapest).` };
  const r = results[0];
  const place = { label: [r.name, r.country].filter(Boolean).join(', '), lat: r.lat, lon: r.lon, source: 'manual', timezone: r.timezone || '' };
  await savePlace(place);
  return { ok: true, place, alternatives: results.slice(1, 5).map((x) => ({ label: [x.name, x.admin1, x.country].filter(Boolean).join(', '), lat: x.lat, lon: x.lon })) };
}

async function clearPlace() { return patch({ place: null, updatedAt: null }); }

/** Pontos helyzet keresése: Windows GPS → hálózati hely → (mentett kézi hely). */
async function detect() {
  const attempts = [];
  const g = await geo.gpsLocate();
  if (g && g.ok) {
    const rev = await geo.reverse(g.lat, g.lon);
    const place = { label: (rev && rev.label) || `${g.lat}, ${g.lon}`, lat: g.lat, lon: g.lon, source: 'gps', accuracyM: g.accuracyM || null, timezone: (rev && rev.timezone) || '' };
    await savePlace(place);
    return { ok: true, place, sourceLabel: SOURCE_LABEL.gps };
  }
  attempts.push(g && g.error ? g.error : 'GPS nem elérhető');
  const ip = await geo.ipLocate();
  if (ip && ip.ok) {
    const place = { label: ip.label || `${ip.lat}, ${ip.lon}`, lat: ip.lat, lon: ip.lon, source: 'ip', city: ip.city, country: ip.country, timezone: ip.timezone || '' };
    await savePlace(place);
    return { ok: true, place, sourceLabel: SOURCE_LABEL.ip, note: attempts.join(' ') };
  }
  attempts.push('a hálózati hely sem érhető el');
  const manual = cfg().place;
  if (manual && manual.lat !== undefined) return { ok: true, place: manual, sourceLabel: SOURCE_LABEL[manual.source] || '', note: attempts.join('; ') };
  return { ok: false, error: `Nem sikerült helyet meghatározni: ${attempts.join('; ')}. Állíts be kézzel egy helyet a Beállítások › Hely fülön.` };
}

/**
 * Az ügynök helyadat-kérése. Ha van engedély, azonnal megadja a helyet (GPS → hálózat → mentett).
 * Ha nincs, engedélykérő kártyát mutat; jóváhagyás + „tartósan” esetén bekapcsolja az engedélyt.
 */
async function resolveForAgent({ agentId, agentName, reason = '' } = {}) {
  const c = cfg();
  if (!c.enabled) {
    if (typeof requestApprovalFn !== 'function') return { ok: false, error: 'A helyadat-hozzáférés nincs engedélyezve (Beállítások › Hely).' };
    const res = await requestApprovalFn({
      kind: 'location',
      title: 'Helyadat-hozzáférés',
      agentId, agentName,
      target: 'Pontos helyzet (GPS / hálózati hely)',
      detail: `${agentName || 'Az ügynök'} a helyzetedet kéri${reason ? `: ${reason}` : ''}. Ezzel helyhez kötött választ tud adni (időjárás, útvonaltervezés). A helyadat a gépeden marad, csak a kért szolgáltatásnak (Open-Meteo, OSRM, Google Maps link) továbbítódik.`,
      allowRememberLocation: true
    });
    if (!res || !res.approved) return { ok: false, error: 'A felhasználó nem engedélyezte a helyadat-hozzáférést.' };
    if (res.remember || res.rememberLocation) await patch({ enabled: true, grantedAt: new Date().toISOString() });
  }
  let place = cfg().place;
  // Ha van mentett hely, és az nem kézi beállítás, frissítjük (a hálózati hely változhat); a kézi helyet nem írjuk felül.
  if (!place || place.source === 'ip' || place.source === 'gps') {
    const d = await detect();
    if (d.ok) place = d.place;
  }
  if (!place) return { ok: false, error: 'Nem sikerült helyet meghatározni. Állíts be kézzel egy helyet a Beállítások › Hely fülön.' };
  return { ok: true, place: { ...place, sourceLabel: SOURCE_LABEL[place.source] || '' } };
}

module.exports = { init, publicState, cfg, setEnabled, setMode, setManual, clearPlace, detect, savePlace, resolveForAgent, SOURCE_LABEL };
