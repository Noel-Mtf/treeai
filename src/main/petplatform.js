'use strict';
/*
 * TreeAI Bot – platformfüggő réteg
 * ---------------------------------
 * Minden, ami a kisállat „élő” viselkedéséhez a rendszertől kell:
 *   - hol van a tálca / a munkaterület széle (taskbarLedge),
 *   - hol van a kurzor (cursorPoint) és mennyi ideje nem nyúltak a géphez (idleSeconds),
 *   - mi van a képernyőn: szövegek, gombok, asztali ikonok (readTargets).
 *
 * Windowson a képernyőn lévő elemeket a Windows UI Automation adja (PowerShell,
 * rejtett ablakkal): szövegmezők, feliratok, gombok, listaelemek – köztük az
 * asztali ikonok is. Ha ez nem elérhető vagy nem ad találatot, képernyőkép +
 * helyi OCR (tesseract.js) adja a szövegsorokat. Linuxon/macOS-en (és mindenhol
 * tartalékként) szintén az OCR fut. Ha egyik sem megy, a függvények hibát
 * nem dobnak, csak üres találatlistát adnak, és a kisállat a tálcán marad.
 *
 * A tiszta függvények (taskbarLedge, parseUiaJson, parseOcrBlocks, toDipRect,
 * screenReaderBackend) önteszttel ellenőrizhetők Electron nélkül.
 */
const { execFile } = require('child_process');
let electron = null;
try { electron = require('electron'); } catch (_) { electron = null; }

/* A Windows UI Automation felderítő szkript (PowerShell 5.1). Csak a látható,
 * értelmes méretű és feliratú elemeket adja vissza JSON-ben, képernyő-pixelben. */
const UIA_SCRIPT = [
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName UIAutomationClient",
  "Add-Type -AssemblyName UIAutomationTypes",
  "$AE = [System.Windows.Automation.AutomationElement]",
  "$CT = [System.Windows.Automation.ControlType]",
  "$names = @('Text','Edit','Button','SplitButton','MenuItem','CheckBox','RadioButton','TabItem','Hyperlink','ListItem','TreeItem','DataItem')",
  "$kind = @{ 'Text'='text'; 'Edit'='text'; 'Button'='button'; 'SplitButton'='button'; 'MenuItem'='button'; 'CheckBox'='button'; 'RadioButton'='button'; 'TabItem'='button'; 'Hyperlink'='link'; 'ListItem'='icon'; 'TreeItem'='icon'; 'DataItem'='item' }",
  "$list = New-Object 'System.Collections.Generic.List[System.Windows.Automation.Condition]'",
  "foreach ($n in $names) { $v = $CT.GetProperty($n).GetValue($null); if ($v -ne $null) { $list.Add((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $v))) } }",
  "$cond = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]$list.ToArray())",
  "$max = 320",
  "$res = New-Object System.Collections.ArrayList",
  "$all = $null",
  "try { $all = $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond) } catch { $all = $null }",
  "if ($all -ne $null) {",
  "  for ($i = 0; $i -lt $all.Count -and $res.Count -lt $max; $i++) {",
  "    try {",
  "      $e = $all.Item($i)",
  "      $c = $e.Current",
  "      $tn = $c.ControlType.ProgrammaticName -replace '^ControlType\\.', ''",
  "      if (-not $kind.ContainsKey($tn)) { continue }",
  "      $n = $c.Name",
  "      if ($null -eq $n) { $n = '' }",
  "      $n = ($n -replace '\\s+', ' ').Trim()",
  "      if ($n.Length -lt 1 -or $n.Length -gt 120) { continue }",
  "      if ($c.IsOffscreen) { continue }",
  "      $r = $c.BoundingRectangle",
  "      if ($r.IsEmpty -or $r.Width -lt 10 -or $r.Height -lt 6 -or $r.Width -gt 1200 -or $r.Height -gt 220) { continue }",
  "      [void]$res.Add([pscustomobject]@{ k = $kind[$tn]; n = $n; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height })",
  "    } catch { }",
  "  }",
  "}",
  "if ($res.Count -eq 0) { Write-Output '[]' } else { Write-Output (ConvertTo-Json -InputObject @($res) -Compress -Depth 2) }"
].join('\n');

/* --------------------------- tiszta függvények --------------------------- */
/* A tálca „pereme”, ahol a kisállat áll: a munkaterület alsó széle (Windows). */
function taskbarLedge({ workArea, size }) {
  return { y: Math.round(workArea.y + workArea.height - size), edge: 'bottom' };
}

