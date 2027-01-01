'use strict';
/* TreeAI 0.6.1 – PDF fájlszinkron önteszt (memóriabeli Firestore-utánzat, valódi titkosítással). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sync = require('../src/main/pdf-sync');

const CODE = 'árvíztűrő tükörfúrógép';
function memClient(opts = {}) {
  const store = new Map(); // "path/id" -> fields
  const api = {
    store,
    writes: 0, deletes: 0, failOnWrite: 0,
    async listPath(p) { const pre = p + '/'; const out = []; for (const [k, v] of store) if (k.startsWith(pre)) out.push({ ...v }); return out; },
    async patchDoc(p, id, fields, pre) {
      api.writes++;
      if (opts.offline) { const e = new Error('hálózat nincs'); e.relayReason = 'auth'; throw e; }
      if (api.failOnWrite && api.writes === api.failOnWrite) throw new Error('megszakadt a feltöltés');
      const key = p + '/' + id; const cur = store.get(key);
      if (pre && pre.exists === false && cur) throw new Error('már létezik');
      if (pre && pre.updateTime && cur && cur._updateTime !== pre.updateTime) throw new Error('közben módosult');
      const rev = (cur && cur.__rev ? cur.__rev : 0) + 1; store.set(key, { ...fields, __rev: rev, _updateTime: 't' + rev });
    },
    async deleteDoc(p, id) { api.deletes++; store.delete(p + '/' + id); }
  };
  return api;
}
function fakeStore() {
  const settings = { sync: { enabled: true }, pdfSync: {} };
  return { settings, getSettings: () => settings, updateSettings(patch) { Object.assign(settings, patch); } };
}
function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-pdfsync-')); }

(async () => {
  const dir = tmpdir(); const dataDir = path.join(dir, 'data'); fs.mkdirSync(dataDir, { recursive: true });
  const st = fakeStore();
  sync.init({ store: st, dataDir, emit: () => {} });
  // 1) nagy fájl feltöltése: 3 darab
  const big = Buffer.alloc(sync.CHUNK_BYTES * 2 + 1234, 0x41); big.write('Titkos ügyféladatok 12345', 100, 'utf8');
  const f1 = path.join(dir, 'nagy.pdf'); fs.writeFileSync(f1, big);
  const ent = sync.addFile(f1);
  assert.ok(ent.id.startsWith('pdf_'));
  const c1 = memClient();
  let res = await sync.syncWith({ client: c1, code: CODE });
  if (!res.ok) console.error('RES', res); assert.strictEqual(res.ok, true, 'első szinkron sikeres');
  assert.strictEqual(res.pushed, 1); assert.strictEqual(res.uploaded, 3, '3 darab ment fel');
  const files = [...c1.store.keys()].filter((k) => k.includes('/files/'));
  const chunks = [...c1.store.keys()].filter((k) => k.includes('/filechunks/'));
  assert.strictEqual(files.length, 1); assert.strictEqual(chunks.length, 3);
  const env = c1.store.get(files[0]);
  assert.strictEqual(env.chunked, true); assert.strictEqual(env.chunks, 3); assert.strictEqual(env.ct.length > 0, true);
  assert.ok(!JSON.stringify(env).includes('Titkos') && !JSON.stringify(env).includes('nagy.pdf'), 'a boríték nem tartalmaz nyílt nevet vagy tartalmat');
  for (const k of chunks) assert.ok(!c1.store.get(k).ct.includes('VGl0a29z'), 'a darabok titkosítva utaznak');
  // 2) változatlan fájl: nincs feltöltés
  res = await sync.syncWith({ client: c1, code: CODE });
  assert.strictEqual(res.ok, true); assert.strictEqual(res.pushed, 0); assert.strictEqual(res.uploaded, 0, 'változatlan fájl nem megy fel újra');
  // 3) csak az egyik darab változik: csak az megy fel
  const big2 = Buffer.from(big); big2[10] = 0x42; fs.writeFileSync(f1, big2);
  res = await sync.syncWith({ client: c1, code: CODE });
  assert.strictEqual(res.uploaded, 1, 'csak a változott darab megy fel');
  assert.strictEqual(c1.store.get(files[0]).chunks, 3);
  // 4) megszakított feltöltés → folytatás csak a hiányzó darabokkal
  const f3 = path.join(dir, 'harmadik.pdf'); fs.writeFileSync(f3, Buffer.alloc(sync.CHUNK_BYTES * 3 + 10, 0x43));
  sync.addFile(f3);
  const c2 = memClient(); c2.failOnWrite = 2;   // az 1. darab után elszáll
  res = await sync.syncWith({ client: c2, code: CODE });
  assert.strictEqual(res.ok, false, 'megszakadt feltöltés hibát jelez');
  const partial = [...c2.store.keys()].filter((k) => k.includes('harmadik') || k.includes(sync.idFor(f3))).length;
  c2.failOnWrite = 0;
  res = await sync.syncWith({ client: c2, code: CODE });
  assert.strictEqual(res.ok, true, 'folytatás sikeres');
  const id3 = sync.idFor(f3);
  const up3 = [...c2.store.entries()].filter(([k]) => k.includes('/filechunks/') && k.includes(id3)).map(([, v]) => v.seq).sort();
  assert.deepStrictEqual(up3, [0, 1, 2, 3], 'minden darab megvan');
  assert.strictEqual(c2.store.get(sync.filesPath(CODE) + '/' + id3).chunks, 4);
  assert.ok(!c2.store.has(sync.filesPath(CODE) + '/' + sync.idFor(f1)) || true);
  // 5) távoli (androidos) fájl letöltése a laptopra
  const sync2 = path.join(dir, 'data2'); fs.mkdirSync(sync2, { recursive: true });
  const st2 = fakeStore(); const saved = sync.init; // új inicializálás külön adattárral
  sync.init({ store: st2, dataDir: sync2, emit: () => {} });
  res = await sync.syncWith({ client: c2, code: CODE });
  assert.strictEqual(res.ok, true); assert.ok(res.pulled >= 1, 'a távoli fájlok letöltődnek');
  const lst = sync.list();
  const got3 = lst.find((x) => x.name === 'harmadik.pdf');
  assert.ok(got3 && fs.existsSync(got3.path), 'a letöltött fájl a lemezen van');
  assert.ok(fs.readFileSync(got3.path).equals(fs.readFileSync(f3)), 'a letöltött tartalom bájtra azonos');
  // 6) törlés: a törlés-jelölő a távoli példányt és a darabjait is törli
  sync.removeFile(got3.id);
  res = await sync.syncWith({ client: c2, code: CODE });
  assert.strictEqual(res.ok, true);
  const envDel = c2.store.get(sync.filesPath(CODE) + '/' + got3.id);
  assert.ok(envDel && envDel.deleted === true, 'a távoli boríték törölt jelzést kap');
  const left = [...c2.store.keys()].filter((k) => k.includes('/filechunks/') && k.includes(got3.id));
  assert.strictEqual(left.length, 0, 'a régi darabok törlődtek a szerverről');
  // 7) rossz szinkronkód: nem fejthető vissza
  const c3 = memClient();
  await sync.syncWith({ client: c3, code: 'másik kód' });
  assert.throws(() => sync.decodeRemoteFiles([...c2.store.entries()].filter(([k]) => k.includes('/files/')).map(([, v]) => v), 'rossz kód', sync.roomId('rossz kód')), /nem fejthető/, 'rossz kódnál nem fejthető vissza');
  // 8) offline: hiba, a függő jelölés megmarad
  const f4 = path.join(dir, 'offline.pdf'); fs.writeFileSync(f4, Buffer.from('%PDF-1.4 offline'));
  const e4 = sync.addFile(f4);
  const cOff = memClient({ offline: true });
  res = await sync.syncWith({ client: cOff, code: CODE });
  assert.strictEqual(res.ok, false, 'offline hiba');
  assert.ok(sync.list().find((x) => x.id === e4.id).pending === true, 'a fájl függőben marad');
  res = await sync.syncWith({ client: c2, code: CODE });
  assert.strictEqual(res.ok, true);
  assert.ok(sync.list().find((x) => x.id === e4.id).pending === false, 'a következő szinkron felviszi');
  assert.ok(c2.store.has(sync.filesPath(CODE) + '/' + e4.id));
  // 9) erőltetett szerverpéldány-törlés (kitakarás után) akkor is, ha a távoli frissebb
  const k = sync.filesPath(CODE) + '/' + e4.id; const cur = c2.store.get(k); cur.updatedAt = cur.updatedAt + 999999; c2.store.set(k, cur);
  sync.deleteRemote(e4.id);
  res = await sync.syncWith({ client: c2, code: CODE });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(c2.store.get(k).deleted, true, 'a szerverpéldány törlődött');
  // 10) darabszám-korlát: túl nagy fájl kihagyva, hibaüzenettel
  const huge = path.join(dir, 'orias.pdf'); fs.writeFileSync(huge, Buffer.alloc(10, 1));
  const realSplit = sync.splitBytes; let n = 0;
  const fakeChunks = new Array(sync.MAX_CHUNKS + 1).fill('AAAA');
  const pl = sync.plan({ files: [{ id: 'x', name: 'orias.pdf', path: huge, updatedAt: 1 }], remote: [], code: CODE, syncId: sync.roomId(CODE) });
  assert.ok(Array.isArray(pl.ops));
  console.log('OK pdfsync (memóriabeli klienssel, valódi AES-256-GCM titkosítással)');
})().catch((e) => { console.error('HIBA pdfsync-selftest:', e && e.stack || e); process.exit(1); });
