'use strict';
/*
 * Titkok önteszt: a forrás nem tartalmaz beégetett titkot, a build idején bekerülő
 * titok (GOOGLE_CLIENT_SECRET) a környezeti változóból / .env fájlból kerül a
 * buildbe, és a .gitignore kizárja a helyi titokfájlokat.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const gen = require('./build-secrets');
const runtime = require('../src/main/build-secrets');

/* 1. .env olvasó: komment, export, idézőjelek, CRLF, üres sorok */
const parsed = gen.parseEnv('# komment\r\nexport A=egy\nB = "kettő három"\nC=\'négy\'\n\nrossz sor\nD=\n');
assert.strictEqual(parsed.A, 'egy');
assert.strictEqual(parsed.B, 'kettő három');
assert.strictEqual(parsed.C, 'négy');
assert.strictEqual(parsed.D, '');
assert.strictEqual(parsed['rossz sor'], undefined);
assert.strictEqual(runtime.parseEnv('X=1\n# c\n').X, '1', 'a futásidejű olvasó ugyanazt a formátumot érti');

/* 2. A build-generátor: környezeti változó elsőbbséggel, utána a .env fájl */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-secrets-'));
const dotenv = path.join(tmp, '.env');
const outFile = path.join(tmp, 'build-secrets.json');
fs.writeFileSync(dotenv, 'GOOGLE_CLIENT_SECRET=dotenv-ertek-123456\n', 'utf8');

assert.deepStrictEqual(gen.collect({ env: {}, dotenvFile: dotenv }), { GOOGLE_CLIENT_SECRET: 'dotenv-ertek-123456' }, 'a .env fájlból olvas');
assert.deepStrictEqual(gen.collect({ env: { GOOGLE_CLIENT_SECRET: 'env-ertek-987654' }, dotenvFile: dotenv }), { GOOGLE_CLIENT_SECRET: 'env-ertek-987654' }, 'a környezeti változó előbbre való');
assert.deepStrictEqual(gen.collect({ env: {}, dotenvFile: path.join(tmp, 'nincs-ilyen.env') }), {}, 'nincs titok → üres');

/* 3. write / clean: csak akkor ír fájlt, ha van titok; a clean törli */
let res = gen.write({ outFile, env: {}, dotenvFile: dotenv });
assert.strictEqual(res.written, true);
assert.deepStrictEqual(res.keys, ['GOOGLE_CLIENT_SECRET']);
assert.deepStrictEqual(JSON.parse(fs.readFileSync(outFile, 'utf8')), { GOOGLE_CLIENT_SECRET: 'dotenv-ertek-123456' });
assert.strictEqual(gen.write({ outFile, env: {}, dotenvFile: path.join(tmp, 'nincs.env') }).written, false, 'titok nélkül nem ír fájlt');
assert.strictEqual(fs.existsSync(outFile), false, 'titok nélkül a régi build-secrets.json is törlődik');
gen.write({ outFile, env: { GOOGLE_CLIENT_SECRET: 'valami' }, dotenvFile: dotenv });
assert.strictEqual(gen.clean({ outFile }).removed, true);
assert.strictEqual(fs.existsSync(outFile), false);

