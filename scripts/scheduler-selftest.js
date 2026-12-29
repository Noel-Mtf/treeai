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
  scheduler.init({ dataDir: paths.dataDir, emit, store, runner });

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

  // Perzisztencia fájl létezik
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'scheduled.json')));
  scheduler.stop();
  console.log('Ütemező önteszt OK – számítás, kézi futtatás, automatikus tick, módosítás, törlés, perzisztencia.');
  process.exit(0);
})().catch((err) => {
  console.error('Ütemező önteszt HIBA:', err);
  process.exit(1);
});
