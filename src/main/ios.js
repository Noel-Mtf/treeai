'use strict';
/*
 * TreeAI 0.4.8 – iOS ingyenes útjai.
 *
 * Minden, ami az iPhone-os app elkészítéséhez INGYEN kell (kártya és telefonszám nélkül):
 *   1. Expo/EAS felhőbeli build: a felhasználó ingyenes Expo fiókjával (e-mail vagy GitHub) a TreeAI
 *      elindítja az `eas build -p ios --profile preview` buildet, követi az állapotát és letölti a kész
 *      .ipa-t a projekt mappájába. A bejelentkezés böngészőben történik (`expo login`), a munkamenet
 *      titkosítva (a vault blobjaiban) is megőrződik. Kézi token (EXPO_TOKEN) is megadható.
 *   2. xtool (Linux / WSL / Windows): ingyenes Apple ID-val közvetlen telepítés a saját iPhone-ra,
 *      a SwiftUI forrásból (SwiftPM csomag). A telepítés 7 napig érvényes – a TreeAI figyelmeztet.
 *   3. Codemagic (GitHub fiókkal, kártya nélkül, havi 250 ingyenes macOS perc) és GitHub Actions
 *      macOS runner (nyilvános repónál ingyenes) – a magyarázat és a kész workflow.
 *   4. Ami fizetős (Apple Developer Program 99 USD/év, TestFlight, App Store): csak jelzés, a TreeAI
 *      soha nem kér kártyaadatot.
 *
 * A hálózati és parancsfuttató réteg cserélhető (deps), így az önteszt Electron és internet nélkül,
 * utánzattal végigpróbálja az egész folyamatot.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const https = require('https');
const http = require('http');

const EXPO_SIGNUP = 'https://expo.dev/signup';
const EXPO_LOGIN = 'https://expo.dev/login';
const EXPO_TOKENS = 'https://expo.dev/settings/access-tokens';
const XTOOL_SITE = 'https://xtool.sh/documentation/xtool/installation-linux/';
const XTOOL_GITHUB = 'https://github.com/xtool-org/xtool/releases';
const CODEMAGIC_SITE = 'https://codemagic.io/signup';
const GITHUB_ACTIONS_DOC = 'https://docs.github.com/actions';
const APPLE_DEV = 'https://developer.apple.com/programs/';

const XTOOL_DAYS = 7;
const MAX_LOG = 6000;
const S = {
  dataDir: '', emit: () => {}, vault: null, deps: null,
  cache: { codemagic: null, codemagicAt: 0 }
};

/* ------------------------------ alap eszközök ------------------------------ */

function which(cmd) {
  const tool = process.platform === 'win32' ? 'where' : 'which';
  try {
    const r = spawnSync(tool, [cmd], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
    if (r.status === 0) {
      const line = String(r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
      return line || '';
    }
  } catch (_) { /* ignore */ }
  return '';
}

function runSync(cmd, args, opts = {}) {
  const t0 = Date.now();
  let r;
  try {
    r = spawnSync(cmd, args, {
      cwd: opts.cwd, env: opts.env || process.env, encoding: 'utf8',
      maxBuffer: 48 * 1024 * 1024, timeout: opts.timeout || 5 * 60 * 1000,
      shell: !!opts.shell, windowsHide: true
    });
  } catch (err) {
    return { code: -1, out: '', stdout: '', stderr: '', seconds: 0, error: String((err && err.message) || err) };
  }
  const stdout = String(r.stdout || '');
  const stderr = String(r.stderr || '');
  return {
    code: r.status == null ? -1 : r.status, out: stdout + stderr, stdout, stderr,
    seconds: Math.round((Date.now() - t0) / 100) / 10, error: r.error ? String(r.error.message || r.error) : ''
  };
}

function runAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let stdout = '';
    let stderr = '';
    let child;
    const done = (code, error) => resolve({
      code: code == null ? -1 : code, out: stdout + stderr, stdout, stderr,
      seconds: Math.round((Date.now() - t0) / 100) / 10, error: error ? String(error.message || error) : ''
    });
    try {
      child = spawn(cmd, args, {
        cwd: opts.cwd, env: opts.env || process.env, shell: !!opts.shell, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) { done(-1, err); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { /* ignore */ } }, opts.timeout || 5 * 60 * 1000);
    if (child.stdout) child.stdout.on('data', (d) => { stdout += String(d); if (stdout.length > 2e6) stdout = stdout.slice(-1e6); });
    if (child.stderr) child.stderr.on('data', (d) => { stderr += String(d); if (stderr.length > 2e6) stderr = stderr.slice(-1e6); });
    child.on('error', (err) => { clearTimeout(timer); done(-1, err); });
    child.on('close', (code) => { clearTimeout(timer); done(code, null); });
  });
}

function requestStream(url, opts = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (err) { reject(new Error('Érvénytelen cím: ' + url)); return; }
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(u, { method: 'GET', headers: { 'User-Agent': 'TreeAI', ...(opts.headers || {}) } }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirects < 6) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        requestStream(next, opts, redirects + 1).then(resolve, reject);
        return;
      }
      resolve({ res, status });
    });
    req.on('error', reject);
    req.setTimeout(opts.timeout || 60000, () => { try { req.destroy(new Error('Időtúllépés.')); } catch (_) { /* ignore */ } });
    req.end();
  });
}

