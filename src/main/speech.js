'use strict';

/**
 * Beszédleírás (speech-to-text) – 0.7.1.
 *
 * A felvett hangot egy OpenAI-kompatibilis `/audio/transcriptions` végpontra küldi.
 * Három útvonal lehet, ebben a sorrendben:
 *
 *   1. own      – a felhasználó saját beszédleírás-kulcsa (Beállítások → Adatok → Beszédleírás),
 *                 bármely OpenAI-kompatibilis végponttal (alap: https://api.openai.com/v1)
 *   2. builtin  – a beépített, ingyenes kulcs: Cloudflare Workers AI
 *                 (`@cf/openai/whisper-large-v3-turbo`), a build titkaiból (WORKERS_AI_TOKEN, CF_ACCOUNT_ID)
 *   3. groq     – a beépített, ingyenes tartalék: Groq (`whisper-large-v3-turbo`, GROQ_API_KEY).
 *                 Akkor lép be, ha a Cloudflare nem megy (pl. elfogyott a napi keret) vagy nincs beállítva.
 *   4. provider – a Modell fülön beállított OpenAI-kompatibilis chat-szolgáltató kulcsa (a régi út)
 *
 * A saját kulcs mindig felülírja a beépítettet. Ha egy útvonal nem működik (pl. a beépített
 * napi kerete elfogyott), a következővel próbálkozik, és ha mind elbukik, érthető magyar hibát ad.
 * A szövegfelolvasás (text-to-speech) a rendererben, a rendszer hangjával működik.
 */

const llm = require('./llm');
const buildSecrets = require('./build-secrets');

const DEFAULT_MODEL = 'whisper-1';
const BUILTIN_MODEL = '@cf/openai/whisper-large-v3-turbo';
const GROQ_MODEL = 'whisper-large-v3-turbo';
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const DEFAULT_OWN_BASE = 'https://api.openai.com/v1';
const NO_KEY_ERROR = 'A beszédleíráshoz nincs elérhető kulcs: a beépített beszédleírás ebben a buildben nincs beállítva, és saját kulcs sincs megadva. A Beállítások → Adatok → Beszédleírás és felolvasás részen adj meg egy saját kulcsot (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató), vagy használd a rendszer beszédfelismerését.';
const MAX_BYTES = 25 * 1024 * 1024;
const ROUTE_LABELS = Object.freeze({
  own: 'Saját kulcs',
  builtin: 'Beépített kulcs',
  groq: 'Beépített kulcs (Groq)',
  provider: 'Saját kulcs (a Modell fül szolgáltatója)',
  none: 'Nincs kulcs'
});

function isLocalBase(baseUrl) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(String(baseUrl || ''));
}

function extensionFor(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('wav')) return 'wav';
  if (m.includes('flac')) return 'flac';
  return 'webm';
}

function toBuffer(audio) {
  if (Buffer.isBuffer(audio)) return audio;
  if (audio instanceof Uint8Array) return Buffer.from(audio);
  if (typeof audio === 'string') {
    const clean = audio.replace(/^data:[^;]+;base64,/, '');
    return Buffer.from(clean, 'base64');
  }
  if (audio && typeof audio === 'object' && audio.type === 'Buffer' && Array.isArray(audio.data)) return Buffer.from(audio.data);
  return null;
}

