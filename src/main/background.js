'use strict';
/* Csendes háttérfutás (0.3.0): a `--background` kapcsolóval indított TreeAI ablak nélkül
 * lefuttatja az esedékes ütemezett feladatokat, átnézi a mappa-figyelőket és folytatja a
 * megszakadt háttérfeladatokat, majd kilép. Minden lépés a <adatmappa>/logs/background.log
 * fájlba kerül, és a felület (Automatizálás panel) is látja az utolsó futást.
 * Ha a látható app nyitva van (app.pid él), a csendes futás kihagyja a munkát: ilyenkor
 * az app saját időzítői és figyelői dolgoznak.
 */
const fs = require('fs');
const path = require('path');

let deps = null;
let logFile = null;
let lastRun = null;
let pidFile = null;
let pidFileOverride = null;
let cachedStatus = null;

function now() { return new Date().toISOString(); }

function init(d = {}) {
  deps = d;
  logFile = path.join(d.dataDir, 'logs', 'background.log');
  pidFile = path.join(d.dataDir, 'app.pid');
  pidFileOverride = d.pidFile || null;
  try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); } catch (_) { /* ignore */ }
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 400 * 1024) {
      const text = fs.readFileSync(logFile, 'utf8');
      fs.writeFileSync(logFile, text.slice(-200 * 1024), 'utf8');
    }
  } catch (_) { /* ignore */ }
}

function log(message, level = 'INFO') {
  const line = `[${now()}] ${level} ${message}`;
  try { if (logFile) fs.appendFileSync(logFile, `${line}\n`, 'utf8'); } catch (_) { /* ignore */ }
  try { if (deps && deps.emit) deps.emit('background:log', { line, level }); } catch (_) { /* ignore */ }
}

function readLog({ lines = 200 } = {}) {
  try {
    if (!logFile || !fs.existsSync(logFile)) return '';
    const arr = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
    return arr.slice(-Math.max(1, Math.min(1000, Number(lines) || 200))).join('\n');
  } catch (_) { return ''; }
}

function isBackgroundArgv(argv) {
  return Array.isArray(argv) && argv.some((a) => a === '--background' || a === '--bg');
}

/* A futó (látható) TreeAI példány azonosítója: ha az app nyitva van, a saját időzítői
 * és figyelői végzik a munkát, a csendes háttérfutásnak nincs mit tennie.
 * A pid-fájl nem csak egy szám: `{"pid":1234,"app":"treeai-app","startedAt":"…"}` (a régi,
 * csak számot tartalmazó fájlt is olvassuk). A puszta "él a pid" nem elég: a rendszer
 * újrahasznosíthatja a pid-et egy másik folyamatnak, ezért a folyamat nevét/parancssorát is
 * ellenőrizzük (TreeAI.exe vagy electron, és nem `--background`). */
const APP_PID_MARK = 'treeai-app';

function pidPath() { return pidFileOverride || pidFile; }

function readPidFile(f) {
  try {
    const raw = fs.readFileSync(f, 'utf8').trim();
    if (!raw) return null;
    if (raw[0] === '{') {
      const o = JSON.parse(raw);
      const pid = Number(o.pid);
      return { pid: Number.isFinite(pid) && pid > 0 ? pid : null, marker: o.app || o.marker || null };
    }
    const n = Number(raw);
    return { pid: Number.isFinite(n) && n > 0 ? n : null, marker: null };
  } catch (_) { return null; }
}

function writeAppPid(pid = process.pid) {
  try {
    const f = pidPath();
    if (!f) return false;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ pid: Number(pid), app: APP_PID_MARK, startedAt: now() }), 'utf8');
    return true;
  } catch (_) { return false; }
}

function clearAppPid(pid = process.pid) {
  try {
    const f = pidPath();
    if (!f || !fs.existsSync(f)) return false;
    const info = readPidFile(f);
    if (!info || !info.pid) return false;
    if (Number(info.pid) !== Number(pid)) return false; // más példányé: nem töröljük
    fs.unlinkSync(f);
    return true;
  } catch (_) { return false; }
}

