'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let state = null;

function defaultDataDir() {
  if (process.env.TREEAI_DATA_DIR) return path.resolve(process.env.TREEAI_DATA_DIR);
  if (process.platform === 'win32') {
    // A felhasználó kérésének megfelelően a védett adatmappa alapból a C: meghajtón van.
    return 'C:\\TreeAI-Data';
  }
  return path.join(os.homedir(), 'TreeAI-Data');
}

/** Tartalék adatmappa, ha az alapértelmezett (pl. C:\TreeAI-Data) nem hozható létre (jogosultság, írásvédett meghajtó). */
function fallbackDataDir() {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'TreeAI-Data');
  }
  return path.join(os.homedir(), 'TreeAI-Data');
}

function protectDirectory(dir) {
  const marker = path.join(dir, '.protected');
  if (fs.existsSync(marker)) return { protected: true, method: 'already' };
  try {
    if (process.platform === 'win32') {
      // Örökölt jogosultságok elvétele, csak az aktuális felhasználó és a SYSTEM kap hozzáférést.
      const user = process.env.USERNAME || os.userInfo().username;
      execFileSync('icacls', [
        dir,
        '/inheritance:r',
        '/grant:r', `${user}:(OI)(CI)F`,
        '/grant:r', 'SYSTEM:(OI)(CI)F'
      ], { windowsHide: true, stdio: 'ignore' });
      fs.writeFileSync(marker, JSON.stringify({ method: 'icacls', user, at: new Date().toISOString() }), 'utf8');
      return { protected: true, method: 'icacls' };
    }
    fs.chmodSync(dir, 0o700);
    fs.writeFileSync(marker, JSON.stringify({ method: 'chmod-700', at: new Date().toISOString() }), 'utf8');
    return { protected: true, method: 'chmod-700' };
  } catch (err) {
    try {
      fs.writeFileSync(path.join(dir, 'protection-warning.txt'), `Nem sikerült a mappa jogosultságait korlátozni: ${err.message}\n`, 'utf8');
    } catch (_) { /* ignore */ }
    return { protected: false, method: 'none', error: err.message };
  }
}

function initPaths(userDataDir) {
  const bootstrapFile = path.join(userDataDir, 'bootstrap.json');
  let dataDir = defaultDataDir();
  try {
    if (fs.existsSync(bootstrapFile)) {
      const boot = JSON.parse(fs.readFileSync(bootstrapFile, 'utf8'));
      if (boot.dataDir && !process.env.TREEAI_DATA_DIR) dataDir = boot.dataDir;
    }
  } catch (_) { /* sérült bootstrap: alapértelmezett mappa */ }

  dataDir = path.resolve(dataDir);
  const buildDirs = (root) => ({
    root,
    conversations: path.join(root, 'conversations'),
    workspaces: path.join(root, 'workspaces'),
    avatars: path.join(root, 'avatars'),
    logs: path.join(root, 'logs'),
    backups: path.join(root, 'backups')
  });
  let dirs = buildDirs(dataDir);
  let usedFallback = false;
  try {
    for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    // Ha az alapértelmezett mappa nem hozható létre (pl. a C:\TreeAI-Data írásvédett, vagy nincs jogosultság),
    // essünk vissza a felhasználói profil alatti TreeAI-Data mappára, hogy az app így is elinduljon.
    const fb = path.resolve(fallbackDataDir());
    if (fb === dataDir) throw err;
    dataDir = fb;
    dirs = buildDirs(dataDir);
    for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
    usedFallback = true;
  }

  const protection = protectDirectory(dataDir);
  try {
    fs.writeFileSync(bootstrapFile, JSON.stringify({ dataDir, version: 1, fallback: usedFallback || undefined, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
  } catch (_) { /* bootstrap írás nem kritikus */ }

  state = {
    dataDir,
    dirs,
    protection,
    files: {
      settings: path.join(dataDir, 'settings.json'),
      agents: path.join(dataDir, 'agents.json'),
      groups: path.join(dataDir, 'groups.json'),
      notes: path.join(dataDir, 'notes.json'),
      collab: path.join(dataDir, 'collab.json'),
      browser: path.join(dataDir, 'browser-state.json'),
      vault: path.join(dataDir, 'secrets.vault'),
      approvals: path.join(dataDir, 'approvals.json')
    }
  };
  return state;
}

function getPaths() {
  if (!state) throw new Error('A TreeAI adatmappája még nincs inicializálva.');
  return state;
}

module.exports = { initPaths, getPaths, defaultDataDir, fallbackDataDir };
