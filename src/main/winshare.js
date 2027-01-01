'use strict';
/*
 * TreeAI – Windows megosztási felület (0.3.1)
 *
 * Windowson a fájlok jobb klikkes menüjébe és a „Küldés →” (SendTo) menübe is bekerül a TreeAI:
 *   - Jobb klikk egy fájlra/mappára → „Megosztás a TreeAI-nak”  (HKCU\Software\Classes\*\shell\TreeAI)
 *   - Küldés → TreeAI                                           (%APPDATA%\Microsoft\Windows\SendTo\TreeAI.lnk)
 * Mindkettő az appot a fájl útvonalával indítja el; a már futó TreeAI a 'second-instance' eseményen
 * át megkapja az útvonalat, és a megosztás ablakot előre kitöltve megnyitja.
 *
 * Csak Windowson, telepített (packaged) appnál fut; máshol (Linux/macOS, fejlesztői mód) nem nyúl
 * semmihez. A regisztráció idempotens, minden indításkor frissül (az .exe helye frissítés után változhat).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const VERB_KEY = 'HKCU\\Software\\Classes\\*\\shell\\TreeAI';
const DIR_VERB_KEY = 'HKCU\\Software\\Classes\\Directory\\shell\\TreeAI';
const VERB_NAME = 'Megosztás a TreeAI-nak';

function reg(args) {
  return execFileSync('reg.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 8000 });
}

function sendToDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'SendTo');
}

function psQuote(s) { return `'${String(s).replace(/'/g, "''")}'`; }

/* A SendTo parancsikon létrehozása PowerShell + WScript.Shell segítségével (nem kell hozzá csomag). */
function makeSendToShortcut(exePath) {
  const lnk = path.join(sendToDir(), 'TreeAI.lnk');
  if (!fs.existsSync(sendToDir())) return false;
  const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(lnk)});$s.TargetPath=${psQuote(exePath)};$s.Arguments=${psQuote('--share')};$s.WorkingDirectory=${psQuote(path.dirname(exePath))};$s.Description=${psQuote('Megosztás a TreeAI-nak')};$s.Save()`;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, stdio: 'ignore', timeout: 15000 });
    return fs.existsSync(lnk);
  } catch (_) { return false; }
}

/*
 * install({ exePath }) → { ok, verb, sendTo, skipped? }
 * Csak win32 + packaged esetén csinál bármit. Hiba esetén nem dob: { ok:false, error }.
 */
function install({ exePath, packaged = true, platform = process.platform } = {}) {
  if (platform !== 'win32') return { ok: false, skipped: 'nem Windows' };
  if (!packaged) return { ok: false, skipped: 'fejlesztői mód' };
  const exe = exePath || process.execPath;
  if (!exe || !fs.existsSync(exe)) return { ok: false, error: 'Az .exe nem található.' };
  const command = `"${exe}" --share "%1"`;
  let verb = false;
  let dirVerb = false;
  let sendTo = false;
  try {
    reg(['add', VERB_KEY, '/ve', '/t', 'REG_SZ', '/d', VERB_NAME, '/f']);
    reg(['add', VERB_KEY, '/v', 'Icon', '/t', 'REG_SZ', '/d', `"${exe}",0`, '/f']);
    reg(['add', `${VERB_KEY}\\command`, '/ve', '/t', 'REG_SZ', '/d', command, '/f']);
    verb = true;
  } catch (_) { verb = false; }
  try {
    reg(['add', DIR_VERB_KEY, '/ve', '/t', 'REG_SZ', '/d', VERB_NAME, '/f']);
    reg(['add', DIR_VERB_KEY, '/v', 'Icon', '/t', 'REG_SZ', '/d', `"${exe}",0`, '/f']);
    reg(['add', `${DIR_VERB_KEY}\\command`, '/ve', '/t', 'REG_SZ', '/d', command, '/f']);
    dirVerb = true;
  } catch (_) { dirVerb = false; }
  try { sendTo = makeSendToShortcut(exe); } catch (_) { sendTo = false; }
  return { ok: verb || dirVerb || sendTo, verb, dirVerb, sendTo };
}

/* A regisztráció visszavonása (beállításból kikapcsolható). */
function uninstall({ platform = process.platform } = {}) {
  if (platform !== 'win32') return { ok: false, skipped: 'nem Windows' };
  let ok = false;
  try { reg(['delete', VERB_KEY, '/f']); ok = true; } catch (_) { /* nem volt */ }
  try { reg(['delete', DIR_VERB_KEY, '/f']); ok = true; } catch (_) { /* nem volt */ }
  try { const lnk = path.join(sendToDir(), 'TreeAI.lnk'); if (fs.existsSync(lnk)) { fs.unlinkSync(lnk); ok = true; } } catch (_) { /* ignore */ }
  return { ok };
}

function isInstalled({ platform = process.platform } = {}) {
  if (platform !== 'win32') return false;
  try {
    execFileSync('reg.exe', ['query', `${VERB_KEY}\\command`], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    return true;
  } catch (_) { return false; }
}

module.exports = { install, uninstall, isInstalled, makeSendToShortcut, VERB_KEY, DIR_VERB_KEY, VERB_NAME };
