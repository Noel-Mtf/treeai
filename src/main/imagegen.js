'use strict';
/*
 * TreeAI – Képfestő (image generator)
 * -----------------------------------
 * - Ha a beállított szolgáltató OpenAI-kompatibilis és van API kulcs, a
 *   /images/generations végpontot hívja (pl. gpt-image-1, dall-e-3).
 * - Demó módban (API kulcs nélkül) helyi, generatív absztrakt PNG-t készít,
 *   hogy a felület és a fájlmentés API kulcs nélkül is kipróbálható legyen.
 * A kész képek az ügynök munkaterületének "kepek" mappájába kerülnek.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const store = require('./store');
const vault = require('./vault');
const providers = require('./providers');

/* ------------------------------- PNG író -------------------------------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/* --------------------------- Generatív demó kép -------------------------- */
function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [Math.round(hue(h + 1 / 3) * 255), Math.round(hue(h) * 255), Math.round(hue(h - 1 / 3) * 255)];
}

function makeDemoPng(prompt, width, height, variant = 0) {
  const seed = hashString(`${prompt}|${variant}`);
  const rnd = rngFrom(seed);
  const p = String(prompt || '').toLowerCase();
  const isNight = /(éj|ejj|hold|csillag|night|moon|űr|csillag)/.test(p);
  const isWarm = /(naplemente|napnyugta|alkony|hajnal|pirkadat|meleg|sivatag|ősz|sunset|sunrise|autumn)/.test(p);
  const isCool = /(hó|havas|tél|jég|hegy|gleccser|snow|winter|ice)/.test(p);
  const isWater = /(tó|tenger|víz|folyó|part|hullám|lake|sea|river|ocean|water)/.test(p);
  const isPink = /(virág|rózsa|barack|cseresznye|pink|flower|blossom)/.test(p);
  const horizon = 0.56 + rnd() * 0.08;
  let skyTopH, skyBotH, sat = 0.5;
  if (isNight) { skyTopH = 232; skyBotH = 208; sat = 0.45; }
  else if (isWarm) { skyTopH = 262 + rnd() * 20; skyBotH = 22 + rnd() * 14; sat = 0.62; }
  else if (isCool) { skyTopH = 208; skyBotH = 192; sat = 0.42; }
  else if (isPink) { skyTopH = 250; skyBotH = 338 + rnd() * 14; sat = 0.5; }
  else { skyTopH = 205 + rnd() * 20; skyBotH = 42 + rnd() * 25; sat = 0.55; }
  const skyTop = hslToRgb(skyTopH, sat, isNight ? 0.16 : 0.62);
  const skyMid = hslToRgb((skyTopH + skyBotH) / 2 + (isNight ? 0 : 30), sat, isNight ? 0.24 : 0.74);
  const skyBot = hslToRgb(skyBotH, sat * (isNight ? 0.6 : 0.95), isNight ? 0.42 : 0.84);
  const sunX = 0.18 + rnd() * 0.64;
  const sunY = horizon - 0.10 - rnd() * 0.22;
  const sunR = 0.045 + rnd() * 0.03;
  const sunCol = isNight ? [236, 240, 250] : (isWarm ? [255, 214, 150] : [255, 248, 226]);
  const aspect = width / height;
  // Dombok / hegygerincek (a láthatár fölött, fokozatosan sötétedő rétegek)
  const ridges = [];
  const ridgeHue = isWarm ? 20 + rnd() * 15 : (isCool ? 205 + rnd() * 15 : 135 + rnd() * 35);
  for (let i = 0; i < 3; i++) {
    ridges.push({
      h: 0.07 + i * 0.055 + rnd() * 0.03,
      f1: 1.2 + rnd() * 2.4, f2: 3.5 + rnd() * 4.5, p1: rnd() * 6.28, p2: rnd() * 6.28,
      amp2: 0.015 + rnd() * 0.02,
      col: hslToRgb(ridgeHue + i * 6, isNight ? 0.3 : 0.32, (isNight ? 0.16 : 0.46) - i * 0.085)
    });
  }
  const groundFar = hslToRgb(ridgeHue, 0.3, isNight ? 0.12 : 0.34);
  const groundNear = hslToRgb(ridgeHue + 8, 0.34, isNight ? 0.08 : 0.22);
  const waterDeep = hslToRgb(isNight ? 222 : (isCool ? 200 : 195), 0.42, isNight ? 0.12 : 0.36);
  const waterNear = hslToRgb(isNight ? 226 : 200, 0.46, isNight ? 0.07 : 0.24);
  const rgba = Buffer.alloc(width * height * 4);
  const grain = 3 + rnd() * 3;
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1 || 1);
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1 || 1);
      let c;
      if (v <= horizon) {
        const t = v / horizon;
        c = t < 0.55 ? mix(skyTop, skyMid, t / 0.55) : mix(skyMid, skyBot, (t - 0.55) / 0.45);
        // csillagok
        if (isNight && v < horizon * 0.85) {
          const hsh = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453;
          const r = hsh - Math.floor(hsh);
          if (r > 0.9972) { const k = 0.85; c = mix(c, [245, 247, 255], k); }
        }
        // nap / hold és fényudvara
        const dx = (u - sunX) * aspect, dy = v - sunY;
        const d = Math.sqrt(dx * dx + dy * dy);
        const glow = Math.exp(-(d * d) / (sunR * sunR * 14)) * (isNight ? 0.22 : 0.42);
        c = mix(c, sunCol, glow);
        if (d < sunR) {
          const edge = Math.min(1, (sunR - d) / (sunR * 0.18));
          c = mix(c, sunCol, 0.55 + 0.45 * edge);
        }
        // domboldalak
        for (let i = ridges.length - 1; i >= 0; i--) {
          const rd = ridges[i];
          const line = horizon - rd.h + 0.035 * Math.sin(u * rd.f1 * 3.1 + rd.p1) + rd.amp2 * Math.sin(u * rd.f2 * 6.3 + rd.p2);
          if (v > line) {
            const soft = Math.min(1, (v - line) / 0.012);
            c = mix(c, rd.col, soft * (0.92 - i * 0.04));
          }
        }
      } else {
        const t = (v - horizon) / (1 - horizon);
        if (isWater) {
          c = mix(mix(skyBot, waterDeep, 0.55), waterNear, Math.pow(t, 0.8));
          // a nap tükröződése a vízen
          const reflW = 0.05 + t * 0.10;
          const shimmer = 0.5 + 0.5 * Math.sin(v * 140 + Math.sin(u * 38) * 2.2);
          const rx = Math.abs(u - sunX + Math.sin(v * 42 + seed) * 0.012 * t);
          const refl = Math.max(0, 1 - rx / reflW) * (0.35 + 0.45 * shimmer) * (1 - t * 0.55) * (isNight ? 0.5 : 0.85);
          c = mix(c, sunCol, refl);
          // finom hullámcsíkok
          const wave = Math.sin(v * 210 + Math.sin(u * 26 + seed) * 2.6);
          if (wave > 0.93) c = mix(c, skyBot, 0.10);
        } else {
          c = mix(groundFar, groundNear, Math.pow(t, 0.7));
        }
      }
      const n = (Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453) % 1;
      const noise = (n - Math.floor(n) - 0.5) * grain;
      // finom vignetta
      const vx = (u - 0.5) * 1.15, vy = (v - 0.5) * 1.15;
      const vig = 1 - Math.min(0.16, (vx * vx + vy * vy) * 0.28);
      const idx = (y * width + x) * 4;
      rgba[idx] = Math.max(0, Math.min(255, Math.round(c[0] * vig + noise)));
      rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(c[1] * vig + noise)));
      rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(c[2] * vig + noise)));
      rgba[idx + 3] = 255;
    }
  }
  return encodePng(width, height, rgba);
}

