'use strict';
/* 0.4.7 – hosszú távú memória önteszt: közös és ügynök-memória, duplikátum, szerkesztés,
 * törlés (tombstone), LWW szinkron-alkalmazás, rendszerprompt, automatikus kinyerés. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-memory-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const memory = require('../src/main/memory');

config.initPaths(path.join(tmp, 'userData'));
store.initStore();

/* ---------- 1. Hozzáadás, duplikátum, hatókör ---------- */
const g1 = memory.add({ scope: 'global', text: 'A felhasználó neve: Noel' });
assert.ok(g1 && g1.id && g1.scope === 'global' && g1.source === 'user', 'globális elem létrejött');
assert.ok(!g1.duplicate, 'első hozzáadás nem duplikátum');
const g1dup = memory.add({ scope: 'global', text: 'a felhasználó neve: noel.' });
assert.ok(g1dup && g1dup.duplicate && g1dup.id === g1.id, 'kis-nagybetűtől és írásjeltől független duplikátum-felismerés');
const b1 = memory.add({ scope: 'agent:byte', text: 'A Byte a fájlokhoz ért' });
assert.ok(b1 && b1.scope === 'agent:byte', 'ügynök-memória létrejött');
assert.strictEqual(memory.add({ scope: 'agent:nincsilyen', text: 'valami hosszú szöveg' }), null, 'ismeretlen ügynökhöz nincs memória');
assert.strictEqual(memory.add({ scope: 'global', text: 'ab' }), null, 'túl rövid szöveg nem kerül be');
const all = memory.listAll();
assert.strictEqual(all.length, 2, 'két élő elem van');
assert.ok(all.some((m) => m.scope === 'global' && m.agentName === 'Közös memória'), 'a közös memória nevesítve');
assert.ok(all.some((m) => m.scope === 'agent:byte' && m.agentName === 'Byte'), 'az ügynök nevével');

/* ---------- 2. Szerkesztés és törlés ---------- */
const up = memory.update(g1.id, 'A felhasználó neve: Noel M.');
assert.ok(up && up.text === 'A felhasználó neve: Noel M.', 'szerkesztés működik');
assert.strictEqual(memory.findItem(g1.id).item.text, 'A felhasználó neve: Noel M.');
assert.strictEqual(memory.remove(b1.id), true, 'törlés');
assert.strictEqual(memory.remove(b1.id), true, 'másodszor is jelzi (tombstone már ott van)');
assert.ok(!memory.listAll().some((m) => m.id === b1.id), 'a törölt elem nem él');
const raw = memory.listRaw();
const tomb = raw.find((m) => m.id === b1.id);
assert.ok(tomb && tomb.deleted === true, 'a törlés tombstone-ként marad a szinkronhoz');
assert.ok(raw.some((m) => m.id === g1.id && !m.deleted), 'az élő elem nyersen is megvan');

/* ---------- 3. Rendszerprompt ---------- */
memory.add({ scope: 'agent:byte', text: 'A Byte szereti a tiszta kódot' });
const byte = store.getAgent('byte');
const pt = memory.promptText(byte);
assert.ok(pt.includes('közös tartós memória') && pt.includes('Noel M.'), 'a közös memória bekerül a promptba');
assert.ok(pt.includes('A tartós memóriád'), 'az ügynök saját szakasza is ott van');
assert.ok(!pt.includes('A Byte a fájlokhoz ért'), 'a törölt elem nem kerül a promptba');
const bit = store.getAgent('bit');
const ptBit = memory.promptText(bit);
assert.ok(ptBit.includes('Noel M.'), 'a TreeBit is látja a közös memóriát');
assert.ok(!ptBit.includes('A tartós memóriád'), 'a TreeBitnek nincs saját memóriája');

