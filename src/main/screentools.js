'use strict';
/*
 * TreeAI – Képernyő-eszközök
 * --------------------------
 * A TreeAI Bot / Quick Chat által kért gépi műveletek:
 *   - screenshot(): a képernyő képe (Electron desktopCapturer) → PNG
 *   - click(x, y): egérkattintás a képernyő adott pontján
 *   - typeText(text): szöveg beírása az aktív ablakba
 *   - pressKey(key): billentyű(lenyomás), pl. "enter", "ctrl+c"
 * Windowson PowerShell + user32.dll (SetCursorPos, mouse_event, SendKeys), Linuxon
 * xdotool, ha elérhető. Minden hívás a felhasználó jóváhagyásához kötött.
 */
const { execFile } = require('child_process');
const platform = require('./platform');

function run(cmd, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) resolve({ ok: false, error: String(stderr || err.message || err).trim().slice(0, 600) });
      else resolve({ ok: true, output: String(stdout || '').trim() });
    });
  });
}

function ps(script, timeoutMs = 15000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], timeoutMs);
}

async function hasXdotool() {
  if (process.platform !== 'linux') return false;
  const r = await run('which', ['xdotool']);
  return r.ok;
}

/* A három vezérlő művelet (kattintás, gépelés, billentyű) backendje platform szerint. */
async function backend() {
  if (process.platform === 'win32') return platform.screenBackend({ platform: 'win32' });
  const xd = await hasXdotool();
  return platform.screenBackend({ platform: process.platform, hasXdotool: xd });
}

async function backendStatus() {
  const b = await backend();
  return { ...b, platform: process.platform, platformLabel: platform.platformLabel(), screenshot: platform.screenshotBackend() };
}

/* ------------------------------ képernyőkép ------------------------------ */

async function screenshot({ displayIndex = 0, maxWidth = 1920 } = {}) {
  let electron;
  try { electron = require('electron'); } catch (_) { throw new Error('A képernyőkép csak az Electron főfolyamatából készíthető.'); }
  const { desktopCapturer, screen } = electron;
  if (!desktopCapturer || !screen) throw new Error('A képernyőkép ebben a környezetben nem érhető el.');
  const displays = screen.getAllDisplays();
  const display = displays[displayIndex] || displays[0];
  if (!display) throw new Error('Nem található képernyő.');
  const size = display.size;
  const scale = Math.min(1, maxWidth / Math.max(1, size.width));
  const thumb = { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: thumb, fetchWindowIcons: false });
  if (!sources || !sources.length) throw new Error('A képernyő képe nem készíthető el (nincs forrás).');
  const source = sources.find((s) => String(s.display_id) === String(display.id)) || sources[Math.min(displayIndex, sources.length - 1)];
  const img = source.thumbnail;
  if (!img || img.isEmpty()) throw new Error('Üres képernyőkép érkezett.');
  const png = img.toPNG();
  const dims = img.getSize();
  return {
    png, width: dims.width, height: dims.height,
    screenWidth: size.width, screenHeight: size.height,
    scaleX: size.width / dims.width, scaleY: size.height / dims.height,
    displayIndex: displays.indexOf(display)
  };
}

/* ------------------------------- egérkattintás --------------------------- */

async function click({ x = 0, y = 0, button = 'left', double = false } = {}) {
  const px = Math.round(Number(x) || 0);
  const py = Math.round(Number(y) || 0);
  if (process.platform === 'win32') {
    const down = button === 'right' ? 8 : button === 'middle' ? 32 : 2;
    const up = button === 'right' ? 16 : button === 'middle' ? 64 : 4;
    const clicks = double ? 2 : 1;
    const script = `Add-Type @"
using System; using System.Runtime.InteropServices;
public class TreeAIUser32 {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
[TreeAIUser32]::SetCursorPos(${px}, ${py}) | Out-Null
Start-Sleep -Milliseconds 120
for ($i = 0; $i -lt ${clicks}; $i++) {
  [TreeAIUser32]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [TreeAIUser32]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 90
}
Write-Output "ok"`;
    const r = await ps(script);
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }
  const be = await backend();
  if (be.kind === 'xdotool') {
    const btn = button === 'right' ? 3 : button === 'middle' ? 2 : 1;
    const repeat = double ? ' --repeat 2 --delay 80' : '';
    const r = await run('xdotool', ['mousemove', String(px), String(py), 'click', ...(double ? ['--repeat', '2', '--delay', '80'] : []), String(btn)]);
    return r.ok ? { ok: true } : { ok: false, error: r.error || 'xdotool hiba' };
  }
  return { ok: false, error: be.error || 'A kattintás ezen a rendszeren nem végezhető el.' };
}

