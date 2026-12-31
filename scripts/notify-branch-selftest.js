'use strict';
/* 0.3.1 – Értesítés + elágazás önteszt.
 * (a) Háttérfeladat megszakadásakor megy értesítés (kivéve kézi leállítás és app-bezárás);
 * (b) az értesítés beállítások alapértékei és szanálása;
 * (c) beszélgetés-elágazás (branch.js): új azonosítók, addigi rész átkerül, az eredeti megmarad. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-notify-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const jobs = require('../src/main/jobs');
const branch = require('../src/main/branch');

(async () => {
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();

    /* ---------- (a) jobs.onRunEnd 'aborted' → értesítés ---------- */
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

    // 1) Váratlan megszakadás (pl. a futás leállt, az app nem zárt be): szól.
    let r = jobs.startJob({ agentId: byte.id, title: 'Havi jelentés', instruction: 'Készítsd el a havi jelentést.' });
    assert.strictEqual(r.ok, true, 'a feladat elindult');
    const jobId = r.id;
    const jobConv = r.conversationId;
    active.clear();
    let job = jobs.onRunEnd({ conversationId: jobConv, status: 'aborted', jobId });
    assert.strictEqual(job.status, 'interrupted', 'megszakadt állapot');
    const interrupted = notices.filter((n) => n.kind === 'job-interrupted');
    assert.strictEqual(interrupted.length, 1, 'megszakadásról értesítés ment: ' + JSON.stringify(notices));
    assert.ok(interrupted[0].title.includes('megszakadt') && interrupted[0].title.includes('Havi jelentés'), 'az értesítés címe: ' + interrupted[0].title);
    assert.strictEqual(interrupted[0].jobId, jobId, 'az értesítés tartalmazza a feladat azonosítóját');
    assert.strictEqual(interrupted[0].conversationId, jobConv, 'az értesítés tartalmazza a feladat beszélgetését (kattintásra ez nyílik meg)');

    // 2) Kézi leállítás (cancelRequested): nincs értesítés.
    notices.length = 0;
    r = jobs.startJob({ agentId: byte.id, title: 'Leállítandó munka', instruction: 'Csinálj valamit.' });
    assert.strictEqual(r.ok, true);
    active.clear();
    jobs.cancel(r.id);
    const cancelledJob = jobs.get(r.id);
    assert.strictEqual(cancelledJob.cancelRequested, true, 'a leállítás kérése jelölve');
    notices.length = 0;
    job = jobs.onRunEnd({ conversationId: r.conversationId, status: 'aborted', jobId: r.id });
    assert.strictEqual(job.status, 'cancelled');
    assert.strictEqual(notices.filter((n) => n.kind === 'job-interrupted').length, 0, 'kézi leállításkor nem szól');

    // 3) App bezárása (shuttingDown): nincs értesítés.
    r = jobs.startJob({ agentId: byte.id, title: 'Bezáráskori munka', instruction: 'Csinálj valamit.' });
    assert.strictEqual(r.ok, true);
    active.clear();
    notices.length = 0;
    job = jobs.onRunEnd({ conversationId: r.conversationId, status: 'aborted', jobId: r.id, shuttingDown: true });
    assert.strictEqual(job.status, 'interrupted');
    assert.strictEqual(notices.filter((n) => n.kind === 'job-interrupted').length, 0, 'app-bezáráskor nem szól');

    // 4) A befejezésről és az elakadásról továbbra is szól (regresszió).
    r = jobs.startJob({ agentId: byte.id, title: 'Kész munka', instruction: 'Csinálj valamit.' });
    active.clear();
    notices.length = 0;
    job = jobs.onRunEnd({ conversationId: r.conversationId, status: 'done', text: 'Elkészültem.', jobId: r.id });
    assert.strictEqual(job.status, 'done');
    assert.ok(notices.some((n) => /kész/i.test(n.title) && n.conversationId === r.conversationId), 'befejezéskor értesítés (a beszélgetéssel)');
    r = jobs.startJob({ agentId: byte.id, title: 'Segítséget kérő munka', instruction: 'Csinálj valamit.' });
    active.clear();
    notices.length = 0;
    job = jobs.onRunEnd({ conversationId: r.conversationId, status: 'needs_user', blocked: { kind: 'login', reason: 'Be kell jelentkezni.' }, text: 'Megálltam.', jobId: r.id });
    assert.strictEqual(job.status, 'needs_user');
    assert.ok(notices.some((n) => /elakadt/i.test(n.title) && n.conversationId === r.conversationId), 'segítségkéréskor értesítés');

    // 5) notify:false feladat nem szól.
    r = jobs.startJob({ agentId: byte.id, title: 'Csendes munka', instruction: 'Csinálj valamit.', notify: false });
    active.clear();
    notices.length = 0;
    jobs.onRunEnd({ conversationId: r.conversationId, status: 'aborted', jobId: r.id });
    assert.strictEqual(notices.length, 0, 'notify:false esetén nincs értesítés');

    /* ---------- (b) Értesítés beállítások ---------- */
    const st = store.getSettings();
    assert.ok(st.notifications && st.notifications.enabled === true && st.notifications.sound === true, 'alapértelmezés: értesítés és hang be');
    store.updateSettings({ notifications: { enabled: false, sound: false } });
    assert.strictEqual(store.getSettings().notifications.enabled, false);
    assert.strictEqual(store.getSettings().notifications.sound, false);
    store.updateSettings({ notifications: { enabled: true } });
    assert.strictEqual(store.getSettings().notifications.enabled, true);
    assert.strictEqual(store.getSettings().notifications.sound, false, 'a részleges módosítás nem állítja vissza a másikat');
    store.updateSettings({ notifications: { enabled: 'igen', sound: 0 } });
    assert.strictEqual(store.getSettings().notifications.enabled, true, 'az enabled csak false lehet kikapcsolva');
    assert.strictEqual(store.getSettings().notifications.sound, true, 'a sound csak false lehet kikapcsolva');
    store.updateSettings({ notifications: { enabled: true, sound: true } });

    /* ---------- (c) Elágazás ---------- */
    const src = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Hosszú beszélgetés' });
    src.planMode = true;
    src.compareAgents = ['byte'];
    const ids = [];
    for (let i = 1; i <= 4; i++) { const id = store.uid('msg'); ids.push(id); src.messages.push({ id, role: i % 2 ? 'user' : 'assistant', content: `Üzenet ${i}`, createdAt: store.now() }); }
    src.messages[1].usage = { input: 100, output: 50, costUsd: 0.001 };
    src.messages.push({ id: store.uid('msg'), role: 'assistant', content: 'Futás közbeni', streaming: true, createdAt: store.now() });
    store.saveConversation(src);
    const before = JSON.stringify(store.getConversation(src.id));

    // 1) A 2. üzenettől (inkluzív): 2 üzenet kerül át.
    let b = branch.branchConversation(store.getConversation(src.id), ids[1]);
    assert.strictEqual(b.ok, true, 'az elágazás sikerült: ' + JSON.stringify(b));
    assert.notStrictEqual(b.conversationId, src.id, 'új beszélgetés jött létre');
    assert.strictEqual(b.messageCount, 2);
    const nc = store.getConversation(b.conversationId);
    assert.strictEqual(nc.messages.length, 2, 'csak az addigi rész került át');
    assert.deepStrictEqual(nc.messages.map((m) => m.content), ['Üzenet 1', 'Üzenet 2']);
    assert.strictEqual(nc.title, 'Hosszú beszélgetés – ág', 'a cím „– ág” utótagot kap: ' + nc.title);
    assert.strictEqual(nc.titleAuto, true);
    assert.strictEqual(nc.ownerType, 'agent');
    assert.strictEqual(nc.ownerId, 'bit');
    assert.strictEqual(nc.planMode, true, 'a terv mód beállítása átkerül');
    assert.deepStrictEqual(nc.compareAgents, ['byte'], 'az összehasonlítás beállítása átkerül');
    assert.ok(nc.branchedFrom && nc.branchedFrom.conversationId === src.id && nc.branchedFrom.messageId === ids[1] && nc.branchedFrom.messageCount === 2 && nc.branchedFrom.at, 'a származás mentve: ' + JSON.stringify(nc.branchedFrom));
    for (const m of nc.messages) assert.ok(!ids.includes(m.id), 'az üzenetek új azonosítót kaptak');
    assert.notStrictEqual(nc.messages[0].id, nc.messages[1].id, 'az új azonosítók különbözőek');
    assert.ok(nc.messages[1].usage && nc.messages[1].usage.costUsd === 0.001, 'a használat (költség) átkerül');
    assert.strictEqual(JSON.stringify(store.getConversation(src.id)), before, 'az eredeti beszélgetés változatlan');
    assert.strictEqual(store.listAllConversations().filter((c) => c.id === src.id).length, 1, 'az eredeti megmarad a listában');

    // 2) Az üzenet módosítása az új ágban nem érinti az eredetit (valódi másolat).
    nc.messages[0].content = 'Átírt üzenet az ágban';
    store.saveConversation(nc);
    assert.strictEqual(store.getConversation(src.id).messages[0].content, 'Üzenet 1', 'az eredeti üzenet nem változott');
    const nc2 = store.getConversation(b.conversationId);
    nc2.messages[0].content = 'Még egy átírás';
    assert.strictEqual(nc2.messages[1].content, 'Üzenet 2', 'az ág üzenetei külön objektumok');

    // 3) Üzenet megadása nélkül: a teljes beszélgetés átkerül (a futás közbeni jelölés nélkül).
    b = branch.branchConversation(store.getConversation(src.id));
    assert.strictEqual(b.ok, true);
    assert.strictEqual(b.messageCount, 5, 'a teljes beszélgetés átkerült');
    const full = store.getConversation(b.conversationId);
    assert.ok(!full.messages[4].streaming, 'a futás közbeni jelölés nem kerül át');
    assert.strictEqual(full.branchedFrom.messageId, null);

    // 4) Hibák.
    b = branch.branchConversation(store.getConversation(src.id), 'nincs-ilyen');
    assert.strictEqual(b.ok, false, 'ismeretlen üzenetre hiba');
    assert.ok(b.error && b.error.includes('üzenet'), 'érthető hibaüzenet: ' + b.error);
    assert.strictEqual(branch.branchConversation(null).ok, false);
    const empty = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Üres' });
    b = branch.branchConversation(empty);
    assert.strictEqual(b.ok, false, 'üres beszélgetésből nincs mit átvinni');

    // 5) A cím viselkedése cím nélküli forrásnál.
    const untitled = store.createConversation({ ownerType: 'agent', ownerId: 'byte', title: '' });
    untitled.messages.push({ id: store.uid('msg'), role: 'user', content: 'Szia', createdAt: store.now() });
    b = branch.branchConversation(untitled);
    assert.strictEqual(b.ok, true);
    assert.ok(/ – ág$/.test(b.conversation.title) && b.conversation.title.length > 5, 'cím nélküli forrásnál is van értelmes cím: ' + b.conversation.title);

    console.log('OK – Értesítés és elágazás önteszt: megszakadás/leállítás/bezárás értesítés, beállítások, ág másolat.');
  } catch (err) {
    console.error('Értesítés/elágazás önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
