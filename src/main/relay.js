'use strict';
/*
 * TreeAI – Firebase átjáró (0.3.2)
 *
 * A távoli elérés akkor is működik, ha a telefon és a laptop nincs ugyanazon a Wi-Fi-n:
 * ilyenkor mindkét fél egy ingyenes Firebase „postaládán” (Firestore) keresztül beszél.
 * A treeai-app Firebase projekt ingyenes (Spark) csomagján a Firestore és az anonim
 * bejelentkezés is belefér, ezért külön szerverre nincs szükség.
 *
 * Biztonság: minden üzenet végponttól végpontig titkosított. A kulcs a párosításkor
 * (QR-kóddal) átadott 32 bájtos titokból származik (HKDF-SHA256), az üzenetek pedig
 * AES-256-GCM-mel mennek. A Firestore-ban csak a titkosított boríték és annak részei
 * vannak; a projekt webes API-kulcsa nyilvános, de a titkosítást nem töri fel.
 *
 * Protokoll (mindkét irányban ugyanaz):
 *   - egy szoba = sha256('treeai-relay-room|' + titok), a szobán belül két alkolekció:
 *       p  – a telefon kérései (phone → laptop)
 *       l  – a laptop válaszai (laptop → phone)
 *   - egy boríték: AES-GCM(JSON) → base64url → legfeljebb 240 000 karakteres darabok
 *   - egy dokumentum: { seq (növekvő szám), eid (boríték-azonosító), p (rész sorszáma),
 *                       n (részek száma), ct (titkosított részlet), at (időpont ms) }
 *   - a kérés borítéka: { m: metódus, p: útvonal, q: query, h: fejlécek, b: base64 törzs }
 *   - a válasz borítéka: { s: HTTP állapot, h: fejlécek, b: base64 törzs }
 *
 * A modul nem függ az Electrontól: a tesztek helyi (mock) Firestore-ral és valódi
 * Firebase-szel is futtathatják (lásd scripts/relay-mock.js, scripts/relay-live-test.js).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const DEFAULT_OPTIONS = Object.freeze({
  projectId: 'treeai-app',
  apiKey: 'AIzaSyCw4vUbs9KDT4wMwtfyEK5zjB9XGe2Xqys',
  firestoreBase: 'https://firestore.googleapis.com',
  identityBase: 'https://identitytoolkit.googleapis.com',
  tokenBase: 'https://securetoken.googleapis.com',
  database: '(default)',
  collection: 'treeaiRelay',
  timeoutMs: 15000
});

const CHUNK_SIZE = 240000;          // titkosított karakterek egy Firestore-dokumentumban
const MAX_ENVELOPE_BYTES = 4 * 1024 * 1024; // egy boríték (kérés vagy válasz) legfeljebb ekkora

/* ------------------------------ titkosítás ------------------------------ */
function roomOf(secret) {
  return crypto.createHash('sha256').update(`treeai-relay-room|${secret}`).digest('base64url').slice(0, 32);
}
function keyOf(secret) {
  const ikm = Buffer.from(String(secret || ''), 'base64url');
  return Buffer.from(crypto.hkdfSync('sha256', ikm, Buffer.from('treeai-relay-salt-v1'), Buffer.from('treeai-relay-key-v1'), 32));
}
function seal(secret, obj) {
  const key = keyOf(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString('base64url');
}
function open(secret, packed) {
  const key = keyOf(secret);
  const buf = Buffer.from(String(packed || ''), 'base64url');
  if (buf.length < 29) throw new Error('Sérült boríték.');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ct = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

/* ---------------------- notes-sync titkosítás (0.3.3) ----------------------
 * A notes-szoba kulcsa nem a relay párosítási titka: Androiddal közös,
 * szinkronkód + syncId alapú PBKDF2-HMAC-SHA256 kulcs.
 */
const NOTES_SALT_PREFIX = 'treeai-notes-salt-v1|';
const NOTES_PBKDF2_ITERATIONS = 210000;
const NOTES_KEY_BYTES = 32;
const NOTES_IV_BYTES = 12;
const NOTES_TAG_BYTES = 16;
// A kulcsszármaztatás (210 000 iteráció) lassú, és dokumentumonként hívódik: a szobánként
// kiszámolt kulcsot megőrizzük. A szoba (syncId) a kódból származik, ezért a kód változásakor
// úgyis más szobába kerülünk; a kód egyezését mégis ellenőrizzük.
const notesKeyCache = new Map();
function notesKey(syncCode, syncId) {
  const code = String(syncCode || '');
  const room = String(syncId || '');
  const hit = notesKeyCache.get(room);
  if (hit && hit.code === code) return hit.key;
  const salt = Buffer.from(`${NOTES_SALT_PREFIX}${room}`, 'utf8');
  const key = crypto.pbkdf2Sync(Buffer.from(code, 'utf8'), salt, NOTES_PBKDF2_ITERATIONS, NOTES_KEY_BYTES, 'sha256');
  if (notesKeyCache.size >= 16) notesKeyCache.clear();
  notesKeyCache.set(room, { code, key });
  return key;
}
function notesSeal(syncCode, syncId, obj, iv) {
  const nonce = iv == null ? crypto.randomBytes(NOTES_IV_BYTES) : Buffer.from(iv);
  if (nonce.length !== NOTES_IV_BYTES) throw new Error('A notes-sync IV-je 12 bájt kell legyen.');
  const cipher = crypto.createCipheriv('aes-256-gcm', notesKey(syncCode, syncId), nonce);
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ct]).toString('base64url');
}
function notesOpen(syncCode, syncId, packed) {
  const buf = Buffer.from(String(packed || ''), 'base64url');
  if (buf.length < NOTES_IV_BYTES + NOTES_TAG_BYTES + 1) throw new Error('Sérült notes-sync titkosított tartalom.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', notesKey(syncCode, syncId), buf.subarray(0, NOTES_IV_BYTES));
  decipher.setAuthTag(buf.subarray(NOTES_IV_BYTES, NOTES_IV_BYTES + NOTES_TAG_BYTES));
  const plain = Buffer.concat([decipher.update(buf.subarray(NOTES_IV_BYTES + NOTES_TAG_BYTES)), decipher.final()]);
  const value = JSON.parse(plain.toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.title !== 'string' || typeof value.body !== 'string') {
    throw new Error('A notes-sync plaintext nem érvényes jegyzet objektum.');
  }
  return { title: value.title, body: value.body };
}
/* 0.3.8: általános (alak-ellenőrzés nélküli) boríték a chat- és beállítás-szinkronhoz.
 * Ugyanaz a kulcs (szinkronkód + syncId) és ugyanaz a csomagolás (iv|tag|ct, base64url),
 * mint a jegyzeteknél – így az Android app ugyanazzal a rutinnal nyitja. */
