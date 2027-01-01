'use strict';
/* 0.4.7 – Byte-csapat (közös feladattábla) önteszt: feladat felvétele, csapatvezetői kiosztás,
 * párhuzamos futtatás saját beszélgetésben, eredmény visszaírása, hiba, tábla szövege. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-team-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const team = require('../src/main/team');

config.initPaths(path.join(tmp, 'userData'));
store.initStore();

const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const events = [];
let mode = 'ok';
const runner = {
  activeRuns: new Map(),
  startTurn(convId) {
    if (mode === 'fail') return { ok: false, error: 'A modell hívása nem sikerült.' };
    if (mode === 'errmessage') {
      const c = store.getConversation(convId);
      c.messages.push({ id: store.uid('msg'), role: 'error', content: 'Elakadt a futás', createdAt: store.now() });
      store.saveConversation(c);
      return { ok: true, runId: 'r-err' };
    }
    const runId = 'r-' + Math.random().toString(36).slice(2, 8);
    this.activeRuns.set(runId, true);
    setTimeout(() => {
      const c = store.getConversation(convId);
      const lastUser = (c.messages || []).filter((m) => m.role === 'user').pop();
      assert.ok(lastUser && lastUser.meta && lastUser.meta.teamTaskId, 'a futtatás felhasználói üzenete hordozza a feladat azonosítóját');
      c.messages.push({ id: store.uid('msg'), role: 'assistant', content: `Kész eredmény: ${lastUser.meta.teamTaskId}`, createdAt: store.now() });
      store.saveConversation(c);
      this.activeRuns.delete(runId);
    }, 30);
    return { ok: true, runId };
  },
  stopRun(runId) { this.activeRuns.delete(runId); }
};

team.init({ dataDir, emit: (ch, p) => events.push([ch, p]), store, runner });

(async () => {
  /* ---------- 1. Tagok ---------- */
  const b = team.board();
  assert.ok(b.members.some((m) => m.id === 'byte' && m.name === 'Byte'), 'a beépített TreeByte a csapat tagja');
  assert.ok(!b.members.some((m) => m.id === 'bit'), 'a TreeBit nem csapattag');
  assert.deepStrictEqual(b.stats, { todo: 0, doing: 0, done: 0, error: 0 });

  const second = store.createAgent({ kind: 'byte', name: 'TesztByte', emoji: '🧪', tagline: 'teszt' });
  assert.ok(second && second.kind === 'byte');
  assert.strictEqual(team.board().members.length, 2, 'két TreeByte van a csapatban');

  /* ---------- 2. Feladat felvétele és kiosztás ---------- */
  const t1 = team.addTask({ title: 'Elemzés', brief: 'Részletes elemzés a jelentéshez', assignee: '', createdBy: 'user' });
  assert.ok(t1.id.startsWith('team_'));
  assert.strictEqual(t1.status, 'todo');
  assert.strictEqual(t1.assignee, '', 'kiosztás előtt nincs felelőse');
  assert.strictEqual(team.addTask({ title: '', brief: 'Csak a brief első sora\nmásodik sor', createdBy: 'bit:bit' }).title, 'Csak a brief első sora', 'üres cím a brief első sorából');
  const d = team.dispatch();
  assert.strictEqual(d.assigned, 2, 'a csapatvezető mindkét feladatot kiosztotta');
  assert.ok(['byte', second.id].includes(team.getTask(t1.id).assignee), 'TreeByte kapta');
  assert.notStrictEqual(team.getTask(t1.id).assignee, 'bit', 'TreeBit nem kaphat munkát');
  assert.throws(() => team.assignTask(t1.id, 'bit'), /TreeByte/, 'TreeBit kiosztása elutasítva');
  assert.throws(() => team.assignTask(t1.id, 'nincsilyen'), /Nincs ilyen/, 'ismeretlen ügynök elutasítva');
  assert.throws(() => team.assignTask('nincsilyen', 'byte'), /Nincs ilyen csapadfeladat/);
  const re = team.assignTask(t1.id, second.id);
  assert.strictEqual(re.assignee, second.id, 'átosztás működik');
  assert.ok(team.pickAssignee() === 'byte' || team.pickAssignee() === second.id);

  /* ---------- 3. Futtatás saját beszélgetésben ---------- */
  events.length = 0;
  const r1 = await team.runTask(t1.id);
  assert.strictEqual(r1.ok, true, 'a futtatás sikerült: ' + JSON.stringify(r1));
  assert.strictEqual(r1.status, 'done');
  assert.ok(r1.result.includes('Kész eredmény'), 'az eredmény az utolsó asszisztens üzenetből jön');
  const done = team.getTask(t1.id);
  assert.strictEqual(done.status, 'done');
  assert.ok(done.conversationId, 'saját beszélgetés jött létre');
  const conv = store.getConversation(done.conversationId);
  assert.ok(conv && conv.title === 'Csapat: Elemzés', 'a beszélgetés címe „Csapat: …”');
  assert.ok(conv.ownerId === done.assignee, 'a beszélgetés a felelős TreeByte-é');
  assert.ok(done.startedAt && done.finishedAt, 'van kezdés és befejezés');
  assert.ok(events.some((e) => e[0] === 'team:run' && e[1].status === 'done' && e[1].id === t1.id), 'team:run esemény kész állapottal');
  assert.ok(events.some((e) => e[0] === 'team:changed'), 'team:changed esemény');
  assert.deepStrictEqual(team.board().stats, { todo: 1, doing: 0, done: 1, error: 0 });

  /* ---------- 4. Párhuzamos táblafuttatás ---------- */
  const t3 = team.addTask({ title: 'Második', brief: 'Feladat', assignee: '', createdBy: 'byte:byte' });
  const t4 = team.addTask({ title: 'Harmadik', brief: 'Feladat', assignee: '', createdBy: 'board' });
  const rb = await team.runBoard({ parallel: 3, wait: true });
  assert.strictEqual(rb.ok, true);
  assert.strictEqual(rb.results.length, 3, 'három nyitott feladat futott le');
  assert.ok(rb.results.every((r) => r.ok), 'mindhárom sikeres');
  assert.strictEqual(team.getTask(t3.id).status, 'done');
  assert.strictEqual(team.getTask(t4.id).status, 'done');
  const rb2 = await team.runBoard({ parallel: 3, wait: true });
  assert.ok(rb2.message.includes('Nincs futtatható'), 'nincs több nyitott feladat');
  assert.deepStrictEqual(team.board().stats, { todo: 0, doing: 0, done: 4, error: 0 });

  /* ---------- 5. Hibaágak ---------- */
  const t5 = team.addTask({ title: 'Bukó', brief: 'Hiba lesz', assignee: 'byte', createdBy: 'user' });
  mode = 'fail';
  const r5 = await team.runTask(t5.id);
  assert.strictEqual(r5.ok, false);
  assert.strictEqual(team.getTask(t5.id).status, 'error');
  assert.ok(/nem sikerült/.test(team.getTask(t5.id).error), 'a hibaüzenet bekerül: ' + team.getTask(t5.id).error);
  mode = 'errmessage';
  const r6 = await team.runTask(t5.id);
  assert.strictEqual(r6.ok, false);
  assert.ok(/Elakadt/.test(r6.error), 'a hibaüzenet üzenetből is jön: ' + r6.error);
  mode = 'ok';

  /* ---------- 6. Tábla szövege, törlés, kész törlése ---------- */
  const txt = team.boardText();
  assert.ok(txt.includes('Byte-csapat közös feladattáblája'), 'a tábla szövege megvan');
  assert.ok(txt.includes('Elemzés') && txt.includes('kész'), 'a kész feladat is benne van');
  assert.ok(txt.includes('hiba'), 'a hibás állapot is benne van');
  const c = team.clearDone();
  assert.strictEqual(c.removed, 5, 'a kész és hibás feladatok törölve');
  assert.strictEqual(team.list().length, 0);
  assert.strictEqual(team.boardText(), '', 'üres táblánál nincs szöveg');
  const t7 = team.addTask({ title: 'Törlendő', brief: 'x', assignee: '', createdBy: 'user' });
  assert.deepStrictEqual(team.removeTask(t7.id), { ok: true });
  assert.deepStrictEqual(team.removeTask(t7.id), { ok: false });

  /* ---------- 7. Tartósság (team.json újratöltés) ---------- */
  const t8 = team.addTask({ title: 'Megmarad', brief: 'lemezre kerül', assignee: 'byte', createdBy: 'user' });
  assert.ok(fs.existsSync(path.join(dataDir, 'team.json')), 'team.json létrejött');
  team.init({ dataDir, emit: () => {}, store, runner });
  assert.ok(team.getTask(t8.id), 'újraindítás után is megvan a feladat');
  assert.strictEqual(team.getTask(t8.id).title, 'Megmarad');

  console.log('OK team-selftest: tábla, kiosztás, párhuzamos futtatás, hiba, törlés, tartósság');
})().catch((err) => { console.error('HIBA team-selftest:', err && err.stack ? err.stack : err); process.exit(1); });