async function httpGet(url, opts = {}) {
  const { res, status } = await requestStream(url, opts);
  let body = '';
  await new Promise((resolve) => {
    res.setEncoding('utf8');
    res.on('data', (d) => { body += d; if (body.length > 2e6) body = body.slice(-1e6); });
    res.on('end', resolve);
    res.on('error', resolve);
  });
  return { status, body };
}

async function httpDownload(url, dest, opts = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const { res, status } = await requestStream(url, { timeout: opts.timeout || 10 * 60 * 1000 });
  if (status !== 200) { try { res.resume(); } catch (_) { /* ignore */ } return { ok: false, status, size: 0 }; }
  const tmp = dest + '.part';
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(tmp);
    res.on('data', (d) => { try { if (opts.onProgress) opts.onProgress(d.length); } catch (_) { /* ignore */ } });
    res.pipe(ws);
    ws.on('finish', resolve);
    ws.on('error', reject);
    res.on('error', reject);
  });
  fs.renameSync(tmp, dest);
  return { ok: true, status, size: fs.statSync(dest).size };
}

function defaultDeps() {
  return {
    which, runSync, runAsync, httpGet, httpDownload,
    homedir: () => os.homedir(),
    openTerminal: defaultOpenTerminal
  };
}
function deps() { if (!S.deps) S.deps = defaultDeps(); return S.deps; }

function init(opts = {}) {
  S.dataDir = opts.dataDir || S.dataDir || '';
  S.emit = typeof opts.emit === 'function' ? opts.emit : S.emit;
  S.vault = opts.vault || S.vault;
  S.cache = { codemagic: null, codemagicAt: 0 };
}

function tail(s, n = MAX_LOG) { const t = String(s || ''); return t.length > n ? t.slice(-n) : t; }
function stripAnsi(s) { return String(s || '').replace(/\x1b\[[0-9;]*m/g, ''); }
function lastLine(s) { const lines = stripAnsi(s).split(/\r?\n/).map((x) => x.trim()).filter(Boolean); return lines.length ? lines[lines.length - 1] : ''; }
function mask(t) { const v = String(t || ''); if (!v) return ''; return v.length <= 8 ? '••••' : v.slice(0, 3) + '••••' + v.slice(-3); }
function vaultHas(name) { try { return !!(S.vault && S.vault.hasBlob(name)); } catch (_) { return false; } }
function vaultGet(name) { try { return (S.vault && S.vault.hasBlob(name) && S.vault.getBlob(name)) || ''; } catch (_) { return ''; } }
function vaultSet(name, value) { try { if (S.vault) S.vault.setBlob(name, value); } catch (_) { /* ignore */ } }
function vaultDel(name) { try { if (S.vault) S.vault.deleteBlob(name); } catch (_) { /* ignore */ } }

/* A CLI-kimenetéből az utolsó JSON objektum/tömb kinyerése (a naplósorok keveredhetnek). */
function extractJson(text) {
  const s = stripAnsi(String(text || ''));
  const tries = [s.trim()];
  const first = s.indexOf('{'); const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) tries.push(s.slice(first, last + 1));
  const firstA = s.indexOf('['); const lastA = s.lastIndexOf(']');
  if (firstA >= 0 && lastA > firstA) tries.push(s.slice(firstA, lastA + 1));
  for (const t of tries) {
    if (!t) continue;
    try { const j = JSON.parse(t); if (j && typeof j === 'object') return j; } catch (_) { /* próbáld a következőt */ }
  }
  /* Soronként: az utolsó sor, ami önmagában érvényes JSON. */
  const lines = s.split(/\r?\n/).map((x) => x.trim()).filter((x) => x.startsWith('{') || x.startsWith('['));
  for (let i = lines.length - 1; i >= 0; i--) {
    try { const j = JSON.parse(lines[i]); if (j && typeof j === 'object') return j; } catch (_) { /* ignore */ }
  }
  return null;
}

/* ------------------------------ Expo munkamenet ------------------------------ */

function expoStatePath() { return path.join(deps().homedir(), '.expo', 'state.json'); }

function findKey(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return '';
  if (typeof obj[key] === 'string' && obj[key]) return obj[key];
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') { const r = findKey(v, key, depth + 1); if (r) return r; }
  }
  return '';
}

function readExpoState() {
  try {
    const file = expoStatePath();
    if (!fs.existsSync(file)) return { sessionSecret: '', username: '', email: '' };
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      sessionSecret: findKey(j, 'sessionSecret') || findKey(j, 'accessToken') || '',
      username: findKey(j, 'username') || '',
      email: findKey(j, 'email') || ''
    };
  } catch (_) { return { sessionSecret: '', username: '', email: '' }; }
}

/* Ki van-e jelentkezve: EXPO_TOKEN (környezet vagy vault), vagy a CLI munkamenete (state.json / vault). */
function expoAuth() {
  const envToken = String(process.env.EXPO_TOKEN || '').trim();
  const vaultToken = vaultGet('expoToken');
  const st = readExpoState();
  const session = st.sessionSecret || vaultGet('expoSession');
  const token = envToken || vaultToken;
  const username = (vaultHas('expoUser') && vaultGet('expoUser')) || st.username || '';
  return {
    loggedIn: !!(token || session), token, session, username,
    email: st.email || '',
    source: envToken ? 'env' : vaultToken ? 'vault' : session ? 'cli' : ''
  };
}

