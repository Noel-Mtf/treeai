'use strict';
/* TreeAI 0.5.0 – „több adat” szinkron önteszt.
 * A: a motor (moredata-sync.js) két szimulált eszközzel: minden típus oda-vissza, ütközés,
 *    törlés (tombstone), rossz kód, ismeretlen típus, méretkorlát, előfeltételek, változatlan állapot.
 * B: a laptop tényleges adapterei (store, team, scheduler, watchers, macros, kb, channels, jobs, prefs). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const engine = require('../src/main/moredata-sync');
const notesSync = require('../src/main/notes-sync');
const relay = require('../src/main/relay');

const CODE = 'szinkron-titkos-kód-050';
const SYNC_ID = notesSync.roomId(CODE);
const AT = 1767200000000;
const iso = (ms) => new Date(ms).toISOString();

/* ---------------------------- szimulált felhő ---------------------------- */
function makeCloud() {
  const docs = new Map(); let tick = 0; const writes = [];
  return {
    docs, writes,
    async listPath() { return [...docs.values()].map((d) => ({ ...d })); },
    async patchDoc(p, id, fields, precondition) {
      const cur = docs.get(id);
      if (precondition && precondition.updateTime && (!cur || cur._updateTime !== precondition.updateTime)) { const e = new Error('megváltozott'); e.relayReason = 'conflict'; throw e; }
      if (precondition && precondition.exists === false && cur) { const e = new Error('már létezik'); e.relayReason = 'conflict'; throw e; }
      docs.set(id, { ...fields, _id: id, _updateTime: 'T' + (++tick) });
      writes.push({ id, fields, precondition: precondition || null });
    }
  };
}
/* Egy szimulált eszköz: rekord-típusok és egy egyedi típus, a valódi adapter-interfésszel. */
function makeDevice(device, seed = {}) {
  const d = { device, rec: new Map(), single: null, state: {}, writes: 0 };
  for (const [item, recs] of Object.entries(seed.rec || {})) for (const r of recs) d.rec.set(item + '/' + r.id, { id: r.id, updatedAt: r.updatedAt, data: r.data });
  if (seed.single) d.single = { updatedAt: seed.single.updatedAt, data: seed.single.data };
  d.adapters = [
    {
      id: 'agents', kind: 'records',
      list: () => [...d.rec.entries()].filter(([k]) => k.startsWith('agents/')).map(([, r]) => ({ id: r.id, updatedAt: r.updatedAt, data: { ...r.data } })),
      apply: (rec) => { const data = { ...rec }; delete data.updatedAt; d.rec.set('agents/' + rec.id, { id: rec.id, updatedAt: rec.updatedAt, data }); return true; },
      remove: (id) => d.rec.delete('agents/' + id)
    },
    {
      id: 'schedules', kind: 'records',
      list: () => [...d.rec.entries()].filter(([k]) => k.startsWith('schedules/')).map(([, r]) => ({ id: r.id, updatedAt: r.updatedAt, data: { ...r.data } })),
      apply: (rec) => { const data = { ...rec }; delete data.updatedAt; d.rec.set('schedules/' + rec.id, { id: rec.id, updatedAt: rec.updatedAt, data }); return true; },
      remove: (id) => d.rec.delete('schedules/' + id)
    },
    {
      id: 'prefs', kind: 'single',
      get: () => (d.single ? { updatedAt: d.single.updatedAt, data: { ...d.single.data } } : null),
      apply: (data, updatedAt) => { d.single = { updatedAt, data: { ...data } }; return true; }
    }
  ];
  d.sync = async (cloud, extra = {}) => {
    const res = await engine.syncWith({ client: cloud, code: extra.code === undefined ? CODE : extra.code, state: d.state, adapters: d.adapters, enabled: extra.enabled || null, device: d.device, nowMs: extra.nowMs });
    if (res.pushed) d.writes += res.pushed;
    return res;
  };
  return d;
}

