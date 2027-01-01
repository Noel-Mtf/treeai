'use strict';
/* TreeAI 0.4.7 – hosszú távú memória.
 *
 * Két réteg:
 *   - globális memória (settings.globalMemory): minden TreeBit és TreeByte számára közös tények
 *   - ügynök-memória (agent.memory): az adott ügynökhöz tartozó tények (már 0.1.0 óta megvolt)
 * Minden elem: { id, text, createdAt, updatedAt, source: 'user' | 'auto' | 'tool', deleted? }
 * A törölt elemek tombstone-ként (deleted:true) maradnak a tömbben, hogy a szinkron átvigye a törlést;
 * a felület és a rendszerprompt kihagyja őket.
 * Az automatikus kinyerés heurisztikus (ingyenes, modell nélkül is működik): a felhasználó üzeneteiből
 * kiemeli a tartós tényeket (név, lakhely, foglalkozás, kedvencek, szeret/nem szeret, tiltások, „jegyezd meg”).
 */
const store = require('./store');

const MAX_ITEMS = 200;           // ügynökönként / globálisan ennyi élő elem lehet
const MAX_TEXT = 300;

function normText(t) { return String(t || '').replace(/\s+/g, ' ').trim(); }
function keyOf(t) { return normText(t).toLowerCase().replace(/[.!?,;:]+$/g, '').replace(/^(a|az|egy)\s+/i, ''); }
function scopeList(scope) {
  if (scope === 'global') {
    const s = store.getSettings();
    if (!Array.isArray(s.globalMemory)) s.globalMemory = [];
    return { arr: s.globalMemory, save: () => store.updateSettings({ globalMemory: s.globalMemory }) };
  }
  const id = String(scope || '').replace(/^agent:/, '');
  const agent = store.getAgent(id);
  if (!agent) return null;
  if (!Array.isArray(agent.memory)) agent.memory = [];
  return { arr: agent.memory, save: () => store.updateAgent(id, { memory: agent.memory }) };
}

/* Az összes élő (nem törölt) elem: [{ ...item, scope: 'global' | 'agent:<id>', agentId, agentName }] */
function listAll() {
  const out = [];
  const s = store.getSettings();
  for (const m of (s.globalMemory || [])) if (m && !m.deleted) out.push({ ...m, scope: 'global', agentId: '', agentName: 'Közös memória' });
  for (const a of store.listAgents()) {
    for (const m of (a.memory || [])) if (m && !m.deleted) out.push({ ...m, scope: `agent:${a.id}`, agentId: a.id, agentName: a.name });
  }
  return out;
}
/* Nyers lista a szinkronhoz: élők és tombstone-ok is. */
function listRaw() {
  const out = [];
  const s = store.getSettings();
  for (const m of (s.globalMemory || [])) if (m && m.text) out.push({ id: m.id, scope: 'global', agentId: '', text: m.text, createdAt: m.createdAt, updatedAt: m.updatedAt || m.createdAt, source: m.source || 'user', deleted: !!m.deleted });
  for (const a of store.listAgents()) {
    for (const m of (a.memory || [])) if (m && m.text) out.push({ id: m.id, scope: `agent:${a.id}`, agentId: a.id, text: m.text, createdAt: m.createdAt, updatedAt: m.updatedAt || m.createdAt, source: m.source || 'user', deleted: !!m.deleted });
  }
  return out;
}
function findItem(id) {
  const s = store.getSettings();
  for (const m of (s.globalMemory || [])) if (m && m.id === id) return { item: m, scope: 'global' };
  for (const a of store.listAgents()) for (const m of (a.memory || [])) if (m && m.id === id) return { item: m, scope: `agent:${a.id}` };
  return null;
}
/* Hozzáadás: ha már van ugyanilyen (kis-nagybetűtől függetlenül) élő elem, nem duplikál. */
/* Monoton időbélyeg: ha a másik eszköz órája előre jár (távoli elem updatedAt-je a jövőben van),
 * a helyi szerkesztés/törlés akkor is frissebb lesz, mint a távoli – különben a törlés visszaéledne. */
