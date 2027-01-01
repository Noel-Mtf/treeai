'use strict';
/*
 * TreeAI – MCP OAuth 2.1 kliens
 * -----------------------------
 * Távoli MCP szerverek bejelentkezése a hivatalos MCP engedélyezési ajánlás szerint:
 *   1. a szerver 401-et ad, a WWW-Authenticate fejlécben (vagy a jól ismert útvonalon)
 *      megadja a védett erőforrás metaadatát (RFC 9728),
 *   2. onnan az engedélyező szerver (authorization server) címe (RFC 8414 / OIDC discovery),
 *   3. szükség esetén dinamikus kliensregisztráció (DCR, RFC 7591),
 *   4. PKCE S256 + state, a felhasználó a rendszerböngészőben jelentkezik be,
 *   5. a válasz egy helyi loopback HTTP címre (http://127.0.0.1:<port>/callback) érkezik,
 *   6. kódcsere tokenre (RFC 8707 resource paraméterrel), később csendes frissítés refresh tokennel.
 * A tokenek és a kliens titkok soha nem kerülnek olvasható formában lemezre vagy a felületre:
 * a tároló minden bejegyzést titkosítva (Electron safeStorage, vagy ha az nem elérhető,
 * helyi AES-256-GCM kulccsal) őriz.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const CLIENT_NAME = 'TreeAI';
const CALLBACK_PATH = '/callback';
const DEFAULT_CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;
const REFRESH_MARGIN_MS = 90 * 1000;

class OAuthError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OAuthError';
    this.code = code;
  }
}

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''); }

/* PKCE S256 (RFC 7636) – 43–128 karakteres, kriptográfiailag véletlen verifier. */
function createPkce() {
  const verifier = b64url(crypto.randomBytes(48)); // 64 karakter
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge, method: 'S256' };
}

function randomState() { return b64url(crypto.randomBytes(24)); }

function originOf(url) { const u = new URL(url); return `${u.protocol}//${u.host}`; }

function wellKnownCandidates(issuer, suffix) {
  const u = new URL(issuer);
  const base = issuer.replace(/\/+$/, '');
  const out = [];
  // RFC 8414: a path-szal bővített jól ismert útvonal (pl. https://host/.well-known/oauth-authorization-server/tenant)
  if (u.pathname && u.pathname !== '/') out.push(`${u.origin}/.well-known/${suffix}${u.pathname.replace(/\/+$/, '')}`);
  out.push(`${base}/.well-known/${suffix}`);
  if (u.pathname && u.pathname !== '/') out.push(`${u.origin}/.well-known/${suffix}`);
  return [...new Set(out)];
}

function parseResourceMetadataHeader(header) {
  if (!header) return null;
  const text = Array.isArray(header) ? header.join(', ') : String(header);
  let m = text.match(/resource_metadata\s*=\s*"([^"]+)"/i);
  if (!m) m = text.match(/resource_metadata\s*=\s*([^\s,]+)/i);
  return m ? m[1] : null;
}

async function fetchWithTimeout(fetchImpl, url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...opts, signal: ctrl.signal, redirect: opts.redirect || 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonResponse(res) {
  let text = '';
  try { text = await res.text(); } catch (_) { text = ''; }
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
  return { ok: !!res.ok, status: res.status, headers: res.headers, json, text };
}

/* A szerver 401-es válaszából kiolvassuk a védett erőforrás metaadatának helyét. */
async function probeResourceMetadataHint(serverUrl, fetchImpl) {
  const attempts = [
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: CLIENT_NAME, version: '1.0.0' } } })
    },
    { method: 'GET', headers: { accept: 'application/json, text/event-stream' } }
  ];
  for (const init of attempts) {
    try {
      const res = await fetchWithTimeout(fetchImpl, serverUrl, init, 15000);
      const header = res.headers && (res.headers.get ? res.headers.get('www-authenticate') : null);
      const hint = parseResourceMetadataHeader(header);
      if (res.status === 401 || hint) return { status: res.status, hint, wwwAuthenticate: header || '' };
    } catch (_) { /* a következő próbát használjuk */ }
  }
  return { status: 0, hint: null, wwwAuthenticate: '' };
}

