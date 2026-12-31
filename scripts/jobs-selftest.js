'use strict';
/* Háttérfeladatok önteszt (0.3.0): indítás, elakadás → folytatás, megszakítás → checkpoint → folytatás, leállítás, törlés. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-jobs-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const jobs = require('../src/main/jobs');

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const events = [];
  const notices = [];
  const active = new Map();
  let seq = 0;
  const runnerStub = {
    activeRuns: active,
    startTurn(conversationId) { const runId = `run_${++seq}`; active.set(runId, { conversationId }); return { ok: true, runId }; },
    stopRun(runId) { active.delete(runId); }
  };
  jobs.init({ dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }), notify: (n) => notices.push(n), runner: runnerStub });
  const byte = store.getAgent('byte');

  // Kiinduló beszélgetés (innen kérték a munkát: ide megy vissza az eredmény)
  const origin = store.createConversation({ ownerType: 'agent', ownerId: byte.id, title: 'Eredeti beszélgetés' });

  // 1) Indítás: létrejön a saját beszélgetés és a feladat futni kezd
  let r = jobs.startJob({ agentId: byte.id, title: 'Számla feldolgozása', instruction: 'Dolgozd fel a legújabb számlát.', origin: { conversationId: origin.id, agentId: byte.id } });
  assert.strictEqual(r.ok, true, `a feladat elindult: ${JSON.stringify(r)}`);
  const jobId = r.id;
  assert.ok(r.conversationId && r.conversationId !== origin.id, 'a feladat saját beszélgetést kapott');
  let job = jobs.get(jobId);
  assert.strictEqual(job.status, 'running');
  assert.strictEqual(active.size, 1, 'a futtató elindította a kört');
  const conv = store.getConversation(r.conversationId);
  assert.ok(conv.messages.some((m) => m.role === 'user' && m.content.includes('számlát')), 'a feladat leírása bekerült a beszélgetésbe');
  assert.strictEqual(jobs.startJob({ agentId: byte.id, instruction: '' }).ok, false, 'üres leírásra nem indul feladat');

  // 2) Elakadás (CAPTCHA): a feladat válaszra vár, szól a felületnek és az eredetinek
  const blocked = { kind: 'captcha', reason: 'Az oldal CAPTCHA-t kér.', url: 'https://shop.example.com' };
  job = jobs.onRunEnd({ conversationId: r.conversationId, status: 'needs_user', blocked, text: 'Megálltam.', jobId });
  assert.strictEqual(job.status, 'needs_user');
  assert.ok(job.waiting && job.waiting.kind === 'captcha', 'az elakadás oka mentve van');
  assert.ok(notices.some((n) => /elakadt/i.test(n.title)), 'értesítés ment az elakadásról');
  const originAfter = store.getConversation(origin.id);
  assert.ok(originAfter.messages.some((m) => m.role === 'assistant' && /elakadt/i.test(m.content)), 'az eredeti beszélgetésben megjelent az értesítés');
  assert.strictEqual(jobs.publicState().counts.needs_user, 1, 'az állapot számlálója mutatja a segítségre váró feladatot');
  active.clear();

  // 3) Folytatás válasszal: a válasz bekerül a beszélgetésbe, a feladat újra fut
  r = jobs.resume(jobId, { answer: 'Kész, megoldottam a CAPTCHA-t.' });
  assert.strictEqual(r.ok, true, `a folytatás elindult: ${JSON.stringify(r)}`);
  job = jobs.get(jobId);
  assert.strictEqual(job.status, 'running');
  assert.strictEqual(job.resumeCount, 1);
  assert.strictEqual(job.waiting, null);
  const conv2 = store.getConversation(r.job.conversationId);
  assert.ok(conv2.messages.some((m) => m.role === 'user' && m.content.includes('CAPTCHA')), 'a válasz bekerült a beszélgetésbe');
  assert.ok(events.some((e) => e.ch === 'message:added'), 'a felület értesült az új üzenetről');

  // 4) Megszakítás (pl. az app bezárult): checkpoint marad, a feladat megszakadt állapotba kerül
  assert.strictEqual(jobs.saveCheckpoint(r.job.conversationId, { agentId: byte.id, round: 3, steps: 7, messages: [{ role: 'user', content: 'Dolgozd fel a legújabb számlát.' }] }), true);
  assert.ok(jobs.loadCheckpoint(r.job.conversationId), 'a checkpoint visszaolvasható');
  job = jobs.onRunEnd({ conversationId: r.job.conversationId, status: 'aborted', jobId });
  assert.strictEqual(job.status, 'interrupted', 'megszakítás után folytatható');
  assert.ok(jobs.loadCheckpoint(r.job.conversationId), 'a checkpoint megmaradt');
  active.clear();

  // 5) Újraindítás után: a futás közben megszakadt feladat „megszakadt” lesz, és folytatható
  job.status = 'running'; job.cancelRequested = false;
  const rec = jobs.recoverOnStartup({ autoResume: false });
  assert.ok(rec.recovered.some((j) => j.id === jobId), 'a megszakadt feladat felkerült a folytathatók közé');
  assert.strictEqual(jobs.get(jobId).status, 'interrupted');
  r = jobs.resume(jobId, { answer: '' });
  assert.strictEqual(r.ok, true, 'üres válasszal is folytatható');
  assert.strictEqual(jobs.get(jobId).resumeCount, 2);

  // 6) Befejezés: kész állapot, eredmény, az eredeti beszélgetés megkapja az összefoglalót
  job = jobs.onRunEnd({ conversationId: jobs.get(jobId).conversationId, status: 'done', text: 'Elkészültem: 3 számla feldolgozva.', jobId });
  assert.strictEqual(job.status, 'done');
  assert.ok(job.result.includes('3 számla'), 'az eredmény mentve van');
  assert.ok(jobs.loadCheckpoint(job.conversationId) === null, 'kész feladatnál a checkpoint törlődik');
  const originDone = store.getConversation(origin.id);
  assert.ok(originDone.messages.some((m) => m.role === 'assistant' && /Háttérfeladat kész/.test(m.content) && /3 számla/.test(m.content)), 'az eredeti beszélgetés megkapta az eredményt');
  assert.ok(notices.some((n) => /kész/i.test(n.title)), 'értesítés ment a kész feladatról');
  assert.strictEqual(jobs.resume(jobId).ok, false, 'a kész feladat nem folytatható');

  // 7) Leállítás futás közben, majd törlés
  r = jobs.startJob({ agentId: byte.id, title: 'Hosszú munka', instruction: 'Csinálj valamit sokáig.' });
  const j2 = r.id;
  assert.strictEqual(jobs.get(j2).status, 'running');
  assert.strictEqual(jobs.cancel(j2).ok, true);
  assert.strictEqual(jobs.get(j2).cancelRequested, true, 'leállítás kérése beállítva');
  job = jobs.onRunEnd({ conversationId: r.conversationId, status: 'aborted', jobId: j2 });
  assert.strictEqual(job.status, 'cancelled', 'a leállított feladat leállt');
  assert.strictEqual(jobs.remove(j2).ok, true);
  assert.strictEqual(jobs.get(j2), null);
  assert.strictEqual(jobs.remove('job_nincs').ok, false);

  // 8) Állapot és perzisztencia
  const st = jobs.publicState();
  assert.strictEqual(st.total, 1);
  assert.strictEqual(st.counts.done, 1);
  assert.ok(st.jobs[0].title && st.jobs[0].conversationId, 'a nyilvános állapot tartalmazza a feladat adatait');
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'jobs.json')), 'a jobs.json létezik');
  jobs._reset();
  jobs.init({ dataDir: paths.dataDir, emit: () => {}, runner: runnerStub });
  assert.strictEqual(jobs.list().length, 1, 'újraindítás után visszatöltődtek a feladatok');
  console.log('Háttérfeladatok önteszt OK – indítás, elakadás és folytatás, megszakítás és checkpoint, újraindítás, befejezés, leállítás, törlés, perzisztencia.');
  process.exit(0);
})().catch((err) => { console.error('Háttérfeladatok önteszt HIBA:', err); process.exit(1); });