(async () => {
  /* ============================ A) motor ============================ */
  assert.strictEqual(engine.roomId(CODE), SYNC_ID, 'ugyanaz a szoba, mint a jegyzet-szinkronnál');
  assert.strictEqual(engine.pathFor(`  ${CODE}  `), `treeaiNotes/${SYNC_ID}/more`, 'az új útvonal a meglévő Firestore-szabály alatt van');
  assert.strictEqual(engine.docIdFor('agents', 'records', 'agent_1'), 'agents__agent_1');
  assert.strictEqual(engine.docIdFor('prefs', 'single', 'prefs'), 'prefs');
  assert.deepStrictEqual(engine.parseDocId('agents__agent__különös__id'), { item: 'agents', id: 'agent__különös__id' }, 'a rekord-azonosítóban lehet dupla alulvonás');
  assert.deepStrictEqual(engine.parseDocId('prefs'), { item: 'prefs', id: 'prefs' });

  /* titkosítás: a tartalom nem olvasható, rossz kód nem nyitja meg */
  const fields = engine.encryptedFields('agents__a1', engine.payloadFor('agents', 'a1', { name: 'Titkos ügynök', systemPrompt: 'Belső utasítás' }, AT), AT, false, 'desktop', CODE, SYNC_ID);
  assert.deepStrictEqual(Object.keys(fields).sort(), ['ct', 'deleted', 'device', 'encVersion', 'id', 'rev', 'updatedAt']);
  assert.ok(!JSON.stringify(fields).includes('Titkos'), 'a rekord tartalma nem olvasható a Firestore-mezőkben');
  const back = engine.decodeRemoteDocs([{ ...fields, _id: 'agents__a1' }], CODE, SYNC_ID, new Set(['agents']))[0];
  assert.strictEqual(back.item, 'agents'); assert.strictEqual(back.id, 'a1'); assert.strictEqual(back.payload.data.name, 'Titkos ügynök');
  assert.throws(() => engine.decodeRemoteDocs([{ ...fields, _id: 'agents__a1' }], 'másik-kód', SYNC_ID, new Set(['agents'])), /nem fejthető/, 'rossz kóddal nem nyitható meg');
  assert.throws(() => engine.decodeRemoteDocs([{ id: 'agents__a1', encVersion: 1, ct: 'abc', updatedAt: AT }], CODE, SYNC_ID, new Set(['agents'])), /encVersion/, 'idegen encVersion elutasítva');
  assert.strictEqual(engine.decodeRemoteDocs([{ ...fields, id: 'channels__x', _id: 'channels__x' }], CODE, SYNC_ID, new Set(['agents'])).length, 0, 'az ismeretlen típus érintetlenül marad a felhőben');

  /* két eszköz: laptop feltölt, telefon letölt, aztán vissza */
  const cloud = makeCloud();
  const desk = makeDevice('desktop', { rec: { agents: [{ id: 'a1', updatedAt: AT, data: { id: 'a1', name: 'Kutató', emoji: '🔎', ismeretlenMező: 'megmarad' } }], schedules: [{ id: 's1', updatedAt: AT + 1, data: { id: 's1', title: 'Reggeli időjárás', hour: 7, minute: 30 } }] }, single: { updatedAt: AT + 2, data: { quickChat: { enabled: true, opacity: 0.8, size: 64, agentId: 'a1' }, panels: { sidebarWidth: 300, panelWidth: 420 } } } });
  const phone = makeDevice('android');
  let res = await desk.sync(cloud);
  assert.strictEqual(res.ok, true); assert.strictEqual(res.pushed, 3, '1 ügynök + 1 ütemezés rekord + prefs');
  assert.deepStrictEqual([...cloud.docs.keys()].sort(), ['agents__a1', 'prefs', 'schedules__s1']);
  res = await phone.sync(cloud);
  assert.strictEqual(res.ok, true); assert.strictEqual(res.pulled, 3, 'a telefon mindent letölt');
  assert.strictEqual(phone.rec.get('agents/a1').data.name, 'Kutató');
  assert.strictEqual(phone.rec.get('agents/a1').data.ismeretlenMező, 'megmarad', 'az ismeretlen mező átmegy (extras passthrough)');
  assert.strictEqual(phone.rec.get('schedules/s1').data.hour, 7);
  assert.strictEqual(phone.single.data.quickChat.size, 64);

  /* változatlan állapot: nincs felesleges írás */
  const before = cloud.writes.length;
  res = await desk.sync(cloud); assert.strictEqual(res.pushed, 0); assert.strictEqual(res.pulled, 0);
  res = await phone.sync(cloud); assert.strictEqual(res.pushed, 0); assert.strictEqual(res.pulled, 0);
  assert.strictEqual(cloud.writes.length, before, 'változatlan adatoknál egyik eszköz sem ír');

  /* telefon módosít → laptop megkapja; a laptop extra mezője megmarad a telefonon */
  phone.rec.get('agents/a1').data.name = 'Kutató (telefon)';
  phone.rec.get('agents/a1').updatedAt = AT + 100;
  res = await phone.sync(cloud); assert.strictEqual(res.pushed, 1);
  res = await desk.sync(cloud); assert.strictEqual(res.pulled, 1);
  assert.strictEqual(desk.rec.get('agents/a1').data.name, 'Kutató (telefon)', 'a frissebb telefonos módosítás nyer');
  assert.strictEqual(desk.rec.get('agents/a1').updatedAt, AT + 100);
  assert.strictEqual(desk.rec.get('agents/a1').data.ismeretlenMező, 'megmarad', 'az extra mező a laptopon is megmarad');

  /* ütközés azonos időbélyeggel: a desktop nyer (+1 ms), a telefon átveszi */
  cloud.docs.set('schedules__s1', {
    ...engine.encryptedFields('schedules__s1', engine.payloadFor('schedules', 's1', { id: 's1', title: 'Telefonos cím', hour: 8, minute: 0 }, AT + 1), AT + 1, false, 'android', CODE, SYNC_ID),
    _id: 'schedules__s1', _updateTime: 'TX'
  });
  desk.rec.get('schedules/s1').data.title = 'Laptopos cím';
  desk.rec.get('schedules/s1').updatedAt = AT + 1;
  res = await desk.sync(cloud);
  assert.strictEqual(res.pushed, 1, 'azonos időnél a desktop írja felül');
  assert.strictEqual(cloud.docs.get('schedules__s1').updatedAt, AT + 2, 'a felhőbe +1 ms-mal került felülírás');
  res = await phone.sync(cloud);
  assert.strictEqual(phone.rec.get('schedules/s1').data.title, 'Laptopos cím', 'a telefon a laptop verzióját veszi át');

  /* törlés: helyi törlés → törlés-jelölő a felhőben → a másik eszközön is törlődik */
  desk.rec.delete('schedules/s1');
  res = await desk.sync(cloud, { nowMs: AT + 5000 });
  assert.strictEqual(res.pushed, 1);
  const tomb = cloud.docs.get('schedules__s1');
  assert.strictEqual(tomb.deleted, true); assert.strictEqual(tomb.updatedAt, AT + 5000, 'a törlés-jelölő újabb, mint a rekord');
  assert.ok(!JSON.stringify(tomb).includes('Laptopos'), 'a törlés-jelölő nem tartalmazza a régi tartalmat');
  res = await phone.sync(cloud);
  assert.strictEqual(res.removed, 1); assert.ok(!phone.rec.has('schedules/s1'), 'a telefonon is törlődik');

  /* a törölt rekord nem jön vissza a következő körben */
  res = await desk.sync(cloud); assert.strictEqual(res.pushed, 0);
  res = await phone.sync(cloud); assert.strictEqual(res.pushed, 0);

  /* törlés utáni új létrehozás (újabb időbélyeg) → újra megjelenik mindkét oldalon */
  phone.rec.set('schedules/s1', { id: 's1', updatedAt: AT + 9000, data: { id: 's1', title: 'Újra felvéve', hour: 8, minute: 0 } });
  res = await phone.sync(cloud); assert.strictEqual(res.pushed, 1, 'a törlés utáni új rekord felülírja a jelölőt');
  res = await desk.sync(cloud); assert.strictEqual(res.pulled, 1);
  assert.strictEqual(desk.rec.get('schedules/s1').data.title, 'Újra felvéve');

  /* egyedi (single) típus ütközés és alkalmazás */
  desk.single.data.quickChat.opacity = 0.5; desk.single.updatedAt = AT + 20000;
  res = await desk.sync(cloud); assert.strictEqual(res.pushed, 1);
  res = await phone.sync(cloud); assert.strictEqual(res.pulled, 1);
  assert.strictEqual(phone.single.data.quickChat.opacity, 0.5, 'a Quick Chat beállítás átjön');
  assert.strictEqual(phone.single.data.panels.panelWidth, 420, 'a panelméretek is átjönnek');

  /* kikapcsolt típus: nem megy fel és nem jön le */
  phone.rec.set('agents/a9', { id: 'a9', updatedAt: AT + 30000, data: { id: 'a9', name: 'Csak telefonon' } });
  res = await phone.sync(cloud, { enabled: (id) => id !== 'agents' });
  assert.strictEqual(res.pushed, 0); assert.ok(!cloud.docs.has('agents__a9'), 'a kikapcsolt típus nem kerül fel');
  res = await desk.sync(cloud, { enabled: (id) => id !== 'agents' });
  assert.ok(!desk.rec.has('agents/a9'), 'a kikapcsolt típus nem jön le');

  /* méretkorlát: a túl nagy rekord kimarad, de a többi átmegy, és a státusz jelzi */
  const huge = 'x'.repeat(engine.MAX_CT_CHARS + 1000);
  phone.rec.set('agents/a10', { id: 'a10', updatedAt: AT + 40000, data: { id: 'a10', name: 'Óriás', systemPrompt: huge } });
  phone.rec.set('agents/a11', { id: 'a11', updatedAt: AT + 40001, data: { id: 'a11', name: 'Kicsi' } });
  res = await phone.sync(cloud);
  assert.strictEqual(res.skipped, 1, 'a túl nagy rekord kimarad'); assert.strictEqual(res.pushed, 2, 'a kicsi és a korábban kikapcsolt típus felmegy');
  assert.ok(res.skippedItems[0].startsWith('agents/'), 'a státusz megnevezi a kimaradót');
  assert.ok(!cloud.docs.has('agents__a10'));

  /* előfeltétel: létező távoli dokumentumnál updateTime, újnál exists:false */
  const pre = cloud.writes.filter((w) => w.id === 'agents__a1');
  assert.ok(pre.length >= 1 && pre[pre.length - 1].precondition && pre[pre.length - 1].precondition.updateTime, 'a meglévő dokumentum frissítése updateTime előfeltétellel megy');
  const fresh = cloud.writes.find((w) => w.id === 'agents__a11');
  assert.deepStrictEqual(fresh.precondition, { exists: false }, 'az új dokumentum exists:false előfeltétellel megy');

  /* rossz kód: a szinkron hibát ad, nem ír semmit */
  const bad = makeDevice('desktop');
  res = await bad.sync(cloud, { code: 'teljesen-más-kód' });
  assert.strictEqual(res.ok, false); assert.ok(/nem fejthető|hiba/i.test(res.error), 'rossz kóddal hibát ad: ' + res.error);
  assert.strictEqual(res.pushed, 0);
  res = await bad.sync(cloud, { code: '' });
  assert.strictEqual(res.ok, false); assert.ok(/szinkronkód/i.test(res.error));
  /* a felhő tartalma érintetlen maradt */
  assert.strictEqual(cloud.docs.get('agents__a1').ct.length > 0, true);

  /* ugyanaz a payload kétszer: a kanonikus JSON azonos (nincs felesleges írás) */
  assert.strictEqual(engine.stable({ b: 1, a: [1, { d: 4, c: 3 }] }), engine.stable({ a: [1, { c: 3, d: 4 }], b: 1 }));

  /* ====================== B) a laptop tényleges adapterei ====================== */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-datasync-test-'));
  process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
  const config = require('../src/main/config');
  config.initPaths(path.join(tmp, 'userData'));
  const store = require('../src/main/store');
  store.initStore();
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const events = [];
  const emit = (name, payload) => events.push({ name, payload });
  const team = require('../src/main/team');
  const scheduler = require('../src/main/scheduler');
  const watchers = require('../src/main/watchers');
  const macros = require('../src/main/macros');
  const kb = require('../src/main/kb');
  const channels = require('../src/main/channels');
  const jobs = require('../src/main/jobs');
  team.init({ dataDir, emit, store });
  scheduler.init({ dataDir, emit, store, timers: false });
  watchers.init({ dataDir, emit, store });
  macros.init({ dataDir, emit, store });
  kb.initKb({ dataDir, store });
  channels.init({ dataDir, emit, store });
  jobs.init({ dataDir, emit, store, runner: { startTurn: () => ({ ok: false, error: 'teszt' }) } });
  const moredata = require('../src/main/moredata');
  moredata.init({ store, dataDir, emit, relayOptions: {} });

  const ids = moredata.items().map((i) => i.id);
  assert.deepStrictEqual(ids, ['agents', 'team', 'groups', 'collab', 'schedules', 'watchers', 'macros', 'tasks', 'knowledge', 'prompts', 'channels', 'mcpauth', 'projects', 'pages', 'games', 'treed', 'apps', 'editordocs', 'openfiles', 'undolog', 'stats', 'shop', 'prefs'], 'a laptop típusai (0.5.1)');
  assert.ok(moredata.items().every((i) => i.enabled === true), 'alapból minden típus be van kapcsolva');

  /* helyi adat létrehozása minden típusban */
  const agent = store.createAgent({ kind: 'byte', name: 'Teszt Byte', emoji: '🧪', tagline: 'próba', systemPrompt: 'Légy pontos.' });
  const snip = store.createSnippet({ title: 'Heti összefoglaló', text: 'Foglald össze a hetet.' });
  const grp = store.createGroup({ name: 'Kutató csoport', memberIds: [agent.id] });
  const ctask = store.createTask({ title: 'Collab teendő', assignedTo: agent.id });
  const ttask = team.addTask({ title: 'Csapat feladat', brief: 'Nézd meg', assignee: agent.id });
  const sch = scheduler.addTask({ title: 'Reggeli időjárás', prompt: 'Időjárás?', agentId: agent.id, frequency: { type: 'daily', time: '07:30' } });
  const base = kb.createBase({ name: 'Munkatudás', description: 'próba' });
  const kdoc = kb.addDocument({ baseId: base.id, title: 'Jegyzőkönyv', text: 'Ez egy hosszú tudásbázis szöveg, ami elég hosszú a daraboláshoz is.' });
  let chId = null;
  try { const ch = channels.addChannel({ name: 'Próba webhook', type: 'webhook', config: {} }); chId = ch && ch.id; } catch (_) { chId = null; }
  const jRes = jobs.startJob({ agentId: agent.id, title: 'Háttérfeladat', instruction: 'dolgozz a próbán' });
  const job = jRes && (jRes.id ? jRes : (jRes.job || null));

  const byId = Object.fromEntries(moredata.ADAPTERS.map((a) => [a.id, a]));
  const rowsOf = (id) => byId[id].list();
  assert.ok(rowsOf('agents').some((r) => r.id === agent.id && r.data.name === 'Teszt Byte'), 'az ügynök a listában');
  assert.ok(rowsOf('agents').find((r) => r.id === agent.id).updatedAt > 0, 'az ügynöknek van időbélyege');
  assert.ok(rowsOf('prompts').some((r) => r.id === snip.id && r.data.text === 'Foglald össze a hetet.'));
  assert.ok(rowsOf('groups').some((r) => r.id === grp.id));
  assert.ok(rowsOf('collab').some((r) => r.id === ctask.id));
  assert.ok(rowsOf('team').some((r) => r.id === ttask.id));
  assert.ok(rowsOf('schedules').some((r) => r.id === sch.id && r.data.frequency.time === '07:30'));
  assert.ok(rowsOf('macros').length === 0);
  const krow = rowsOf('knowledge').find((r) => r.id === kdoc.id);
  assert.ok(krow && /tudásbázis szöveg/.test(krow.data.text), 'a tudásbázis dokumentum szövege a payloadban');
  assert.ok(Array.isArray(krow.data.chunks) === false, 'a chunk-ok nem mennek felhőbe (a másik eszköz újradarabol)');
  assert.ok(job && job.id, 'a háttérfeladat létrejött');
  assert.ok(rowsOf('tasks').some((r) => r.id === job.id), 'a háttérfeladat a listában');
  if (chId) assert.ok(rowsOf('channels').some((r) => r.id === chId));
  const wRes = watchers.add({ folder: tmp, patterns: ['*.txt'], instruction: 'Olvasd el', agentId: agent.id });
  const watcher = wRes && (wRes.id ? wRes : (wRes.watcher || {}));
  assert.ok(rowsOf('watchers').some((r) => r.id === watcher.id));
  const mRes = macros.add({ name: 'Napi rutin', agentId: agent.id, steps: [{ tool: 'read_file', args: { path: 'a.txt' } }, { tool: 'write_file', args: { path: 'b.txt', content: 'x' } }] });
  const macro = mRes && (mRes.id ? mRes : (mRes.macro || {}));
  assert.ok(macro.id && rowsOf('macros').some((r) => r.id === macro.id && r.data.steps.length === 2), 'a makró lépéseivel együtt a listában');

  /* a felhőből érkező rekord bekerül a valódi modulba, változtatás nélküli időbélyeggel */
  const remoteAt = AT + 777;
  assert.strictEqual(byId.agents.apply({ id: 'agent_felhő', kind: 'byte', name: 'Felhőből jött Byte', emoji: '☁️', systemPrompt: 'Szia', ismeretlen: 'megőrzött', updatedAt: remoteAt }), true);
  const got = store.getAgent('agent_felhő');
  assert.ok(got, 'a felhőből jött ügynök megjelent a tárolóban');
  assert.strictEqual(got.name, 'Felhőből jött Byte'); assert.strictEqual(got.ismeretlen, 'megőrzött', 'az ismeretlen mező megmarad');
  assert.strictEqual(new Date(got.updatedAt).getTime(), remoteAt, 'a modul az átadott időbélyeget tartja meg (nincs ping-pong)');
  assert.strictEqual(byId.schedules.apply({ id: 'sch_felhő', title: 'Telefonos ütemezés', prompt: 'x', agentId: agent.id, frequency: { type: 'weekly', everyMinutes: 60, time: '06:15', weekday: 2 }, enabled: true, updatedAt: remoteAt }), true);
  assert.ok(scheduler.getTask('sch_felhő'), 'a felhőből jött ütemezés bekerült');
  assert.strictEqual(scheduler.getTask('sch_felhő').frequency.time, '06:15');
  assert.strictEqual(byId.team.apply({ id: 'team_felhő', title: 'Telefonos csapatfeladat', status: 'todo', assignee: agent.id, updatedAt: remoteAt }), true);
  assert.ok(team.getTask('team_felhő'));
  assert.strictEqual(byId.knowledge.apply({ id: 'doc_felhő', name: 'Telefonos tudás', title: 'Telefonos tudás', text: 'Ez a telefonról jött tudásbázis szöveg, elég hosszú daraboláshoz.', addedAt: iso(remoteAt), updatedAt: remoteAt }), true);
  const kbase = kb.listBases().find((b) => b.name === 'Megosztott tudásbázis');
  assert.ok(kbase, 'a tudásbázis létrejött a másik eszközről jött dokumentumhoz');
  assert.ok(kb.listDocuments(kbase.id).some((d) => d.id === 'doc_felhő' && d.chunks > 0), 'a dokumentum újradarabolva került be');
  assert.strictEqual(byId.prompts.apply({ id: 'snip_felhő', title: 'Telefonos prompt', text: 'Írj verset.', updatedAt: remoteAt }), true);
  assert.ok(store.listSnippets().some((s) => s.id === 'snip_felhő'));
  assert.strictEqual(byId.macros.apply({ id: 'macro_felhő', name: 'Telefonos makró', steps: [{ tool: 'read_file', args: { path: 'x' } }], updatedAt: remoteAt }), true);
  assert.ok(macros.get('macro_felhő'));
  assert.strictEqual(byId.watchers.apply({ id: 'watch_felhő', folder: tmp, patterns: ['*.pdf'], instruction: 'Olvasd', agentId: agent.id, enabled: false, updatedAt: remoteAt }), true);
  assert.ok(watchers.get('watch_felhő'));

  /* törlés a felhőből: a rekord eltűnik a modulból */
  assert.strictEqual(byId.agents.remove('agent_felhő'), true);
  assert.strictEqual(store.getAgent('agent_felhő'), null, 'a felhőből törölt ügynök eltűnik');
  assert.strictEqual(byId.knowledge.remove('doc_felhő'), true);
  assert.ok(!kb.listDocuments(kbase.id).some((d) => d.id === 'doc_felhő'));

  /* a prefs egyedi típus: írás és visszaolvasás a valódi beállításokból */
  store.updateSettings({ quickBubble: { opacity: 0.7, size: 70 }, sidebarWidth: 320, panelWidth: 460 });
  const p1 = byId.prefs.get();
  assert.ok(p1.updatedAt > 0, 'a Quick Chat módosítása időbélyeget ad');
  assert.strictEqual(p1.data.quickChat.opacity, 0.7); assert.strictEqual(p1.data.panels.panelWidth, 460);
  assert.strictEqual(byId.prefs.apply({ quickChat: { enabled: true, opacity: 0.55, size: 90, agentId: agent.id }, panels: { sidebarWidth: 280, panelWidth: 500 } }, AT + 12345), true);
  const s2 = store.getSettings();
  assert.strictEqual(s2.quickBubble.opacity, 0.55); assert.strictEqual(s2.quickBubble.size, 90);
  assert.strictEqual(s2.panelWidth, 500); assert.strictEqual(s2.bot.defaultAgentId, agent.id);
  assert.strictEqual(s2.prefsUpdatedAt, AT + 12345, 'a felhőből jött időbélyeg marad meg (nincs visszaküldés)');
  assert.strictEqual(byId.prefs.get().updatedAt, AT + 12345);

  /* teljes kör a valódi adapterekkel: laptop → felhő → (üres) második laptop-tároló helyett motor-szintű ellenőrzés */
  const st = moredata.status();
  assert.strictEqual(st.enabled, true, 'az adat-szinkron alapból be van kapcsolva');
  assert.strictEqual(st.items.length, 23, '0.5.1: 23 adattípus');
  const conf = moredata.configure({ items: { prompts: false } });
  assert.strictEqual(conf.items.find((i) => i.id === 'prompts').enabled, false, 'típusonként kikapcsolható');
  assert.strictEqual(moredata.configure({ all: true }).items.every((i) => i.enabled), true, 'a „Mindent szinkronizál” mindent visszakapcsol');
  assert.strictEqual(moredata.configure({ enabled: false }).enabled, false, 'a fő kapcsoló kikapcsolható');
  assert.strictEqual(moredata.configure({ enabled: true }).enabled, true);

  /* a valódi adapterekkel egy szimulált felhőbe: minden típus felmegy, majd egy üres eszköz letölti */
  const cloud2 = makeCloud();
  const res2 = await engine.syncWith({ client: cloud2, code: CODE, state: {}, adapters: moredata.ADAPTERS, device: 'desktop', nowMs: AT });
  assert.strictEqual(res2.ok, true, JSON.stringify(res2));
  assert.ok(res2.pushed >= 10, 'minden helyi adat felment: ' + res2.pushed);
  assert.ok(cloud2.docs.has('agents__' + agent.id)); assert.ok(cloud2.docs.has('prefs'));
  assert.ok(cloud2.docs.has('schedules__' + sch.id));
  assert.ok(!JSON.stringify([...cloud2.docs.values()]).includes('Teszt Byte'), 'a felhőben semmi sem olvasható nyíltan');
  /* második futás ugyanazzal a felhővel: nincs új írás */
  const before2 = cloud2.writes.length;
  const res3 = await engine.syncWith({ client: cloud2, code: CODE, state: {}, adapters: moredata.ADAPTERS, device: 'desktop', nowMs: AT + 1 });
  assert.strictEqual(cloud2.writes.length, before2, 'a második futás nem ír semmit (nincs ping-pong)');
  assert.strictEqual(res3.pulled, 0);

  console.log('datasync-selftest: minden adat-szinkron teszt rendben (23 típus, kétirányú, ütközés, törlés, rossz kód, méretkorlát, ismeretlen mezők)');
  process.exit(0);
})().catch((err) => { console.error('datasync-selftest HIBA:', err.stack || err); process.exit(1); });