function notesSealRaw(syncCode, syncId, obj, iv) {
  const nonce = iv == null ? crypto.randomBytes(NOTES_IV_BYTES) : Buffer.from(iv);
  if (nonce.length !== NOTES_IV_BYTES) throw new Error('A szinkron IV-je 12 bájt kell legyen.');
  const cipher = crypto.createCipheriv('aes-256-gcm', notesKey(syncCode, syncId), nonce);
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ct]).toString('base64url');
}
function notesOpenRaw(syncCode, syncId, packed) {
  const buf = Buffer.from(String(packed || ''), 'base64url');
  if (buf.length < NOTES_IV_BYTES + NOTES_TAG_BYTES + 1) throw new Error('Sérült szinkron titkosított tartalom.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', notesKey(syncCode, syncId), buf.subarray(0, NOTES_IV_BYTES));
  decipher.setAuthTag(buf.subarray(NOTES_IV_BYTES, NOTES_IV_BYTES + NOTES_TAG_BYTES));
  const plain = Buffer.concat([decipher.update(buf.subarray(NOTES_IV_BYTES + NOTES_TAG_BYTES)), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}
const RelayCrypto = Object.freeze({
  key: notesKey,
  seal: notesSeal,
  open: notesOpen,
  sealRaw: notesSealRaw,
  openRaw: notesOpenRaw,
  PBKDF2_ITERATIONS: NOTES_PBKDF2_ITERATIONS,
  SALT_PREFIX: NOTES_SALT_PREFIX
});
function chunkString(str, size = CHUNK_SIZE) {
  const s = String(str || '');
  const out = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out.length ? out : [''];
}
function randomId(bytes = 9) { return crypto.randomBytes(bytes).toString('base64url'); }

/* ------------------------------ HTTP segéd ------------------------------- */
// Egyetlen HTTP kérés. A Node/Electron a kapcsolatokat alapból életben tartja (keep-alive);
// ha a kiszolgáló épp akkor zárja le az álló kapcsolatot, amikor mi írunk rá, a kérés
// „socket hang up” / ECONNRESET hibával elhasalhat anélkül, hogy a kiszolgáló látná.
// Ezért a GET kérést (ami ismételhető) ilyenkor egyszer újrapróbáljuk – friss kapcsolaton.
function httpOnce(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (err) { reject(new Error('Érvénytelen cím: ' + urlStr)); return; }
    const lib = u.protocol === 'http:' ? http : https;
    const buf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));
    const h = { ...headers };
    if (buf) h['Content-Length'] = String(buf.length);
    const req = lib.request({ hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, method, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers || {}, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', (err) => { const e = new Error(`Hálózati hiba: ${err.message || err}`); e.code = err && err.code; e.socket = true; reject(e); });
    if (timeoutMs) req.setTimeout(timeoutMs, () => { try { req.destroy(new Error('időtúllépés')); } catch (_) { /* ignore */ } });
    if (buf) req.write(buf);
    req.end();
  });
}
async function httpRequest(urlStr, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  try { return await httpOnce(urlStr, opts); }
  catch (err) {
    const stale = err && err.socket && /ECONNRESET|EPIPE|ECONNABORTED|socket hang up/i.test(String(err.message || ''));
    if (method !== 'GET' || !stale) throw err;
    await new Promise((r) => setTimeout(r, 120));
    return httpOnce(urlStr, opts);
  }
}

