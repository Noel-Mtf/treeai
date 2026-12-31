'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const MAX_OUTPUT = 40000;

function expandPath(input) {
  let p = String(input || '').trim();
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(2));
  p = p.replace(/%([^%]+)%/g, (m, name) => process.env[name] || m);
  p = p.replace(/\$HOME/g, os.homedir());
  return p;
}

function resolveUserPath(input, baseDir) {
  const p = expandPath(input);
  if (!p) return baseDir;
  return path.isAbsolute(p) ? path.normalize(p) : path.resolve(baseDir || process.cwd(), p);
}

function runShellCommand({ command, cwd, timeout = 60000, visible = false, onOutput, signal }) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const workDir = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
    const limit = Math.min(Math.max(Number(timeout) || 60000, 1000), 300000);

    if (visible) {
      try {
        if (isWin) {
          const tmpDir = path.join(os.tmpdir(), 'treeai-runs');
          fs.mkdirSync(tmpDir, { recursive: true });
          const file = path.join(tmpDir, `run-${crypto.randomBytes(4).toString('hex')}.cmd`);
          fs.writeFileSync(file, `@echo off\r\nchcp 65001>nul\r\ncd /d "${workDir}"\r\n${command}\r\n`, 'utf8');
          const child = spawn('cmd.exe', ['/c', 'start', '""', 'cmd.exe', '/k', `"${file}"`], {
            windowsVerbatimArguments: true, detached: true, stdio: 'ignore', windowsHide: false
          });
          child.unref();
          return resolve({ code: 0, output: 'Új látható parancsablakban indult. A kimenet ott látható.', visible: true, truncated: false });
        }
        const candidates = ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xterm'];
        let term = null;
        for (const bin of candidates) {
          try {
            require('child_process').execFileSync('which', [bin], { stdio: ['ignore', 'pipe', 'ignore'] });
            term = bin;
            break;
          } catch (_) { /* következő terminál */ }
        }
        if (term) {
          const args = term === 'gnome-terminal' ? ['--', 'bash', '-lc', command] : ['-e', 'bash', '-lc', command];
          const child = spawn(term, args, { cwd: workDir, detached: true, stdio: 'ignore' });
          child.unref();
          return resolve({ code: 0, output: 'Új látható terminálablakban indult. A kimenet ott látható.', visible: true, truncated: false });
        }
      } catch (err) {
        // Ha nem sikerül látható ablakot nyitni, fusson háttérben.
      }
    }

    let child;
    let output = '';
    let truncated = false;
    let finished = false;
    let timedOut = false;

    const append = (chunk) => {
      const text = chunk.toString('utf8');
      if (output.length < MAX_OUTPUT) {
        const room = MAX_OUTPUT - output.length;
        output += text.slice(0, room);
        if (text.length > room) truncated = true;
      } else {
        truncated = true;
      }
      if (onOutput) onOutput(text);
    };

    const finish = (code, extra = {}) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', abortHandler);
      resolve({ code, output: output.trimEnd(), truncated, visible: false, ...extra });
    };

    const killTree = () => {
      if (!child || child.killed) return;
      try {
        if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else process.kill(-child.pid, 'SIGKILL');
      } catch (_) {
        try { child.kill('SIGKILL'); } catch (__) { /* ignore */ }
      }
    };

    const timer = setTimeout(() => { timedOut = true; killTree(); }, limit);
    const abortHandler = () => { killTree(); };
    if (signal) {
      if (signal.aborted) return finish(130, { aborted: true });
      signal.addEventListener('abort', abortHandler, { once: true });
    }

    try {
      if (isWin) {
        child = spawn('cmd.exe', ['/d', '/s', '/c', `chcp 65001>nul & ${command}`], {
          cwd: workDir, windowsHide: true, env: process.env, stdio: ['ignore', 'pipe', 'pipe']
        });
      } else {
        child = spawn('/bin/bash', ['-lc', command], {
          cwd: workDir, env: { ...process.env, TERM: 'dumb' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true
        });
      }
    } catch (err) {
      return finish(1, { error: err.message });
    }

    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (err) => { output += `\n${err.message}`; finish(1, { error: err.message }); });
    child.on('close', (code) => {
      if (timedOut) return finish(124, { timedOut: true, note: `Időtúllépés (${Math.round(limit / 1000)} mp) miatt leállítva.` });
      finish(code === null ? 1 : code);
    });
  });
}

function openTarget(target) {
  return new Promise((resolve) => {
    const t = String(target || '').trim();
    if (!t) return resolve({ ok: false, error: 'Üres cél.' });
    try {
      let child;
      if (process.platform === 'win32') {
        child = spawn('cmd.exe', ['/c', 'start', '""', t], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' });
      } else if (process.platform === 'darwin') {
        child = spawn('open', [t], { detached: true, stdio: 'ignore' });
      } else {
        child = spawn('xdg-open', [t], { detached: true, stdio: 'ignore' });
      }
      child.on('error', (err) => resolve({ ok: false, error: err.message }));
      child.unref();
      resolve({ ok: true });
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '$RECYCLE.BIN', 'System Volume Information',
  'AppData', 'Windows', 'Program Files', 'Program Files (x86)', 'ProgramData',
  '.cache', '.npm', '.local', 'site-packages', '__pycache__', 'dist', 'build', '.next'
]);

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.js', '.jsx', '.ts', '.tsx', '.html', '.htm', '.css', '.scss', '.py', '.csv', '.log', '.xml', '.yml', '.yaml', '.ini', '.cfg', '.toml', '.sh', '.bat', '.cmd', '.ps1', '.sql', '.env']);

function searchFiles({ roots, query, content = false, maxResults = 50, timeLimitMs = 8000 }) {
  const q = String(query || '').toLowerCase().trim();
  const results = [];
  const deadline = Date.now() + Math.min(Math.max(Number(timeLimitMs) || 8000, 1000), 20000);
  const seen = new Set();
  let scanned = 0;

  const walk = (dir, depth) => {
    if (results.length >= maxResults || Date.now() > deadline || depth > 7) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) {
      if (results.length >= maxResults || Date.now() > deadline) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        scanned++;
        const nameMatch = !q || entry.name.toLowerCase().includes(q);
        let contentMatch = false;
        if (content && q && !nameMatch) {
          const ext = path.extname(entry.name).toLowerCase();
          if (TEXT_EXT.has(ext)) {
            try {
              const stat = fs.statSync(full);
              if (stat.size <= 1500000) {
                const text = fs.readFileSync(full, 'utf8');
                contentMatch = text.toLowerCase().includes(q);
              }
            } catch (_) { /* olvashatatlan */ }
          }
        }
        if (nameMatch || contentMatch) {
          if (!seen.has(full)) {
            seen.add(full);
            let stat = null;
            try { stat = fs.statSync(full); } catch (_) { /* ignore */ }
            results.push({
              path: full,
              name: entry.name,
              size: stat ? stat.size : null,
              modified: stat ? stat.mtime.toISOString() : null,
              match: nameMatch ? 'name' : 'content'
            });
          }
        }
      }
    }
  };

  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    try {
      if (fs.statSync(root).isDirectory()) walk(root, 0);
    } catch (_) { /* ignore */ }
  }
  return { results, scanned, timedOut: Date.now() > deadline };
}

module.exports = { expandPath, resolveUserPath, runShellCommand, openTarget, searchFiles };