/* 1–2. lépés: védett erőforrás + engedélyező szerver felfedezése. */
async function discover(serverUrl, { fetchImpl = fetch } = {}) {
  let url;
  try { url = new URL(serverUrl); } catch (_) { throw new OAuthError('bad-url', 'Érvénytelen MCP szerver URL.'); }
  const probe = await probeResourceMetadataHint(url.href, fetchImpl);
  const candidates = [];
  if (probe.hint) {
    try { candidates.push(new URL(probe.hint, url).href); } catch (_) { /* figyelmen kívül */ }
  }
  const pathSuffix = url.pathname && url.pathname !== '/' ? url.pathname.replace(/\/+$/, '') : '';
  if (pathSuffix) candidates.push(`${url.origin}/.well-known/oauth-protected-resource${pathSuffix}`);
  candidates.push(`${url.origin}/.well-known/oauth-protected-resource`);

  let resourceMetadata = null;
  let resourceMetadataUrl = '';
  for (const cand of [...new Set(candidates)]) {
    try {
      const r = await readJsonResponse(await fetchWithTimeout(fetchImpl, cand, { headers: { accept: 'application/json' } }));
      if (r.ok && r.json && (r.json.authorization_servers || r.json.resource)) { resourceMetadata = r.json; resourceMetadataUrl = cand; break; }
    } catch (_) { /* tovább */ }
  }

  const issuers = [];
  if (resourceMetadata && Array.isArray(resourceMetadata.authorization_servers)) issuers.push(...resourceMetadata.authorization_servers);
  if (!issuers.length && probe.wwwAuthenticate) {
    const realm = String(probe.wwwAuthenticate).match(/realm\s*=\s*"([^"]+)"/i);
    if (realm) issuers.push(realm[1]);
  }
  if (!issuers.length) issuers.push(url.origin);

  let issuer = '';
  let metadata = null;
  for (const cand of issuers) {
    for (const wk of [...wellKnownCandidates(cand, 'oauth-authorization-server'), ...wellKnownCandidates(cand, 'openid-configuration')]) {
      try {
        const r = await readJsonResponse(await fetchWithTimeout(fetchImpl, wk, { headers: { accept: 'application/json' } }));
        if (r.ok && r.json && r.json.authorization_endpoint && r.json.token_endpoint) { metadata = r.json; issuer = r.json.issuer || cand; break; }
      } catch (_) { /* tovább */ }
    }
    if (metadata) break;
  }

  if (!metadata) {
    const hint = probe.status === 401 ? '' : ` (a szerver ${probe.status ? probe.status + '-as kóddal' : 'nem'} válaszolt)`;
    throw new OAuthError('no-metadata', `A szerver nem tette közzé az OAuth-bejelentkezés adatait${hint}. Ellenőrizd az URL-t, vagy add meg kézzel a kliens-azonosítót.`);
  }

  return {
    resource: (resourceMetadata && resourceMetadata.resource) || url.href,
    resourceMetadata: resourceMetadata || null,
    resourceMetadataUrl,
    issuer,
    metadata,
    scopesSupported: Array.isArray(metadata.scopes_supported) ? metadata.scopes_supported
      : (resourceMetadata && Array.isArray(resourceMetadata.scopes_supported) ? resourceMetadata.scopes_supported : [])
  };
}

/* 3. lépés: dinamikus kliensregisztráció. */
async function registerClient(metadata, redirectUri, { clientName = CLIENT_NAME, scope = '', fetchImpl = fetch } = {}) {
  if (!metadata || !metadata.registration_endpoint) {
    throw new OAuthError('no-dcr', 'A szerver nem támogatja az automatikus kliensregisztrációt. Adj meg saját kliens-azonosítót (és ha kell, titkot) a szerver beállításainál.');
  }
  const methods = Array.isArray(metadata.token_endpoint_auth_methods_supported) ? metadata.token_endpoint_auth_methods_supported : [];
  const authMethod = !methods.length || methods.includes('none') ? 'none' : (methods.includes('client_secret_post') ? 'client_secret_post' : methods[0]);
  const body = {
    client_name: clientName,
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: authMethod
  };
  if (scope) body.scope = scope;
  let r;
  try {
    r = await readJsonResponse(await fetchWithTimeout(fetchImpl, metadata.registration_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body)
    }, 20000));
  } catch (err) {
    throw new OAuthError('dcr-failed', `A kliensregisztráció nem sikerült: ${err.message || err}`);
  }
  if (!r.ok || !r.json || !r.json.client_id) {
    const detail = r.json && (r.json.error_description || r.json.error) ? (r.json.error_description || r.json.error) : `HTTP ${r.status}`;
    throw new OAuthError('dcr-failed', `A szerver elutasította az automatikus kliensregisztrációt (${detail}). Adj meg saját kliens-azonosítót a szerver beállításainál.`);
  }
  return {
    clientId: r.json.client_id,
    clientSecret: r.json.client_secret || '',
    tokenEndpointAuthMethod: r.json.token_endpoint_auth_method || authMethod,
    registrationAccessToken: r.json.registration_access_token || ''
  };
}

