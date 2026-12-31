'use strict';
/* 0.3.9 – Közbeszólás (steering) önteszt.
 * Azt ellenőrzi, hogy ha a felhasználó a válasz közben új üzenetet ír:
 *  1) a folyamatban lévő LLM-hívás megszakad, a félkész válasz nem kerül a chatbe,
 *  2) a következő modellhívás már az új üzenettel együtt indul,
 *  3) nem jelenik meg külön jelző szöveg, és nem készül válasz a régi üzenetre külön,
 *  4) ha épp eszköz fut, az befejeződik, és utána a válasz az új üzenettel folytatódik,
 *  5) több közbeszólás sorrendben kerül be.
 * A modellt egy helyettesítő streamChat adja (nincs hálózat). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-steer-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const llm = require('../src/main/llm');

/* --------------------------- helyettesítő modell --------------------------- */
const calls = [];
let scenario = 'stream';
let steerHook = null; // (üzenet szövege) => void – a teszt közbeszólása
function abortableWait(ms, signal) {
  return new Promise((res, rej) => {
    const fail = () => { clearTimeout(t); const e = new Error('aborted'); e.name = 'AbortError'; rej(e); };
    const t = setTimeout(res, ms);
    if (signal) { if (signal.aborted) return fail(); signal.addEventListener('abort', fail, { once: true }); }
  });
}
llm.streamChat = async ({ messages, signal, onDelta }) => {
  calls.push({ scenario, messages: JSON.parse(JSON.stringify(messages)) });
  const n = calls.filter((c) => c.scenario === scenario).length;
  if (scenario === 'stream') {
    if (n === 1) {
      // Lassan „írja” a választ az első üzenetre – közben szól közbe a felhasználó.
      if (onDelta) { onDelta('Szia! Megnézem'); onDelta(' az aktuális időjárást…'); }
      await abortableWait(6000, signal);
      return { content: 'Szia! Megnézem az aktuális időjárást…', toolCalls: [] };
    }
    return { content: 'Holnapra nézve: derült, 12 °C.', toolCalls: [] };
  }
  if (scenario === 'tool') {
    if (n === 1) {
      // Eszközhívás előtt érkezik a közbeszólás (az eszköz futása alatt).
      if (steerHook) steerHook('Ja, a holnapit nézd, holnap Bécsben leszek.');
      return { content: 'Megnézem a fájlokat.', toolCalls: [{ id: 'tc1', type: 'function', function: { name: 'list_files', arguments: '{}' } }] };
    }
    return { content: 'Bécsre, holnapra: esős, 9 °C.', toolCalls: [] };
  }
  if (scenario === 'multi') {
    if (n === 1) {
      if (onDelta) onDelta('Gondolkodom…');
      await abortableWait(6000, signal);
      return { content: 'Gondolkodom…', toolCalls: [] };
    }
    return { content: 'Mindkettőt figyelembe vettem.', toolCalls: [] };
  }
  return { content: 'OK', toolCalls: [] };
};

