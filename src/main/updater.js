'use strict';

/**
 * Automatikus frissítés (electron-updater).
 *
 * Csak csomagolt (telepített) appban aktív: fejlesztői módban érthető magyar
 * üzenetet ad vissza.
 *
 * A frissítési csatorna alapértelmezés szerint a GitHub Releases: az
 * electron-builder a package.json → build.publish beállítását (provider: github,
 * owner: Noel-Mtf, repo: treeai, releaseType: release) írja az app-update.yml-be,
 * és a telepített app a GitHub Releases legutóbbi kiadásából frissül (latest.yml,
 * TreeAI-Setup-x.y.z.exe, .blockmap).
 *
 * Egyéni frissítési kiszolgáló (generic): ha a Beállítások → Névjegy fülön meg van
 * adva egy URL – vagy futásidőben a TREEAI_UPDATE_URL környezeti változó –, akkor
 * az app onnan, általános (generic) HTTP-kiszolgálóról frissül (ott a latest.yml
 * és a telepítő egy mappában kell legyen).
 */

const DEV_MESSAGE = 'Fejlesztői (csomagolatlan) módban az automatikus frissítés nem elérhető. A frissítés csak a telepített alkalmazásban működik.';
// A beépített GitHub-os csatorna a package.json build.publish beállításából jön (ugyanaz, ami
// az app-update.yml-be kerül); ha valamiért nincs ott, a Noel-Mtf/treeai repó az alapértelmezés.
const pkg = (() => { try { return require('../../package.json'); } catch (_) { return {}; } })();
const PUBLISH = (pkg.build && pkg.build.publish) || {};
const GITHUB_OWNER = PUBLISH.owner || 'Noel-Mtf';
const GITHUB_REPO = PUBLISH.repo || 'treeai';
const GITHUB_RELEASE_TYPE = PUBLISH.releaseType || 'release';
const GITHUB_CHANNEL = PUBLISH.channel || 'latest';
// A GitHub Releases legutóbbi kiadásának oldala (tájékoztatásul és a felületnek).
const DEFAULT_FEED = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const GITHUB_FEED = { provider: 'github', owner: GITHUB_OWNER, repo: GITHUB_REPO, releaseType: GITHUB_RELEASE_TYPE, channel: GITHUB_CHANNEL };
// A 0.2.2-ig ez volt a beépített (generic) frissítési cím. Ha valakinek a beállításaiban ez maradt,
// az nem egyéni kiszolgáló: ilyenkor a GitHub Releases az érvényes.
const LEGACY_FEEDS = ['https://treeai-app.web.app/treeai-updates'];

let appRef = null;
let emitFn = () => {};
let settingsFn = () => ({});
let backend = null; // electron-updater AutoUpdater vagy tesztben injektált utánzat
let backendKind = ''; // 'real' | 'fake'
let status = { state: 'idle', version: '', percent: 0, message: '', checkedAt: null, error: '' };

function setStatus(patch = {}) {
  status = { ...status, ...patch };
  try { emitFn('update:status', publicStatus()); } catch (_) { /* nincs ablak */ }
  return publicStatus();
}

function updateCfg() {
  const s = settingsFn() || {};
  return { auto: true, autoDownload: true, feedUrl: '', ...(s.update || {}) };
}

function isPackaged() { return !!(appRef && appRef.isPackaged); }

