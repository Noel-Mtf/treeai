'use strict';
/* Önellenőrzés és elakadás-észlelés önteszt (0.3.0): valódi store + fájlok + szerkesztő + Fájltudás. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-verify-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const fk = require('../src/main/fileknowledge');
const ed = require('../src/main/editor');
const verify = require('../src/main/verify');

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const byte = store.getAgent('byte');
  const agent = { id: byte.id };
  const ws = store.workspaceDir(byte.id);
  fs.mkdirSync(ws, { recursive: true });

  // 1) write_file: létrejött-e a fájl a megfelelő tartalommal
  const content = 'Helló TreeAI!\nMásodik sor.\n';
  const rel = 'verify-teszt.txt';
  const abs = path.join(ws, rel);
  fs.writeFileSync(abs, content, 'utf8');
  const bytes = Buffer.byteLength(content, 'utf8');
  let r = verify.verifyTool({ name: 'write_file', args: { path: rel, content }, result: JSON.stringify({ ok: true, path: abs, bytes }), agent });
  assert.strictEqual(r.ok, true, 'a létrejött fájl ellenőrzése sikeres');
  assert.ok(/ellenőrizve/.test(r.detail || ''), 'van emberi összefoglaló az ellenőrzésről');
  r = verify.verifyTool({ name: 'write_file', args: { path: 'nincs-ilyen.txt', content: 'x' }, result: JSON.stringify({ ok: true, path: path.join(ws, 'nincs-ilyen.txt'), bytes: 1 }), agent });
  assert.strictEqual(r.ok, false, 'a hiányzó fájl nem számít sikernek');
  assert.strictEqual(r.retryable, true, 'a hiányzó fájl újrapróbálható');
  assert.ok(/nem jött létre/.test(r.reason));
  fs.writeFileSync(abs, 'valami más', 'utf8');
  r = verify.verifyTool({ name: 'write_file', args: { path: rel, content }, result: JSON.stringify({ ok: true, path: abs, bytes }), agent });
  assert.strictEqual(r.ok, false, 'az eltérő tartalom nem számít sikernek');
  r = verify.verifyTool({ name: 'write_file', args: { path: rel, content }, result: 'Hiba: lemez tele', agent });
  assert.strictEqual(r.ok, false, 'az eszköz hibája nem számít sikernek');
  assert.strictEqual(r.retryable, true, 'az írási hiba átmenetinek számít (újrapróbálható)');

  // 2) delete_file: tényleg eltűnt-e
  r = verify.verifyTool({ name: 'delete_file', args: { path: rel }, result: 'Törölve', agent });
  assert.strictEqual(r.ok, false, 'a még létező fájl nem számít töröltnek');
  fs.unlinkSync(abs);
  r = verify.verifyTool({ name: 'delete_file', args: { path: rel }, result: 'Törölve', agent });
  assert.strictEqual(r.ok, true, 'a valóban törölt fájl ellenőrzése sikeres');

  // 3) fk_write: bekerült-e a Fájltudásba a tartalom
  fk.write('verify-fk.txt', 'Fájltudás tartalom');
  r = verify.verifyTool({ name: 'fk_write', args: { path: 'verify-fk.txt', content: 'Fájltudás tartalom' }, result: 'Elmentve a Fájltudásba: verify-fk.txt', agent });
  assert.strictEqual(r.ok, true, 'a Fájltudásba mentett fájl ellenőrzése sikeres');
  r = verify.verifyTool({ name: 'fk_write', args: { path: 'verify-fk.txt', content: 'más tartalom' }, result: 'Elmentve a Fájltudásba: verify-fk.txt', agent });
  assert.strictEqual(r.ok, false, 'az eltérő Fájltudás-tartalom nem számít sikernek');

  // 4) editor_write / editor_edit: a dokumentum tényleg megváltozott-e
  const doc = ed.create({ name: 'verify-doksi.md', content: 'alma körte szilva' });
  r = verify.verifyTool({ name: 'editor_write', args: { id: doc.id, content: 'alma körte szilva' }, result: 'Kész', agent, ctx: { docId: doc.id } });
  assert.strictEqual(r.ok, true, 'a szerkesztő dokumentum tartalma egyezik');
  ed.setContent(doc.id, 'alma szilva', { coalesce: false });
  r = verify.verifyTool({ name: 'editor_edit', args: { id: doc.id, find: 'körte', replace: 'szilva' }, result: 'Kész', agent, ctx: { docId: doc.id } });
  assert.strictEqual(r.ok, true, 'a szerkesztő módosítása ellenőrizve');
  ed.setContent(doc.id, 'alma szilva', { coalesce: false });
  r = verify.verifyTool({ name: 'editor_edit', args: { id: doc.id, find: 'körte', replace: 'banán' }, result: 'Kész', agent, ctx: { docId: doc.id } });
  assert.strictEqual(r.ok, false, 'ha az új szöveg nincs a dokumentumban, az ellenőrzés elbukik');
  r = verify.verifyTool({ name: 'editor_save', args: { id: doc.id }, result: 'Mentve', agent, ctx: { docId: doc.id } });
  assert.strictEqual(r.ok, false, 'a még le nem mentett dokumentum mentése nem számít sikernek');

  // 5) note_update: a jegyzet tartalma egyezik-e
  const note = store.createNote({ title: 'Önellenőrzés jegyzet', body: 'eredeti' });
  r = verify.verifyTool({ name: 'note_update', args: { id: note.id, body: 'eredeti' }, result: JSON.stringify({ ok: true, id: note.id }), agent });
  assert.strictEqual(r.ok, true, 'a jegyzet ellenőrzése sikeres');
  r = verify.verifyTool({ name: 'note_update', args: { id: note.id, body: 'más szöveg' }, result: JSON.stringify({ ok: true, id: note.id }), agent });
  assert.strictEqual(r.ok, false, 'az eltérő jegyzettartalom nem számít sikernek');

  // 6) browser: betöltött-e az oldal
  r = verify.verifyTool({ name: 'browser', args: { action: 'navigate' }, result: JSON.stringify({ url: 'https://example.com/', title: 'Example', text: 'Hello' }), agent });
  assert.strictEqual(r.ok, true, 'a betöltött oldal ellenőrzése sikeres');
  r = verify.verifyTool({ name: 'browser', args: { action: 'navigate' }, result: JSON.stringify({ url: 'about:blank', title: '', text: '' }), agent });
  assert.strictEqual(r.ok, false, 'az üres oldal nem számít betöltöttnek');
  assert.strictEqual(r.retryable, true, 'az üres oldal újratölthető');
  r = verify.verifyTool({ name: 'browser', args: { action: 'screenshot' }, result: JSON.stringify({ ok: true, path: path.join(ws, 'nincs.png') }), agent });
  assert.strictEqual(r.ok, false, 'a hiányzó képernyőkép nem számít sikernek');

  // 7) web_fetch és run_shell
  r = verify.verifyTool({ name: 'web_fetch', args: { url: 'https://example.com' }, result: 'Oldal: Example\nURL: https://example.com\nSzöveg...', agent });
  assert.strictEqual(r.ok, true);
  r = verify.verifyTool({ name: 'web_fetch', args: { url: 'https://example.com' }, result: 'Hiba: időtúllépés', agent });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.retryable, true, 'a hálózati hiba újrapróbálható');
  r = verify.verifyTool({ name: 'run_shell', args: { command: 'echo hi' }, result: 'hi\nKilépési kód: 0', agent });
  assert.strictEqual(r.ok, true, 'a 0 kóddal lefutott parancs rendben van');
  r = verify.verifyTool({ name: 'run_shell', args: { command: 'false' }, result: 'Kilépési kód: 2', agent });
  assert.strictEqual(r.ok, false, 'a nem nulla kódú parancs nem számít sikernek');
  assert.strictEqual(r.retryable, false, 'a nem nulla kódú parancs nem újrapróbálható magától');
  // Ismeretlen eszköz: alapból rendben, kivéve ha hibaüzenet
  r = verify.verifyTool({ name: 'memory_add', args: {}, result: 'Elmentve', agent });
  assert.strictEqual(r.ok, true);
  r = verify.verifyTool({ name: 'memory_add', args: {}, result: 'Hiba: nem sikerült', agent });
  assert.strictEqual(r.ok, false);

  // 8) Elakadás-észlelés: CAPTCHA és bejelentkezés
  let b = verify.detectBlocked({ name: 'browser', args: { action: 'navigate' }, result: JSON.stringify({ url: 'https://shop.example.com/kosar', title: 'Just a moment...', text: 'Checking your browser before accessing. Verify you are human.' }) });
  assert.ok(b && b.kind === 'captcha', 'a CAPTCHA-t felismeri');
  assert.ok(b.reason.includes('CAPTCHA'), 'a felhasználónak szóló üzenet említi a CAPTCHA-t');
  b = verify.detectBlocked({ name: 'browser', args: { action: 'navigate' }, result: JSON.stringify({ url: 'https://shop.example.com/login', title: 'Bejelentkezés', text: 'Jelentkezz be a fiókodba a folytatáshoz.' }) });
  assert.ok(b && b.kind === 'login', 'a bejelentkezést felismeri');
  assert.ok(b.url.includes('/login'), 'az üzenet tartalmazza az oldal címét');
  b = verify.detectBlocked({ name: 'browser', args: { action: 'navigate' }, result: JSON.stringify({ url: 'https://shop.example.com/', title: 'Főoldal', text: 'Üdvözlünk a webáruházban!' }) });
  assert.strictEqual(b, null, 'a normál oldal nem elakadás');
  b = verify.detectBlocked({ name: 'browser', args: { action: 'click' }, result: JSON.stringify({ url: 'https://x.com/login', title: 'Login', text: 'Sign in' }) });
  assert.strictEqual(b, null, 'csak az oldalbetöltő műveleteknél észlelünk elakadást');
  b = verify.detectBlocked({ name: 'read_file', args: {}, result: 'captcha' });
  assert.strictEqual(b, null, 'más eszköznél nincs elakadás-észlelés');

  console.log('Önellenőrzés önteszt OK – fájl, törlés, Fájltudás, szerkesztő, jegyzet, böngésző, web, parancs ellenőrzése és CAPTCHA/bejelentkezés észlelése.');
  process.exit(0);
})().catch((err) => { console.error('Önellenőrzés önteszt HIBA:', err); process.exit(1); });