/* --------------------------- Valódi API hívás --------------------------- */
function parseSize(size) {
  const m = /^(\d{2,4})x(\d{2,4})$/.exec(String(size || ''));
  if (!m) return { width: 1024, height: 1024 };
  const w = Math.min(2048, Math.max(256, Number(m[1])));
  const h = Math.min(2048, Math.max(256, Number(m[2])));
  return { width: w, height: h };
}

/* ------------------- Képgenerálás szolgáltatónként (0.3.6) ------------------- */
/*
 * Támogatott utak:
 *  - OpenAI-kompatibilis /images/generations: OpenAI (gpt-image-1, dall-e-3), NVIDIA NIM (FLUX, SDXL),
 *    Together AI, Fireworks, OpenRouter, xAI, egyéni végpont. A válasz lehet data[0].b64_json,
 *    data[0].url vagy NVIDIA NIM esetén artifacts[0].base64.
 *  - Google Gemini generateContent (inline kép): gemini-2.5-flash-image stb.
 *  - Stability AI v2beta stable-image (multipart, Accept: image/*): a kód megvan (fetchImageStability),
 *    de a Stability a képgeneráló REST végpontjait megszüntette (410 endpoint_sunset), ezért a
 *    felület nem kínál Stability képmodellt. Egyéni (imageBaseUrl) végponttal a függvény működik.
 */