/* Melyik képernyő-olvasó backend elérhető az adott rendszeren. */
function screenReaderBackend({ platform = process.platform, ocrAvailable = true } = {}) {
  if (platform === 'win32') {
    return { kind: 'uia', available: true, label: 'Windows UI Automation', note: 'Szövegek, gombok és asztali ikonok a képernyőn (UI Automation), tartalékként OCR.' };
  }
  if (ocrAvailable) {
    return { kind: 'ocr', available: true, label: 'képernyő-OCR (tesseract.js)', note: 'A képernyőn látható szövegsorok helyi szövegfelismeréssel.' };
  }
  return { kind: 'none', available: false, label: 'nincs', note: 'Ezen a rendszeren nincs képernyő-olvasás: a kisállat a tálcán marad.' };
}

/* A UI Automation JSON kimenetének feldolgozása. */
function parseUiaJson(text) {
  let data;
  try { data = JSON.parse(String(text || '').trim() || '[]'); } catch (_) { return []; }
  if (!data) return [];
  if (!Array.isArray(data)) data = [data];
  const out = [];
  const seen = new Map();
  for (const d of data) {
    if (!d) continue;
    const kind = String(d.k || 'text');
    const label = String(d.n || '').replace(/\s+/g, ' ').trim();
    const x = Number(d.x); const y = Number(d.y); const w = Number(d.w); const h = Number(d.h);
    if (!label || !Number.isFinite(x) || !Number.isFinite(y) || !(w > 0) || !(h > 0)) continue;
    const base = `${kind}:${label}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    out.push({ id: `uia:${base}#${n}`, kind, label, x, y, w, h });
  }
  return out;
}

/* A tesseract.js blokkjainak feldolgozása szövegsorokra (a képernyőn lévő mondatok). */
function parseOcrBlocks(data, { offsetX = 0, offsetY = 0, scaleX = 1, scaleY = 1, minConfidence = 55 } = {}) {
  const out = [];
  const blocks = (data && data.blocks) || [];
  const seen = new Map();
  for (const b of blocks) {
    for (const p of (b && b.paragraphs) || []) {
      for (const l of (p && p.lines) || []) {
        const label = String((l && l.text) || '').replace(/\s+/g, ' ').trim();
        if (label.length < 2) continue;
        if (Number(l.confidence || 0) < minConfidence) continue;
        const bb = l.bbox;
        if (!bb) continue;
        const x = Math.round(offsetX + bb.x0 * scaleX);
        const y = Math.round(offsetY + bb.y0 * scaleY);
        const w = Math.round((bb.x1 - bb.x0) * scaleX);
        const h = Math.round((bb.y1 - bb.y0) * scaleY);
        if (!(w >= 10) || !(h >= 6)) continue;
        const base = `ocr:${label}`;
        const n = (seen.get(base) || 0) + 1;
        seen.set(base, n);
        out.push({ id: `${base}#${n}`, kind: 'text', label, x, y, w, h });
      }
    }
  }
  return out;
}

/* Fizikai képernyő-pixel (UIA) → Electron DIP koordináta. */
function toDipRect(rect, { scaleFactor = 1, screenToDip = null } = {}) {
  if (typeof screenToDip === 'function') {
    try {
      const a = screenToDip({ x: rect.x, y: rect.y });
      const b = screenToDip({ x: rect.x + rect.w, y: rect.y + rect.h });
      if (a && b && Number.isFinite(a.x) && Number.isFinite(b.x)) {
        return { x: Math.round(a.x), y: Math.round(a.y), w: Math.max(1, Math.round(b.x - a.x)), h: Math.max(1, Math.round(b.y - a.y)) };
      }
    } catch (_) { /* tovább a skálázásra */ }
  }
  const sf = Number(scaleFactor) > 0 ? Number(scaleFactor) : 1;
  return { x: Math.round(rect.x / sf), y: Math.round(rect.y / sf), w: Math.max(1, Math.round(rect.w / sf)), h: Math.max(1, Math.round(rect.h / sf)) };
}

/* --------------------------- Electron adapterek -------------------------- */
function screenApi() { return electron && electron.screen ? electron.screen : null; }

function displayInfo(display) {
  const d = display || {};
  const bounds = d.bounds || { x: 0, y: 0, width: d.size ? d.size.width : 1920, height: d.size ? d.size.height : 1080 };
  const workArea = d.workArea || bounds;
  return {
    display: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    workArea: { x: workArea.x, y: workArea.y, width: workArea.width, height: workArea.height },
    scaleFactor: Number(d.scaleFactor) || 1,
    id: d.id
  };
}

function cursorPoint() {
  const s = screenApi();
  if (!s) return null;
  try { return s.getCursorScreenPoint(); } catch (_) { return null; }
}

function idleSeconds() {
  try {
    if (electron && electron.powerMonitor) return Number(electron.powerMonitor.getSystemIdleTime()) || 0;
  } catch (_) { /* ignore */ }
  return 0;
}

function runUia(timeoutMs) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(UIA_SCRIPT, 'utf16le').toString('base64');
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve({ ok: false, error: String(err.message || err).slice(0, 200) });
        resolve({ ok: true, text: String(stdout || '') });
      });
    } catch (err) { resolve({ ok: false, error: String(err.message || err).slice(0, 200) }); }
  });
}

