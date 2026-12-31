'use strict';
/* 0.3.1 – Terv mód.
 * Nagyobb (több lépésesnek ítélt) kérésnél, vagy ha a felhasználó kéri, az ügynök előbb
 * tervet mutat a chatben (lépések listája), és csak jóváhagyás után kezd dolgozni.
 * A döntés (shouldPlan) és a tervkészítés (makePlan) is itt él; a futtató (agent-runner)
 * és a főfolyamat (main.js) hívja. Demó módban is működik: a tervet heurisztikával állítjuk össze. */

const store = require('./store');
const vault = require('./vault');
const { streamChat } = require('./llm');

const PLAN_MODES = ['auto', 'always', 'off'];

// Kifejezett tervkérés: „terv mód”, „előbb mutass egy tervet”, „terv szerint dolgozz”, „plan mode”…
const PLAN_EXPLICIT_RE = new RegExp([
  'terv\\s*m[óo]d',
  'tervmod',
  'plan\\s*mode',
  '(?:el[őo]bb|el[őo]sz[őo]r|els[őo]ként)[^.!?\\n]{0,40}\\bterv',
  '\\btervet\\b[^.!?\\n]{0,24}\\b(?:mutass|kérek|kérj|szeretnék|szeretnék\\s+látni|akarok|kellene|majd\\s+utána|utána)',
  '\\bmutasd\\s+(?:el[őo]bb\\s+|el[őo]sz[őo]r\\s+)?a\\s+tervet',
  '\\bterv\\s+szerint\\b',
  '\\bterv\\s+alapj[áa]n\\b',
  '\\bkészíts\\s+(?:egy\\s+)?tervet\\s+(?:a\\s+)?(?:munk[áa]r[óo]l|feladatr[óo]l|hogyan|majd)',
  '\\bk[ée]sz[íi]ts(?:d|en[ée]l)?\\s+(?:el[őo]bb\\s+)?(?:egy\\s+)?tervet\\b',
  '\\btervet\\s+(?:k[ée]rek|mutass|k[ée]rlek)\\b',
  '\\bmutass(?:d)?\\s+(?:el[őo]bb\\s+|el[őo]sz[őo]r\\s+)?(?:egy\\s+)?tervet\\b',
  '\\bwalk\\s+me\\s+through\\s+(?:the\\s+)?plan'
].join('|'), 'i');

// Több lépésesnek látszó kérés jelei (automatikus mód).
const ACTION_VERBS_RE = /\b(készíts|készítsd|készítenél|írj|írd|keress|keresd|nézz|nyisd|nyisd\s+meg|töltsd|töltsd\s+le|futtasd|elemezd|foglald|hasonlítsd|gyűjtsd|ellenőrizd|javítsd|fordítsd|számold|tervezz|rendezd|hozz\s+létre|mentsd|olvasd|nézd\s+meg|vizsgáld|állítsd\s+össze|dolgozd\s+fel|készítsd\s+el|frissítsd|egészítsd\s+ki|csoportosítsd|értékeld|válaszd\s+ki|keress\s+rajta|kattints|jelentkezz|töltsd\s+ki)\b/gi;
const CONNECTOR_RE = /\b(utána|majd|aztán|végül|először|másodszor|harmadszor|ezután|és\s+utána|ezt\s+követően|végezetül)\b/gi;

function planModeFor(conversation, settings) {
  // A beszélgetés saját kapcsolója (a beírómező melletti „Terv mód” gomb) felülírja a beállítást.
  if (conversation && conversation.planMode === true) return 'always';
  if (conversation && conversation.planMode === false) return 'off';
  const m = settings && settings.planMode;
  return PLAN_MODES.includes(m) ? m : 'auto';
}

function looksMultiStep(text) {
  const t = String(text || '').trim();
  const signals = [];
  const sentences = t.split(/[.!?;\n]+/).map((s) => s.trim()).filter((s) => s.length > 12).length;
  const bullets = (t.match(/(^|\n)\s*(?:\d+[.)]|[-*•])\s+/g) || []).length;
  const verbs = (t.match(ACTION_VERBS_RE) || []).length;
  const connectors = (t.match(CONNECTOR_RE) || []).length;
  if (sentences >= 3) signals.push('több mondat');
  if (bullets >= 3) signals.push('felsorolás');
  if (verbs >= 3) signals.push('több tevékenység');
  if (verbs >= 2 && connectors >= 1) signals.push('egymás utáni lépések');
  if (t.length >= 320 && verbs >= 1) signals.push('hosszú kérés');
  const multi = (verbs >= 2 && (connectors >= 1 || bullets >= 2 || sentences >= 2)) || bullets >= 3 || sentences >= 4 || (t.length >= 320 && verbs >= 1);
  return { multi, signals, verbs, sentences, bullets, connectors };
}

