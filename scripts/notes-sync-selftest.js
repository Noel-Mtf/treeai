'use strict';
const assert = require('assert');
const notes = require('../src/main/notes-sync');
const relay = require('../src/main/relay');

const CODE = 'árvíztűrő tükörfúrógép';
const SYNC_ID = 'US-7Z2R-YwmlrALdg9cRR6XBDrydk5xt';
const IV = Buffer.from('000102030405060708090a0b', 'hex');
const VECTOR = 'AAECAwQFBgcICQoLgai9VncZwwql7J1dzra3qpDJjfYudq-uCLsx0P2LhwFFzJOLGWEoccXV3VFMcf0_hMbQGAQ';
const AT = 1767000000000;
const packed = (obj) => relay.RelayCrypto.seal(CODE, SYNC_ID, obj, IV);

function fakeStore(notesList = [], tombstones = []) {
  const state = { notes: notesList, tombstones };
  return {
    state,
    getNotesState: () => state,
    removeNoteTombstone(id) { state.tombstones = state.tombstones.filter((x) => x.id !== id); return true; },
    removeNoteLocal(id) { const i = state.notes.findIndex((x) => x.id === id); if (i < 0) return false; state.notes.splice(i, 1); return true; },
    applyCloudNote({ id, title, body, updatedAt }) { const n = state.notes.find((x) => x.id === id); if (n) Object.assign(n, { title, body, updatedAt: new Date(updatedAt).toISOString() }); else state.notes.push({ id, title, body, updatedAt: new Date(updatedAt).toISOString() }); return n; }
  };
}
function clientWith(docs, writes = []) { return { async listPath() { return docs; }, async patchDoc(path, id, fields, precondition) { writes.push({ path, id, fields, precondition }); } }; }

