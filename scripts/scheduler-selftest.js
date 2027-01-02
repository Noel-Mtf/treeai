'use strict';
/* Ütemezett feladatok önteszt: valódi store + agent-runner + demó modell, Electron nélkül. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-sched-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');

const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const { createRunner } = require('../src/main/agent-runner');
const scheduler = require('../src/main/scheduler');

const events = [];
const emit = (channel, payload) => events.push({ channel, payload });

async function waitFor(fn, timeout = 15000, label = 'feltétel') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Időtúllépés: ${label}`);
}

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();
  const runner = createRunner({
    emit,
    rpc: async () => ({}),
    requestApproval: async () => ({ approved: true }),
    requestSecret: async () => ({ ok: false }),
    getActiveBrowserTarget: async () => null,
    fillSecretInPage: async () => ({ ok: false })
  });
  const notifications = [];
  scheduler.init({ dataDir: paths.dataDir, emit, store, runner, notify: (n) => notifications.push(n) });

  const agent = store.listAgents()[0];
  assert.ok(agent, 'van alapértelmezett ügynök');

  // Ütemezés-számítás
  const daily = scheduler.computeNext({ frequency: { type: 'daily', time: '09:30' } }, Date.parse('2026-01-01T08:00:00'));
  assert.strictEqual(new Date(daily).getHours(), 9);
  const weekly = scheduler.computeNext({ frequency: { type: 'weekly', weekday: 1, time: '08:00' } }, Date.parse('2026-01-01T08:00:00'));
  assert.strictEqual(new Date(weekly).getDay(), 1);
  const interval = scheduler.computeNext({ frequency: { type: 'interval', everyMinutes: 30 } }, 1000000);
  assert.strictEqual(Date.parse(interval), 1000000 + 30 * 60000);

  const task = scheduler.addTask({
    title: 'Reggeli köszöntés',
    prompt: 'Szia!',
    agentId: agent.id,
    frequency: { type: 'interval', everyMinutes: 1 },
    enabled: true
  });
  assert.ok(task.id && task.nextRunAt, 'a feladat létrejött és van következő futása');

  // Kézi futtatás
  const res = await scheduler.runNow(task.id);
  assert.ok(res.ok, `a futtatás sikerült: ${JSON.stringify(res)}`);
  assert.ok(String(res.result).length > 5, 'van eredmény');
  assert.ok(res.conversationId, 'létrejött a beszélgetés');
  assert.ok(store.getConversation(res.conversationId), 'a beszélgetés mentve van');
  let saved = scheduler.getTask(task.id);
  assert.strictEqual(saved.lastStatus, 'ok');
  assert.strictEqual(saved.runs.length, 1);
  assert.ok(Date.parse(saved.nextRunAt) > Date.now(), 'a következő futás a jövőben van');
  assert.ok(events.some((e) => e.channel === 'schedule:run'), 'esemény érkezett a futásról');

  // Automatikus pörgetés: lejártra állítjuk a következő futást, a tick indítja
  saved.nextRunAt = new Date(Date.now() - 1000).toISOString();
  await scheduler.tick();
  await waitFor(() => scheduler.getTask(task.id).runs.length >= 2, 20000, 'automatikus futás');
  saved = scheduler.getTask(task.id);
  assert.strictEqual(saved.lastStatus, 'ok');
  assert.ok(saved.runs.length >= 2);

  // Módosítás, kikapcsolás, törlés
  const upd = scheduler.updateTask(task.id, { enabled: false, title: 'Reggeli köszöntés 2' });
  assert.strictEqual(upd.enabled, false);
  scheduler.deleteTask(task.id);
  assert.strictEqual(scheduler.list().length, 0);

  /* ---------- 0.4.7: feltételes (figyelő) feladatok ---------- */
  assert.deepStrictEqual(scheduler.normalizeCondition(undefined), { mode: 'always', text: '' }, 'alapértelmezés: minden futáskor');
  assert.deepStrictEqual(scheduler.normalizeCondition({ mode: 'bogus', text: 'x' }), { mode: 'always', text: '' }, 'ismeretlen mód → always');
  assert.deepStrictEqual(scheduler.normalizeCondition({ mode: 'contains', text: '   ' }), { mode: 'always', text: '' }, 'üres szövegű contains → always');
  assert.deepStrictEqual(scheduler.normalizeCondition({ mode: 'contains', text: '  eső  ' }), { mode: 'contains', text: 'eső' }, 'szöveg levágva');
  assert.strictEqual(scheduler.normalizeCondition({ mode: 'contains', text: 'x'.repeat(300) }).text.length, 200, 'legfeljebb 200 karakter');
  assert.deepStrictEqual(scheduler.normalizeCondition({ mode: 'changed' }), { mode: 'changed', text: '' }, 'a changed-hez nem kell szöveg');
  assert.strictEqual(scheduler.describeCondition({ condition: { mode: 'always' } }), 'minden futáskor szól');
  assert.strictEqual(scheduler.describeCondition({ condition: { mode: 'changed' } }), 'csak ha változott (új vagy más eredmény)');
  assert.strictEqual(scheduler.describeCondition({ condition: { mode: 'contains', text: 'eső' } }), 'csak ha az eredmény tartalmazza: „eső”');
  assert.strictEqual(scheduler.describeCondition({ condition: { mode: 'not_contains', text: 'hiba' } }), 'csak ha az eredmény nem tartalmazza: „hiba”');
  assert.strictEqual(scheduler.hashText('  Szia   Világ '), scheduler.hashText('szia világ'), 'a hash a kis-nagybetűtől és a szóközöktől független');
  assert.notStrictEqual(scheduler.hashText('egyik'), scheduler.hashText('másik'));

  const base = { prompt: 'Szia!', agentId: agent.id, frequency: { type: 'interval', everyMinutes: 60 }, enabled: true };
  const cTask = scheduler.addTask({ ...base, title: 'Esős figyelő', condition: { mode: 'contains', text: 'nemáletezik_szó' } });
  assert.strictEqual(cTask.condition.mode, 'contains', 'a feltétel mentve');
  assert.strictEqual(cTask.conditionLabel, 'csak ha az eredmény tartalmazza: „nemáletezik_szó”');
  const cRes = await scheduler.runNow(cTask.id);
  assert.strictEqual(cRes.ok, true, 'a futás lefutott');
  assert.strictEqual(cRes.skipped, true, 'a feltétel nem teljesült → kihagyva (nem szólt)');
  assert.strictEqual(cRes.conditionMet, false);
  assert.ok(cRes.conditionNote && cRes.conditionNote.includes('nemáletezik_szó'), 'van magyarázat: ' + cRes.conditionNote);
  assert.strictEqual(scheduler.getTask(cTask.id).lastConditionMet, false);
  assert.ok(!notifications.some((n) => n.taskId === cTask.id), 'nem teljesült feltételnél nincs értesítés');
  assert.ok(events.some((e) => e.channel === 'schedule:run' && e.payload.id === cTask.id && e.payload.conditionMet === false), 'a futás eseménye jelzi a feltételt');

  // contains: találat a valódi (demó) válasz egy szavára
  const word = String(res.result).replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).find((w) => w.length >= 4);
  assert.ok(word, 'van szó a demó válaszban');
  const cTask2 = scheduler.addTask({ ...base, title: 'Találat figyelő', condition: { mode: 'contains', text: word } });
  notifications.length = 0;
  const cRes2 = await scheduler.runNow(cTask2.id);
  assert.strictEqual(cRes2.ok, true);
  assert.ok(!cRes2.skipped, 'a tartalmazó feltétel teljesült');
  assert.strictEqual(cRes2.conditionMet, true);
  assert.strictEqual(scheduler.getTask(cTask2.id).lastConditionMet, true);
  assert.ok(notifications.some((n) => n.taskId === cTask2.id), 'teljesült feltételnél jön értesítés');

  // not_contains: ha az eredmény tartalmazza a tiltott szót → kihagyva
  const cTask3 = scheduler.addTask({ ...base, title: 'Tiltó figyelő', condition: { mode: 'not_contains', text: word } });
  const cRes3 = await scheduler.runNow(cTask3.id);
  assert.strictEqual(cRes3.skipped, true, 'a tiltott szó benne van → nem szól');
  assert.strictEqual(cRes3.conditionMet, false);

  // changed: először szól, utána ugyanarra az eredményre már nem
  const chTask = scheduler.addTask({ ...base, title: 'Változás figyelő', condition: { mode: 'changed' } });
  const ch1 = await scheduler.runNow(chTask.id);
  assert.strictEqual(ch1.ok, true);
  assert.ok(!ch1.skipped, 'első futáskor (még nincs előző eredmény) szól');
  assert.ok(scheduler.getTask(chTask.id).lastHash, 'az eredmény hash-e elmentve');
  const ch2 = await scheduler.runNow(chTask.id);
  assert.strictEqual(ch2.ok, true);
  assert.strictEqual(ch2.skipped, true, 'változatlan eredményre nem szól újra');
  assert.strictEqual(ch2.conditionMet, false);
  // Ha megváltozik az eredmény (más hash), ismét szól
  scheduler.updateTask(chTask.id, { lastHash: scheduler.hashText('valami egészen más') });
  const ch3 = await scheduler.runNow(chTask.id);
  assert.ok(!ch3.skipped, 'megváltozott eredménynél újra szól');
  assert.strictEqual(ch3.conditionMet, true);

  // A feltétel módosítása megőrzi a többit, és a törlés is megy
  const cUpd = scheduler.updateTask(cTask.id, { condition: { mode: 'changed' } });
  assert.strictEqual(cUpd.condition.mode, 'changed', 'a mód átállítva');
  assert.strictEqual(scheduler.describeCondition(cUpd), 'csak ha változott (új vagy más eredmény)');
  for (const id of [cTask.id, cTask2.id, cTask3.id, chTask.id]) scheduler.deleteTask(id);
  assert.strictEqual(scheduler.list().length, 0, 'a feltételes feladatok törölve');

  // Perzisztencia fájl létezik
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'scheduled.json')));
  scheduler.stop();
  console.log('Ütemező önteszt OK – számítás, kézi futtatás, automatikus tick, módosítás, törlés, perzisztencia.');
  process.exit(0);
})().catch((err) => {
  console.error('Ütemező önteszt HIBA:', err);
  process.exit(1);
});