/* --------------------------- Firestore mezők ---------------------------- */
function fsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'string') return { stringValue: v };
  return { stringValue: String(v) };
}
function fsFields(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) out[k] = fsValue(v);
  return out;
}
function fromFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('nullValue' in v) return null;
  return null;
}
function fromFsDoc(doc) {
  const out = {};
  const f = (doc && doc.fields) || {};
  for (const [k, v] of Object.entries(f)) out[k] = fromFsValue(v);
  out._id = String((doc && doc.name) || '').split('/').pop();
  if (doc && doc.updateTime) out._updateTime = String(doc.updateTime);
  return out;
}

/* ------------------------------- hibaüzenet ----------------------------- */
function parseErrorBody(text) {
  try {
    const j = JSON.parse(text);
    if (j && j.error) return { code: j.error.code || 0, status: j.error.status || '', message: j.error.message || '', reason: (j.error.details && j.error.details[0] && j.error.details[0].reason) || '' };
    if (j && j.message) return { code: 0, status: '', message: j.message, reason: '' };
  } catch (_) { /* nem JSON */ }
  return { code: 0, status: '', message: String(text || '').slice(0, 200), reason: '' };
}

/* --------------------------- Firestore kliens --------------------------- */
/*
 * createClient({ projectId, apiKey, firestoreBase, identityBase, tokenBase, database, collection,
 *                authFile, timeoutMs })
 * A névtelen Firebase-bejelentkezés (anonim felhasználó) tokenjét az authFile-ban őrzi,
 * így az app újraindulása után nem kell újra regisztrálni.
 */