/* 4. A futásidejű olvasó: környezeti változó → érték; titok nélkül üres (nem hibázik) */
const savedEnv = process.env.GOOGLE_CLIENT_SECRET;
runtime._ignoreFilesForTests(true);
delete process.env.GOOGLE_CLIENT_SECRET;
assert.strictEqual(runtime.googleClientSecret(), '', 'titok nélkül üres érték, nem hiba');
assert.strictEqual(runtime.has('GOOGLE_CLIENT_SECRET'), false);
process.env.GOOGLE_CLIENT_SECRET = '  env-titok-123456  ';
assert.strictEqual(runtime.googleClientSecret(), 'env-titok-123456', 'a környezeti változóból jön, levágva');
assert.strictEqual(runtime.source('GOOGLE_CLIENT_SECRET'), 'környezeti változó');
assert.strictEqual(runtime.has('GOOGLE_CLIENT_SECRET'), true);
if (savedEnv === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = savedEnv;
runtime._ignoreFilesForTests(false);

/* 5. A forrásban és a dokumentációban nincs beégetett titok */
const SECRET_RE = new RegExp('GO' + 'CSPX-' + '[A-Za-z0-9_-]{16,}');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', 'artifacts', '.git', '.firebase']);
const TEXT_EXT = new Set(['.js', '.json', '.md', '.yml', '.yaml', '.html', '.css', '.txt', '.bat', '.py', '.example']);
const hits = [];
const walk = (dir) => {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) { walk(full); continue; }
    if (ent.name === 'build-secrets.json' || ent.name === '.env') continue; // helyi/generált fájlok, a .gitignore kizárja
    const ext = path.extname(ent.name);
    if (!TEXT_EXT.has(ext) && ent.name !== '.gitignore') continue;
    let text = '';
    try { text = fs.readFileSync(full, 'utf8'); } catch (_) { continue; }
    if (SECRET_RE.test(text)) hits.push(path.relative(ROOT, full));
  }
};
walk(ROOT);
assert.deepStrictEqual(hits, [], 'nincs beégetett Google kliens-titok a forrásban: ' + hits.join(', '));
assert.ok(!/clientSecret\s*:\s*['"][^'"]{10,}['"]/.test(fs.readFileSync(path.join(ROOT, 'src', 'main', 'store.js'), 'utf8')), 'a store.js nem tartalmaz kliens-titok értéket');

/* 6. A .gitignore kizárja a helyi titokfájlokat */
const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
for (const need of ['.env', 'src/main/build-secrets.json']) {
  assert.ok(gitignore.split(/\r?\n/).includes(need), `a .gitignore kizárja: ${need}`);
}
assert.ok(fs.existsSync(path.join(ROOT, '.env.example')), 'van .env.example minta a fejlesztéshez');