/* ------------------------------ szöveg beírása --------------------------- */

async function typeText(text) {
  const value = String(text || '');
  if (!value) return { ok: false, error: 'Üres szöveg.' };
  if (process.platform === 'win32') {
    const b64 = Buffer.from(value, 'utf8').toString('base64');
    const script = `Add-Type -AssemblyName System.Windows.Forms
$text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
$old = $null
try { $old = Get-Clipboard -Raw -ErrorAction SilentlyContinue } catch { $old = $null }
Set-Clipboard -Value $text
Start-Sleep -Milliseconds 180
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 250
if ($old) { try { Set-Clipboard -Value $old } catch { } }
Write-Output "ok"`;
    const r = await ps(script, 20000);
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }
  const be = await backend();
  if (be.kind === 'xdotool') {
    const r = await run('xdotool', ['type', '--delay', '25', '--', value], 30000);
    return r.ok ? { ok: true } : { ok: false, error: r.error || 'xdotool hiba' };
  }
  return { ok: false, error: be.error || 'A gépelés ezen a rendszeren nem végezhető el.' };
}

/* ------------------------------ billentyűk ------------------------------- */

const KEY_MAP_WIN = {
  enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}', backspace: '{BACKSPACE}', bs: '{BACKSPACE}',
  delete: '{DELETE}', del: '{DELETE}', insert: '{INSERT}', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
  up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', space: ' ', printscreen: '{PRTSC}',
  f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}', f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}'
};
const MOD_WIN = { ctrl: '^', control: '^', alt: '%', shift: '+', win: '' };

function toSendKeys(combo) {
  const parts = String(combo || '').toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  let mods = '';
  let key = '';
  for (const p of parts) {
    if (MOD_WIN[p] !== undefined && parts.length > 1) { mods += MOD_WIN[p]; continue; }
    key = KEY_MAP_WIN[p] || (p.length === 1 ? p : '');
  }
  if (!key) return '';
  return mods + key;
}

async function pressKey(combo) {
  const raw = String(combo || '').trim();
  if (!raw) return { ok: false, error: 'Üres billentyű.' };
  if (process.platform === 'win32') {
    const seq = toSendKeys(raw);
    if (!seq) return { ok: false, error: `Ismeretlen billentyű: ${raw}` };
    const b64 = Buffer.from(seq, 'utf8').toString('base64');
    const script = `Add-Type -AssemblyName System.Windows.Forms
$seq = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
[System.Windows.Forms.SendKeys]::SendWait($seq)
Write-Output "ok"`;
    const r = await ps(script);
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }
  const be = await backend();
  if (be.kind === 'xdotool') {
    const parts = raw.toLowerCase().split('+').map((p) => p.trim()).filter(Boolean).map((p) => (p === 'ctrl' || p === 'control' ? 'ctrl' : p === 'esc' ? 'Escape' : p === 'enter' ? 'Return' : p === 'win' ? 'super' : p));
    const r = await run('xdotool', ['key', '--', parts.join('+')]);
    return r.ok ? { ok: true } : { ok: false, error: r.error || 'xdotool hiba' };
  }
  return { ok: false, error: be.error || 'A billentyű ezen a rendszeren nem küldhető el.' };
}

module.exports = { screenshot, click, typeText, pressKey, toSendKeys, backendStatus };
