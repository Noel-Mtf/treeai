'use strict';
/*
 * TreeAI – Fiók (Firebase Authentication REST)
 * -------------------------------------------
 * A TreeAI saját Firebase projektje (treeai-app) van beépítve alapértelmezésként,
 * így a Beállítások → Fiók fülön nem kell megadni semmit. A projekt adatai ott
 * felülírhatók egy másik Firebase projekttel (apiKey, authDomain, projectId, appId).
 * A bejelentkezés a Firebase Identity Toolkit REST API-jával történik, így nem kell
 * külön SDK:
 *   - e-mail + jelszó: accounts:signUp / accounts:signInWithPassword
 *   - Google: OAuth 2.0 loopback (127.0.0.1) → id_token → accounts:signInWithIdp
 * A munkamenet (idToken, refreshToken) titkosítva, a vault-ban tárolódik.
 */
const http = require('http');
const crypto = require('crypto');
const { FIREBASE_WEB_CONFIG, GOOGLE_OAUTH } = require('./store');

const DEFAULTS = {
  identityBase: 'https://identitytoolkit.googleapis.com/v1',
  tokenBase: 'https://securetoken.googleapis.com/v1',
  googleAuthUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  googleTokenUrl: 'https://oauth2.googleapis.com/token'
};

let deps = null;
let session = null; // { idToken, refreshToken, localId, email, displayName, photoUrl, provider, expiresAt }
let pendingGoogle = null; // { server, state, timer, resolve, reject }

function init(options = {}) {
  deps = {
    getConfig: options.getConfig || (() => ({})),
    vault: options.vault || null,
    emit: options.emit || (() => {}),
    openExternal: options.openExternal || null,
    fetchImpl: options.fetchImpl || ((...a) => fetch(...a)),
    urls: { ...DEFAULTS, ...(options.urls || {}) }
  };
  session = null;
  try {
    const raw = deps.vault && deps.vault.getBlob ? deps.vault.getBlob('account_session') : '';
    if (raw) session = JSON.parse(raw);
  } catch (_) { session = null; }
  return module.exports;
}

function config() {
  const c = (deps && deps.getConfig()) || {};
  const pick = (key) => String(c[key] || '').trim() || String(FIREBASE_WEB_CONFIG[key] || '');
  const apiKey = pick('apiKey');
  return {
    apiKey,
    authDomain: pick('authDomain'),
    projectId: pick('projectId'),
    appId: pick('appId'),
    storageBucket: pick('storageBucket'),
    messagingSenderId: pick('messagingSenderId'),
    measurementId: pick('measurementId'),
    googleClientId: String(c.googleClientId || '').trim() || String(GOOGLE_OAUTH.clientId || ''),
    googleClientSecret: String(c.googleClientSecret || '').trim() || String(GOOGLE_OAUTH.clientSecret || ''),
    googleBuiltin: (String(c.googleClientId || '').trim() || String(GOOGLE_OAUTH.clientId || '')) === GOOGLE_OAUTH.clientId,
    configured: !!apiKey,
    builtin: apiKey === FIREBASE_WEB_CONFIG.apiKey && pick('projectId') === FIREBASE_WEB_CONFIG.projectId
  };
}

function saveSession(next) {
  session = next;
  try {
    if (deps.vault && deps.vault.setBlob) deps.vault.setBlob('account_session', next ? JSON.stringify(next) : '');
  } catch (_) { /* ignore */ }
  try { deps.emit('account:changed', status()); } catch (_) { /* ignore */ }
}

function publicUser(s) {
  if (!s) return null;
  return {
    localId: s.localId || '', email: s.email || '', displayName: s.displayName || '',
    photoUrl: s.photoUrl || '', provider: s.provider || '', emailVerified: !!s.emailVerified
  };
}

