'use strict';
/*
 * TreeAI 0.4.1 – MCP-kliens egykattintásos csatlakoztatás önteszt.
 *
 * Ideiglenes mappával végigpróbálja (Electron nélkül):
 *  - a kliensek listája (Claude Desktop, Claude Code, Cursor) és az útvonalaik;
 *  - ha a kliens nincs meg a gépen: nem ír fájlt, hanem a beilleszthető bejegyzést adja vissza;
 *  - új fájl: létrehozza a mappát és a fájlt, az mcpServers.treeai bejegyzéssel (Claude Desktopnál
 *    stdio híd, Cursor/Claude Code esetén HTTP végpont tokennel);
 *  - meglévő fájl: a többi szervert és a többi kulcsot megőrzi, biztonsági mentést készít,
 *    újracsatlakozásnál csak egy treeai bejegyzés marad (action: updated);
 *  - hibás JSON: nem ír bele semmit, egyértelmű hibaüzenet;
 *  - a híd fájl létezik a csatlakozás után.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-mcpconnect-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const mcpServer = require('../src/main/mcp-server');
const mcpClients = require('../src/main/mcp-clients');

const paths = config.initPaths(path.join(tmp, 'userData'));
store.initStore();
vault.initVault();
mcpServer.init({ dataDir: paths.dataDir, version: '0.4.1', emit: () => {}, requestApproval: async () => ({ approved: false }) });

// 1. Klienslista
const list = mcpClients.clients();
assert.strictEqual(list.length, 3, 'három ismert kliens van');
assert.deepStrictEqual(list.map((c) => c.id).sort(), ['claude-code', 'claude-desktop', 'cursor'], 'a kliensek azonosítói');
for (const c of list) {
  assert.ok(c.name && c.path && /claude|mcp/i.test(c.path), 'van neve és beállításfájl-útvonala: ' + JSON.stringify(c));
  assert.strictEqual(typeof c.installed, 'boolean');
  assert.strictEqual(typeof c.configured, 'boolean');
}
assert.ok(/Claude[\\/]claude_desktop_config\.json$/.test(mcpClients.configPathOf('claude-desktop')), 'Claude Desktop útvonal');
assert.ok(/\.cursor[\\/]mcp\.json$/.test(mcpClients.configPathOf('cursor')), 'Cursor útvonal');
assert.ok(/\.claude\.json$/.test(mcpClients.configPathOf('claude-code')), 'Claude Code útvonal');
console.log('OK kliensek:', list.map((c) => `${c.name}${c.installed ? ' (megvan)' : ''}`).join(', '));

// 2. Nincs meg a kliens: nem ír, bejegyzést ad
const missing = path.join(tmp, 'NincsIlyen', 'Claude', 'claude_desktop_config.json');
const r0 = mcpClients.connect('claude-desktop', { configPath: missing });
assert.strictEqual(r0.ok, false, 'hiányzó kliensnél nem ok');
assert.strictEqual(r0.notInstalled, true, 'jelzi, hogy a kliens nincs meg');
assert.ok(!fs.existsSync(missing), 'nem hoz létre fájlt');
const cfg0 = JSON.parse(r0.config);
assert.ok(cfg0.mcpServers && cfg0.mcpServers.treeai, 'a visszaadott bejegyzés mcpServers.treeai');
assert.ok(/nem található/i.test(r0.error), 'érthető hibaüzenet: ' + r0.error);
console.log('OK hiányzó kliens: nincs írás, van másolható bejegyzés');

// 3. Új fájl: Claude Desktop (stdio híd)
const fileA = path.join(tmp, 'Claude', 'claude_desktop_config.json');
fs.mkdirSync(path.dirname(fileA), { recursive: true }); // a Claude Desktop mappája megvan, csak beállításfájl még nincs
const r1 = mcpClients.connect('claude-desktop', { configPath: fileA });
assert.strictEqual(r1.ok, true, 'sikeres csatlakozás: ' + JSON.stringify(r1));
assert.strictEqual(r1.action, 'added');
assert.strictEqual(r1.restart, true, 'jelzi, hogy újra kell indítani a klienst');
assert.ok(fs.existsSync(fileA), 'létrejött a beállításfájl');
const a1 = JSON.parse(fs.readFileSync(fileA, 'utf8'));
const e1 = a1.mcpServers.treeai;
assert.ok(e1 && e1.command && Array.isArray(e1.args) && e1.args.length === 1, 'stdio bejegyzés: command + args');
assert.ok(/treeai-mcp-stdio\.js$/.test(e1.args[0]), 'a híd szkriptre mutat: ' + e1.args[0]);
assert.ok(fs.existsSync(e1.args[0]), 'a híd fájl létezik a saját adatmappában');
assert.ok(e1.env && e1.env.TREEAI_DATA_DIR === paths.dataDir, 'megkapja az adatmappát');
if (/electron/i.test(path.basename(process.execPath))) assert.strictEqual(e1.env.ELECTRON_RUN_AS_NODE, '1', 'Electron Node módban futtatja a hidat');
else assert.ok(e1.command === 'node' || /node/i.test(path.basename(e1.command)) || e1.env.ELECTRON_RUN_AS_NODE === '1', 'Node futtatja a hidat: ' + e1.command);
console.log('OK új Claude Desktop beállítás:', e1.command, e1.args[0]);

// 4. Meglévő fájl: megőrzi a többit, biztonsági mentést készít
const fileB = path.join(tmp, 'Cursor', 'mcp.json');
fs.mkdirSync(path.dirname(fileB), { recursive: true });
const original = { mcpServers: { masik: { command: 'valami', args: ['x'] } }, theme: 'dark', window: { w: 1200 } };
fs.writeFileSync(fileB, JSON.stringify(original, null, 2));
const r2 = mcpClients.connect('cursor', { configPath: fileB });
assert.strictEqual(r2.ok, true, 'Cursor csatlakozás: ' + JSON.stringify(r2));
assert.strictEqual(r2.action, 'added');
assert.ok(r2.backup && fs.existsSync(r2.backup), 'biztonsági mentés készült');
assert.deepStrictEqual(JSON.parse(fs.readFileSync(r2.backup, 'utf8')), original, 'a mentés az eredeti tartalom');
const b2 = JSON.parse(fs.readFileSync(fileB, 'utf8'));
assert.deepStrictEqual(b2.mcpServers.masik, original.mcpServers.masik, 'a másik szerver megmaradt');
assert.strictEqual(b2.theme, 'dark', 'a többi kulcs megmaradt');
assert.deepStrictEqual(b2.window, { w: 1200 }, 'a beágyazott beállítások megmaradtak');
const e2 = b2.mcpServers.treeai;
assert.strictEqual(e2.type, 'http', 'Cursor HTTP típusú bejegyzést kap');
assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(e2.url), 'helyi HTTP végpont: ' + e2.url);
assert.ok(/^Bearer [A-Za-z0-9_-]{8,}$/.test(e2.headers.Authorization), 'Bearer tokennel védve');
assert.strictEqual(e2.headers.Authorization, 'Bearer ' + mcpServer.status().token, 'a token az aktuális szerver-token');
console.log('OK meglévő Cursor beállítás: megőrizve, mentés:', path.basename(r2.backup));

// 5. Újracsatlakozás: csak egy treeai bejegyzés, action updated
const r3 = mcpClients.connect('cursor', { configPath: fileB });
assert.strictEqual(r3.ok, true);
assert.strictEqual(r3.action, 'updated', 'másodszor updated');
const b3 = JSON.parse(fs.readFileSync(fileB, 'utf8'));
assert.strictEqual(Object.keys(b3.mcpServers).filter((k) => k === 'treeai').length, 1, 'egy treeai bejegyzés');
assert.ok(Object.keys(b3.mcpServers).includes('masik'), 'a másik szerver még mindig megvan');
// Claude Code is kap HTTP bejegyzést
const fileC = path.join(tmp, '.claude.json');
const r4 = mcpClients.connect('claude-code', { configPath: fileC });
assert.strictEqual(r4.ok, true, 'Claude Code csatlakozás');
const c4 = JSON.parse(fs.readFileSync(fileC, 'utf8'));
assert.strictEqual(c4.mcpServers.treeai.type, 'http');
console.log('OK újracsatlakozás és Claude Code');

// 6. Hibás JSON: nem ír bele, hibaüzenet
const fileD = path.join(tmp, 'Hibas', 'claude_desktop_config.json');
fs.mkdirSync(path.dirname(fileD), { recursive: true });
fs.writeFileSync(fileD, '{ ez nem json ');
const r5 = mcpClients.connect('claude-desktop', { configPath: fileD });
assert.strictEqual(r5.ok, false, 'hibás JSON-nál nem ok');
assert.ok(/nem érvényes JSON/i.test(r5.error), 'egyértelmű hibaüzenet: ' + r5.error);
assert.strictEqual(fs.readFileSync(fileD, 'utf8'), '{ ez nem json ', 'a fájl érintetlen maradt');
console.log('OK hibás JSON: a fájl érintetlen');

// 7. Ismeretlen kliens
const r6 = mcpClients.connect('nincs-ilyen');
assert.strictEqual(r6.ok, false);
assert.ok(/ismeretlen/i.test(r6.error), 'ismeretlen kliens hibaüzenete');
console.log('OK ismeretlen kliens kezelve');
console.log('Minden MCP-csatlakoztatás teszt sikeres.');
