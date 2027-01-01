'use strict';
/* TreeAI 0.5.1 – a bevásárlási profil (szállítási cím + bankkártya) tárolója és szinkron-átjárója.
 *
 * A cím és a kártya a titkos tárolóban (vault) él, külön titkosított bejegyzésekként; a profil
 * csak a két titok azonosítóját és az utolsó mentés idejét tartja (a 'shop.profile' blob).
 * A szinkron kimenete a mezők nyílt objektuma, ami a szinkronkódból származó kulccsal
 * titkosított borítékban (ct) utazik – a felhő csak a titkosított csomagot látja. Az AI-eszközök
 * (shop_profile, shop_checkout) továbbra is csak a tároló tartalmát használják, az értékeket
 * soha nem adják vissza és nem naplózzák.
 */
const vault = require('./vault');

const ADDRESS_KEYS = ['fullName', 'phone', 'email', 'postalCode', 'city', 'street', 'note'];
const CARD_KEYS = ['cardNumber', 'cardName', 'expiry', 'cvc'];

function nowIso() { return new Date().toISOString(); }
function isoOf(ms) { const t = Number(ms); return Number.isFinite(t) && t > 0 ? new Date(Math.round(t)).toISOString() : nowIso(); }
function msOf(v) { if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v); const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; }

function profile() {
  try {
    const raw = vault.getBlob('shop.profile');
    const p = raw ? JSON.parse(raw) : {};
    return { addressId: p.addressId || null, cardId: p.cardId || null, updatedAt: p.updatedAt || '' };
  } catch (_) { return { addressId: null, cardId: null, updatedAt: '' }; }
}
function save(p) {
  try { vault.setBlob('shop.profile', JSON.stringify({ addressId: p.addressId || null, cardId: p.cardId || null, updatedAt: p.updatedAt || nowIso() })); } catch (_) { /* ignore */ }
}
function pick(fields, keys) {
  const out = {};
  for (const k of keys) {
    const v = fields && fields[k];
    if (typeof v === 'string' && v !== '') out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = String(v);
  }
  return out;
}
function same(a, b) {
  const ka = Object.keys(a || {}).sort(); const kb = Object.keys(b || {}).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) { if (ka[i] !== kb[i]) return false; if (String(a[ka[i]]) !== String(b[kb[i]])) return false; }
  return true;
}

/* A szinkronba kerülő adat: csak a mezők (a tároló azonosítói és az időbélyeg nem utaznak a data-ban). */
function exportData() {
  const p = profile();
  const a = p.addressId ? vault.getSecretFields(p.addressId) : null;
  const c = p.cardId ? vault.getSecretFields(p.cardId) : null;
  const address = a ? pick(a.fields, ADDRESS_KEYS) : null;
  const card = c ? pick(c.fields, CARD_KEYS) : null;
  return { address: address && Object.keys(address).length ? address : null, card: card && Object.keys(card).length ? card : null };
}

/* A másik eszközről érkező profil beírása a titkos tárolóba. Visszaadja, hogy változott-e. */
function importData(data, updatedAt) {
  const d = data && typeof data === 'object' ? data : {};
  const p = profile();
  let changed = false;
  const put = (kind, label, keys, incoming, curId) => {
    const fields = incoming ? pick(incoming, keys) : null;
    const cur = curId ? vault.getSecretFields(curId) : null;
    if (!fields || !Object.keys(fields).length) {
      if (cur) { vault.deleteSecret(curId); changed = true; return null; }
      return curId;
    }
    if (cur && same(pick(cur.fields, keys), fields)) return curId;
    const meta = vault.addSecret({ label, kind, fields });
    if (cur) vault.deleteSecret(curId);
    changed = true;
    return meta.id;
  };
  const addressId = put('address', 'Szállítási cím', ADDRESS_KEYS, d.address, p.addressId);
  const cardId = put('card', 'Bankkártya', CARD_KEYS, d.card, p.cardId);
  p.addressId = addressId; p.cardId = cardId;
  if (changed) { p.updatedAt = isoOf(updatedAt); save(p); }
  else if (msOf(updatedAt) && msOf(updatedAt) !== msOf(p.updatedAt)) { p.updatedAt = isoOf(updatedAt); save(p); }
  return changed;
}

module.exports = { ADDRESS_KEYS, CARD_KEYS, profile, save, exportData, importData, pick, same, isoOf, msOf };
