'use strict';
/*
 * TreeAI – build idején bekerülő titkok (nem a forrásban!).
 * ---------------------------------------------------------
 * A forráskód NEM tartalmaz titkot (pl. Google OAuth kliens-titok), így a repó
 * később nyilvánossá is tehető. Egy titok három helyről jöhet, ebben a sorrendben:
 *
 *   1. környezeti változó:      GOOGLE_CLIENT_SECRET=...   (fejlesztés, GitHub Actions)
 *   2. <projekt gyökere>/.env   (fejlesztéskor; a .gitignore kizárja, lásd .env.example)
 *   3. src/main/build-secrets.json  (a build készíti: scripts/build-secrets.js;
 *                                     szintén .gitignore-ban, és csak a kész
 *                                     csomagba, az app.asar-ba kerül bele)
 *
 * Ha egyik helyen sincs meg, az app minden más funkciója ugyanúgy működik, csak a
 * Google-bejelentkezés jelzi érthetően, hogy hiányzik a kliens titka
 * (lásd src/main/account.js → signInWithGoogle).
 *
 * FIGYELEM: az app.asar nem titkosítás. Aki a telepítőt kibontja, a beépített
 * titkot ki tudja olvasni – ez az asztali („installed”) OAuth klienseknél a Google
 * szerint is így van; a kliens-titkot ne tekintsd erős védelemnek. Ha a titok mégis
 * kiszivárog, a Google Cloud Console-ban a klienseknél egy kattintással új titok
 * kérhető („Add secret” / „Reset secret”), és a régit törölni kell.
 */
const fs = require('fs');
const path = require('path');

/* Ezek a titkok kerülhetnek a buildbe. Új titok felvételéhez csak itt kell bővíteni. */
const SECRET_NAMES = Object.freeze(['GOOGLE_CLIENT_SECRET', 'GOOGLE_MCP_CLIENT_ID', 'GOOGLE_MCP_CLIENT_SECRET', 'WORKERS_AI_TOKEN', 'CF_ACCOUNT_ID', 'GROQ_API_KEY']);

const ROOT = path.resolve(__dirname, '..', '..'); // fejlesztéskor a projekt gyökere, csomagolva az app.asar gyökere
const ENV_FILE = path.join(ROOT, '.env');
const BUILD_FILE = path.join(__dirname, 'build-secrets.json');

let ignoreFiles = false; // csak önteszthez: a .env és a build-secrets.json figyelmen kívül hagyása

/* Egyszerű .env olvasó: KEY=VALUE sorok, # komment, opcionális „export” és idézőjelek. */
function parseEnv(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

function readEnvFile(file) {
  try { return parseEnv(fs.readFileSync(file, 'utf8')); } catch (_) { return {}; }
}

function readBuildFile() {
  try {
    const data = JSON.parse(fs.readFileSync(BUILD_FILE, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch (_) { return {}; }
}

/* Egy titok értéke és forrása. A forrás neve naplóba/hibaszövegbe kerülhet, az érték nem. */
function lookup(name) {
  const env = String(process.env[name] || '').trim();
  if (env) return { value: env, source: 'környezeti változó' };
  if (ignoreFiles) return { value: '', source: '' };
  const dot = String(readEnvFile(ENV_FILE)[name] || '').trim();
  if (dot) return { value: dot, source: '.env fájl' };
  const built = String(readBuildFile()[name] || '').trim();
  if (built) return { value: built, source: 'build (build-secrets.json)' };
  return { value: '', source: '' };
}

function get(name) { return lookup(name).value; }
function has(name) { return !!get(name); }
function source(name) { return lookup(name).source; }

/* A beépített Google OAuth kliens titka (ha a buildbe bekerült vagy fejlesztéskor be van állítva). */
function googleClientSecret() { return get('GOOGLE_CLIENT_SECRET'); }

/*
 * A Google Workspace / Google Cloud Connectors (Gmail, Drive, Naptár, Docs, Sheets, Slides, Tasks,
 * Chat, Meet, Keep, Névjegyzék, BigQuery…) beépített OAuth kliense. A kliens-azonosító nem titok,
 * a titok a fenti titoktárolóból jön (környezeti változó / .env / build-secrets.json).
 * A kliens-azonosítónak van alapértelmezett beépített értéke (DEFAULT_GOOGLE_MCP_CLIENT_ID), ezért
 * elég a titok megléte; titok nélkül null (ilyenkor a felület a régi utat kínálja: saját
 * kliens-azonosító űrlap).
 */
const DEFAULT_GOOGLE_MCP_CLIENT_ID = '958604521538-ipjgq0kl3ghflueo0tbf9u8a1bja0fpe.apps.googleusercontent.com';
function googleMcpClient() {
  // A kliens-azonosító nem titok: ha nincs külön megadva, a beépített alapértelmezett (treeai-connectors projekt) megy.
  const clientId = get('GOOGLE_MCP_CLIENT_ID') || DEFAULT_GOOGLE_MCP_CLIENT_ID;
  const clientSecret = get('GOOGLE_MCP_CLIENT_SECRET');
  if (!clientSecret) return null;
  return { clientId, clientSecret, builtin: true };
}
function hasGoogleMcpClient() { return !!googleMcpClient(); }

/*
 * 0.7.1: beépített, ingyenes beszédleírás (Cloudflare Workers AI, whisper-large-v3-turbo).
 * A token (WORKERS_AI_TOKEN) és a fiók azonosítója (CF_ACCOUNT_ID – nem titok, de a tokennel
 * együtt kell) a build titkaiból jön. Ha bármelyik hiányzik, null: ilyenkor a beszédleírás
 * a felhasználó saját kulcsával (vagy a Modell fül szolgáltatójával) működik, és a felület
 * „Nincs kulcs” állapotot mutat, ha az sem elérhető.
 */
function workersAi() {
  const token = get('WORKERS_AI_TOKEN');
  const accountId = get('CF_ACCOUNT_ID');
  if (!token || !accountId) return null;
  return { token, accountId, builtin: true };
}
function hasWorkersAi() { return !!workersAi(); }

/*
 * 0.7.1: a beépített beszédleírás ingyenes tartaléka – Groq (OpenAI-kompatibilis végpont,
 * whisper-large-v3-turbo). Akkor lép be, ha a Cloudflare Workers AI nem megy (pl. elfogyott a
 * napi ingyenes keret), vagy ha a Cloudflare titkai nincsenek a buildben. A kulcs a GROQ_API_KEY.
 */
function groqKey() { return get('GROQ_API_KEY'); }
function hasGroqKey() { return !!groqKey(); }

/* Csak önteszthez: a fájlokat (.env, build-secrets.json) átmenetileg figyelmen kívül hagyja. */
function _ignoreFilesForTests(flag) { ignoreFiles = flag !== false; }

module.exports = {
  SECRET_NAMES, ENV_FILE, BUILD_FILE, ROOT, DEFAULT_GOOGLE_MCP_CLIENT_ID,
  parseEnv, lookup, get, has, source, googleClientSecret, googleMcpClient, hasGoogleMcpClient, workersAi, hasWorkersAi, groqKey, hasGroqKey, _ignoreFilesForTests
};
