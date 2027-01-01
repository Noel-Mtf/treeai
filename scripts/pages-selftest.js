'use strict';
/*
 * TreeAI 0.4.1 – WebPages önteszt.
 *
 * Végigpróbálja Electron nélkül, helyi Firestore utánzattal (scripts/relay-mock.js):
 *   - a helyi oldaltár (munkamappák, index.json, slugos azonosító, kezdő index.html),
 *   - a csomag összeállítása (css, script, kép, favicon, betűtípus, @import, url() beágyazása,
 *     külső hivatkozások érintetlenül hagyása, hiányzó fájl nem töri el),
 *   - több lapos oldal útvonalválasztója és a localStorage névtér,
 *   - darabolás/összefűzés (több bájtos karakterek, emoji, darabhatár),
 *   - közzététel, újraközzététel (verzió nő, a felesleges régi darabok törlődnek),
 *     visszavonás, törlés a Firestore utánzat ellen,
 *   - szabályhiba (403) érthető magyar üzenete,
 *   - a https://treeai-app.web.app/pages/<id> betöltő oldal (scripts/publish-update.js
 *     buildPagesLoader) logikája Node vm-ben, valódi HTTP-kérésekkel az utánzat felé:
 *     sikeres betöltés (darabok összefűzése, iframe srcdoc, cím), nem létező oldal,
 *     visszavont oldal, azonosító nélküli cím, hálózati hiba.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-pages-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const pages = require('../src/main/pages');
const { createMock } = require('./relay-mock');
const { buildPagesLoader } = require('./publish-update');

/* 1×1-es átlátszó PNG */
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitFor(cond, label, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (cond()) return true;
    await sleep(25);
  }
  throw new Error('Időtúllépés: ' + label);
}
function httpJson(url, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null; try { json = JSON.parse(text); } catch (_) { json = null; }
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/* A betöltő oldal futtatása Node vm-ben, a megadott címmel és fetch implementációval. */
function runLoader({ pathname, search = '', hash = '', fetchImpl }) {
  const html = buildPagesLoader();
  const m = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m && m[1], 'a betöltő tartalmazza a scriptet');
  const shell = { innerHTML: '', style: { display: '' } };
  const frame = { style: { display: '' }, srcdoc: '', listeners: {}, addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }, fire(ev) { (this.listeners[ev] || []).forEach((fn) => fn()); } };
  const doc = {
    title: '',
    getElementById(id) { if (id === 'ta-shell') return shell; if (id === 'ta-frame') return frame; return null; }
  };
  const sandbox = { document: doc, location: { pathname, search, hash }, fetch: fetchImpl, setTimeout, console, encodeURIComponent, decodeURIComponent };
  sandbox.window = sandbox;
  vm.runInNewContext(m[1], sandbox, { filename: 'pages-loader.js' });
  return { shell, frame, doc };
}

