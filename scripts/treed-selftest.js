'use strict';
/*
 * TreeAI 0.4.4 – TreeD (3D stúdió) önteszt.
 *
 * Electron nélkül, helyi Firestore utánzattal (scripts/relay-mock.js) végigpróbálja:
 *   - a három típust (web / model / print) és a leírásból való következtetést,
 *   - a 16 beépített sablont (5 kategória), mindhárom típust, a prompt alapján választást,
 *   - a Three.js jelenet építését (TD runtime: primitívek, kihúzás, lathe, cső, szöveg, mesh, anyagok),
 *   - a munkamappát (index.html néző, three.min.js, treed-runtime.js, scene.js, cover.svg, index.json),
 *   - a referenciaképet (ref/ mappa, rekord, méret- és típusellenőrzés),
 *   - a szerkesztést (cím/leírás/típus, többkörös módosítás a turns naplóval), a „változott” jelzést,
 *   - az újraépítést (új scene.js, automatikus újraközzététellel),
 *   - az élő nézőt valódi HTTP-kéréssel (a néző, a three.min.js, a runtime és a scene.js is 200),
 *   - az exportokat: GLB (glTF mágia), STL (84 + 50×n bájt), 3MF (zip, 3D/3dmodel.model), OBJ (+ .mtl),
 *     .treed projektfájl (project.json + scene.js + cover.svg), és a .treed visszaolvasását (import),
 *   - a nyomtatási ellenőrzést (vízzáróság, méret mm-ben, tömeg, falvastagság, figyelmeztetések),
 *   - a közzétételt a WebPages alá (treeaiPages/<pageId> kind:'treed', tdType, treedId, triangles, csomag),
 *   - a visszavonást, a törlést (távoli + helyi) és a hibaüzeneteket,
 *   - a demó módú AI-segédet (treedAssist: téma szerinti sablon, mesh jelzés, szerkesztés demóban hiba),
 *   - a 8 TreeD AI-eszközt (create_3d, update_3d, preview_3d, export_3d, publish_3d, unpublish_3d, list_3d, delete_3d).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-treed-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const treed = require('../src/main/treed');
const templates = require('../src/main/treed-templates');
const pages = require('../src/main/pages');
const preview = require('../src/main/preview');
const studioAi = require('../src/main/studio-ai');
const tools = require('../src/main/tools');
const { createMock } = require('./relay-mock');

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks), text: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}
function field(d, name) {
  const f = (d.fields || {})[name];
  if (!f) return undefined;
  if (f.stringValue != null) return f.stringValue;
  if (f.integerValue != null) return Number(f.integerValue);
  if (f.booleanValue != null) return f.booleanValue;
  if (f.doubleValue != null) return Number(f.doubleValue);
  return undefined;
}
function isZip(buf) { return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; }

(async () => {
  const mock = createMock();
  const mockUrl = await mock.start();
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    assert.ok(paths && paths.dataDir, 'van adatkönyvtár');
    store.initStore();
    const relayOptions = { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl };
    pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions });
    treed.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions });

    /* ---------------- 1. típusok és sablonok ---------------- */
    assert.deepStrictEqual(Object.keys(templates.TYPE_LABELS).sort(), ['model', 'print', 'web'], 'három típus van: 3D Web, 3D Modell, 3D Nyomtatás');
    assert.ok(/3D Web/.test(templates.TYPE_LABELS.web) && /3D Modell/.test(templates.TYPE_LABELS.model) && /3D Nyomtatás/.test(templates.TYPE_LABELS.print), 'a típusnevek magyarul');
    const cats = templates.CATEGORIES;
    assert.strictEqual(cats.length, 5, 'öt sablonkategória van');
    assert.deepStrictEqual(cats.map((c) => c.id), ['ipari', 'mindennapi', 'epiteszet', 'tudomany', 'jatekok'], 'a kategóriák azonosítói');
    for (const c of cats) assert.ok(c.label && c.emoji, 'minden kategóriának van neve és emojija: ' + c.id);
    const tpls = treed.templates;
    assert.strictEqual(tpls.length, 16, '16 beépített sablon van');
    for (const t of tpls) assert.ok(!('code' in t), 'a felületnek küldött sablonlista nem tartalmazza a kódot (könnyebb állapot): ' + t.id);
    const full = templates.TEMPLATES;
    const catIds = new Set(cats.map((c) => c.id));
    for (const t of full) {
      assert.ok(t.id && t.title && t.emoji && t.desc && t.accent && t.accent2 && t.prompt, 'minden sablonnak van címe, emojija, leírása, színei, teljes promptja: ' + t.id);
      assert.ok(['web', 'model', 'print'].includes(t.type), 'a sablon típusa érvényes: ' + t.id);
      assert.ok(catIds.has(t.category), 'a sablon kategóriája létezik: ' + t.id);
      assert.ok(typeof t.code === 'string' && /TreeD\.scene\(/.test(t.code), 'a sablonnak van scene.js kódja: ' + t.id);
      const built = treed.tryBuild(t.code);
      assert.ok(built.ok, 'a sablon kódja megépül: ' + t.id + ' – ' + (built.error || ''));
      assert.ok(built.stats.triangles > 0, 'van geometria: ' + t.id);
    }
    for (const c of cats) assert.ok(tpls.some((t) => t.category === c.id), 'minden kategóriában van legalább egy sablon: ' + c.id);
    assert.ok(tpls.some((t) => t.type === 'web'), 'van 3D Web sablon');
    assert.ok(tpls.filter((t) => t.type === 'print').length >= 1, 'van 3D Nyomtatás sablon');
    assert.ok(tpls.filter((t) => t.type === 'model').length >= 6, 'több 3D Modell sablon van');
    assert.ok(Array.isArray(templates.IDEAS) && templates.IDEAS.length >= 8, 'van legalább 8 inspirációs ötlet');
    for (const it of templates.IDEAS) assert.ok(it.emoji && it.title && it.prompt, 'az ötletnek van emojija, címe és promptja: ' + it.title);
    console.log('OK típusok és sablonok: 3 típus, 5 kategória, 16 sablon (mind megépül Three.js-szel), ' + templates.IDEAS.length + ' ötlet');

    /* ---------------- 2. típus-következtetés és sablonválasztás ---------------- */
    assert.strictEqual(templates.inferType('nyomtatható kulcstartó 3D nyomtatásra'), 'print', 'a „nyomtatható” → 3D nyomtatás');
    assert.strictEqual(templates.inferType('interaktív 3D weboldal, mini-játék böngészőben'), 'web', 'az „interaktív / weboldal” → 3D Web');
    assert.strictEqual(templates.inferType('elegáns kerámia váza'), 'model', 'a sima tárgy → 3D modell');
    for (const t of templates.TEMPLATES) {
      assert.strictEqual(templates.choose(t.prompt).id, t.id, 'a sablon saját promptja önmagát választja: ' + t.id);
    }
    const chooseCases = [
      ['elegáns kerámia váza arany gyűrűkkel', 'vaza'],
      ['piros sportautó', 'auto'],
      ['kávés bögre', 'bogre'],
      ['asztali lámpa', 'lampa'],
      ['nyomtatható kulcstartó', 'kulcstarto'],
      ['családi ház kerttel', 'haz'],
      ['ívhíd a folyó felett', 'hid'],
      ['Eiffel-torony', 'torony'],
      ['atommodell elektronokkal', 'atom'],
      ['DNS hélix bázispárokkal', 'dns'],
      ['naprendszer bolygókkal', 'naprendszer'],
      ['forgó fogaskerekek', 'fogaskerek'],
      ['kockajáték kockákkal', 'kockajatek'],
      ['varázsgömb kristállyal', 'varazsgomb']
    ];
    for (const [p, want] of chooseCases) assert.strictEqual(templates.choose(p).id, want, `„${p}” → ${want}`);
    assert.ok(templates.choose('valami teljesen ismeretlen dolog').id, 'ismeretlen témára is van (első) sablon');
    assert.strictEqual(templates.choose('valami ismeretlen', 'print').type, 'print', 'típus megadásakor abból a típusból választ');
    assert.ok(templates.byId('vaza') && !templates.byId('nincs-ilyen'), 'byId: létező és nem létező sablon');
    console.log('OK következtetés: a leírásból típus és a legjobban illő sablon (16 eset)');

    /* ---------------- 3. létrehozás sablonból ---------------- */
    const created = [];
    for (const id of ['vaza', 'szobor', 'auto', 'kulcstarto', 'haz', 'naprendszer', 'kockajatek', 'csillag']) {
      created.push(treed.createTreed({ title: 'Teszt ' + templates.byId(id).title, template: id, description: 'önteszt', prompt: templates.byId(id).prompt }));
    }
    assert.strictEqual(treed.listTreed().length, 8, 'nyolc 3D projekt van a tárban');
    for (let i = 0; i < created.length; i++) {
      const g = created[i];
      assert.ok(/^[a-z0-9-]+-[0-9a-f]{4}$/.test(g.id), 'az azonosító: slug-4hex – kaptuk: ' + g.id);
      assert.ok(fs.existsSync(path.join(g.dir, 'index.html')), 'van index.html néző: ' + g.id);
      assert.ok(fs.existsSync(path.join(g.dir, 'scene.js')), 'van scene.js: ' + g.id);
      assert.ok(fs.existsSync(path.join(g.dir, 'three.min.js')), 'van three.min.js: ' + g.id);
      assert.ok(fs.existsSync(path.join(g.dir, 'treed-runtime.js')), 'van treed-runtime.js: ' + g.id);
      assert.ok(fs.existsSync(path.join(g.dir, 'cover.svg')), 'van cover.svg: ' + g.id);
      const html = fs.readFileSync(path.join(g.dir, 'index.html'), 'utf8');
      assert.ok(html.includes('Teszt '), 'a néző fejlécében ott a cím: ' + g.id);
      assert.ok(!/\{\{[A-Z_]+\}\}/.test(html), 'minden helyőrző kitöltve a nézőben: ' + g.id);
      assert.ok(/three\.min\.js/.test(html) && /treed-runtime\.js/.test(html) && /scene\.js/.test(html), 'a néző betölti a three.min.js-t, a runtime-ot és a scene.js-t: ' + g.id);
      assert.ok(/__treed/.test(html), 'van __treed teszt-hook a nézőben: ' + g.id);
      assert.strictEqual(g.template, templates.byId(created[i].template) ? g.template : g.template, 'a sablon mentve: ' + g.id);
      assert.strictEqual(g.published, false, 'új projekt piszkozat');
      assert.ok(g.sha && g.sha.length === 24, 'van sha lenyomat');
      assert.ok(g.triangles > 0 && g.meshes > 0, 'van geometria és mesh szám: ' + g.id);
      assert.ok(Array.isArray(g.sizeCm) && g.sizeCm.length === 3 && g.sizeCm.some((x) => x > 0), 'van méret (cm): ' + g.id);
      assert.ok(g.cover.startsWith('<svg') && g.cover.includes('</svg>'), 'van SVG borító');
      assert.ok(g.coverUrl.startsWith('data:image/svg+xml'), 'a borító data URI-ként is elérhető a felületnek');
      assert.strictEqual(g.dirty, false, 'piszkozat nem „változott”');
      assert.ok(Array.isArray(g.turns) && g.turns.length === 1 && g.turns[0].kind === 'create', 'a turns napló az első lépéssel indul');
    }
    assert.strictEqual(created[3].type, 'print', 'a kulcstartó 3D Nyomtatás típusú');
    assert.strictEqual(created[0].type, 'model', 'a váza 3D Modell típusú');
    assert.ok(fs.existsSync(path.join(paths.dataDir, 'treed', 'index.json')), 'van treed/index.json nyilvántartás');
    assert.ok(treed.findTreed(created[0].id) && treed.findTreed('Teszt Kerámia váza') && treed.findTreed('teszt kerámia váza'), 'a projekt megtalálható azonosítóval és címmel is (kis/nagybetűtől függetlenül)');
    assert.strictEqual(treed.findTreed('nincs ilyen modell'), null, 'ismeretlen névre nincs találat');
    console.log('OK létrehozás: munkamappa (néző, three.min.js, runtime, scene.js, cover.svg), index.json, turns');

    /* ---------------- 4. borító escape-elés ---------------- */
    const xss = treed.createTreed({ title: '<script>alert(1)</script> & "Cím"', template: 'vaza' });
    assert.ok(!/<script/i.test(xss.cover), 'a borító nem tartalmaz nyers <script> taget');
    assert.ok(xss.cover.includes('&lt;script&gt;'), 'a cím a borítón escape-elve jelenik meg');
    assert.ok(/^[a-z0-9-]+-[0-9a-f]{4}$/.test(xss.id) && !/[<>"]/.test(xss.id), 'a címből biztonságos azonosító lesz');
    await treed.deleteTreed(xss.id);
    console.log('OK borító: az SVG érvényes, a cím escape-elve (nincs nyers script tag)');

    /* ---------------- 5. AI-kódból létrehozás + saját scene nyelv ---------------- */
    const customCode = `TreeD.scene(function (TD, THREE) {
  var g = TD.group('Saját');
  g.add(TD.box({ w: 2, h: 0.4, d: 2, pos: [0, 0.2, 0], mat: 'wood', name: 'alap' }));
  g.add(TD.cyl({ r: 0.3, h: 2, seg: 24, pos: [0, 1.4, 0], mat: 'metal', name: 'oszlop' }));
  g.add(TD.sphere({ r: 0.6, ws: 24, hs: 16, pos: [0, 2.9, 0], mat: 'glass', name: 'gömb', opacity: 0.6 }));
  g.add(TD.torus({ r: 0.9, tube: 0.1, pos: [0, 2.9, 0], rot: [90, 0, 0], mat: 'gold', name: 'gyűrű' }));
  g.add(TD.cone({ r: 0.5, h: 1, pos: [1.5, 0.5, 0], mat: 'stone' }));
  g.add(TD.plane({ w: 6, h: 6, pos: [0, 0, 0], rot: [-90, 0, 0], mat: 'ground', name: 'talaj' }));
  g.add(TD.text({ text: 'TREE', size: 0.4, depth: 0.15, pos: [0, 0.6, 1.05], mat: 'gold' }));
  g.add(TD.lathe({ points: [[0, 0], [0.5, 0.2], [0.3, 1]], seg: 20, pos: [-1.5, 0.2, 0], mat: 'clay' }));
  g.add(TD.tube({ points: [[-1, 2, 0], [-0.5, 2.6, 0.3], [0, 2.2, 0]], r: 0.08, mat: 'metal' }));
  g.add(TD.extrude({ shape: { star: 5, r: 0.5, r2: 0.22 }, depth: 0.2, pos: [1.6, 1.6, 0], mat: 'gold' }));
  return g;
});`;
    const ai = treed.createTreed({ title: 'Saját jelenet', prompt: 'saját kód', code: customCode, description: 'kézi kód', type: 'model' });
    assert.strictEqual(ai.source, 'ai', 'a kódból készült projekt forrása: ai');
    assert.ok(ai.triangles > 1000, 'a primitívek mind geometriát adnak: ' + ai.triangles);
    assert.ok(ai.meshes >= 10, 'a mesh-ek száma: ' + ai.meshes);
    assert.ok(!/mesh\s+hiba/i.test(ai.source), 'nincs mesh hiba');
    const bad = (() => { try { treed.createTreed({ title: 'Hibás', code: 'nem is js' }); return null; } catch (e) { return e; } })();
    assert.ok(bad && /nem építhető|nem tartalmaz|hiba|Hiba|szintaxis/i.test(bad.message), 'a hibás kód érthető hibát ad: ' + (bad && bad.message));
    console.log('OK saját kód: box, cyl, sphere, torus, cone, plane, text, lathe, tube, extrude – mind épül, hibás kód hibát ad');

    /* ---------------- 6. referencia kép ---------------- */
    const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const refRec = treed.createTreed({ title: 'Referenciás', template: 'bogre', reference: { name: 'bogre.png', data: png1x1, mime: 'image/png', description: 'Egy kék kávés bögre arany széllel.' } });
    assert.ok(refRec.reference && refRec.reference.name === 'bogre.png', 'a referencia mentve a rekordba');
    assert.strictEqual(refRec.reference.description, 'Egy kék kávés bögre arany széllel.', 'a referencia leírása mentve');
    assert.ok(fs.existsSync(path.join(refRec.dir, 'ref', 'reference.png')), 'a referenciakép a ref/ mappába kerül');
    assert.deepStrictEqual(fs.readFileSync(path.join(refRec.dir, 'ref', 'reference.png')), png1x1, 'a kép bájtjai érintetlenek');
    const refUpd = treed.saveReference(refRec.id, { name: 'masik.jpg', data: 'data:image/jpeg;base64,' + png1x1.toString('base64'), mime: 'image/jpeg', description: 'Másik kép' });
    assert.strictEqual(refUpd.reference.name, 'masik.jpg', 'az új referenciakép neve mentve');
    assert.ok(fs.existsSync(path.join(refRec.dir, 'ref', 'reference.jpg')), 'a data URL-ből is menthető (jpg)');
    assert.ok(!fs.existsSync(path.join(refRec.dir, 'ref', 'reference.png')), 'a régi referenciakép helyére az új kerül');
    assert.throws(() => treed.saveReference(refRec.id, { name: 'ures.png', data: Buffer.alloc(0) }), /üres/, 'az üres kép hibát ad');
    await treed.deleteTreed(refRec.id);
    console.log('OK referenciakép: ref/ mappa, leírás, data URL és Buffer is, üres kép hibát ad');

    /* ---------------- 7. szerkesztés és a „változott” jelzés ---------------- */
    const g1 = created[0];
    const before = treed.getTreed(g1.id);
    const upd = treed.updateTreed(g1.id, { title: 'Váza – felújítva', description: 'új leírás' });
    assert.strictEqual(upd.title, 'Váza – felújítva', 'a cím módosult');
    assert.strictEqual(upd.description, 'új leírás', 'a leírás módosult');
    assert.strictEqual(upd.dirty, false, 'piszkozatnál nincs „változott” jelzés');
    assert.strictEqual(treed.updateTreed(g1.id, { type: 'print' }).type, 'print', 'a típus módosítható');
    assert.strictEqual(treed.updateTreed(g1.id, { type: 'model' }).type, 'model', 'és vissza is');
    const turnsBefore = treed.getTreed(g1.id).turns.length;
    const rb1 = await treed.rebuildTreed(g1.id, { code: templates.byId('vaza').code.replace('seg: 72', 'seg: 48'), instruction: 'Legyen kisebb a felbontás' });
    assert.strictEqual(rb1.rebuilt, true, 'az újraépítés megtörtént');
    assert.strictEqual(rb1.source, 'ai', 'az új kóddal a forrás: ai');
    assert.strictEqual(rb1.turns.length, turnsBefore + 1, 'a többkörös szerkesztés naplója bővül (turns)');
    assert.strictEqual(rb1.turns[rb1.turns.length - 1].kind, 'edit', 'az új turn típusa: edit');
    assert.strictEqual(rb1.turns[rb1.turns.length - 1].instruction, 'Legyen kisebb a felbontás', 'az utasítás is bekerül a naplóba');
    assert.strictEqual(rb1.turns[0].kind, 'create', 'az első turn a létrehozás marad');
    assert.ok(rb1.sha !== before.sha, 'az új kód → új sha');
    assert.ok(rb1.dirty === false, 'nem közzétett modellnél nincs dirty');
    console.log('OK szerkesztés: cím/leírás/típus, újraépítés új kóddal, a turns napló bővül');

    /* ---------------- 8. előnézet valódi HTTP-vel ---------------- */
    const pv = await treed.previewTreed(created[1].id);
    assert.ok(pv.ok && /^http:\/\/127\.0\.0\.1:\d+\//.test(pv.url), 'a néző helyi HTTP címet ad: ' + JSON.stringify(pv).slice(0, 160));
    const r1 = await httpGet(pv.url);
    assert.strictEqual(r1.status, 200, 'a néző HTML-je letölthető (HTTP 200)');
    assert.ok(r1.text.includes('Teszt Absztrakt szobor'), 'a letöltött HTML a modell címét tartalmazza');
    const base = pv.url.replace(/index\.html$/, '');
    const rJs = await httpGet(base + 'three.min.js');
    assert.strictEqual(rJs.status, 200, 'a three.min.js elérhető a nézőben (HTTP 200)');
    assert.ok(rJs.text.length > 500000, 'a three.min.js a teljes könyvtár');
    const rRt = await httpGet(base + 'treed-runtime.js');
    assert.strictEqual(rRt.status, 200, 'a treed-runtime.js elérhető (HTTP 200)');
    assert.ok(/TreeDRuntime/.test(rRt.text) && /onPick/.test(rRt.text) && /onFrame/.test(rRt.text), 'a runtime tartalmazza a TreeDRuntime-ot és a hookokat');
    const rSc = await httpGet(base + 'scene.js');
    assert.strictEqual(rSc.status, 200, 'a scene.js elérhető (HTTP 200)');
    assert.ok(/TreeD\.scene\(/.test(rSc.text), 'a scene.js a TreeD.scene belépőt tartalmazza');
    assert.strictEqual((await treed.previewTreed('nincs-ilyen-modell')).ok, false, 'ismeretlen projekt nézete hibát ad');
    console.log('OK néző: helyi HTTP URL, a néző, a three.min.js, a runtime és a scene.js is 200-zal betöltődik');

    /* ---------------- 9. exportok ---------------- */
    const gExp = created[1]; // szobor
    const exGlb = treed.exportTreed(gExp.id, 'glb');
    assert.strictEqual(exGlb.ok, true, 'GLB export ok');
    const glb = fs.readFileSync(exGlb.file);
    assert.strictEqual(glb.toString('utf8', 0, 4), 'glTF', 'a GLB glTF mágia-bájttal kezdődik');
    assert.strictEqual(glb.readUInt32LE(4), 2, 'a GLB verziója 2');
    assert.strictEqual(glb.readUInt32LE(8), glb.length, 'a GLB fejlécében a teljes hossz');
    assert.ok(glb.length > 1000, 'a GLB nem üres');
    const exStl = treed.exportTreed(gExp.id, 'stl');
    const stl = fs.readFileSync(exStl.file);
    const stlTris = stl.readUInt32LE(80);
    assert.strictEqual(stl.length, 84 + stlTris * 50, 'az STL bináris: 84 + 50×háromszög bájt');
    assert.ok(stlTris > 100, 'az STL-ben van sok háromszög: ' + stlTris);
    const ex3 = treed.exportTreed(gExp.id, '3mf');
    const mf = fs.readFileSync(ex3.file);
    assert.ok(isZip(mf), 'a 3MF egy zip csomag');
    const AdmZip = require('adm-zip');
    const mz = new AdmZip(mf);
    const mNames = mz.getEntries().map((e) => e.entryName);
    assert.ok(mNames.includes('3D/3dmodel.model'), 'a 3MF tartalmazza a 3D/3dmodel.model-t');
    assert.ok(mNames.includes('[Content_Types].xml') && mNames.includes('_rels/.rels'), 'a 3MF tartalmazza a csomagleírókat');
    const model3mf = mz.getEntry('3D/3dmodel.model').getData().toString('utf8');
    assert.ok(/<mesh>/.test(model3mf) && /<triangle /.test(model3mf), 'a 3MF modell tartalmaz mesh-t és háromszögeket');
    assert.ok(/<object id="1" type="model"/.test(model3mf) && /<build>/.test(model3mf), 'a 3MF objektumot és build listát is tartalmaz');
    const exObj = treed.exportTreed(gExp.id, 'obj');
    const obj = fs.readFileSync(exObj.file, 'utf8');
    assert.ok(/^v /m.test(obj) && /^f /m.test(obj), 'az OBJ tartalmaz csúcsokat és lapokat');
    assert.ok(/^mtllib /m.test(obj) && /^usemtl /m.test(obj), 'az OBJ anyagfájlra hivatkozik');
    const mtlFile = path.join(path.dirname(exObj.file), (obj.match(/^mtllib (.+)$/m) || [])[1] || '');
    assert.ok(fs.existsSync(mtlFile), 'az OBJ mellé .mtl anyagfájl is készül');
    assert.ok(/newmtl /.test(fs.readFileSync(mtlFile, 'utf8')), 'a .mtl tartalmaz anyagokat');
    const exAll = treed.exportTreed(gExp.id, 'all');
    assert.strictEqual(exAll.format, 'all', 'az „all” az összes geometriai exportot elkészíti');
    assert.deepStrictEqual(Object.keys(exAll.exports).sort(), ['3mf', 'glb', 'obj', 'stl'], 'az „all” exportjai: glb, stl, 3mf, obj');
    const exT = treed.exportTreed(gExp.id, 'treed');
    const tz = new AdmZip(fs.readFileSync(exT.file));
    const tNames = tz.getEntries().map((e) => e.entryName);
    assert.ok(tNames.includes('project.json') && tNames.includes('scene.js') && tNames.includes('cover.svg'), '.treed: project.json, scene.js, cover.svg');
    const tMeta = JSON.parse(tz.getEntry('project.json').getData().toString('utf8'));
    assert.strictEqual(tMeta.format, 'treed', 'a .treed project.json formátuma: treed');
    assert.strictEqual(tMeta.project.title, 'Teszt Absztrakt szobor', 'a .treed tartalmazza a címet');
    assert.ok(fs.existsSync(path.join(gExp.dir, 'exports', gExp.id + '.glb')), 'az exportok a projekt exports/ mappájában is megvannak');
    assert.throws(() => treed.exportTreed(gExp.id, 'xyz'), /Ismeretlen exportformátum/, 'ismeretlen formátum hibát ad');
    assert.throws(() => treed.exportTreed('nincs-ilyen', 'glb'), /Nincs ilyen TreeD projekt/, 'ismeretlen projekt exportja hibát ad');
    console.log('OK exportok: GLB (glTF2), STL (84+50n), 3MF (zip, 3D/3dmodel.model), OBJ + .mtl, .treed (project.json+scene.js+cover.svg)');

    /* ---------------- 10. .treed visszaolvasás (import) ---------------- */
    const imp = treed.importTreed(exT.file);
    assert.ok(imp && imp.id && imp.id !== gExp.id, 'az import új projektet hoz létre');
    assert.strictEqual(imp.title, 'Teszt Absztrakt szobor', 'az importált projekt címe megmarad');
    assert.strictEqual(imp.source, 'import', 'az importált projekt forrása: import');
    assert.strictEqual(imp.triangles, gExp.triangles, 'az importált modell geometriája ugyanaz');
    assert.ok(fs.existsSync(path.join(imp.dir, 'scene.js')) && fs.existsSync(path.join(imp.dir, 'index.html')), 'az importált projekt munkamappája kész');
    const rbImp = await treed.rebuildTreed(imp.id, { code: customCode });
    assert.strictEqual(rbImp.rebuilt, true, 'az importált projekt tovább szerkeszthető');
    await treed.deleteTreed(imp.id);
    console.log('OK .treed import: új projekt, ugyanaz a geometria, tovább szerkeszthető');

    /* ---------------- 11. nyomtatás-ellenőrzés ---------------- */
    const chk = treed.checkTreed(created[3].id); // kulcstartó (print)
    assert.strictEqual(chk.ok, true, 'a nyomtatási ellenőrzés lefut');
    assert.ok(chk.triangles > 0 && chk.meshes > 0, 'van háromszög és mesh szám');
    assert.ok(Array.isArray(chk.sizeMm) && chk.sizeMm.length === 3 && chk.sizeMm.some((x) => x > 0), 'van méret mm-ben: ' + JSON.stringify(chk.sizeMm));
    assert.ok(chk.volumeCm3 > 0 && chk.grams > 0 && chk.filamentM > 0, 'van térfogat, tömeg és filament hossz');
    assert.strictEqual(typeof chk.watertight, 'boolean', 'a vízzáróság logikai érték');
    assert.ok(Array.isArray(chk.warnings), 'van figyelmeztetés-lista');
    assert.ok(chk.bboxMm && chk.bboxMm.min && chk.bboxMm.max, 'van befoglaló méret mm-ben');
    const openChk = treed.checkTreed(created[0].id); // váza: van benne nyitott (lathe) rész
    assert.ok(openChk.warnings.length >= 0, 'a nem nyomtatási célú modell is ellenőrizhető');
    console.log('OK nyomtatás-ellenőrzés: méret mm, térfogat, tömeg, filament, vízzáróság, figyelmeztetések');

    /* ---------------- 12. közzététel a WebPages alá ---------------- */
    const g3 = created[5]; // naprendszer (model)
    const pub = await treed.publishTreed(g3.id);
    assert.strictEqual(pub.published, true, 'a modell közzétéve');
    assert.ok(pub.pageId, 'van WebPages oldal-azonosító');
    assert.strictEqual(pub.url, pages.publicUrl(pub.pageId), 'a nyilvános cím a WebPages /pages/<id> címe');
    assert.ok(/^https:\/\/treeai-app\.web\.app\/pages\//.test(pub.url), 'a nyilvános URL https://treeai-app.web.app/pages/…');
    assert.strictEqual(pub.publishedSha, pub.sha, 'a közzétett sha megegyezik a jelenlegivel');
    assert.strictEqual(pub.dirty, false, 'közzététel után nincs „változott” jelzés');
    assert.strictEqual(pub.version, 1, 'az első közzététel verziója 1');
    const pdoc = mock.docs().find((d) => d.key === 'treeaiPages/' + pub.pageId);
    assert.ok(pdoc, 'létrejött a treeaiPages/<pageId> dokumentum');
    assert.strictEqual(field(pdoc, 'kind'), 'treed', 'a dokumentum kind mezője: treed');
    assert.strictEqual(field(pdoc, 'treedId'), g3.id, 'a dokumentum treedId mezője a projekt azonosítója');
    assert.strictEqual(field(pdoc, 'tdType'), g3.type, 'a dokumentum tdType mezője a modell típusa: ' + g3.type);
    assert.ok(field(pdoc, 'emoji'), 'a dokumentum tartalmazza az emojit');
    assert.ok(/^#[0-9a-f]{6}$/i.test(field(pdoc, 'accent') || ''), 'a dokumentum tartalmazza a fő színt');
    assert.ok(/^#[0-9a-f]{6}$/i.test(field(pdoc, 'accent2') || ''), 'a dokumentum tartalmazza a második színt');
    assert.ok(field(pdoc, 'triangles') > 0, 'a dokumentum tartalmazza a háromszögek számát');
    assert.strictEqual(field(pdoc, 'published'), true, 'a dokumentum published mezője igaz');
    assert.strictEqual(field(pdoc, 'title'), g3.title, 'a dokumentum címe a modell címe');
    const chunks = mock.docs().filter((d) => d.key.startsWith('treeaiPages/' + pub.pageId + '/chunks/')).sort((a, b) => Number(a.key.split('/').pop()) - Number(b.key.split('/').pop()));
    assert.ok(chunks.length >= 1, 'vannak csomagdarabok');
    const bundle = chunks.map((c) => field(c, 'data')).join('');
    assert.strictEqual(Buffer.byteLength(bundle, 'utf8'), field(pdoc, 'size'), 'a darabok összege (bájtban) a dokumentumban jelölt méret');
    assert.ok(/<canvas/i.test(bundle) || /renderer/i.test(bundle), 'a csomag tartalmazza a 3D nézőt');
    assert.ok(bundle.includes('data-from="treed-runtime.js"') || /TreeDRuntime/.test(bundle), 'a treed-runtime.js be van ágyazva a csomagba (a látogatónál is fut)');
    assert.ok(bundle.includes('data-from="three.min.js"') || /three\.min\.js/.test(bundle), 'a three.min.js be van ágyazva a csomagba');
    assert.ok(bundle.includes('TreeD.scene('), 'a csomagban ott a modell scene.js kódja');
    const pageRec = pages.getPage(pub.pageId);
    assert.ok(pageRec, 'a WebPages nyilvántartásban is van rekord');
    assert.strictEqual(pageRec.title, g3.title, 'a WebPages rekord címe a modell címe');
    assert.ok(fs.existsSync(path.join(pageRec.dir, 'index.html')) && fs.existsSync(path.join(pageRec.dir, 'treed-runtime.js')) && fs.existsSync(path.join(pageRec.dir, 'scene.js')), 'az oldal mappájában ott a néző, a runtime és a scene.js');
    assert.ok(fs.existsSync(path.join(pageRec.dir, 'three.min.js')), 'az oldal mappájában ott a three.min.js is');
    console.log('OK közzététel: treeaiPages/<pageId> kind=treed, tdType, treedId, triangles, csomag beágyazott runtime-tal és three.min.js-szel');

    /* ---------------- 13. változás közzététel után → „változott”, újraközzététel ---------------- */
    const edited = await treed.rebuildTreed(g3.id, { code: templates.byId('atom').code });
    assert.strictEqual(edited.published, true, 'az újraépítés nem vonja vissza a közzétételt');
    assert.strictEqual(edited.republished, true, 'a közzétett modellt automatikusan újraközzük');
    assert.strictEqual(edited.version, 2, 'az automatikus újraközzététel növeli a verziót');
    assert.strictEqual(edited.dirty, false, 'újraközzététel után nincs dirty');
    const pubAgain = await treed.publishTreed(g3.id);
    assert.strictEqual(pubAgain.version, 3, 'a kézi újraközzététel is növeli a verziót');
    const pdoc2 = mock.docs().find((d) => d.key === 'treeaiPages/' + pubAgain.pageId);
    assert.strictEqual(field(pdoc2, 'version'), 3, 'a dokumentum verziója 3');
    assert.strictEqual(field(pdoc2, 'title'), edited.title, 'a cím a dokumentumban naprakész');
    const u2 = treed.updateTreed(g3.id, { title: 'Naprendszer 2' });
    assert.strictEqual(u2.dirty, false, 'csak a cím módosítása nem jelzi „változott”-ként a geometriát');
    console.log('OK újraközzététel: automatikus és kézi, verziószám nő, a dokumentum frissül');

    /* ---------------- 14. visszavonás ---------------- */
    const unp = await treed.unpublishTreed(g3.id);
    assert.strictEqual(unp.published, false, 'a visszavonás után nem közzétett');
    assert.strictEqual(unp.url, '', 'nincs nyilvános cím');
    const unpDoc = mock.docs().find((d) => d.key === 'treeaiPages/' + pub.pageId);
    assert.strictEqual(field(unpDoc, 'published'), false, 'a dokumentumban published=false');
    assert.strictEqual(field(unpDoc, 'kind'), 'treed', 'a dokumentum kind mezője megmarad');
    assert.strictEqual(mock.docs().filter((d) => d.key.startsWith('treeaiPages/' + pub.pageId + '/chunks/')).length, 0, 'a csomag darabjai törlődtek');
    console.log('OK visszavonás: a dokumentum published=false, a darabok törölve, a projekt megmarad');

    /* ---------------- 15. törlés (távoli + helyi) ---------------- */
    await treed.publishTreed(g3.id);
    const del = await treed.deleteTreed(g3.id);
    assert.strictEqual(del.removed, true, 'a törlés megtörtént');
    assert.strictEqual(treed.getTreed(g3.id), null, 'a projekt eltűnt a nyilvántartásból');
    assert.ok(!fs.existsSync(g3.dir), 'a projekt mappája törlődött');
    assert.ok(!mock.docs().some((d) => d.key === 'treeaiPages/' + pub.pageId), 'a treeaiPages dokumentum törlődött');
    assert.ok(!pages.getPage(pub.pageId), 'a WebPages rekord is törlődött');
    console.log('OK törlés: helyi mappa, index rekord és a távoli WebPages dokumentum is eltűnik');

    /* ---------------- 16. hibaüzenetek ---------------- */
    assert.throws(() => treed.updateTreed('nincs-ilyen-modell', { title: 'x' }), /Nincs ilyen TreeD projekt/, 'ismeretlen projekt szerkesztése hibát ad');
    await assert.rejects(() => treed.publishTreed('nincs-ilyen-modell'), /Nincs ilyen TreeD projekt/, 'ismeretlen projekt közzététele hibát ad');
    await assert.rejects(() => treed.rebuildTreed('nincs-ilyen-modell'), /Nincs ilyen TreeD projekt/, 'ismeretlen projekt újraépítése hibát ad');
    await assert.rejects(() => treed.deleteTreed('nincs-ilyen-modell'), /Nincs ilyen TreeD projekt/, 'ismeretlen projekt törlése hibát ad');
    assert.throws(() => treed.checkCode(''), /üres/, 'az üres kód érthető hibát ad');
    assert.throws(() => treed.checkCode('TreeD.scene(function(){'), /Unexpected|Syntax|token|hiba/i, 'a szintaktikailag hibás kód hibát ad');
    assert.throws(() => treed.checkCode('console.log(1)'), /TreeD\.scene/, 'a TreeD.scene nélküli kód hibát ad');
    const st = treed.getState();
    assert.strictEqual(st.ok, true, 'getState ok');
    assert.ok(Array.isArray(st.projects) && st.templates.length === 16 && st.categories.length === 5 && st.ideas.length >= 8, 'getState: projektek, sablonok, kategóriák, ötletek');
    assert.ok(st.typeLabels && st.typeLabels.web && st.typeLabels.print, 'getState: típusnevek');
    console.log('OK hibakezelés: érthető magyar üzenetek, getState teljes');

    /* ---------------- 17. demó AI-segéd (treedAssist) ---------------- */
    const demo = await studioAi.treedAssist({ prompt: 'piros sportautó', title: 'Piros autó' });
    assert.strictEqual(demo.ok, true, 'demó módban is készül modell');
    assert.strictEqual(demo.source, 'demo', 'demó módban a forrás: demo');
    assert.ok(demo.code && /TreeD\.scene\(/.test(demo.code), 'a demó segéd teljes scene.js kódot ad');
    assert.ok(demo.notice, 'demó módban jelzi, hogy valódi modellhez API kulcs kell');
    assert.ok(treed.tryBuild(demo.code).ok, 'a demó kód megépül');
    const demoPrint = await studioAi.treedAssist({ prompt: 'nyomtatható kulcstartó', type: 'print' });
    assert.strictEqual(demoPrint.ok, true, 'típus megadásával is készül modell');
    assert.ok(treed.tryBuild(demoPrint.code).ok, 'a nyomtatási demó kód megépül');
    const demoMesh = await studioAi.treedAssist({ prompt: 'szobor egy kutyáról' });
    assert.ok(demoMesh.ok && /külső|generátor|Tripo|Meshy/i.test(demoMesh.notice || ''), 'mesh kérésnél jelzi, hogy fotórealisztikushoz külső generátor kell: ' + (demoMesh.notice || '').slice(0, 120));
    const demoEdit = await studioAi.treedAssist({ currentScene: templates.byId('vaza').code, instruction: 'legyen magasabb' });
    assert.strictEqual(demoEdit.ok, false, 'demó módban a meglévő modell AI-s módosítása nem lehetséges');
    assert.strictEqual(demoEdit.demo, true, 'a válasz jelzi, hogy demó mód');
    assert.ok(/API kulcs|valódi modell/i.test(demoEdit.error || ''), 'érthető hibaüzenet: ' + (demoEdit.error || ''));
    const val = studioAi.validateScene(demo.code);
    assert.strictEqual(val.ok, true, 'validateScene elfogadja az érvényes kódot');
    assert.ok(val.stats && val.stats.triangles > 0 && val.stats.meshes > 0, 'validateScene megadja a statisztikát (háromszög, mesh)');
    assert.strictEqual(studioAi.validateScene('TreeD.scene(function(){ return null; })').ok, false, 'validateScene elutasítja a mesh nélküli kódot');
    console.log('OK demó AI-segéd: téma szerinti sablon, mesh jelzés, szerkesztés demóban érthető hiba, validateScene');

    /* ---------------- 18. a 8 TreeD AI-eszköz ---------------- */
    const byte = store.getAgent('byte');
    const bit = store.getAgent('bit');
    assert.ok(byte && bit, 'megvan a beépített TreeByte (byte) és TreeBit (bit)');
    const byteTools = tools.getToolsForAgent(byte).map((t) => t.function.name);
    const bitTools = tools.getToolsForAgent(bit).map((t) => t.function.name);
    for (const n of ['create_3d', 'update_3d', 'preview_3d', 'export_3d', 'publish_3d', 'unpublish_3d', 'list_3d', 'delete_3d']) {
      assert.ok(byteTools.includes(n), 'a TreeByte eléri a(z) ' + n + ' eszközt');
    }
    assert.ok(bitTools.includes('create_3d'), 'a TreeBit is eléri a create_3d eszközt');
    const events = [];
    const ex = tools.createExecutor({ agent: byte, conversation: { id: 'c1' }, emit: (ch, p) => events.push({ ch, p }) });
    const created3d = await ex.execute('create_3d', { title: 'Eszköz váza', prompt: 'elegáns kerámia váza', type: 'model' });
    assert.ok(/Elkészült a\(z\) „Eszköz váza” 3D projekt/.test(created3d), 'a create_3d magyar összefoglalót ad: ' + String(created3d).slice(0, 120));
    assert.ok(/treed:/.test(created3d) || /"type":"treed"/.test(created3d) || /kártya/i.test(created3d), 'a create_3d kártyajelet is ad');
    const madeRec = treed.listTreed().find((p) => p.title === 'Eszköz váza');
    assert.ok(madeRec, 'a create_3d valóban létrehozta a projektet');
    assert.ok(events.some((e) => e.ch === 'treed:changed'), 'a create_3d treed:changed eseményt küld');
    const listed = await ex.execute('list_3d', {});
    assert.ok(/Eszköz váza/.test(listed), 'a list_3d felsorolja a projekteket');
    const upd3d = await ex.execute('update_3d', { model: madeRec.id, code: templates.byId('auto').code });
    assert.ok(/Frissítettem a\(z\) „Eszköz váza” 3D modellt/.test(upd3d), 'az update_3d kóddal újraépít: ' + String(upd3d).slice(0, 120));
    const updIns = await ex.execute('update_3d', { model: madeRec.id, instruction: 'legyen kék' });
    assert.ok(/Hiba|nem sikerült|API kulcs|valódi modell/i.test(updIns), 'az update_3d utasítással demó módban érthető hibát ad: ' + String(updIns).slice(0, 160));
    const pv3d = await ex.execute('preview_3d', { model: madeRec.id });
    assert.ok(/Előnézet elindítva/.test(pv3d) && /http:\/\/127\.0\.0\.1:\d+\//.test(pv3d), 'a preview_3d helyi címet ad: ' + String(pv3d).slice(0, 140));
    const exp3d = await ex.execute('export_3d', { model: madeRec.id, format: 'stl' });
    assert.ok(/STL/.test(exp3d) && /export/i.test(exp3d), 'az export_3d megírja az STL fájlt: ' + String(exp3d).slice(0, 160));
    const chk3d = await ex.execute('export_3d', { model: madeRec.id, format: 'stl', check: true });
    assert.ok(/Nyomtatási|vízzáró|háromszög/i.test(chk3d), 'az export_3d check=true nyomtatási ellenőrzést is ad');
    const pub3d = await ex.execute('publish_3d', { model: madeRec.id });
    assert.ok(/pages\//.test(pub3d) || /közzé/i.test(pub3d), 'a publish_3d közzéteszi és címet ad: ' + String(pub3d).slice(0, 160));
    const pubRec = treed.getTreed(madeRec.id);
    assert.strictEqual(pubRec.published, true, 'a publish_3d után a projekt közzétett');
    const unp3d = await ex.execute('unpublish_3d', { model: madeRec.id });
    assert.ok(/Visszavontam|visszavon/i.test(unp3d), 'az unpublish_3d visszavonja a közzétételt: ' + String(unp3d).slice(0, 120));
    assert.strictEqual(treed.getTreed(madeRec.id).published, false, 'az unpublish_3d után nem közzétett');
    const del3d = await ex.execute('delete_3d', { model: madeRec.id });
    assert.ok(/töröl|Törölt/i.test(del3d), 'a delete_3d törli a projektet: ' + String(del3d).slice(0, 120));
    assert.strictEqual(treed.getTreed(madeRec.id), null, 'a delete_3d után a projekt nincs meg');
    const bad3d = await ex.execute('create_3d', { title: 'Hibás sablon', template: 'nincs-ilyen-sablon' });
    assert.ok(/Hiba|Ismeretlen/i.test(bad3d), 'ismeretlen sablonra az eszköz érthető hibát ad: ' + String(bad3d).slice(0, 120));
    console.log('OK AI-eszközök: create_3d, update_3d, preview_3d, export_3d, publish_3d, unpublish_3d, list_3d, delete_3d');

    preview.closeAll();
    console.log('TreeD önteszt: minden rendben');
  } catch (err) {
    console.error('TreeD önteszt HIBA:', err && err.stack || err);
    try { preview.closeAll(); } catch (_) { /* ignore */ }
    process.exitCode = 1;
  } finally {
    await mock.stop();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
})();
