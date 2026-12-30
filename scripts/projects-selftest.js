'use strict';
/* Projektek / mappafa önteszt (0.3.9) – tiszta Node, Electron nélkül.
 * Több projekt hozzáadása, váltás, átnevezés, törlés, a mappafa (node_modules és rejtett
 * mappák kihagyása, méret, típus), az útvonal-védelem (safeJoin / resolveInProject) és
 * a projekthez kötött fájlkeresés. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-projects-'));
const pr = require('../src/main/projects');

const events = [];
pr.init({ dataDir: path.join(tmp, 'data'), emit: (ch, p) => events.push([ch, p]) });

const p1 = path.join(tmp, 'elso-projekt');
const p2 = path.join(tmp, 'masodik-projekt');
fs.mkdirSync(path.join(p1, 'src', 'components'), { recursive: true });
fs.mkdirSync(path.join(p1, 'node_modules', 'csomag'), { recursive: true });
fs.mkdirSync(path.join(p1, '.git'), { recursive: true });
fs.mkdirSync(path.join(p1, 'kepek'), { recursive: true });
fs.writeFileSync(path.join(p1, 'index.html'), '<h1>Első</h1>');
fs.writeFileSync(path.join(p1, 'src', 'app.js'), 'console.log(1);');
fs.writeFileSync(path.join(p1, 'src', 'components', 'Fejlec.jsx'), 'export default () => null;');
fs.writeFileSync(path.join(p1, 'src', 'stilus.css'), 'body{}');
fs.writeFileSync(path.join(p1, 'jegyzet.md'), '# Jegyzet');
fs.writeFileSync(path.join(p1, 'adat.json'), '{"a":1}');
fs.writeFileSync(path.join(p1, 'kepek', 'logo.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
fs.writeFileSync(path.join(p1, 'dokumentum.pdf'), '%PDF-1.4');
fs.writeFileSync(path.join(p1, '.rejtett'), 'x');
fs.writeFileSync(path.join(p1, 'node_modules', 'csomag', 'index.js'), 'x');
fs.mkdirSync(p2, { recursive: true });
fs.writeFileSync(path.join(p2, 'main.py'), 'print(1)');

// 1) Projekt hozzáadása és a publikus állapot
let a = pr.add(p1, { activate: true });
assert.ok(a && a.ok && a.project && a.project.id, 'projekt létrejött');
assert.strictEqual(a.existed, undefined, 'első hozzáadás');
a = a.project;
assert.strictEqual(pr.publicState().activeId, a.id, 'az aktív projekt az új projekt');
assert.strictEqual(pr.getActive().path, path.resolve(p1), 'aktív projekt útvonala');
let b = pr.add(p2, { activate: false });
assert.ok(b.ok && b.project.id && b.project.id !== a.id, 'második projekt külön azonosítóval');
b = b.project;
const again = pr.add(p1, { activate: false });
assert.strictEqual(again.project.id, a.id, 'ugyanaz a mappa nem kerül be kétszer');
assert.ok(again.existed, 'másodszor existed jelzés');
assert.strictEqual(pr.list().length, 2, 'két projekt');
assert.ok(events.some(([ch]) => ch === 'projects:changed'), 'változás esemény ment');
console.log('OK projekt hozzáadás, dedupe, aktív projekt');

// 2) Váltás, átnevezés
pr.setActive(b.id);
assert.strictEqual(pr.publicState().activeId, b.id, 'váltás a második projektre');
pr.rename(b.id, 'Második (átnevezve)');
assert.strictEqual(pr.get(b.id).name, 'Második (átnevezve)', 'átnevezés');
pr.setActive(null);
assert.strictEqual(pr.publicState().activeId, null, 'visszaváltás a munkaterületre');
console.log('OK projektváltás, átnevezés');

// 3) Mappafa: mappák, fájlok, típusok, méret; node_modules és rejtett bejegyzések kihagyva
const t = pr.tree(a.id);
assert.ok(t.ok, 'mappafa elkészült');
assert.strictEqual(t.project.id, a.id);
const names = (t.children || []).map((c) => c.name);
assert.ok(names.includes('src') && names.includes('kepek') && names.includes('index.html'), 'gyökér bejegyzések');
assert.ok(!names.includes('node_modules'), 'node_modules kihagyva');
assert.ok(!names.includes('.git'), 'a .git kihagyva');
assert.ok(!names.includes('.rejtett'), 'a rejtett fájl kihagyva');
const src = t.children.find((c) => c.name === 'src');
assert.ok(src.dir && src.children.some((c) => c.name === 'app.js' && !c.dir), 'almappa és benne fájl');
const comp = src.children.find((c) => c.name === 'components');
assert.ok(comp.dir && comp.children.some((c) => c.name === 'Fejlec.jsx' && c.kind === 'code'), 'fészkelt mappa, .jsx → code');
const rootFile = (n) => t.children.find((c) => c.name === n);
assert.strictEqual(rootFile('index.html').kind, 'code');
assert.strictEqual(rootFile('jegyzet.md').kind, 'markdown');
assert.strictEqual(rootFile('adat.json').kind, 'json');
assert.strictEqual(rootFile('dokumentum.pdf').kind, 'pdf');
assert.strictEqual(rootFile('index.html').size, fs.statSync(path.join(p1, 'index.html')).size, 'fájlméret');
assert.ok(rootFile('index.html').path.endsWith('index.html') && path.isAbsolute(rootFile('index.html').path), 'abszolút útvonal');
assert.ok(rootFile('index.html').rel === 'index.html', 'relatív útvonal');
const kepek = t.children.find((c) => c.name === 'kepek');
assert.strictEqual(kepek.children.find((c) => c.name === 'logo.png').kind, 'image', '.png → image');
// Almappából kért fa
const t2 = pr.tree(a.id, { rel: 'src' });
assert.ok(t2.ok && t2.rel.replace(/\\/g, '/') === 'src', 'almappa fája');
assert.ok(t2.children.some((c) => c.name === 'app.js'));
// includeSkipped: a node_modules is látszik, ha kérik
const t3 = pr.tree(a.id, { rel: 'node_modules' });
assert.ok(t3.children && t3.children.some((c) => c.name === 'csomag'), 'kifejezetten kért kihagyott mappa is bejárható');
// Csonkolás: maxEntries
const t4 = pr.tree(a.id, { maxEntries: 2 });
assert.ok(t4.truncated, 'maxEntries esetén csonkolva jelzi');
// Nem létező projekt
assert.ok(!pr.tree('proj_nincs').ok, 'ismeretlen projekt azonosítóra hiba');
console.log('OK mappafa (mappák, fájlok, típusok, méret, kihagyások, csonkolás)');

// 4) Típusfelismerés
assert.strictEqual(pr.kindOfName('x.kt'), 'code');
assert.strictEqual(pr.kindOfName('x.docx'), 'document');
assert.strictEqual(pr.kindOfName('x.xlsx'), 'spreadsheet');
assert.strictEqual(pr.kindOfName('x.pptx'), 'presentation');
assert.strictEqual(pr.kindOfName('x.mp3'), 'audio');
assert.strictEqual(pr.kindOfName('x.mp4'), 'video');
assert.strictEqual(pr.kindOfName('x.zip'), 'archive');
assert.strictEqual(pr.kindOfName('x.rar'), 'archive');
assert.strictEqual(pr.kindOfName('x.7z'), 'archive');
assert.strictEqual(pr.kindOfName('x.bin'), 'binary');
assert.strictEqual(pr.kindOfName('x.csv'), 'spreadsheet');
console.log('OK típusfelismerés');

// 5) Útvonal-védelem: a projekten kívülre nem lehet lépni
assert.strictEqual(pr.safeJoin(p1, 'src/app.js'), path.join(p1, 'src', 'app.js'));
assert.strictEqual(pr.safeJoin(p1, ''), path.resolve(p1));
assert.strictEqual(pr.safeJoin(p1, '../masodik-projekt/main.py'), null, '.. nem engedett');
assert.strictEqual(pr.safeJoin(p1, 'src/../../kivuli.txt'), null, 'felfelé lépés nem engedett');
assert.strictEqual(pr.safeJoin(p1, '/etc/passwd'), null, 'abszolút út nem engedett');
assert.strictEqual(pr.safeJoin(p1, '..\\masodik-projekt\\main.py'), null, 'Windows-szerű .. nem engedett');
const r1 = pr.resolveInProject(a.id, 'src/app.js');
assert.ok(r1 && r1.ok && r1.abs === path.join(p1, 'src', 'app.js'), 'projektbeli fájl feloldva');
const r2 = pr.resolveInProject(a.id, '../masodik-projekt/main.py');
assert.ok(!r2 || !r2.ok, 'projekten kívüli út elutasítva');
const r3 = pr.resolveInProject(null, 'index.html');
assert.ok(!r3 || !r3.ok, 'nincs aktív projekt → nincs feloldás');
pr.setActive(a.id);
const r4 = pr.resolveInProject(null, 'index.html');
assert.ok(r4 && r4.ok && r4.abs === path.join(p1, 'index.html'), 'aktív projektben feloldva');
const r5 = pr.resolveInProject(a.id, 'nincs/ilyen.txt');
assert.ok(r5.ok && r5.abs === path.join(p1, 'nincs', 'ilyen.txt'), 'a feloldás a projekten belül marad (a létezést a hívó ellenőrzi)');
const r6 = pr.resolveInProject(a.id, '/etc/passwd');
assert.ok(!r6.ok, 'abszolút út nem oldható fel a projektből');
console.log('OK útvonal-védelem (safeJoin, resolveInProject)');

// 6) Hiányzó mappa jelzése, eltávolítás
fs.rmSync(p2, { recursive: true, force: true });
const st = pr.publicState();
const missing = st.projects.find((p) => p.id === b.id);
assert.ok(missing && missing.exists === false, 'a törölt mappa missing jelzést kap');
pr.remove(b.id);
assert.ok(!pr.get(b.id), 'projekt eltávolítva');
assert.strictEqual(pr.list().length, 1, 'egy projekt maradt');
console.log('OK hiányzó mappa jelzése és eltávolítás');

// 7) Újraindítás után is megmaradnak a projektek (mentés a lemezre)
const pr2 = require('../src/main/projects');
// (ugyanaz a modul-példány; a mentett fájlt ellenőrizzük)
const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'projects.json'), 'utf8'));
assert.ok(saved.projects.some((p) => p.path === path.resolve(p1)), 'projekt mentve a lemezre');
assert.strictEqual(saved.activeId, a.id, 'aktív projekt mentve');
assert.ok(pr2 === pr);
console.log('OK projektek mentése a lemezre');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('Projektek önteszt: minden teszt sikeres.');
process.exit(0);