/* 7. A buildkonfiguráció és a workflow átadja a titkot a buildnek */
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
assert.strictEqual(pkg.build.beforePack, 'scripts/before-pack.js', 'az electron-builder beforePack hookja be van állítva');
const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release-windows.yml'), 'utf8');
assert.ok(/GOOGLE_CLIENT_SECRET:\s*\$\{\{\s*secrets\.GOOGLE_CLIENT_SECRET\s*\}\}/.test(wf), 'a workflow a GitHub Secretsből veszi a GOOGLE_CLIENT_SECRET-et');
assert.ok(wf.includes('scripts/build-secrets.js') || wf.includes('build-secrets'), 'a workflow ellenőrzi a titkot');
assert.ok(!SECRET_RE.test(wf), 'a workflow-ban nincs beégetett titok');
// 0.3.7: a beépített Google MCP kliens (Connectors) titkai – .env.example, workflow, titoklisták
const envExText = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
for (const k of ['GOOGLE_MCP_CLIENT_ID', 'GOOGLE_MCP_CLIENT_SECRET']) {
  assert.ok(new RegExp('^' + k + '=', 'm').test(envExText), `.env.example tartalmazza: ${k}`);
  assert.ok(new RegExp(k + ':\\s*\\$\\{\\{\\s*secrets\\.' + k + '\\s*\\}\\}').test(wf), `a workflow a GitHub Secretsből veszi: ${k}`);
  assert.ok(gen.SECRET_NAMES.includes(k), `a build titoklista tartalmazza: ${k}`);
  assert.ok(runtime.SECRET_NAMES.includes(k), `a futásidejű titoklista tartalmazza: ${k}`);
}
{
  const a = process.env.GOOGLE_MCP_CLIENT_ID; const b = process.env.GOOGLE_MCP_CLIENT_SECRET;
  delete process.env.GOOGLE_MCP_CLIENT_ID; delete process.env.GOOGLE_MCP_CLIENT_SECRET;
  assert.strictEqual(runtime.hasGoogleMcpClient(), false, 'beépített Google kliens nélkül hasGoogleMcpClient false');
  assert.strictEqual(runtime.googleMcpClient(), null, 'beépített Google kliens nélkül null');
  process.env.GOOGLE_MCP_CLIENT_ID = 'minta-kliens.apps.googleusercontent.com';
  assert.strictEqual(runtime.hasGoogleMcpClient(), false, 'csak kliens-azonosítóval még nincs beépített kliens');
  process.env.GOOGLE_MCP_CLIENT_SECRET = 'minta-titok-123';
  assert.deepStrictEqual(runtime.googleMcpClient(), { clientId: 'minta-kliens.apps.googleusercontent.com', clientSecret: 'minta-titok-123', builtin: true }, 'a beépített Google kliens a két titokból áll össze');
  // A kliens-azonosító nem titok: külön megadás nélkül a beépített alapértelmezett (treeai-connectors) kliense megy.
  delete process.env.GOOGLE_MCP_CLIENT_ID;
  assert.deepStrictEqual(runtime.googleMcpClient(), { clientId: runtime.DEFAULT_GOOGLE_MCP_CLIENT_ID, clientSecret: 'minta-titok-123', builtin: true }, 'kliens-azonosító nélkül az alapértelmezett beépített kliens-azonosítót használja');
  assert.strictEqual(runtime.DEFAULT_GOOGLE_MCP_CLIENT_ID, '958604521538-ipjgq0kl3ghflueo0tbf9u8a1bja0fpe.apps.googleusercontent.com', 'az alapértelmezett Google kliens-azonosító a treeai-connectors projekté');
  assert.ok(/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(runtime.DEFAULT_GOOGLE_MCP_CLIENT_ID), 'a beépített kliens-azonosító Google-formátumú');
  if (a === undefined) delete process.env.GOOGLE_MCP_CLIENT_ID; else process.env.GOOGLE_MCP_CLIENT_ID = a;
  if (b === undefined) delete process.env.GOOGLE_MCP_CLIENT_SECRET; else process.env.GOOGLE_MCP_CLIENT_SECRET = b;
  // A takarítás ellenőrzése a .env / build-secrets.json fájloktól függetlenül: a CI-ben a build-secrets.json
  // és a környezeti változók is tartalmazzák a titkot, ezért itt mindkettőt félretesszük – csak azt nézzük,
  // hogy a visszaállított környezettel és a fájlok nélkül újra nincs-e beépített kliens.
  runtime._ignoreFilesForTests(true);
  delete process.env.GOOGLE_MCP_CLIENT_ID; delete process.env.GOOGLE_MCP_CLIENT_SECRET;
  assert.strictEqual(runtime.hasGoogleMcpClient(), false, 'a takarítás után újra nincs beépített kliens');
  runtime._ignoreFilesForTests(false);
  if (a !== undefined) process.env.GOOGLE_MCP_CLIENT_ID = a;
  if (b !== undefined) process.env.GOOGLE_MCP_CLIENT_SECRET = b;
}
/* 0.7.1: a beépített beszédleírás (Cloudflare Workers AI) két titka – .env.example, titoklisták, futásidejű olvasó.
   A workflow env sorait a kiadásnál a koordinátor adja hozzá, ezért itt csak a fájlokat és a futásidejű olvasót nézzük. */