function buildAuthorizationUrl({ metadata, clientId, redirectUri, scope, state, codeChallenge, resource, extraParams = null }) {
  const u = new URL(metadata.authorization_endpoint);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('code_challenge', codeChallenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('state', state);
  if (scope) u.searchParams.set('scope', scope);
  if (resource) u.searchParams.set('resource', resource);
  if (extraParams && typeof extraParams === 'object') {
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    }
  }
  return u.href;
}

/*
 * Google OAuth felismerése a felfedezett metadata alapján. A Google végpontjai:
 *   authorization_endpoint: https://accounts.google.com/o/oauth2/v2/auth
 *   token_endpoint:         https://oauth2.googleapis.com/token
 * A Google bejelentkezésnél:
 *   - access_type=offline és prompt=consent kell, hogy a válasz tartalmazzon refresh tokent
 *     (enélkül a második bejelentkezésnél már nem ad újat);
 *   - a resource paraméter (RFC 8707) nem támogatott, ezért nem küldjük.
 */
function isGoogleOAuth(metadata, issuer = '') {
  const hostOf = (u) => { try { return new URL(String(u || '')).hostname.toLowerCase(); } catch (_) { return ''; } };
  const authHost = hostOf(metadata && metadata.authorization_endpoint);
  const tokenHost = hostOf(metadata && metadata.token_endpoint);
  const iss = String(issuer || (metadata && metadata.issuer) || '').toLowerCase();
  if (authHost === 'accounts.google.com') return true;
  if (tokenHost === 'oauth2.googleapis.com') return true;
  // Az OIDC issuer egyedi azonosító: ha a szerver magát a Google kibocsátójának mondja, Google-bejelentkezés.
  if (iss === 'https://accounts.google.com') return true;
  if (/(^|\.)googleapis\.com$/.test(tokenHost) && /accounts\.google\.com/.test(iss)) return true;
  return false;
}