function cliEnv(auth) {
  const env = { ...process.env };
  const a = auth || expoAuth();
  if (a.token) env.EXPO_TOKEN = a.token; else delete env.EXPO_TOKEN;
  env.CI = '1';
  env.EXPO_NO_TELEMETRY = '1';
  return env;
}

const NEED_EXPO = 'Az iOS app felhőben fordul: az ingyenes Expo/EAS fiókkal (kártya és telefonszám nélkül) a TreeAI elkészíti a buildet. Most nincs bejelentkezve Expo fiók – kattints az „Expo bejelentkezés” gombra (a böngészőben belépsz vagy regisztrálsz e-maillel / GitHubbal), vagy add meg az Expo tokened. A projekt közben kész az ios/ mappában. A végleges iPhone-telepítés/App Store Apple Developer Programot igényel (99 USD/év, kártya) – ezt a TreeAI nem kéri.';

function npxOf() { return deps().which('npx'); }
function npxArgs(args) { return ['--yes', ...args]; }

/* Böngészős bejelentkezés: az Expo CLI megnyitja az expo.dev bejelentkező oldalát, a végén a
 * munkamenet a ~/.expo/state.json-ba kerül (a CLI és az EAS CLI közösen használja). */
async function expoLogin() {
  const d = deps();
  const npx = npxOf();
  if (!npx) return { ok: false, message: 'A böngészős Expo-belépéshez Node.js kell (az npx parancs). Telepítsd a Node.js-t a nodejs.org oldalról, majd próbáld újra – addig a tokened kézzel is megadhatod.' };
  const r = await d.runAsync(npx, npxArgs(['expo@latest', 'login']), {
    timeout: 10 * 60 * 1000, shell: process.platform === 'win32', env: { ...process.env, EXPO_NO_TELEMETRY: '1' }
  });
  const st = readExpoState();
  if (st.sessionSecret) {
    vaultSet('expoSession', st.sessionSecret);
    if (st.username) vaultSet('expoUser', st.username);
    S.emit('ios:changed');
    const who = st.username || st.email || '';
    return { ok: true, username: who, message: `Bejelentkeztél az Expo fiókodba${who ? ` (${who})` : ''}. Most már indíthatod a felhőbeli iOS buildet.` };
  }
  const out = stripAnsi(r.out || '').trim();
  return {
    ok: false, log: tail(out),
    message: 'A böngészős belépés nem fejeződött be (nem jelent meg a munkamenet). Próbáld újra, vagy nyisd meg az ' + EXPO_LOGIN + ' oldalt, és onnan a Beállítások → Access Tokens alatt készíts tokent, majd írd be ide: ' + EXPO_TOKENS + (out ? ` – a CLI üzenete: ${tail(out, 300)}` : '')
  };
}

async function expoLogout() {
  const npx = npxOf();
  if (npx) { try { await deps().runAsync(npx, npxArgs(['expo@latest', 'logout']), { timeout: 90000, shell: process.platform === 'win32' }); } catch (_) { /* ignore */ } }
  /* Ha a CLI kimaradt vagy nem törölte, a helyi munkamenet-fájlt is eltávolítjuk – különben a kilépés után
   * is bejelentkezettnek látná a TreeAI (az expoAuth a state.json-t is olvassa). */
  try { const f = expoStatePath(); if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) { /* ignore */ }
  vaultDel('expoSession'); vaultDel('expoUser'); vaultDel('expoToken');
  S.cache.codemagic = null;
  S.emit('ios:changed');
  return { ok: true, message: 'Kijelentkeztél az Expo fiókból (a tárolt token törölve).' };
}

/* Kézi token (EXPO_TOKEN) megadása: ellenőrzés az EAS CLI „whoami” parancsával, majd titkosított tárolás. */
async function expoSetToken(token) {
  const t = String(token || '').trim();
  if (!t) return { ok: false, message: 'Írd be az Expo tokent (expo.dev → Settings → Access Tokens).' };
  if (!/^[A-Za-z0-9_.-]{16,}$/.test(t)) return { ok: false, message: 'Ez nem tűnik Expo tokennak (rövid vagy érvénytelen karakterek). Az expo.dev → Settings → Access Tokens oldalon készíthetsz újat.' };
  const npx = npxOf();
  if (!npx) return { ok: false, message: 'A token ellenőrzéséhez Node.js kell (npx).' };
  const r = await deps().runAsync(npx, npxArgs(['eas-cli@latest', 'whoami']), { timeout: 180000, shell: process.platform === 'win32', env: { ...process.env, EXPO_TOKEN: t, CI: '1' } });
  const out = stripAnsi(r.out || '').trim();
  if (r.code !== 0) {
    return { ok: false, log: tail(out), message: 'Az Expo nem fogadta el a tokent' + (out ? `: ${tail(out, 200)}` : '.') + ' Ellenőrizd, hogy az expo.dev → Settings → Access Tokens oldalon készült-e.' };
  }
  const username = lastLine(out) || '';
  vaultSet('expoToken', t);
  if (username) vaultSet('expoUser', username);
  S.emit('ios:changed');
  return { ok: true, username, message: `Az Expo token mentve${username ? ` – bejelentkezve: ${username}` : ''}.` };
}