/* Eldönti, kell-e tervet készíteni ehhez a felhasználói üzenethez. */
function shouldPlan(text, { settings = null, conversation = null } = {}) {
  const s = settings || store.getSettings();
  const t = String(text || '').trim();
  const mode = planModeFor(conversation, s);
  if (!t) return { plan: false, explicit: false, reason: 'üres üzenet', mode };
  const explicit = PLAN_EXPLICIT_RE.test(t);
  if (explicit) return { plan: true, explicit: true, reason: 'a felhasználó kifejezetten tervet kért', mode };
  if (mode === 'off') return { plan: false, explicit: false, reason: 'a terv mód ki van kapcsolva', mode };
  if (mode === 'always') return { plan: true, explicit: false, reason: 'a terv mód be van kapcsolva ehhez a beszélgetéshez', mode };
  if (t.length < 28) return { plan: false, explicit: false, reason: 'rövid kérés', mode };
  const h = looksMultiStep(t);
  return {
    plan: h.multi, explicit: false, mode,
    reason: h.multi ? `több lépéses kérés (${h.signals.join(', ')})` : 'egylépéses kérés'
  };
}

/* Egyszerű, beszédes cím a tervhez a kérés első mondatából. */
function planTitle(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  t = t.split(/[.!?\n]/)[0] || t;
  if (t.length > 64) t = t.slice(0, 63).trim() + '…';
  return t || 'Terv';
}

/* A beépített (demó / tartalék) terv: a kérés szavai alapján állítja össze a lépéseket. */
function demoPlan(agent, text, revision = '') {
  const t = String(text || '');
  const steps = [];
  const add = (re, step) => { if (re.test(t) && !steps.includes(step)) steps.push(step); };
  steps.push('Átnézem a kérést, és kigyűjtöm a szükséges részleteket');
  if (revision) steps.push(`Figyelembe veszem a módosítási kérésedet: ${String(revision).replace(/\s+/g, ' ').slice(0, 100)}`);
  add(/https?:\/\/|web|internet|keres|google|oldal|link|honlap/i, 'Utánanézek a weben a szükséges információknak');
  add(/f[áa]jl|file|dokument|ment[éa]s|mentsd|szerkeszd|szerkeszt/i, 'Elkészítem és elmentem a kért fájlt a munkaterületre');
  add(/jegyzet|note/i, 'Megírom a jegyzetet a jegyzetfüzetbe');
  add(/t[áa]bl[áa]zat|diagram|grafikon|k[áa]rtya|sz[áa]mol|összesít|kimutat|árfolyam|statisztika/i, 'Összeállítom a táblázatot és a diagramot');
  add(/elemezd|hasonlítsd|értékeld|vizsgáld/i, 'Elemzem az adatokat, és kiemelem a lényeget');
  add(/ellenőr|teszt|próba|ellenőrizd/i, 'Ellenőrzöm az eredményt, és kijavítom, ha kell');
  if (steps.length < 3) steps.push('Végigviszem a szükséges lépéseket az eszközeimmel');
  steps.push('Összefoglalom az eredményt a chatben, és átadom neked');
  return { title: planTitle(text), steps: steps.slice(0, 7) };
}