const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
function mimeOf(buf, fallback = 'image/png') {
  if (!buf || buf.length < 4) return fallback;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  return fallback;
}
function defaultImageModel(presetId, type) {
  const p = providers.get(presetId);
  if (p && p.imageModels && p.imageModels.length) return p.imageModels[0];
  if (type === 'gemini') return 'gemini-2.5-flash-image';
  if (type === 'stability') return 'stable-image-core';
  return 'gpt-image-1';
}
async function fetchImageOpenAI({ baseUrl, apiKey, model, prompt, size }) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('A képgeneráláshoz nincs beállítva végpont (base URL).');
  const url = `${base}/images/generations`;
  const body = { model: model || 'gpt-image-1', prompt, size: size || '1024x1024', n: 1 };
  // A dall-e modellek base64 választ is tudnak; a gpt-image-1 alapból b64_json-t ad.
  if (/dall-e/i.test(body.model)) body.response_format = 'b64_json';
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* ignore */ }
  if (!res.ok) {
    const msg = json?.error?.message || json?.detail?.message || json?.message || text.slice(0, 400) || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  const item = json?.data?.[0] || json?.images?.[0] || null;
  const artifact = json?.artifacts?.[0] || null; // NVIDIA NIM (FLUX) formátum
  if (item && item.b64_json) return Buffer.from(item.b64_json, 'base64');
  if (item && item.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new Error(`A kép letöltése nem sikerült (HTTP ${imgRes.status}).`);
    return Buffer.from(await imgRes.arrayBuffer());
  }
  if (artifact && artifact.base64) return Buffer.from(artifact.base64, 'base64');
  if (json?.image && typeof json.image === 'string') return Buffer.from(json.image, 'base64');
  throw new Error('A képszolgáltató nem adott vissza képet (sem b64_json, sem url).');
}
async function fetchImageGemini({ baseUrl, apiKey, model, prompt, size }) {
  const base = String(baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const m = model || 'gemini-2.5-flash-image';
  const url = `${base}/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey || '')}`;
  const aspect = /1536x1024/.test(size) ? '3:2' : /1024x1536/.test(size) ? '2:3' : '1:1';
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: aspect } }
  };
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* ignore */ }
  if (!res.ok) throw new Error(json?.error?.message || text.slice(0, 400) || `HTTP ${res.status}`);
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const img = parts.find((x) => x && (x.inlineData || x.inline_data));
  const data = img && ((img.inlineData && img.inlineData.data) || (img.inline_data && img.inline_data.data));
  if (!data) {
    const why = json?.promptFeedback?.blockReason || json?.candidates?.[0]?.finishReason || '';
    throw new Error(`A Gemini nem adott vissza képet${why ? ` (${why})` : ''}. Próbáld másik leírással, vagy válassz másik képmodellt.`);
  }
  return Buffer.from(data, 'base64');
}
async function fetchImageStability({ baseUrl, apiKey, model, prompt }) {
  const base = String(baseUrl || 'https://api.stability.ai').replace(/\/+$/, '');
  const m = String(model || 'stable-image-core');
  const endpoint = /ultra/i.test(m) ? 'ultra' : /sd3/i.test(m) ? 'sd3' : 'core';
  const url = `${base}/v2beta/stable-image/generate/${endpoint}`;
  const form = new FormData();
  form.append('prompt', prompt);
  form.append('output_format', 'png');
  if (endpoint === 'sd3') form.append('model', m);
  const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, Accept: 'image/*' }, body: form });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    let msg = t.slice(0, 400);
    try { msg = JSON.parse(t)?.errors?.join('; ') || JSON.parse(t)?.message || msg; } catch (_) { /* ignore */ }
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}
/** Egységes belépő: a megadott szolgáltatóhoz/protokollhoz választja a képgenerálás útját. */
async function fetchImageByProvider({ type, baseUrl, apiKey, model, prompt, size }) {
  if (type === 'gemini') return fetchImageGemini({ baseUrl, apiKey, model, prompt, size });
  if (type === 'stability') return fetchImageStability({ baseUrl, apiKey, model, prompt });
  if (/^gemini-/i.test(String(model || '')) && /image/i.test(String(model || ''))) {
    return fetchImageGemini({ baseUrl: /generativelanguage\.googleapis\.com/.test(String(baseUrl || '')) ? baseUrl : 'https://generativelanguage.googleapis.com/v1beta', apiKey, model, prompt, size });
  }
  return fetchImageOpenAI({ baseUrl, apiKey, model, prompt, size });
}
/** A háttérkompatibilitás miatt marad a régi nevű függvény (OpenAI-kompatibilis út). */
const fetchImage = fetchImageOpenAI;
/* --------------- 0.3.9: meglévő kép átgenerálása (kép-a-képből, utasítással) --------------- */
/** Az OpenAI-kompatibilis képgenerálás válaszából kiolvassa a képet (b64_json, url, artifact). */
async function readOpenAIImage(json, text, status) {
  const item = json?.data?.[0] || json?.images?.[0] || null;
  const artifact = json?.artifacts?.[0] || null;
  if (item && item.b64_json) return Buffer.from(item.b64_json, 'base64');
  if (item && item.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new Error(`A kép letöltése nem sikerült (HTTP ${imgRes.status}).`);
    return Buffer.from(await imgRes.arrayBuffer());
  }
  if (artifact && artifact.base64) return Buffer.from(artifact.base64, 'base64');
  if (json?.image && typeof json.image === 'string') return Buffer.from(json.image, 'base64');
  const msg = json?.error?.message || json?.detail?.message || json?.message || String(text || '').slice(0, 300) || `HTTP ${status || '?'}`;
  throw new Error(msg);
}
/** OpenAI-kompatibilis kép-a-képből: POST /images/edits (gpt-image-1, dall-e-2) – a meglévő kép + utasítás. */
async function editImageOpenAI({ baseUrl, apiKey, model, instruction, buf, mime, size }) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('A képgeneráláshoz nincs beállítva végpont (base URL).');
  const form = new FormData();
  form.append('model', model || 'gpt-image-1');
  form.append('prompt', instruction || 'Készíts egy finomabb, részletesebb változatot erről a képről.');
  form.append('n', '1');
  if (size) form.append('size', size);
  form.append('image', new Blob([buf], { type: mime || 'image/png' }), mime === 'image/jpeg' ? 'image.jpg' : 'image.png');
  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(`${base}/images/edits`, { method: 'POST', headers, body: form });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* nem JSON */ }
  if (!res.ok) throw new Error(json?.error?.message || text.slice(0, 300) || `HTTP ${res.status}`);
  return readOpenAIImage(json, text, res.status);
}
/** Gemini kép-a-képből: a meglévő képet inline_data-ként küldjük el az utasítással. */
async function editImageGemini({ baseUrl, apiKey, model, instruction, buf, mime, size }) {
  const base = String(baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const m = model || 'gemini-2.5-flash-image';
  const url = `${base}/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey || '')}`;
  const aspect = /1536x1024/.test(size || '') ? '3:2' : /1024x1536/.test(size || '') ? '2:3' : null;
  const body = {
    contents: [{ role: 'user', parts: [{ text: instruction || 'Készíts egy finomabb változatot erről a képről.' }, { inline_data: { mime_type: mime || 'image/png', data: buf.toString('base64') } }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], ...(aspect ? { imageConfig: { aspectRatio: aspect } } : {}) }
  };
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* nem JSON */ }
  if (!res.ok) throw new Error(json?.error?.message || text.slice(0, 300) || `HTTP ${res.status}`);
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const img = parts.find((x) => x && (x.inlineData || x.inline_data));
  const data = img && ((img.inlineData && img.inlineData.data) || (img.inline_data && img.inline_data.data));
  if (!data) throw new Error('A Gemini nem adott vissza képet a meglévő képből.');
  return Buffer.from(data, 'base64');
}
/** A meglévő kép leírása a beállított látó (chat) modellel – ha a szolgáltató nem tud kép-a-képből generálni. */
async function describeImage(settings, buf, mime) {
  try {
    const { streamChat } = require('./llm');
    const provider = { ...((settings && settings.provider) || {}) };
    if (!provider || provider.type === 'demo' || !provider.model) return '';
    const apiKey = provider.type === 'demo' ? '' : vault.getProviderKey();
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(String(provider.baseUrl || ''));
    if (!apiKey && !local) return '';
    const res = await streamChat({
      provider, apiKey, tools: [], temperature: 0.3,
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'Írd le magyarul, 2–4 mondatban, részletesen, mi látható a képen (tárgyak, stílus, színek, hangulat, elrendezés). Csak a leírást írd, semmi mást.' },
        { type: 'image_url', image_url: { url: `data:${mime};base64,${buf.toString('base64')}` } }
      ] }]
    });
    return String((res && res.content) || '').replace(/\s+/g, ' ').trim().slice(0, 800);
  } catch (_) { return ''; }
}
/**
 * Meglévő kép átgenerálása utasítással (0.3.9).
 * Először a szolgáltató saját kép-a-képből útját próbálja (OpenAI /images/edits, Gemini inline kép);
 * ha az nem elérhető, a képet a látó modellel leíratja, és a leírás + utasítás alapján generál újat.
 */