/* ---------- 4. Automatikus kinyerés ---------- */
const facts = memory.extractFacts('A nevem Noel. Szeretem a csokit. Jegyezd meg: mindig magyarul válaszolj.');
const texts = facts.map((f) => f.text);
assert.ok(texts.some((t) => /A felhasználó neve: Noel/.test(t)), 'név kinyerése: ' + JSON.stringify(texts));
assert.ok(texts.some((t) => /szereti: csokit/i.test(t)), 'kedvenc kinyerése: ' + JSON.stringify(texts));
assert.ok(texts.some((t) => /mindig magyarul válaszolj/i.test(t)), '„jegyezd meg” kinyerése: ' + JSON.stringify(texts));
const before = memory.listAll().length;
const added = memory.autoExtract({ agentId: 'byte', userTexts: ['A nevem Noel. Szeretem a csokit.'], settings: store.getSettings() });
assert.ok(added.length >= 1, 'automatikus kinyerés hozzáad elemeket');
assert.ok(memory.listAll().length > before, 'nőtt a memória');
assert.ok(memory.listAll().some((m) => m.source === 'auto' && /A felhasználó neve: Noel/.test(m.text)), 'a kinyert elem automatikus jelöléssel, közösbe került');
const again = memory.autoExtract({ agentId: 'byte', userTexts: ['A nevem Noel. Szeretem a csokit.'], settings: store.getSettings() });
assert.strictEqual(again.length, 0, 'ugyanaz másodszor nem kerül be újra');
const off = memory.autoExtract({ agentId: 'byte', userTexts: ['A kedvencem a foci.'], settings: { memoryAuto: false } });
assert.strictEqual(off.length, 0, 'kikapcsolt automatikus kinyerésnél nem ad hozzá');

/* ---------- 5. Távoli elem alkalmazása (LWW) ---------- */
const newer = memory.applyRemote({ id: 'mem_remote1', scope: 'global', text: 'A felhasználó itt lakik: Budapest', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', source: 'user' });
assert.strictEqual(newer, true, 'új távoli elem felvéve');
assert.ok(memory.listAll().some((m) => m.id === 'mem_remote1'), 'megvan a helyi listában');
assert.strictEqual(memory.applyRemote({ id: 'mem_remote1', scope: 'global', text: 'Régebbi szöveg', updatedAt: '2025-12-31T00:00:00.000Z' }), false, 'régebbi távoli elem nem írja felül a frissebbet');
assert.strictEqual(memory.findItem('mem_remote1').item.text, 'A felhasználó itt lakik: Budapest');
assert.strictEqual(memory.applyRemote({ id: 'mem_remote1', scope: 'global', text: 'A felhasználó itt lakik: Debrecen', updatedAt: '2026-02-01T00:00:00.000Z' }), true, 'frissebb távoli elem nyer');
assert.strictEqual(memory.findItem('mem_remote1').item.text, 'A felhasználó itt lakik: Debrecen');
assert.strictEqual(memory.applyRemote({ id: 'mem_remote1', scope: 'global', text: 'A felhasználó itt lakik: Debrecen', updatedAt: '2026-03-01T00:00:00.000Z', deleted: true }), true, 'távoli törlés átmegy');
assert.ok(!memory.listAll().some((m) => m.id === 'mem_remote1'), 'a törölt távoli elem eltűnik');
assert.strictEqual(memory.applyRemote({ id: 'mem_nemletezik', scope: 'global', deleted: true, updatedAt: '2026-03-01T00:00:00.000Z' }), false, 'ismeretlen törlés nem hoz létre semmit');
assert.strictEqual(memory.removeLocal(g1.id), true, 'helyi eltávolítás');
assert.ok(!memory.findItem(g1.id), 'eltűnt a tömbből is');

/* ---------- 6. clearAgent ---------- */
memory.add({ scope: 'agent:bit', text: 'A Bit kedvenc színe a zöld' });
assert.ok(memory.listAll().some((m) => m.scope === 'agent:bit'));
assert.strictEqual(memory.clearAgent('bit'), true);
assert.ok(!memory.listAll().some((m) => m.scope === 'agent:bit'), 'az ügynök memóriája kiürült');

console.log('OK memory-selftest: memória, duplikátum, szerkesztés, törlés, prompt, auto kinyerés, LWW');
