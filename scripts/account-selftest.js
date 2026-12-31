'use strict';
/* Fiók önteszt: Firebase REST és Google OAuth loopback, mock szerverekkel (hálózat nélkül). */
const http = require('http');
const assert = require('assert');
const account = require('../src/main/account');

const API_KEY = 'test-api-key';
const users = new Map(); // email -> { password, localId }
let refreshCalls = 0;
let idpCalls = 0;
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
function authError(res, code, message) { json(res, code, { error: { code: 400, message } }); }

const mock = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  const key = url.searchParams.get('key');
  if (p.startsWith('/v1/') && key !== API_KEY) return authError(res, 400, 'API_KEY_INVALID');
  if (p === '/v1/projects') {
    return json(res, 200, { projectId: 'treeai-test', authorizedDomains: ['localhost', 'treeai-test.firebaseapp.com'], idpConfig: [{ providerId: 'google.com' }] });
  }
  if (p === '/v1/accounts:signUp') {
    const b = JSON.parse(await readBody(req) || '{}');
    if (users.has(b.email)) return authError(res, 400, 'EMAIL_EXISTS');
    if (!b.password || b.password.length < 6) return authError(res, 400, 'WEAK_PASSWORD');
    users.set(b.email, { password: b.password, localId: 'uid_' + users.size });
    return json(res, 200, { idToken: 'id-1', refreshToken: 'refresh-1', localId: 'uid_' + (users.size - 1), email: b.email, expiresIn: '3600', emailVerified: false });
  }
  if (p === '/v1/accounts:signInWithPassword') {
    const b = JSON.parse(await readBody(req) || '{}');
    const u = users.get(b.email);
    if (!u) return authError(res, 400, 'EMAIL_NOT_FOUND');
    if (u.password !== b.password) return authError(res, 400, 'INVALID_PASSWORD');
    return json(res, 200, { idToken: 'id-2', refreshToken: 'refresh-2', localId: u.localId, email: b.email, expiresIn: '3600' });
  }
  if (p === '/v1/accounts:sendOobCode') {
    const b = JSON.parse(await readBody(req) || '{}');
    if (b.requestType !== 'PASSWORD_RESET' || !b.email) return authError(res, 400, 'INVALID_EMAIL');
    return json(res, 200, { email: b.email });
  }
  if (p === '/v1/accounts:signInWithIdp') {
    const b = JSON.parse(await readBody(req) || '{}');
    idpCalls++;
    if (!String(b.postBody || '').includes('id_token=mock-google-id-token')) return authError(res, 400, 'INVALID_IDP_RESPONSE');
    return json(res, 200, { idToken: 'id-google', refreshToken: 'refresh-google', localId: 'uid_google', email: 'google.user@example.com', displayName: 'Google Teszt', photoUrl: 'https://example.com/a.png', emailVerified: true, providerId: 'google.com', expiresIn: '3600' });
  }
  if (p === '/token') {
    const b = await readBody(req);
    if (!/grant_type=refresh_token/.test(b)) return json(res, 400, { error: { message: 'INVALID_GRANT_TYPE' } });
    refreshCalls++;
    return json(res, 200, { id_token: 'id-refreshed-' + refreshCalls, refresh_token: 'refresh-new', expires_in: '3600', user_id: 'uid_0', token_type: 'Bearer' });
  }
  if (p === '/oauth/token') {
    const b = await readBody(req);
    if (!/code=mock-code/.test(b) || !/client_id=gcid/.test(b)) return json(res, 400, { error: 'invalid_grant', error_description: 'Hibás kód' });
    return json(res, 200, { id_token: 'mock-google-id-token', access_token: 'ya29.mock', expires_in: 3600 });
  }
  if (p === '/oauth/auth') {
    // A "böngésző": azonnal visszairányít a loopback címre a kóddal.
    const redirect = url.searchParams.get('redirect_uri');
    const state = url.searchParams.get('state');
    res.writeHead(302, { Location: `${redirect}?code=mock-code&state=${encodeURIComponent(state)}` });
    return res.end();
  }
  return json(res, 404, { error: { message: 'NINCS_ILYEN: ' + p } });
});

