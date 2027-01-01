'use strict';
/* TreeAI 0.4.9 – beépített böngésző adattár és titkosított böngésző-szinkron önteszt.
 * Lefedi: beállítások, URL-kezelés/keresőmotorok, előzmények (mentés, dedupe, keresés, törlés,
 * napi csoportosítás, export JSON/HTML/CSV), könyvjelzők, jelszavak (titkos tároló, metaadatok,
 * CSV import Chrome/Edge/Bitwarden, export), letöltések, szinkron (planItem, syncWith, titkosítás). */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const bd = require('../src/main/browserdata');
const bs = require('../src/main/browser-sync');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-bdata-'));
const dirA = path.join(tmpRoot, 'A');
const dirB = path.join(tmpRoot, 'B');
fs.mkdirSync(dirA, { recursive: true }); fs.mkdirSync(dirB, { recursive: true });

/* Titkos tároló utánzat: AES-256-GCM, a kulcs a memóriában (mint a Windows DPAPI/safeStorage). */
function makeVault(dir) {
  const key = crypto.randomBytes(32);
  const file = path.join(dir, 'vault.json');
  const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
  return {
    file,
    getBlob(name) {
      const b = read()[name];
      if (!b) return '';
      const [iv, tag, ct] = b.split(':');
      const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
      d.setAuthTag(Buffer.from(tag, 'hex'));
      return Buffer.concat([d.update(Buffer.from(ct, 'hex')), d.final()]).toString('utf8');
    },
    setBlob(name, value) {
      const all = read();
      if (!value) delete all[name];
      else {
        const iv = crypto.randomBytes(12);
        const c = crypto.createCipheriv('aes-256-gcm', key, iv);
        const ct = Buffer.concat([c.update(String(value), 'utf8'), c.final()]);
        all[name] = `${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${ct.toString('hex')}`;
      }
      fs.writeFileSync(file, JSON.stringify(all), 'utf8');
    }
  };
}

const vaultA = makeVault(dirA);
const vaultB = makeVault(dirB);
const events = [];
bd.init({ dataDir: dirA, vault: vaultA, emit: (ch, p) => events.push({ ch, p }) });
bs.init({ browser: bd, dataDir: dirA, store: { getSettings: () => ({ sync: {} }) }, emit: () => {} });

const CODE = 'árvíztűrő tükörfúrógép';
const AT = 1767000000000;
const PASSWORD = 'TitkosJelszo123!';

function fakeClient(store = new Map()) {
  return {
    store,
    async listPath(p) {
      const out = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(`${p}/`)) out.push({ id: k.slice(p.length + 1), ...v });
      }
      return out;
    },
    async patchDoc(p, id, fields, opts = {}) {
      const k = `${p}/${id}`;
      if (opts.exists === false && store.has(k)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
      store.set(k, { ...fields, _updateTime: new Date(AT + store.size + 1).toISOString() });
      return { ok: true };
    }
  };
}