(async () => {
  assert.strictEqual(packed({ title: 'Próba', body: 'Szia 🌳' }), VECTOR, 'ismert AES-GCM interoperabilitási vektor');
  assert.deepStrictEqual(relay.RelayCrypto.open(CODE, SYNC_ID, VECTOR), { title: 'Próba', body: 'Szia 🌳' }, 'ismert vektor visszafejtése');
  assert.strictEqual(JSON.stringify({ title: 'Próba', body: 'Szia 🌳' }), '{"title":"Próba","body":"Szia 🌳"}', 'byte-pontos plaintext JSON');

  const fields = notes.docFields({ id: 'n', title: 'Cím', body: 'Titkos szöveg', updatedAt: AT, rev: 2 }, 'desktop', CODE, SYNC_ID);
  assert.deepStrictEqual(Object.keys(fields).sort(), ['ct', 'deleted', 'device', 'encVersion', 'id', 'rev', 'updatedAt']);
  assert.ok(!JSON.stringify(fields).includes('Titkos szöveg') && !('title' in fields) && !('body' in fields), 'bizalmas plaintext nem kerül a Firestore mezőkbe');
  assert.deepStrictEqual(notes.decodeRemoteDocs([fields], CODE, SYNC_ID)[0], { id: 'n', title: 'Cím', body: 'Titkos szöveg', updatedAt: AT, rev: 2, deleted: false, device: 'desktop', legacy: false });

  const legacy = { id: 'old', title: 'Régi', body: 'Legacy', updatedAt: AT, rev: 1, deleted: false, device: 'android' };
  const decodedLegacy = notes.decodeRemoteDocs([legacy], CODE, SYNC_ID)[0];
  assert.strictEqual(decodedLegacy.legacy, true);
  const migration = notes.plan({ notes: [{ id: 'old', title: 'Régi', body: 'Legacy', updatedAt: new Date(AT).toISOString() }], remoteDocs: [decodedLegacy], code: CODE, syncId: SYNC_ID });
  assert.strictEqual(migration.ops.filter((x) => x.type === 'pushDoc').length, 1, 'legacy egyezéskor is teljes titkosított migrációs írás');
  assert.deepStrictEqual(Object.keys(migration.ops.find((x) => x.type === 'pushDoc').fields).sort(), ['ct', 'deleted', 'device', 'encVersion', 'id', 'rev', 'updatedAt']);
  assert.throws(() => notes.decodeRemoteDocs([{ id: 'bad', encVersion: 9, ct: 'x' }], CODE, SYNC_ID), /Ismeretlen/);
  assert.throws(() => notes.decodeRemoteDocs([{ id: 'bad', encVersion: 1, ct: 'x' }], CODE, SYNC_ID), /nem fejthető/);

  const local = { id: 'x', title: 'Desktop', body: 'D', updatedAt: new Date(AT).toISOString() };
  const remoteAndroid = { id: 'x', title: 'Android', body: 'A', updatedAt: AT, device: 'android', deleted: false, legacy: false };
  let p = notes.plan({ notes: [local], remoteDocs: [remoteAndroid], code: CODE, syncId: SYNC_ID });
  assert.strictEqual(p.ops.filter((x) => x.type === 'pushDoc').length, 1, 'egyező időnél desktop nyer Androiddal szemben');
  assert.strictEqual(p.ops.find((x) => x.type === 'pushDoc').fields.updatedAt, AT, 'nincs mesterséges +1 ms');
  p = notes.plan({ notes: [{ id: 'x', title: 'Élő', body: 'x', updatedAt: new Date(AT).toISOString() }], remoteDocs: [{ id: 'x', title: '', body: '', updatedAt: AT, device: 'android', deleted: true, legacy: false }], code: CODE, syncId: SYNC_ID });
  assert.ok(p.ops.some((x) => x.type === 'removeLocal'), 'egyező időnél a törlés nyer');
  assert.strictEqual(notes.roomId(`  ${CODE}  `), SYNC_ID, 'a szobaazonosító a szinkronkód körüli szóközöket figyelmen kívül hagyja');
  const remoteTimed = { id: 'p', title: 'T', body: 'B', updatedAt: AT, device: 'android', deleted: false, legacy: false, _updateTime: '2026-12-30T00:00:00Z' };
  const newerLocal = notes.plan({ notes: [{ id: 'p', title: 'Újabb', body: 'x', updatedAt: new Date(AT + 1).toISOString() }], remoteDocs: [remoteTimed], code: CODE, syncId: SYNC_ID });
  assert.strictEqual(newerLocal.ops.find((x) => x.type === 'pushDoc').expectedRemoteUpdateTime, remoteTimed._updateTime, 'az írás előfeltétellel védi a párhuzamos módosítást');
  const tomb = notes.plan({ notes: [], tombstones: [{ id: 'p', updatedAt: new Date(AT + 5).toISOString() }], remoteDocs: [remoteTimed], code: CODE, syncId: SYNC_ID });
  assert.strictEqual(tomb.ops.find((x) => x.type === 'pushDoc').expectedRemoteUpdateTime, remoteTimed._updateTime, 'a sírkő felküldése is előfeltétellel történik');

  const writes = [];
  const oneWayStore = fakeStore([{ id: 'one', title: 'Helyi', body: 'jegyzet', updatedAt: new Date(AT).toISOString() }]);
  let result = await notes.syncWith({ store: oneWayStore, client: clientWith([], writes), code: `  ${CODE}  ` });
  assert.strictEqual(result.ok, true); assert.strictEqual(writes.length, 1); assert.ok(writes[0].fields.ct); assert.ok(!('title' in writes[0].fields));
  const remote = notes.docFields({ id: 'two', title: 'Telefon', body: 'Szia', updatedAt: AT + 1 }, 'android', CODE, SYNC_ID);
  const twoWayStore = fakeStore([]);
  result = await notes.syncWith({ store: twoWayStore, client: clientWith([remote], []), code: CODE });
  assert.strictEqual(result.ok, true); assert.strictEqual(result.pulled, 1); assert.strictEqual(twoWayStore.state.notes[0].title, 'Telefon');

  const badStore = fakeStore([{ id: 'safe', title: 'Nem módosul', body: 'x', updatedAt: new Date(AT).toISOString() }]);
  result = await notes.syncWith({ store: badStore, client: clientWith([{ id: 'bad', encVersion: 99, ct: 'x', updatedAt: AT }], []), code: CODE });
  assert.strictEqual(result.ok, false); assert.strictEqual(badStore.state.notes[0].title, 'Nem módosul', 'dekódolási hiba előtt nincs helyi módosítás');

  console.log('notes-sync-selftest: minden titkosítási, migrációs, LWW, egyirányú/two-way és hibakezelési teszt rendben');
})().catch((err) => { console.error('notes-sync-selftest HIBA:', err.stack || err); process.exit(1); });
