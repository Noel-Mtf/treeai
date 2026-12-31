'use strict';
/* 0.4.7 – titkosított memória-szinkron önteszt (desktop ↔ Android közös protokoll).
 * Egy memóriaelem a treeaiNotes/{syncId}/memory gyűjteménybe, AES-256-GCM borítékban (encVersion 2) utazik. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-memsync-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const relay = require('../src/main/relay');
const memory = require('../src/main/memory');
const notesSync = require('../src/main/notes-sync');
const ms = require('../src/main/memory-sync');
const CODE = 'árvíztűrő tükörfúrógép';
const SYNC_ID = notesSync.roomId(CODE);

config.initPaths(path.join(tmp, 'userData'));
store.initStore();
vault.initVault();

/* Egyszerű Firestore-utánzat: id → { fields, updateTime } */
function fakeFirestore() {
  const docs = new Map();
  let tick = 0;
  return {
    docs,
    async listPath() { return [...docs.entries()].map(([id, d]) => ({ id, ...d.fields, _updateTime: d.updateTime })); },
    async patchDoc(p, id, fields, precondition) {
      const cur = docs.get(id);
      if (precondition && precondition.exists === false && cur) throw new Error('ALREADY_EXISTS');
      if (precondition && precondition.updateTime && (!cur || cur.updateTime !== precondition.updateTime)) throw new Error('ABORTED');
      tick += 1;
      docs.set(id, { fields: { ...fields }, updateTime: `2026-12-31T19:00:${String(tick).padStart(2, '0')}.000Z` });
    }
  };
}