/* ------------------------------ EAS felhőbeli build ------------------------------ */

function readAppJson(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8'));
    const e = (j && j.expo) || {};
    const eas = (e.extra && e.extra.eas) || {};
    return { owner: String(e.owner || ''), slug: String(e.slug || ''), projectId: String(eas.projectId || ''), name: String(e.name || '') };
  } catch (_) { return { owner: '', slug: '', projectId: '', name: '' }; }
}

/* Az EAS projekt összekapcsolása (app.json → extra.eas.projectId). Ha már megvan, nem hívjuk a CLI-t. */
async function ensureEasProject(dir) {
  const before = readAppJson(dir);
  if (before.projectId) return { ok: true, projectId: before.projectId, owner: before.owner, slug: before.slug, linked: true };
  const npx = npxOf();
  if (!npx) return { ok: false, log: '', message: 'A felhőbeli buildhez Node.js (npx) kell.' };
  const r = await deps().runAsync(npx, npxArgs(['eas-cli@latest', 'project:init', '--non-interactive']), {
    cwd: dir, env: cliEnv(), timeout: 6 * 60 * 1000, shell: process.platform === 'win32'
  });
  const after = readAppJson(dir);
  if (after.projectId) return { ok: true, projectId: after.projectId, owner: after.owner, slug: after.slug, linked: true, log: tail(r.out, 2000) };
  return { ok: false, log: tail(r.out, 2000), message: diagnoseIos(r.out) || 'Az EAS projektet nem sikerült összekapcsolni (expo.dev fiók, hálózat).' };
}

function buildPageUrl(b, meta) {
  if (b && b.webPageUrl) return String(b.webPageUrl);
  if (b && b.id && meta && meta.owner && meta.slug) return `https://expo.dev/accounts/${meta.owner}/projects/${meta.slug}/builds/${b.id}`;
  return '';
}

function ipaUrlOf(b) {
  if (!b) return '';
  const a = b.artifacts || {};
  return String(a.buildUrl || a.applicationArchiveUrl || a.buildUrl || '') || '';
}

function normalizeStatus(s) {
  const v = String(s || '').toLowerCase();
  if (v === 'finished') return 'finished';
  if (v === 'errored' || v === 'error') return 'errored';
  if (v === 'canceled' || v === 'cancelled') return 'canceled';
  if (v === 'in-progress' || v === 'in_progress') return 'in-progress';
  if (v === 'in-queue' || v === 'in_queue') return 'in-queue';
  return v || 'new';
}

function statusLabel(s) {
  const n = normalizeStatus(s);
  return ({ new: 'várakozik', 'in-queue': 'sorban áll', 'in-progress': 'fut a felhőben', finished: 'kész', errored: 'hiba', canceled: 'megszakítva' })[n] || n;
}

/* Ismert hibák magyar magyarázata. */
function diagnoseIos(log) {
  const t = String(log || '');
  if (/Apple Developer|not registered|no credentials|Credentials are not set|Provisioning profile/i.test(t)) {
    return 'Az eszközre szóló .ipa-hoz Apple Developer fiók (fizetős, 99 USD/év) kell az EAS-nál. Ingyenesen: „Szimulátor build” (Apple fiók nélkül, a böngészős iOS szimulátorban próbálható), vagy a SwiftUI forrás telepítése ingyenes Apple ID-val xtool-lal (7 naponta újraírva).';
  }
  if (/EXPO_TOKEN|not logged in|You are not logged in|unauthorized|401/i.test(t)) {
    return 'Az Expo/EAS fiók nincs bejelentkezve, vagy a token lejárt. Jelentkezz be újra a böngészőben (ingyenes Expo fiók), vagy adj meg új tokent.';
  }
  if (/EAS project not configured|projectId|eas init|project:init/i.test(t)) return 'Az EAS projekt nincs összekapcsolva az app.json-ban (extra.eas.projectId) – a TreeAI megpróbálja összekapcsolni; ha nem sikerül, ellenőrizd az expo.dev fiókot.';
  if (/rate limit|too many|429|build limit|free plan/i.test(t)) return 'Az ingyenes Expo/EAS csomag havi kerete (15 iOS build) betelt, vagy a szolgáltatás átmenetileg korlátoz. A keret a következő hónapban újul meg – addig a helyi út (xtool) vagy a Codemagic / GitHub Actions használható.';
  if (/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|network|getaddrinfo/i.test(t)) return 'Nincs internetkapcsolat a felhőbeli buildhez (expo.dev).';
  if (/npm ERR|npx|not recognized|command not found/i.test(t)) return 'A build eszköze (npx / eas-cli) nem indult el – ellenőrizd a Node.js telepítését.';
  return '';
}