/** Egyéni (generic) frissítési kiszolgáló címe, vagy '' ha a beépített GitHub Releases az érvényes. */
function customFeedFor() {
  const cfg = updateCfg();
  const raw = String(cfg.feedUrl || process.env.TREEAI_UPDATE_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  if (LEGACY_FEEDS.includes(raw.toLowerCase())) return '';
  return raw;
}

function feedProvider() { return customFeedFor() ? 'generic' : 'github'; }

/** A felületnek és a naplónak: az érvényes frissítési cím (egyéni URL vagy a GitHub Releases oldal). */
function feedUrlFor() { return customFeedFor() || DEFAULT_FEED; }

/** Az electron-updater setFeedURL-nek átadott beállítás: egyéni URL → generic, különben github. */
function feedOptionsFor() {
  const custom = customFeedFor();
  return custom ? { provider: 'generic', url: custom } : { ...GITHUB_FEED };
}

function applyFeed(up) {
  if (!up || typeof up.setFeedURL !== 'function') return;
  try {
    up.setFeedURL(feedOptionsFor());
  } catch (err) {
    setStatus({ state: 'error', error: err.message || String(err), message: 'A frissítési cím érvénytelen.' });
  }
}

function publicStatus() {
  const cfg = updateCfg();
  const custom = customFeedFor();
  return {
    ...status,
    packaged: isPackaged(),
    enabled: isPackaged(),
    auto: cfg.auto !== false,
    autoDownload: cfg.autoDownload !== false,
    feedUrl: feedUrlFor(),
    feedProvider: custom ? 'generic' : 'github',
    customFeedUrl: custom,
    feedConfigured: !!custom,
    currentVersion: appRef && appRef.getVersion ? appRef.getVersion() : '',
    devMessage: DEV_MESSAGE
  };
}

function attachListeners(up) {
  up.on('checking-for-update', () => setStatus({ state: 'checking', message: 'Frissítés keresése…', error: '' }));
  up.on('update-available', (info) => {
    const version = (info && info.version) || '';
    const autoDl = updateCfg().autoDownload !== false;
    setStatus({ state: 'available', version, message: `Új verzió érhető el: ${version || '?'}${autoDl ? ' – letöltés indul a háttérben…' : ''}`, checkedAt: new Date().toISOString(), error: '' });
    if (autoDl) {
      // Automatikus letöltés: az új kiadás fájljai (latest.yml, .exe, .blockmap) a GitHub Release-en
      // (vagy egyéni kiszolgálón) vannak; az app letölti, és a következő újraindításkor (vagy a
      // „Telepítés és újraindítás” gombbal) telepíti.
      setImmediate(() => { download().catch(() => {}); });
    }
  });
  up.on('update-not-available', () => setStatus({ state: 'up-to-date', message: 'Naprakész – nincs újabb verzió.', checkedAt: new Date().toISOString(), error: '' }));
  up.on('download-progress', (p) => setStatus({ state: 'downloading', percent: Math.round(Number(p && p.percent) || 0), message: `Letöltés… ${Math.round(Number(p && p.percent) || 0)}%` }));
  up.on('update-downloaded', (info) => setStatus({ state: 'downloaded', percent: 100, version: (info && info.version) || status.version, message: 'A frissítés letöltődött. Indítsd újra az appot a telepítéshez.', error: '' }));
  up.on('error', (err) => setStatus({ state: 'error', error: (err && err.message) || String(err), message: 'A frissítés ellenőrzése nem sikerült.' }));
}

function ensureBackend() {
  if (backend) return backend;
  // eslint-disable-next-line global-require
  const { autoUpdater } = require('electron-updater');
  backend = autoUpdater;
  backendKind = 'real';
  backend.autoDownload = false;
  backend.autoInstallOnAppQuit = true;
  // A beépített GitHub-os beállítás az app-update.yml-ben van; az egyéni URL-t itt adjuk át.
  applyFeed(backend);
  attachListeners(backend);
  return backend;
}

/** Teszthez: utánzat beállítása (esemény-kibocsátó objektum, mint az autoUpdater). */
function _setBackend(fake, kind = 'fake') { backend = fake; backendKind = kind; if (fake && typeof fake.on === 'function') attachListeners(fake); }

function init({ app, emit, getSettings, autoUpdater } = {}) {
  appRef = app || null;
  emitFn = typeof emit === 'function' ? emit : () => {};
  settingsFn = typeof getSettings === 'function' ? getSettings : () => ({});
  if (autoUpdater) _setBackend(autoUpdater, 'fake');
  return module.exports;
}

async function check({ manual = false } = {}) {
  if (!isPackaged()) return { ok: false, ...setStatus({ state: 'dev', message: DEV_MESSAGE, error: '' }) };
  try {
    const up = ensureBackend();
    const opts = feedOptionsFor();
    if (backendKind === 'real' && opts.provider === 'github' && !opts.owner) {
      return { ok: false, ...setStatus({ state: 'no-feed', message: 'Nincs beállítva frissítési kiszolgáló (frissítési cím).', error: '' }) };
    }
    // Mindig az aktuális beállítás érvényes: GitHub Releases (beépített) vagy egyéni generic URL.
    applyFeed(up);
    await up.checkForUpdates();
    return { ok: true, ...publicStatus() };
  } catch (err) {
    const msg = (err && err.message) || String(err);
    return { ok: false, ...setStatus({ state: 'error', error: msg, message: manual ? `A frissítés keresése nem sikerült: ${msg}` : 'A frissítés keresése nem sikerült.' }) };
  }
}

async function download() {
  if (!isPackaged()) return { ok: false, ...setStatus({ state: 'dev', message: DEV_MESSAGE, error: '' }) };
  if (status.state !== 'available') return { ok: false, ...setStatus({ message: 'Előbb keress frissítést – most nincs letölthető új verzió.' }) };
  try {
    await ensureBackend().downloadUpdate();
    return { ok: true, ...publicStatus() };
  } catch (err) {
    const msg = (err && err.message) || String(err);
    return { ok: false, ...setStatus({ state: 'error', error: msg, message: `A frissítés letöltése nem sikerült: ${msg}` }) };
  }
}

function install() {
  if (!isPackaged()) return { ok: false, ...setStatus({ state: 'dev', message: DEV_MESSAGE, error: '' }) };
  if (status.state !== 'downloaded') return { ok: false, ...setStatus({ message: 'Még nincs letöltött frissítés a telepítéshez.' }) };
  try {
    ensureBackend().quitAndInstall(false, true);
    return { ok: true, ...publicStatus() };
  } catch (err) {
    const msg = (err && err.message) || String(err);
    return { ok: false, ...setStatus({ state: 'error', error: msg, message: `A frissítés telepítése nem sikerült: ${msg}` }) };
  }
}

/** Induláskor: ha be van kapcsolva az automatikus ellenőrzés és csomagolt az app, csendben ránéz. */
function autoCheck() {
  const cfg = updateCfg();
  if (!isPackaged() || cfg.auto === false) return Promise.resolve({ ok: false, skipped: true });
  return check({ manual: false });
}

function _reset() {
  backend = null; backendKind = '';
  status = { state: 'idle', version: '', percent: 0, message: '', checkedAt: null, error: '' };
}

module.exports = { init, check, download, install, autoCheck, publicStatus, isPackaged, feedUrlFor, feedProvider, customFeedFor, feedOptionsFor, DEV_MESSAGE, DEFAULT_FEED, GITHUB_FEED, GITHUB_OWNER, GITHUB_REPO, LEGACY_FEEDS, _setBackend, _reset };
