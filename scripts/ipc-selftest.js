'use strict';
/*
 * 0.4.5 – IPC- és esemény-összhang önteszt.
 *
 * A 0.4.4-ben talált valódi hiba mintája: a főfolyamat küldte a `chat:reasoning` eseményt,
 * a felület figyelte is, de a preload engedélyezett eseményei (ALLOWED_EVENTS) közül hiányzott,
 * ezért a gondolkodás élő közvetítése csendben elveszett. Ez az önteszt statikusan ellenőrzi:
 *   1. a főfolyamat minden `emit('…')` eseménye szerepel az ALLOWED_EVENTS-ben,
 *   2. a felület eseménykezelői (app.js handlers) engedélyezett események,
 *   3. a felület `inv('…')` hívásai szerepelnek az ALLOWED_INVOKE-ban és van rájuk main handler,
 *   4. az ALLOWED_INVOKE minden bejegyzésére van main handler (kivéve az eseményeket).
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const preload = fs.readFileSync(path.join(ROOT, 'src/renderer/preload.js'), 'utf8');
function setOf(name) {
  const m = preload.match(new RegExp(`${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  assert.ok(m, `${name} megtalálható a preload.js-ben`);
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
}
const allowedInvoke = setOf('ALLOWED_INVOKE');
const allowedEvents = setOf('ALLOWED_EVENTS');
const mainDir = path.join(ROOT, 'src/main');
const mainFiles = fs.readdirSync(mainDir).filter((f) => f.endsWith('.js'));
const handlers = new Set();
const emitted = new Set();
for (const f of mainFiles) {
  const s = fs.readFileSync(path.join(mainDir, f), 'utf8');
  for (const m of s.matchAll(/ipcMain\.(?:handle|on)\(\s*'([^']+)'/g)) handlers.add(m[1]);
  for (const m of s.matchAll(/\bemit\(\s*'([^']+)'/g)) emitted.add(m[1]);
}
/* 1. Minden küldött esemény engedélyezett a felületen. */
const badEmit = [...emitted].filter((k) => !allowedEvents.has(k)).sort();
assert.deepStrictEqual(badEmit, [], `a főfolyamat nem engedélyezett eseményt küld: ${badEmit.join(', ')}`);
assert.ok(emitted.has('chat:reasoning'), 'a chat:reasoning eseményt a főfolyamat küldi');
assert.ok(allowedEvents.has('chat:reasoning'), 'a chat:reasoning esemény engedélyezett a preloadban');
/* 2. A felület eseménykezelői (app.js handlers objektum) engedélyezett események. */
const appJs = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
const hi = appJs.indexOf('const handlers = {');
assert.ok(hi >= 0, 'megvan az eseménykezelő térkép az app.js-ben');
const hj = appJs.indexOf('\n};', hi);
const handlerKeys = [...appJs.slice(hi, hj).matchAll(/^\s{2}'([a-zA-Z]+:[a-zA-Z0-9:_-]+)'\s*:/gm)].map((m) => m[1]);
assert.ok(handlerKeys.length >= 40, `van elég eseménykezelő (${handlerKeys.length})`);
const badHandlers = handlerKeys.filter((k) => !allowedEvents.has(k) && !allowedInvoke.has(k)).sort();
assert.deepStrictEqual(badHandlers, [], `a felület nem engedélyezett eseményre iratkozik fel: ${badHandlers.join(', ')}`);
/* 3. A felület inv('…') hívásai: whitelist + main handler. */
const rendererDir = path.join(ROOT, 'src/renderer');
const used = new Map();
for (const f of fs.readdirSync(rendererDir).filter((x) => x.endsWith('.js'))) {
  const s = fs.readFileSync(path.join(rendererDir, f), 'utf8');
  for (const m of s.matchAll(/\binv\(\s*'([a-zA-Z]+:[a-zA-Z0-9:_-]+)'/g)) {
    if (!used.has(m[1])) used.set(m[1], new Set());
    used.get(m[1]).add(f);
  }
}
assert.ok(used.size >= 250, `a felület sok csatornát használ (${used.size})`);
const notAllowed = [...used.keys()].filter((k) => !allowedInvoke.has(k));
assert.deepStrictEqual(notAllowed, [], `a felület nem engedélyezett csatornát hív: ${notAllowed.join(', ')}`);
const noHandler = [...used.keys()].filter((k) => !handlers.has(k));
assert.deepStrictEqual(noHandler, [], `a felület olyan csatornát hív, amire nincs main handler: ${noHandler.join(', ')}`);
/* 4. Minden engedélyezett invoke csatornára van main handler. */
const unusedAllowed = [...allowedInvoke].filter((k) => !handlers.has(k) && !allowedEvents.has(k)).sort();
assert.deepStrictEqual(unusedAllowed, [], `engedélyezett, de kezeletlen csatorna: ${unusedAllowed.join(', ')}`);
/* 5. A secret-ablak saját preloadja a saját csatornáit használja (nem a fő preloadot). */
const secretPre = fs.readFileSync(path.join(rendererDir, 'secret-preload.js'), 'utf8');
assert.ok(secretPre.includes('secret:submit') && secretPre.includes('secret:cancel'), 'a titok-ablak preloadja a saját csatornáit használja');
console.log(`OK ipc-selftest: ${emitted.size} esemény, ${allowedEvents.size} engedélyezett esemény, ${used.size} használt csatorna, ${handlers.size} main handler`);