function status() {
  const c = config();
  const signedIn = !!(session && (session.idToken || session.refreshToken));
  return {
    configured: c.configured, projectId: c.projectId, authDomain: c.authDomain,
    builtin: c.builtin,
    googleEnabled: !!c.googleClientId,
    // A Google-bejelentkezés csak akkor indul, ha a kliens-azonosító mellett a
    // kliens-titok is megvan (a forrásban nincs benne: build időben / .env-ből jön).
    googleReady: !!(c.googleClientId && c.googleClientSecret),
    signedIn, user: signedIn ? publicUser(session) : null,
    expiresAt: signedIn ? session.expiresAt || null : null
  };
}

function describeError(payload, fallback) {
  const code = payload && payload.error && payload.error.message ? String(payload.error.message) : '';
  const map = {
    EMAIL_NOT_FOUND: 'Nincs ilyen e-mail címmel regisztrált fiók.',
    INVALID_PASSWORD: 'Hibás jelszó.',
    INVALID_LOGIN_CREDENTIALS: 'Hibás e-mail vagy jelszó.',
    EMAIL_EXISTS: 'Ezzel az e-mail címmel már van fiók.',
    WEAK_PASSWORD: 'A jelszó legalább 6 karakter legyen.',
    INVALID_EMAIL: 'Érvénytelen e-mail cím.',
    MISSING_PASSWORD: 'Add meg a jelszót.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Túl sok próbálkozás, próbáld később.',
    OPERATION_NOT_ALLOWED: 'Ez a bejelentkezési mód nincs engedélyezve a Firebase projektben.',
    API_KEY_INVALID: 'A Firebase API kulcs érvénytelen.',
    INVALID_API_KEY: 'A Firebase API kulcs érvénytelen.',
    USER_DISABLED: 'A fiók le van tiltva.',
    CONFIGURATION_NOT_FOUND: 'A Firebase projektben a bejelentkezés (Authentication) még nincs bekapcsolva. A Firebase konzolban: Authentication → Kezdés, majd a Sign-in method fülön engedélyezd az E-mail/jelszó és a Google módot.',
    PROJECT_NOT_FOUND: 'A Firebase projekt nem található.',
    UNAUTHORIZED_DOMAIN: 'Ez a cím nincs a Firebase projekt engedélyezett domainjei között.',
    INVALID_IDP_RESPONSE: 'A Google válasza érvénytelen volt, próbáld újra.',
    MISSING_OR_INVALID_NONCE: 'A Google bejelentkezés ellenőrzése nem sikerült, próbáld újra.',
    INVALID_ID_TOKEN: 'A Google azonosító érvénytelen vagy lejárt, próbáld újra.'
  };
  if (code && map[code]) return map[code];
  return code ? `${fallback || 'Hiba'}: ${code}` : (fallback || 'Ismeretlen hiba');
}