async function readUiaTargets({ display, timeoutMs = 6500 } = {}) {
  const info = displayInfo(display);
  const r = await runUia(timeoutMs);
  if (!r.ok) return { ok: false, kind: 'uia', error: r.error, targets: [] };
  const raw = parseUiaJson(r.text);
  const s = screenApi();
  const screenToDip = process.platform === 'win32' && s && typeof s.screenToDipPoint === 'function' ? (pt) => s.screenToDipPoint(pt) : null;
  const targets = raw.map((t) => ({ ...t, ...toDipRect(t, { scaleFactor: info.scaleFactor, screenToDip }) }));
  return { ok: true, kind: 'uia', targets };
}

let ocrWorker = null;
let ocrWorkerLang = '';
let ocrBusy = false;

async function getOcrWorker(lang) {
  if (ocrWorker && ocrWorkerLang === lang) return ocrWorker;
  if (ocrWorker) { try { await ocrWorker.terminate(); } catch (_) { /* ignore */ } ocrWorker = null; }
  const T = require('tesseract.js');
  const ocr = require('./ocr');
  const dir = ocr.langCacheDir();
  try { require('fs').mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  ocrWorker = await T.createWorker(ocr.normalizeLangs(lang), 1, { cachePath: dir });
  ocrWorkerLang = lang;
  return ocrWorker;
}

async function readOcrTargets({ display, displayIndex = 0, maxWidth = 1600, lang = 'eng+hun' } = {}) {
  if (ocrBusy) return { ok: false, kind: 'ocr', error: 'fut', targets: [] };
  ocrBusy = true;
  try {
    const info = displayInfo(display);
    const screentools = require('./screentools');
    const shot = await screentools.screenshot({ displayIndex, maxWidth });
    let data;
    try {
      const w = await getOcrWorker(lang);
      const res = await w.recognize(shot.png, {}, { blocks: true, text: false });
      data = res && res.data;
    } catch (err) {
      // ha a magyar nyelvi adat nem érhető el, csak angollal próbáljuk
      if (lang !== 'eng') {
        try {
          const w = await getOcrWorker('eng');
          const res = await w.recognize(shot.png, {}, { blocks: true, text: false });
          data = res && res.data;
        } catch (err2) { return { ok: false, kind: 'ocr', error: String(err2.message || err2).slice(0, 200), targets: [] }; }
      } else return { ok: false, kind: 'ocr', error: String(err.message || err).slice(0, 200), targets: [] };
    }
    const targets = parseOcrBlocks(data, { offsetX: info.display.x, offsetY: info.display.y, scaleX: shot.scaleX, scaleY: shot.scaleY });
    return { ok: true, kind: 'ocr', targets };
  } catch (err) {
    return { ok: false, kind: 'ocr', error: String(err.message || err).slice(0, 200), targets: [] };
  } finally { ocrBusy = false; }
}

/* Egységes belépési pont: a rendszerhez illő backenddel olvassa a képernyőt. */
const breaker = { uiaFails: 0, uiaRetryAt: 0 };

async function readTargets({ display, displayIndex = 0, platform = process.platform, forceKind } = {}) {
  const backend = screenReaderBackend({ platform, ocrAvailable: true });
  if (backend.kind === 'none') return { ok: false, kind: 'none', targets: [] };
  const wantUia = backend.kind === 'uia' && forceKind !== 'ocr' && Date.now() >= breaker.uiaRetryAt;
  if (wantUia) {
    const r = await readUiaTargets({ display });
    if (r.ok && r.targets.length) { breaker.uiaFails = 0; return r; }
    if (!r.ok) {
      breaker.uiaFails += 1;
      if (breaker.uiaFails >= 2) breaker.uiaRetryAt = Date.now() + 5 * 60 * 1000;
    }
    // üres vagy hibás UIA → OCR tartalék
    const o = await readOcrTargets({ display, displayIndex });
    if (o.ok && o.targets.length) return o;
    return r.ok ? { ok: true, kind: 'uia', targets: [] } : o;
  }
  return readOcrTargets({ display, displayIndex });
}

function status({ platform = process.platform } = {}) {
  const b = screenReaderBackend({ platform, ocrAvailable: true });
  return {
    ok: true, platform, platformLabel: platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : platform,
    backend: b, cursor: !!screenApi(), idle: !!(electron && electron.powerMonitor)
  };
}

module.exports = {
  UIA_SCRIPT, taskbarLedge, screenReaderBackend, parseUiaJson, parseOcrBlocks, toDipRect,
  displayInfo, cursorPoint, idleSeconds, readUiaTargets, readOcrTargets, readTargets, status,
  _resetOcr: async () => { try { if (ocrWorker) await ocrWorker.terminate(); } catch (_) { /* ignore */ } ocrWorker = null; ocrWorkerLang = ''; breaker.uiaFails = 0; breaker.uiaRetryAt = 0; }
};