const { createRunner } = require('../src/main/agent-runner');

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const events = [];
  const runner = createRunner({
    emit: (ch, p) => events.push({ ch, p }),
    rpc: async (m) => { throw new Error('nincs rpc a tesztben: ' + m); },
    requestApproval: async () => ({ approved: true }),
    requestSecret: async () => ({ ok: false }),
    getActiveBrowserTarget: async () => null,
    fillSecretInPage: async () => ({})
  });
  const agent = store.listAgents()[0];
  assert.ok(agent, 'van beépített ügynök (Bit)');
  function newConv(first) {
    const conv = store.createConversation({ ownerType: 'agent', ownerId: agent.id, title: 'Új beszélgetés' });
    const m = { id: store.uid('msg'), role: 'user', content: first, createdAt: store.now() };
    conv.messages.push(m);
    store.saveConversation(conv);
    return { conv, m };
  }
  function waitEnd(runId, from) {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + 15000;
      const tick = () => {
        const end = events.slice(from).find((e) => e.ch === 'chat:end' && e.p.runId === runId);
        if (end) return resolve(end);
        if (Date.now() > deadline) return reject(new Error('nem érkezett chat:end'));
        setTimeout(tick, 30);
      };
      tick();
    });
  }
  const assistants = (conv) => conv.messages.filter((m) => m.role === 'assistant' && String(m.content || '').trim());
  const userMsgs = (msgs) => msgs.filter((m) => m.role === 'user');

  /* 1) Közbeszólás a válasz írása közben: a félkész válasz elvész, a modell az új üzenettel indul. */
  scenario = 'stream'; calls.length = 0;
  {
    const { conv } = newConv('Szia, megnéznéd az aktuális időjárást?');
    const from = events.length;
    const r = runner.startTurn(conv.id);
    assert.ok(r.ok, 'elindult a futás');
    await new Promise((res) => setTimeout(res, 250));
    assert.ok(calls.length === 1, 'elindult az első modellhívás');
    // A felhasználó közben ír: az üzenet bekerül a beszélgetésbe, és közbeszólásként megy a futásba.
    const fresh = store.getConversation(conv.id);
    const m2 = { id: store.uid('msg'), role: 'user', content: 'Ja, a holnapit nézd, holnap Bécsben leszek.', createdAt: store.now() };
    fresh.messages.push(m2);
    store.saveConversation(fresh);
    const st = runner.steer(conv.id, m2);
    assert.ok(st && st.ok, 'a közbeszólás a futó válaszba került');
    const end = await waitEnd(r.runId, from);
    assert.strictEqual(end.p.status, 'done', 'a futás hibátlanul fejeződött be: ' + end.p.error);
    assert.strictEqual(calls.length, 2, 'a modellt kétszer hívtuk (az első hívást a közbeszólás megszakította)');
    const second = calls[1].messages;
    const secondUsers = userMsgs(second).map((m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(' ')));
    assert.ok(secondUsers.some((t) => /aktuális időjárást/.test(t)), 'a második hívásban benne van az első üzenet');
    assert.ok(secondUsers.some((t) => /holnapit nézd/.test(t)), 'a második hívásban benne van a közbeszólás');
    assert.ok(!second.some((m) => m.role === 'assistant' && /Megnézem/.test(String(m.content || ''))), 'a félkész válasz nem került a modell elé');
    const finalConv = store.getConversation(conv.id);
    const as = assistants(finalConv);
    assert.strictEqual(as.length, 1, 'csak egy (a végleges) asszisztens-válasz van a chatben');
    assert.ok(/Holnapra/.test(as[0].content), 'a válasz az új üzenetre született meg: ' + as[0].content);
    assert.ok(!as.some((m) => /figyelembe veszem/i.test(m.content)), 'nincs külön jelző szöveg a chatben');
    assert.ok(!finalConv.messages.some((m) => /figyelembe veszem/i.test(String(m.content || ''))), 'a gondolatmenetben sincs jelző szöveg');
    assert.ok(finalConv.messages.some((m) => m.id === m2.id), 'a közbeszólás üzenete a beszélgetésben maradt');
    console.log('OK 1 – közbeszólás a válasz írása közben');
  }

  /* 2) Közbeszólás eszközhívás közben: az eszköz lefut, utána a válasz az új üzenettel folytatódik. */
  scenario = 'tool'; calls.length = 0;
  {
    const { conv } = newConv('Nézd meg a fájlokat.');
    steerHook = (text) => {
      const fresh = store.getConversation(conv.id);
      const m = { id: store.uid('msg'), role: 'user', content: text, createdAt: store.now() };
      fresh.messages.push(m);
      store.saveConversation(fresh);
      runner.steer(conv.id, m);
    };
    const from = events.length;
    const r = runner.startTurn(conv.id);
    const end = await waitEnd(r.runId, from);
    assert.strictEqual(end.p.status, 'done', 'a futás hibátlanul fejeződött be: ' + end.p.error);
    assert.strictEqual(calls.length, 2, 'két modellhívás: eszközhívás, majd a végleges válasz');
    const second = calls[1].messages;
    const toolIdx = second.findIndex((m) => m.role === 'tool');
    const steerIdx = second.findIndex((m) => m.role === 'user' && /holnapit nézd/.test(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
    assert.ok(toolIdx >= 0, 'az eszköz eredménye bekerült a modell bemenetébe');
    assert.ok(steerIdx > toolIdx, 'a közbeszólás az eszköz eredménye után következik');
    const finalConv = store.getConversation(conv.id);
    const as = assistants(finalConv);
    assert.ok(as.some((m) => /Bécsre, holnapra/.test(m.content)), 'a végleges válasz az új üzenettel született meg');
    assert.ok(!as.some((m) => /figyelembe veszem/i.test(m.content)), 'nincs jelző szöveg');
    steerHook = null;
    console.log('OK 2 – közbeszólás eszközhívás közben');
  }

  /* 3) Több közbeszólás sorrendben kerül be. */
  scenario = 'multi'; calls.length = 0;
  {
    const { conv } = newConv('Első kérdés');
    const from = events.length;
    const r = runner.startTurn(conv.id);
    await new Promise((res) => setTimeout(res, 200));
    const fresh = store.getConversation(conv.id);
    const a = { id: store.uid('msg'), role: 'user', content: 'Második üzenet', createdAt: store.now() };
    const b = { id: store.uid('msg'), role: 'user', content: 'Harmadik üzenet', createdAt: store.now() };
    fresh.messages.push(a, b);
    store.saveConversation(fresh);
    runner.steer(conv.id, a);
    runner.steer(conv.id, b);
    const end = await waitEnd(r.runId, from);
    assert.strictEqual(end.p.status, 'done', 'hibátlan befejezés');
    const second = calls[1].messages;
    const texts = userMsgs(second).map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
    const i2 = texts.findIndex((t) => /Második üzenet/.test(t));
    const i3 = texts.findIndex((t) => /Harmadik üzenet/.test(t));
    assert.ok(i2 >= 0 && i3 > i2, 'a két közbeszólás sorrendben került be');
    assert.strictEqual(assistants(store.getConversation(conv.id)).length, 1, 'egyetlen végleges válasz');
    console.log('OK 3 – több közbeszólás sorrendben');
  }

  /* 4) A leállítás továbbra is leállítás: nem indul új kör. */
  scenario = 'stream'; calls.length = 0;
  {
    const { conv } = newConv('Hosszú válasz');
    const from = events.length;
    const r = runner.startTurn(conv.id);
    await new Promise((res) => setTimeout(res, 200));
    runner.stopRun(r.runId);
    const end = await waitEnd(r.runId, from);
    assert.strictEqual(end.p.status, 'aborted', 'a leállított futás megszakadt állapottal zárul');
    assert.strictEqual(calls.length, 1, 'leállításnál nincs második modellhívás');
    console.log('OK 4 – a leállítás nem lesz közbeszólás');
  }

  console.log('OK steer-selftest');
  process.exit(0);
})().catch((err) => { console.error('Közbeszólás önteszt HIBA:', err && err.stack ? err.stack : err); process.exit(1); });
