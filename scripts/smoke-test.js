'use strict';
/*
 * TreeAI füstteszt – Electron nélkül, gyors alapellenőrzések, majd a modulok öntesztjei.
 * Futtatás: npm test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-smoke-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');

const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const tools = require('../src/main/tools');
const llm = require('../src/main/llm');

const paths = config.initPaths(path.join(tmp, 'userData'));
store.initStore();
vault.initVault();

// Alapállapot: ügynökök, beállítások, demó szolgáltató
const agents = store.listAgents();
assert.strictEqual(agents.length, 2, 'csak két beépített ügynök van: Bit és Byte');
assert.deepStrictEqual(agents.map((a) => a.id).sort(), ['bit', 'byte'], 'a beépített ügynökök: Bit és Byte');
assert.ok(agents.some((a) => a.kind === 'bit' && a.name === 'Bit'), 'van TreeBit: Bit');
assert.ok(agents.some((a) => a.kind === 'byte' && a.name === 'Byte'), 'van TreeByte: Byte');
const legacySeed = store.LEGACY_SEED_IDS || [];
assert.ok(legacySeed.length >= 1 && !agents.some((a) => legacySeed.includes(a.id)), 'a régi példaügynökök (Bagoly, Hangya, Toll, Menta) nincsenek köztük');
const accSettings = store.getSettings().account || {};
assert.strictEqual(accSettings.projectId, store.FIREBASE_WEB_CONFIG.projectId, 'a beépített Firebase projekt be van építve a beállításokba');
assert.ok(accSettings.apiKey && accSettings.authDomain, 'a Firebase apiKey és authDomain alapból ki van töltve');
assert.ok(/\.apps\.googleusercontent\.com$/.test(accSettings.googleClientId || ''), 'a beépített Google OAuth kliens-azonosító be van építve');
// A Google kliens-titok nincs beégetve a forrásba: a build időben (környezeti változó / .env) kerül be.
const buildSecrets = require('../src/main/build-secrets');
assert.strictEqual(accSettings.googleClientSecret, buildSecrets.googleClientSecret(), 'a Google kliens-titok a build/környezeti titokból jön');
assert.ok(!new RegExp('GO' + 'CSPX-' + '[A-Za-z0-9_-]{16,}').test(fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'store.js'), 'utf8')), 'a Google kliens-titok nincs beégetve a forrásba');
assert.strictEqual(store.getSettings().provider.type, 'demo', 'alapértelmezett szolgáltató: demó');
assert.ok(store.getSettings().provider.imageModel !== undefined, 'képmodell beállítás létezik');
assert.ok(paths.dataDir, 'adatmappa beállítva');
console.log('OK alapállapot:', agents.length, 'ügynök, adatmappa:', paths.dataDir);

// Eszközök: a várt eszközkészlet elérhető a TreeByte ügynöknek
const byte = agents.find((a) => a.kind === 'byte');
const names = tools.getToolsForAgent(byte).map((t) => t.function.name);
for (const need of ['write_file', 'read_file', 'ocr_file', 'search_files', 'run_shell', 'open_app', 'note_create', 'task_create', 'handoff_task', 'message_agent', 'share_page', 'memory_add', 'request_secret', 'browser', 'send_message', 'editor_edit', 'fk_write', 'get_location', 'weather_forecast', 'route_plan', 'fx_rates', 'make_chart']) {
  assert.ok(names.includes(need), `hiányzó eszköz: ${need}`);
}
const groupNames = tools.getToolsForAgent(byte, { group: {}, allowDelegate: true }).map((t) => t.function.name);
assert.ok(groupNames.includes('delegate_task'), 'csoportban van delegate_task');
console.log('OK eszközkészlet:', names.length, 'eszköz (', names.join(', '), ')');

// A TreeBit (bit) a jegyzetfüzethez is hozzáfér (0.2.5)
const bit = agents.find((a) => a.kind === 'bit');
assert.ok(bit, 'van TreeBit ügynök');
assert.strictEqual(bit.capabilities.notes, true, 'a TreeBit jegyzet-hozzáférése alapból be van kapcsolva');
const bitNames = tools.getToolsForAgent(bit).map((t) => t.function.name);
for (const need of ['note_create', 'note_search', 'note_read', 'note_update']) assert.ok(bitNames.includes(need), `hiányzó TreeBit eszköz: ${need}`);
assert.ok(!bitNames.includes('write_file'), 'a TreeBit nem írhat fájlt');
console.log('OK TreeBit jegyzetfüzet:', bitNames.filter((n) => n.startsWith('note_')).join(', '));

// Demó modell: streamelés és eszközhívás
(async () => {
  let text = '';
  const response = await llm.streamChat({
    provider: { type: 'demo' },
    messages: [{ role: 'user', content: 'Készíts egy fájlt!' }],
    tools: tools.getToolsForAgent(byte),
    onDelta: (d) => { text += d; }
  });
  const toolCalls = response.toolCalls || [];
  assert.ok(toolCalls.length >= 1, 'a demó modell eszközhívást javasol');
  assert.ok(toolCalls[0].function.name === 'write_file', 'a fájlkészítéshez write_file-t hív');
  console.log('OK demó modell eszközhívás:', toolCalls[0].function.name);

  // Modulönteszetek külön folyamatban (tiszta adatmappa, Electron nélkül)
  const scripts = ['fk-selftest.js', 'editor-selftest.js', 'scheduler-selftest.js', 'memory-selftest.js', 'memory-sync-selftest.js', 'team-selftest.js', 'imagegen-selftest.js', 'mcp-selftest.js', 'web-selftest.js', 'llm-selftest.js', 'kb-selftest.js', 'translate-selftest.js', 'webdav-selftest.js', 'docparse-selftest.js', 'mcp-catalog-selftest.js', 'channels-selftest.js', 'account-selftest.js', 'platform-selftest.js', 'ocr-selftest.js', 'speech-selftest.js', 'stats-selftest.js', 'updater-selftest.js', 'place-selftest.js', 'secrets-selftest.js', 'release-selftest.js', 'runner-selftest.js', 'pet-selftest.js', 'notes-selftest.js', 'markdown-selftest.js', 'pricing-selftest.js', 'shop-selftest.js', 'verify-selftest.js', 'undo-selftest.js', 'macro-selftest.js', 'watch-selftest.js', 'jobs-selftest.js', 'background-selftest.js', 'plan-selftest.js', 'budget-selftest.js', 'search-selftest.js', 'notify-branch-selftest.js', 'share-selftest.js', 'remote-selftest.js', 'notes-sync-selftest.js', 'cloudsync-selftest.js', 'opener-selftest.js', 'groupchat-selftest.js', 'connectors-selftest.js', 'providers-selftest.js', 'imageedit-selftest.js', 'pdfedit-selftest.js', 'steer-selftest.js', 'reasoning-selftest.js', 'preview-selftest.js', 'projects-selftest.js', 'mcp-server-selftest.js', 'mcp-connect-selftest.js', 'ext-server-selftest.js', 'pages-selftest.js', 'studios-selftest.js', 'games-selftest.js', 'treed-selftest.js', 'apps-selftest.js', 'ios-selftest.js', 'ipc-selftest.js', 'browserdata-selftest.js', 'datasync-selftest.js', 'datasync2-selftest.js', 'pdfstudio-selftest.js', 'convert-selftest.js', 'tools-060-selftest.js', 'spell-selftest.js', 'collab-selftest.js', 'pdfsync-selftest.js', 'renderer061-selftest.js', 'live-selftest.js'];
  for (const s of scripts) {
    const r = spawnSync(process.execPath, [path.join(__dirname, s)], { encoding: 'utf8', timeout: 180000 });
    if (r.status !== 0) {
      console.error(`HIBA: ${s}\n${r.stdout}\n${r.stderr}`);
      process.exit(1);
    }
    console.log(`OK ${s}`);
  }
  console.log('Minden füstteszt sikeres.');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });
