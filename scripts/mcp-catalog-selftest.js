'use strict';
/* MCP katalógus önteszt: darabszámok, keresés, kategóriák, konverzió, alapértelmezett Playwright. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const catalog = require('../src/main/mcp-catalog');
const mcp = require('../src/main/mcp');

(async () => {
  const stats = catalog.stats();
  assert.strictEqual(stats.total, 300, `a katalógusnak 300 bejegyzése van (most ${stats.total})`);
  assert.strictEqual(stats.http + stats.stdio, stats.total, 'http + stdio = összes');
  assert.strictEqual(stats.needsKey + stats.noKey, stats.total, 'kulcsot kérő + kulcs nélküli = összes');
  assert.ok(stats.curated >= 10, 'van kiemelt bejegyzés');
  assert.ok(stats.verified >= 1, 'van kipróbált bejegyzés');
  assert.ok(typeof stats.note === 'string' && stats.note.length > 20, 'van magyarázó megjegyzés');
  // Valós állapotok: minden bejegyzés pontosan egy állapotba tartozik, és csak a tényleg elindult a „Kész”.
  assert.strictEqual(stats.ready + stats.unverified + stats.needsKeyState + stats.docker + stats.remote, stats.total, 'az állapotok összege = összes');
  assert.strictEqual(stats.ready, stats.verified, 'a Kész állapotúak száma = kipróbáltak');
  assert.ok(stats.ready >= 5, `legalább 5 valóban elindított szerver van (most ${stats.ready})`);
  assert.ok(stats.docker >= 1 && stats.remote >= 1 && stats.needsKeyState >= 1 && stats.unverified >= 1, 'minden állapot előfordul');
  assert.ok(stats.readiness && stats.readiness.ready === 'Kész' && stats.readiness['needs-key'] === 'Kulcs kell' && stats.readiness.docker === 'Docker kell' && stats.readiness.remote === 'Távoli – OAuth/kulcs' && stats.readiness.unverified === 'Nem ellenőrzött', 'az állapotcímkék magyarul vannak');
  for (const id of ['io.github.microsoft/playwright-mcp', 'manual/filesystem', 'manual/memory', 'manual/sequential-thinking', 'manual/everything', 'manual/context7', 'manual/chrome-devtools', 'manual/wikipedia']) {
    assert.strictEqual(catalog.get(id).readiness, 'ready', `${id} valóban elindult, Kész`);
    assert.strictEqual(catalog.get(id).readinessLabel, 'Kész');
  }
  assert.strictEqual(catalog.get('manual/github').readiness, 'docker', 'a GitHub (Docker) bejegyzés: Docker kell');
  const readyList = catalog.list({ readiness: 'ready', limit: 1000 });
  assert.strictEqual(readyList.total, stats.ready, 'a Kész szűrő pontosan a Kész bejegyzéseket adja');
  assert.ok(readyList.items.every((e) => e.readiness === 'ready' && e.readinessLabel === 'Kész' && e.verified === true), 'a Kész szűrő minden eleme Kész');
  const keyList = catalog.list({ readiness: 'needs-key', limit: 1000 });
  assert.ok(keyList.total >= 1 && keyList.items.every((e) => e.readiness === 'needs-key' && e.readinessLabel === 'Kulcs kell'), 'a Kulcs kell szűrő működik');
  assert.ok(keyList.items.every((e) => (e.env || []).some((v) => v.required) || (e.placeholders || []).some((p) => p.required !== false)), 'a Kulcs kell bejegyzések tényleg kérnek kulcsot');
  const remoteList = catalog.list({ readiness: 'remote', limit: 1000 });
  assert.ok(remoteList.items.every((e) => e.transport !== 'stdio' && !(e.env || []).some((v) => v.required) && !(e.placeholders || []).some((p) => p.required !== false)), 'a Távoli bejegyzések valódi végpontúak és nem kérnek kötelező kulcsot');
  const unvList = catalog.list({ readiness: 'unverified', limit: 1000 });
  assert.ok(unvList.items.every((e) => e.transport === 'stdio' && e.command !== 'docker' && !e.verified && !(e.env || []).some((v) => v.required)), 'a Nem ellenőrzött bejegyzések helyi, kulcs nélküli, nem próbált szerverek');
  // Az „elindult” eredmények fájlja létezik és valódi indítási kísérleteket tartalmaz
  const vf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'mcp-catalog-verified.json'), 'utf8'));
  assert.ok(vf.entries && vf.entries['manual/context7'] && vf.entries['manual/context7'].ok === true && vf.entries['manual/context7'].tools >= 1, 'a Context7 valódi indítási eredménye mentve van');
  assert.ok(vf.entries['manual/github'] && vf.entries['manual/github'].ok === false, 'a GitHub (Docker nélkül) sikertelen kísérlete is látszik');
  const cats = catalog.categories();
  assert.strictEqual(cats.reduce((a, b) => a + b.count, 0), stats.total, 'a kategóriák összege = összes');
  assert.ok(cats.length >= 8, 'több kategória van');

  // Keresés: a Playwright az első találat, kiemeltként
  const pw = catalog.list({ query: 'playwright' });
  assert.ok(pw.total >= 1, 'van playwright találat');
  assert.strictEqual(pw.items[0].id, 'io.github.microsoft/playwright-mcp', 'a Playwright az első találat');
  assert.strictEqual(pw.items[0].curated, true);
  assert.ok(pw.items[0].args.includes('@playwright/mcp@latest'));

  // Magyar keresés az ékezetek nélkül is talál
  const fs1 = catalog.list({ query: 'fájlrendszer' });
  assert.ok(fs1.items.some((e) => e.id === 'manual/filesystem'), 'a Fájlrendszer bejegyzés megtalálható');
  const fs2 = catalog.list({ query: 'fajlrendszer' });
  assert.ok(fs2.items.some((e) => e.id === 'manual/filesystem'), 'ékezet nélkül is megtalálható');
  assert.ok(catalog.list({ category: 'fejlesztés' }).items.every((e) => e.category === 'fejlesztés'), 'kategóriaszűrő működik');
  const limited = catalog.list({ limit: 5 });
  assert.strictEqual(limited.items.length, 5);
  assert.strictEqual(limited.total, 300, 'a total a találatok száma, nem az oldalméret');
  assert.ok(catalog.list({ curatedOnly: true }).items.every((e) => e.curated), 'curatedOnly szűrő');
  assert.strictEqual(catalog.get('nincs/ilyen'), null);

  // Konverzió: stdio és http
  const inp = catalog.toServerInput('manual/sequential-thinking', { name: 'Gondolkodás' });
  assert.strictEqual(inp.transport, 'stdio');
  assert.strictEqual(inp.command, 'npx');
  assert.ok(inp.args.includes('@modelcontextprotocol/server-sequential-thinking@latest'));
  assert.strictEqual(inp.catalogId, 'manual/sequential-thinking');
  const httpEntry = catalog.list({ limit: 1000 }).items.find((e) => e.transport === 'http');
  assert.ok(httpEntry, 'van http bejegyzés');
  const hinp = catalog.toServerInput(httpEntry.id, { headers: { Authorization: 'Bearer x' } });
  assert.strictEqual(hinp.transport, 'http');
  assert.strictEqual(hinp.url, httpEntry.url);
  assert.strictEqual(hinp.headers.Authorization, 'Bearer x');

  // Helyőrző (Fájlrendszer): több mappa külön argumentum lesz, hiányában hiba
  const fsInp = catalog.toServerInput('manual/filesystem', { placeholders: { 'MAPPÁK': 'C:\\TreeAI-Data\nD:\\Munka' } });
  assert.deepStrictEqual(fsInp.args.slice(-2), ['C:\\TreeAI-Data', 'D:\\Munka'], 'a mappák külön argumentumok');
  assert.ok(!fsInp.args.some((a) => a.includes('{{')), 'nincs benne helyőrző');
  let threw = false;
  try { catalog.toServerInput('manual/filesystem', { placeholders: {} }); } catch (_) { threw = true; }
  assert.ok(threw, 'helyőrző nélkül hibát dob');
  let threw2 = false;
  try { catalog.toServerInput('nincs/ilyen', {}); } catch (_) { threw2 = true; }
  assert.ok(threw2, 'ismeretlen bejegyzés hibát dob');

  // Alapértelmezett Playwright: az mcp.init seedDefaults:true esetén felveszi, és nem duplikál
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-mcpcat-test-'));
  mcp.init({ dataDir, emit: () => {}, seedDefaults: true, autoConnect: false });
  let st = mcp.publicState();
  assert.strictEqual(st.defaultsSeeded, true, 'defaultsSeeded true');
  const seeded = st.servers.filter((s) => s.catalogId === mcp.DEFAULT_PLAYWRIGHT_ID);
  assert.strictEqual(seeded.length, 1, 'egy Playwright szerver van');
  assert.ok(/playwright/i.test(seeded[0].name), 'a neve Playwright');
  assert.strictEqual(seeded[0].transport, 'stdio');
  assert.ok(seeded[0].args.includes('@playwright/mcp@latest'));
  // Újraindítás: nem duplikál, és a jelző megmarad
  mcp.init({ dataDir, emit: () => {}, seedDefaults: true, autoConnect: false });
  st = mcp.publicState();
  assert.strictEqual(st.servers.filter((s) => s.catalogId === mcp.DEFAULT_PLAYWRIGHT_ID).length, 1, 'újraindítás után is egy Playwright van');
  assert.strictEqual(st.defaultsSeeded, true);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'mcp.json'), 'utf8'));
  assert.strictEqual(saved.defaultsSeeded, true, 'az mcp.json megjegyzi, hogy megtörtént');
  // Ha a felhasználó törli, nem jön vissza magától
  await mcp.deleteServer(seeded[0].id);
  mcp.init({ dataDir, emit: () => {}, seedDefaults: true, autoConnect: false });
  assert.strictEqual(mcp.publicState().servers.filter((s) => s.catalogId === mcp.DEFAULT_PLAYWRIGHT_ID).length, 0, 'törlés után nem hozza vissza');
  await mcp.shutdown();
  console.log(`MCP katalógus önteszt OK – ${stats.total} bejegyzés (${stats.stdio} stdio, ${stats.http} http): ${stats.ready} kész, ${stats.unverified} nem ellenőrzött, ${stats.needsKeyState} kulcs kell, ${stats.docker} docker kell, ${stats.remote} távoli; keresés, állapotszűrő, konverzió, alapértelmezett Playwright.`);
  process.exit(0);
})().catch((err) => { console.error('MCP katalógus önteszt HIBA:', err); process.exit(1); });
