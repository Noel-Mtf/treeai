'use strict';
/* TreeAI 0.5.1 – „a szinkronkör maradéka” önteszt.
 * A laptop valódi moduljai (projects, pages, games, treed, apps, editor, fileopen, undo, stats, shopstore, mcp)
 * és egy szimulált telefon (Android) ugyanazon a szimulált felhőn át:
 *   projektek, WebPages / Játékok / TreeD / TreeApps, MCP OAuth-állapot, megnyitott fájlok,
 *   szerkesztő-dokumentumok, visszavonás-napló, statisztika, bevásárlási profil.
 * Ellenőrzi: kétirányú szinkron, frissebb nyer, azonos időnél a laptop +1 ms, törlés (tombstone),
 * eszközönkénti adatok nem írják felül egymást, a titkok a felhőben csak titkosítva vannak,
 * változatlan futásnál 0 írás, rossz kód → hiba. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const engine = require('../src/main/moredata-sync');
const notesSync = require('../src/main/notes-sync');
const CODE = 'szinkron-titkos-kód-051';
const AT = Date.now() + 60000;
const iso = (ms) => new Date(ms).toISOString();
/* ---------------------------- szimulált felhő ---------------------------- */
function makeCloud() {
  const docs = new Map(); let tick = 0; const writes = [];
  return {
    docs, writes,
    async listPath() { return [...docs.values()].map((d) => ({ ...d })); },
    async patchDoc(p, id, fields, precondition) {
      const cur = docs.get(id);
      if (precondition && precondition.updateTime && (!cur || cur._updateTime !== precondition.updateTime)) { const e = new Error('megváltozott'); e.relayReason = 'conflict'; throw e; }
      if (precondition && precondition.exists === false && cur) { const e = new Error('már létezik'); e.relayReason = 'conflict'; throw e; }
      docs.set(id, { ...fields, _id: id, _updateTime: 'T' + (++tick) });
      writes.push({ id, fields, precondition: precondition || null });
    }
  };
}
/* ------------------------- szimulált telefon (Android) ------------------------- */
/* Ugyanaz az adapter-interfész, mint a laptopon: eszközönkénti típusoknál a saját rekordok
 * a saját tárolóba, a másik eszközé a „más eszközről” tárolóba kerülnek. */
