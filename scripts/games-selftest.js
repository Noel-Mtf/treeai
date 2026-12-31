'use strict';
/*
 * TreeAI 0.4.3 – Játékok (játékstúdió) önteszt.
 *
 * Electron nélkül, helyi Firestore utánzattal (scripts/relay-mock.js) végigpróbálja:
 *   - a hat beépített játéksablon feloldását és a prompt alapján választást,
 *   - játék létrehozását sablonból, AI-HTML-ből és a nélkül (mindig működő játék lesz),
 *   - a munkamappát (index.html, three.min.js csak 3D-nél, cover.svg, index.json),
 *   - a borítót (SVG, ékezetek, cím escape-elése),
 *   - a szerkesztést és a „változott a közzétett óta” jelzést,
 *   - az újraépítést (sablonból és AI-HTML-ből, automatikus újraközzététellel),
 *   - az élő előnézetet valódi HTTP-kéréssel (a játék és a three.min.js betöltődik),
 *   - a közzétételt a WebPages alá: treeaiPages/<pageId> dokumentum kind:'game' jelöléssel,
 *     a csomag darabjai, a beágyazott three.min.js, a nyilvános /pages/<id> cím,
 *   - a visszavonást, a törlést (távoli dokumentum + helyi mappa) és a hibaüzeneteket.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-games-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const games = require('../src/main/games');
const pages = require('../src/main/pages');
const preview = require('../src/main/preview');
const { createMock } = require('./relay-mock');

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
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
(async () => {
  const mock = createMock();
  const mockUrl = await mock.start();
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    assert.ok(paths && paths.dataDir, 'van adatkönyvtár');
    const relayOptions = { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl };
    pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions });
    games.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions });

    /* ---------------- 1. sablonok ---------------- */
    const tpls = games.templates();
    assert.strictEqual(tpls.length, 6, 'hat beépített játéksablon van');
    assert.deepStrictEqual(tpls.map((t) => t.id).sort(), ['3d-akadaly', '3d-gyujto', 'futkos', 'kigyo', 'platformer', 'urlovok'], 'a sablonok azonosítói');
    assert.strictEqual(tpls.filter((t) => t.mode === '3d').length, 2, 'két 3D (Three.js) sablon van');
    for (const t of tpls) {
      assert.ok(t.title && t.emoji && t.genre && t.desc && t.accent && t.accent2, 'minden sablonnak van címe, emojija, műfaja, leírása, színei: ' + t.id);
      const html = games.templateHtml(t.id, 'Teszt <Cím> & "Játék"');
      assert.ok(!/\{\{TITLE\}\}/.test(html), 'a {{TITLE}} helyőrző kitöltve: ' + t.id);
      assert.ok(/<canvas/i.test(html), 'van canvas: ' + t.id);
      assert.ok(/window\.__game\s*=/.test(html), 'van __game teszt-hook: ' + t.id);
      assert.ok(/AudioContext|webkitAudioContext/.test(html), 'van WebAudio hang: ' + t.id);
      assert.ok(/localStorage/.test(html), 'van localStorage mentés: ' + t.id);
      assert.ok(/pointerdown|touchstart|ontouchstart/.test(html), 'van érintéses vezérlés: ' + t.id);
      assert.ok(html.includes('Teszt &lt;Cím&gt; &amp; &quot;Játék&quot;'), 'a cím HTML-escape-elve kerül a sablonba: ' + t.id);
      if (t.mode === '3d') assert.ok(/three\.min\.js/.test(html), 'a 3D sablon a three.min.js-t használja: ' + t.id);
    }
    console.log('OK sablonok: 6 játéksablon (4 × 2D, 2 × 3D Three.js), mind működő alapjáték');

    /* ---------------- 2. prompt alapján választás ---------------- */
    const cases = [
      ['űrhajós lövöldözős játék az űrben', 'urlovok'],
      ['ugrálós platformer érmékkel', 'platformer'],
      ['klasszikus kígyó játék almákkal', 'kigyo'],
      ['végtelen futós játék egy városban', 'futkos'],
      ['3D kristály gyűjtögető golyóval', '3d-gyujto'],
      ['3D neon akadálypálya sávokkal', '3d-akadaly']
    ];
    for (const [p, want] of cases) assert.strictEqual(games.chooseTemplate(p), want, `„${p}” → ${want}`);
    assert.ok(['urlovok', '3d-gyujto', '3d-akadaly'].includes(games.chooseTemplate('valami teljesen új ötlet')), 'ismeretlen témára is van értelmes alapértelmezés');
    console.log('OK választás: a prompt témájából a legjobban illő sablon lesz');

    /* ---------------- 3. létrehozás sablonból ---------------- */
    const created = [];
    for (const t of tpls) created.push(games.createGame({ title: 'Teszt ' + t.title, template: t.id, description: 'önteszt' }));
    assert.strictEqual(games.listGames().length, 6, 'hat játék van a tárban');
    for (let i = 0; i < created.length; i++) {
      const g = created[i]; const t = tpls[i];
      assert.ok(/^[a-z0-9-]+-[0-9a-f]{4}$/.test(g.id), 'az azonosító: slug-4hex – kaptuk: ' + g.id);
      assert.ok(fs.existsSync(path.join(g.dir, 'index.html')), 'van index.html: ' + g.id);
      assert.ok(fs.existsSync(path.join(g.dir, 'cover.svg')), 'van cover.svg: ' + g.id);
      assert.ok(fs.readFileSync(path.join(g.dir, 'index.html'), 'utf8').includes('Teszt ' + t.title), 'a játék címe benne van: ' + g.id);
      assert.strictEqual(fs.existsSync(path.join(g.dir, 'three.min.js')), t.mode === '3d', 'three.min.js csak a 3D játéknál van a mappában: ' + g.id);
      assert.strictEqual(g.mode, t.mode, 'a mód a sabloné: ' + g.id);
      assert.strictEqual(g.emoji, t.emoji, 'az emoji a sabloné: ' + g.id);
      assert.strictEqual(g.template, t.id, 'a sablon azonosítója mentve: ' + g.id);
      assert.strictEqual(g.published, false, 'új játék piszkozat');
      assert.ok(g.sha && g.sha.length === 24, 'van sha lenyomat');
      assert.ok(g.cover.startsWith('<svg') && g.cover.includes('</svg>'), 'van SVG borító');
      assert.ok(g.cover.includes('Teszt ' + t.title.replace(/&/g, '&amp;')), 'a borítón ott a cím: ' + g.id);
      assert.ok(g.cover.includes(t.mode === '3d' ? '3D · Three.js' : '2D · HTML5'), 'a borítón ott a mód jelvény');
      assert.ok(g.coverUrl.startsWith('data:image/svg+xml'), 'a borító data URI-ként is elérhető a felületnek');
      assert.strictEqual(g.dirty, false, 'piszkozat nem „változott”');
    }
    assert.ok(fs.existsSync(path.join(paths.dataDir, 'games', 'index.json')), 'van games/index.json nyilvántartás');
    assert.ok(games.findGame(created[0].id) && games.findGame('Teszt Űrlövők') && games.findGame('teszt urlovok'), 'a játék megtalálható azonosítóval és címmel is');
    assert.strictEqual(games.findGame('nincs ilyen játék'), null, 'ismeretlen névre nincs találat');
    console.log('OK létrehozás: munkamappa, index.html, three.min.js csak 3D-nél, cover.svg, index.json');

    /* ---------------- 4. borító escape-elés ---------------- */
    const xss = games.createGame({ title: '<script>alert(1)</script> & "Cím"', template: 'kigyo' });
    assert.ok(!/<script/i.test(xss.cover), 'a borító nem tartalmaz nyers <script> taget');
    assert.ok(xss.cover.includes('&lt;script&gt;'), 'a cím a borítón escape-elve jelenik meg');
    assert.ok(/^[a-z0-9-]+-[0-9a-f]{4}$/.test(xss.id) && !/[<>"]/.test(xss.id), 'a címből biztonságos azonosító lesz');
    await games.deleteGame(xss.id);
    console.log('OK borító: az SVG érvényes, a cím escape-elve (nincs nyers script tag)');

    /* ---------------- 5. AI-HTML-ből létrehozás ---------------- */
    const aiHtml = '<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>Csillagfogó</title><style>body{margin:0;background:#000}</style></head><body><canvas id="c"></canvas><script src="three.min.js"><\/script><script>window.__game={ready:true,start:function(){},state:"menu",score:0};<\/script></body></html>';
    const ai = games.createGame({ title: 'Csillagfogó 3D', prompt: '3d játék', html: aiHtml, description: 'AI által írt játék' });
    assert.strictEqual(ai.mode, '3d', 'a Three.js-t használó HTML 3D módú lesz');
    assert.strictEqual(ai.source, 'ai', 'a forrás: ai');
    assert.ok(fs.existsSync(path.join(ai.dir, 'three.min.js')), 'a 3D AI-játékhoz is bekerül a three.min.js');
    assert.strictEqual(ai.template, '3d-gyujto', 'az AI HTML-ből kitalált sablon a borítóhoz');
    const plain = games.createGame({ title: 'Saját kincs', html: '<!doctype html><html><body><canvas id="c"></canvas><script>window.__game={ready:true};<\/script></body></html>' });
    assert.strictEqual(plain.mode, '2d', 'a Three.js nélküli HTML 2D');
    assert.strictEqual(plain.source, 'ai', 'a forrás: ai');
    console.log('OK AI-HTML: 3D felismerés, three.min.js másolás, sablon kitalálása a borítóhoz');

    /* ---------------- 6. szerkesztés és a „változott” jelzés ---------------- */
    const g1 = created[0];
    const before = games.getGame(g1.id);
    const upd = games.updateGame(g1.id, { title: 'Űrlövők – felújítva', html: aiHtml.replace('Csillagfogó', 'Űrlövők 2'), description: 'új változat' });
    assert.strictEqual(upd.title, 'Űrlövők – felújítva', 'a cím módosult');
    assert.notStrictEqual(upd.sha, before.sha, 'a HTML módosult → új sha');
    assert.strictEqual(upd.dirty, false, 'piszkozatnál nincs „változott” jelzés');
    assert.strictEqual(games.updateGame(g1.id, { title: 'Vissza' }).title, 'Vissza', 'csak a cím is módosítható');
    console.log('OK szerkesztés: HTML/cím/műfaj módosítása, sha frissítés');

    /* ---------------- 7. előnézet valódi HTTP-vel ---------------- */
    const pv2 = await games.previewGame(created[1].id);
    assert.ok(pv2.ok && /^http:\/\/127\.0\.0\.1:\d+\//.test(pv2.url), 'az előnézet helyi HTTP címet ad: ' + JSON.stringify(pv2).slice(0, 160));
    const r2 = await httpGet(pv2.url);
    assert.strictEqual(r2.status, 200, 'a játék HTML-je letölthető (HTTP 200)');
    assert.ok(r2.text.includes('Teszt ' + tpls[1].title), 'a letöltött HTML a játékot tartalmazza');
    const pv3 = await games.previewGame(created[4].id);
    const r3 = await httpGet(pv3.url);
    assert.strictEqual(r3.status, 200, 'a 3D játék HTML-je letölthető');
    assert.ok(r3.text.includes('three.min.js'), 'a 3D játék hivatkozik a three.min.js-re');
    const r3js = await httpGet(pv3.url.replace(/index\.html$/, 'three.min.js'));
    assert.strictEqual(r3js.status, 200, 'a three.min.js is elérhető az előnézetben (HTTP 200)');
    assert.ok(r3js.text.length > 500000, 'a three.min.js a teljes könyvtár');
    assert.strictEqual((await games.previewGame('nincs-ilyen-jatek')).ok, false, 'ismeretlen játék előnézete hibát ad');
    console.log('OK előnézet: helyi HTTP URL, a játék és a three.min.js is 200-zal betöltődik');

    /* ---------------- 8. közzététel a WebPages alá ---------------- */
    const g3 = created[4]; // 3D kristályvadász
    const pub = await games.publishGame(g3.id);
    assert.strictEqual(pub.published, true, 'a játék közzétéve');
    assert.ok(pub.pageId, 'van WebPages oldal-azonosító');
    assert.strictEqual(pub.url, pages.publicUrl(pub.pageId), 'a nyilvános cím a WebPages /pages/<id> címe');
    assert.ok(/^https:\/\/treeai-app\.web\.app\/pages\//.test(pub.url), 'a nyilvános URL https://treeai-app.web.app/pages/…');
    assert.strictEqual(pub.publishedSha, pub.sha, 'a közzétett sha megegyezik a jelenlegivel');
    assert.strictEqual(pub.dirty, false, 'közzététel után nincs „változott” jelzés');
    assert.strictEqual(pub.version, 1, 'az első közzététel verziója 1');
    const pdoc = mock.docs().find((d) => d.key === 'treeaiPages/' + pub.pageId);
    assert.ok(pdoc, 'létrejött a treeaiPages/<pageId> dokumentum');
    assert.strictEqual(field(pdoc, 'kind'), 'game', 'a dokumentum kind mezője: game');
    assert.strictEqual(field(pdoc, 'gameId'), g3.id, 'a dokumentum gameId mezője a játék azonosítója');
    assert.strictEqual(field(pdoc, 'mode'), '3d', 'a dokumentum mode mezője: 3d');
    assert.strictEqual(field(pdoc, 'emoji'), '💎', 'a dokumentum emoji mezője a játék emojija');
    assert.ok(field(pdoc, 'genre'), 'a dokumentum tartalmazza a műfajt');
    assert.ok(/^#[0-9a-f]{6}$/i.test(field(pdoc, 'accent') || ''), 'a dokumentum tartalmazza a fő színt');
    assert.ok(/^#[0-9a-f]{6}$/i.test(field(pdoc, 'accent2') || ''), 'a dokumentum tartalmazza a második színt');
    assert.strictEqual(field(pdoc, 'published'), true, 'a dokumentum published mezője igaz');
    assert.strictEqual(field(pdoc, 'title'), g3.title, 'a dokumentum címe a játék címe');
    const chunks = mock.docs().filter((d) => d.key.startsWith('treeaiPages/' + pub.pageId + '/chunks/')).sort((a, b) => Number(a.key.split('/').pop()) - Number(b.key.split('/').pop()));
    assert.ok(chunks.length >= 1, 'vannak csomagdarabok');
    const bundle = chunks.map((c) => field(c, 'data')).join('');
    assert.strictEqual(Buffer.byteLength(bundle, 'utf8'), field(pdoc, 'size'), 'a darabok összege (bájtban) a dokumentumban jelölt méret');
    assert.ok(/<canvas/i.test(bundle), 'a csomag tartalmazza a játékot');
    assert.ok(bundle.includes('data-from="three.min.js"'), 'a three.min.js be van ágyazva a csomagba');
    assert.ok(!/<script[^>]+src="three\.min\.js"/.test(bundle), 'a külső three.min.js hivatkozás helyett beágyazott script van');
    assert.ok(bundle.includes('data-treeai-storage'), 'a csomagban ott a localStorage névtér-védelem');
    const pageRec = pages.getPage(pub.pageId);
    assert.ok(pageRec, 'a WebPages nyilvántartásban is van rekord');
    assert.strictEqual(pageRec.kind, 'game', 'a WebPages rekord kind mezője: game');
    assert.strictEqual(pageRec.gameId, g3.id, 'a WebPages rekord gameId mezője a játéké');
    assert.ok(fs.existsSync(path.join(pageRec.dir, 'three.min.js')), 'a WebPages oldal mappájában is ott a three.min.js');
    console.log('OK közzététel: treeaiPages/<pageId> kind=game, chunks, beágyazott three.min.js, /pages/ URL');

    /* ---------------- 9. változás közzététel után → „változott” ---------------- */
    const edited = games.updateGame(g3.id, { html: '<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>Kristályvadász 2D</title></head><body><canvas id="c"></canvas><script>window.__game={ready:true,start:function(){},state:"menu",score:0};<\/script></body></html>' });
    assert.strictEqual(edited.published, true, 'a szerkesztés nem vonja vissza a közzétételt');
    assert.strictEqual(edited.dirty, true, 'a közzétett óta változott → dirty jelzés');
    assert.notStrictEqual(edited.sha, edited.publishedSha, 'az új sha eltér a közzétettől');
    assert.strictEqual(edited.mode, '2d', 'a Three.js nélküli új HTML után a mód 2D lett');
    const pub2 = await games.publishGame(g3.id);
    assert.strictEqual(pub2.version, 2, 'az újraközzététel növeli a verziót');
    assert.strictEqual(pub2.dirty, false, 'újraközzététel után nincs dirty');
    assert.strictEqual(pub2.publishedSha, pub2.sha, 'a közzétett sha az új');
    const pdoc2 = mock.docs().find((d) => d.key === 'treeaiPages/' + pub2.pageId);
    assert.strictEqual(field(pdoc2, 'version'), 2, 'a dokumentum verziója 2');
    assert.strictEqual(field(pdoc2, 'mode'), '2d', 'a mód a dokumentumban is frissült (2d)');
    assert.ok(mock.docs().filter((d) => d.key.startsWith('treeaiPages/' + pub2.pageId + '/chunks/')).length >= 1, 'az új csomag darabjai feltöltődtek');
    console.log('OK dirty jelzés: közzététel utáni szerkesztés jelzi a változást, újraközzététel növeli a verziót');

    /* ---------------- 10. újraépítés ---------------- */
    const g4 = created[2]; // Neon kígyó
    const rb = await games.rebuildGame(g4.id);
    assert.strictEqual(rb.rebuilt, true, 'az újraépítés megtörtént');
    assert.strictEqual(rb.republished, false, 'a nem közzétett játék nem lesz közzétéve');
    assert.ok(fs.readFileSync(path.join(g4.dir, 'index.html'), 'utf8').includes('Teszt ' + tpls[2].title), 'a sablon újra a címre szabva készült el');
    const pubK = await games.publishGame(g4.id);
    assert.strictEqual(pubK.version, 1, 'a kígyó közzétéve');
    const rbAi = await games.rebuildGame(g4.id, { html: aiHtml.replace('Csillagfogó', 'Kígyó 2.0') });
    assert.strictEqual(rbAi.rebuilt, true, 'AI-HTML-ből újraépítve');
    assert.strictEqual(rbAi.republished, true, 'a közzétett játékot automatikusan újraközzük');
    assert.strictEqual(rbAi.version, 2, 'az automatikus újraközzététel növeli a verziót');
    assert.strictEqual(rbAi.dirty, false, 'az újraépítés után nincs dirty');
    assert.ok(fs.readFileSync(path.join(g4.dir, 'index.html'), 'utf8').includes('Kígyó 2.0'), 'az új HTML került a helyére');
    assert.ok(fs.existsSync(path.join(g4.dir, 'three.min.js')), 'az újraépített 3D játék megkapta a three.min.js-t');
    assert.strictEqual(rbAi.mode, '3d', 'a mód 3D lett');
    const pubDocK = mock.docs().find((d) => d.key === 'treeaiPages/' + rbAi.pageId);
    assert.strictEqual(field(pubDocK, 'mode'), '3d', 'a dokumentum módja is frissült');
    console.log('OK újraépítés: sablonból és AI-HTML-ből, automatikus újraközzététellel');

    /* ---------------- 11. játék indítása (számláló) ---------------- */
    const played = games.playGame(g4.id);
    assert.strictEqual(played.plays, 1, 'az indítás növeli a játékok számát');
    assert.ok(played.lastPlayedAt > 0, 'az utolsó indítás ideje mentve');
    assert.strictEqual(games.playGame('nincs ilyen'), null, 'ismeretlen játék indítása: null');
    console.log('OK indítás: plays és lastPlayedAt mentése');

    /* ---------------- 12. visszavonás ---------------- */
    const unp = await games.unpublishGame(g4.id);
    assert.strictEqual(unp.published, false, 'a visszavonás után nem közzétett');
    assert.strictEqual(unp.url, '', 'nincs nyilvános cím');
    const unpDoc = mock.docs().find((d) => d.key === 'treeaiPages/' + pubK.pageId);
    assert.strictEqual(field(unpDoc, 'published'), false, 'a dokumentumban published=false');
    assert.strictEqual(field(unpDoc, 'kind'), 'game', 'a dokumentum kind mezője megmarad');
    assert.strictEqual(mock.docs().filter((d) => d.key.startsWith('treeaiPages/' + pubK.pageId + '/chunks/')).length, 0, 'a csomag darabjai törlődtek');
    console.log('OK visszavonás: a dokumentum published=false, a darabok törölve, a játék megmarad');

    /* ---------------- 13. törlés (távoli + helyi) ---------------- */
    const del = await games.deleteGame(g4.id);
    assert.strictEqual(del.removed, true, 'a törlés megtörtént');
    assert.strictEqual(games.getGame(g4.id), null, 'a játék eltűnt a nyilvántartásból');
    assert.ok(!fs.existsSync(g4.dir), 'a játék mappája törlődött');
    assert.ok(!mock.docs().some((d) => d.key === 'treeaiPages/' + pubK.pageId), 'a treeaiPages dokumentum törlődött');
    const delPub = await games.deleteGame(g3.id);
    assert.strictEqual(delPub.remoteOk, true, 'a közzétett játék távoli törlése is sikerült');
    assert.ok(!mock.docs().some((d) => d.key === 'treeaiPages/' + pub2.pageId), 'a közzétett játék dokumentuma is törlődött');
    assert.ok(!pages.getPage(pub2.pageId), 'a WebPages rekord is törlődött');
    console.log('OK törlés: helyi mappa, index rekord és a távoli WebPages dokumentum is eltűnik');

    /* ---------------- 14. hibaüzenetek ---------------- */
    assert.throws(() => games.templateHtml('nincs-ilyen', 'x'), /Ismeretlen játéksablon/, 'ismeretlen sablon érthető hibát ad');
    assert.throws(() => games.updateGame('nincs-ilyen-jatek', { title: 'x' }), /Nincs ilyen játék/, 'ismeretlen játék szerkesztése hibát ad');
    const shaBefore = games.getGame(g1.id).sha;
    const blank = games.updateGame(g1.id, { html: '   ' });
    assert.strictEqual(blank.sha, shaBefore, 'üres HTML nem írja felül a játékot (a sha változatlan)');
    assert.strictEqual(blank.changedHtml, false, 'üres HTML esetén nincs HTML-csere');
    await assert.rejects(() => games.publishGame('nincs-ilyen-jatek'), /Nincs ilyen játék/, 'ismeretlen játék közzététele hibát ad');
    await assert.rejects(() => games.rebuildGame('nincs-ilyen-jatek'), /Nincs ilyen játék/, 'ismeretlen játék újraépítése hibát ad');
    await assert.rejects(() => games.deleteGame('nincs-ilyen-jatek'), /Nincs ilyen játék/, 'ismeretlen játék törlése hibát ad');
    assert.strictEqual(games.getState().ok, true, 'getState ok');
    assert.ok(Array.isArray(games.getState().games) && games.getState().templates.length === 6, 'getState: játékok és sablonok');
    console.log('OK hibakezelés: érthető magyar üzenetek');

    preview.closeAll();
    console.log('Játékok önteszt: minden rendben');
  } catch (err) {
    console.error('Játékok önteszt HIBA:', err && err.stack || err);
    try { preview.closeAll(); } catch (_) { /* ignore */ }
    process.exitCode = 1;
  } finally {
    await mock.stop();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
})();