function pidAlive(pid) {
  const n = Number(pid);
  if (!n || n <= 0 || n === process.pid) return false;
  try { process.kill(n, 0); return true; } catch (err) { return !!(err && err.code === 'EPERM'); }
}

/* A folyamat neve és/vagy parancssora (kisbetűzve), vagy null, ha nem olvasható. */
function processLabel(pid) {
  const n = Number(pid);
  try {
    if (process.platform === 'win32') {
      const out = require('child_process').execFileSync('tasklist', ['/FI', `PID eq ${n}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      const line = String(out || '').split(/\r?\n/).map((x) => x.trim()).find((x) => x.startsWith('"'));
      if (!line) return null;
      const m = line.match(/^"([^"]+)"/);
      return m ? m[1].toLowerCase() : null;
    }
    if (fs.existsSync(`/proc/${n}/cmdline`)) {
      const c = fs.readFileSync(`/proc/${n}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
      if (c) return c.toLowerCase();
    }
    if (fs.existsSync(`/proc/${n}/comm`)) {
      const c = fs.readFileSync(`/proc/${n}/comm`, 'utf8').trim();
      if (c) return c.toLowerCase();
    }
    const out = require('child_process').execFileSync('ps', ['-o', 'command=', '-p', String(n)], { encoding: 'utf8', timeout: 5000 });
    const c = String(out || '').trim().toLowerCase();
    return c || null;
  } catch (_) { return null; }
}

/* A folyamatnév/parancssor TreeAI látható appra utal-e: TreeAI(.exe) vagy electron(.exe)
 * (fejlesztéskor), de nem egy másik csendes `--background` példány. */
function looksLikeTreeAi(label) {
  if (!label) return false;
  const text = String(label).trim().toLowerCase();
  if (!text) return false;
  if (/(^|\s)--background(\s|$)/.test(text)) return false;
  return /(^|[\\/\s"'])(treeai|treeai-desktop|electron)(\.exe)?(["']?)(\s|$)/.test(text);
}

/* Igaz-e, hogy a pid a látható TreeAI app? (deps.isAppPid felülírható a tesztekben) */
function isTreeAiPid(pid, info) {
  if (deps && typeof deps.isAppPid === 'function') return !!deps.isAppPid(Number(pid), info);
  const label = processLabel(pid);
  if (label) return looksLikeTreeAi(label);
  // A folyamat neve nem olvasható: csak akkor fogadjuk el, ha a pid-fájl a saját jelölőnket tartalmazza.
  return !!(info && info.marker === APP_PID_MARK);
}

/* Visszaad: {running, pid}. Csak akkor számít futónak, ha a pid él ÉS TreeAI látható app. */
function appRunning() {
  try {
    const f = pidPath();
    if (!f || !fs.existsSync(f)) return { running: false, pid: null };
    const info = readPidFile(f);
    if (!info || !info.pid) return { running: false, pid: null };
    if (!pidAlive(info.pid)) return { running: false, pid: null };
    if (!isTreeAiPid(info.pid, info)) return { running: false, pid: null };
    return { running: true, pid: info.pid };
  } catch (_) { return { running: false, pid: null }; }
}

/* Egy teljes háttérciklus. Visszaad: {ok, startedAt, finishedAt, watchers, resumed, scheduled, idle, skipped?, error?} */
async function runOnce({ reason = 'background', timeoutMs = 20 * 60 * 1000 } = {}) {
  const startedAt = now();
  const summary = { ok: true, reason, startedAt, finishedAt: null, watchers: 0, resumed: 0, interrupted: 0, scheduled: 0, scheduledResults: [], idle: true, skipped: null, error: null };
  if (!deps) { summary.ok = false; summary.error = 'A háttérfutás még nem áll kész.'; return summary; }
  const live = appRunning();
  if (live.running) {
    summary.skipped = 'app-running';
    summary.finishedAt = now();
    lastRun = summary;
    log(`Az app nyitva van (pid ${live.pid}), a háttérfutás kihagyva.`);
    return summary;
  }
  log(`Háttérfutás indult (${reason}).`);
  try {
    // 1. Mappa-figyelők: új fájlok → háttérfeladatok.
    if (deps.watchers) {
      try {
        const w = await deps.watchers.scanNow({ wait: true, timeoutMs });
        summary.watchers = (w && w.triggered ? w.triggered.length : 0);
        if (summary.watchers) log(`Mappa-figyelők: ${summary.watchers} új fájl, feladat elindítva.`);
      } catch (err) { log(`Mappa-figyelő hiba: ${err.message || err}`, 'ERROR'); }
    }
    // 2. Korábban megszakadt háttérfeladatok folytatása.
    if (deps.jobs) {
      try {
        const rec = deps.jobs.recoverOnStartup({ autoResume: false });
        summary.interrupted = (rec.recovered || []).length;
        if (summary.interrupted) {
          log(`${summary.interrupted} megszakadt háttérfeladat, folytatás…`);
          summary.resumed = await deps.jobs.autoResumeInterrupted({ delayMs: 0, timeoutMs });
          log(`Folytatva: ${summary.resumed} feladat.`);
        }
      } catch (err) { log(`Háttérfeladat hiba: ${err.message || err}`, 'ERROR'); }
    }
    // 3. Esedékes ütemezett feladatok.
    if (deps.scheduler) {
      try {
        const r = await deps.scheduler.runDue({ wait: true, timeoutMs });
        summary.scheduled = r && r.ran ? r.ran : 0;
        summary.scheduledResults = (r && r.results) || [];
        if (summary.scheduled) log(`Ütemezett feladatok: ${summary.scheduled} lefutott (${summary.scheduledResults.map((x) => `${x.title}: ${x.ok ? 'ok' : (x.error || 'hiba')}`).join('; ').slice(0, 400)}).`);
      } catch (err) { log(`Ütemező hiba: ${err.message || err}`, 'ERROR'); }
    }
    // 4. Megvárjuk a háttérfeladatok végét.
    if (deps.jobs) {
      summary.idle = await deps.jobs.waitForIdle({ timeoutMs });
      if (!summary.idle) log('A háttérfeladatok nem fejeződtek be az időkorláton belül.', 'WARN');
    }
  } catch (err) {
    summary.ok = false;
    summary.error = err.message || String(err);
    log(`Háttérfutás hiba: ${summary.error}`, 'ERROR');
  }
  summary.finishedAt = now();
  lastRun = summary;
  log(`Háttérfutás kész: figyelők ${summary.watchers}, folytatva ${summary.resumed}, ütemezve ${summary.scheduled}.`);
  try { if (deps && deps.emit) deps.emit('background:done', summary); } catch (_) { /* ignore */ }
  return summary;
}

async function status() {
  let auto = null;
  try { if (deps && deps.autostart) auto = await deps.autostart.status(); } catch (err) { auto = { supported: false, registered: false, error: err.message || String(err) }; }
  const live = appRunning();
  cachedStatus = { ...(auto || { supported: false, registered: false }), lastRun, logFile, platform: process.platform, appOpen: live.running, appPid: live.pid };
  return cachedStatus;
}

function getLastRun() { return lastRun; }

/* Szinkron pillanatkép a felület számára (a publicState nem várhat a schtasks-ra). */
function snapshot() {
  const live = appRunning();
  const auto = deps && deps.autostart ? deps.autostart : null;
  const base = cachedStatus || { supported: process.platform === 'win32', registered: false };
  return {
    ...base,
    taskName: base.taskName || (auto ? auto.taskName() : 'TreeAI-Background-Run'),
    intervalMinutes: base.intervalMinutes != null ? base.intervalMinutes : (auto ? auto.intervalMinutes() : 1),
    command: base.command || (auto ? auto.commandLine() : ''),
    lastRun, logFile, platform: process.platform, appOpen: live.running, appPid: live.pid
  };
}

module.exports = {
  init, log, readLog, runOnce, status, getLastRun, isBackgroundArgv,
  writeAppPid, clearAppPid, appRunning, snapshot, readPidFile, pidAlive, processLabel, looksLikeTreeAi,
  APP_PID_MARK, _setPidFileForTest: (f) => { pidFileOverride = f; }
};
