'use strict';
/*
 * TreeAI – a build idején bekerülő titkok előkészítése.
 * -----------------------------------------------------
 * A forrás nem tartalmaz titkot. A kész csomagba (app.asar) a titok a build
 * pillanatában, a környezeti változóból (vagy fejlesztéskor a .env fájlból) kerül
 * be egy külön fájlba: src/main/build-secrets.json – ezt a .gitignore kizárja, és
 * a build végén a scripts/dist.js törli is, hogy ne maradjon a munkakönyvtárban.
 *
 * Használat:
 *   node scripts/build-secrets.js status   → mi van beállítva (érték nélkül)
 *   node scripts/build-secrets.js write    → build-secrets.json elkészítése
 *   node scripts/build-secrets.js clean    → build-secrets.json törlése
 *
 * A scripts/dist.js automatikusan meghívja a write-ot a csomagolás előtt és a
 * clean-t utána; a scripts/before-pack.js pedig az electron-builder hookja.
 * GitHub Actionsben a titkok a repó titkai (Secrets) közül jönnek:
 *   GOOGLE_CLIENT_SECRET        – a bejelentkezés (Fiók) Google OAuth kliensének titka
 *   GOOGLE_MCP_CLIENT_ID        – a Google Workspace Connectors beépített kliensének azonosítója (nem titok)
 *   GOOGLE_MCP_CLIENT_SECRET    – ugyanannak a kliensnek a titka
 *   WORKERS_AI_TOKEN            – a beépített, ingyenes beszédleírás (Cloudflare Workers AI) API tokenje (0.7.1)
 *   CF_ACCOUNT_ID               – a Cloudflare fiók azonosítója a Workers AI végponthoz (nem titok)
 *   GROQ_API_KEY                – a beépített beszédleírás ingyenes tartaléka (Groq, whisper-large-v3-turbo) (0.7.1)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'main', 'build-secrets.json');
const DOTENV_FILE = path.join(ROOT, '.env');
const SECRET_NAMES = ['GOOGLE_CLIENT_SECRET', 'GOOGLE_MCP_CLIENT_ID', 'GOOGLE_MCP_CLIENT_SECRET', 'WORKERS_AI_TOKEN', 'CF_ACCOUNT_ID', 'GROQ_API_KEY'];

const parseEnv = (text) => {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
    out[m[1]] = value;
  }
  return out;
};

function readDotEnv(file) {
  try { return parseEnv(fs.readFileSync(file, 'utf8')); } catch (_) { return {}; }
}

/* A titkok értéke: környezeti változó elsőbbséggel, utána a .env fájl. */
function collect({ env = process.env, dotenvFile = DOTENV_FILE } = {}) {
  const dot = readDotEnv(dotenvFile);
  const out = {};
  for (const name of SECRET_NAMES) {
    const value = String(env[name] || '').trim() || String(dot[name] || '').trim();
    if (value) out[name] = value;
  }
  return out;
}

/* Források nevei (értékek nélkül) a status kimenetéhez. */
function describe({ env = process.env, dotenvFile = DOTENV_FILE } = {}) {
  const dot = readDotEnv(dotenvFile);
  let built = {};
  try { built = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8')) || {}; } catch (_) { built = {}; }
  return SECRET_NAMES.map((name) => ({
    name,
    from: String(env[name] || '').trim() ? 'környezeti változó' : (String(dot[name] || '').trim() ? '.env fájl' : (String(built[name] || '').trim() ? 'build-secrets.json' : ''))
  }));
}

function write({ outFile = OUT_FILE, env = process.env, dotenvFile = DOTENV_FILE } = {}) {
  const data = collect({ env, dotenvFile });
  const keys = Object.keys(data);
  if (!keys.length) {
    try { fs.unlinkSync(outFile); } catch (_) { /* nem volt */ }
    return { written: false, keys: [], outFile };
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(outFile, 0o600); } catch (_) { /* Windowson nem kell */ }
  return { written: true, keys, outFile };
}

function clean({ outFile = OUT_FILE } = {}) {
  let removed = false;
  try { fs.unlinkSync(outFile); removed = true; } catch (_) { removed = false; }
  return { removed, outFile };
}

function main(argv = process.argv.slice(2)) {
  const cmd = argv[0] || 'status';
  if (cmd === 'write') {
    const res = write();
    if (res.written) console.log(`[TreeAI] build-secrets: bekerül a buildbe → ${res.keys.join(', ')}`);
    else console.log('[TreeAI] build-secrets: nincs beállított titok (GOOGLE_CLIENT_SECRET, GOOGLE_MCP_CLIENT_ID, GOOGLE_MCP_CLIENT_SECRET, WORKERS_AI_TOKEN, CF_ACCOUNT_ID, GROQ_API_KEY) – a kész appban a Google-bejelentkezés jelezni fogja, hogy hiányzik, a Google Connectors pedig saját kliens-azonosítót kér, a beépített beszédleírás pedig csak saját kulccsal működik. A többi funkció működik.');
    return 0;
  }
  if (cmd === 'clean') {
    const res = clean();
    if (res.removed) console.log('[TreeAI] build-secrets: az ideiglenes build-secrets.json törölve.');
    return 0;
  }
  if (cmd === 'status') {
    for (const row of describe()) {
      console.log(`[TreeAI] ${row.name}: ${row.from ? 'megvan (' + row.from + ')' : 'HIÁNYZIK – állítsd be környezeti változóként, a .env fájlban vagy a GitHub Secrets között'}`);
    }
    return 0;
  }
  console.error('Használat: node scripts/build-secrets.js status|write|clean');
  return 1;
}

if (require.main === module) process.exit(main());

module.exports = { SECRET_NAMES, ROOT, OUT_FILE, DOTENV_FILE, parseEnv, collect, describe, write, clean, main };