function bump(prev) {
  const now = Date.parse(store.now());
  const old = Date.parse(prev || '');
  const t = Math.max(Number.isFinite(now) ? now : Date.now(), Number.isFinite(old) ? old + 1 : 0);
  return new Date(t).toISOString();
}
function add({ scope = 'global', text, source = 'user' } = {}) {
  const t = normText(text).slice(0, MAX_TEXT);
  if (t.length < 3) return null;
  const list = scopeList(scope);
  if (!list) return null;
  const k = keyOf(t);
  const existing = list.arr.find((m) => m && !m.deleted && keyOf(m.text) === k);
  if (existing) return { ...existing, scope, duplicate: true };
  const alive = list.arr.filter((m) => m && !m.deleted);
  if (alive.length >= MAX_ITEMS) return null;
  const now = store.now();
  const item = { id: store.uid('mem'), text: t, createdAt: now, updatedAt: now, source };
  list.arr.push(item);
  list.save();
  return { ...item, scope };
}
function update(id, text, scopeHint = '') {
  const t = normText(text).slice(0, MAX_TEXT);
  if (t.length < 2) return null;
  const found = scopeHint ? { item: (scopeList(scopeHint) || { arr: [] }).arr.find((m) => m && m.id === id), scope: scopeHint } : findItem(id);
  if (!found || !found.item) return null;
  found.item.text = t;
  found.item.updatedAt = bump(found.item.updatedAt);
  if (found.item.source === 'auto' && scopeHint === undefined) { /* marad */ }
  found.item.source = found.item.source === 'auto' ? 'auto' : 'user';
  (scopeList(found.scope) || { save: () => {} }).save();
  return { ...found.item, scope: found.scope };
}
function remove(id, scopeHint = '') {
  const found = scopeHint ? { item: (scopeList(scopeHint) || { arr: [] }).arr.find((m) => m && m.id === id), scope: scopeHint } : findItem(id);
  if (!found || !found.item) return false;
  found.item.deleted = true;
  found.item.updatedAt = bump(found.item.updatedAt);
  (scopeList(found.scope) || { save: () => {} }).save();
  return true;
}
function clearAgent(agentId) {
  const list = scopeList(`agent:${agentId}`);
  if (!list) return false;
  for (const m of list.arr) if (m && !m.deleted) { m.deleted = true; m.updatedAt = bump(m.updatedAt); }
  list.save();
  return true;
}

/* A szinkronból érkező elem alkalmazása (LWW: a frissebb updatedAt nyer). */
function applyRemote({ id, scope = 'global', text, createdAt, updatedAt, source, deleted } = {}) {
  if (!id) return false;
  const list = scopeList(scope === 'global' ? 'global' : scope);
  if (!list) return false;
  const at = Date.parse(updatedAt || '') || Date.now();
  const iso = new Date(at).toISOString();
  const idx = list.arr.findIndex((m) => m && m.id === id);
  if (idx >= 0) {
    const cur = list.arr[idx];
    const curAt = Date.parse(cur.updatedAt || cur.createdAt || '') || 0;
    if (curAt > at) return false;
    list.arr[idx] = { id, text: normText(text).slice(0, MAX_TEXT), createdAt: cur.createdAt || createdAt || iso, updatedAt: iso, source: source || cur.source || 'user', ...(deleted ? { deleted: true } : {}) };
  } else {
    if (deleted) return false;          // törölt elem, ami helyben nincs: nincs mit tenni
    if (!normText(text)) return false;
    list.arr.push({ id, text: normText(text).slice(0, MAX_TEXT), createdAt: createdAt || iso, updatedAt: iso, source: source || 'user' });
  }
  list.save();
  return true;
}
function removeLocal(id) {
  for (const scope of ['global', ...store.listAgents().map((a) => `agent:${a.id}`)]) {
    const list = scopeList(scope);
    if (!list) continue;
    const idx = list.arr.findIndex((m) => m && m.id === id);
    if (idx >= 0) { list.arr.splice(idx, 1); list.save(); return true; }
  }
  return false;
}

