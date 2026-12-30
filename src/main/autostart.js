'use strict';
/* Automatikus háttérfutás zárt appnál (0.3.0).
 *
 * Windowson a Windows Feladatütemezőjébe (schtasks) regisztrál egy perces ismétlésű feladatot,
 * ami a TreeAI-t `--background` kapcsolóval indítja: ilyenkor az app ablak nélkül lefuttatja az
 * esedékes ütemezett feladatokat, átnézi a mappa-figyelőket és folytatja a megszakadt
 * háttérfeladatokat, majd kilép. Ha az app épp nyitva van, a háttérpéldány csendben kilép
 * (a nyitott app maga végzi ugyanezeket).
 *
 * Más rendszeren (Linux, macOS) a Feladatütemező nem elérhető: a kapcsoló jelzi, hogy itt nem
 * használható, a többi funkció (nyitott app melletti ütemezés, figyelők, feladatok) változatlan.
 */
const { execFile } = require('child_process');

const DEFAULT_TASK = 'TreeAI-Background-Run';
let opts = { exePath: null, appArgs: [], taskName: DEFAULT_TASK, intervalMinutes: 1 };
let lastResult = null;

function init(o = {}) {
  opts = { ...opts, ...o };
  if (!opts.taskName) opts.taskName = DEFAULT_TASK;
  opts.intervalMinutes = Math.max(1, Math.min(60, Number(opts.intervalMinutes) || 1));
}

function supported() { return (opts._platform || process.platform) === 'win32'; }
function taskName() { return opts.taskName || DEFAULT_TASK; }
function setIntervalMinutes(n) { opts.intervalMinutes = Math.max(1, Math.min(60, Number(n) || 1)); }

function quote(s) { return `"${String(s)}"`; }

/* A feladat által futtatott parancssor: "<exe>" ["<app>" ...] --background */
function commandLine() {
  const exe = opts.exePath || process.execPath;
  const parts = [quote(exe)];
  for (const a of (opts.appArgs || [])) parts.push(quote(a));
  parts.push('--background');
  return parts.join(' ');
}

function createArgs(intervalMinutes = opts.intervalMinutes) {
  return ['/Create', '/F', '/SC', 'MINUTE', '/MO', String(Math.max(1, Math.min(60, Number(intervalMinutes) || 1))), '/TN', taskName(), '/TR', commandLine(), '/RL', 'LIMITED'];
}
function deleteArgs() { return ['/Delete', '/F', '/TN', taskName()]; }
function queryArgs() { return ['/Query', '/TN', taskName()]; }
function runArgs() { return ['/Run', '/TN', taskName()]; }

function runSchtasks(args, timeout = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (res) => { if (!done) { done = true; resolve(res); } };
    try {
      execFile('schtasks', args, { windowsHide: true, timeout }, (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        finish({ code, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err ? (err.message || String(err)) : null });
      });
    } catch (err) { finish({ code: 1, stdout: '', stderr: '', error: err.message || String(err) }); }
  });
}

async function status() {
  const base = { supported: supported(), registered: false, taskName: taskName(), intervalMinutes: opts.intervalMinutes, command: commandLine(), platform: process.platform, lastResult };
  if (!supported()) {
    return { ...base, error: 'A Windows Feladatütemező csak Windowson érhető el; ezen a rendszeren a zárt appnál futó háttérfeladatokhoz a Beállításokban nincs mit regisztrálni.' };
  }
  const res = await runSchtasks(queryArgs());
  return { ...base, registered: res.code === 0, detail: res.code === 0 ? res.stdout.trim().slice(0, 600) : (res.stderr || res.error || '').trim().slice(0, 300) };
}

async function enable({ intervalMinutes } = {}) {
  if (intervalMinutes) setIntervalMinutes(intervalMinutes);
  if (!supported()) {
    const error = 'A Windows Feladatütemező csak Windowson érhető el, így ezen a rendszeren nem tudom regisztrálni a háttérfeladatot.';
    lastResult = { ok: false, at: new Date().toISOString(), error };
    return { ok: false, supported: false, registered: false, error };
  }
  const res = await runSchtasks(createArgs());
  if (res.code === 0) {
    lastResult = { ok: true, at: new Date().toISOString(), intervalMinutes: opts.intervalMinutes };
    return { ok: true, supported: true, registered: true, intervalMinutes: opts.intervalMinutes, command: commandLine(), detail: res.stdout.trim().slice(0, 300) };
  }
  const error = (res.stderr || res.error || 'A Feladatütemező nem fogadta el a feladatot.').trim().slice(0, 400);
  lastResult = { ok: false, at: new Date().toISOString(), error };
  return { ok: false, supported: true, registered: false, error };
}

async function disable() {
  if (!supported()) {
    const error = 'A Windows Feladatütemező csak Windowson érhető el.';
    lastResult = { ok: false, at: new Date().toISOString(), error };
    return { ok: false, supported: false, registered: false, error };
  }
  const q = await runSchtasks(queryArgs());
  if (q.code !== 0) {
    lastResult = { ok: true, at: new Date().toISOString(), removed: false };
    return { ok: true, supported: true, registered: false, already: true };
  }
  const res = await runSchtasks(deleteArgs());
  if (res.code === 0) {
    lastResult = { ok: true, at: new Date().toISOString(), removed: true };
    return { ok: true, supported: true, registered: false, removed: true };
  }
  const error = (res.stderr || res.error || 'A Feladatütemező nem törölte a feladatot.').trim().slice(0, 400);
  lastResult = { ok: false, at: new Date().toISOString(), error };
  return { ok: false, supported: true, registered: true, error };
}

async function runNow() {
  if (!supported()) return { ok: false, error: 'A Windows Feladatütemező csak Windowson érhető el.' };
  const res = await runSchtasks(runArgs());
  return res.code === 0 ? { ok: true } : { ok: false, error: (res.stderr || res.error || '').trim().slice(0, 300) };
}

module.exports = {
  init, supported, status, enable, disable, runNow, commandLine, taskName, setIntervalMinutes,
  intervalMinutes: () => opts.intervalMinutes,
  _args: { createArgs, deleteArgs, queryArgs, runArgs }, DEFAULT_TASK,
  _setPlatformForTest: (p) => { opts._platform = p; }
};