(async () => {
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${mock.address().port}`;
  const urls = {
    identityBase: `${base}/v1`,
    tokenBase: `${base}`,
    googleAuthUrl: `${base}/oauth/auth`,
    googleTokenUrl: `${base}/oauth/token`
  };
  let cfg = {};
  const blobs = new Map();
  const vault = {
    getBlob: (n) => blobs.get(n) || '',
    setBlob: (n, v) => { if (v) blobs.set(n, v); else blobs.delete(n); }
  };
  const events = [];
  const emit = (ch, payload) => events.push({ ch, payload });
  let opened = null;
  let autoBrowse = true; // a "böngésző": ha false, a felhasználó nem fejezi be a bejelentkezést
  const setup = (over = {}) => account.init({
    getConfig: () => cfg, vault, emit, urls,
    openExternal: (url) => { opened = url; if (autoBrowse) fetch(url).catch(() => {}); },
    ...over
  });

  /* ------------------------ beépített Firebase konfig --------------------- */
  setup();
  const stBuiltin = account.status();
  assert.strictEqual(stBuiltin.configured, true, 'a beépített Firebase konfigurációval alapból konfigurált');
  assert.strictEqual(stBuiltin.builtin, true, 'jelzi, hogy a beépített projekt van használatban');
  assert.strictEqual(stBuiltin.projectId, 'treeai-app');
  assert.strictEqual(stBuiltin.authDomain, 'treeai-app.firebaseapp.com');
  assert.strictEqual(stBuiltin.googleEnabled, true, 'a beépített Google OAuth klienssel a Google bejelentkezés elérhető');
  assert.strictEqual(stBuiltin.signedIn, false);
  const builtinCfg = account.config();
  assert.ok(builtinCfg.apiKey && builtinCfg.appId && builtinCfg.storageBucket && builtinCfg.messagingSenderId, 'a beépített konfig minden mezője megvan');
  assert.strictEqual(builtinCfg.googleBuiltin, true, 'a Google OAuth kliens beépített');
  assert.ok(/\.apps\.googleusercontent\.com$/.test(builtinCfg.googleClientId), 'a beépített Google kliens-azonosító Google-os');
  /* A kliens-titok nem a forrásból jön: ha nincs beállítva (se környezeti változó, se .env,
     se build), a Google-bejelentkezés érthetően jelzi, a többi bejelentkezés működik. */
  const buildSecrets = require('../src/main/build-secrets');
  const savedSecretEnv = process.env.GOOGLE_CLIENT_SECRET;
  buildSecrets._ignoreFilesForTests(true);
  delete process.env.GOOGLE_CLIENT_SECRET;
  setup();
  assert.strictEqual(account.config().googleClientSecret, '', 'titok nélkül a beépített kliens-titok üres');
  assert.strictEqual(account.status().googleEnabled, true, 'a Google kliens-azonosító megvan (a gomb látszik)');
  assert.strictEqual(account.status().googleReady, false, 'titok nélkül a Google-bejelentkezés nem kész');
  await assert.rejects(() => account.signInWithGoogle({ timeoutMs: 1000 }), /hiányzik a Google OAuth kliens-titka \(GOOGLE_CLIENT_SECRET\)/, 'titok nélkül érthető hibaüzenet');
  process.env.GOOGLE_CLIENT_SECRET = '  selftest-secret-1234567890  ';
  setup();
  assert.strictEqual(account.config().googleClientSecret, 'selftest-secret-1234567890', 'a titok a környezeti változóból kerül be (levágva)');
  assert.strictEqual(account.status().googleReady, true, 'titokkal a Google-bejelentkezés kész');
  if (savedSecretEnv === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = savedSecretEnv;
  buildSecrets._ignoreFilesForTests(false);
  setup();
  // A beállításban üresre hagyott Google mezők is a beépített kliensre esnek vissza.
  setup({ getConfig: () => ({ apiKey: API_KEY, projectId: 'treeai-test', googleClientId: '', googleClientSecret: '' }) });
  assert.strictEqual(account.config().googleBuiltin, true, 'üres Google mező → beépített kliens');
  setup();
  /* ----------------------- saját (teszt) Firebase projekt ----------------- */

  cfg = { apiKey: API_KEY, authDomain: 'treeai-test.firebaseapp.com', projectId: 'treeai-test', appId: '1:1:web:1', googleClientId: 'gcid', googleClientSecret: 'gsec' };
  setup();
  const st0 = account.status();
  assert.strictEqual(st0.configured, true);
  assert.strictEqual(st0.projectId, 'treeai-test');
  assert.strictEqual(st0.googleEnabled, true, 'a Google bejelentkezés be van állítva');
  assert.strictEqual(st0.builtin, false, 'saját projekt esetén nem beépített');
  const conn = await account.checkConnection();
  assert.strictEqual(conn.ok, true, 'a kapcsolat-ellenőrzés eléri a Firebase-t');
  assert.strictEqual(conn.authEnabled, true);
  assert.strictEqual(conn.googleProviderEnabled, true, 'a Google szolgáltató engedélyezve van');
  assert.ok(conn.authorizedDomains.includes('localhost'), 'az engedélyezett domainek között van a localhost');

  /* ----------------------------- regisztráció ----------------------------- */
  await assert.rejects(() => account.signUp('nem-email', 'jelszo123'), /érvényes e-mail/);
  await assert.rejects(() => account.signUp('teszt@example.com', '123'), /legalább 6 karakter/);
  const up = await account.signUp('teszt@example.com', 'jelszo123');
  assert.strictEqual(up.ok, true);
  assert.strictEqual(up.user.email, 'teszt@example.com');
  let st = account.status();
  assert.strictEqual(st.signedIn, true, 'regisztráció után be van jelentkezve');
  assert.strictEqual(st.user.email, 'teszt@example.com');
  assert.strictEqual(st.user.provider, 'password');
  assert.ok(st.expiresAt && Date.parse(st.expiresAt) > Date.now(), 'van lejárati idő');
  assert.ok(blobs.get('account_session'), 'a munkamenet a vault-ba kerül');
  assert.ok(events.some((e) => e.ch === 'account:changed'), 'account:changed esemény ment');
  await assert.rejects(() => account.signUp('teszt@example.com', 'jelszo123'), /már van fiók/, 'dupla regisztráció magyar hibával');

  /* -------------------------- kijelentkezés, belépés ---------------------- */
  account.signOut();
  assert.strictEqual(account.status().signedIn, false, 'kijelentkezés után nincs bejelentkezve');
  assert.strictEqual(blobs.has('account_session'), false, 'a munkamenet törlődik a vault-ból');
  await assert.rejects(() => account.signIn('teszt@example.com', 'rossz-jelszo'), /Hibás jelszó/, 'rossz jelszó magyar hiba');
  await assert.rejects(() => account.signIn('nincs@example.com', 'jelszo123'), /Nincs ilyen e-mail címmel/, 'ismeretlen e-mail magyar hiba');
  const inn = await account.signIn('teszt@example.com', 'jelszo123');
  assert.strictEqual(inn.ok, true);
  assert.strictEqual(account.status().user.email, 'teszt@example.com');

  /* ------------------------------ jelszó-emlékeztető ---------------------- */
  const reset = await account.sendPasswordReset('teszt@example.com');
  assert.strictEqual(reset.ok, true, 'jelszó-visszaállító e-mail elküldve (mock)');

  /* ------------------------------ token frissítés ------------------------- */
  const tok1 = await account.getIdToken();
  assert.strictEqual(tok1, 'id-2', 'érvényes token visszaadva');
  // Lejárt munkamenet: a vault-ba tett régi lejáratú példány frissítést vált ki
  const saved = JSON.parse(blobs.get('account_session'));
  saved.expiresAt = new Date(Date.now() - 1000).toISOString();
  blobs.set('account_session', JSON.stringify(saved));
  setup();
  const tok2 = await account.getIdToken();
  assert.ok(refreshCalls >= 1, 'lejárt token esetén refresh történt');
  assert.strictEqual(tok2, 'id-refreshed-' + refreshCalls, 'a frissített token érkezik');
  assert.strictEqual(account.status().user.email, 'teszt@example.com', 'a felhasználó adatai megmaradnak');

  /* --------------------------- Google bejelentkezés ----------------------- */
  account.signOut();
  opened = null;
  const g = await account.signInWithGoogle({ timeoutMs: 15000 });
  assert.strictEqual(g.ok, true, 'Google bejelentkezés sikeres');
  assert.strictEqual(g.user.email, 'google.user@example.com');
  assert.strictEqual(g.user.provider, 'google.com');
  assert.strictEqual(g.user.displayName, 'Google Teszt');
  assert.strictEqual(g.user.emailVerified, true);
  assert.ok(idpCalls >= 1, 'a Firebase signInWithIdp meghívva');
  assert.ok(opened && opened.includes('client_id=gcid'), 'a Google bejelentkezés a megadott klienssel indult');
  assert.ok(opened.includes('redirect_uri=http%3A%2F%2F127.0.0.1%3A'), 'loopback visszairányítás');
  assert.ok(opened.includes('state='), 'van state védelem');
  assert.strictEqual(account.status().user.provider, 'google.com');
  // megszakítás
  autoBrowse = false;
  const pending = account.signInWithGoogle({ timeoutMs: 15000, port: 0 });
  await new Promise((r) => setTimeout(r, 150));
  account.cancelGoogle();
  await assert.rejects(() => pending, /megszakítva/, 'a Google bejelentkezés megszakítható');
  assert.strictEqual(account.status().user.provider, 'google.com', 'a megszakítás nem rontja a meglévő munkamenetet');
  autoBrowse = true;

  /* ------------------------------ hibaüzenetek ---------------------------- */
  assert.strictEqual(account.describeError({ error: { message: 'WEAK_PASSWORD' } }), 'A jelszó legalább 6 karakter legyen.');
  assert.strictEqual(account.describeError({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }), 'Hibás e-mail vagy jelszó.');
  assert.ok(account.describeError({ error: { message: 'VALAMI_ÚJ' } }, 'Nem sikerült').includes('VALAMI_ÚJ'), 'ismeretlen kódnál a kód is látszik');
  cfg = { ...cfg, apiKey: 'rossz-kulcs' };
  setup();
  await assert.rejects(() => account.signIn('teszt@example.com', 'jelszo123'), /érvénytelen/, 'rossz API kulcs magyar hiba');
  const connBad = await account.checkConnection();
  assert.strictEqual(connBad.ok, false, 'rossz API kulccsal a kapcsolat-ellenőrzés hibát jelez');
  assert.ok(/API kulcs/.test(connBad.message), 'a hibaüzenet magyarul szól az API kulcsról');
  account.signOut();
  mock.close();
  console.log('Fiók önteszt OK – beépített Firebase konfig, regisztráció, belépés, kijelentkezés, jelszó-emlékeztető, token frissítés, Google loopback, kapcsolat-ellenőrzés, magyar hibák.');
  process.exit(0);
})().catch((err) => {
  console.error('Fiók önteszt HIBA:', err);
  try { account.cancelGoogle(); } catch (_) { /* ignore */ }
  try { mock.close(); } catch (_) { /* ignore */ }
  process.exit(1);
});
