'use strict';
/* Fordítás: szöveg lefordítása a beállított modellel (a Cherry Studio fordítás funkciójához). */

const LANGUAGES = [
  { code: 'hu', label: 'magyar' }, { code: 'en', label: 'angol' }, { code: 'de', label: 'német' },
  { code: 'fr', label: 'francia' }, { code: 'es', label: 'spanyol' }, { code: 'it', label: 'olasz' },
  { code: 'pt', label: 'portugál' }, { code: 'nl', label: 'holland' }, { code: 'sv', label: 'svéd' },
  { code: 'no', label: 'norvég' }, { code: 'da', label: 'dán' }, { code: 'fi', label: 'finn' },
  { code: 'pl', label: 'lengyel' }, { code: 'cs', label: 'cseh' }, { code: 'sk', label: 'szlovák' },
  { code: 'sl', label: 'szlovén' }, { code: 'hr', label: 'horvát' }, { code: 'sr', label: 'szerb' },
  { code: 'ro', label: 'román' }, { code: 'bg', label: 'bolgár' }, { code: 'uk', label: 'ukrán' },
  { code: 'ru', label: 'orosz' }, { code: 'el', label: 'görög' }, { code: 'tr', label: 'török' },
  { code: 'et', label: 'észt' }, { code: 'lv', label: 'lett' }, { code: 'lt', label: 'litván' },
  { code: 'ar', label: 'arab' }, { code: 'he', label: 'héber' }, { code: 'hi', label: 'hindi' },
  { code: 'zh', label: 'kínai (egyszerűsített)' }, { code: 'ja', label: 'japán' }, { code: 'ko', label: 'koreai' }
];

function languageLabel(code) {
  const hit = LANGUAGES.find((l) => l.code === code);
  return hit ? hit.label : '';
}

function buildMessages({ text, targetLang, sourceLang = 'auto' }) {
  const target = languageLabel(targetLang);
  const src = sourceLang && sourceLang !== 'auto' && languageLabel(sourceLang) ? ` A forrásnyelv: ${languageLabel(sourceLang)}.` : '';
  const system = `Te professzionális fordító vagy. Fordítsd le a kapott szöveget ${target} nyelvre.${src} Csak a fordítást add vissza, magyarázat, bevezető és idézőjelek nélkül. A formázást (bekezdések, listák, kódrészek) és a tulajdonneveket tartsd meg. Ha a szöveg már ${target} nyelvű, akkor is add vissza helyesen, változtatás nélkül.`;
  return [{ role: 'system', content: system }, { role: 'user', content: String(text || '') }];
}

async function translate({ text, targetLang, sourceLang = 'auto', provider, apiKey, streamChat }) {
  const clean = String(text || '').trim();
  if (!clean) return { ok: false, error: 'Adj meg fordítandó szöveget.' };
  if (!targetLang || targetLang === 'auto' || !languageLabel(targetLang)) return { ok: false, error: 'Válassz célnyelvet.' };
  if (!provider) return { ok: false, error: 'Nincs beállítva modellszolgáltató.' };
  if (provider.type === 'demo') return { ok: false, demo: true, error: 'A fordítás valódi modellt igényel. A Beállításokban válassz szolgáltatót, és add meg az API kulcsot.' };
  if (!provider.model) return { ok: false, error: 'Nincs beállítva modell. Nyisd meg a Beállításokat.' };
  try {
    const res = await streamChat({ provider, apiKey, messages: buildMessages({ text: clean, targetLang, sourceLang }), tools: [], temperature: 0.2 });
    const out = String((res && res.content) || '').trim();
    if (!out) return { ok: false, error: 'A modell üres fordítást adott vissza.' };
    return { ok: true, text: out, model: provider.model, targetLang, sourceLang };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = { LANGUAGES, languageLabel, buildMessages, translate };
