'use strict';
/* 0.3.1 – Globális keresés önteszt: üzenetek, jegyzetek, Fájltudás, fájlnevek, ékezet-tűrés, counts, limit. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-search-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const fk = require('../src/main/fileknowledge');
const gs = require('../src/main/globalsearch');

(async () => {
  try {
    config.initPaths(path.join(tmp, 'userData'));
    store.initStore();

    /* ---------- Előkészület: tartalmak ---------- */
    const conv = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Árfolyam kutatás' });
    conv.messages.push({ id: store.uid('msg'), role: 'user', content: 'Nézd meg az euró árfolyamát holnapra', createdAt: store.now() });
    conv.messages.push({ id: store.uid('msg'), role: 'assistant', content: 'Az EUR/HUF árfolyam 395 körül van, részletes táblázattal készültem.', createdAt: store.now() });
    conv.messages.push({ id: store.uid('msg'), role: 'assistant', content: 'Ez a második válasz, említi az árfolyam szót megint.', createdAt: store.now() });
    store.saveConversation(conv);
    const conv2 = store.createConversation({ ownerType: 'agent', ownerId: 'byte', title: 'Recept ötletek' });
    conv2.messages.push({ id: store.uid('msg'), role: 'user', content: 'Írj egy kávé receptet', createdAt: store.now() });
    store.saveConversation(conv2);

    store.createNote({ title: 'Kávé jegyzet', body: 'A kávé főzése: 18 gramm, 250 ml víz, 92 fok.' });
    store.createNote({ title: 'Bevásárlás', body: 'Kávéfilter, kávébab és egy kis tej.' });

    fk.write('cikkek/arfolyam-elemzes.md', 'Az EUR/HUF árfolyam elemzése hosszú távon.');

    const ws = store.workspaceDir('byte');
    fs.mkdirSync(path.join(ws, 'projektek'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'projektek', 'Kave-recept.md'), '# Kávé\n250 ml víz, 18 g kávé', 'utf8');
    fs.mkdirSync(path.join(ws, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'node_modules', 'x', 'kave.js'), '// kávé', 'utf8');

    /* ---------- 1. Üzenetek ---------- */
    let res = gs.search({ query: 'árfolyam' });
    assert.ok(res.ok, 'a keresés sikeres');
    const msgHits = res.results.filter((r) => r.kind === 'message');
    assert.ok(msgHits.length >= 2, 'megtalálja az üzeneteket: ' + msgHits.length);
    assert.ok(res.counts.message >= 2 && res.counts.total === res.results.length, 'counts egyezik: ' + JSON.stringify(res.counts));
    /* Egyforma pontszámnál az időbélyeg dönt (legfrissebb elöl); ha két üzenet ugyanabba a
       milliszekundumba esik, a beszúrási sorrend marad. Ezért a felhasználói üzenetet név
       szerint választjuk ki, nem a lista első elemét vesszük (az üzenetek gyors egymásutánban
       jönnek létre, így a milliszekundum-határ tetszőlegesen közéjük eshet). */
    const first = msgHits.find((h) => h.role === 'user');
    assert.ok(first, 'van találat a felhasználói üzenetre');
    assert.ok(first.id && first.id.includes(':'), 'az üzenet azonosító tartalmazza a beszélgetését is');
    assert.strictEqual(first.conversationId, conv.id);
    assert.ok(first.messageId, 'van messageId (ide ugrik a felület)');
    assert.ok(first.snippet.includes('rfolyam'), 'a részlet a találatot mutatja: ' + first.snippet);
    assert.ok(first.title === 'Árfolyam kutatás' && first.sub.includes('Te'), 'cím és feladó: ' + first.sub);
    assert.ok(first.at, 'van időpont');
    assert.ok(msgHits.some((h) => h.role === 'assistant'), 'az assistant üzeneteket is keresi');

    // A terv üzeneteket nem keresi.
    const c3 = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Terv teszt' });
    c3.messages.push({ id: store.uid('msg'), role: 'plan', content: 'Különleges tervszó a címben', plan: { id: 'p1', title: 'Különleges tervszó', steps: ['a'], status: 'pending' } });
    store.saveConversation(c3);
    res = gs.search({ query: 'Különleges tervszó' });
    assert.strictEqual(res.results.filter((r) => r.kind === 'message').length, 0, 'a terv üzenetek nem kereshetők');

    /* ---------- 2. Jegyzetek (címre és tartalomra is) ---------- */
    res = gs.search({ query: 'kávé' });
    const noteHits = res.results.filter((r) => r.kind === 'note');
    assert.ok(noteHits.length >= 2, 'jegyzetek találata: ' + noteHits.length);
    const byTitle = noteHits.find((h) => h.title === 'Kávé jegyzet');
    assert.ok(byTitle && byTitle.noteId && byTitle.sub.includes('cím'), 'címre találat: ' + JSON.stringify(byTitle));
    assert.ok(noteHits.some((h) => h.title === 'Bevásárlás' && h.sub === 'Jegyzet'), 'tartalomra találat');

    /* ---------- 3. Fájltudás ---------- */
    res = gs.search({ query: 'elemzése' });
    const fkHits = res.results.filter((r) => r.kind === 'fk');
    assert.ok(fkHits.length >= 1, 'Fájltudás találat');
    assert.ok(fkHits[0].path.includes('arfolyam-elemzes.md') && fkHits[0].sub.startsWith('Fájltudás'), 'Fájltudás mezők: ' + JSON.stringify(fkHits[0]));

    /* ---------- 4. Fájlnevek a munkaterületen ---------- */
    res = gs.search({ query: 'Kave-recept' });
    const fileHits = res.results.filter((r) => r.kind === 'file');
    assert.ok(fileHits.length >= 1, 'fájlnév találat');
    assert.strictEqual(fileHits[0].name, 'Kave-recept.md');
    assert.strictEqual(fileHits[0].path, 'projektek/Kave-recept.md');
    assert.strictEqual(fileHits[0].agentId, 'byte');
    assert.ok(fileHits[0].sub.includes('munkaterülete'), 'a fájl alcíme az ügynök munkaterületét jelzi: ' + fileHits[0].sub);

    res = gs.search({ query: 'kave.js' });
    assert.strictEqual(res.results.filter((r) => r.kind === 'file').length, 0, 'a node_modules ki van hagyva');

    /* ---------- 5. Ékezet-tűrés ---------- */
    res = gs.search({ query: 'kave' });
    assert.ok(res.results.some((r) => r.kind === 'note'), '„kave” találja a „kávé” jegyzetet');
    assert.ok(res.results.some((r) => r.kind === 'message' && r.conversationId === conv2.id), '„kave” találja a „kávé” üzenetet');
    assert.ok(res.results.some((r) => r.kind === 'file'), '„kave” találja a „Kave-recept.md” fájlt');
    assert.ok(gs.findIndexIn('Árfolyam', 'arfolyam') === 0, 'findIndexIn ékezet-tűrő');
    assert.strictEqual(gs.findIndexIn('semmi', 'xyz'), -1);
    assert.ok(gs.snippetAround('Kezdet ' + 'a'.repeat(100) + ' találat ' + 'b'.repeat(100) + ' vége', 'találat', 10).includes('találat'), 'a részlet a találat körül vág');

    /* ---------- 6. Szűrők, limit, rendezés, üres keresés ---------- */
    res = gs.search({ query: 'kávé', kinds: ['note'] });
    assert.ok(res.results.length > 0 && res.results.every((r) => r.kind === 'note'), 'kinds szűrő');
    assert.strictEqual(res.counts.message, 0, 'a kizárt típusok száma 0');

    res = gs.search({ query: 'kávé', limit: 1 });
    assert.strictEqual(res.results.length, 1, 'limit 1');
    assert.ok(res.counts.total >= 3, 'a counts a szűrés előtti összeset mutatja');

    res = gs.search({ query: 'kávé' });
    const order = { message: 0, note: 1, fk: 2, file: 3, studio: 4 };
    for (let i = 1; i < res.results.length; i++) {
      const a = res.results[i - 1]; const b = res.results[i];
      assert.ok(order[a.kind] < order[b.kind] || (order[a.kind] === order[b.kind] && (a.score > b.score || (a.score === b.score && String(a.at || '') >= String(b.at || '')))), 'a találatok sorrendje: típus → pont → idő');
    }

    res = gs.search({ query: '' });
    assert.ok(res.ok && res.results.length === 0 && res.counts.total === 0, 'üres keresésre üres találat');
    res = gs.search({ query: 'eznincssehol12345' });
    assert.strictEqual(res.counts.total, 0, 'nincs találat');
    assert.ok(Array.isArray(res.results) && res.results.length === 0);

    /* ---------- 0.4.5: a stúdiók projektjei is kereshetők ---------- */
    const studios = require('../src/main/studios');
    const games = require('../src/main/games');
    const pages = require('../src/main/pages');
    const dataDir = path.join(tmp, 'userData');
    studios.init({ dataDir });
    games.init({ dataDir });
    pages.init({ dataDir });
    studios.create('docs', { title: 'Kávé dokumentum' });
    studios.create('slides', { title: 'Kávé diasor' });
    games.createGame({ title: 'Kávé játék', description: 'Főzz kávét' });
    pages.createPage({ title: 'Kávé weboldal', description: 'Kávézó nyitvatartás' });
    res = gs.search({ query: 'kávé' });
    const stHits = res.results.filter((r) => r.kind === 'studio');
    const stTypes = stHits.map((h) => h.studio);
    for (const want of ['doc', 'slide', 'game', 'page']) assert.ok(stTypes.includes(want), 'stúdió-találat: ' + want + ' (' + stTypes.join(',') + ')');
    assert.ok(res.counts.studio >= 4, 'counts.studio: ' + res.counts.studio);
    assert.ok(stHits.every((h) => h.itemId && h.title && h.sub), 'a stúdió-találatnak van azonosítója, címe és csoportja');
    assert.ok(stHits.some((h) => h.title.includes('Kávé')), 'a cím megjelenik');
    res = gs.search({ query: 'kávé', kinds: ['studio'] });
    assert.ok(res.results.length > 0 && res.results.every((r) => r.kind === 'studio'), 'kinds: studio szűrő');
    assert.strictEqual(res.counts.message, 0, 'stúdió-szűrőnél nincs üzenet');
    // Leírás szerinti találat (nem csak cím).
    res = gs.search({ query: 'nyitvatartás', kinds: ['studio'] });
    assert.ok(res.results.some((r) => r.studio === 'page' && /nyitvatart/i.test(r.snippet)), 'a leírásban is keres');
    // Nagy limit ne törje el.
    res = gs.search({ query: 'kávé', limit: 9999 });
    assert.ok(res.results.length <= 80, 'a limit legfeljebb 80');

    console.log('OK – Globális keresés önteszt: üzenet, jegyzet, Fájltudás, fájlnév, stúdiók, ékezet-tűrés, counts, limit.');
  } catch (err) {
    console.error('Globális keresés önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