(async () => {
  const mock = createMock();
  const mockUrl = await mock.start();
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    assert.ok(paths && paths.dataDir, 'van adatkönyvtár');
    pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions: { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl } });

    /* ---------------- 1. slug és azonosító ---------------- */
    assert.strictEqual(pages.slugify('Kerti napló 2027!'), 'kerti-naplo-2027', 'az ékezetek és írásjelek eltűnnek az azonosítóból');
    assert.strictEqual(pages.slugify('  ---  '), 'oldal', 'üres címből is lesz azonosító');
    assert.ok(pages.slugify('Árvíztűrő tükörfúrógép és még sok más szöveg').length <= 22, 'az azonosító alapja legfeljebb 22 karakter');
    console.log('OK slugify: ékezet nélküli, rövid, olvasható azonosító');

    /* ---------------- 2. oldal létrehozása és a helyi tár ---------------- */
    const a = pages.createPage({ title: 'Kerti napló', description: 'Növények, öntözés, termés' });
    assert.ok(/^kerti-naplo-[0-9a-f]{4}$/.test(a.id), 'az azonosító: slug-4hex, pl. kerti-naplo-a3f9 – kaptuk: ' + a.id);
    assert.ok(fs.existsSync(path.join(a.dir, 'index.html')), 'létrejött a munkamappa az index.html-lel');
    assert.ok(/Kerti napló/.test(fs.readFileSync(path.join(a.dir, 'index.html'), 'utf8')), 'a kezdő lap tartalmazza a címet');
    assert.ok(fs.existsSync(path.join(paths.dataDir, 'pages', 'index.json')), 'van index.json nyilvántartás');
    assert.strictEqual(pages.listPages().length, 1, 'egy oldal van a listában');
    assert.strictEqual(pages.listPages()[0].published, false, 'új oldal piszkozat');
    assert.ok(pages.findPage(a.id) && pages.findPage('Kerti napló') && pages.findPage('kerti napló'), 'az oldal megtalálható azonosítóval és címmel is');
    assert.strictEqual(pages.findPage('nincs ilyen'), null, 'ismeretlen névre nincs találat');
    const b = pages.createPage({ title: 'Kerti napló' });
    assert.notStrictEqual(a.id, b.id, 'ugyanolyan címből is külön azonosító lesz');
    console.log('OK helyi tár: munkamappa, index.json, slug-4hex azonosító, keresés címre is');

    /* ---------------- 3. csomag összeállítása ---------------- */
    const dir = a.dir;
    fs.mkdirSync(path.join(dir, 'img'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'img', 'logo.png'), PNG_1X1);
    fs.writeFileSync(path.join(dir, 'style.css'), `@import "extra.css";\nbody{background:url("img/logo.png") no-repeat;font-family:"Kert",sans-serif}\n`);
    fs.writeFileSync(path.join(dir, 'extra.css'), `.hero{background-image:url(./img/logo.png)}\n`);
    fs.writeFileSync(path.join(dir, 'app.js'), `window.__kert = 42; console.log("</script> nem törheti el");\n`);
    fs.writeFileSync(path.join(dir, 'about.html'), `<!doctype html><html><head><meta charset="utf-8"><title>Rólunk</title></head><body><h1>Rólunk</h1><a href="index.html">Vissza</a></body></html>`);
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html>
<html lang="hu"><head><meta charset="utf-8"><title>Kerti napló</title>
<link rel="stylesheet" href="style.css">
<link rel="icon" href="img/logo.png">
<link rel="stylesheet" href="https://cdn.example.com/x.css">
</head><body>
<h1 style="background:url(img/logo.png)">Kerti napló</h1>
<img src="img/logo.png" alt="logo">
<img src="img/nincs-ilyen.png" alt="hiányzó">
<img src="https://example.com/kulso.png" alt="külső">
<a href="about.html">Rólunk</a>
<a href="https://example.com">Külső link</a>
<script src="app.js"></script>
</body></html>`);
    const bundle = pages.buildBundle(dir, a.id);
    const H = bundle.html;
    assert.ok(!/<link[^>]+rel=["']?stylesheet["']?[^>]+href=["']style\.css/i.test(H), 'a helyi css be van ágyazva, nem marad link');
    assert.ok(!/src=["']app\.js["']/.test(H), 'a helyi script be van ágyazva');
    assert.ok(H.includes('window.__kert = 42'), 'a script tartalma benne van');
    assert.ok(H.includes('nem törheti el'), 'a scriptben lévő </script> nem töri el a lapot');
    assert.ok(!/<\/script> nem törheti el/.test(H.replace(/<\\\/script>/g, '')), 'a scripten belüli lezáró tag escape-elve van');
    assert.ok(H.includes('data:image/png;base64,'), 'a kép data URI-ként van beágyazva');
    assert.ok(!/src=["']img\/logo\.png["']/.test(H), 'nem maradt helyi kép-hivatkozás');
    assert.ok(H.includes('@import') === false || !H.includes('@import "extra.css"'), 'az @import-olt css is be van ágyazva');
    assert.ok(H.includes('.hero{background-image:url("data:image/png;base64,'), 'a css url() is data URI lett');
    assert.ok(H.includes('href="https://cdn.example.com/x.css"'), 'a külső css-hivatkozás érintetlen');
    assert.ok(H.includes('src="https://example.com/kulso.png"'), 'a külső kép érintetlen');
    assert.ok(H.includes('src="img/nincs-ilyen.png"'), 'a hiányzó helyi fájl nem töri el a csomagot');
    assert.ok(H.includes('href="about.html"'), 'a helyi lap-link megmarad (a router kezeli)');
    assert.ok(H.includes('href="https://example.com"'), 'a külső link érintetlen');
    assert.ok(H.includes('data-treeai-router="1"'), 'több lapos oldalnál van útvonalválasztó');
    assert.ok(H.includes('data-treeai-storage="1"'), 'van localStorage névtér');
    assert.ok(H.includes("'ta:" + a.id + ":'"), 'a localStorage névtér az oldal azonosítóját tartalmazza');
    assert.strictEqual(bundle.pages, 2, 'két lap került a csomagba (index + about)');
    assert.ok(bundle.size > 0 && bundle.sha.length === 24, 'van méret és ellenőrző összeg');
    /* a lapok adatblokkja mindkét lapot tartalmazza, és a html escape-elt (< → \u003c) */
    const dm = /<script type="application\/json" data-treeai-pages="1">([\s\S]*?)<\/script>/.exec(H);
    assert.ok(dm, 'megvan a lapok adatblokkja');
    assert.ok(!/<\/script/i.test(dm[1]), 'az adatblokk nem tartalmaz nyers lezáró script taget');
    const map = JSON.parse(dm[1]);
    assert.ok(map['index.html'] && map['about.html'], 'az adatblokkban mindkét lap benne van');
    assert.ok(map['about.html'].includes('<h1>Rólunk</h1>'), 'a második lap tartalma benne van');
    assert.ok(!map['about.html'].includes('data-treeai-router'), 'a tárolt lapok tiszta HTML-ek (a router nem önmagába zárt)');
    /* az útvonalválasztó valóban lapot vált, és a következő lapba is átviszi önmagát + az adatblokkot */
    {
      const rm = /<script data-treeai-router="1">([\s\S]*?)<\/script>/.exec(H);
      assert.ok(rm, 'megvan az útvonalválasztó script');
      const scriptSrc = rm[1];
      new Function(scriptSrc);
      let written = ''; let clicked = null;
      const fakeDoc = {
        currentScript: { textContent: scriptSrc, previousElementSibling: { textContent: dm[1] } },
        open() {}, write(s) { written += s; }, close() {}, addEventListener(ev, fn) { if (ev === 'click') clicked = fn; }
      };
      const sb = { document: fakeDoc, window: { scrollTo() {} } };
      vm.runInNewContext(scriptSrc, sb);
      assert.ok(typeof clicked === 'function', 'a router figyeli a kattintásokat');
      let prevented = false;
      clicked({ target: { closest: () => ({ getAttribute: () => 'about.html' }) }, preventDefault() { prevented = true; } });
      assert.ok(prevented && written.includes('<h1>Rólunk</h1>'), 'az about.html linkre kattintva a másik lap töltődik be');
      assert.ok(written.includes('data-treeai-pages="1"') && written.includes('data-treeai-router="1"'), 'a lapváltás után is ott van az adatblokk és a router');
      assert.ok(written.indexOf('</body>') > written.indexOf('<h1>Rólunk</h1>') && written.indexOf('<h1>Rólunk</h1>') > -1, 'a másik lap a saját törzsével töltődik be');
      /* a második lapban újra lefutó router is lapot vált (körben is) */
      const second = /<script data-treeai-router="1">([\s\S]*)<\/script>/.exec(written);
      assert.ok(second, 'a beírt lapban is megtalálható a router');
      let written2 = ''; let clicked2 = null;
      const doc2 = {
        currentScript: { textContent: second[1], previousElementSibling: { textContent: dm[1] } },
        open() {}, write(s) { written2 += s; }, close() {}, addEventListener(ev, fn) { if (ev === 'click') clicked2 = fn; }
      };
      vm.runInNewContext(second[1], { document: doc2, window: { scrollTo() {} } });
      clicked2({ target: { closest: () => ({ getAttribute: () => 'index.html' }) }, preventDefault() {} });
      assert.ok(written2.includes('Kerti napló</h1>'), 'a második lapból vissza lehet lépni a fő lapra');
      written = ''; prevented = false;
      clicked({ target: { closest: () => ({ getAttribute: () => 'https://example.com' }) }, preventDefault() { prevented = true; } });
      assert.ok(!prevented && !written, 'a külső linkre kattintást a router nem nyeli el');
    }
    console.log('OK csomag: css/@import/url(), script, kép, favicon, data URI, külső linkek érintetlenek, több lapos útvonalválasztó működik');

    /* ---------------- 4. darabolás ---------------- */
    const big = 'Árvíztűrő 🌿 tükörfúrógép – ' .repeat(20000);
    const parts = pages.chunkText(big, 650000);
    assert.ok(parts.length >= 2, 'a nagy szöveg több darabra esik (' + parts.length + ')');
    for (const p of parts) assert.ok(Buffer.byteLength(p, 'utf8') <= 650000, 'egy darab sem nagyobb 650 kB-nál');
    assert.strictEqual(pages.joinChunks(parts.map((data, i) => ({ i, data })).reverse()), big, 'a darabok sorrendben összefűzve kiadják az eredetit');
    assert.strictEqual(pages.joinChunks([{ i: 0, data: '' }]), '', 'üres darab kezelése');
    const emojiParts = pages.chunkText('🌿'.repeat(300000), 100000);
    for (const p of emojiParts) assert.ok(Buffer.byteLength(p, 'utf8') <= 100000 && !/[\uD800-\uDBFF]$/.test(p), 'az emoji (pótló pár) nem szakad el a darabhatáron');
    assert.strictEqual(emojiParts.join(''), '🌿'.repeat(300000), 'az emojik sértetlenek');
    console.log('OK darabolás: 650 kB-os darabok, több bájtos karakterek és emojik sértetlenek, összefűzés pontos');

    /* ---------------- 5. közzététel a Firestore utánzat ellen ---------------- */
    const pub = await pages.publishPage(a.id);
    assert.strictEqual(pub.published, true, 'a közzététel után közzétett állapotú');
    assert.strictEqual(pub.version, 1, 'az első közzététel verziója 1');
    assert.strictEqual(pub.url, `https://treeai-app.web.app/pages/${a.id}`, 'a cím /pages/<id> alakú');
    assert.ok(/^anon_/.test(pub.uid || ''), 'a tulajdonos anonim Firebase-uid rögzítve van (' + pub.uid + ')');
    assert.ok(mock.docs().some((d) => d.key === `treeaiPages/${a.id}`), 'létrejött a treeaiPages/<id> dokumentum');
    assert.ok(mock.docs().some((d) => d.key === `treeaiPages/${a.id}/chunks/0`), 'létrejött a 0. darab');
    const remote = await pages.fetchPublished(a.id);
    assert.ok(remote && remote.meta.published === true, 'a Firestore-ból visszaolvasva közzétett');
    assert.strictEqual(remote.meta.uid, pub.uid, 'a dokumentumban ugyanaz a uid van');
    assert.strictEqual(remote.html, bundle.html, 'a visszaolvasott csomag pontosan a közzétett csomag');
    assert.strictEqual(remote.meta.sha, bundle.sha, 'az ellenőrző összeg egyezik');
    assert.ok(remote.meta.size > 0 && remote.chunks >= 1, 'van méret és darabszám');
    console.log('OK közzététel: treeaiPages/<id> + chunks, uid, verzió 1, a visszaolvasott csomag azonos');

    /* ---------------- 6. újraközzététel: verzió nő, a felesleges régi darabok törlődnek ---------------- */
    const bigHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Nagy</title></head><body><p>${'Árvíztűrő tükörfúrógép 🌿 '.repeat(60000)}</p></body></html>`;
    fs.writeFileSync(path.join(dir, 'index.html'), bigHtml);
    const pub2 = await pages.publishPage(a.id);
    assert.strictEqual(pub2.version, 2, 'az újraközzététel növeli a verziót');
    assert.ok(pub2.chunks >= 3, 'a nagy oldal több darabból áll (' + pub2.chunks + ')');
    assert.ok(mock.docs().filter((d) => d.key.startsWith(`treeaiPages/${a.id}/chunks/`)).length === pub2.chunks, 'pontosan a szükséges darabok vannak fent');
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><title>Kicsi</title></head><body><h1>Kicsi</h1></body></html>`);
    const pub3 = await pages.publishPage(a.id);
    assert.strictEqual(pub3.version, 3, 'harmadik közzététel');
    assert.strictEqual(pub3.chunks, 1, 'a kisebb oldalhoz egy darab kell');
    assert.strictEqual(mock.docs().filter((d) => d.key.startsWith(`treeaiPages/${a.id}/chunks/`)).length, 1, 'a régi, felesleges darabok törlődtek');
    const remote3 = await pages.fetchPublished(a.id);
    assert.ok(remote3.html.includes('<h1>Kicsi</h1>') && !remote3.html.includes('Árvíztűrő tükörfúrógép'), 'a betöltő csak az új tartalmat kapja meg');
    assert.ok(mock.docs().find((d) => d.key === `treeaiPages/${a.id}`).fields.published.booleanValue === true, 'a dokumentum közzétett marad');
    console.log('OK újraközzététel: verzió 2 → 3, nagy oldal 3+ darab, kicsinél a felesleges darabok törlődnek');

    /* ---------------- 7. a betöltő oldal (https://treeai-app.web.app/pages/<id>) ---------------- */
    const loaderToken = (await httpJson(`${mockUrl}/v1/accounts:signUp?key=x`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) })).json.idToken;
    const realFetch = async (url, opts) => {
      // a betöltő a firestore.googleapis.com-ot hívja: az utánzat felé irányítjuk (a nyilvános olvasáshoz a teszten token kell)
      const u = String(url).replace('https://firestore.googleapis.com', mockUrl);
      const r = await httpJson(u, { headers: { Authorization: `Bearer ${loaderToken}` } });
      return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.json || {} };
    };
    {
      const L = runLoader({ pathname: `/pages/${a.id}`, fetchImpl: realFetch });
      await waitFor(() => L.frame.srcdoc, 'a betöltő beállítja az iframe tartalmát');
      assert.strictEqual(L.frame.srcdoc, remote3.html, 'az iframe a Firestore-ból összefűzött csomagot kapja');
      assert.strictEqual(L.doc.title, 'Kerti napló – TreeAI WebPages', 'a lap címe az oldal címe');
      assert.strictEqual(L.frame.style.display, 'none', 'a betöltés alatt az iframe még rejtett');
      L.frame.fire('load');
      assert.strictEqual(L.frame.style.display, 'block', 'betöltés után látszik az iframe');
      assert.strictEqual(L.shell.style.display, 'none', 'a töltőképernyő eltűnik');
      const loaderHtml = buildPagesLoader();
      assert.ok(/sandbox="allow-scripts allow-same-origin/.test(loaderHtml), 'az iframe sandboxolt');
      assert.ok(loaderHtml.includes('treeaiPages') && loaderHtml.includes('AIzaSy'), 'a betöltő a treeai-app Firestore-t és a webes kulcsot használja');
    }
    {
      const L = runLoader({ pathname: '/pages/nincs-ilyen-oldal-0000', fetchImpl: realFetch });
      await waitFor(() => /nem található/.test(L.shell.innerHTML), 'nem létező oldal üzenete');
      assert.ok(/nincs közzétett TreeAI oldal/.test(L.shell.innerHTML), 'érthető üzenet a nem létező oldalról');
      assert.ok(!L.frame.srcdoc, 'nem tölt be semmit');
    }
    {
      /* darabokból összefűzés: több darabos oldal */
      fs.writeFileSync(path.join(dir, 'index.html'), bigHtml);
      const pubBig = await pages.publishPage(a.id);
      assert.ok(pubBig.chunks >= 3, 'ismét több darabos');
      const L = runLoader({ pathname: `/pages/${a.id}`, fetchImpl: realFetch });
      await waitFor(() => L.frame.srcdoc, 'több darabos oldal betöltése');
      const expected = (await pages.fetchPublished(a.id)).html;
      assert.strictEqual(L.frame.srcdoc, expected, 'több darabból is pontosan összeáll az oldal');
      assert.ok(L.frame.srcdoc.length > 700000, 'a betöltött oldal valóban nagy (' + L.frame.srcdoc.length + ' karakter)');
    }
    {
      const L = runLoader({ pathname: '/pages/', fetchImpl: realFetch });
      await waitFor(() => /TreeAI WebPages/.test(L.shell.innerHTML), 'azonosító nélküli cím');
      assert.ok(/\/pages\//.test(L.shell.innerHTML), 'az ismertető elmagyarázza a /pages/<id> címformát');
      const L2 = runLoader({ pathname: '/pages/index.html', search: `?id=${a.id}`, fetchImpl: realFetch });
      await waitFor(() => L2.frame.srcdoc, 'a ?id= alak is működik');
      assert.ok(L2.frame.srcdoc.includes('Árvíztűrő'), 'a ?id= paraméterrel is betölt az oldal');
    }
    {
      const L = runLoader({ pathname: `/pages/${a.id}`, fetchImpl: async () => { throw new Error('Failed to fetch'); } });
      await waitFor(() => /Nincs kapcsolat/.test(L.shell.innerHTML), 'hálózati hiba üzenete');
      assert.ok(/Újrapróbálás/.test(L.shell.innerHTML), 'hálózati hibánál van újrapróbálás gomb');
    }
    console.log('OK betöltő oldal: iframe srcdoc, több darabos összefűzés, cím, nem létező oldal, ?id=, hálózati hiba');

    /* ---------------- 8. visszavonás és a betöltő üzenete ---------------- */
    const unp = await pages.unpublishPage(a.id);
    assert.strictEqual(unp.published, false, 'a visszavonás után nem közzétett');
    assert.strictEqual(mock.docs().filter((d) => d.key.startsWith(`treeaiPages/${a.id}/chunks/`)).length, 0, 'a darabok törlődtek');
    assert.strictEqual(mock.docs().find((d) => d.key === `treeaiPages/${a.id}`).fields.published.booleanValue, false, 'a dokumentum published=false');
    {
      const L = runLoader({ pathname: `/pages/${a.id}`, fetchImpl: realFetch });
      await waitFor(() => /nem elérhető/.test(L.shell.innerHTML), 'visszavont oldal üzenete');
      assert.ok(/visszavonta/.test(L.shell.innerHTML), 'a betöltő megmondja, hogy visszavonták');
      assert.ok(!L.frame.srcdoc, 'visszavont oldal nem töltődik be');
    }
    console.log('OK visszavonás: published=false, darabok törölve, a betöltő „nem elérhető” üzenetet ad');

    /* ---------------- 9. szabályhiba és hálózati hiba a közzétételnél ---------------- */
    mock.setFailWrites(true);
    let ruleErr = null;
    try { await pages.publishPage(a.id); } catch (e) { ruleErr = e; }
    mock.setFailWrites(false);
    assert.ok(ruleErr && /Firestore-szabályok/.test(ruleErr.message), 'szabályhibánál érthető magyar üzenet: ' + (ruleErr && ruleErr.message));
    {
      // hálózati hiba: rossz végpont
      pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions: { firestoreBase: 'http://127.0.0.1:1', identityBase: 'http://127.0.0.1:1', tokenBase: 'http://127.0.0.1:1' } });
      let netErr = null;
      try { await pages.publishPage(a.id); } catch (e) { netErr = e; }
      assert.ok(netErr && /internetkapcsolat|Hálózati hiba/.test(netErr.message), 'hálózati hibánál érthető üzenet: ' + (netErr && netErr.message));
      pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions: { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl } });
    }
    console.log('OK hibakezelés: szabályhiba és hálózati hiba érthető magyar üzenettel');

    /* ---------------- 10. törlés ---------------- */
    const rep = await pages.publishPage(a.id);
    assert.strictEqual(rep.published, true, 'újra közzétéve a törlés előtt');
    const del = await pages.deletePage(a.id);
    assert.strictEqual(del.removed, true, 'törölve');
    assert.strictEqual(del.remoteOk, true, 'a közzétett változat is törlődött');
    assert.ok(!mock.docs().some((d) => d.key.startsWith(`treeaiPages/${a.id}`)), 'sem a dokumentum, sem a darabok nem maradtak a Firestore-ban');
    assert.ok(!fs.existsSync(a.dir), 'a helyi munkamappa is törlődött');
    assert.strictEqual(pages.listPages().length, 1, 'csak a második (piszkozat) oldal maradt');
    console.log('OK törlés: helyi mappa, index.json, Firestore dokumentum és darabok is törlődtek');

    /* ---------------- 11. több oldal: a lista állapota ---------------- */
    const st = pages.getState();
    assert.strictEqual(st.siteBase, 'https://treeai-app.web.app', 'a hely alapcíme');
    assert.strictEqual(st.pages.length, 1, 'egy oldal a listában');
    assert.strictEqual(st.pages[0].published, false, 'a piszkozat nem közzétett');
    assert.ok(st.pages[0].dir.startsWith(path.join(paths.dataDir, 'pages')), 'a munkamappa a pages tárban van');
    await pages.publishPage(b.id);
    const st2 = pages.getState();
    assert.strictEqual(st2.pages[0].published, true, 'a közzétett oldal állapota');
    assert.ok(st2.pages[0].url.endsWith('/pages/' + b.id), 'a lista tartalmazza a nyilvános címet');
    console.log('OK lista: állapot (piszkozat/közzétéve), munkamappa, nyilvános cím');

    await mock.stop();
    console.log('OK WebPages önteszt – helyi tár, csomag, darabolás, közzététel, újraközzététel, visszavonás, törlés, betöltő oldal');
    process.exit(0);
  } catch (e) {
    try { await mock.stop(); } catch (_) { /* ignore */ }
    console.error('WebPages önteszt HIBA:', e && e.stack ? e.stack : e);
    process.exit(1);
  }
})();