async function postJson(url, body) {
  let res;
  try {
    res = await deps.fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (err) {
    throw new Error('Nem érhető el a Firebase (hálózati hiba).');
  }
  let data = {};
  try { data = await res.json(); } catch (_) { data = {}; }
  return { ok: res.ok, status: res.status, data };
}

function sessionFromAuth(data, provider) {
  const expiresIn = Number(data.expiresIn || 3600);
  return {
    idToken: data.idToken || '',
    refreshToken: data.refreshToken || '',
    localId: data.localId || data.userId || '',
    email: data.email || '',
    displayName: data.displayName || '',
    photoUrl: data.photoUrl || '',
    emailVerified: !!data.emailVerified,
    provider,
    expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString()
  };
}

function requireConfig() {
  const c = config();
  if (!c.configured) throw new Error('Előbb add meg a Firebase projekt adatait (API kulcs) a Beállítások → Fiók fülön.');
  return c;
}

/*
 * Kapcsolat-ellenőrzés: a beépített (vagy felülírt) Firebase projekt állapotát
 * kérdezi le a nyilvános getProjectConfig végponttal. Ha a projektben az
 * Authentication nincs bekapcsolva, a Firebase CONFIGURATION_NOT_FOUND-ot ad.
 */
async function checkConnection() {
  const c = config();
  if (!c.configured) return { ok: false, authEnabled: false, builtin: false, projectId: c.projectId, message: 'Nincs megadva Firebase API kulcs.' };
  let res;
  try {
    res = await deps.fetchImpl(`${deps.urls.identityBase}/projects?key=${encodeURIComponent(c.apiKey)}&fields=projectId,authorizedDomains,idpConfig`, { method: 'GET' });
  } catch (_) {
    return { ok: false, authEnabled: false, builtin: c.builtin, projectId: c.projectId, message: 'Nem érhető el a Firebase (hálózati hiba).' };
  }
  let data = {};
  try { data = await res.json(); } catch (_) { data = {}; }
  if (res.ok) {
    const idps = Array.isArray(data.idpConfig) ? data.idpConfig : [];
    const googleIdp = idps.find((x) => /google\.com/i.test(String(x.providerId || x.idpId || '')));
    return {
      ok: true, authEnabled: true, builtin: c.builtin, projectId: c.projectId,
      authorizedDomains: Array.isArray(data.authorizedDomains) ? data.authorizedDomains : [],
      googleProviderEnabled: !!googleIdp,
      message: 'A Firebase projekt elérhető, az Authentication be van kapcsolva.'
    };
  }
  const code = String((data.error && data.error.message) || '').split(' ')[0];
  const authOff = /CONFIGURATION_NOT_FOUND|PROJECT_NOT_FOUND/i.test(code);
  return {
    ok: false, authEnabled: false, builtin: c.builtin, projectId: c.projectId, code,
    message: describeError(data, 'A Firebase projekt nem érhető el')
  };
}

async function signUp(email, password) {
  const c = requireConfig();
  const mail = String(email || '').trim();
  if (!mail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new Error('Adj meg egy érvényes e-mail címet.');
  if (!password || String(password).length < 6) throw new Error('A jelszó legalább 6 karakter legyen.');
  const r = await postJson(`${deps.urls.identityBase}/accounts:signUp?key=${encodeURIComponent(c.apiKey)}`, { email: mail, password: String(password), returnSecureToken: true });
  if (!r.ok) throw new Error(describeError(r.data, 'A regisztráció nem sikerült'));
  const s = sessionFromAuth(r.data, 'password');
  saveSession(s);
  return { ok: true, user: publicUser(s) };
}

async function signIn(email, password) {
  const c = requireConfig();
  const mail = String(email || '').trim();
  if (!mail) throw new Error('Add meg az e-mail címed.');
  if (!password) throw new Error('Add meg a jelszót.');
  const r = await postJson(`${deps.urls.identityBase}/accounts:signInWithPassword?key=${encodeURIComponent(c.apiKey)}`, { email: mail, password: String(password), returnSecureToken: true });
  if (!r.ok) throw new Error(describeError(r.data, 'A bejelentkezés nem sikerült'));
  const s = sessionFromAuth(r.data, 'password');
  saveSession(s);
  return { ok: true, user: publicUser(s) };
}

async function sendPasswordReset(email) {
  const c = requireConfig();
  const mail = String(email || '').trim();
  if (!mail) throw new Error('Add meg az e-mail címed.');
  const r = await postJson(`${deps.urls.identityBase}/accounts:sendOobCode?key=${encodeURIComponent(c.apiKey)}`, { requestType: 'PASSWORD_RESET', email: mail });
  if (!r.ok) throw new Error(describeError(r.data, 'A jelszó-visszaállító e-mail nem küldhető el'));
  return { ok: true };
}

async function refreshSession() {
  if (!session || !session.refreshToken) throw new Error('Nincs bejelentkezve.');
  const c = requireConfig();
  let res;
  try {
    res = await deps.fetchImpl(`${deps.urls.tokenBase}/token?key=${encodeURIComponent(c.apiKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(session.refreshToken)}`
    });
  } catch (_) { throw new Error('Nem érhető el a Firebase (hálózati hiba).'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (/INVALID_REFRESH_TOKEN|TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND/i.test(String(data.error && data.error.message))) saveSession(null);
    throw new Error(describeError(data, 'A munkamenet megújítása nem sikerült'));
  }
  const next = {
    ...session,
    idToken: data.id_token || session.idToken,
    refreshToken: data.refresh_token || session.refreshToken,
    localId: data.user_id || session.localId,
    expiresAt: new Date(Date.now() + Number(data.expires_in || 3600) * 1000).toISOString()
  };
  saveSession(next);
  return next;
}

async function getIdToken() {
  if (!session) return '';
  const exp = Date.parse(session.expiresAt || 0);
  if (session.idToken && exp && exp - Date.now() > 60000) return session.idToken;
  if (session.refreshToken) {
    try { const next = await refreshSession(); return next.idToken || ''; } catch (_) { return session.idToken || ''; }
  }
  return session.idToken || '';
}

function signOut() {
  cancelGoogle();
  saveSession(null);
  return { ok: true };
}

/* --------------------------- Google bejelentkezés ------------------------ */

function cancelGoogle() {
  if (!pendingGoogle) return;
  const p = pendingGoogle;
  pendingGoogle = null;
  try { clearTimeout(p.timer); } catch (_) { /* ignore */ }
  try { p.server.close(); } catch (_) { /* ignore */ }
  try { p.reject(new Error('A Google bejelentkezés megszakítva.')); } catch (_) { /* ignore */ }
}

function htmlPage(title, text) {
  return `<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>${title}</title><style>body{font-family:Segoe UI,system-ui,sans-serif;background:#f5f3ee;color:#23251f;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}div{max-width:460px;padding:32px;background:#fff;border-radius:16px;box-shadow:0 10px 40px rgba(0,0,0,.08);text-align:center}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#5c6157}</style></head><body><div><h1>${title}</h1><p>${text}</p></div></body></html>`;
}

/*
 * A Google OAuth loopback folyamat. A választott böngészőben nyílik meg a Google
 * bejelentkezés, majd a 127.0.0.1-en futó kis szerver kapja meg a kódot.
 * A függvény a bejelentkezés befejezéséig vár (max. 5 perc).
 */
function signInWithGoogle({ timeoutMs = 300000, port = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let c;
    try { c = requireConfig(); } catch (err) { reject(err); return; }
    if (!c.googleClientId) { reject(new Error('A Google bejelentkezéshez Google OAuth kliens azonosító kell. A Firebase konzolban: Authentication → Sign-in method → Google engedélyezése, majd a „Web SDK configuration” Web client ID-jét másold ide a Beállítások → Fiók fülre.')); return; }
    if (!c.googleClientSecret) { reject(new Error('A Google-bejelentkezéshez hiányzik a Google OAuth kliens-titka (GOOGLE_CLIENT_SECRET). Fejlesztéskor tedd a projekt .env fájljába (GOOGLE_CLIENT_SECRET=…, lásd .env.example), a kész buildbe pedig a GitHub Secrets közül kerül be; vagy add meg a Beállítások → Fiók fülön. Az e-mail + jelszó bejelentkezés és az app többi része ettől függetlenül működik.')); return; }
    cancelGoogle();
    const state = crypto.randomBytes(16).toString('hex');
    let redirectUri = '';
    const server = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
        const error = u.searchParams.get('error');
        const code = u.searchParams.get('code');
        const gotState = u.searchParams.get('state');
        if (error) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(htmlPage('A bejelentkezés nem sikerült', 'Bezárhatod ezt a lapot, és visszatérhetsz a TreeAI-hoz.'));
          const p = pendingGoogle; pendingGoogle = null;
          if (p) { clearTimeout(p.timer); try { p.server.close(); } catch (_) { /* ignore */ } p.reject(new Error('A Google bejelentkezést megszakítottad.')); }
          return;
        }
        if (!code || gotState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(htmlPage('Érvénytelen válasz', 'Indítsd újra a bejelentkezést a TreeAI-ból.'));
          return;
        }
        const p = pendingGoogle;
        try {
          const tokenRes = await deps.fetchImpl(deps.urls.googleTokenUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `code=${encodeURIComponent(code)}&client_id=${encodeURIComponent(c.googleClientId)}&client_secret=${encodeURIComponent(c.googleClientSecret || '')}&redirect_uri=${encodeURIComponent(redirectUri)}&grant_type=authorization_code`
          });
          const tokenData = await tokenRes.json().catch(() => ({}));
          if (!tokenRes.ok || !tokenData.id_token) throw new Error((tokenData.error_description || tokenData.error || 'A Google token nem érkezett meg.'));
          const idp = await postJson(`${deps.urls.identityBase}/accounts:signInWithIdp?key=${encodeURIComponent(c.apiKey)}`, {
            requestUri: redirectUri,
            postBody: `id_token=${encodeURIComponent(tokenData.id_token)}&providerId=google.com`,
            returnSecureToken: true
          });
          if (!idp.ok) throw new Error(describeError(idp.data, 'A Google bejelentkezés nem sikerült'));
          const s = sessionFromAuth(idp.data, 'google.com');
          if (!s.displayName && idp.data.firstName) s.displayName = [idp.data.firstName, idp.data.lastName].filter(Boolean).join(' ');
          if (!s.photoUrl && idp.data.photoUrl) s.photoUrl = idp.data.photoUrl;
          saveSession(s);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(htmlPage('Sikeres bejelentkezés', 'Bezárhatod ezt a lapot, és visszatérhetsz a TreeAI-hoz.'));
          pendingGoogle = null;
          if (p) { clearTimeout(p.timer); try { p.server.close(); } catch (_) { /* ignore */ } p.resolve({ ok: true, user: publicUser(s) }); }
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(htmlPage('A bejelentkezés nem sikerült', 'Bezárhatod ezt a lapot, és visszatérhetsz a TreeAI-hoz.'));
          pendingGoogle = null;
          if (p) { clearTimeout(p.timer); try { p.server.close(); } catch (_) { /* ignore */ } p.reject(err); }
        }
      } catch (err) {
        try { res.writeHead(500); res.end(); } catch (_) { /* ignore */ }
      }
    });
    server.on('error', (err) => { pendingGoogle = null; reject(new Error('Nem sikerült elindítani a bejelentkezés fogadását: ' + err.message)); });
    server.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port;
      redirectUri = `http://127.0.0.1:${actualPort}/callback`;
      const url = `${deps.urls.googleAuthUrl}?client_id=${encodeURIComponent(c.googleClientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent('openid email profile')}&state=${state}&access_type=online&prompt=select_account`;
      const timer = setTimeout(() => {
        const p = pendingGoogle; pendingGoogle = null;
        try { p && p.server.close(); } catch (_) { /* ignore */ }
        if (p) p.reject(new Error('A Google bejelentkezés időtúllépés miatt lejárt.'));
      }, timeoutMs);
      pendingGoogle = { server, state, timer, resolve, reject };
      try {
        if (deps.openExternal) deps.openExternal(url);
      } catch (_) { /* ignore */ }
      // A tesztek a googleAuthUrl-t saját mock szerverre állítják, és a folyamatot
      // a server 'listening' után a mock oldal automatikusan végigviszi.
    });
  });
}

module.exports = {
  init, status, config, checkConnection, signUp, signIn, sendPasswordReset, refreshSession, getIdToken, signOut,
  signInWithGoogle, cancelGoogle, describeError, publicUser,
  setGoogleSecret: (s) => { if (deps) deps.googleSecret = String(s || ''); },
  _pending: () => pendingGoogle
};