for (const k of ['WORKERS_AI_TOKEN', 'CF_ACCOUNT_ID', 'GROQ_API_KEY']) {
  assert.ok(new RegExp('^' + k + '=', 'm').test(envExText), `.env.example tartalmazza: ${k}`);
  assert.ok(gen.SECRET_NAMES.includes(k), `a build titoklista tartalmazza: ${k}`);
  assert.ok(runtime.SECRET_NAMES.includes(k), `a futásidejű titoklista tartalmazza: ${k}`);
}
{
  const a = process.env.WORKERS_AI_TOKEN; const b = process.env.CF_ACCOUNT_ID; const g = process.env.GROQ_API_KEY;
  runtime._ignoreFilesForTests(true);
  delete process.env.WORKERS_AI_TOKEN; delete process.env.CF_ACCOUNT_ID; delete process.env.GROQ_API_KEY; // a CI-buildben ezek a GitHub Secretekből már bent lehetnek
  assert.strictEqual(runtime.workersAi(), null, 'token és fiók nélkül nincs beépített beszédleírás');
  assert.strictEqual(runtime.hasWorkersAi(), false);
  process.env.WORKERS_AI_TOKEN = 'cf-minta-token-123';
  assert.strictEqual(runtime.workersAi(), null, 'csak tokennel még nincs beépített beszédleírás');
  process.env.CF_ACCOUNT_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  assert.deepStrictEqual(runtime.workersAi(), { token: 'cf-minta-token-123', accountId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', builtin: true }, 'a beépített beszédleírás a két titokból áll össze');
  assert.strictEqual(runtime.hasWorkersAi(), true);
  assert.strictEqual(runtime.groqKey(), '', 'Groq kulcs nélkül üres');
  assert.strictEqual(runtime.hasGroqKey(), false);
  process.env.GROQ_API_KEY = '  gsk_minta_kulcs_123  ';
  assert.strictEqual(runtime.groqKey(), 'gsk_minta_kulcs_123', 'a Groq tartalék kulcsa a környezeti változóból jön, levágva');
  assert.strictEqual(runtime.hasGroqKey(), true);
  // a generátor is beveszi őket a készülő build-secrets.json-ba
  const genOut = path.join(tmp, 'build-secrets-workers.json');
  const gres = gen.write({ outFile: genOut, env: { WORKERS_AI_TOKEN: 'cf-minta-token-123', CF_ACCOUNT_ID: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', GROQ_API_KEY: 'gsk_minta_kulcs_123' }, dotenvFile: path.join(tmp, 'nincs.env') });
  assert.strictEqual(gres.written, true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(genOut, 'utf8')), { WORKERS_AI_TOKEN: 'cf-minta-token-123', CF_ACCOUNT_ID: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', GROQ_API_KEY: 'gsk_minta_kulcs_123' }, 'a build-generátor beveszi a három új titkot');
  gen.clean({ outFile: genOut });
  runtime._ignoreFilesForTests(false);
  if (a === undefined) delete process.env.WORKERS_AI_TOKEN; else process.env.WORKERS_AI_TOKEN = a;
  if (b === undefined) delete process.env.CF_ACCOUNT_ID; else process.env.CF_ACCOUNT_ID = b;
  if (g === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = g;
  // takarítás: visszaállított környezettel, fájlok nélkül a két érték nélkül nincs beépített útvonal
  runtime._ignoreFilesForTests(true);
  delete process.env.WORKERS_AI_TOKEN; delete process.env.CF_ACCOUNT_ID; delete process.env.GROQ_API_KEY;
  assert.strictEqual(runtime.workersAi(), null, 'a takarítás után újra nincs beépített beszédleírás');
  assert.strictEqual(runtime.groqKey(), '', 'a takarítás után újra nincs Groq tartalék kulcs');
  runtime._ignoreFilesForTests(false);
  if (a !== undefined) process.env.WORKERS_AI_TOKEN = a;
  if (b !== undefined) process.env.CF_ACCOUNT_ID = b;
  if (g !== undefined) process.env.GROQ_API_KEY = g;
}
// 11. kör: a kiadás a GitHub Releases-re megy, a Hosting deploy szolgáltatásfiókkal (a titok neve a workflow-ban)
assert.ok(/FIREBASE_SERVICE_ACCOUNT:\s*\$\{\{\s*secrets\.FIREBASE_SERVICE_ACCOUNT\s*\}\}/.test(wf), 'a workflow a GitHub Secretsből veszi a FIREBASE_SERVICE_ACCOUNT-ot');
assert.ok(/permissions:\s*\n\s*contents:\s*write/.test(wf), 'a workflow-nak contents: write joga van a GitHub Release-hez');
assert.ok(/gh release create/.test(wf) && /gh release upload/.test(wf), 'a workflow a gh CLI-val tölt fel a GitHub Release-be');
assert.strictEqual(pkg.build.publish.provider, 'github', 'a build publish provider github');
assert.strictEqual(pkg.build.publish.owner, 'Noel-Mtf');
assert.strictEqual(pkg.build.publish.repo, 'treeai');
assert.strictEqual(pkg.build.publish.releaseType, 'release');
const fbJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
assert.ok(fbJson.hosting.ignore.includes('**/*.exe') && fbJson.hosting.ignore.includes('**/*.blockmap'), 'a firebase.json kizárja az .exe és .blockmap fájlokat a Hostingról');
const updaterSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'updater.js'), 'utf8');
assert.ok(updaterSrc.includes('https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest') || updaterSrc.includes('releases/latest'), 'az updater beépített csatornája a GitHub Releases');
assert.ok(/const DEFAULT_FEED = `https:\/\/github\.com\/\$\{GITHUB_OWNER\}\/\$\{GITHUB_REPO\}\/releases\/latest`/.test(updaterSrc), 'az updater DEFAULT_FEED-je a GitHub Releases legutóbbi kiadása');
const pubUpdate = require('./publish-update');
assert.strictEqual(pubUpdate.downloadUrlFor('TreeAI-Setup-0.2.3.exe'), 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.2.3.exe', 'a letöltő link a GitHub Releases legutóbbi kiadására mutat');

/* 8. A Beállítások → Fiók fül nem kapja meg a beépített Firebase konfigot és a Google kliens-titkot (0.2.7) */
if (!process.env.TREEAI_DATA_DIR) process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
require('../src/main/config').initPaths(path.join(tmp, 'userData'));
const store = require('../src/main/store');
if (!store.getSettings()) store.initStore();
const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'main.js'), 'utf8');
assert.ok(mainSrc.includes('account: store.publicAccount(s.account)'), 'a főfolyamat a maszkolt accountot adja át a felületnek');
assert.ok(!/account:\s*\{\s*\.\.\.store\.FIREBASE_WEB_CONFIG/.test(mainSrc), 'a publicSettings nem adja ki a beépített Firebase konfigot');
const builtinView = store.publicAccount(store.getSettings().account);
assert.deepStrictEqual(builtinView, {}, 'beépített beállításoknál a felület üres account-ot kap (nincs látható Firebase adat)');
assert.deepStrictEqual(store.publicAccount(null), {}, 'hiányzó accountnál sincs látható beépített adat');
/* 8b. Firebase-zár (0.3.5): egyéni Firebase projekt nem adható meg, a tárolt értéket a beépített írja felül. */
const FB = store.FIREBASE_WEB_CONFIG;
const lockedAttempt = store.normalizeAccount({
  apiKey: 'sajat-kulcs', authDomain: 'sajat-projekt.firebaseapp.com', projectId: 'sajat-projekt', appId: '1:2:web:3',
  storageBucket: 'sajat.appspot.com', messagingSenderId: '123', measurementId: 'G-SAJAAT', googleClientId: 'sajat-kliens.apps.googleusercontent.com', googleClientSecret: 'sajat-titok-123456'
});
for (const k of Object.keys(FB)) assert.strictEqual(lockedAttempt[k], FB[k], `a(z) ${k} mezőt a beépített érték írja felül`);
assert.strictEqual(lockedAttempt.googleClientId, store.GOOGLE_OAUTH.clientId, 'a Google kliens-azonosító is a beépített marad');
assert.strictEqual(lockedAttempt.googleClientSecret, 'sajat-titok-123456', 'a Google OAuth kliens-titok továbbra is újra megadható');
assert.strictEqual(store.normalizeAccount({ googleClientSecret: '' }).googleClientSecret, store.GOOGLE_OAUTH.clientSecret, 'üres kliens-titoknál a beépített (vagy build) titok marad');
assert.deepStrictEqual(store.normalizeAccount({ apiKey: '', projectId: '' }).projectId, FB.projectId, 'üres Firebase-mezőnél is a beépített projekt él');
store.updateSettings({ account: { apiKey: 'sajat-kulcs', projectId: 'sajat-projekt', googleClientId: 'sajat-kliens' } });
assert.strictEqual(store.getSettings().account.projectId, FB.projectId, 'settings:update után is a beépített projectId van a tárolóban');
assert.strictEqual(store.getSettings().account.apiKey, FB.apiKey, 'settings:update után is a beépített apiKey van a tárolóban');
assert.strictEqual(store.getSettings().account.googleClientId, store.GOOGLE_OAUTH.clientId, 'settings:update után is a beépített Google kliens-azonosító van a tárolóban');
const customView = store.publicAccount({ ...store.normalizeAccount({}), apiKey: 'sajat-kulcs', projectId: 'sajat-projekt' });
assert.deepStrictEqual(customView, {}, 'a felület felé semmilyen Firebase felülírás nem megy át (Firebase-zár)');
assert.ok(!('googleClientSecret' in customView), 'a Google kliens-titok soha nem megy át a felületre');
const modalsSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'modals.js'), 'utf8');
for (const id of ['accApiKey', 'accAuthDomain', 'accProjectId', 'accAppId', 'accGoogleClientId']) {
  assert.ok(!modalsSrc.includes(`id="${id}"`), `a Fiók fülön nincs szerkeszthető ${id} mező`);
}
assert.ok(modalsSrc.includes('id="accFbLocked"') && modalsSrc.includes('nem módosítható'), 'a Fiók fül jelzi, hogy a Firebase projekt beépített és nem módosítható');
assert.ok(modalsSrc.includes('id="accGoogleSecret"') && modalsSrc.includes('újra megadáshoz írd be'), 'a Google kliens-titok továbbra is újra megadható');
assert.ok(!/for \(const key of \['apiKey'/.test(mainSrc.split("payload.patch.account")[1] || ''), 'a főfolyamat a settings:update-ben nem fogad el Firebase-mezőket');
const settingsView = JSON.stringify(store.publicAccount(store.getSettings().account));
assert.ok(!settingsView.includes(store.FIREBASE_WEB_CONFIG.apiKey), 'a beépített Firebase apiKey nem kerül a felületre');
assert.ok(!settingsView.includes(store.GOOGLE_OAUTH.clientId), 'a beépített Google kliens-azonosító nem kerül a felületre');
assert.ok(!settingsView.includes(store.GOOGLE_OAUTH.clientSecret || '\u0000'), 'a beépített Google kliens-titok nem kerül a felületre');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('Titkok önteszt OK – .env olvasó, build-generátor (env/.env), write/clean, futásidejű olvasó, nincs beégetett titok a forrásban, .gitignore, workflow (GOOGLE_CLIENT_SECRET + FIREBASE_SERVICE_ACCOUNT + GOOGLE_MCP_CLIENT_ID/SECRET, gh release, contents: write), GitHub publish, firebase.json ignore, GitHub letöltő link, a beépített Google MCP kliens (két titokból áll össze, hiányukban nincs), a beépített beszédleírás (Cloudflare Workers AI: WORKERS_AI_TOKEN + CF_ACCOUNT_ID, Groq tartalék: GROQ_API_KEY; hiányukban nincs, a generátor beveszi őket) és a Fiók fül maszkolt account-ja (beépített Firebase konfig és Google kliens-titok nélkül) rendben.');