(async () => {
  /* 1. Beállítások */
  const def = bd.getSettings();
  assert.strictEqual(def.searchEngine, 'google');
  assert.strictEqual(def.linkOpen, 'ask');
  assert.strictEqual(def.zoom, 100);
  const s1 = bd.setSettings({ zoom: 900, searchEngine: 'nincsilyen', linkOpen: 'rossz', homepage: '  ' });
  assert.strictEqual(s1.zoom, 300, 'a nagyítás 300%-ra korlátozódik');
  assert.strictEqual(s1.searchEngine, 'google', 'ismeretlen keresőmotor visszaáll Google-ra');
  assert.strictEqual(s1.linkOpen, 'ask', 'ismeretlen linkOpen visszaáll kérdezésre');
  assert.strictEqual(s1.homepage, bd.DEFAULT_SETTINGS.homepage);
  assert.strictEqual(bd.setSettings({ linkOpen: 'internal' }).linkOpen, 'internal');
  assert.strictEqual(bd.setSettings({ searchEngine: 'duckduckgo', zoom: 125 }).searchEngine, 'duckduckgo');
  assert.ok(events.some((e) => e.ch === 'bdata:changed' && e.p.what === 'settings'), 'a beállítás-módosítás eseményt ad');

  /* 2. URL és keresőmotorok */
  assert.strictEqual(bd.normalizeUrlInput('treeai://History'), 'treeai://history');
  assert.strictEqual(bd.normalizeUrlInput('example.com'), 'https://example.com');
  assert.strictEqual(bd.normalizeUrlInput('localhost:3000/x'), 'http://localhost:3000/x');
  assert.strictEqual(bd.normalizeUrlInput('https://treeai-app.web.app'), 'https://treeai-app.web.app');
  const searchUrl = bd.normalizeUrlInput('időjárás Budapest');
  assert.ok(searchUrl.startsWith('https://duckduckgo.com/?q='), 'a beírt keresés a beállított keresőmotort használja');
  assert.ok(searchUrl.includes(encodeURIComponent('időjárás Budapest')));
  assert.strictEqual(bd.searchUrlFor('abc', 'bing'), 'https://www.bing.com/search?q=abc');
  assert.strictEqual(bd.hostOf('https://www.example.com/a?b=1'), 'example.com');

  /* 3. Előzmények */
  const h1 = bd.addHistory({ url: 'https://example.com/cikk', title: 'Első cikk', at: AT });
  assert.ok(h1 && h1.id);
  const h1b = bd.addHistory({ url: 'https://example.com/cikk', title: 'Első cikk – frissítve', at: AT + 5000 });
  assert.strictEqual(h1b.id, h1.id, '45 másodpercen belüli azonos URL nem duplikálódik');
  assert.strictEqual(bd.listHistory().length, 1);
  bd.addHistory({ url: 'https://www.idokep.hu/idojaras', title: 'Időjárás', at: AT - 86400000 });
  bd.addHistory({ url: 'https://github.com/Noel-Mtf/treeai', title: 'TreeAI GitHub', at: AT + 60000 });
  assert.strictEqual(bd.listHistory().length, 3);
  assert.strictEqual(bd.listHistory({ q: 'időjárás' }).length, 1, 'keresés cím szerint');
  assert.strictEqual(bd.listHistory({ q: 'github treeai' }).length, 1, 'több szó ÉS kapcsolattal');
  assert.strictEqual(bd.listHistory({ q: 'nincsilyen' }).length, 0);
  const byDay = bd.historyByDay();
  assert.strictEqual(byDay.length, 2, 'két különböző nap → két csoport');
  assert.strictEqual(byDay[0].items[0].url, 'https://github.com/Noel-Mtf/treeai', 'a legfrissebb van elöl');
  const jsonExp = JSON.parse(bd.exportHistory('json'));
  assert.strictEqual(jsonExp.kind, 'browser-history'); assert.strictEqual(jsonExp.count, 3);
  const csvExp = bd.exportHistory('csv');
  assert.ok(csvExp.startsWith('date,time,title,url,host'));
  assert.ok(csvExp.includes('https://example.com/cikk'));
  const htmlExp = bd.exportHistory('html');
  assert.ok(htmlExp.includes('<h2>') && htmlExp.includes('Első cikk') && htmlExp.includes('TreeAI böngésző előzmények'));
  const removed = bd.removeHistory([h1.id]);
  assert.strictEqual(removed, 1); assert.strictEqual(bd.listHistory().length, 2);
  bd.setSettings({ saveHistory: false });
  assert.strictEqual(bd.addHistory({ url: 'https://nem.mentodik.hu/', title: 'Nem' }), null, 'kikapcsolt előzmény-mentésnél az automatikus mentés kimarad');
  assert.ok(bd.addHistory({ url: 'https://kezzel.mentett.hu/', title: 'Kézi', manual: true }), 'kézi mentés kikapcsolt állapotban is működik');
  bd.setSettings({ saveHistory: true });
  assert.strictEqual(bd.clearHistory(), 3);
  assert.strictEqual(bd.listHistory().length, 0);

  /* 4. Könyvjelzők */
  const b1 = bd.addBookmark({ url: 'https://example.com/', title: 'Example' });
  assert.strictEqual(b1.ok, true); assert.strictEqual(b1.existed, false);
  const b2 = bd.addBookmark({ url: 'https://example.com/', title: 'Example új' });
  assert.strictEqual(b2.existed, true); assert.strictEqual(bd.listBookmarks().length, 1);
  assert.strictEqual(bd.listBookmarks()[0].title, 'Example új');
  assert.strictEqual(bd.isBookmarked('https://example.com/'), true);
  assert.strictEqual(bd.addBookmark({ url: 'nem-url' }).ok, false);
  assert.strictEqual(bd.removeBookmark('https://example.com/'), 1);
  assert.strictEqual(bd.listBookmarks().length, 0);

  /* 5. Jelszavak – titkos tároló, metaadatok */
  assert.strictEqual(bd.addPassword({ url: 'https://example.com/login', site: 'Example', username: 'noel', password: PASSWORD }).ok, true);
  const addDup = bd.addPassword({ url: 'https://example.com/login', site: 'Example', username: 'NOEL', password: 'ÚjJelszó456' });
  assert.strictEqual(addDup.updated, true, 'azonos oldal + felhasználó frissíti a meglévőt');
  assert.strictEqual(bd.passwordCount(), 1);
  assert.strictEqual(bd.listPasswords()[0].password, 'ÚjJelszó456');
  const dataFile = fs.readFileSync(path.join(dirA, bd.FILE), 'utf8');
  assert.ok(!dataFile.includes('ÚjJelszó456') && !dataFile.includes(PASSWORD), 'a browser-data.json nem tartalmaz jelszót');
  const vaultRaw = fs.readFileSync(vaultA.file, 'utf8');
  assert.ok(!vaultRaw.includes('ÚjJelszó456'), 'a vault fájl nem tartalmaz nyílt jelszót');
  const meta = bd.passwordMeta();
  assert.strictEqual(meta.length, 1);
  assert.deepStrictEqual(Object.keys(meta[0]).sort(), ['id', 'site', 'updatedAt', 'url', 'username']);
  assert.ok(!JSON.stringify(meta).includes('ÚjJelszó456'), 'az AI-nak szánt metaadat nem tartalmaz jelszót');
  const sum = bd.summary();
  assert.ok(!JSON.stringify(sum).includes('ÚjJelszó456'), 'az összefoglaló nem tartalmaz jelszót');
  assert.strictEqual(sum.counts.passwords, 1);

  /* 6. Jelszó CSV import/export */
  const chromeCsv = 'name,url,username,password,note\r\nGitHub,https://github.com/login,noel,GhJelszo1,"megjegyzés, vesszővel"\r\nGoogle,https://accounts.google.com/,noel@example.com,GgJelszo2,\r\n';
  const imp1 = bd.importPasswordsCsv(chromeCsv);
  assert.strictEqual(imp1.ok, true); assert.strictEqual(imp1.format, 'chrome'); assert.strictEqual(imp1.added, 2); assert.strictEqual(imp1.updated, 0);
  assert.strictEqual(bd.passwordCount(), 3);
  assert.strictEqual(bd.listPasswords().find((p) => p.site === 'GitHub').note, 'megjegyzés, vesszővel', 'az idézőjeles CSV-cellát helyesen olvassa');
  const edgeCsv = 'name,url,username,password,note\nExample,https://example.com/login,noel,EdgeJelszo3,\n';
  const imp2 = bd.importPasswordsCsv(edgeCsv);
  assert.strictEqual(imp2.added, 0); assert.strictEqual(imp2.updated, 1, 'Edge CSV (azonos Chrome-formátum) frissít');
  assert.strictEqual(bd.listPasswords().find((p) => p.site === 'Example').password, 'EdgeJelszo3');
  const bwCsv = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Netflix,,,0,https://netflix.com/login,noel,NfJelszo4,\n';
  const imp3 = bd.importPasswordsCsv(bwCsv);
  assert.strictEqual(imp3.format, 'bitwarden'); assert.strictEqual(imp3.added, 1);
  assert.ok(bd.listPasswords().some((p) => p.url === 'https://netflix.com/login' && p.password === 'NfJelszo4'));
  const headerless = 'Example2,https://example2.com/login,noel,Ex2Jelszo5,\n';
  const imp4 = bd.importPasswordsCsv(headerless);
  assert.strictEqual(imp4.format, 'chrome'); assert.strictEqual(imp4.added, 1);
  assert.strictEqual(bd.importPasswordsCsv('semmi hasznos').ok, false);
  const expCsv = bd.exportPasswords('csv');
  assert.ok(expCsv.startsWith('name,url,username,password,note') && expCsv.includes('GhJelszo1'));
  const expJson = JSON.parse(bd.exportPasswords('json'));
  assert.strictEqual(expJson.kind, 'browser-passwords'); assert.strictEqual(expJson.count, 5);
  const idUpd = bd.passwordMeta()[0].id;
  assert.strictEqual(bd.updatePassword(idUpd, { password: 'Frissitett9' }).ok, true);
  assert.ok(bd.listPasswords().some((p) => p.password === 'Frissitett9'));
  assert.strictEqual(bd.updatePassword('nincs-ilyen', { password: 'x' }).ok, false);
  assert.strictEqual(bd.removePassword(idUpd), 1);
  assert.strictEqual(bd.passwordCount(), 4);

  /* 7. Letöltések */
  const d1 = bd.addDownload({ url: 'https://example.com/a.pdf', filename: 'a.pdf', path: 'C:/Downloads/a.pdf', size: 1234 });
  assert.ok(d1.id); assert.strictEqual(bd.listDownloads().length, 1);
  assert.strictEqual(bd.removeDownload(d1.id), 1); assert.strictEqual(bd.listDownloads().length, 0);
  bd.addDownload({ url: 'https://example.com/b.zip', filename: 'b.zip' });
  assert.strictEqual(bd.clearDownloads(), 1);

  /* 8. Szinkron-elemek */
  const histItem = bd.buildSyncItem('history');
  assert.strictEqual(histItem.v, 1);
  const pwItem = bd.buildSyncItem('passwords');
  assert.ok(pwItem.items.some((p) => p.password === 'GhJelszo1'));
  assert.strictEqual(bd.buildSyncItem('nincsilyen'), null);
  assert.strictEqual(bd.applySyncItem('bookmarks', { items: [{ url: 'https://szinkron.hu/', title: 'Szinkron', at: AT }] }), 1);
  assert.strictEqual(bd.applySyncItem('bookmarks', { items: [{ url: 'https://szinkron.hu/', title: 'Szinkron', at: AT }] }), 0, 'ugyanaz a könyvjelző nem duplikálódik');
  assert.strictEqual(bd.applySyncItem('history', { items: [{ url: 'https://sync-hist.hu/', title: 'H', at: AT }] }), 1);
  assert.strictEqual(bd.applySyncItem('history', { items: [{ url: 'https://sync-hist.hu/', title: 'H', at: AT + 1000 }] }), 0, 'ugyanabba a percbe eső azonos URL nem duplikálódik');
  assert.strictEqual(bd.applySyncItem('passwords', { items: [{ url: 'https://uj-oldal.hu/', site: 'Új', username: 'u', password: 'SyncPw1', updatedAt: AT }] }), 1);
  assert.strictEqual(bd.applySyncItem('passwords', { items: [{ url: 'https://uj-oldal.hu/', site: 'Új', username: 'u', password: 'RegiPw', updatedAt: AT - 5000 }] }), 0, 'régebbi jelszó nem írja felül a frissebbet');
  assert.strictEqual(bd.applySyncItem('passwords', { items: [{ url: 'https://uj-oldal.hu/', site: 'Új', username: 'u', password: 'UjabbPw', updatedAt: AT + 5000 }] }), 1);
  assert.ok(bd.listPasswords().some((p) => p.password === 'UjabbPw'));

  /* 9. böngésző-szinkron – terv és titkosított kör */
  const code2 = CODE; const syncId = bs.roomId(code2);
  const localSample = { v: 1, items: [{ url: 'https://a.hu/', title: 'A', at: AT }] };
  const op1 = bs.planItem({ item: 'history', local: localSample, state: {}, remote: null, nowMs: AT, code: code2, syncId });
  assert.strictEqual(op1.type, 'push');
  assert.strictEqual(op1.fields.encVersion, 2);
  assert.deepStrictEqual(Object.keys(op1.fields).sort(), ['ct', 'deleted', 'device', 'encVersion', 'id', 'rev', 'updatedAt']);
  assert.ok(!JSON.stringify(op1.fields).includes('https://a.hu/'), 'a távoli dokumentum titkosított, nincs benne nyílt URL');
  const decoded = bs.decodeRemoteDocs([{ id: 'history', ...op1.fields }], code2, syncId);
  assert.strictEqual(decoded[0].payload.items[0].url, 'https://a.hu/');
  const remoteDoc = { id: 'history', payload: decoded[0].payload, updatedAt: AT, device: 'android' };
  const op2 = bs.planItem({ item: 'history', local: localSample, state: { sig: bs.sigOf(localSample), at: AT }, remote: remoteDoc, nowMs: AT + 10, code: code2, syncId });
  assert.strictEqual(op2.type, 'none', 'változatlan helyi és távoli adat → nincs művelet');
  const localNewer = { v: 1, items: [{ url: 'https://b.hu/', title: 'B', at: AT }] };
  const op3 = bs.planItem({ item: 'history', local: localNewer, state: { sig: bs.sigOf(localSample), at: AT }, remote: remoteDoc, nowMs: AT - 100000, code: code2, syncId });
  assert.strictEqual(op3.type, 'push'); assert.ok(op3.fields.updatedAt > AT, 'a helyi módosítás a távoli időpontnál frissebbet ír');
  const op4 = bs.planItem({ item: 'history', local: localNewer, state: { sig: bs.sigOf(localNewer), at: AT }, remote: { ...remoteDoc, updatedAt: AT + 5000 }, nowMs: AT + 6000, code: code2, syncId });
  assert.strictEqual(op4.type, 'pull', 'távoli változás (helyi változatlan) → letöltés');
  const op5 = bs.planItem({ item: 'history', local: localNewer, state: { sig: bs.sigOf(localSample), at: AT + 5000 }, remote: { ...remoteDoc, updatedAt: AT + 5000 }, nowMs: AT + 6000, code: code2, syncId });
  assert.strictEqual(op5.type, 'push', 'a távoli változás már be van építve (state.at), a helyi közben módosult → feltöltés');
  assert.strictEqual(bs.pathFor(`  ${CODE} `), `treeaiNotes/${syncId}/browser`);
  assert.ok(bs.decodeRemoteDocs([op1.fields], code2, syncId).length === 1, 'az id azonosítóból jön (a fields.id nem kell külön)');
  assert.throws(() => bs.decodeRemoteDocs([{ id: 'history', encVersion: 1, ct: 'x' }], code2, syncId), /encVersion/, 'ismeretlen encVersion hibát ad');

  const client = fakeClient();
  const stateA = {};
  const res1 = await bs.syncWith({ client, code: CODE, state: stateA, nowMs: AT });
  assert.strictEqual(res1.ok, true, `desktop feltöltés: ${res1.error || ''}`);
  assert.strictEqual(res1.pushed, 4, 'mind a négy elem felmegy');
  assert.strictEqual(res1.pulled, 0);
  const storeDump = JSON.stringify([...client.store.values()]);
  assert.ok(!storeDump.includes('GhJelszo1') && !storeDump.includes('UjabbPw'), 'a Firestore-ba kerülő dokumentumok nem tartalmaznak nyílt jelszót');
  const res1b = await bs.syncWith({ client, code: CODE, state: stateA, nowMs: AT + 1000 });
  assert.strictEqual(res1b.ok, true); assert.strictEqual(res1b.pushed, 0); assert.strictEqual(res1b.pulled, 0, 'második körben nincs teendő');

  /* Android-oldal (másik adattár): letölti mind a négyet */
  bd.init({ dataDir: dirB, vault: vaultB, emit: () => {} });
  assert.strictEqual(bd.listHistory().length, 0);
  const stateB = {};
  const res2 = await bs.syncWith({ client, code: CODE, state: stateB, nowMs: AT + 2000 });
  assert.strictEqual(res2.ok, true, `második eszköz letöltés: ${res2.error || ''}`);
  assert.strictEqual(res2.pulled, 4); assert.strictEqual(res2.pushed, 0);
  assert.deepStrictEqual(res2.changedIds.sort(), ['bookmarks', 'history', 'passwords', 'settings']);
  assert.ok(bd.listHistory().some((h) => h.url === 'https://sync-hist.hu/'), 'az előzmény átjött');
  assert.ok(bd.isBookmarked('https://szinkron.hu/'), 'a könyvjelző átjött');
  assert.strictEqual(bd.getSettings().searchEngine, 'duckduckgo', 'a böngésző-beállítás átjött');
  assert.strictEqual(bd.getSettings().linkOpen, 'internal');
  assert.ok(bd.listPasswords().some((p) => p.url === 'https://uj-oldal.hu/' && p.password === 'UjabbPw'), 'a jelszó titkosítva átjött, és a másik tárolóban is titkosítva van');
  const vaultRawB = fs.readFileSync(vaultB.file, 'utf8');
  assert.ok(!vaultRawB.includes('UjabbPw'), 'a második eszköz vault fájlja sem tartalmaz nyílt jelszót');
  const res2b = await bs.syncWith({ client, code: CODE, state: stateB, nowMs: AT + 3000 });
  assert.strictEqual(res2b.pushed, 0); assert.strictEqual(res2b.pulled, 0, 'a második eszközön sincs ismételt csere');

  /* Rossz kód: hibás üzenet, nincs helyi módosítás */
  const before = bd.listHistory().length;
  const resBad = await bs.syncWith({ client: { listPath: async () => [...client.store.entries()].map(([k, v]) => ({ id: k.split('/').pop(), ...v })), patchDoc: async () => { throw new Error('nem szabadna írni'); } }, code: 'teljesen más kód', state: {}, nowMs: AT + 4000 });
  assert.strictEqual(resBad.ok, false);
  assert.ok(/nem fejthető vissza|titkosított/i.test(resBad.error || ''), `érthető hiba rossz kódnál: ${resBad.error}`);
  assert.throws(() => bs.decodeRemoteDocs([{ id: 'history', ...client.store.get(`${bs.pathFor(CODE)}/history`) }], 'másik kód', bs.roomId('másik kód')), /nem fejthető vissza/, 'rossz kóddal a távoli dokumentum nem nyitható meg');
  assert.strictEqual(bd.listHistory().length, before);
  const resNoCode = await bs.syncWith({ client, code: '   ', state: {} });
  assert.strictEqual(resNoCode.ok, false); assert.ok(/szinkronkód/i.test(resNoCode.error));

  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log('browserdata-selftest: minden böngésző-adattár és titkosított szinkron teszt rendben');
})().catch((err) => { console.error('browserdata-selftest HIBA:', err.stack || err); process.exit(1); });