(async () => {
  /* ---------- 1. Tiszta függvények ---------- */
  assert.strictEqual(ms.DIR, 'memory');
  assert.strictEqual(ms.ENC_VERSION, 2);
  assert.strictEqual(ms.pathFor(CODE), `treeaiNotes/${SYNC_ID}/memory`);
  assert.strictEqual(ms.roomId(CODE), SYNC_ID);

  const item = { id: 'mem_1', scope: 'global', agentId: '', text: 'A felhasználó neve: Noel', createdAt: 1767000000000, updatedAt: 1767000000000, source: 'user' };
  const payload = ms.payloadOf(item);
  assert.deepStrictEqual(payload, { v: 2, id: 'mem_1', scope: 'global', agentId: '', text: 'A felhasználó neve: Noel', createdAt: 1767000000000, updatedAt: 1767000000000, source: 'user' });
  const fields = ms.encryptedFields('mem_1', payload, 1767000000000, false, 'desktop', CODE, SYNC_ID);
  assert.deepStrictEqual(Object.keys(fields).sort(), ['ct', 'deleted', 'device', 'encVersion', 'id', 'rev', 'updatedAt']);
  assert.strictEqual(fields.encVersion, 2);
  assert.strictEqual(fields.device, 'desktop');
  assert.strictEqual(fields.deleted, false);
  assert.ok(!JSON.stringify(fields).includes('Noel'), 'a bizalmas szöveg nem szerepel nyíltan a Firestore mezőkben');
  const dec = ms.decodeRemoteDocs([fields], CODE, SYNC_ID);
  assert.strictEqual(dec.length, 1);
  assert.deepStrictEqual(dec[0].payload, payload);
  assert.strictEqual(dec[0].updatedAt, 1767000000000);
  assert.strictEqual(dec[0].deleted, false);
  assert.throws(() => ms.decodeRemoteDocs([{ id: 'x', encVersion: 1, ct: fields.ct }], CODE, SYNC_ID), /Ismeretlen/, 'régi encVersion elutasítva');
  assert.throws(() => ms.decodeRemoteDocs([{ id: 'x', encVersion: 2 }], CODE, SYNC_ID), /hiányzik/, 'hiányzó ct elutasítva');
  assert.throws(() => ms.decodeRemoteDocs([{ id: 'x', encVersion: 2, ct: 'nemtitkos' }], CODE, SYNC_ID), /nem fejthető/, 'hibás ct elutasítva');
  const back = ms.itemFromPayload(payload);
  assert.strictEqual(back.text, payload.text);
  assert.strictEqual(back.createdAt, new Date(1767000000000).toISOString());
  assert.strictEqual(back.deleted, false);

  /* ---------- 2. plan(): tiszta műveletek ---------- */
  const p1 = ms.plan({ items: [item], state: {}, remoteDocs: [], code: CODE, syncId: SYNC_ID, nowMs: 1767000001000 });
  assert.strictEqual(p1.ops.filter((o) => o.type === 'pushDoc').length, 1, 'új helyi elem felküldése');
  assert.strictEqual(p1.ops.find((o) => o.type === 'pushDoc').expectRemoteMissing, true);
  assert.ok(p1.ops.some((o) => o.type === 'state' && o.id === 'mem_1' && o.syncedAt === 1767000000000));

  const remoteNewer = { id: 'mem_1', payload: { ...payload, text: 'A felhasználó neve: Noel M.' }, updatedAt: 1767000005000, deleted: false, device: 'android', _updateTime: 't1' };
  const p2 = ms.plan({ items: [item], state: {}, remoteDocs: [remoteNewer], code: CODE, syncId: SYNC_ID, nowMs: 1767000010000 });
  const apply = p2.ops.find((o) => o.type === 'applyLocal');
  assert.ok(apply && apply.payload.text === 'A felhasználó neve: Noel M.', 'frissebb távoli elem átvétele');
  assert.ok(!p2.ops.some((o) => o.type === 'pushDoc'), 'nem küld vissza semmit');

  const remoteOlder = { ...remoteNewer, updatedAt: 1766999999000 };
  const p3 = ms.plan({ items: [item], state: {}, remoteDocs: [remoteOlder], code: CODE, syncId: SYNC_ID, nowMs: 1767000010000 });
  const push3 = p3.ops.find((o) => o.type === 'pushDoc');
  assert.ok(push3 && push3.expectedRemoteUpdateTime === 't1', 'régebbi távoli elem felülírása előfeltétellel');

  const sameTimeDesktop = { ...remoteNewer, updatedAt: 1767000000000, device: 'android' };
  const p4 = ms.plan({ items: [item], state: {}, remoteDocs: [sameTimeDesktop], code: CODE, syncId: SYNC_ID, device: 'desktop', nowMs: 1767000010000 });
  const push4 = p4.ops.find((o) => o.type === 'pushDoc');
  assert.ok(push4 && push4.fields.updatedAt === 1767000000001, 'azonos időnél a desktop nyer (updatedAt+1)');

  const tomb = { ...item, deleted: true, updatedAt: 1767000009000 };
  const p5 = ms.plan({ items: [tomb], state: {}, remoteDocs: [remoteNewer], code: CODE, syncId: SYNC_ID, nowMs: 1767000020000 });
  const push5 = p5.ops.find((o) => o.type === 'pushDoc');
  assert.ok(push5 && push5.fields.deleted === true, 'helyi törlés tombstone-ként megy fel');

  const remoteDead = { id: 'mem_1', payload: { ...payload, deleted: true }, updatedAt: 1767000008000, deleted: true, device: 'android', _updateTime: 't2' };
  const p6 = ms.plan({ items: [item], state: {}, remoteDocs: [remoteDead], code: CODE, syncId: SYNC_ID, nowMs: 1767000020000 });
  assert.ok(p6.ops.some((o) => o.type === 'removeLocal' && o.id === 'mem_1'), 'távoli törlés a helyi elemet eltávolítja');

  const p7 = ms.plan({ items: [], state: {}, remoteDocs: [remoteNewer], code: CODE, syncId: SYNC_ID, nowMs: 1767000020000 });
  assert.ok(p7.ops.some((o) => o.type === 'applyLocal' && o.id === 'mem_1'), 'ismeretlen távoli elem felvétele');

  /* ---------- 3. syncWith(): kétirányú szinkron fake Firestore-ral ---------- */
  const a = memory.add({ scope: 'global', text: 'A felhasználó neve: Noel' });
  const b = memory.add({ scope: 'agent:byte', text: 'A Byte szereti a tiszta kódot' });
  const db = fakeFirestore();
  const state = {};
  let r = await ms.syncWith({ store, client: db, code: CODE, state, device: 'desktop', nowMs: Date.now() });
  assert.strictEqual(r.ok, true, 'első szinkron sikeres: ' + JSON.stringify(r));
  assert.strictEqual(r.pushed, 2);
  assert.strictEqual(r.pulled, 0);
  assert.strictEqual(db.docs.size, 2);
  for (const [, d] of db.docs) {
    assert.strictEqual(d.fields.encVersion, 2);
    assert.strictEqual(d.fields.device, 'desktop');
    assert.ok(!JSON.stringify(d.fields).includes('Noel') && !JSON.stringify(d.fields).includes('tiszta kódot'), 'nincs nyílt szöveg a felhőben');
    assert.ok(d.fields.ct.length > 30);
  }
  r = await ms.syncWith({ store, client: db, code: CODE, state, device: 'desktop', nowMs: Date.now() });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.pushed, 0, 'változatlan állapotban nincs újraküldés');
  assert.strictEqual(r.pulled, 0);

  /* Android-oldali írás: frissebb szöveg ugyanahhoz az elemhez (sealRaw, encVersion 2) */
  const future = Date.now() + 60000;
  db.docs.set(a.id, { fields: { id: a.id, updatedAt: future, rev: 1, deleted: false, device: 'android', encVersion: 2, ct: relay.RelayCrypto.sealRaw(CODE, SYNC_ID, { v: 2, id: a.id, scope: 'global', agentId: '', text: 'A felhasználó neve: Noel M.', createdAt: Date.parse(a.createdAt), updatedAt: future, source: 'user' }) }, updateTime: 't9' });
  r = await ms.syncWith({ store, client: db, code: CODE, state, device: 'desktop', nowMs: Date.now() });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.pulled, 1, 'a frissebb távoli elem átjött');
  assert.deepStrictEqual(r.changedIds, [a.id]);
  assert.strictEqual(memory.findItem(a.id).item.text, 'A felhasználó neve: Noel M.');

  /* Távoli törlés (tombstone) */
  const delAt = Date.now() + 120000;
  db.docs.set(b.id, { fields: { id: b.id, updatedAt: delAt, rev: 1, deleted: true, device: 'android', encVersion: 2, ct: relay.RelayCrypto.sealRaw(CODE, SYNC_ID, { v: 2, id: b.id, scope: 'agent:byte', agentId: 'byte', text: '', createdAt: Date.parse(b.createdAt), updatedAt: delAt, source: 'user', deleted: true }) }, updateTime: 't10' });
  r = await ms.syncWith({ store, client: db, code: CODE, state, device: 'desktop', nowMs: Date.now() });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.removed, 1, 'a távoli törlés eltávolította a helyi elemet');
  assert.ok(!memory.findItem(b.id), 'eltűnt a helyi memóriából');

  /* Helyi törlés felküldése tombstone-ként */
  memory.remove(a.id);
  r = await ms.syncWith({ store, client: db, code: CODE, state, device: 'desktop', nowMs: Date.now() });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.pushed, 1, 'a helyi törlés felment');
  assert.strictEqual(db.docs.get(a.id).fields.deleted, true, 'a felhőben tombstone lett');

  /* Hibás kliens → ok:false, hibaüzenet */
  const broken = { async listPath() { throw new Error('hálózati hiba'); }, async patchDoc() { throw new Error('nem hívható'); } };
  r = await ms.syncWith({ store, client: broken, code: CODE, state: {}, device: 'desktop' });
  assert.strictEqual(r.ok, false);
  assert.ok(/hálózati hiba/.test(r.error), 'a hibaüzenet átjön: ' + r.error);
  r = await ms.syncWith({ store, client: db, code: '', state: {} });
  assert.strictEqual(r.ok, false);
  assert.ok(/szinkronkód/i.test(r.error));

  /* ---------- 4. init / configure / status / syncNow ---------- */
  const events = [];
  notesSync.init({ store, vault, dataDir: path.join(tmp, 'data'), emit: () => {} });
  ms.init({ store, vault, dataDir: path.join(tmp, 'data'), emit: (ch, p) => events.push([ch, p]) });
  assert.strictEqual(ms.status().enabled, false);
  assert.strictEqual(ms.status().hasCode, false);
  assert.strictEqual(ms.hasCode(), false);
  let sn = await ms.syncNow();
  assert.strictEqual(sn.ok, false, 'kód és kapcsoló nélkül nem szinkronizál');
  ms.configure({ enabled: true });
  assert.strictEqual(ms.status().enabled, true);
  sn = await ms.syncNow();
  assert.strictEqual(sn.ok, false);
  assert.ok(/szinkronkód/i.test(sn.error), 'bekapcsolva, de kód nélkül: ' + sn.error);
  vault.setBlob('notes_sync_code', CODE);
  assert.strictEqual(ms.hasCode(), true, 'a szinkronkód a jegyzet-szinkron tárolójából jön');
  assert.strictEqual(ms.getCode(), CODE);
  ms.configure({ enabled: false });
  assert.strictEqual(ms.status().enabled, false);
  ms.stop();
  console.log('OK memory-sync-selftest: boríték, plan, kétirányú szinkron, tombstone, állapot');
})().catch((err) => { console.error('HIBA memory-sync-selftest:', err && err.stack ? err.stack : err); process.exit(1); });