/* Felhőbeli build indítása. profile: 'preview' (eszközre, .ipa) vagy 'simulator' (ingyenes, Apple fiók nélkül). */
async function startBuild(dir, opts = {}) {
  const profile = String(opts.profile || 'preview') === 'simulator' ? 'simulator' : 'preview';
  const auth = expoAuth();
  if (!auth.loggedIn) return { ok: false, needs: 'expo', message: NEED_EXPO };
  const npx = npxOf();
  if (!npx) return { ok: false, needs: 'expo', message: 'A felhőbeli iOS buildhez Node.js (npx) kell.' };
  const link = await ensureEasProject(dir);
  if (!link.ok) return { ok: false, needs: 'expo', log: link.log || '', message: link.message || 'Az EAS projekt összekapcsolása nem sikerült.' };
  const args = ['eas-cli@latest', 'build', '-p', 'ios', '--profile', profile, '--no-wait', '--json'];
  const r = await deps().runAsync(npx, npxArgs(args), { cwd: dir, env: cliEnv(auth), timeout: 20 * 60 * 1000, shell: process.platform === 'win32' });
  const log = tail(r.out);
  const j = extractJson(r.stdout) || extractJson(r.out);
  const b = Array.isArray(j) ? j[0] : j;
  if (r.code === 0 && b && (b.id || b.status)) {
    const meta = { owner: link.owner, slug: link.slug };
    const id = String(b.id || '');
    return {
      ok: true, log, buildId: id, status: normalizeStatus(b.status || 'new'),
      pageUrl: buildPageUrl({ ...b, id }, meta), ipaUrl: ipaUrlOf(b),
      profile,
      message: `Az iOS build elindult a felhőben (${profile === 'simulator' ? 'szimulátor – ingyenes' : 'eszközre szóló .ipa'}).` + (buildPageUrl({ ...b, id }, meta) ? ` Állapot és letöltés: ${buildPageUrl({ ...b, id }, meta)}` : '')
    };
  }
  return { ok: false, log, needs: /logged in|EXPO_TOKEN|unauthorized/i.test(r.out) ? 'expo' : '', message: diagnoseIos(r.out) || 'Az iOS felhőbeli build nem indult el (Expo/EAS fiók, hálózat).' };
}

/* Egy build állapotának lekérdezése: eas build:view <id> --json */
async function buildStatus(dir, buildId) {
  const id = String(buildId || '').trim();
  if (!id) return { ok: false, message: 'Nincs build-azonosító.' };
  const npx = npxOf();
  if (!npx) return { ok: false, message: 'A build állapotához Node.js (npx) kell.' };
  const meta = readAppJson(dir);
  const r = await deps().runAsync(npx, npxArgs(['eas-cli@latest', 'build:view', id, '--json']), { cwd: dir, env: cliEnv(), timeout: 4 * 60 * 1000, shell: process.platform === 'win32' });
  const j = extractJson(r.stdout) || extractJson(r.out);
  if (r.code === 0 && j && typeof j === 'object') {
    const status = normalizeStatus(j.status);
    const err = (j.error && (j.error.message || j.error.errorCode)) || '';
    return {
      ok: true, buildId: id, status, pageUrl: buildPageUrl(j, meta), ipaUrl: ipaUrlOf(j),
      finishedAt: j.completedAt ? Date.parse(j.completedAt) || 0 : 0, error: String(err || ''),
      message: `Az iOS build állapota: ${statusLabel(status)}.` + (status === 'finished' && ipaUrlOf(j) ? ' A kész fájl letölthető.' : '') + (err ? ` Hiba: ${err}` : '')
    };
  }
  return { ok: false, log: tail(r.out), message: diagnoseIos(r.out) || 'A build állapotát most nem sikerült lekérdezni.' };
}

/* A kész .ipa (vagy szimulátor build) letöltése a projekt ios/build/ mappájába. */
async function downloadBuild(dir, opts = {}) {
  const outDir = path.join(dir, 'build');
  fs.mkdirSync(outDir, { recursive: true });
  const slug = readAppJson(dir).slug || 'app';
  const url = String(opts.ipaUrl || opts.url || '').trim();
  if (url) {
    const ext = /\.(ipa|zip|tar\.gz|tgz|app)(\?|$)/i.test(url) ? (url.match(/\.(ipa|zip|tar\.gz|tgz|app)(\?|$)/i) || [])[1].toLowerCase() : 'ipa';
    const dest = path.join(outDir, `${slug}-${opts.profile === 'simulator' ? 'simulator' : 'build'}.${ext === 'tgz' ? 'tar.gz' : ext}`);
    const res = await deps().httpDownload(url, dest, opts);
    if (res && res.ok) return { ok: true, path: dest, artifact: path.basename(dest), size: res.size, message: `Letöltve: ${path.basename(dest)} (${Math.round((res.size || 0) / 1048576 * 10) / 10} MB)` };
    return { ok: false, status: res && res.status, message: `A letöltés nem sikerült (HTTP ${(res && res.status) || '?'}). A link lejárhatott – frissítsd az állapotot, és próbáld újra.` };
  }
  /* Ha nincs közvetlen link: az EAS CLI letölti a build azonosítója alapján. */
  const npx = npxOf();
  const id = String(opts.buildId || '').trim();
  if (!npx || !id) return { ok: false, message: 'Nincs letölthető fájl (a build még nem készült el, vagy nincs build-azonosító).' };
  const r = await deps().runAsync(npx, npxArgs(['eas-cli@latest', 'build:download', `--build-id=${id}`, '--platform=ios']), { cwd: outDir, env: cliEnv(), timeout: 15 * 60 * 1000, shell: process.platform === 'win32' });
  if (r.code === 0) {
    let hits = [];
    try { hits = fs.readdirSync(outDir).filter((n) => /\.(ipa|zip|tar\.gz|tgz)$/i.test(n)).map((n) => path.join(outDir, n)); } catch (_) { /* ignore */ }
    hits.sort((a, b) => { try { return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs; } catch (_) { return 0; } });
    if (hits.length) return { ok: true, path: hits[0], artifact: path.basename(hits[0]), size: fs.statSync(hits[0]).size, message: `Letöltve: ${path.basename(hits[0])}` };
  }
  return { ok: false, log: tail(r.out), message: diagnoseIos(r.out) || 'A kész fájl letöltése nem sikerült (még nem készült el, vagy az EAS CLI hibázott).' };
}