/* A rendszerpromptba kerülő szöveg: a közös memória és az ügynök saját memóriája. */
function promptText(agent) {
  const s = store.getSettings();
  const global = (s.globalMemory || []).filter((m) => m && !m.deleted && m.text).slice(0, 80);
  const own = agent && Array.isArray(agent.memory) ? agent.memory.filter((m) => m && !m.deleted && m.text).slice(0, 80) : [];
  const parts = [];
  if (global.length) parts.push(`A felhasználóról szóló, minden TreeBit és TreeByte számára közös tartós memória (a felhasználó szerkesztheti; az azonosítókkal hivatkozhatsz rájuk):\n${global.map((m) => `- [${m.id}] ${m.text}${m.source === 'auto' ? ' (automatikusan feljegyezve)' : ''}`).join('\n')}`);
  if (own.length) parts.push(`A tartós memóriád (a felhasználó szerkesztheti; az azonosítókkal hivatkozhatsz rájuk):\n${own.map((m) => `- [${m.id}] ${m.text}${m.source === 'auto' ? ' (automatikusan feljegyezve)' : ''}`).join('\n')}`);
  if (!parts.length) return 'A memóriád még üres. Ha a felhasználó kéri, vagy tartósan hasznos tényt tanulsz, a memory_add eszközzel jegyezheted meg.';
  return parts.join('\n\n') + '\n\nEzeket a tényeket vedd figyelembe a válaszaidban (pl. a nevét, a szokásait, a kedvenceit, a tiltásait), de ne ismételd el őket feleslegesen. Ha a felhasználó valamit módosít vagy töröl, a memory_update / memory_remove eszközzel kövesd.';
}

