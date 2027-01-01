'use strict';
/*
 * TreeAI 0.4.1 – MCP-kliens egykattintásos csatlakoztatása.
 *
 * A Beállítások › Csatlakozók › MCP › „MCP-szerver” fülén a felhasználó egy gombnyomással
 * beírhatja a TreeAI MCP-szerverét egy ismert kliens (Claude Desktop, Claude Code, Cursor)
 * beállításfájljába:
 *   - a meglévő fájl tartalmát megőrzi (csak az mcpServers.treeai bejegyzést írja/írja át),
 *   - írás előtt biztonsági mentést készít (<fájl>.treeai-bak-<időpont>),
 *   - ha a kliens nincs meg a gépen, nem ír semmit, hanem visszaadja a másolható bejegyzést.
 *
 * Claude Desktopnál a stdio hidat használjuk (a TreeAI saját programjával Node módban futtatva,
 * így nem kell a gépen külön Node.js); a Cursor és a Claude Code a helyi HTTP végpontot kapja.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const mcpServer = require('./mcp-server');

const CLIENTS = [
  { id: 'claude-desktop', name: 'Claude Desktop', kind: 'stdio', hint: 'Újraindítás után a Claude Desktop Eszközök menüjében megjelennek a TreeAI eszközei.' },
  { id: 'claude-code', name: 'Claude Code', kind: 'http', hint: 'A Claude Code terminálban a következő indításkor látja a treeai szervert.' },
  { id: 'cursor', name: 'Cursor', kind: 'http', hint: 'A Cursorban a Beállítások › MCP alatt jelenik meg a treeai szerver (újraindítás után).' }
];

function configPathOf(id) {
  const home = os.homedir();
  if (id === 'claude-desktop') {
    if (process.platform === 'win32') {
      const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      return path.join(appdata, 'Claude', 'claude_desktop_config.json');
    }
    if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
    return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude', 'claude_desktop_config.json');
  }
  if (id === 'claude-code') return path.join(home, '.claude.json');
  if (id === 'cursor') return path.join(home, '.cursor', 'mcp.json');
  return '';
}

function installedAt(id, file) {
  if (fs.existsSync(file)) return true;
  try { if (fs.existsSync(path.dirname(file))) return true; } catch (_) { /* ignore */ }
  // A Claude Code-ot a saját mappája is elárulja.
  if (id === 'claude-code') { try { if (fs.existsSync(path.join(os.homedir(), '.claude'))) return true; } catch (_) { /* ignore */ } }
  return false;
}

let _asNode = null;
/** A TreeAI programja (Electron) futtatható-e Node módban? Ha igen, nem kell külön Node a géphez. */
function electronAsNodeWorks() {
  if (_asNode !== null) return _asNode;
  try {
    const r = spawnSync(process.execPath, ['-e', 'process.stdout.write("ok")'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 8000 });
    _asNode = r.status === 0 && /ok/.test(String(r.stdout || ''));
  } catch (_) { _asNode = false; }
  return _asNode;
}

/** A kliens bejegyzése (amit az mcpServers.treeai alá írunk). */
function entryFor(id) {
  const st = mcpServer.status();
  const dataDir = mcpServer.dataDir();
  if (id === 'claude-desktop') {
    mcpServer.ensureBridge();
    const bridge = mcpServer.bridgePath();
    if (electronAsNodeWorks()) {
      return { command: process.execPath, args: [bridge], env: { ELECTRON_RUN_AS_NODE: '1', TREEAI_DATA_DIR: dataDir } };
    }
    return { command: 'node', args: [bridge], env: { TREEAI_DATA_DIR: dataDir } };
  }
  return { type: 'http', url: st.url, headers: { Authorization: `Bearer ${st.token}` } };
}

function entrySnippet(id) {
  const e = entryFor(id);
  return JSON.stringify({ mcpServers: { treeai: e } }, null, 2);
}

/** A kliensek állapota a felületnek: melyik megvan a gépen, melyikben van már TreeAI bejegyzés. */
function clients() {
  return CLIENTS.map((c) => {
    const file = configPathOf(c.id);
    let configured = false;
    try {
      if (file && fs.existsSync(file)) {
        const obj = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
        configured = !!(obj && obj.mcpServers && obj.mcpServers.treeai);
      }
    } catch (_) { configured = false; }
    return { id: c.id, name: c.name, kind: c.kind, hint: c.hint, path: file, installed: !!file && installedAt(c.id, file), configured };
  });
}

/**
 * Csatlakoztatás: a kliens beállításfájljába írja az mcpServers.treeai bejegyzést.
 * @param {string} id  kliens azonosító (claude-desktop | claude-code | cursor)
 * @param {{ configPath?: string }} [opts]  csak teszthez: más beállításfájl-útvonal
 */
function connect(id, opts = {}) {
  const def = CLIENTS.find((c) => c.id === id);
  if (!def) return { ok: false, error: 'Ismeretlen MCP-kliens.' };
  const file = opts.configPath || configPathOf(id);
  if (!file) return { ok: false, error: 'Ehhez a klienshez nem található beállításfájl-útvonal.' };
  const exists = fs.existsSync(file);
  const installed = exists || installedAt(id, file);
  if (!installed) {
    return {
      ok: false, notInstalled: true, client: id, name: def.name, path: file, config: entrySnippet(id),
      error: `${def.name} nem található ezen a gépen (nincs ilyen mappa: ${path.dirname(file)}). A lentebbi beállítást kézzel is beillesztheted.`
    };
  }
  let obj = {};
  let backup = null;
  if (exists) {
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.trim()) {
      try { obj = JSON.parse(raw); } catch (err) {
        return { ok: false, client: id, name: def.name, path: file, error: `A meglévő beállításfájl nem érvényes JSON (${file}) – nem írtam bele semmit, hogy ne sérüljön.` };
      }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) obj = {};
    }
    // Biztonsági mentés az eredeti tartalomról.
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
    backup = `${file}.treeai-bak-${stamp}`;
    try { fs.copyFileSync(file, backup); } catch (_) { backup = null; }
  } else {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (err) {
      return { ok: false, client: id, name: def.name, path: file, error: `A mappa nem hozható létre (${path.dirname(file)}): ${err.message || err}` };
    }
  }
  if (!obj.mcpServers || typeof obj.mcpServers !== 'object' || Array.isArray(obj.mcpServers)) obj.mcpServers = {};
  const had = !!obj.mcpServers.treeai;
  obj.mcpServers.treeai = entryFor(id);
  try {
    fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  } catch (err) {
    return { ok: false, client: id, name: def.name, path: file, backup, error: `Nem sikerült írni a beállításfájlt: ${err.message || err}` };
  }
  return {
    ok: true, client: id, name: def.name, path: file, backup, action: had ? 'updated' : 'added', restart: true,
    message: `${def.name} beállítva (${file}). ${def.hint}`
  };
}

module.exports = { CLIENTS, configPathOf, clients, connect, entryFor, entrySnippet, electronAsNodeWorks };