/* ------------------------------ xtool (ingyenes Apple ID) ------------------------------ */

function xtoolStatus() {
  const d = deps();
  const p = d.which('xtool');
  if (!p) return { installed: false, path: '', ok: false, site: XTOOL_SITE, github: XTOOL_GITHUB };
  let ok = true; let out = '';
  try {
    const r = d.runSync(p, ['--help'], { timeout: 15000 });
    out = tail(r.out, 400); ok = r.code === 0;
  } catch (_) { ok = false; }
  return { installed: true, path: p, ok, out, site: XTOOL_SITE, github: XTOOL_GITHUB };
}

/* Az „xtool setup” interaktív (Apple ID bejelentkezés, Xcode.xip útvonal) – külön terminálablakban nyitjuk meg. */
function defaultOpenTerminal(cmd, args, cwd) {
  const q = (s) => `"${String(s).replace(/"/g, '\\"')}"`;
  try {
    if (process.platform === 'win32') {
      const line = [cmd, ...args].map(q).join(' ');
      const child = spawn('cmd.exe', ['/c', 'start', '""', 'cmd.exe', '/k', line], { cwd, detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return { ok: true };
    }
    const line = [cmd, ...args].map(q).join(' ');
    const cands = process.platform === 'darwin'
      ? [['osascript', ['-e', `tell application "Terminal" to do script "cd ${cwd || '.'} && ${line}"`]]]
      : [['x-terminal-emulator', ['-e', 'sh', '-c', `cd ${cwd || '.'} && ${line}; exec sh`]], ['gnome-terminal', ['--', 'sh', '-c', `cd ${cwd || '.'} && ${line}; exec sh`]], ['konsole', ['-e', 'sh', '-c', `cd ${cwd || '.'} && ${line}; exec sh`]], ['xterm', ['-e', 'sh', '-c', `cd ${cwd || '.'} && ${line}; exec sh`]]];
    for (const [c, a] of cands) {
      if (!which(c)) continue;
      const child = spawn(c, a, { cwd, detached: true, stdio: 'ignore' });
      child.unref();
      return { ok: true };
    }
  } catch (_) { /* ignore */ }
  return { ok: false };
}

function xtoolSetup() {
  const st = xtoolStatus();
  if (!st.installed) {
    return { ok: false, message: 'A gépen nincs xtool. Telepítés (ingyenes, nyílt forráskódú): töltsd le a legújabb kiadást a github.com/xtool-org/xtool/releases oldalról (Linux/WSL AppImage), tedd a PATH-ba, majd gyere vissza – vagy kövesd a xtool.sh útmutatóját (Windows-on WSL + USB átadás kell).' };
  }
  const res = deps().openTerminal('xtool', ['setup'], S.dataDir || process.cwd());
  if (res && res.ok) return { ok: true, message: 'Megnyílt egy terminálablak az „xtool setup” paranccsal: válaszd az 1: Password (ingyenes Apple ID) módot, írd be az Apple ID-t és a jelszót, majd az Xcode.xip útvonalát. Ez egyszeri beállítás.' };
  return { ok: false, message: 'A terminálablakot nem sikerült megnyitni. Nyiss egy terminált, és írd be: xtool setup (majd 1: Password – ingyenes Apple ID, Xcode.xip útvonala).' };
}

/* A SwiftUI forrás telepítése a csatlakoztatott iPhone-ra (xtool dev a SwiftPM csomag mappájában). */
async function xtoolInstall(pkgDir) {
  const st = xtoolStatus();
  if (!st.installed) return { ok: false, message: 'A gépen nincs xtool. Telepítés: github.com/xtool-org/xtool/releases (Linux/WSL) vagy a xtool.sh útmutatója – utána a TreeAI egy kattintással telepít.' };
  if (!fs.existsSync(path.join(pkgDir, 'Package.swift'))) return { ok: false, message: 'A SwiftUI csomag (ios/swiftui/Package.swift) nem található – előbb készítsd újra az app forrását.' };
  const r = await deps().runAsync(st.path, ['dev'], { cwd: pkgDir, timeout: 20 * 60 * 1000 });
  const out = tail(r.out);
  if (r.code === 0) {
    return { ok: true, log: out, at: Date.now(), days: XTOOL_DAYS, message: `Az app telepítve az iPhone-ra (ingyenes Apple ID). Figyelem: 7 nap után lejár – ${XTOOL_DAYS} naponta újra kell telepíteni (a TreeAI emlékeztet).` };
  }
  if (/Waiting for device|no device|not found|Mux|AFC/i.test(r.out)) return { ok: false, log: out, message: 'Nem találom az iPhone-t. Csatlakoztasd USB-n (Windows-on WSL + USB átadás, vagy iTunes Apple Devices), oldd fel a zárolást, és fogadd el a „Trust” kérdést – majd próbáld újra.' };
  if (/trust|Developer Mode|pair/i.test(r.out)) return { ok: false, log: out, message: 'Az iPhone kér egy jóváhagyást: „Trust” (Megbízom) a zárolás feloldása után, és a Beállítások → Adatvédelem és biztonság → Fejlesztői mód bekapcsolása. Utána próbáld újra.' };
  if (/not set up|setup|login|Apple ID|auth/i.test(r.out)) return { ok: false, log: out, message: 'Az xtool még nincs beállítva Apple ID-val. Kattints az „xtool beállítása” gombra (egy terminálablak nyílik az „xtool setup” paranccsal).' };
  return { ok: false, log: out, message: 'Az xtool telepítése nem sikerült: ' + (lastLine(out) || 'ismeretlen hiba') + ' (a részletes napló az ios mappában, a stúdió naplójában).' };
}

/* ------------------------------ Codemagic (GitHub fiókkal) ------------------------------ */

const CODEMAGIC_API = 'https://api.codemagic.io/apps';

async function codemagicStatus(force = false) {
  const token = vaultGet('codemagicToken');
  if (!token) return { connected: false, hasToken: false, count: 0, apps: [], site: CODEMAGIC_SITE };
  if (!force && S.cache.codemagic && Date.now() - S.cache.codemagicAt < 5 * 60 * 1000) return S.cache.codemagic;
  let out = { connected: false, hasToken: true, count: 0, apps: [], site: CODEMAGIC_SITE, error: '' };
  try {
    const r = await deps().httpGet(CODEMAGIC_API, { headers: { 'x-auth-token': token } });
    if (r.status === 200) {
      let j = {};
      try { j = JSON.parse(r.body || '{}'); } catch (_) { j = {}; }
      const apps = Array.isArray(j.applications) ? j.applications : [];
      out = { connected: true, hasToken: true, count: apps.length, apps: apps.slice(0, 8).map((a) => ({ id: String(a._id || a.id || ''), name: String(a.appName || a.name || '') })), site: CODEMAGIC_SITE };
    } else if (r.status === 401 || r.status === 403) {
      out.error = 'A Codemagic token érvénytelen vagy lejárt.';
    } else {
      out.error = `A Codemagic most nem válaszolt (HTTP ${r.status}).`;
    }
  } catch (err) { out.error = 'Nincs internetkapcsolat a Codemagic oldalához.'; }
  S.cache.codemagic = out; S.cache.codemagicAt = Date.now();
  return out;
}

async function codemagicConnect(token) {
  const t = String(token || '').trim();
  if (!t) return { ok: false, message: 'Írd be a Codemagic API tokent (codemagic.io → Teams → Integrations → Codemagic API).' };
  vaultSet('codemagicToken', t);
  S.cache.codemagic = null;
  const st = await codemagicStatus(true);
  if (st.connected) return { ok: true, message: `Codemagic csatlakozva (${st.count} app a fiókban). A havi 250 ingyenes macOS perc a személyes fiókhoz jár – kártya nélkül.`, status: st };
  vaultDel('codemagicToken');
  S.cache.codemagic = null;
  return { ok: false, message: st.error || 'A Codemagic nem fogadta el a tokent.' };
}

/* ------------------------------ GitHub Actions (macOS runner) ------------------------------ */

function githubWorkflowYaml({ slug, name }) {
  const app = String(slug || 'app');
  return `# TreeAI TreeApps – aláírás nélküli iOS .ipa GitHub Actions macOS runneren.
# Nyilvános repóban ingyenes és korlátlan; a kész .ipa-t a saját gépeden Apple ID-val kell aláírni
# (Sideloadly / AltStore / xtool), és 7 naponta újra kell írni. Kártya nem kell hozzá.
name: iOS (aláírás nélküli ipa)
on:
  workflow_dispatch:
jobs:
  build:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Függőségek
        run: npm ci || npm install
      - name: Expo natív iOS projekt
        run: npx expo prebuild --platform ios --no-install
      - name: CocoaPods
        run: cd ios && pod install
      - name: Fordítás aláírás nélkül
        run: |
          cd ios
          xcodebuild -workspace ${app}.xcworkspace -scheme ${app} -configuration Release -sdk iphoneos -derivedDataPath build CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" | xcpretty || true
          mkdir -p Payload
          cp -R build/Build/Products/Release-iphoneos/*.app Payload/
          zip -r ../${app}-unsigned.ipa Payload
      - name: Feltöltés
        uses: actions/upload-artifact@v4
        with:
          name: ${app}-unsigned-ipa
          path: "*.ipa"
`;
}

function githubWorkflow(dir, info = {}) {
  const slug = String(info.slug || readAppJson(dir).slug || 'app');
  const name = String(info.name || readAppJson(dir).name || slug);
  const wfDir = path.join(dir, '.github', 'workflows');
  fs.mkdirSync(wfDir, { recursive: true });
  const file = path.join(wfDir, 'ios-unsigned.yml');
  fs.writeFileSync(file, githubWorkflowYaml({ slug, name }), 'utf8');
  const readme = path.join(dir, 'GITHUB-IOS.md');
  fs.writeFileSync(readme, `# ${name} – iOS .ipa GitHub Actions macOS runneren (ingyenes)

1. Töltsd fel ezt a mappát (a .github/workflows/ios-unsigned.yml fájllal) egy nyilvános GitHub repóba.
2. A repó Actions fülén indítsd el az „iOS (aláírás nélküli ipa)” munkafolyamatot.
3. A kész .ipa a futás oldalán (Artifacts) letölthető.
4. Az aláírás nélküli .ipa-t a saját gépeden kell aláírni ingyenes Apple ID-val (Sideloadly, AltStore vagy xtool),
   és 7 naponta újra kell írni. Az App Store / TestFlight fizetős Apple Developer Programot kér (99 USD/év).
`, 'utf8');
  return { ok: true, path: file, readme };
}

/* ------------------------------ ingyenes utak leírása ------------------------------ */

function freePaths() {
  return [
    { id: 'expo', title: 'Expo EAS felhőbeli build', free: 'Havi 15 iOS + 15 Android build ingyen, kártya és telefonszám nélkül (e-mail vagy GitHub fiókkal).', steps: 'Bejelentkezés az expo.dev fiókba a TreeApps panelen → Fordítás → az állapot és a kész fájl letöltése a TreeAI-ban.', paidNote: 'A telefonra telepíthető .ipa-hoz Apple Developer fiók kell; ingyenesen a szimulátor build (Apple fiók nélkül) és az xtool út.' },
    { id: 'xtool', title: 'xtool – ingyenes Apple ID-val a saját iPhone-ra', free: 'Nyílt forráskódú, Mac nélkül (Linux / WSL / Windows) fordítja a SwiftUI forrást és telepíti a saját iPhone-ra.', steps: 'Telepítsd az xtool-t, egyszer állítsd be (xtool setup, 1: Password, Apple ID), csatlakoztasd az iPhone-t USB-n, majd a TreeApps panelen „Telepítés iPhone-ra”.', paidNote: 'A telepítés 7 napig érvényes – 7 naponta újra kell telepíteni (a TreeAI figyelmeztet).' },
    { id: 'codemagic', title: 'Codemagic', free: 'Személyes fiókon havi 250 ingyenes macOS M2 perc, GitHub fiókkal, kártya nélkül.', steps: 'Regisztrálj GitHubbal a codemagic.io oldalon, készíts API tokent, és írd be a TreeAI-ban a Codemagic mezőbe – a TreeAI ellenőrzi és mutatja a fiók appjait.' },
    { id: 'github', title: 'GitHub Actions macOS runner', free: 'Nyilvános repóknál ingyenes és korlátlan – aláírás nélküli .ipa készül.', steps: 'A TreeApps panelen „GitHub workflow készítése” – a .github/workflows/ios-unsigned.yml bekerül az ios mappába; feltöltöd a repóba, és az Actions fülön indítod.', paidNote: 'Az aláírás és a telepítés a saját gépen történik ingyenes Apple ID-val (Sideloadly / AltStore / xtool), 7 naponta újraírva, legfeljebb 3 app egyszerre.' },
    { id: 'paid', title: 'Ami fizetős – csak jelzés', free: 'Apple Developer Program 99 USD/év → TestFlight, App Store, tartós telepítés.', steps: 'A TreeAI soha nem kér kártyaadatot és nem indít fizetős regisztrációt. Ha egyszer szeretnéd az App Store-t, a saját Apple fiókodban intézheted.', paidNote: '' }
  ];
}

/* ------------------------------ összesített állapot ------------------------------ */

function status() {
  const a = expoAuth();
  const st = readExpoState();
  return {
    ok: true,
    expo: {
      loggedIn: a.loggedIn, username: a.username, email: st.email || '', source: a.source,
      hasToken: !!a.token, tokenMasked: a.token ? mask(a.token) : '', hasSession: !!a.session,
      npx: !!npxOf(), stateFile: expoStatePath(), stateExists: !!st.sessionSecret,
      signup: EXPO_SIGNUP, login: EXPO_LOGIN, tokens: EXPO_TOKENS
    },
    xtool: xtoolStatus(),
    codemagic: { connected: !!(S.cache.codemagic && S.cache.codemagic.connected), hasToken: vaultHas('codemagicToken'), site: CODEMAGIC_SITE, error: '' },
    free: freePaths(),
    paid: { appleDeveloper: 99, note: 'Az Apple Developer Program (99 USD/év) fizetős – a TreeAI csak jelzi, kártyaadatot soha nem kér.' },
    appleDev: APPLE_DEV,
    githubDoc: GITHUB_ACTIONS_DOC
  };
}

module.exports = {
  init, status, freePaths, expoAuth, expoLogin, expoLogout, expoSetToken, readExpoState, expoStatePath,
  startBuild, buildStatus, downloadBuild, ensureEasProject, readAppJson, extractJson, diagnoseIos, normalizeStatus, statusLabel,
  xtoolStatus, xtoolSetup, xtoolInstall, codemagicStatus, codemagicConnect, githubWorkflow, githubWorkflowYaml,
  XTOOL_DAYS, NEED_EXPO,
  _setDeps(patch) { S.deps = { ...(S.deps || defaultDeps()), ...patch }; return S.deps; },
  _resetDeps() { S.deps = defaultDeps(); },
  _state: S
};