/* ------------------------- automatikus kinyerés ------------------------- */
/* Heurisztikus kinyerés a felhasználó üzenetéből. Visszaad: [{ text, kind }] */
function extractFacts(text) {
  const raw = String(text || '').replace(/\r/g, '\n');
  const out = [];
  const seen = new Set();
  const add = (t) => {
    const v = normText(t).replace(/^[,;:–-]\s*/, '').replace(/[.!?]+$/, '').trim();
    if (v.length < 4 || v.length > 180) return;
    const k = keyOf(v);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ text: v, kind: 'auto' });
  };
  // Mondatokra bontás (a „jegyezd meg” utáni részt külön is nézzük).
  const sentences = raw.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  for (let s of sentences) {
    const low = s.toLowerCase();
    let m;
    if ((m = s.match(/(?:jegyezd\s+meg|eml[ée]kezz(?:\s+r[áa])?|jegyezd\s+fel|t[áa]rold(?:\s+el)?|ne\s+felejtsd\s+el)[,:]?\s+(?:hogy\s+)?(.+)$/i))) { add(m[1]); continue; }
    if ((m = s.match(/(?:a\s+nevem|nevem)\s+([\p{L}][\p{L}\s-]{1,40})/iu))) { add(`A felhasználó neve: ${m[1]}`); continue; }
    if ((m = s.match(/(?:h[íi]vj(?:\s+engem)?|sz[óo]l[íi]ts(?:\s+engem)?)\s+([\p{L}][\p{L}\s-]{1,30}?)(?:\s+nak|\s+nek)?[.!?,]?$/iu))) { add(`A felhasználót így hívják: ${m[1]}`); continue; }
    if ((m = s.match(/(?:^|\s)([A-ZÁÉÍÓÖŐÚÜŰ][\p{L}-]{1,25})\s+vagyok\b/u))) { add(`A felhasználó neve: ${m[1]}`); continue; }
    if ((m = s.match(/(?:lakom|[ée]lek|[ée]l(?:ek)?)\s+(?:a\s+|az\s+)?([\p{L}][\p{L}\s-]{2,40}?)(?:-?ban|-?ben|ban|ben|n|on|en|ön)(?:[.,!?]|$)/iu))) { add(`A felhasználó itt lakik: ${m[1]}`); continue; }
    if ((m = s.match(/(?:^|\s)([A-ZÁÉÍÓÖŐÚÜŰ][\p{L}-]{2,25}(?:-?ban|-?ben))\s+(?:lakom|[ée]lek)/u))) { add(`A felhasználó itt lakik: ${m[1]}`); continue; }
    if ((m = s.match(/(?:foglalkoz[áa]som|munk[áa]m|dolgozom(?:\s+mint)?|profession?m)\s+(?:az\s+|a\s+|egy\s+)?(.{3,60})/i))) { add(`A felhasználó foglalkozása: ${m[1]}`); continue; }
    if ((m = s.match(/kedvenc\s+([\p{L}-]{2,20})(?:em|m)?\s+(?:a|az)\s+(.{2,60})/iu))) { add(`A felhasználó kedvenc ${m[1]}a: ${m[2]}`); continue; }
    if ((m = s.match(/a\s+kedvencem\s+(?:a\s+|az\s+)?(.{2,60})/i))) { add(`A felhasználó kedvence: ${m[1]}`); continue; }
    if ((m = s.match(/(?:nem\s+szeretem|ut[áa]lom|nem\s+kedvelem)\s+(?:a\s+|az\s+)?(.{2,60})/i))) { add(`A felhasználó nem szereti: ${m[1]}`); continue; }
    if ((m = s.match(/(?:szeretem|im[áa]dom|kedvelem)\s+(?:a\s+|az\s+)?(.{2,60})/i))) { add(`A felhasználó szereti: ${m[1]}`); continue; }
    if ((m = s.match(/\b(soha\s+ne|ne\s+(?:k[ée]rdezz|zavard|h[íi]vd|eml[ée]keztess)|mindig\s+(?:k[ée]rdezz|haszn[áa]ld|v[áa]laszolj))\b.{3,80}/i))) { add(`Kérés a viselkedésre: ${normText(m[0])}`); continue; }
    if ((m = s.match(/(?:van\s+egy|van\s+k[ée]t)\s+([\p{L}][\p{L}\s-]{2,25})(?:\s+(?:nev[űu]|nevű))?\s+([\p{L}][\p{L}\s-]{1,25})/iu)) && /kutya|macska|cic[aá]|kis[áa]llat|aut[óo]|motor|bicikli|haj[óo]|gyerek|l[áa]ny|fiam|feles[ée]g|f[ée]rj|bar[áa]t/i.test(m[1] + ' ' + m[2])) { add(`A felhasználónak van: ${normText(m[1])} – ${normText(m[2])}`); continue; }
    if ((m = s.match(/(?:a\s+)?(e-?mail(?:c[íi]mem|c[íi]mem)?|email(?:em|címem)?)\s*[:=]?\s*([\w.+-]+@[\w-]+\.[\w.]+)/i))) { add(`A felhasználó e-mail címe: ${m[2]}`); continue; }
    if ((m = s.match(/(?:a\s+)?(telefonsz[áa]mom|sz[áa]mom)\s*[:=]?\s*(\+?[\d\s-]{7,20})/i))) { add(`A felhasználó telefonszáma: ${normText(m[2])}`); continue; }
    void low;
  }
  return out.slice(0, 8);
}

/* Egy teljes kör (felhasználói üzenet + asszisztens válasz) utáni automatikus kinyerés.
 * A felhasználó üzeneteiből dolgozik; a talált tények a globális memóriába kerülnek (minden TreeBit és
 * TreeByte látja), kivéve, ha az ügynöknek saját, témába vágó memóriája van – egyszerűen: globálisba.
 * Visszaad: a hozzáadott elemek listája. */
function autoExtract({ agentId = '', userTexts = [], settings = null } = {}) {
  const s = settings || store.getSettings();
  if (s.memoryAuto === false) return [];
  const added = [];
  for (const ut of userTexts) {
    for (const f of extractFacts(ut)) {
      const exists = listAll().some((m) => keyOf(m.text) === keyOf(f.text));
      if (exists) continue;
      const item = add({ scope: 'global', text: f.text, source: 'auto' });
      if (item && !item.duplicate) added.push(item);
    }
  }
  return added;
}

module.exports = {
  MAX_ITEMS, MAX_TEXT, normText, keyOf, listAll, listRaw, findItem, add, update, remove, clearAgent,
  applyRemote, removeLocal, promptText, extractFacts, autoExtract
};
