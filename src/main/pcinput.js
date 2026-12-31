'use strict';
/* TreeAI 0.3.5 – a laptop vezérlése a telefonról (és az AI-tól): egér, görgetés, gépelés,
 * billentyűk, appok listázása/megnyitása. A koordináták valódi képernyő-pixelek (fizikai px).
 *
 * Platformok:
 *   - Windows: PowerShell + Win32 (SetCursorPos, mouse_event, keybd_event). A szöveget a
 *     vágólapra tesszük és Ctrl+V-vel illesztjük be (így az ékezetes és Unicode szöveg is jó).
 *   - Linux: xdotool (ha nincs telepítve, érthető hibaüzenet).
 *   - macOS: egyelőre nem támogatott – világos hibaüzenet.
 */
const { execFile, spawn } = require('child_process');
const os = require('os');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';

function run(cmd, args, { timeout = 15000, input = null } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { const e = new Error(String((stderr || err.message || '').trim() || err.message)); e.code = err.code; return reject(e); }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    }); } catch (err) { return reject(err); }
    if (input != null && child.stdin) { try { child.stdin.end(input); } catch (_) { /* ignore */ } }
  });
}
/* PowerShell: a scriptet UTF-16LE base64-ként adjuk át (-EncodedCommand), így nincs idézőjel-gond. */
function ps(script, opts = {}) {
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { timeout: 20000, ...opts }).then((r) => r.stdout.trim());
}
async function hasXdotool() {
  try { await run('which', ['xdotool']); return true; } catch (_) { return false; }
}
function unsupported() {
  if (IS_MAC) return new Error('A laptop távvezérlése (egér, billentyűzet) macOS-en egyelőre nem támogatott. A képernyő és a fájlok átvitele működik.');
  return new Error('A laptop távvezérlése ezen a rendszeren nem támogatott.');
}
const PS_MOUSE = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class TreeAIInput {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[void][TreeAIInput]::SetProcessDPIAware()
`;
async function winPs(body) {
  return ps(PS_MOUSE + '\n' + body);
}
/* ------------------------------ képernyő méret ------------------------------ */
async function screenSize() {
  if (IS_WIN) {
    const out = await winPs('[Console]::WriteLine("{0} {1}", [TreeAIInput]::GetSystemMetrics(0), [TreeAIInput]::GetSystemMetrics(1))');
    const [w, h] = out.split(/\s+/).map((n) => parseInt(n, 10));
    if (!w || !h) throw new Error('A képernyő mérete nem olvasható ki.');
    return { w, h };
  }
  if (IS_LINUX) {
    if (!(await hasXdotool())) throw new Error('A távvezérléshez Linuxon telepíteni kell az xdotool csomagot (sudo apt install xdotool).');
    const { stdout } = await run('xdotool', ['getdisplaygeometry']);
    const [w, h] = stdout.trim().split(/\s+/).map((n) => parseInt(n, 10));
    return { w: w || 1920, h: h || 1080 };
  }
  throw unsupported();
}
/* ------------------------------ egér ------------------------------ */
async function move(x, y) {
  const px = Math.round(Number(x) || 0); const py = Math.round(Number(y) || 0);
  if (IS_WIN) { await winPs(`[void][TreeAIInput]::SetCursorPos(${px}, ${py})`); return { ok: true, x: px, y: py }; }
  if (IS_LINUX) { if (!(await hasXdotool())) throw unsupported(); await run('xdotool', ['mousemove', String(px), String(py)]); return { ok: true, x: px, y: py }; }
  throw unsupported();
}
async function click(x, y, { button = 'left', double = false } = {}) {
  const px = Math.round(Number(x) || 0); const py = Math.round(Number(y) || 0);
  const b = button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';
  if (IS_WIN) {
    const down = b === 'right' ? '0x0008' : b === 'middle' ? '0x0020' : '0x0002';
    const up = b === 'right' ? '0x0010' : b === 'middle' ? '0x0040' : '0x0004';
    const times = double ? 2 : 1;
    await winPs(`[void][TreeAIInput]::SetCursorPos(${px}, ${py}); Start-Sleep -Milliseconds 40; for ($i=0; $i -lt ${times}; $i++) { [TreeAIInput]::mouse_event(${down},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [TreeAIInput]::mouse_event(${up},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60 }`);
    return { ok: true, x: px, y: py, button: b, double: !!double };
  }
  if (IS_LINUX) {
    if (!(await hasXdotool())) throw unsupported();
    const btn = b === 'right' ? '3' : b === 'middle' ? '2' : '1';
    const args = ['mousemove', String(px), String(py), 'click'];
    if (double) args.push('--repeat', '2', '--delay', '80');
    args.push(btn);
    await run('xdotool', args);
    return { ok: true, x: px, y: py, button: b, double: !!double };
  }
  throw unsupported();
}
async function scroll(x, y, dy, dx = 0) {
  const px = Math.round(Number(x) || 0); const py = Math.round(Number(y) || 0);
  const vy = Math.round(Number(dy) || 0); const vx = Math.round(Number(dx) || 0);
  if (IS_WIN) {
    // A Windows görgetés 120 egységenként egy „kattintás”; a dy pozitív = lefelé (mint a telefonon).
    const notches = Math.max(1, Math.min(30, Math.round(Math.abs(vy) / 100) || 1));
    const wheel = vy < 0 ? 120 : -120;
    const hwheel = vx ? (vx < 0 ? 120 : -120) : 0;
    await winPs(`[void][TreeAIInput]::SetCursorPos(${px}, ${py}); Start-Sleep -Milliseconds 30; for ($i=0; $i -lt ${notches}; $i++) { [TreeAIInput]::mouse_event(0x0800,0,0,${wheel},[UIntPtr]::Zero); ${hwheel ? `[TreeAIInput]::mouse_event(0x01000,0,0,${hwheel},[UIntPtr]::Zero);` : ''} Start-Sleep -Milliseconds 25 }`);
    return { ok: true, dy: vy };
  }
  if (IS_LINUX) {
    if (!(await hasXdotool())) throw unsupported();
    await run('xdotool', ['mousemove', String(px), String(py)]);
    const btn = vy < 0 ? '4' : '5';
    const n = Math.max(1, Math.min(30, Math.round(Math.abs(vy) / 100) || 1));
    await run('xdotool', ['click', '--repeat', String(n), '--delay', '30', btn]);
    return { ok: true, dy: vy };
  }
  throw unsupported();
}
/* ------------------------------ billentyűzet ------------------------------ */
const WIN_VK = { enter: '0x0D', esc: '0x1B', escape: '0x1B', tab: '0x09', backspace: '0x08', del: '0x2E', delete: '0x2E', win: '0x5B', up: '0x26', down: '0x28', left: '0x25', right: '0x27', space: '0x20', home: '0x24', end: '0x23', pageup: '0x21', pagedown: '0x22' };
const XDO_KEY = { enter: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'BackSpace', del: 'Delete', delete: 'Delete', win: 'super', up: 'Up', down: 'Down', left: 'Left', right: 'Right', space: 'space', home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next' };
async function type(text) {
  const t = String(text == null ? '' : text).slice(0, 4000);
  if (!t) return { ok: true, typed: 0 };
  if (IS_WIN) {
    // Vágólap + Ctrl+V: így az ékezetes és a magyar billentyűzetkiosztástól független szöveg is helyesen kerül be.
    const b64 = Buffer.from(t, 'utf8').toString('base64');
    await winPs(`$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')); Set-Clipboard -Value $t; Start-Sleep -Milliseconds 60; [TreeAIInput]::keybd_event(0x11,0,0,[UIntPtr]::Zero); [TreeAIInput]::keybd_event(0x56,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [TreeAIInput]::keybd_event(0x56,0,2,[UIntPtr]::Zero); [TreeAIInput]::keybd_event(0x11,0,2,[UIntPtr]::Zero)`);
    return { ok: true, typed: t.length };
  }
  if (IS_LINUX) {
    if (!(await hasXdotool())) throw unsupported();
    await run('xdotool', ['type', '--clearmodifiers', '--delay', '12', '--', t]);
    return { ok: true, typed: t.length };
  }
  throw unsupported();
}
async function key(name) {
  const k = String(name || '').toLowerCase().trim();
  if (IS_WIN) {
    const combo = (vk, mod) => `[TreeAIInput]::keybd_event(${mod},0,0,[UIntPtr]::Zero); [TreeAIInput]::keybd_event(${vk},0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [TreeAIInput]::keybd_event(${vk},0,2,[UIntPtr]::Zero); [TreeAIInput]::keybd_event(${mod},0,2,[UIntPtr]::Zero)`;
    if (k === 'copy') { await winPs(combo('0x43', '0x11')); return { ok: true, key: k }; }
    if (k === 'paste') { await winPs(combo('0x56', '0x11')); return { ok: true, key: k }; }
    if (k === 'alt-tab' || k === 'alttab') { await winPs(combo('0x09', '0x12')); return { ok: true, key: k }; }
    if (k === 'win') { await winPs('[TreeAIInput]::keybd_event(0x5B,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [TreeAIInput]::keybd_event(0x5B,0,2,[UIntPtr]::Zero)'); return { ok: true, key: k }; }
    const vk = WIN_VK[k];
    if (!vk) throw new Error(`Ismeretlen billentyű: ${k} (enter, esc, tab, backspace, del, win, copy, paste, nyilak).`);
    await winPs(`[TreeAIInput]::keybd_event(${vk},0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [TreeAIInput]::keybd_event(${vk},0,2,[UIntPtr]::Zero)`);
    return { ok: true, key: k };
  }
  if (IS_LINUX) {
    if (!(await hasXdotool())) throw unsupported();
    const map = { copy: 'ctrl+c', paste: 'ctrl+v', 'alt-tab': 'alt+Tab', alttab: 'alt+Tab' };
    const x = map[k] || XDO_KEY[k];
    if (!x) throw new Error(`Ismeretlen billentyű: ${k} (enter, esc, tab, backspace, del, win, copy, paste, nyilak).`);
    await run('xdotool', ['key', '--clearmodifiers', x]);
    return { ok: true, key: k };
  }
  throw unsupported();
}
/* ------------------------------ appok ------------------------------ */
async function listApps() {
  if (IS_WIN) {
    const out = await ps(`Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim() -ne '' } | Select-Object -ExpandProperty MainWindowTitle -Unique | Out-String -Width 200`);
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 60);
  }
  if (IS_LINUX) {
    try {
      const { stdout } = await run('wmctrl', ['-l']);
      const titles = stdout.split(/\r?\n/).map((l) => l.trim().split(/\s+/).slice(3).join(' ')).filter(Boolean);
      if (titles.length) return [...new Set(titles)].slice(0, 60);
    } catch (_) { /* wmctrl nincs: xdotool */ }
    try {
      const { stdout } = await run('xdotool', ['search', '--onlyvisible', '--name', '', 'getwindowname', '%@']);
      return [...new Set(stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))].slice(0, 60);
    } catch (_) { return []; }
  }
  throw unsupported();
}
const WIN_ALIAS = { calculator: 'calc', calc: 'calc', 'számológép': 'calc', notepad: 'notepad', jegyzettömb: 'notepad', explorer: 'explorer', 'fájlkezelő': 'explorer', paint: 'mspaint', festés: 'mspaint', cmd: 'cmd', terminal: 'wt', powershell: 'powershell', chrome: 'chrome', 'google chrome': 'chrome', edge: 'msedge', 'microsoft edge': 'msedge', firefox: 'firefox', word: 'winword', excel: 'excel', powerpoint: 'powerpnt', settings: 'ms-settings:', beállítások: 'ms-settings:' };
const LINUX_ALIAS = { calculator: 'gnome-calculator', calc: 'gnome-calculator', notepad: 'gedit', explorer: 'nautilus', terminal: 'gnome-terminal', chrome: 'google-chrome', edge: 'microsoft-edge', firefox: 'firefox', settings: 'gnome-control-center', beállítások: 'gnome-control-center' };
async function openApp(name) {
  const raw = String(name || '').trim();
  if (!raw) throw new Error('Hiányzik az app neve.');
  if (IS_WIN) {
    const target = WIN_ALIAS[raw.toLowerCase()] || raw;
    await ps(`Start-Process '${target.replace(/'/g, "''")}'`);
    return { ok: true, app: raw };
  }
  if (IS_LINUX) {
    const target = LINUX_ALIAS[raw.toLowerCase()] || raw;
    try {
      const child = spawn('sh', ['-c', `nohup "${target.replace(/"/g, '')}" >/dev/null 2>&1 &`], { detached: true, stdio: 'ignore' });
      child.unref();
      return { ok: true, app: raw };
    } catch (err) { throw new Error(`Az app nem indítható: ${raw}`); }
  }
  throw unsupported();
}
function info() {
  return { platform: process.platform, host: os.hostname(), supported: IS_WIN || IS_LINUX, note: IS_MAC ? 'macOS-en a távvezérlés nem támogatott.' : '' };
}

module.exports = { info, screenSize, move, click, scroll, type, key, listApps, openApp, _winPs: winPs };
