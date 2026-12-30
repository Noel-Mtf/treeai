'use strict';
/* 0.2.5 önteszt: a TreeBit jegyzetfüzet-hozzáférése (alapból és a meglévő ügynököknél is),
 * a jegyzetek WYSIWYG beállítása, az oldalsáv szélesség beállítása, valamint a Markdown
 * feldolgozó escape-kezelése és a diagram forrásának megőrzése (data-md-src). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-notes-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const { getToolsForAgent } = require('../src/main/tools');

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  // Régi (0.2.4-es) adatok: a Bit jegyzet-hozzáférése ki volt kapcsolva, a jegyzet „edit” módban.
  const agentsFile = path.join(process.env.TREEAI_DATA_DIR, 'agents.json');
  fs.writeFileSync(agentsFile, JSON.stringify([
    { id: 'bit', kind: 'bit', name: 'Bit', emoji: '🐦', capabilities: { files: false, notes: false, memory: true, web: true } },
    { id: 'byte', kind: 'byte', name: 'Byte', emoji: '🛠️', capabilities: { files: true, notes: true, memory: true, web: true, browser: true, shell: true, secrets: true, collaboration: true } }
  ], null, 2));
  fs.writeFileSync(path.join(process.env.TREEAI_DATA_DIR, 'notes.json'), JSON.stringify({ folders: [], notes: [], preferences: { font: 'sans', fontSize: 15, mode: 'edit' } }));

  store.initStore();

  // 1. A TreeBit hozzáfér a jegyzetfüzethez – a meglévő ügynöknél is átáll a mentett érték.
  const bit = store.listAgents().find((a) => a.kind === 'bit');
  assert.strictEqual(bit.capabilities.notes, true, 'a TreeBit jegyzet-hozzáférése bekapcsolva');
  assert.strictEqual(bit.capabilities.browser, false, 'a TreeBit továbbra sem böngészhet');
  assert.strictEqual(bit.capabilities.shell, false, 'a TreeBit továbbra sem futtathat parancsot');
  const saved = JSON.parse(fs.readFileSync(agentsFile, 'utf8'));
  assert.strictEqual(saved.find((a) => a.id === 'bit').capabilities.notes, true, 'a migráció vissza is írja az ügynökfájlt');
  const bitTools = getToolsForAgent(bit).map((t) => t.function.name);
  for (const need of ['note_create', 'note_search', 'note_read', 'note_update']) assert.ok(bitTools.includes(need), `a TreeBit eszközei közt van: ${need}`);
  assert.ok(!bitTools.includes('write_file'), 'a TreeBitnek nincs fájlírása');
  assert.ok(!bitTools.includes('browser'), 'a TreeBitnek nincs böngészője');
  console.log('OK TreeBit jegyzet-hozzáférés:', bitTools.filter((n) => n.startsWith('note_')).join(', '));

  // 2. Új ügynöknél is alapból be van kapcsolva.
  const created = store.createAgent({ kind: 'bit', name: 'Teszt Bit', emoji: '🐤' });
  assert.strictEqual(created.capabilities.notes, true, 'az új TreeBit jegyzet-hozzáférése alapból be van kapcsolva');
  store.deleteAgent(created.id);

  // 3. A jegyzet beállítása mindig WYSIWYG (nincs szerkesztés/előnézet váltás).
  const ns = store.getNotesState();
  assert.strictEqual(ns.preferences.mode, 'wysiwyg', 'a jegyzet módja wysiwyg');
  const savedNotes = JSON.parse(fs.readFileSync(path.join(process.env.TREEAI_DATA_DIR, 'notes.json'), 'utf8'));
  assert.strictEqual(savedNotes.preferences.mode, 'wysiwyg', 'a mód a lemezre is kiíródik');
  console.log('OK jegyzet beállítás: mód = wysiwyg');

  // 4. Oldalsáv szélessége: alapérték és mentés.
  assert.strictEqual(store.getSettings().sidebarWidth, 270, 'az oldalsáv alap szélessége 270');
  store.updateSettings({ sidebarWidth: 333, panelWidth: 640 });
  assert.strictEqual(store.getSettings().sidebarWidth, 333, 'az oldalsáv szélessége mentődik');
  assert.strictEqual(store.getSettings().panelWidth, 640, 'a panel szélessége mentődik');
  store.updateSettings({ sidebarWidth: 5, panelWidth: 5000 });
  assert.strictEqual(store.getSettings().sidebarWidth, 200, 'az oldalsáv szélessége legalább 200');
  assert.strictEqual(store.getSettings().panelWidth, 900, 'a panel szélessége legfeljebb 900');
  console.log('OK panelméretek mentése és korlátozása');

  // 5. Markdown: escape-elt csillag nem lesz félkövér, a kód nem alakul át, a diagram forrása megmarad.
  const win = {};
  const ctx = vm.createContext({ window: win, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'markdown.js'), 'utf8'), ctx);
  const md = win.TreeMarkdown;
  assert.ok(md && typeof md.render === 'function', 'a markdown.js betölthető');
  const esc1 = md.inline('ez \\*nem félkövér\\* és **ez igen**');
  assert.ok(!/<strong>nem/.test(esc1), 'az escape-elt csillag nem lesz félkövér');
  assert.ok(/\*nem félkövér\*/.test(esc1), 'az escape-elt csillag szó szerint megjelenik');
  assert.ok(/<strong>ez igen<\/strong>/.test(esc1), 'a sima félkövér továbbra is működik');
  const esc2 = md.inline('`a *b* c` utána *dőlt*');
  assert.ok(/<code>a \*b\* c<\/code>/.test(esc2), 'a kódban lévő csillag nem alakul át');
  assert.ok(/<em>dőlt<\/em>/.test(esc2), 'a kódon kívüli dőlt továbbra is működik');
  const esc3 = md.inline('sima szöveg [link](https://pelda.hu "Cím")');
  assert.ok(/<a href="https:\/\/pelda\.hu"/.test(esc3), 'a hivatkozás cím nélkül is link lesz');
  // Diagram: a forrás a data-md-src attribútumba kerül.
  const chartWin = { TreeCharts: { render: () => '<svg class="chart"></svg>' } };
  const chartCtx = vm.createContext({ window: chartWin, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'markdown.js'), 'utf8'), chartCtx);
  const chartHtml = chartWin.TreeMarkdown.render('```chart\n{"type":"bar","data":[1,2]}\n```');
  assert.ok(/class="md-chart" data-md-src="[^"]*chart/.test(chartHtml), 'a diagram forrása megmarad a data-md-src attribútumban');
  console.log('OK markdown escape és diagram-forrás megőrzése');

  console.log('notes-selftest: minden rendben');
  process.exit(0);
})().catch((err) => { console.error('notes-selftest HIBA:', err && err.stack || err); process.exit(1); });
