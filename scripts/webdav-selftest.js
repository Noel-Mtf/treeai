'use strict';
/* WebDAV önteszt: valódi HTTP útvonal helyi mock WebDAV szerverrel (Basic auth, PROPFIND, MKCOL, PUT, GET). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const webdav = require('../src/main/webdav');
const { createDavServer } = require('./mock-dav');

(async () => {
  // URL építés
  assert.strictEqual(webdav.normalizeBase('felho.example.com/dav/'), 'https://felho.example.com/dav');
  assert.strictEqual(webdav.joinUrl('https://x.test/dav', 'TreeAI mentés/a b.json'), 'https://x.test/dav/TreeAI%20ment%C3%A9s/a%20b.json');
  assert.strictEqual(webdav.joinUrl('https://x.test/dav', ''), 'https://x.test/dav');
  console.log('OK URL építés és kódolás');

  // XML feldolgozás (különböző névterek, beágyazott útvonal)
  const sample = `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/TreeAI/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response><D:response><D:href>/dav/TreeAI/treeai-mentes-20261227.json</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>1234</D:getcontentlength><D:getlastmodified>Sun, 27 Dec 2026 22:00:00 GMT</D:getlastmodified></D:prop></D:propstat></D:response></D:multistatus>`;
  const parsed = webdav.parseEntries(sample, 'http://x.test/dav');
  assert.strictEqual(parsed.length, 2);
  assert.strictEqual(parsed[0].isDir, true);
  assert.strictEqual(parsed[1].isDir, false);
  assert.strictEqual(parsed[1].name, 'treeai-mentes-20261227.json');
  assert.strictEqual(parsed[1].size, 1234);
  assert.strictEqual(parsed[1].modified, 'Sun, 27 Dec 2026 22:00:00 GMT');
  console.log('OK WebDAV XML válasz feldolgozása');

  // Teljes mentés összeállítása
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-webdav-test-'));
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(path.join(dataDir, 'conversations'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'backups', 'regi'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'exports'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ theme: 'dark' }));
  fs.writeFileSync(path.join(dataDir, 'conversations', 'c1.json'), JSON.stringify({ id: 'c1', messages: [{ role: 'user', content: 'Szia' }] }));
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0xff]);
  fs.writeFileSync(path.join(dataDir, 'avatar.png'), png);
  fs.writeFileSync(path.join(dataDir, 'backups', 'regi', 'nagy.json'), '{}');
  fs.writeFileSync(path.join(dataDir, 'exports', 'exp.md'), '# x');
  const bundle = webdav.createBundle(dataDir, { appVersion: '0.1.0' });
  assert.strictEqual(bundle.format, 'treeai-backup');
  assert.strictEqual(bundle.version, 1);
  assert.strictEqual(bundle.appVersion, '0.1.0');
  assert.ok(bundle.createdAt);
  assert.ok(bundle.files['settings.json'] && bundle.files['settings.json'].encoding === 'utf8');
  assert.ok(bundle.files['conversations/c1.json']);
  assert.strictEqual(bundle.files['avatar.png'].encoding, 'base64');
  assert.ok(!Object.keys(bundle.files).some((k) => k.startsWith('backups/') || k.startsWith('exports/')), 'a backups és exports kimarad');
  console.log('OK teljes mentés összeállítása:', Object.keys(bundle.files).length, 'fájl');

  // Mock szerver
  const dav = createDavServer();
  const baseUrl = await dav.start();
  const good = { baseUrl, username: 'noel', password: 'app-pass', dir: 'TreeAI' };
  const t1 = await webdav.testConnection(good);
  assert.strictEqual(t1.ok, true, 'helyes belépéssel a kapcsolat működik: ' + JSON.stringify(t1));
  const t2 = await webdav.testConnection({ ...good, password: 'rossz' });
  assert.strictEqual(t2.ok, false, 'rossz jelszóval elutasít');
  assert.ok(/elutasította/.test(t2.error), 'érthető hibaüzenet: ' + t2.error);
  const t3 = await webdav.testConnection({ baseUrl: 'http://127.0.0.1:1/dav', username: 'x', password: 'y' });
  assert.strictEqual(t3.ok, false, 'elérhetetlen szerver hibát ad');
  console.log('OK kapcsolat teszt (siker, rossz jelszó, elérhetetlen szerver)');

  // Feltöltés: létrehozza a mappát (MKCOL), feltölt (PUT)
  const name = 'treeai-mentes-20261227230000.json';
  const content = JSON.stringify(bundle);
  const up = await webdav.upload({ ...good, name, content });
  assert.strictEqual(up.ok, true, 'feltöltés sikerült: ' + JSON.stringify(up));
  assert.strictEqual(up.path, `TreeAI/${name}`);
  assert.ok(dav.dirs.has('TreeAI'), 'a távoli mappa létrejött');
  assert.ok(dav.files.has(`TreeAI/${name}`), 'a fájl a szerveren van');
  assert.ok(dav.log.some((l) => l.method === 'MKCOL' && l.path === '/dav/TreeAI/'));
  assert.ok(dav.log.some((l) => l.method === 'PUT'));
  // második feltöltés: a mappa már létezik (405), mégis sikerül
  const up2 = await webdav.upload({ ...good, name: 'treeai-mentes-20261227230500.json', content: '{}' });
  assert.strictEqual(up2.ok, true, 'második feltöltés is sikerül, ha a mappa már létezik');
  console.log('OK feltöltés (MKCOL + PUT, létező mappa kezelése)');

  // Listázás
  const ls = await webdav.list(good);
  assert.strictEqual(ls.ok, true);
  const names = ls.entries.map((e) => e.name).sort();
  assert.deepStrictEqual(names, [name, 'treeai-mentes-20261227230500.json'].sort());
  const entry = ls.entries.find((e) => e.name === name);
  assert.strictEqual(entry.size, Buffer.byteLength(content, 'utf8'));
  assert.ok(entry.modified);
  assert.ok(ls.entries.every((e) => !e.isDir));
  const lsEmpty = await webdav.list({ ...good, dir: 'NincsIlyenMappa' });
  assert.strictEqual(lsEmpty.ok, true, 'hiányzó mappánál üres lista, nem hiba');
  assert.strictEqual(lsEmpty.entries.length, 0);
  console.log('OK listázás (PROPFIND Depth 1)');

  // Letöltés
  const dl = await webdav.download({ ...good, name });
  assert.strictEqual(dl.ok, true);
  assert.strictEqual(dl.content, content, 'a letöltött tartalom azonos');
  const dl404 = await webdav.download({ ...good, name: 'nincs-ilyen.json' });
  assert.strictEqual(dl404.ok, false);
  assert.ok(/nem található/.test(dl404.error));
  const dlBad = await webdav.download({ ...good, name: '../titkos.json' });
  assert.strictEqual(dlBad.ok, false, 'útvonal-bejárás elutasítva');
  console.log('OK letöltés és hibás fájlnév kezelése');

  // Visszaállítás üres mappába
  const target = path.join(tmp, 'restored');
  fs.mkdirSync(target, { recursive: true });
  const restored = webdav.restoreBundle(target, JSON.parse(dl.content));
  assert.strictEqual(restored.files, Object.keys(bundle.files).length);
  assert.strictEqual(fs.readFileSync(path.join(target, 'settings.json'), 'utf8'), JSON.stringify({ theme: 'dark' }));
  assert.deepStrictEqual(fs.readFileSync(path.join(target, 'avatar.png')), png, 'a bináris fájl bájtra azonos');
  assert.ok(fs.existsSync(path.join(target, 'conversations', 'c1.json')));
  assert.ok(!fs.existsSync(path.join(target, 'backups')), 'a backups nem kerül vissza');
  // hibás / veszélyes csomagok
  assert.throws(() => webdav.restoreBundle(target, { valami: 1 }), /nem TreeAI biztonsági mentés/);
  assert.throws(() => webdav.restoreBundle(target, { format: 'treeai-backup', files: {} }), /nem tartalmaz/);
  const evil = webdav.restoreBundle(target, { format: 'treeai-backup', files: { '../../kiszabadult.txt': { encoding: 'utf8', data: 'x' }, 'rendben.txt': { encoding: 'utf8', data: 'ok' } } });
  assert.strictEqual(evil.files, 1, 'az útvonal-bejáró bejegyzés kimarad');
  assert.ok(fs.existsSync(path.join(target, 'rendben.txt')));
  assert.ok(!fs.existsSync(path.join(tmp, 'kiszabadult.txt')), 'semmi nem íródik a célmappán kívülre');
  console.log('OK visszaállítás és biztonsági ellenőrzések');

  await dav.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('MINDEN WEBDAV TESZT ZÖLD');
  process.exit(0);
})().catch((err) => { console.error('WEBDAV TESZT HIBA:', err && err.stack || err); process.exit(1); });
