'use strict';

/**
 * Beszédleírás (speech-to-text).
 *
 * A felvett hangot egy OpenAI-kompatibilis `/audio/transcriptions` végpontra küldi
 * (alapból `whisper-1` modellel). A szövegfelolvasás (text-to-speech) a rendererben,
 * a rendszer hangjával működik, ezért ehhez itt nincs külön kód.
 */

const llm = require('./llm');

const DEFAULT_MODEL = 'whisper-1';
const NO_KEY_ERROR = 'A beszédleíráshoz valódi modell és API-kulcs kell (OpenAI-kompatibilis /audio/transcriptions végpont, pl. whisper-1).';
const MAX_BYTES = 25 * 1024 * 1024;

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

/** Van-e olyan beállítás, amivel a beszédleírás elindítható. */
function status({ provider, apiKey, speech } = {}) {
  const model = (speech && speech.sttModel) || DEFAULT_MODEL;
  const p = provider || {};
  const base = llm.normalizeBaseUrl(p.baseUrl);
  if (p.type === 'demo') return { ready: false, model, reason: NO_KEY_ERROR };
  if (!apiKey && !isLocalBase(base)) return { ready: false, model, reason: NO_KEY_ERROR };
  return { ready: true, model, reason: '' };
}

/**
 * Hang átírása szöveggé.
 * @param {{audio: Buffer|Uint8Array|string, mime?: string, language?: string, model?: string}} input
 * @param {{provider: object, apiKey: string}} ctx
 */
async function transcribe(input = {}, ctx = {}) {
  const st = status({ provider: ctx.provider, apiKey: ctx.apiKey, speech: { sttModel: input.model || (ctx.speech && ctx.speech.sttModel) } });
  if (!st.ready) throw new Error(st.reason);
  const buf = toBuffer(input.audio);
  if (!buf || !buf.length) throw new Error('Nem érkezett hangfelvétel a beszédleírásba.');
  if (buf.length > MAX_BYTES) throw new Error('A hangfelvétel túl nagy (max 25 MB).');
  const base = llm.normalizeBaseUrl(ctx.provider && ctx.provider.baseUrl);
  const model = st.model || DEFAULT_MODEL;
  const mime = input.mime || 'audio/webm';
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mime }), `felvetel.${extensionFor(mime)}`);
  form.append('model', model);
  form.append('response_format', 'json');
  if (input.language) form.append('language', String(input.language).slice(0, 8));
  const headers = {};
  if (ctx.apiKey) headers.Authorization = `Bearer ${ctx.apiKey}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${base}/audio/transcriptions`, { method: 'POST', headers, body: form, signal: controller.signal });
    const raw = await res.text().catch(() => '');
    if (!res.ok) {
      let detail = raw.slice(0, 300);
      try { const j = JSON.parse(raw); detail = (j.error && (j.error.message || j.error)) || detail; } catch (_) { /* sima szöveg */ }
      throw new Error(`A beszédleírás nem sikerült (HTTP ${res.status}): ${detail || 'ismeretlen hiba'}`);
    }
    let text = '';
    try { const j = JSON.parse(raw); text = String(j.text || '').trim(); } catch (_) { text = String(raw || '').trim(); }
    return { ok: true, text, model };
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('A beszédleírás időtúllépés miatt megszakadt.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { transcribe, status, DEFAULT_MODEL, NO_KEY_ERROR, isLocalBase };