/* A Google bejelentkezéshez kötelező extra paraméterek (refresh token megszerzése). */
function googleAuthParams() {
  return { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' };
}

function basicAuthHeader(id, secret) {
  return 'Basic ' + Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64');
}

async function tokenRequest({ metadata, clientId, clientSecret, tokenEndpointAuthMethod, params, fetchImpl }) {
  const body = new URLSearchParams(params);
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  if (clientSecret) {
    const methods = Array.isArray(metadata && metadata.token_endpoint_auth_methods_supported) ? metadata.token_endpoint_auth_methods_supported : [];
    const useBasic = tokenEndpointAuthMethod === 'client_secret_basic' || (methods.includes('client_secret_basic') && !methods.includes('client_secret_post') && tokenEndpointAuthMethod !== 'client_secret_post');
    if (useBasic) headers.authorization = basicAuthHeader(clientId, clientSecret);
    else { body.set('client_id', clientId); body.set('client_secret', clientSecret); }
  } else if (!body.get('client_id')) body.set('client_id', clientId);
  let r;
  try {
    r = await readJsonResponse(await fetchWithTimeout(fetchImpl, metadata.token_endpoint, { method: 'POST', headers, body: body.toString() }, 25000));
  } catch (err) {
    throw new OAuthError('token-network', `A token kérése nem sikerült: ${err.message || err}`);
  }
  if (!r.ok || !r.json || !r.json.access_token) {
    const err = r.json || {};
    const desc = err.error_description || err.error || `HTTP ${r.status}`;
    throw new OAuthError('token-failed', `A bejelentkezés nem fejeződött be: ${desc}`);
  }
  return r.json;
}

function tokenRecord(json, previous = null) {
  const expiresIn = Number(json.expires_in);
  return {
    access_token: json.access_token,
    token_type: json.token_type || 'Bearer',
    refresh_token: json.refresh_token || (previous && previous.refresh_token) || '',
    scope: json.scope || (previous && previous.scope) || '',
    expires_at: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : 0,
    obtained_at: Date.now()
  };
}

async function exchangeAuthorizationCode({ metadata, clientId, clientSecret, tokenEndpointAuthMethod, code, codeVerifier, redirectUri, resource, fetchImpl = fetch }) {
  const params = { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: codeVerifier, client_id: clientId };
  if (resource) params.resource = resource;
  const json = await tokenRequest({ metadata, clientId, clientSecret, tokenEndpointAuthMethod, params, fetchImpl });
  return tokenRecord(json);
}

async function refreshAccessToken({ tokenEndpoint, clientId, clientSecret, tokenEndpointAuthMethod, refreshToken, resource, fetchImpl = fetch }) {
  const params = { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId };
  if (resource) params.resource = resource;
  const json = await tokenRequest({ metadata: { token_endpoint: tokenEndpoint, token_endpoint_auth_methods_supported: tokenEndpointAuthMethod ? [tokenEndpointAuthMethod] : [] }, clientId, clientSecret, tokenEndpointAuthMethod, params, fetchImpl });
  return tokenRecord(json, { refresh_token: refreshToken });
}

/* Helyi loopback HTTP szerver, ami a böngészőből érkező átirányítást fogadja. */
function createCallbackServer({ timeoutMs = DEFAULT_CALLBACK_TIMEOUT_MS } = {}) {
  let pending = null;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname !== CALLBACK_PATH) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Nincs ilyen oldal.'); return; }
    if (!pending) { res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Ez a bejelentkezési munkamenet már lezárult.'); return; }
    const state = u.searchParams.get('state') || '';
    const code = u.searchParams.get('code') || '';
    const error = u.searchParams.get('error') || '';
    const errorDesc = u.searchParams.get('error_description') || '';
    const send = (status, title, body) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>body{margin:0;font-family:"Segoe UI",system-ui,sans-serif;background:#f5f6f8;color:#1f2328;display:flex;align-items:center;justify-content:center;min-height:100vh}.card{background:#fff;border:1px solid #e3e6ea;border-radius:14px;padding:32px 36px;max-width:440px;box-shadow:0 8px 30px rgba(20,30,40,.08);text-align:center}h1{font-size:19px;margin:0 0 10px}p{font-size:14px;line-height:1.5;color:#4a5158;margin:0}</style></head><body><div class="card"><h1>${title}</h1><p>${body}</p></div></body></html>`);
    };
    if (error) {
      const p = pending; pending = null; clearTimeout(p.timer);
      send(200, 'A bejelentkezés megszakadt', 'Az engedélyezést megszakítottad vagy a szolgáltató elutasította. Bezárhatod ezt az ablakot, és visszatérhetsz a TreeAI-ba.');
      p.reject(new OAuthError('access-denied', errorDesc || `A szolgáltató elutasította a hozzáférést (${error}).`));
      return;
    }
    if (state !== pending.state) { send(400, 'Érvénytelen munkamenet', 'A visszatérő hivatkozás nem ehhez a bejelentkezéshez tartozik. Indítsd újra a csatlakozást a TreeAI-ban.'); return; }
    if (!code) { send(400, 'Hiányzó kód', 'A szolgáltató nem küldött engedélyezési kódot.'); return; }
    const p = pending; pending = null; clearTimeout(p.timer);
    send(200, 'Sikeres bejelentkezés', 'A TreeAI most már használhatja ezt a kapcsolatot. Bezárhatod ezt az ablakot.');
    p.resolve({ code, state });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        port,
        redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`,
        waitForCode(state) {
          return new Promise((res, rej) => {
            const timer = setTimeout(() => { if (pending && pending.state === state) { pending = null; rej(new OAuthError('timeout', 'A bejelentkezés 5 perc alatt nem fejeződött be.')); } }, timeoutMs);
            pending = { state, resolve: res, reject: rej, timer };
          });
        },
        cancel(reason = 'A bejelentkezést megszakítottad.') {
          if (pending) { const p = pending; pending = null; clearTimeout(p.timer); p.reject(new OAuthError('cancelled', reason)); }
        },
        close() { try { server.close(); } catch (_) { /* ignore */ } if (server.closeAllConnections) { try { server.closeAllConnections(); } catch (_) { /* ignore */ } } }
      });
    });
  });
}

/* --------------------------- Titkosított token tároló --------------------------- */
function loadKey(keyFile) {
  try {
    if (fs.existsSync(keyFile)) {
      const raw = fs.readFileSync(keyFile);
      if (raw.length === 32) return raw;
    }
  } catch (_) { /* új kulcs készül */ }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, key, { mode: 0o600 });
  try { fs.chmodSync(keyFile, 0o600); } catch (_) { /* Windows */ }
  return key;
}

function createLocalBox(dataDir) {
  const keyFile = path.join(dataDir, 'mcp-oauth.key');
  let key = null;
  return {
    kind: 'aes-256-gcm',
    seal(text) {
      if (!key) key = loadKey(keyFile);
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return 'aes:' + Buffer.concat([iv, tag, enc]).toString('base64');
    },
    unseal(payload) {
      if (!key) key = loadKey(keyFile);
      const raw = Buffer.from(String(payload).slice(4), 'base64');
      const iv = raw.subarray(0, 12); const tag = raw.subarray(12, 28); const enc = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    }
  };
}

function createSystemBox(dataDir) {
  // Electron safeStorage (Windows DPAPI / macOS Keychain / Linux titoktár), ha elérhető;
  // különben helyi AES-256-GCM kulcsfájl (0600 jogosultsággal).
  try {
    const { safeStorage } = require('electron');
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      return {
        kind: 'safeStorage',
        seal(text) { return 'safe:' + safeStorage.encryptString(String(text)).toString('base64'); },
        unseal(payload) { return safeStorage.decryptString(Buffer.from(String(payload).slice(5), 'base64')); }
      };
    }
  } catch (_) { /* nem Electronban futunk, vagy nincs kulcstár */ }
  return createLocalBox(dataDir);
}

class OAuthManager {
  constructor({ dataDir, box = null, fetchImpl = fetch, openExternal = null, clientName = CLIENT_NAME, callbackTimeoutMs = DEFAULT_CALLBACK_TIMEOUT_MS, log = () => {} } = {}) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'mcp-oauth.json');
    this.box = box || createSystemBox(dataDir);
    this.fetchImpl = fetchImpl;
    this.openExternal = openExternal;
    this.clientName = clientName;
    this.callbackTimeoutMs = callbackTimeoutMs;
    this.log = log;
    this.pending = new Map(); // serverId -> { cancel, url }
    this.entries = null;
    this.stamps = {};         // 0.5.1: szerverenkénti utolsó módosítás (ms) – a titkosított szinkronhoz
  }

  _read() {
    if (this.entries) return this.entries;
    this.entries = {};
    this.stamps = {};
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.entries = (raw && typeof raw.entries === 'object' && raw.entries) || {};
        this.stamps = (raw && typeof raw.stamps === 'object' && raw.stamps) || {};
      }
    } catch (err) {
      this.log('[mcp-oauth] a token tároló nem olvasható:', err.message);
      this.entries = {};
      this.stamps = {};
    }
    return this.entries;
  }

  _write() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ version: 1, cipher: this.box.kind || 'unknown', entries: this.entries || {}, stamps: this.stamps || {} }, null, 2), 'utf8');
      try { fs.chmodSync(this.file, 0o600); } catch (_) { /* Windows */ }
    } catch (err) { this.log('[mcp-oauth] mentési hiba:', err.message); }
  }

  getEntry(serverId) {
    const entries = this._read();
    const sealed = entries[serverId];
    if (!sealed) return null;
    try { return JSON.parse(this.box.unseal(sealed)); } catch (_) { return null; }
  }

  setEntry(serverId, entry) {
    this._read();
    this.entries[serverId] = this.box.seal(JSON.stringify(entry));
    this.stamps[serverId] = Date.now();
    this._write();
  }

  clearEntry(serverId) {
    this._read();
    if (this.entries[serverId]) { delete this.entries[serverId]; delete this.stamps[serverId]; this._write(); }
  }

  /* 0.5.1 – a szinkronhoz: a bejegyzések időbélyeggel. A bejegyzés a titkosított csomagba
   * kerül (a szinkronkód kulcsával titkosítva), a felhő csak a ct mezőt látja. */
  _stampOf(serverId, entry) {
    const s = Number(this.stamps[serverId]) || 0;
    if (s > 0) return s;
    const t = entry && entry.token ? Date.parse(String(entry.token.obtained_at || '')) : 0;
    if (Number.isFinite(t) && t > 0) return t;
    try { return Math.round(fs.statSync(this.file).mtimeMs) || Date.now(); } catch (_) { return Date.now(); }
  }

  listSync() {
    this._read();
    const out = [];
    for (const serverId of Object.keys(this.entries || {})) {
      const entry = this.getEntry(serverId);
      if (!entry) continue;
      out.push({ id: String(serverId), updatedAt: this._stampOf(serverId, entry), data: entry });
    }
    return out;
  }

  importEntry(serverId, entry, updatedAt) {
    if (!serverId || !entry || typeof entry !== 'object') return false;
    this._read();
    this.entries[String(serverId)] = this.box.seal(JSON.stringify(entry));
    const at = Number(updatedAt) > 0 ? Math.round(Number(updatedAt)) : Date.now();
    this.stamps[String(serverId)] = at;
    this._write();
    return true;
  }

  removeEntry(serverId) {
    this._read();
    if (!this.entries[String(serverId)]) return false;
    delete this.entries[String(serverId)]; delete this.stamps[String(serverId)];
    this._write();
    return true;
  }

  /* Titkok (API-kulcs, saját kliens titok) a titkosított tárolóban, a szerver bejegyzésén belül. */
  getSecrets(serverId) {
    const e = this.getEntry(serverId);
    return (e && e.secrets) || {};
  }

  setSecret(serverId, key, value) {
    const e = this.getEntry(serverId) || {};
    e.secrets = e.secrets || {};
    if (value === null || value === undefined || value === '') delete e.secrets[key];
    else e.secrets[key] = String(value);
    this.setEntry(serverId, e);
  }

  hasToken(serverId) {
    const e = this.getEntry(serverId);
    return !!(e && e.token && e.token.access_token);
  }

  describe(serverId) {
    const e = this.getEntry(serverId);
    if (!e) return { connected: false, hasToken: false, hasClient: false };
    return {
      connected: !!(e.token && e.token.access_token),
      hasToken: !!(e.token && e.token.access_token),
      hasRefresh: !!(e.token && e.token.refresh_token),
      hasClient: !!e.clientId,
      clientId: e.clientId || '',
      hasClientSecret: !!(e.clientSecret),
      scope: (e.token && e.token.scope) || '',
      expiresAt: (e.token && e.token.expires_at) || 0,
      issuer: (e.meta && e.meta.issuer) || '',
      useDcr: e.useDcr !== false,
      google: !!(e.meta && e.meta.google),
      builtinClient: !!e.builtinClient
    };
  }

  /* Érvényes hozzáférési token; lejárat előtt (vagy kényszerítve) csendesen frissít. */
  async ensureAccessToken(serverId, { force = false, server = null } = {}) {
    const e = this.getEntry(serverId);
    if (!e || !e.token) return null;
    const fresh = e.token.expires_at && e.token.expires_at - REFRESH_MARGIN_MS > Date.now();
    if (fresh && !force) return e.token.access_token;
    if (!e.token.refresh_token || !e.meta || !e.meta.token_endpoint) return e.token.access_token || null;
    try {
      const token = await refreshAccessToken({
        tokenEndpoint: e.meta.token_endpoint, clientId: e.clientId, clientSecret: e.clientSecret || '',
        tokenEndpointAuthMethod: e.tokenEndpointAuthMethod || '', refreshToken: e.token.refresh_token,
        // Google nem támogatja a resource paramétert (meta.google), ott üresen hagyjuk.
        resource: e.meta.google ? '' : (e.meta.resource || (server && server.url) || ''), fetchImpl: this.fetchImpl
      });
      e.token = token;
      this.setEntry(serverId, e);
      return token.access_token;
    } catch (err) {
      const msg = String((err && err.message) || '');
      this.log('[mcp-oauth] token frissítés nem sikerült:', msg);
      // A frissítő token véglegesen érvénytelen (pl. a Google Testing módban 7 nap után lejár,
      // vagy a hozzáférést visszavonták): a tárolt tokent töröljük, és újrabejelentkezést kérünk.
      if (/invalid_grant|invalid_client|unauthorized_client|expired or revoked|token has been revoked/i.test(msg)) {
        try { delete e.token; this.setEntry(serverId, e); } catch (_) { /* ignore */ }
        return null;
      }
      return force ? null : (e.token.access_token || null);
    }
  }

  cancelLogin(serverId) {
    const p = this.pending.get(serverId);
    if (!p) return false;
    try { p.cancel(); } catch (_) { /* ignore */ }
    this.pending.delete(serverId);
    return true;
  }

  /*
   * Teljes bejelentkezés. A `server` mezői: id, url, oauth { clientId, clientSecret, scope, useDcr }.
   * Visszaad: { ok, scope, expiresAt, issuer, usedDcr }.
   */
  async login(server, { onAuthUrl = null, openExternal = this.openExternal, timeoutMs = this.callbackTimeoutMs } = {}) {
    if (!server || !server.url) throw new OAuthError('bad-url', 'Ehhez a szerverhez nincs megadva URL.');
    const cfg = (server && server.oauth) || {};
    const fetchImpl = this.fetchImpl;
    const info = await discover(server.url, { fetchImpl });
    const meta = info.metadata;
    const prev = this.getEntry(server.id) || {};
    const scope = String(cfg.scope || '').trim();
    const google = isGoogleOAuth(meta, info.issuer);
    // Google: nincs resource paraméter, és access_type=offline + prompt=consent kell a refresh tokenhez.
    const resource = google ? '' : info.resource;
    const extraParams = google ? googleAuthParams() : null;

    const callback = await createCallbackServer({ timeoutMs });
    let clientId = String(cfg.clientId || '').trim();
    let clientSecret = String(cfg.clientSecret || '').trim();
    let authMethod = '';
    let useDcr = false;

    try {
      if (!clientId) {
        if (cfg.useDcr === false) throw new OAuthError('no-client', 'Ehhez a szerverhez saját kliens-azonosító kell. Add meg a szerver beállításainál.');
        const reg = await registerClient(meta, callback.redirectUri, { clientName: this.clientName, scope, fetchImpl });
        clientId = reg.clientId; clientSecret = reg.clientSecret || ''; authMethod = reg.tokenEndpointAuthMethod || 'none'; useDcr = true;
      } else if (prev.clientId === clientId && prev.clientSecret && !clientSecret) {
        clientSecret = prev.clientSecret;
        authMethod = prev.tokenEndpointAuthMethod || '';
      } else {
        authMethod = clientSecret ? 'client_secret_post' : 'none';
      }

      const pkce = createPkce();
      const state = randomState();
      const authUrl = buildAuthorizationUrl({
        metadata: meta, clientId, redirectUri: callback.redirectUri, scope, state,
        codeChallenge: pkce.challenge, resource, extraParams
      });
      this.pending.set(server.id, { cancel: () => callback.cancel(), url: authUrl });
      if (typeof onAuthUrl === 'function') { try { onAuthUrl(authUrl); } catch (_) { /* ignore */ } }
      if (typeof openExternal !== 'function') throw new OAuthError('no-browser', 'Nem sikerült megnyitni a rendszerböngészőt.');
      // A várakozást még a böngésző megnyitása előtt elindítjuk, hogy a gyors visszatérés se vesszen el.
      const codePromise = callback.waitForCode(state);
      codePromise.catch(() => { /* a lentebbi await kezeli */ });
      await openExternal(authUrl);

      const { code } = await codePromise;
      const token = await exchangeAuthorizationCode({
        metadata: meta, clientId, clientSecret, tokenEndpointAuthMethod: authMethod, code,
        codeVerifier: pkce.verifier, redirectUri: callback.redirectUri, resource, fetchImpl
      });
      this.setEntry(server.id, {
        ...(prev.secrets ? { secrets: prev.secrets } : {}),
        clientId, clientSecret, tokenEndpointAuthMethod: authMethod, useDcr,
        builtinClient: !!cfg.builtin,
        meta: {
          issuer: info.issuer, authorization_endpoint: meta.authorization_endpoint, token_endpoint: meta.token_endpoint,
          registration_endpoint: meta.registration_endpoint || '', resource, google, scope,
          redirect_uri: callback.redirectUri, discovered_at: Date.now()
        },
        token
      });
      return { ok: true, scope: token.scope || scope, expiresAt: token.expires_at, issuer: info.issuer, usedDcr: useDcr, google, builtinClient: !!cfg.builtin, hasRefresh: !!token.refresh_token };
    } finally {
      this.pending.delete(server.id);
      callback.close();
    }
  }

  logout(serverId) { this.clearEntry(serverId); }
}

module.exports = {
  OAuthError, createPkce, randomState, discover, registerClient, buildAuthorizationUrl, exchangeAuthorizationCode,
  refreshAccessToken, createCallbackServer, createLocalBox, createSystemBox, OAuthManager,
  parseResourceMetadataHeader, CLIENT_NAME, CALLBACK_PATH, isGoogleOAuth, googleAuthParams
};