/* A beépített Cloudflare Workers AI útvonal (ha a buildbe bekerült a két titok). */
function builtinConfig() {
  let w = null;
  try { w = typeof buildSecrets.workersAi === 'function' ? buildSecrets.workersAi() : null; } catch (_) { w = null; }
  if (!w || !w.token || !w.accountId) return null;
  return {
    route: 'builtin',
    base: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(w.accountId)}/ai/v1`,
    key: w.token,
    model: BUILTIN_MODEL
  };
}

/* A beépített Groq tartalék útvonal (ha a GROQ_API_KEY bekerült a buildbe). */
function groqConfig() {
  let key = '';
  try { key = typeof buildSecrets.groqKey === 'function' ? String(buildSecrets.groqKey() || '').trim() : ''; } catch (_) { key = ''; }
  if (!key) return null;
  return { route: 'groq', base: GROQ_BASE, key, model: GROQ_MODEL };
}

/** Az elérhető beszédleírás-útvonalak, fontossági sorrendben. */
function routes(ctx = {}) {
  const speech = (ctx && ctx.speech) || {};
  const model = String(speech.sttModel || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const list = [];
  const ownKey = String(ctx.ownKey || '').trim();
  if (ownKey) {
    const ownBase = String(ctx.ownBaseUrl || '').trim();
    list.push({ route: 'own', base: ownBase ? llm.normalizeBaseUrl(ownBase) : DEFAULT_OWN_BASE, key: ownKey, model });
  }
  const builtin = builtinConfig();
  if (builtin) list.push(builtin);
  const groq = groqConfig();
  if (groq) list.push(groq);
  const p = (ctx && ctx.provider) || {};
  const pkey = String(ctx.apiKey || '').trim();
  const pbase = llm.normalizeBaseUrl(p.baseUrl);
  if (p.type !== 'demo' && (pkey || isLocalBase(pbase))) list.push({ route: 'provider', base: pbase, key: pkey, model });
  return list;
}

function routeFlags(list) {
  const has = (id) => list.some((r) => r.route === id);
  return { own: has('own'), builtin: has('builtin'), groq: has('groq'), provider: has('provider') };
}

/** Van-e olyan beállítás, amivel a beszédleírás elindítható, és melyik úton. */
function status(ctx = {}) {
  const list = routes(ctx);
  const active = list[0] || null;
  const flags = routeFlags(list);
  if (!active) {
    return {
      ready: false, model: String((ctx.speech && ctx.speech.sttModel) || DEFAULT_MODEL), reason: NO_KEY_ERROR,
      route: 'none', routeLabel: ROUTE_LABELS.none, fallbacks: [], routes: flags, own: false, builtin: false, groq: false, provider: false
    };
  }
  return {
    ready: true, model: active.model, reason: '',
    route: active.route, routeLabel: ROUTE_LABELS[active.route],
    fallbacks: list.slice(1).map((r) => r.route),
    routes: flags, own: flags.own, builtin: flags.builtin, groq: flags.groq, provider: flags.provider
  };
}

/* Egy kérés egy útvonalon. Siker: { text, model }. Hiba: Error a részletekkel és a httpStatus-szal. */
async function send(route, { buf, mime, language }) {
  const model = route.model || DEFAULT_MODEL;
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mime }), `felvetel.${extensionFor(mime)}`);
  form.append('model', model);
  form.append('response_format', 'json');
  if (language) form.append('language', String(language).slice(0, 8));
  const headers = {};
  if (route.key) headers.Authorization = `Bearer ${route.key}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${route.base}/audio/transcriptions`, { method: 'POST', headers, body: form, signal: controller.signal });
    const raw = await res.text().catch(() => '');
    if (!res.ok) {
      const err = new Error(detailFrom(raw) || `ismeretlen hiba`);
      err.httpStatus = res.status;
      err.body = raw;
      throw err;
    }
    let text = '';
    try { const j = JSON.parse(raw); text = String(j.text || '').trim(); } catch (_) { text = String(raw || '').trim(); }
    return { text, model };
  } catch (err) {
    if (err && err.name === 'AbortError') { const e = new Error('időtúllépés'); e.timeout = true; throw e; }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function detailFrom(raw) {
  const text = String(raw || '');
  try {
    const j = JSON.parse(text);
    const d = (j && j.error && (j.error.message || j.error)) || (j && Array.isArray(j.errors) && j.errors[0] && (j.errors[0].message || j.errors[0])) || '';
    if (d) return String(typeof d === 'string' ? d : JSON.stringify(d)).slice(0, 300);
  } catch (_) { /* sima szöveg */ }
  return text.slice(0, 300);
}

function looksLikeQuota(status, body, message) {
  if (status === 429) return true;
  return /quota|neuron|daily|napi keret|limit|exceeded|rate.?limit|out of/i.test(`${message || ''} ${String(body || '').slice(0, 500)}`);
}

/* Érthető magyar hibaüzenet útvonalanként. */
function friendlyError(route, err) {
  const status = err && err.httpStatus;
  const detail = (err && err.message) || 'ismeretlen hiba';
  if (route.route === 'builtin') {
    if (status && looksLikeQuota(status, err.body, detail)) {
      return 'A beépített beszédleírás ingyenes napi kerete elfogyott (Cloudflare Workers AI). Holnap újra működik, vagy a Beállítások → Adatok → Beszédleírás részen megadott saját kulccsal azonnal.';
    }
    if (status === 401 || status === 403) return `A beépített beszédleírás kulcsát a szolgáltatás nem fogadta el (HTTP ${status}). Próbáld újra később, vagy adj meg saját kulcsot a Beállításokban.`;
    if (status >= 500) return `A beépített beszédleírás szolgáltatása most hibát ad (HTTP ${status}). Próbáld újra egy kicsit később, vagy adj meg saját kulcsot a Beállításokban.`;
    if (err && err.timeout) return 'A beépített beszédleírás nem válaszolt időben. Próbáld újra.';
    if (status) return `A beépített beszédleírás nem sikerült (HTTP ${status}): ${detail}`;
    return `A beépített beszédleírás nem érhető el (hálózati hiba): ${detail}`;
  }
  if (route.route === 'groq') {
    if (status === 429 || (status && looksLikeQuota(status, err.body, detail))) {
      return 'A beépített beszédleírás ingyenes tartalékának kerete is elfogyott (Groq: óránként 30 perc, naponta kb. 2 óra). Egy kis idő múlva újra működik, vagy a Beállítások → Adatok → Beszédleírás részen megadott saját kulccsal azonnal.';
    }
    if (status === 401 || status === 403) return `A beépített beszédleírás tartalék kulcsát a szolgáltatás nem fogadta el (Groq, HTTP ${status}). Próbáld újra később, vagy adj meg saját kulcsot a Beállításokban.`;
    if (status >= 500) return `A beépített beszédleírás tartaléka (Groq) most hibát ad (HTTP ${status}). Próbáld újra egy kicsit később, vagy adj meg saját kulcsot a Beállításokban.`;
    if (err && err.timeout) return 'A beépített beszédleírás tartaléka (Groq) nem válaszolt időben. Próbáld újra.';
    if (status) return `A beépített beszédleírás tartaléka (Groq) nem sikerült (HTTP ${status}): ${detail}`;
    return `A beépített beszédleírás tartaléka (Groq) nem érhető el (hálózati hiba): ${detail}`;
  }
  if (err && err.timeout) return 'A beszédleírás időtúllépés miatt megszakadt.';
  if (status) return `A beszédleírás nem sikerült (HTTP ${status}): ${detail}`;
  return `A beszédleírás nem sikerült: ${detail}`;
}

/**
 * Hang átírása szöveggé.
 * @param {{audio: Buffer|Uint8Array|string, mime?: string, language?: string, model?: string}} input
 * @param {{provider: object, apiKey: string, speech?: object, ownKey?: string, ownBaseUrl?: string}} ctx
 * @returns {Promise<{ok: boolean, text: string, model: string, route: string, routeLabel: string}>}
 */
async function transcribe(input = {}, ctx = {}) {
  const list = routes(ctx);
  if (!list.length) throw new Error(NO_KEY_ERROR);
  const buf = toBuffer(input.audio);
  if (!buf || !buf.length) throw new Error('Nem érkezett hangfelvétel a beszédleírásba.');
  if (buf.length > MAX_BYTES) throw new Error('A hangfelvétel túl nagy (max 25 MB).');
  const mime = input.mime || 'audio/webm';
  const errors = [];
  for (const route of list) {
    try {
      const out = await send(route, { buf, mime, language: input.language });
      return { ok: true, text: out.text, model: out.model, route: route.route, routeLabel: ROUTE_LABELS[route.route] };
    } catch (err) {
      errors.push({ route: route.route, message: friendlyError(route, err) });
    }
  }
  let message = errors[0].message;
  if (errors.length > 1) {
    const allQuota = errors.every((e) => (e.route === 'builtin' || e.route === 'groq') && /elfogyott/.test(e.message));
    if (allQuota) {
      message = 'A beépített beszédleírás ingyenes keretei elfogytak (Cloudflare Workers AI és a Groq tartalék is). A Cloudflare kerete holnap, a Groq kerete rövid idő múlva áll vissza – vagy a Beállítások → Adatok → Beszédleírás részen megadott saját kulccsal most azonnal működik.';
    } else {
      message += ` (A tartalék útvonalak sem működtek: ${errors.slice(1).map((e) => `${ROUTE_LABELS[e.route]} – ${e.message}`).join(' ')} )`;
    }
  }
  throw new Error(message);
}

module.exports = {
  transcribe, status, routes, builtinConfig, groqConfig, ROUTE_LABELS,
  DEFAULT_MODEL, BUILTIN_MODEL, GROQ_MODEL, GROQ_BASE, NO_KEY_ERROR, isLocalBase
};