function makePhone(cloud) {
  const d = { device: 'android', own: new Map(), foreign: new Map(), single: new Map(), state: {}, writes: 0 };
  const k = (item, id) => item + '/' + id;
  const rows = (item, map) => [...map.entries()].filter(([key]) => key.startsWith(item + '/')).map(([, r]) => ({ id: r.id, updatedAt: r.updatedAt, data: { ...r.data }, device: r.device }));
  const rec = (id, shared) => ({
    id, title: id, kind: 'records',
    list: () => (shared ? rows(id, d.own) : [...rows(id, d.own), ...rows(id, d.foreign)]),
    apply: (incoming, dev) => {
      if (!incoming || incoming.id == null || incoming.id === '') return false;
      const data = { ...incoming }; delete data.id; delete data.updatedAt;
      const other = !shared && dev && dev !== d.device;
      (other ? d.foreign : d.own).set(k(id, incoming.id), { id: String(incoming.id), updatedAt: Number(incoming.updatedAt) || 0, data, device: other ? String(dev) : d.device });
      return true;
    },
    remove: (rid) => (d.foreign.delete(k(id, rid)) || d.own.delete(k(id, rid)))
  });
  const adapters = [
    rec('projects', false), rec('pages', true), rec('games', true), rec('treed', true), rec('apps', true),
    rec('editordocs', false), rec('openfiles', false), rec('undolog', false), rec('stats', false), rec('mcpauth', true),
    {
      id: 'shop', title: 'Bevásárlási profil', kind: 'single',
      get: () => d.single.get('shop') || null,
      apply: (data, updatedAt) => { d.single.set('shop', { updatedAt, data: { ...data } }); return true; }
    }
  ];
  d.adapters = adapters;
  d.sync = async (extra = {}) => {
    const res = await engine.syncWith({
      client: cloud, code: extra.code === undefined ? CODE : extra.code, state: d.state, adapters,
      device: d.device, nowMs: extra.nowMs, enabled: extra.enabled || null
    });
    d.writes += res.pushed || 0;
    return res;
  };
  return d;
}
(async () => {
  try {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-datasync2-'));
    process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
    const config = require('../src/main/config');
    config.initPaths(path.join(tmp, 'userData'));
    const store = require('../src/main/store');
    store.initStore();
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const emit = () => {};
    const team = require('../src/main/team'); const scheduler = require('../src/main/scheduler');
    const watchers = require('../src/main/watchers'); const macros = require('../src/main/macros');
    const kb = require('../src/main/kb'); const channels = require('../src/main/channels'); const jobs = require('../src/main/jobs');
    team.init({ dataDir, emit, store }); scheduler.init({ dataDir, emit, store, timers: false });
    watchers.init({ dataDir, emit, store }); macros.init({ dataDir, emit, store });
    kb.initKb({ dataDir, store }); channels.init({ dataDir, emit, store });
    jobs.init({ dataDir, emit, store, runner: { startTurn: () => ({ ok: false, error: 'teszt' }) } });
    const vault = require('../src/main/vault'); vault.initVault();
    const notesSyncMod = require('../src/main/notes-sync');
    notesSyncMod.init({ store, vault, dataDir, emit, relayOptions: {} });
    vault.setBlob('notes_sync_code', CODE);
    const projects = require('../src/main/projects'); projects.init({ dataDir, emit, store });
    const pages = require('../src/main/pages'); pages.init({ dataDir, emit, relayOptions: {} });
    const games = require('../src/main/games'); games.init({ dataDir, emit, relayOptions: {} });
    const treed = require('../src/main/treed'); treed.init({ dataDir, emit, relayOptions: {} });
    const apps = require('../src/main/apps'); apps.init({ dataDir, emit, relayOptions: {} });
    const editor = require('../src/main/editor');
    const fileopen = require('../src/main/fileopen'); fileopen.init({ emit });
    const undo = require('../src/main/undo'); undo.init({ dataDir, emit });
    const mcp = require('../src/main/mcp'); mcp.init({ dataDir, emit, seedDefaults: false, autoConnect: false });
    const shopstore = require('../src/main/shopstore');
    const moredata = require('../src/main/moredata'); moredata.init({ store, dataDir, emit, relayOptions: {} });
    const byId = Object.fromEntries(moredata.ADAPTERS.map((a) => [a.id, a]));
    const rows = (id) => byId[id].list();
    const cloud = makeCloud();
    const desk = { state: {}, writes: 0 };
    const deskSync = async (extra = {}) => {
      const res = await engine.syncWith({ client: cloud, code: extra.code === undefined ? CODE : extra.code, state: desk.state, adapters: moredata.ADAPTERS, device: moredata.DEVICE, nowMs: extra.nowMs });
      desk.writes += res.pushed || 0;
      return res;
    };
    const phone = makePhone(cloud);

    /* ================= 1) a laptop adatai minden új típusban ================= */
    const projDir = path.join(tmp, 'kert-projekt'); fs.mkdirSync(projDir, { recursive: true });
    const pj = projects.add(projDir, { name: 'Kert projekt' });
    assert.ok(pj && pj.ok, 'a projekt létrejött');
    const pg = pages.createPage({ title: 'Kertinapló', description: 'próba oldal', html: '<h1>Kert</h1>' });
    const gm = games.createGame({ title: 'Űrlabirintus', template: 'urlovok' });
    let tr = null; try { tr = treed.createTreed({ title: 'Váza', template: 'vaza' }); } catch (_) { tr = null; }
    if (!tr) { treed.syncPut({ id: 'treed_teszt', title: 'Váza', type: 'model', built: true, updatedAt: AT }); tr = { id: 'treed_teszt' }; }
    const ap = apps.createApp({ name: 'Jegyzet app' });
    const edFile = path.join(tmp, 'jegyzet.md'); fs.writeFileSync(edFile, '# Cím\n\nSzöveg\n', 'utf8');
    const edDoc = editor.open(edFile).doc;
    editor.setContent(edDoc.id, '# Cím\n\nMódosított szöveg\n');
    const imgFile = path.join(tmp, 'kep.png');
    fs.writeFileSync(imgFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const foRes = await fileopen.openPath(imgFile);
    assert.ok(foRes && foRes.ok && foRes.doc && foRes.doc.id, 'a fájl megnyílt a fájlmegnyitóban');
    const foDoc = foRes.doc;
    undo.snapshotFile({ abs: edFile, tool: 'write_file', label: 'Szöveg módosítása' });
    const agent = store.createAgent({ kind: 'byte', name: 'Teszt Byte', emoji: '🧪', tagline: 'próba', systemPrompt: 'Légy pontos.' });
    const conv = store.createConversation({ ownerType: 'agent', ownerId: agent.id, title: 'Próba beszélgetés' });
    conv.messages.push({ id: 'm1', role: 'user', content: 'Szia!', at: new Date().toISOString() });
    conv.messages.push({ id: 'm2', role: 'assistant', content: 'Szia, miben segíthetek?', at: new Date().toISOString() });
    store.saveConversation(conv);
    const addr = vault.addSecret({ label: 'Szállítási cím', kind: 'address', fields: { fullName: 'Noel Teszt', postalCode: '1052', city: 'Budapest', street: 'Fő utca 1.', phone: '+3612345678', email: 'noel@example.com' } });
    const card = vault.addSecret({ label: 'Bankkártya', kind: 'card', fields: { cardNumber: '4242 4242 4242 4242', cardName: 'NOEL TESZT', expiry: '12/29', cvc: '123' } });
    shopstore.save({ addressId: addr.id, cardId: card.id, updatedAt: iso(AT + 5000) });
    assert.strictEqual(shopstore.exportData().card.cardNumber, '4242 4242 4242 4242');
    mcp.oauthManager().setEntry('gmail', {
      meta: { issuer: 'https://accounts.google.com', token_endpoint: 'https://oauth2.googleapis.com/token' },
      clientId: 'cid-123', clientSecret: 'CLIENTSECRET-999',
      token: { access_token: 'TOKEN-TITOK-123', refresh_token: 'REFRESH-TITOK-456', token_type: 'Bearer', expires_at: AT + 3600000, obtained_at: iso(AT) }
    });
    assert.ok(rows('projects').some((r) => r.id === pj.project.id && r.data.name === 'Kert projekt' && r.data.device === 'desktop'), 'a projekt a szinkronlistában');
    assert.ok(rows('projects').some((r) => r.data.active === true), 'az aktív projekt jelölve');
    assert.ok(rows('pages').some((r) => r.id === pg.id && r.data.title === 'Kertinapló'), 'a WebPages oldal a listában');
    assert.ok(rows('games').some((r) => r.id === gm.id && r.data.title === 'Űrlabirintus'), 'a játék a listában');
    assert.ok(rows('treed').some((r) => r.id === tr.id), 'a TreeD munka a listában');
    assert.ok(rows('apps').some((r) => r.id === ap.id), 'a TreeApps app a listában');
    const edRow = rows('editordocs').find((r) => r.id === edDoc.id);
    assert.ok(edRow && /Módosított szöveg/.test(edRow.data.content) && edRow.updatedAt > 0, 'a szerkesztő-dokumentum tartalma és időbélyege');
    const foRow = rows('openfiles').find((r) => r.id === foDoc.id);
    assert.ok(foRow && foRow.data.name === 'kep.png' && foRow.data.ext === '.png' && foRow.data.kind === 'image' && !('path' in foRow.data), 'a megnyitott fájl neve megy, az útvonala nem');
    const unRow = rows('undolog').find((r) => r.data.name === 'jegyzet.md');
    assert.ok(unRow && unRow.data.label === 'Szöveg módosítása' && !('path' in unRow.data), 'a visszavonás-napló bejegyzése névvel, útvonal nélkül');
    const stRow = rows('stats').find((r) => r.id === 'desktop');
    assert.ok(stRow && stRow.data.device === 'desktop' && stRow.data.messages.total >= 2, 'a statisztika saját rekordja');
    assert.ok(stRow.updatedAt > 0 && stRow.data.at, 'a statisztikának van időbélyege');
    const shopRow = byId.shop.get();
    assert.ok(shopRow && shopRow.updatedAt === AT + 5000 && shopRow.data.address.city === 'Budapest', 'a bevásárlási profil a szinkronban');
    assert.ok(rows('mcpauth').some((r) => r.id === 'gmail' && r.data.token.access_token === 'TOKEN-TITOK-123' && r.updatedAt > 0), 'az MCP OAuth-bejegyzés a listában');
    /* a tárolóban a kártyaszám titkosítva van (a vault titkosított blobot ír) */
    const vaultRaw = fs.readFileSync(config.getPaths().files.vault, 'utf8');
    assert.ok(!vaultRaw.includes('4242 4242 4242 4242'), 'a kártyaszám a tárolóban sem nyílt szövegként van');

    /* ================= 2) laptop feltölt → telefon letölt ================= */
    let res = await deskSync();
    assert.strictEqual(res.ok, true, 'a laptop szinkronja sikerült: ' + res.error);
    assert.ok(res.pushed >= 10, 'a laptop feltöltötte az új típusokat (' + res.pushed + ')');
    res = await phone.sync();
    assert.strictEqual(res.ok, true, 'a telefon szinkronja sikerült: ' + res.error);
    assert.ok(res.pulled >= 8, 'a telefon letöltötte az új típusokat (' + res.pulled + ')');
    const pRows = (id) => phone.adapters.find((a) => a.id === id).list();
    assert.ok(pRows('pages').some((r) => r.data.title === 'Kertinapló'), 'a telefonon megjelenik a WebPages oldal');
    assert.ok(pRows('games').some((r) => r.data.title === 'Űrlabirintus'), 'a telefonon megjelenik a játék');
    assert.ok(pRows('apps').some((r) => r.id === ap.id), 'a telefonon megjelenik a TreeApps app');
    assert.ok(pRows('projects').some((r) => r.id === pj.project.id && r.device === 'desktop'), 'a laptop projektje a telefonon „más eszköz” jelöléssel');
    assert.ok(!phone.own.has('projects/' + pj.project.id), 'a laptop projektje nem lesz a telefon saját projektje');
    assert.ok(pRows('openfiles').some((r) => r.data.name === 'kep.png'), 'a telefonon látszik a laptopon megnyitott fájl');
    assert.ok(pRows('stats').some((r) => r.id === 'desktop' && r.device === 'desktop'), 'a telefonon látszik a laptop statisztikája');
    assert.ok(pRows('editordocs').some((r) => r.id === edDoc.id), 'a telefonon látszik a laptop szerkesztő-dokumentuma');
    assert.ok(pRows('undolog').some((r) => r.data.label === 'Szöveg módosítása'), 'a telefonon látszik a laptop visszavonás-naplója');
    const pShop = phone.single.get('shop');
    assert.ok(pShop && pShop.data.card.cardNumber === '4242 4242 4242 4242' && pShop.data.address.city === 'Budapest', 'a telefon megkapta a bevásárlási profilt');
    const pGmail = pRows('mcpauth').find((r) => r.id === 'gmail');
    assert.ok(pGmail && pGmail.data.token.access_token === 'TOKEN-TITOK-123', 'a telefon megkapta az MCP tokent');

    /* ================= 3) a felhő csak a titkosított ct-t látja ================= */
    const cloudText = JSON.stringify([...cloud.docs.values()]);
    for (const secret of ['4242 4242 4242 4242', 'NOEL TESZT', 'TOKEN-TITOK-123', 'REFRESH-TITOK-456', 'CLIENTSECRET-999', 'Fő utca 1.', '+3612345678']) {
      assert.ok(!cloudText.includes(secret), 'a felhő nem tartalmazza nyíltan: ' + secret);
    }
    assert.ok(cloud.docs.has('shop') && cloud.docs.get('shop').encVersion === 2 && typeof cloud.docs.get('shop').ct === 'string', 'a bevásárlási profil titkosított dokumentumként ment fel');
    assert.ok(cloud.docs.has('mcpauth__gmail') && cloud.docs.get('mcpauth__gmail').encVersion === 2, 'az MCP token titkosított dokumentumként ment fel');
    assert.strictEqual(cloud.docs.get('mcpauth__gmail').device, 'desktop');
    /* a szoba ugyanaz, mint a jegyzeteké (nincs új gyűjtemény) */
    assert.ok([...cloud.docs.keys()].every((id) => /^(agents|team|groups|collab|schedules|watchers|macros|tasks|knowledge|prompts|channels|mcpauth|projects|pages|games|treed|apps|editordocs|openfiles|undolog|stats|shop|prefs)(__|$)/.test(id)), 'minden dokumentum a meglévő típusok egyike');

    /* ================= 4) változatlan adatoknál 0 írás ================= */
    let before = cloud.writes.length;
    res = await deskSync(); assert.strictEqual(res.pushed, 0, 'a laptop nem ír feleslegesen (' + res.pushed + ')');
    res = await phone.sync(); assert.strictEqual(res.pushed, 0, 'a telefon nem ír feleslegesen (' + res.pushed + ')');
    res = await deskSync(); assert.strictEqual(res.pushed, 0);
    assert.strictEqual(cloud.writes.length, before, 'változatlan állapotban egyik eszköz sem ír a felhőbe');

    /* ================= 5) a telefon projektje → a laptop „más eszköz” listája ================= */
    phone.own.set('projects/phone_p1', { id: 'phone_p1', updatedAt: AT + 10, data: { name: 'Telefonos projekt', path: '/storage/emulated/0/TreeAI/proj', active: true, device: 'android', addedAt: iso(AT) } });
    res = await phone.sync(); assert.strictEqual(res.pushed, 1, 'a telefon feltölti a saját projektjét');
    res = await deskSync(); assert.strictEqual(res.ok, true);
    const foreignProjects = moredata.foreignAll().projects || [];
    assert.ok(foreignProjects.some((r) => r.id === 'phone_p1' && r.data.name === 'Telefonos projekt'), 'a telefon projektje a laptop „más eszközről” tárolójába kerül');
    assert.ok(!projects.list().some((p) => p.name === 'Telefonos projekt'), 'a laptop helyi projektlistája nem változik');
    assert.strictEqual(projects.list().length, 1, 'a laptopnak egy saját projektje maradt');
    assert.ok(rows('projects').some((r) => r.id === 'phone_p1'), 'a telefon projektje a laptop szinkronlistájában is látszik');

    /* ================= 6) WebPages ütközés: frissebb nyer, azonos időnél a laptop +1 ms ================= */
    /* a telefon módosítja az oldalt AT+10-kor, feltölti */
    const pPage = phone.own.get('pages/' + pg.id);
    pPage.data = { ...pPage.data, title: 'Telefonos cím' }; pPage.updatedAt = AT + 10;
    res = await phone.sync(); assert.strictEqual(res.pushed, 1);
    /* a laptop ugyanakkor módosítja ugyanazt az oldalt */
    pages.syncPut({ id: pg.id, title: 'Laptopos cím', updatedAt: AT + 10 });
    res = await deskSync();
    assert.strictEqual(res.pushed, 1, 'ütközésnél a laptop a sajátját írja felül (+1 ms)');
    assert.strictEqual(cloud.docs.get('pages__' + pg.id).updatedAt, AT + 11, 'a laptop verziója +1 ms-mal frissebb lett');
    res = await phone.sync();
    assert.strictEqual(res.pulled, 1, 'a telefon átveszi a laptop verzióját');
    assert.strictEqual(phone.own.get('pages/' + pg.id).data.title, 'Laptopos cím', 'a telefonon a laptop címe látszik');
    /* frissebb telefonos módosítás nyer */
    const pPage2 = phone.own.get('pages/' + pg.id);
    pPage2.data = { ...pPage2.data, title: 'Telefonos újabb' }; pPage2.updatedAt = AT + 100;
    await phone.sync();
    res = await deskSync(); assert.strictEqual(res.pulled, 1);
    assert.strictEqual(pages.listPages().find((p) => p.id === pg.id).title, 'Telefonos újabb', 'a frissebb telefonos módosítás nyer a laptopon');

    /* ================= 7) törlés (tombstone) ================= */
    assert.ok(pages.syncDel(pg.id), 'az oldal törölve a laptopon');
    res = await deskSync(); assert.strictEqual(res.pushed, 1, 'a laptop törlés-jelölőt tölt fel');
    assert.strictEqual(cloud.docs.get('pages__' + pg.id).deleted, true, 'a felhőben törölt jelölő van');
    res = await phone.sync(); assert.strictEqual(res.removed, 1, 'a telefon törli az oldalt');
    assert.ok(!phone.own.has('pages/' + pg.id), 'a telefonon az oldal eltűnt');
    before = cloud.writes.length;
    res = await deskSync(); assert.strictEqual(res.pushed, 0);
    res = await phone.sync(); assert.strictEqual(res.pushed, 0);
    assert.strictEqual(cloud.writes.length, before, 'a törlés után nincs további írás');

    /* ================= 8) bevásárlási profil: a telefon módosít → a laptop titkos tárolója ================= */
    const pShop2 = phone.single.get('shop');
    pShop2.data = { ...pShop2.data, address: { ...pShop2.data.address, city: 'Szeged', street: 'Kárász utca 9.' } };
    pShop2.updatedAt = AT + 5200;
    res = await phone.sync(); assert.strictEqual(res.pushed, 1);
    res = await deskSync(); assert.ok(res.pulled >= 1, 'a laptop átveszi a telefon bevásárlási profilját');
    const imported = shopstore.exportData();
    assert.strictEqual(imported.address.city, 'Szeged', 'a cím frissült a laptopon');
    assert.strictEqual(imported.address.street, 'Kárász utca 9.');
    assert.strictEqual(imported.card.cardNumber, '4242 4242 4242 4242', 'a kártya megmaradt');
    assert.strictEqual(shopstore.profile().updatedAt, iso(AT + 5200), 'a profil időbélyege a telefoné');
    assert.strictEqual(vault.listSecrets().length, 2, 'a régi titok törlődött, nem szaporodnak a titkok');
    assert.ok(!JSON.stringify(shopstore.exportData()).includes('undefined'), 'nincs hiányzó mező a profilban');
    /* a kártya törlése a telefonon → a laptopon is törlődik */
    phone.single.get('shop').data = { address: imported.address, card: null };
    phone.single.get('shop').updatedAt = AT + 5300;
    await phone.sync();
    res = await deskSync(); assert.ok(res.pulled >= 1);
    assert.strictEqual(shopstore.exportData().card, null, 'a törölt kártya a laptopon is eltűnik');
    assert.strictEqual(vault.listSecrets().length, 1, 'csak a cím maradt');

    /* ================= 9) MCP OAuth: új bejegyzés, eltávolítás, frissebb token védelme ================= */
    mcp.oauthImport('drive', { meta: { issuer: 'https://accounts.google.com' }, token: { access_token: 'DRIVE-TOKEN-1', expires_at: AT + 7200000, obtained_at: iso(AT) } }, AT + 400);
    await deskSync();
    res = await phone.sync();
    assert.ok(phone.own.has('mcpauth/drive') && phone.own.get('mcpauth/drive').data.token.access_token === 'DRIVE-TOKEN-1', 'a telefon megkapta az új MCP bejegyzést');
    /* a telefon eltávolítja a Gmail-t → a laptop is */
    phone.own.delete('mcpauth/gmail');
    res = await phone.sync(); assert.ok(res.pushed >= 1);
    res = await deskSync(); assert.ok(res.removed >= 1, 'a laptop törli az eltávolított MCP bejegyzést');
    assert.strictEqual(mcp.oauthManager().getEntry('gmail'), null, 'a gmail bejegyzés eltűnt a laptopról');
    assert.ok(!cloud.docs.get('mcpauth__gmail') || cloud.docs.get('mcpauth__gmail').deleted === true, 'a felhőben törölt jelölő van');
    /* frissebb token védelme: egy régi token nem írja felül a helyit */
    const cfg = mcp.exportConfig();
    cfg.servers = [];
    cfg.secrets = { drive: { meta: { issuer: 'https://accounts.google.com' }, token: { access_token: 'REGI-TOKEN', expires_at: AT, obtained_at: iso(AT) } } };
    mcp.importConfig(cfg);
    assert.strictEqual(mcp.oauthManager().getEntry('drive').token.access_token, 'DRIVE-TOKEN-1', 'a régi token nem írja felül a frissebbet');
    cfg.secrets = { drive: { meta: { issuer: 'https://accounts.google.com' }, token: { access_token: 'DRIVE-TOKEN-2', expires_at: AT + 99000000, obtained_at: iso(AT + 500) } } };
    mcp.importConfig(cfg);
    assert.strictEqual(mcp.oauthManager().getEntry('drive').token.access_token, 'DRIVE-TOKEN-2', 'a frissebb token átveszi a helyét');
    /* bejegyzés nélküli (token nélküli) régi bejegyzés nem törli a tokent */
    cfg.secrets = { drive: { meta: { issuer: 'https://accounts.google.com' } } };
    mcp.importConfig(cfg);
    assert.strictEqual(mcp.oauthManager().getEntry('drive').token.access_token, 'DRIVE-TOKEN-2', 'a token nélküli bejegyzés nem törli a tokent');
    await deskSync(); await phone.sync(); await deskSync();

    /* ================= 10) eszközönkénti adatok: a telefon saját statisztikája, fájljai ================= */
    const deskStatsBefore = JSON.stringify(rows('stats').find((r) => r.id === 'desktop'));
    phone.own.set('stats/android', { id: 'android', updatedAt: AT + 600, data: { device: 'android', agents: { total: 2, bit: 1, byte: 1 }, conversations: 3, messages: { total: 7, user: 4, assistant: 3, tool: 0 }, toolCalls: 1, tokens: { prompt: 100, completion: 50, total: 150 }, daily: [], cost: { month: '2027-01', spentUsd: 0.01, byMonth: [] }, at: iso(AT + 600) } });
    phone.own.set('openfiles/p1', { id: 'p1', updatedAt: AT + 600, data: { device: 'android', name: 'telefonos_kep.png', ext: 'png', kind: 'image', size: 1234, path: '/storage/emulated/0/DCIM/telefonos_kep.png' } });
    phone.own.set('undolog/u1', { id: 'u1', updatedAt: AT + 600, data: { device: 'android', name: 'sorok.txt', kind: 'file', tool: 'write_file', label: 'Telefonos módosítás', reverted: false, size: 10, path: '/storage/emulated/0/treeai/sorok.txt' } });
    phone.own.set('editordocs/d1', { id: 'd1', updatedAt: AT + 600, data: { device: 'android', name: 'telefonos.md', content: '# Telefon', lang: 'markdown' } });
    res = await phone.sync(); assert.ok(res.pushed >= 4, 'a telefon feltölti a saját eszközös adatait');
    res = await deskSync(); assert.ok(res.ok);
    const fStats = moredata.foreignList('stats').find((r) => r.id === 'android');
    assert.ok(fStats && fStats.data.device === 'android' && fStats.data.messages.total === 7, 'a telefon statisztikája a laptop „más eszköz” listájában');
    assert.strictEqual(JSON.stringify(rows('stats').find((r) => r.id === 'desktop')), deskStatsBefore, 'a laptop saját statisztikáját nem írja felül a telefoné');
    const fOpen = moredata.foreignList('openfiles').find((r) => r.id === 'p1');
    assert.ok(fOpen && fOpen.data.name === 'telefonos_kep.png', 'a telefon fájlja a megjelenítendő névvel a „más eszköz” listában');
    assert.ok(!fileopen.list().some((d) => d.name === 'telefonos_kep.png'), 'a telefon fájlja nem kerül a laptop megnyitott fájljai közé');
    const fUndo = moredata.foreignList('undolog').find((r) => r.id === 'u1');
    assert.ok(fUndo && fUndo.data.label === 'Telefonos módosítás' && fUndo.data.name === 'sorok.txt', 'a telefon visszavonás-bejegyzése névvel a „más eszköz” listában');
    const fEd = moredata.foreignList('editordocs').find((r) => r.id === 'd1');
    assert.ok(fEd && fEd.data.name === 'telefonos.md', 'a telefon szerkesztő-dokumentuma a „más eszköz” listában');
    assert.ok(!editor.list().some((d) => d.name === 'telefonos.md'), 'a telefon dokumentuma nem lesz a laptop szerkesztőjének dokumentuma');
    assert.ok(!projects.list().some((p) => p.id === 'phone_p1'), 'a telefon projektje nem lesz a laptop projektje');
    /* a telefon a laptop statisztikáját nem írja felül a sajátjával */
    assert.strictEqual(phone.own.get('stats/android').data.messages.total, 7);
    assert.ok(phone.foreign.has('stats/desktop'), 'a telefonon a laptop statisztikája külön (más eszköz) van');
    /* a telefon saját statisztikája frissül → a laptop „más eszköz” értéke követi */
    phone.own.get('stats/android').data = { ...phone.own.get('stats/android').data, messages: { total: 9, user: 5, assistant: 4, tool: 0 } };
    phone.own.get('stats/android').updatedAt = AT + 700;
    await phone.sync(); await deskSync();
    assert.strictEqual(moredata.foreignList('stats').find((r) => r.id === 'android').data.messages.total, 9, 'a laptop követi a telefon friss statisztikáját');
    /* a telefon törli a saját fájlját → a laptop „más eszköz” listájából is eltűnik */
    phone.own.delete('openfiles/p1');
    await phone.sync(); res = await deskSync();
    assert.ok(!moredata.foreignList('openfiles').some((r) => r.id === 'p1'), 'a telefonról törölt fájl eltűnik a laptop „más eszköz” listájából');
    assert.strictEqual(cloud.docs.get('openfiles__p1').deleted, true, 'a törlés-jelölő a felhőben van');

    /* ================= 11) rossz kód → hiba, 0 írás ================= */
    before = cloud.writes.length;
    const badPhone = makePhone(cloud);
    badPhone.own.set('pages/x1', { id: 'x1', updatedAt: AT + 800, data: { title: 'Idegen', device: 'android' } });
    res = await badPhone.sync({ code: 'teljesen-más-kulcs-051' });
    assert.strictEqual(res.ok, false, 'rossz kóddal nem sikerül a szinkron');
    assert.ok(/nem fejthető|hiba/i.test(res.error || ''), 'érthető hibaüzenet: ' + res.error);
    assert.strictEqual(res.pushed, 0);
    assert.strictEqual(cloud.writes.length, before, 'rossz kóddal semmi sem íródik a felhőbe');
    res = await badPhone.sync({ code: '' });
    assert.strictEqual(res.ok, false); assert.ok(/szinkronkód/i.test(res.error || ''));
    /* a felhő érintetlen */
    assert.ok(cloud.docs.get('shop') && cloud.docs.get('shop').deleted !== true, 'a felhő tartalma megmaradt');

    /* ================= 12) a „más eszközről” tároló a lemezen is megvan ================= */
    assert.ok(fs.existsSync(path.join(dataDir, moredata.FOREIGN_FILE)), 'a más eszközről származó adatok fájlja létrejött');
    const foreignRaw = JSON.parse(fs.readFileSync(path.join(dataDir, moredata.FOREIGN_FILE), 'utf8'));
    assert.ok(foreignRaw.items && foreignRaw.items.projects && foreignRaw.items.projects.phone_p1, 'a telefon projektje a fájlban is benne van');
    assert.strictEqual(moredata.DEVICE, 'desktop');
    assert.ok(fs.existsSync(path.join(dataDir, moredata.STAMP_FILE)), 'a statisztika időbélyeg-fájlja létrejött');

    /* ================= 13) MCP OAuth szinkronkulcs: connectoros szerver „mcp-<connectorId>” kulccsal utazik ================= */
    const srv = await mcp.addServer({ name: 'Gmail (Teszt)', transport: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1', connectorId: 'gmail', authType: 'oauth', enabled: false });
    mcp.oauthManager().setEntry(srv.id, { meta: { issuer: 'https://accounts.google.com' }, token: { access_token: 'SRV-TOKEN-1', expires_at: AT + 7200000, obtained_at: iso(AT) } });
    const listNow = mcp.oauthList();
    const connRow = listNow.find((r) => r.id === 'mcp-gmail');
    assert.ok(connRow, 'a connectoros szerver bejegyzése „mcp-gmail” kulccsal szerepel a szinkronban');
    assert.ok(!listNow.some((r) => r.id === srv.id), 'a szerver belső azonosítója nem kerül a felhőbe');
    assert.ok(mcp.oauthImport('mcp-gmail', { meta: { issuer: 'https://accounts.google.com' }, token: { access_token: 'SRV-TOKEN-2', expires_at: AT + 99000000, obtained_at: iso(AT + 600) } }, AT + 600), 'az importálás sikerült');
    assert.strictEqual(mcp.oauthManager().getEntry(srv.id).token.access_token, 'SRV-TOKEN-2', 'a connectoros szerver a saját azonosítóján kapta meg a tokent');
    assert.ok(mcp.oauthRemove('mcp-gmail'), 'az eltávolítás sikerült');
    assert.strictEqual(mcp.oauthManager().getEntry(srv.id), null, 'a connectoros szerver tokenje törlődött');
    console.log('Adatszinkron 2 önteszt (0.5.1): OK – 23 típus, ebből az új 11 (projektek, WebPages, Játékok, TreeD, TreeApps, MCP OAuth, megnyitott fájlok, szerkesztő-dokumentumok, visszavonás-napló, statisztika, bevásárlási profil) két eszköz között, titkosítva.');
  } catch (err) {
    console.error('Adatszinkron 2 önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
