'use strict';
const assert = require('assert');
const collab = require('../src/main/collab-docs');

class FakeClient {
  constructor() { this.paths = new Map(); this.clock = 0; }
  key(p, id) { return `${p}/${id}`; }
  async listPath(p) { const out = []; for (const [k, v] of this.paths) if (k.startsWith(`${p}/`)) out.push({ ...v }); return out; }
  async patchDoc(p, id, fields, pre = {}) {
    const k = this.key(p, id); const old = this.paths.get(k);
    if (pre.exists === false && old) throw new Error('already exists');
    if (pre.updateTime && (!old || old._updateTime !== pre.updateTime)) throw new Error('precondition failed');
    this.clock++; this.paths.set(k, { ...fields, _id: id, _updateTime: `t${this.clock}` });
  }
  async deleteDoc(p, id) { this.paths.delete(this.key(p, id)); }
}
function check(ok, msg) { assert.ok(ok, msg); }
(async () => {
  let n = 0;
  const code = collab.generateCode(); check(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code), 'kódformátum'); check(!/[01IO]/.test(code), 'egyértelmű ábécé'); n += 2;
  assert.strictEqual(collab.normalizeCode(' abcd-ef  '), 'ABCDEF'); assert.strictEqual(collab.normalizeCode('abc'), ''); n += 2;

  const c = new FakeClient(); const base = { kind: 'docs', id: 'doc-1', title: 'Cím', payload: 'titkos tartalom', rev: 1, updatedAt: 1000, author: 'A' };
  let r = await collab.putItem({ client: c, code: 'ABCD-EFGH', item: base }); assert.strictEqual(r.ok, true); n++;
  const stored = (await c.listPath(collab.itemsPath('ABCD-EFGH')))[0]; check(stored.ct && !JSON.stringify(stored).includes('titkos'), 'nincs plaintext'); n++;
  r = await collab.listItems({ client: c, code: 'ABCD-EFGH' }); assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.items[0].payload, base.payload); n++;

  const huge = 'x'.repeat(800000); r = await collab.putItem({ client: c, code: 'ABCD-EFGH', item: { ...base, id: 'huge', payload: huge, rev: 1, updatedAt: 1001 } }); assert.strictEqual(r.ok, true); const chunks = await c.listPath(collab.chunksPath('ABCD-EFGH')); check(chunks.length > 1, 'darabolás'); n += 2;
  r = await collab.getItem({ client: c, code: 'ABCD-EFGH', id: 'huge' }); assert.strictEqual(r.item.payload, huge); n++;

  const first = { ...base, id: 'conflict', payload: 'első', rev: 1, updatedAt: 2000 }; assert.strictEqual((await collab.putItem({ client: c, code: 'ABCD-EFGH', item: first })).ok, true);
  const second = { ...first, payload: 'második' }; r = await collab.putItem({ client: c, code: 'ABCD-EFGH', item: second }); check(r.conflict && r.remote.payload === 'első', 'ütközés'); n++;

  r = await collab.addComment({ client: c, code: 'ABCD-EFGH', kind: 'docs', id: 'doc-1', comment: { id: 'c1', author: 'A', text: 'Megjegyzés', at: 10 } }); check(r.ok, 'komment írás'); r = await collab.listComments({ client: c, code: 'ABCD-EFGH', kind: 'docs', id: 'doc-1' }); assert.strictEqual(r.comments[0].text, 'Megjegyzés'); await collab.deleteComment({ client: c, code: 'ABCD-EFGH', kind: 'docs', id: 'doc-1', commentId: 'c1' }); r = await collab.listComments({ client: c, code: 'ABCD-EFGH', kind: 'docs', id: 'doc-1' }); assert.strictEqual(r.comments.length, 0); n++;

  r = await collab.setPresence({ client: c, code: 'ABCD-EFGH', user: { id: 'u', name: 'U', color: '#fff' }, item: { kind: 'docs', id: 'doc-1' } }); check(r.ok, 'jelenlét írás'); r = await collab.listPresence({ client: c, code: 'ABCD-EFGH' }, Date.now()); assert.strictEqual(r.users[0].name, 'U'); r = await collab.listPresence({ client: c, code: 'ABCD-EFGH' }, Date.now() + 61000); assert.strictEqual(r.users.length, 0); n++;

  await collab.deleteItem({ client: c, code: 'ABCD-EFGH', id: 'huge', at: 3000 }); check((await c.listPath(collab.chunksPath('ABCD-EFGH'))).every((x) => x.parent !== 'huge'), 'darabok törlése'); n++;
  const wrongCodeClient = { async listPath(p) { return p.endsWith('/items') ? await c.listPath(collab.itemsPath('ABCD-EFGH')) : await c.listPath(p); }, async patchDoc() {}, async deleteDoc() {} };
  r = await collab.listItems({ client: wrongCodeClient, code: 'ZZZZ-YYYY' }); check(!r.ok, 'rossz kód hibája'); n++;
  console.log(`OK collab-docs (${n} ellenőrzés)`);
})().catch((err) => { console.error('HIBA ' + (err.stack || err)); process.exit(1); });