async function regenerate({ path: imgPath, instruction = '', size = '1024x1024', model = '', agentId = '' } = {}) {
  if (!imgPath || !fs.existsSync(imgPath)) return { ok: false, error: 'Nincs meg a kép, amit át kell generálni.' };
  const instr = String(instruction || '').trim();
  const agent = store.getAgent(agentId) || store.listAgents()[0];
  if (!agent) return { ok: false, error: 'Nincs ügynök a képek mentéséhez.' };
  const ws = store.workspaceDir(agent.id);
  const dir = path.join(ws, 'kepek');
  fs.mkdirSync(dir, { recursive: true });
  const settings = store.getSettings();
  const target = resolveImageTarget(settings, model);
  const isDemo = target.demo;
  if (!isDemo && target.missingKey) {
    return { ok: false, error: `A kép átgenerálásához a(z) ${target.presetName} szolgáltatóhoz API kulcs kell. Add meg a Beállításokban (vagy válaszd a demó módot / másik képmodellt).` };
  }
  const buf = fs.readFileSync(imgPath);
  const mime = mimeOf(buf, 'image/png');
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  let out = null;
  let method = '';
  let note = '';
  let nativeErr = '';
  try {
    if (isDemo) {
      const dims = parseSize(size);
      const maxDim = 768;
      const scale = Math.min(1, maxDim / Math.max(dims.width, dims.height));
      const w = Math.max(256, Math.round(dims.width * scale));
      const h = Math.max(256, Math.round(dims.height * scale));
      out = makeDemoPng(instr || 'átgenerált kép', w, h, Math.floor(Math.random() * 4));
      method = 'demo';
    } else {
      const isGemini = target.type === 'gemini' || (/^gemini-/i.test(String(target.model || '')) && /image/i.test(String(target.model || '')));
      if (isGemini) {
        try { out = await editImageGemini({ baseUrl: target.baseUrl, apiKey: target.apiKey, model: target.model, instruction: instr, buf, mime, size }); method = 'gemini'; }
        catch (err) { nativeErr = err.message || String(err); out = null; }
      } else if (target.type !== 'stability') {
        try { out = await editImageOpenAI({ baseUrl: target.baseUrl, apiKey: target.apiKey, model: target.model, instruction: instr, buf, mime, size }); method = 'edits'; }
        catch (err) { nativeErr = err.message || String(err); out = null; }
      }
      if (!out) {
        // A szolgáltató nem tudott a meglévő képből generálni: leíratjuk a képet, és abból + az utasításból készül új.
        const desc = await describeImage(settings, buf, mime);
        const prompt = `${desc ? desc.replace(/[.\s]+$/, '') + '. ' : ''}${instr || 'Készíts egy hasonló, finomabb részletekkel gazdagabb képet.'}`;
        out = await fetchImageByProvider({ type: target.type, baseUrl: target.baseUrl, apiKey: target.apiKey, model: target.model, prompt, size });
        method = 'described';
        note = `A(z) ${target.model || 'képmodell'} nem tudott a meglévő képből közvetlenül generálni${nativeErr ? ` (${String(nativeErr).slice(0, 120)})` : ''}, ezért a kép leírása és az utasítás alapján készült új kép.`;
      }
    }
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
  if (!out || !out.length) return { ok: false, error: 'A szolgáltató nem adott vissza képet.' };
  const outMime = mimeOf(out);
  const ext = EXT_BY_MIME[outMime] || 'png';
  const safe = (instr || 'atgeneralt-kep').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'atgeneralt-kep';
  let name = `kepek/${stamp}-regen-${safe}.${ext}`;
  let counter = 2;
  while (fs.existsSync(path.join(ws, name))) { name = `kepek/${stamp}-regen-${safe}-${counter}.${ext}`; counter++; }
  const abs = path.join(ws, name);
  fs.writeFileSync(abs, out);
  return {
    ok: true, demo: isDemo, method, note, agentId: agent.id, prompt: instr, source: imgPath,
    files: [{ path: name, abs, size: out.length, dataUrl: `data:${outMime};base64,${out.toString('base64')}`, model: isDemo ? 'demo' : target.model, provider: target.presetId || '', demo: isDemo }],
    errors: [], imageModel: target.model, imagePreset: target.presetId || ''
  };
}
/** A kép szolgáltató és képmodell feloldása a beállításokból (a Festés panel és a chat is ezt használja). */
function resolveImageTarget(settings, modelArg = '') {
  const provider = { ...((settings && settings.provider) || {}) };
  const chatPreset = providers.presetOf(provider);
  let presetId = '';
  let model = String(modelArg || '').trim();
  if (model.includes('|')) {
    const ref = providers.parseModelRef(model);
    if (ref.preset) { presetId = ref.preset; model = ref.model; }
  }
  if (!presetId) presetId = String(provider.imagePreset || '').trim(); // külön kép szolgáltató (opcionális)
  const separate = !!presetId && presetId !== chatPreset;
  const p = separate ? providers.get(presetId) : null;
  const type = p ? p.type : (provider.type || 'demo');
  // Az imageBaseUrl (opcionális) felülírja a kép végpontját: saját tükör, helyi szerver vagy teszt utánzat.
  const baseUrl = provider.imageBaseUrl ? String(provider.imageBaseUrl) : (p ? (p.id === 'custom' ? (provider.baseUrl || '') : p.baseUrl) : (provider.baseUrl || ''));
  if (!model) model = String(provider.imageModel || '').trim();
  if (!model) model = defaultImageModel(p ? p.id : chatPreset, type);
  let apiKey = '';
  if (type !== 'demo') {
    if (p) apiKey = vault.getProviderKey(p.id) || '';
    else apiKey = vault.getProviderKey() || vault.getProviderKey(chatPreset) || '';
    // helyi (Ollama, LM Studio) végpontokhoz nem kell kulcs
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(String(baseUrl || ''));
    if (!apiKey && !local) return { demo: false, type, baseUrl, model, apiKey: '', presetId: p ? p.id : chatPreset, missingKey: true, presetName: (p && p.name) || (providers.get(chatPreset) || {}).name || 'a kiválasztott szolgáltató' };
  }
  return { demo: type === 'demo', type, baseUrl, model, apiKey, presetId: p ? p.id : chatPreset, missingKey: false };
}
async function generate({ prompt, size = '1024x1024', model = '', agentId = '', count = 1 } = {}) {
  const text = String(prompt || '').trim();
  if (!text) return { ok: false, error: 'Írj le egy képleírást (promptot).' };
  const agent = store.getAgent(agentId) || store.listAgents()[0];
  if (!agent) return { ok: false, error: 'Nincs ügynök a képek mentéséhez.' };
  const ws = store.workspaceDir(agent.id);
  const dir = path.join(ws, 'kepek');
  fs.mkdirSync(dir, { recursive: true });
  const settings = store.getSettings();
  const target = resolveImageTarget(settings, model);
  const isDemo = target.demo;
  if (!isDemo && target.missingKey) {
    return { ok: false, error: `A képgeneráláshoz a(z) ${target.presetName} szolgáltatóhoz API kulcs kell. Add meg a Beállításokban (vagy válaszd a demó módot / másik képmodellt).` };
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const n = Math.min(4, Math.max(1, Number(count) || 1));
  const files = [];
  const errors = [];
  for (let i = 0; i < n; i++) {
    try {
      let buf;
      let usedModel = 'demo';
      if (isDemo) {
        const dims = parseSize(size);
        const maxDim = 768;
        const scale = Math.min(1, maxDim / Math.max(dims.width, dims.height));
        const w = Math.max(256, Math.round(dims.width * scale));
        const h = Math.max(256, Math.round(dims.height * scale));
        buf = makeDemoPng(text, w, h, i);
      } else {
        usedModel = target.model;
        buf = await fetchImageByProvider({ type: target.type, baseUrl: target.baseUrl, apiKey: target.apiKey, model: usedModel, prompt: text, size });
      }
      const mime = mimeOf(buf);
      const ext = EXT_BY_MIME[mime] || 'png';
      const safe = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'kep';
      let name = `kepek/${stamp}-${safe}${n > 1 ? `-${i + 1}` : ''}.${ext}`;
      let counter = 2;
      while (fs.existsSync(path.join(ws, name))) { name = `kepek/${stamp}-${safe}-${counter}.${ext}`; counter++; }
      const abs = path.join(ws, name);
      fs.writeFileSync(abs, buf);
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      files.push({ path: name, abs, size: buf.length, dataUrl, model: usedModel, provider: target.presetId || '', demo: isDemo });
    } catch (err) {
      errors.push(err.message || String(err));
    }
  }
  if (!files.length) return { ok: false, error: errors[0] || 'Nem sikerült képet készíteni.' };
  return { ok: true, demo: isDemo, files, errors, agentId: agent.id, prompt: text, imageModel: target.model, imagePreset: target.presetId || '' };
}
module.exports = { generate, regenerate, makeDemoPng, encodePng, fetchImage, fetchImageOpenAI, fetchImageGemini, fetchImageStability, fetchImageByProvider, editImageOpenAI, editImageGemini, describeImage, resolveImageTarget, defaultImageModel, mimeOf };