function createClient(options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  let token = null;        // { idToken, expiresAt }
  let auth = null;         // { refreshToken, uid }
  let authLoaded = false;
  let pendingAuth = null;

  function loadAuth() {
    if (authLoaded) return;
    authLoaded = true;
    if (!o.authFile) return;
    try {
      if (fs.existsSync(o.authFile)) {
        const j = JSON.parse(fs.readFileSync(o.authFile, 'utf8'));
        if (j && j.refreshToken) auth = { refreshToken: j.refreshToken, uid: j.uid || null };
      }
    } catch (_) { auth = null; }
  }
  function saveAuth() {
    if (!o.authFile || !auth) return;
    try {
      fs.mkdirSync(path.dirname(o.authFile), { recursive: true });
      fs.writeFileSync(o.authFile, JSON.stringify({ ...auth, updatedAt: new Date().toISOString() }), 'utf8');
    } catch (_) { /* ignore */ }
  }
  async function signUp() {
    const res = await httpRequest(`${o.identityBase}/v1/accounts:signUp?key=${encodeURIComponent(o.apiKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }), timeoutMs: o.timeoutMs
    });
    let j = null;
    try { j = JSON.parse(res.text); } catch (_) { j = null; }
    if (res.status !== 200 || !j || !j.idToken) {
      const e = parseErrorBody(res.text);
      const err = new Error(`Firebase bejelentkezés sikertelen (${res.status}): ${e.message}`);
      err.relayReason = 'auth';
      throw err;
    }
    auth = { refreshToken: j.refreshToken, uid: j.localId || null };
    saveAuth();
    token = { idToken: j.idToken, expiresAt: Date.now() + (Number(j.expiresIn) || 3600) * 1000 };
    return token.idToken;
  }
  async function refresh() {
    if (!auth || !auth.refreshToken) return signUp();
    const body = `grant_type=refresh_token&refresh_token=${encodeURIComponent(auth.refreshToken)}`;
    const res = await httpRequest(`${o.tokenBase}/v1/token?key=${encodeURIComponent(o.apiKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, timeoutMs: o.timeoutMs
    });
    let j = null;
    try { j = JSON.parse(res.text); } catch (_) { j = null; }
    if (res.status === 200 && j && j.id_token) {
      if (j.refresh_token) auth.refreshToken = j.refresh_token;
      saveAuth();
      token = { idToken: j.id_token, expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
      return token.idToken;
    }
    // A régi (visszavont) refresh token helyett új névtelen felhasználó.
    auth = null;
    try { if (o.authFile && fs.existsSync(o.authFile)) fs.unlinkSync(o.authFile); } catch (_) { /* ignore */ }
    return signUp();
  }
  async function ensureToken(force = false) {
    loadAuth();
    if (!force && token && token.expiresAt > Date.now() + 60000) return token.idToken;
    if (pendingAuth) return pendingAuth;
    pendingAuth = (async () => {
      try {
        if (auth && auth.refreshToken && token) return await refresh();
        if (auth && auth.refreshToken && !token) return await refresh();
        return await signUp();
      } finally { pendingAuth = null; }
    })();
    return pendingAuth;
  }
  function docsBase() {
    return `${o.firestoreBase}/v1/projects/${encodeURIComponent(o.projectId)}/databases/${encodeURIComponent(o.database)}/documents`;
  }
  async function fsFetch(method, url, body) {
    let idToken = await ensureToken();
    let res = await httpRequest(url, {
      method, headers: { Authorization: `Bearer ${idToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : null, timeoutMs: o.timeoutMs
    });
    if (res.status === 401) {
      idToken = await ensureToken(true);
      res = await httpRequest(url, {
        method, headers: { Authorization: `Bearer ${idToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : null, timeoutMs: o.timeoutMs
      });
    }
    return res;
  }
  function relayError(res) {
    const e = parseErrorBody(res.text);
    const err = new Error(`Firestore hiba (${res.status}): ${e.message}`);
    err.status = res.status;
    if (/has not been used in project|it is disabled|SERVICE_DISABLED/i.test(e.message) || e.reason === 'SERVICE_DISABLED') err.relayReason = 'disabled';
    else if (res.status === 403 && /permission/i.test(e.message)) err.relayReason = 'rules';
    else if (res.status === 404 && /database|not found/i.test(e.message)) err.relayReason = 'missing';
    else err.relayReason = 'error';
    return err;
  }
  /* Egy alkolekció dokumentumainak listázása (egy mező szerint rendezve, lapozva). */
  async function list(room, dir, { orderBy = 'seq', pageSize = 20 } = {}) {
    const url = `${docsBase()}/${encodeURIComponent(o.collection)}/${encodeURIComponent(room)}/${encodeURIComponent(dir)}?orderBy=${encodeURIComponent(orderBy)}&pageSize=${pageSize}`;
    const res = await fsFetch('GET', url);
    if (res.status !== 200) throw relayError(res);
    let j = {};
    try { j = JSON.parse(res.text || '{}'); } catch (_) { j = {}; }
    return Array.isArray(j.documents) ? j.documents.map(fromFsDoc) : [];
  }
  async function write(room, dir, docId, fields) {
    const url = `${docsBase()}/${encodeURIComponent(o.collection)}/${encodeURIComponent(room)}/${encodeURIComponent(dir)}?documentId=${encodeURIComponent(docId)}`;
    const res = await fsFetch('POST', url, { fields: fsFields(fields) });
    if (res.status !== 200) throw relayError(res);
    return true;
  }
  async function remove(room, dir, docId) {
    const url = `${docsBase()}/${encodeURIComponent(o.collection)}/${encodeURIComponent(room)}/${encodeURIComponent(dir)}/${encodeURIComponent(docId)}`;
    const res = await fsFetch('DELETE', url);
    if (res.status !== 200 && res.status !== 404) throw relayError(res);
    return true;
  }
  /* Próba: be van-e kapcsolva a Firestore, és engedik-e a szabályok az átjárót. */
  async function probe() {
    try {
      const room = `probe_${randomId(6)}`;
      await list(room, 'p', { orderBy: 'seq', pageSize: 1 });
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err.relayReason || 'error', message: err.message || String(err) };
    }
  }
  /* ------------------- általános dokumentum-műveletek (0.3.3) -------------------
   * A jegyzet-felhőszinkron (notes-sync.js) a treeaiNotes/{syncId}/notes gyűjteményt
   * ugyanígy éri el, mint az Android FirestoreClient.listPath / setPath:
   *   - listPath: rendezés nélküli lista, lapozva (pageToken), a nem létező gyűjtemény üres;
   *   - patchDoc: PATCH a dokumentumra (a mezők teljes cseréje, updateMask nélkül). */
  function pathUrl(docPath) {
    const parts = String(docPath || '').split('/').filter(Boolean).map(encodeURIComponent);
    return `${docsBase()}/${parts.join('/')}`;
  }
  async function listPath(docPath, { pageSize = 100, maxPages = 10 } = {}) {
    const out = [];
    let pageToken = '';
    for (let page = 0; page < maxPages; page++) {
      const url = `${pathUrl(docPath)}?pageSize=${Math.max(1, Math.min(300, Number(pageSize) || 100))}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await fsFetch('GET', url);
      if (res.status === 404) break;          // még nincs ilyen gyűjtemény
      if (res.status !== 200) throw relayError(res);
      let j = {};
      try { j = JSON.parse(res.text || '{}'); } catch (_) { j = {}; }
      if (Array.isArray(j.documents)) for (const d of j.documents) out.push(fromFsDoc(d));
      pageToken = j.nextPageToken || '';
      if (!pageToken) break;
    }
    return out;
  }
  async function patchDoc(docPath, docId, fields, precondition = {}) {
    let suffix = '';
    if (precondition && precondition.updateTime) suffix = `?currentDocument.updateTime=${encodeURIComponent(String(precondition.updateTime))}`;
    else if (precondition && precondition.exists === false) suffix = '?currentDocument.exists=false';
    const url = `${pathUrl(docPath)}/${encodeURIComponent(docId)}${suffix}`;
    const res = await fsFetch('PATCH', url, { fields: fsFields(fields) });
    if (res.status !== 200) throw relayError(res);
    return true;
  }
  async function deleteDoc(docPath, docId) {
    const url = `${pathUrl(docPath)}/${encodeURIComponent(docId)}`;
    const res = await fsFetch('DELETE', url);
    if (res.status !== 200 && res.status !== 404) throw relayError(res);
    return true;
  }
  return {
    options: o, ensureToken, resetToken() { token = null; }, list, write, remove, probe, roomOf, docsBase,
    listPath, patchDoc, deleteDoc, fsFetch, pathUrl,
    hasAuth() { loadAuth(); return !!(auth && auth.refreshToken); },
    /* 0.4.1: az anonim Firebase-fiók azonosítója (a Firestore-szabályokhoz, pl. a WebPages tulajdonjogához). */
    uid() { loadAuth(); return (auth && auth.uid) || null; }
  };
}

/* --------------------------- borítékok (magasabb szint) ----------------- */
/*
 * writeEnvelope(client, room, secret, dir, seqRef, obj) → darabok kiírása a megadott irányba.
 * seqRef: { value } – növekvő sorszám (a hívó tartja).
 */
async function writeEnvelope(client, room, secret, dir, seqRef, obj) {
  const packed = seal(secret, obj);
  if (Buffer.byteLength(packed, 'utf8') > MAX_ENVELOPE_BYTES * 1.4) {
    const err = new Error('A boríték túl nagy az átjárón át.');
    err.relayReason = 'too_large';
    throw err;
  }
  const parts = chunkString(packed);
  const eid = randomId(9);
  for (let i = 0; i < parts.length; i++) {
    seqRef.value += 1;
    await client.write(room, dir, `${eid}_${i}`, { seq: seqRef.value, eid, p: i, n: parts.length, ct: parts[i], at: Date.now() });
  }
  return { eid, parts: parts.length };
}

/*
 * collectEnvelopes(docs, secret) → { envelopes: [{eid, obj, docs:[ids]}], incomplete: [eid...] }
 * A megadott dokumentumokból összeállítja a teljes borítékokat (a darabokból).
 */
function collectEnvelopes(docs, secret) {
  const groups = new Map();
  for (const d of docs) {
    if (!d || !d.eid) continue;
    if (!groups.has(d.eid)) groups.set(d.eid, { eid: d.eid, n: Number(d.n) || 1, parts: new Map(), docs: [], error: null });
    const g = groups.get(d.eid);
    g.parts.set(Number(d.p) || 0, String(d.ct || ''));
    g.docs.push(d._id);
    g.seq = Math.min(g.seq === undefined ? Infinity : g.seq, Number(d.seq) || 0);
  }
  const envelopes = [];
  const incomplete = [];
  for (const g of groups.values()) {
    if (g.parts.size < g.n) { incomplete.push(g); continue; }
    let packed = '';
    for (let i = 0; i < g.n; i++) packed += g.parts.get(i) || '';
    try {
      envelopes.push({ eid: g.eid, obj: open(secret, packed), docs: g.docs, seq: g.seq });
    } catch (err) {
      envelopes.push({ eid: g.eid, error: 'A boríték titkosítása nem oldható fel (másik párosítási titok?).', docs: g.docs, seq: g.seq });
    }
  }
  envelopes.sort((a, b) => (a.seq || 0) - (b.seq || 0));
  return { envelopes, incomplete };
}

module.exports = {
  DEFAULT_OPTIONS, CHUNK_SIZE, MAX_ENVELOPE_BYTES,
  roomOf, keyOf, seal, open, RelayCrypto, chunkString, randomId, httpRequest,
  fsFields, fromFsDoc, parseErrorBody, createClient, writeEnvelope, collectEnvelopes
};
