'use strict';
/* Statisztika önteszt: tiszta összegzés ismert adatokból, majd valódi gyűjtés tiszta adatmappából. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-stats-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const kb = require('../src/main/kb');
const mcp = require('../src/main/mcp');
const stats = require('../src/main/stats');

(async () => {
  const now = new Date(2026, 11, 28, 12, 0, 0);
  const today = stats.dayKey(now);
  const yest = stats.dayKey(new Date(2026, 11, 27, 9, 0, 0));
  const data = {
    agents: [
      { id: 'bit-1', kind: 'bit', name: 'Menta', emoji: '🌿' },
      { id: 'byte-1', kind: 'byte', name: 'Bagoly', emoji: '🦉' },
      { id: 'byte-2', kind: 'byte', name: 'Hangya', emoji: '🐜' }
    ],
    groups: [{ id: 'g1' }],
    conversations: [
      { id: 'c1', ownerType: 'bit', ownerId: 'bit-1', messages: [
        { role: 'user', content: 'Szia! ' + 'szó '.repeat(40), createdAt: now.toISOString() },
        { role: 'assistant', content: 'Persze, segítek. ' + 'válasz '.repeat(40), createdAt: now.toISOString() },
        { role: 'assistant', content: '', tool_calls: [{ id: 't1' }, { id: 't2' }], createdAt: now.toISOString() },
        { role: 'tool', content: 'eredmény '.repeat(30), createdAt: now.toISOString() }
      ] },
      { id: 'c2', ownerType: 'byte', ownerId: 'byte-1', messages: [
        { role: 'user', content: 'Keress valamit', createdAt: new Date(2026, 11, 27, 10, 0, 0).toISOString() },
        { role: 'assistant', content: 'Megvan.', createdAt: new Date(2026, 11, 27, 10, 1, 0).toISOString() }
      ] }
    ],
    notes: { notes: [{ id: 'n1' }, { id: 'n2' }], folders: [{ id: 'f1' }] },
    collab: { tasks: [{ id: 't1', status: 'done' }, { id: 't2', status: 'todo' }], pages: [{ id: 'p1' }] },
    snippets: [{ id: 's1' }],
    mcp: { servers: [{ id: 'm1', status: 'connected', tools: [{ name: 'a' }, { name: 'b' }] }, { id: 'm2', status: 'idle', toolCount: 3 }] },
    kbBases: [{ docCount: 2, chunkCount: 5, chars: 1200 }],
    channels: { channels: [{ enabled: true, status: 'connected', stats: { in: 3, out: 4 } }, { enabled: false, status: 'idle', stats: { in: 1, out: 0 } }] },
    schedule: { tasks: [{ enabled: true, runCount: 2 }, { enabled: false, runs: [1, 2, 3] }] }
  };
  const s = stats.summarize(data, now);
  assert.strictEqual(s.agents.total, 3); assert.strictEqual(s.agents.bit, 1); assert.strictEqual(s.agents.byte, 2);
  assert.strictEqual(s.groups, 1);
  assert.strictEqual(s.conversations.total, 2);
  assert.strictEqual(s.conversations.byOwner.bit, 1); assert.strictEqual(s.conversations.byOwner.byte, 1);
  assert.strictEqual(s.messages.total, 6);
  assert.strictEqual(s.messages.user, 2); assert.strictEqual(s.messages.assistant, 3); assert.strictEqual(s.messages.tool, 1);
  assert.strictEqual(s.toolCalls, 2, 'két eszközhívás');
  assert.ok(s.tokens.total > 0 && s.tokens.prompt > 0 && s.tokens.completion > 0, 'tokenbecslés kitöltve');
  assert.strictEqual(s.daily.length, 14, '14 napos bontás');
  const dToday = s.daily.find((d) => d.date === today);
  const dYest = s.daily.find((d) => d.date === yest);
  assert.ok(dToday && dYest, 'mai és tegnapi nap a bontásban');
  assert.strictEqual(dToday.messages, 4); assert.strictEqual(dToday.toolCalls, 2);
  assert.strictEqual(dYest.messages, 2); assert.strictEqual(dYest.user, 1);
  assert.strictEqual(s.mcp.servers, 2); assert.strictEqual(s.mcp.connected, 1); assert.strictEqual(s.mcp.tools, 5);
  assert.strictEqual(s.kb.bases, 1); assert.strictEqual(s.kb.documents, 2); assert.strictEqual(s.kb.chunks, 5); assert.strictEqual(s.kb.chars, 1200);
  assert.strictEqual(s.channels.total, 2); assert.strictEqual(s.channels.enabled, 1); assert.strictEqual(s.channels.connected, 1); assert.strictEqual(s.channels.in, 4); assert.strictEqual(s.channels.out, 4);
  assert.strictEqual(s.schedule.tasks, 2); assert.strictEqual(s.schedule.enabled, 1); assert.strictEqual(s.schedule.runs, 5);
  assert.strictEqual(s.notes.notes, 2); assert.strictEqual(s.notes.folders, 1);
  assert.strictEqual(s.collab.tasks, 2); assert.strictEqual(s.collab.done, 1); assert.strictEqual(s.collab.pages, 1);
  assert.strictEqual(s.snippets, 1);
  assert.strictEqual(s.perAgent[0].name, 'Menta', 'a legaktívabb ügynök elöl');
  assert.strictEqual(s.perAgent[0].toolCalls, 2);

  // Valódi gyűjtés tiszta adatmappából
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  kb.initKb();
  mcp.init({ dataDir: path.join(tmp, 'data'), emit: () => {}, seedDefaults: false, autoConnect: false });
  const base = kb.createBase({ name: 'Teszt bázis' });
  kb.addDocument({ baseId: base.id, title: 'Jegyzet', text: 'Ez egy hosszabb dokumentum a statisztika próbájához, hogy legyen mit számolni.' });
  const conv = store.createConversation({ ownerType: 'bit', ownerId: 'bit', title: 'Próba beszélgetés' });
  conv.messages.push({ id: 'm1', role: 'user', content: 'Szia, hogy vagy?', createdAt: new Date().toISOString() });
  conv.messages.push({ id: 'm2', role: 'assistant', content: 'Jól vagyok, köszönöm!', createdAt: new Date().toISOString() });
  store.saveConversation(conv);
  store.createNote({ title: 'Teendő', body: 'Valami' });
  const real = stats.collect();
  assert.strictEqual(real.agents.total, 2, 'a két beépített ügynök (Bit és Byte) számolva');
  assert.strictEqual(real.conversations.total, 1);
  assert.strictEqual(real.messages.total, 2);
  assert.strictEqual(real.kb.bases, 1); assert.strictEqual(real.kb.documents, 1);
  assert.ok(real.daily.length === 14);
  const dNow = real.daily[real.daily.length - 1];
  assert.strictEqual(dNow.messages, 2, 'a mai napon két üzenet');
  assert.ok(real.notes.notes >= 1);
  assert.strictEqual(real.mcp.servers, 0);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK statisztika önteszt – összegzés és valódi gyűjtés rendben (üzenetek, eszközhívások, tokenek, napi bontás, MCP, tudásbázis, csatornák, ütemezés).');
})().catch((e) => { console.error('HIBA statisztika önteszt:', e); process.exit(1); });