/* A modell válaszából kiolvassa a tervet: JSON {title, steps[]} vagy számozott lista. */
function parsePlan(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const tryJson = (s) => {
    try {
      const v = JSON.parse(s);
      return normalizePlanObject(v);
    } catch (_) { return null; }
  };
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  let p = tryJson(cleaned);
  if (p) return p;
  const first = cleaned.indexOf('{'); const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) { p = tryJson(cleaned.slice(first, last + 1)); if (p) return p; }
  const fB = cleaned.indexOf('['); const lB = cleaned.lastIndexOf(']');
  if (fB >= 0 && lB > fB) { p = tryJson(cleaned.slice(fB, lB + 1)); if (p) return p; }
  // Számozott vagy felsorolt sorok
  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const steps = [];
  let title = '';
  for (const line of lines) {
    const m = line.match(/^(?:\d+[.)]|[-*•])\s+(.+)$/);
    if (m) { steps.push(m[1].replace(/^\*\*|\*\*$/g, '').trim()); continue; }
    if (!title && /^(cím|title|terv)\s*[:：-]\s*/i.test(line)) title = line.replace(/^(cím|title|terv)\s*[:：-]\s*/i, '').trim();
  }
  const clean = steps.map((s) => String(s || '').replace(/^["'„”]+|["'„”]+$/g, '').trim()).filter((s) => s.length > 2);
  if (clean.length >= 2) return { title, steps: clean.slice(0, 12) };
  return null;
}

function normalizePlanObject(v) {
  if (!v) return null;
  let arr = null; let title = '';
  if (Array.isArray(v)) arr = v;
  else if (typeof v === 'object') {
    title = String(v.title || v.cim || v.name || '').trim();
    arr = Array.isArray(v.steps) ? v.steps : (Array.isArray(v.plan) ? v.plan : (Array.isArray(v.lepesek) ? v.lepesek : null));
  }
  if (!arr) return null;
  const steps = arr.map((s) => (typeof s === 'string' ? s : (s && typeof s === 'object' ? String(s.step || s.title || s.text || s.description || '') : '')))
    .map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter((s) => s.length > 2).slice(0, 12);
  if (!steps.length) return null;
  return { title: title.slice(0, 100), steps };
}

function planPrompt({ agent, text, revision = '' }) {
  const sys = [
    'Te egy munkaterv-készítő vagy a TreeAI asztali alkalmazásban. A felhasználó kéréséből rövid, végrehajtható tervet készítesz.',
    'A válaszod KIZÁRÓLAG érvényes JSON legyen, semmi más szöveg, sem kódblokk:',
    '{"title":"rövid cím","steps":["1. lépés","2. lépés","3. lépés"]}',
    'Szabályok: 3–7 lépés; minden lépés egy rövid, cselekvő mondat (igei szerkezet), magyarul; a lépések valóban végrehajthatók legyenek a rendelkezésre álló eszközökkel (fájlok, web, jegyzetek, böngésző, parancsok); ne írj bele árat, ígéretet vagy találgatást; ne kérj olyat, amihez a felhasználó jóváhagyása kellene (azt a lépés jelzi: „engedélyt kérek”).'
  ].join('\n');
  const user = [
    `Az ügynök neve: ${agent ? agent.name : 'Asszisztens'} (${agent && agent.kind === 'byte' ? 'TreeByte – önálló ügynök' : 'TreeBit – mindenes asszisztens'}).`,
    agent && agent.tagline ? `Az ügynök leírása: ${agent.tagline}` : '',
    `A felhasználó kérése:\n${String(text || '').slice(0, 4000)}`,
    revision ? `A felhasználó módosítási kérése a tervhez:\n${String(revision).slice(0, 1000)}` : ''
  ].filter(Boolean).join('\n\n');
  return { sys, user };
}

/* Terv készítése: valódi modellnél LLM-hívással (JSON), demóban vagy hiba esetén heurisztikával. */
async function makePlan({ agent = null, text = '', history = [], revision = '', signal = null, model = '' } = {}) {
  const id = store.uid('plan');
  const settings = store.getSettings();
  const provider = { ...(settings.provider || {}) };
  // 0.3.5: a terv is a beszélgetés saját modelljével készül (ha van), különben az ügynökével.
  const override = String(model || '').trim() || (agent && agent.model ? String(agent.model).trim() : '');
  if (override) provider.model = override;
  const base = { id, title: planTitle(text), steps: [], source: 'demo', reason: '' };
  if (!provider || provider.type === 'demo') {
    const d = demoPlan(agent, text, revision);
    return { ...base, ...d, source: 'demo' };
  }
  const apiKey = vault.getProviderKey();
  if (!apiKey && !/localhost|127\.0\.0\.1/i.test(String(provider.baseUrl || ''))) {
    const d = demoPlan(agent, text, revision);
    return { ...base, ...d, source: 'fallback', error: 'Nincs API kulcs a modellhez – a terv heurisztikával készült.' };
  }
  try {
    const { sys, user } = planPrompt({ agent, text, revision });
    const messages = [{ role: 'system', content: sys }];
    for (const h of (history || []).slice(-6)) {
      if (h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string' && h.content.trim()) messages.push({ role: h.role, content: String(h.content).slice(0, 1200) });
    }
    messages.push({ role: 'user', content: user });
    const res = await streamChat({ provider, apiKey, messages, tools: [], temperature: 0.2, signal });
    const parsed = parsePlan(res && res.content);
    if (parsed && parsed.steps && parsed.steps.length) {
      return {
        id, title: parsed.title || planTitle(text), steps: parsed.steps, source: 'llm',
        usage: res.usage ? { input: res.usage.input || 0, output: res.usage.output || 0, estimated: !!res.usage.estimated } : null
      };
    }
    const d = demoPlan(agent, text, revision);
    return { ...base, ...d, source: 'fallback', error: 'A modell nem adott értelmezhető tervet – heurisztikával készült.' };
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    const d = demoPlan(agent, text, revision);
    return { ...base, ...d, source: 'fallback', error: err.message || String(err) };
  }
}

/* A jóváhagyott terv szövege a rendszerprompthoz (a futtató fűzi a system prompt végére). */
function approvedPlanText(plan) {
  if (!plan || !Array.isArray(plan.steps) || !plan.steps.length) return '';
  const lines = plan.steps.map((s, i) => `${i + 1}. ${s}`);
  return [
    '[Jóváhagyott terv]',
    `A felhasználó jóváhagyta az alábbi tervet${plan.title ? ` („${plan.title}”)` : ''}. Dolgozz eszerint, lépésről lépésre, és minden lépésnél írd le röviden, mit teszel. Ha egy lépés nem hajtható végre, mondd el, és javasolj helyette mást – a terv többi részét vidd végig.`,
    lines.join('\n')
  ].join('\n');
}

module.exports = {
  PLAN_MODES, PLAN_EXPLICIT_RE, planModeFor, looksMultiStep, shouldPlan, demoPlan, parsePlan,
  makePlan, planTitle, approvedPlanText, planPrompt
};
