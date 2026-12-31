'use strict';
/*
 * TreeAI 0.4.2 – TreeDocs / TreeSlides AI-segédek
 *   - írás, folytatás, átfogalmazás, rövidítés, fordítás, táblázat, vázlat (HTML)
 *   - diasor készítése leírásból, egy dia átírása, előadói jegyzetek, képleírás
 * Valódi modellnél a beállított szolgáltatóval (llm.streamChat), demó módban vagy
 * hálózati hiba esetén helyi, determinisztikus tartalommal (a felület jelzi: demó).
 */
const llm = require('./llm');

function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function stripFences(s) {
  let t = String(s || '').trim();
  const m = t.match(/^```(?:html|json|markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  if (m) t = m[1].trim();
  return t.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();
}
/* Egyszerű Markdown → HTML (ha a modell Markdown-t ad vissza). */
function mdToHtml(md) {
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  const out = []; let list = null; let para = [];
  const inline = (s) => escHtml(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2">$1</a>');
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.tag}>`); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    const ul = line.match(/^\s*[-*•]\s+(.*)$/); const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const q = line.match(/^>\s?(.*)$/);
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (h) { flushPara(); flushList(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    if (ul) { flushPara(); if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; } list.items.push(ul[1]); continue; }
    if (ol) { flushPara(); if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; } list.items.push(ol[1]); continue; }
    if (q) { flushPara(); flushList(); out.push(`<blockquote>${inline(q[1])}</blockquote>`); continue; }
    if (/^\|/.test(line) && /\|/.test(line.slice(1))) {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      flushPara(); flushList();
      if (!out._tbl) { out._tbl = true; out.push(`<table><tbody><tr>${cells.map((c) => `<th>${inline(c)}</th>`).join('')}</tr>`); }
      else if (out[out.length - 1].endsWith('</tbody></table>')) out[out.length - 1] = out[out.length - 1].replace('</tbody></table>', `<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join('')}</tr></tbody></table>`);
      else out[out.length - 1] = out[out.length - 1].replace('</tr>', `</tr><tr>${cells.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      if (!out[out.length - 1].includes('</tbody></table>')) out[out.length - 1] += '</tbody></table>';
      continue;
    }
    flushList(); para.push(line.trim());
  }
  flushPara(); flushList();
  return out.join('\n').replace(/<\/tr><tr>/g, '</tr><tr>');
}
function htmlToText(html) {
  return String(html || '').replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
function providerNow(model) {
  try {
    const store = require('./store');
    const settings = store.getSettings();
    const provider = { ...(settings.provider || {}) };
    if (String(model || '').trim()) provider.model = String(model).trim();
    const vault = require('./vault');
    const apiKey = vault.getProviderKey ? vault.getProviderKey() : '';
    return { provider, apiKey };
  } catch (_) { return { provider: null, apiKey: '' }; }
}
async function callLLM({ system, user, temperature = 0.5, model = '' }) {
  const { provider, apiKey } = providerNow(model);
  if (!provider || provider.type === 'demo') return { ok: false, demo: true };
  if (!apiKey && !/localhost|127\.0\.0\.1/i.test(String(provider.baseUrl || ''))) return { ok: false, demo: false, error: 'Nincs API kulcs a beállított modellhez.' };
  try {
    const res = await llm.streamChat({ provider, apiKey, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], tools: [], temperature });
    return { ok: true, text: String((res && res.content) || '').trim() };
  } catch (err) { return { ok: false, demo: false, error: err.message || String(err) }; }
}

/* ------------------------------ demó tartalmak ------------------------------ */
function demoParagraph(topic, i) {
  const t = String(topic || 'a téma').replace(/[.\s]+$/, '');
  const s = [
    `A(z) ${t} rövid áttekintése: miért fontos, és mi a lényege.`,
    `A legfontosabb szempontok a(z) ${t} kapcsán: kiindulópont, lehetőségek és a következő lépés.`,
    `Összegzés: a(z) ${t} akkor működik jól, ha a célok, a felelősök és a határidők egy helyen vannak.`
  ];
  return s[i % s.length];
}
function demoSentence(topic) {
  const t = String(topic || '').trim();
  const head = t ? t.charAt(0).toUpperCase() + t.slice(1) : 'A dokumentum';
  return head.replace(/[.!?]+$/, '') + '.';
}
function demoTable(topic) {
  const t = String(topic || 'Téma').trim() || 'Téma';
  const rows = [['Szempont', t], ['Miért fontos?', '…'], ['Felelős', '…'], ['Határidő', '…']];
  return `<table><tbody>${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${escHtml(c)}</th>` : `<td>${escHtml(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table>`;
}

/* ------------------------------ TreeDocs műveletek ------------------------------ */
const DOC_TASKS = {
  write: { sys: 'Te egy segítőkész dokumentum-szerkesztő vagy. Csak HTML-t adj vissza (h2, h3, p, ul, ol, li, strong, em, blockquote, table), semmi magyarázatot, semmi <html> vagy <body> burkolót. Magyarul írj, hacsak nem kérnek mást.', user: (p) => `Írj egy új részt a dokumentumba erről: ${p.instruction || p.topic || 'a dokumentum témája'}. A dokumentum címe: ${p.title || 'névtelen'}. ${p.context ? 'A dokumentum eddigi tartalma (rövidítve):\n' + p.context : ''}` },
  continue: { sys: 'Te egy segítőkész dokumentum-szerkesztő vagy. Csak HTML-t adj vissza (h2, h3, p, ul, ol, li, strong, em), semmi magyarázatot. Folytasd a szöveget természetesen, az eddigi stílusban, magyarul.', user: (p) => `Folytasd az alábbi dokumentumot (a végéről kb. 2-3 bekezdést írj, új alcímmel is):\n\n${p.context || p.text || ''}` },
  rewrite: { sys: 'Te egy segítőkész szerkesztő vagy. Csak a HTML-t adod vissza, ugyanazzal a szerkezettel (bekezdések, címsorok), de jobb, világosabb megfogalmazással. Semmi magyarázat.', user: (p) => `Fogalmazd át az alábbi részt világosabban, gördülékenyebben (a jelentés maradjon):\n\n${p.text || ''}` },
  shorten: { sys: 'Te egy segítőkész szerkesztő vagy. Csak a rövidített HTML-t adod vissza, semmi magyarázat. Tartsd meg a lényeget, a címsorokat és a felsorolásokat.', user: (p) => `Rövidítsd le az alábbi részt kb. a felére:\n\n${p.text || ''}` },
  translate: { sys: 'Te egy segítőkész fordító vagy. Csak a lefordított HTML-t adod vissza, ugyanazzal a szerkezettel, semmi magyarázat.', user: (p) => `Fordítsd le az alábbi részt erre a nyelvre: ${p.targetLang || 'angol'} (English). A címeket és a listákat is fordítsd:\n\n${p.text || ''}` },
  table: { sys: 'Te egy segítőkész szerkesztő vagy. Csak egy HTML <table> táblázatot adsz vissza (<table><tbody><tr><th>…</th></tr><tr><td>…</td></tr></tbody></table>), semmi magyarázat, semmi stílus. Legalább 3 oszlop és 4 sor legyen, magyarul.', user: (p) => `Készíts táblázatot erről: ${p.instruction || p.topic || p.title || 'a dokumentum témája'}.` },
  outline: { sys: 'Te egy segítőkész szerkesztő vagy. Csak HTML-t adsz vissza: egy h1 címsor, majd 3-5 h2 alcím rövid bekezdésekkel vagy felsorolással. Semmi magyarázat.', user: (p) => `Készíts vázlatot a dokumentumhoz erről: ${p.instruction || p.title || 'a téma'}.` }
};

function demoDoc(task, p) {
  const instr = String(p.instruction || p.topic || p.title || '').trim();
  switch (task) {
    case 'write': return `<h2>${escHtml(demoSentence(instr || 'Új rész'))}</h2><p>${escHtml(demoParagraph(instr, 0))}</p><p>${escHtml(demoParagraph(instr, 1))}</p>`;
    case 'continue': return `<h2>Folytatás</h2><p>${escHtml(demoParagraph(p.title, 2))}</p><p>${escHtml(demoParagraph(p.title, 1))}</p>`;
    case 'rewrite': { const t = htmlToText(p.text || instr); return `<p>${escHtml(t ? 'Világosabban: ' + t : demoParagraph(instr, 0))}</p>`; }
    case 'shorten': { const t = htmlToText(p.text || instr); const first = t.split(/(?<=[.!?])\s/)[0] || t; return `<p>${escHtml(first)}</p>`; }
    case 'translate': { const t = htmlToText(p.text || instr); return `<p>[${escHtml(p.targetLang || 'angol')}] ${escHtml(t)}</p>`; }
    case 'table': return demoTable(instr || 'Téma');
    case 'outline': { const topic = instr || 'A téma'; return `<h1>${escHtml(demoSentence(topic))}</h1><h2>Bevezetés</h2><p>${escHtml(demoParagraph(topic, 0))}</p><h2>Főbb pontok</h2><ul><li>${escHtml(demoParagraph(topic, 1))}</li><li>${escHtml(demoParagraph(topic, 2))}</li></ul><h2>Összegzés</h2><p>${escHtml(demoParagraph(topic, 2))}</p>`; }
    default: return `<p>${escHtml(demoParagraph(instr, 0))}</p>`;
  }
}
function looksHtml(s) { return /<(p|h[1-6]|ul|ol|table|blockquote|div|pre|strong|em)\b/i.test(String(s || '')); }
function toHtml(out) { const t = stripFences(out); return looksHtml(t) ? t.replace(/<\/?html[^>]*>|<\/?body[^>]*>|<\/?head[^>]*>|<meta[^>]*>|<title>[^<]*<\/title>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '').trim() : mdToHtml(t); }

async function docAssist(payload = {}) {
  const task = String(payload.task || 'write');
  const spec = DOC_TASKS[task];
  if (!spec) return { ok: false, error: 'Ismeretlen művelet.' };
  const p = { ...payload, context: String(payload.context || '').slice(-6000), text: String(payload.text || '').slice(0, 12000) };
  const llmRes = await callLLM({ system: spec.sys, user: spec.user(p), temperature: task === 'rewrite' || task === 'translate' ? 0.3 : 0.6, model: payload.model || '' });
  if (llmRes.ok && llmRes.text) return { ok: true, task, html: toHtml(llmRes.text), source: 'llm' };
  return { ok: true, task, html: demoDoc(task, p), source: 'demo', notice: llmRes.error || 'Demó mód: a tartalom helyben készült.' };
}

/* ------------------------------ TreeSlides műveletek ------------------------------ */
function demoDeck(prompt, count) {
  const topic = String(prompt || 'A téma').trim().replace(/[.!?]+$/, '');
  const n = Math.max(3, Math.min(8, Number(count) || 6));
  const words = topic.split(/\s+/).filter((w) => w.length > 3).slice(0, 4);
  const slides = [{ layout: 'title', title: demoSentence(topic), subtitle: 'Készült a TreeAI TreeSlides stúdiójában' }];
  const heads = ['Miért fontos?', 'A főbb pontok', 'Lehetőségek', 'Kihívások', 'Következő lépések', 'Összegzés'];
  for (let i = 0; slides.length < n - 1 && i < heads.length; i++) slides.push({ layout: 'bullets', title: heads[i], bullets: [demoParagraph(topic, i), demoParagraph(topic, i + 1), `Kapcsolódó fogalom: ${words[i % Math.max(1, words.length)] || topic}`] });
  if (slides.length < n) slides.push({ layout: 'chart', title: 'Áttekintés', chart: { type: 'bar', labels: ['Első', 'Második', 'Harmadik'], values: [40, 65, 85] } });
  slides.push({ layout: 'section', title: 'Köszönöm a figyelmet!', subtitle: 'Kérdések?' });
  return slides.slice(0, n + 1);
}
function coerceSlide(raw, base) {
  const s = { ...(base || {}), ...(raw && typeof raw === 'object' ? raw : {}) };
  const arr = (a) => (Array.isArray(a) ? a.map((x) => String(x)) : (typeof a === 'string' ? a.split('\n').map((x) => x.replace(/^[-•*\d.)\s]+/, '').trim()).filter(Boolean) : []));
  s.bullets = arr(s.bullets); s.title = String(s.title || ''); s.subtitle = String(s.subtitle || '');
  if (s.chart) s.chart = { type: ['bar', 'line', 'pie'].includes(s.chart.type) ? s.chart.type : 'bar', title: String(s.chart.title || ''), labels: arr(s.chart.labels), values: (Array.isArray(s.chart.values) ? s.chart.values : []).map((v) => Number(v) || 0) };
  if (s.table) s.table = { rows: Array.isArray(s.table.rows) ? s.table.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c)) : [])) : [] };
  return s;
}
const DECK_SYS = 'Te egy profi előadás-tervező vagy. Csak érvényes JSON-t adj vissza, semmi magyarázat, semmi ``` burkoló. A JSON formátuma: {"title":"A diasor címe","slides":[{"layout":"title|section|bullets|image|two-col|quote|code|table|chart","title":"…","subtitle":"…","bullets":["…"],"left":{"title":"…","bullets":["…"],"text":"…"},"right":{"title":"…","bullets":["…"],"text":"…"},"quote":{"text":"…","by":"…"},"code":{"lang":"js","text":"…"},"table":{"rows":[["fejléc","fejléc"],["érték","érték"]]},"chart":{"type":"bar|line|pie","title":"…","labels":["…"],"values":[1,2]},"notes":"előadói jegyzet"}]}. Magyarul írj. A címek rövidek (max 8 szó), a felsorolások max 5 rövid pont.';
async function deckAssist(payload = {}) {
  const prompt = String(payload.prompt || payload.instruction || '').trim();
  const count = Math.max(3, Math.min(12, Number(payload.count) || 6));
  const llmRes = await callLLM({ system: DECK_SYS, user: `Készíts ${count} diás diasort erről: ${prompt || 'a téma'}. Az első dia "title" elrendezésű legyen, az utolsó "section". Használj változatos elrendezéseket (bullets, two-col, chart, quote, table, image), és minden diára tegyél rövid előadói jegyzetet (notes).`, temperature: 0.6, model: payload.model || '' });
  if (llmRes.ok && llmRes.text) {
    try {
      const parsed = JSON.parse(stripFences(llmRes.text));
      const slides = (Array.isArray(parsed.slides) ? parsed.slides : []).slice(0, 16).map((s) => coerceSlide(s, {}));
      if (slides.length) return { ok: true, title: String(parsed.title || prompt || 'Diasor'), slides, source: 'llm' };
    } catch (_) { /* demóra esünk */ }
  }
  return { ok: true, title: demoSentence(prompt || 'Diasor'), slides: demoDeck(prompt, count), source: 'demo', notice: llmRes.error || 'Demó mód: a diasor helyben készült.' };
}
const SLIDE_SYS = 'Te egy profi előadás-tervező vagy. Csak érvényes JSON-t adj vissza egyetlen diáról, semmi magyarázat: {"layout":"…","title":"…","subtitle":"…","bullets":["…"],"left":{…},"right":{…},"quote":{…},"code":{…},"table":{…},"chart":{…},"notes":"…"}. Az elrendezés maradjon a megadott (layout). Magyarul írj, tömören.';
async function slideAssist(payload = {}) {
  const slide = payload.slide && typeof payload.slide === 'object' ? payload.slide : {};
  const instruction = String(payload.instruction || '').trim();
  const llmRes = await callLLM({ system: SLIDE_SYS, user: `Írd át az alábbi diát a kérés szerint. Kérés: ${instruction || 'Legyen világosabb és tömörebb.'}\n\nJelenlegi dia (JSON):\n${JSON.stringify(slide)}`, temperature: 0.5, model: payload.model || '' });
  if (llmRes.ok && llmRes.text) {
    try { const parsed = JSON.parse(stripFences(llmRes.text)); return { ok: true, slide: coerceSlide(parsed, { ...slide, layout: slide.layout }), source: 'llm' }; } catch (_) { /* demó */ }
  }
  const next = coerceSlide({ ...slide }, slide);
  if (instruction) { if (next.layout === 'quote') next.quote = { ...(next.quote || {}), text: demoSentence(instruction) }; else if (next.layout === 'title' || next.layout === 'section') { next.title = demoSentence(instruction).slice(0, 60); next.subtitle = 'Átdolgozva'; } else { next.title = next.title || demoSentence(instruction).slice(0, 50); next.bullets = [demoSentence(instruction), demoParagraph(instruction, 0), demoParagraph(instruction, 1)]; } }
  next.notes = next.notes || `Beszédpontok: ${demoParagraph(next.title || instruction, 0)} ${demoParagraph(next.title || instruction, 1)}`;
  return { ok: true, slide: next, source: 'demo', notice: llmRes.error || 'Demó mód: a dia helyben készült.' };
}
async function notesAssist(payload = {}) {
  const slide = payload.slide && typeof payload.slide === 'object' ? payload.slide : {};
  const llmRes = await callLLM({ system: 'Te egy előadó vagy. Csak az előadói jegyzetet írd meg, sima szövegként, 3-5 rövid mondatban, magyarul, semmi formázás.', user: `Írj előadói jegyzetet ehhez a diához:\n${JSON.stringify({ layout: slide.layout, title: slide.title, subtitle: slide.subtitle, bullets: slide.bullets, quote: slide.quote, table: slide.table, chart: slide.chart })}`, temperature: 0.6, model: payload.model || '' });
  if (llmRes.ok && llmRes.text) return { ok: true, notes: stripFences(llmRes.text).replace(/^["']|["']$/g, '').slice(0, 2000), source: 'llm' };
  const t = slide.title || 'a dia';
  return { ok: true, notes: `Ezen a dián: ${t}. ${demoParagraph(t, 0)} ${demoParagraph(t, 1)} Kérdezd meg a hallgatóságot, van-e kérdésük.`, source: 'demo', notice: llmRes.error || 'Demó mód: a jegyzet helyben készült.' };
}
async function imagePromptAssist(payload = {}) {
  const slide = payload.slide && typeof payload.slide === 'object' ? payload.slide : {};
  const llmRes = await callLLM({ system: 'You write short, vivid image prompts for slide illustrations. Reply with the prompt only (one sentence, English, max 30 words), no quotes.', user: `Slide title: ${slide.title || ''}. Text: ${(slide.bullets || []).join('; ') || slide.subtitle || ''}. Style: clean modern illustration, no text in the image.`, temperature: 0.7, model: payload.model || '' });
  if (llmRes.ok && llmRes.text) return { ok: true, prompt: stripFences(llmRes.text).replace(/^["']|["']$/g, '').slice(0, 300), source: 'llm' };
  const t = String(slide.title || slide.subtitle || 'presentation topic');
  return { ok: true, prompt: `Clean modern editorial illustration about ${t}, soft light, no text, wide composition`, source: 'demo', notice: llmRes.error || '' };
}

/* ------------------------------ Játékok (0.4.3) ------------------------------ */
/*
 * gameAssist({ prompt, title, mode, currentHtml, instruction })
 *   - új játék: a prompt alapján a modell egyetlen önálló HTML5 játékot ír (2D canvas vagy 3D Three.js)
 *   - módosítás (currentHtml + instruction): a meglévő játékot írja át a kérés szerint
 *   - ha nincs valódi modell (demó mód vagy hiba): új játéknál a témához illő beépített sablon készül el
 *     (mindig működő játék), módosításnál pedig őszinte hibaüzenet jön vissza
 */
const GAME_RULES = `Kötelező szabályok:
- Egyetlen, önálló HTML-fájlt adj vissza: <!doctype html> … </html>. Semmi magyarázat, semmi \`\`\` burkoló.
- Nincs külső hivatkozás (CDN, Google Fonts, külső kép/hang): minden CSS, JS és kép a fájlban legyen (kivéve a Three.js-t, lásd lent). Internet nélkül és közzétéve is működnie kell.
- Teljes képernyős <canvas>, requestAnimationFrame-alapú játékhurok, devicePixelRatio figyelembevétele, ablak-átméretezésre igazodás.
- Szép grafika: színátmenetes háttér, részecske-effektek, fény/ragyogás, animációk, mozgó elemek; 3D-nél valódi fények és árnyékok.
- Hangok WebAudio-val (AudioContext, oszcillátorok/zaj, hangerő szabályozva), némítható hangszóró gombbal; a hang csak felhasználói interakció után indulhat.
- Játékmenet: pontszám, szintek (egyre nehezedő), élet(ek) vagy idő, rekord mentése localStorage-ba (a kulcsok eleje: ta-game-), játék vége képernyő és újraindítás.
- Irányítás billentyűzettel (nyilak/WASD/Szóköz) ÉS érintéssel is (pointer events: húzás, koppintás vagy képernyős gombok). Szünet (P vagy gomb), ablak-elhagyáskor automatikus szünet.
- A fejlécben: pontszám, szint, élet, hang- és szünet gomb. Magyar feliratok, tiszta, letisztult elrendezés (a gombok ne fedjék egymást, mobilon is elférjenek).
- Teszt-hook a fájl végén: window.__game = { ready: true, start: fn, pause: fn, resume: fn, restart: fn, get state(){…}, get score(){…}, get level(){…}, get best(){…} } — a state értéke kezdetben 'menu', játék közben 'playing', szünetben 'paused', végén 'over'.
- A játék címét a <title>-ben és a kezdő képernyőn is írd ki.
3D játékhoz: <script src="three.min.js"></script> (Three.js r128, a játék mappájában elérhető; a WebGLRenderer-nél kapcsold be az árnyékokat: shadowMap.enabled = true, PCFSoftShadowMap; DirectionalLight castShadow-val, MeshStandardMaterial, köd).`;
function gameSystem(mode) {
  return `Te egy profi HTML5 játékfejlesztő vagy, aki látványos, azonnal játszható böngészős játékokat ír. ${mode === '3d' ? 'A játék legyen 3D-s, Three.js-szel (three.min.js).' : 'A játék 2D-s, canvas 2D-vel.'} Csak a HTML-t adod vissza.\n${GAME_RULES}`;
}
function extractHtml(raw) {
  let t = String(raw || '').trim();
  t = t.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/, '').trim();
  const i = t.search(/<!doctype html|<html\b/i);
  if (i > 0) t = t.slice(i);
  const low = t.toLowerCase(); const j = low.lastIndexOf('</html>');
  if (j >= 0) t = t.slice(0, j + 7);
  return t.trim();
}
function looksGameHtml(h) {
  const s = String(h || '');
  return /<canvas/i.test(s) && /<\/html>/i.test(s) && /window\.__game/.test(s) && s.length > 400;
}
async function gameAssist(payload = {}) {
  const prompt = String(payload.prompt || payload.instruction || '').trim();
  const title = String(payload.title || '').trim() || 'Játék';
  const current = String(payload.currentHtml || '').trim();
  const editing = !!current;
  const mode = payload.mode === '3d' ? '3d' : (payload.mode === '2d' ? '2d' : (/3d|three\.?js|webgl/i.test(prompt) ? '3d' : '2d'));
  let user;
  if (editing) {
    user = `Az alábbi, „${title}” nevű játékot kell módosítanod. Kérés: ${prompt || 'Legyen szebb és jobb.'}\n\nCsak azt változtasd, amit a kérés kíván; a többi működés maradjon. A teljes, kész HTML-t add vissza.\n\nA jelenlegi játék HTML-je:\n${current.slice(0, 45000)}`;
  } else {
    user = `Készíts egy teljes, kész, látványos HTML5 játékot erről: ${prompt || 'egy szórakoztató ügyességi játék'}.\nA játék címe: „${title}”. ${mode === '3d' ? 'Legyen 3D-s, Three.js-szel (three.min.js).' : 'Legyen 2D-s, canvas 2D-vel.'} Magyar feliratokkal, érintésre és billentyűzetre is.`;
  }
  const llmRes = await callLLM({ system: gameSystem(mode), user, temperature: editing ? 0.4 : 0.7, model: payload.model || '' });
  if (llmRes.ok && llmRes.text) {
    const html = extractHtml(llmRes.text);
    if (looksGameHtml(html)) return { ok: true, html, source: 'llm', edited: editing };
  }
  /* demó mód / hiba: új játéknál a témához illő beépített sablon, módosításnál őszinte jelzés */
  const gamesMod = require('./games');
  if (editing) return { ok: false, demo: true, error: llmRes.error || 'A játék AI-s módosításához valódi modell kell (Beállítások → AI szolgáltató és API kulcs).' };
  const tplId = gamesMod.chooseTemplate(`${prompt} ${title}`);
  return { ok: true, html: gamesMod.templateHtml(tplId, title), template: tplId, source: 'demo', notice: llmRes.error || 'Demó mód: a játék a témához illő beépített sablonból készült (valódi modellnél egyedi játék készül).' };
}

/* ------------------------------ 0.4.4 TreeD (3D modell, jelenet) ------------------------------ */
const TREED_RULES = `A kód egyetlen \`scene.js\` fájl, ami így kezdődik és így ér véget:
TreeD.scene(function (TD, THREE) {
  // ... építés ...
  return group;            // Three.js Group / Mesh, amit a TD.group(...) adott vagy a THREE.Group
});

Fontos szabályok:
- Csak ez az egy fájl van; külső fájl, CDN, hálózat, kép-URL, betűtípus NEM használható. A THREE a beépített Three.js r128 (three.min.js), a TD a TreeD runtime.
- A mértékegység: 1 egység = 1 cm. A modell álljon a talajon (y = 0), középpontja legyen a tengelyek körül (x ≈ 0, z ≈ 0), a felfelé az Y tengely.
- Minden primitív opciói: { pos:[x,y,z], rot:[x,y,z] FOKBAN, scale: szám vagy [x,y,z], mat:'név' vagy '#rrggbb', name:'megnevezés', castShadow:false, color, opacity, metalness, roughness, emissive, wireframe, flatShading }.
- Primitívek:
  TD.group(név) -> THREE.Group (add-tal adsz hozzá); a TD.xxx(...) visszaad egy Mesh-et, amit a group.add(...) tesz be. A végén return group.
  TD.box({ w, h, d })  – téglatest
  TD.cyl({ r, r2, h, seg, open })  – henger/csonkakúp (r felül, r2 alul, seg 3..96)
  TD.cone({ r, h, seg })  – kúp
  TD.sphere({ r, ws, hs, phiStart, phiLength, thetaStart, thetaLength })  – gömb (szelet is lehet)
  TD.torus({ r, tube, rseg, tseg, arc })  – gyűrű
  TD.plane({ w, h })  – sík (nem számít zárt testnek)
  TD.extrude({ shape, holes, depth, bevel, curveSeg })  – kihúzott 2D forma; a shape lehet [[x,y],...] pontsor, { rect:[w,h] }, { circle:r }, { star:{r1,r2,points} } vagy { gear:{r1,r2,teeth,hole} }; a holes: [{ circle:r, x, y }] vagy [{ points:[[x,y],...] }] lyukak.
  TD.lathe({ points:[[r,y],...], seg })  – forgásfelület (váza, pohár, korsó, lámpa, torony). Zárt testhez a pontsor kezdődjön és végződjön a tengelyen (r = 0).
  TD.tube({ points:[[x,y,z],...], r, closed, tubularSeg, radialSeg })  – cső egy 3D görbe mentén (kötél, híd íve, növényszár, pálya).
  TD.text({ text, size, depth })  – 3D felirat a beépített 5x7 pixelbetűkkel (A-Z, 0-9, szóköz; az ékezetet a rendszer kezeli).
  TD.mesh({ positions:[x,y,z, ...], indices:[...], mat })  – nyers BufferGeometry, ha nagyon egyedi formát kell (zárt testhez helyes, kifelé mutató normálisokkal és indexelt háromszögekkel).
- Anyagnevek (TD material): metal, gold, chrome, copper, glass, wood, stone, brick, marble, matte, plastic, rubber, ceramic, neon, lava, leaf, fabric, water, white, black, red, orange, yellow, green, blue, purple, pink, teal, brown – vagy bármilyen '#rrggbb' szín. A wood/stone/brick/marble/fabric textúrája a nézőben eljárásos (a Node-os exportban szín).
- Megjelenés: TD.stage({ env:'studio'|'night'|'sunset'|'forest'|'dawn'|'white', bg:'#hex', ground:true|false, sun:1.35, ambient:0.85 }) – a környezet és a talaj.
- 3D Web (interaktív oldal / mini-játék) típusnál: TD.onFrame(function (ctx, t, dt) { ... }) minden képkockán lefut (t = eltelt másodperc, dt = képkockaidő); ctx = { scene, camera, renderer, group, THREE, TD, controls, setHud(t) }. A TD.onPick(function (hit, ctx) { ... }) kattintáskor fut (hit = { object, name, point, distance } vagy null). A TD.onKey(function (key, ctx, event) { ... }) billentyűre. TD.setHud('szöveg') egy rövid állapotsort ír ki a néző tetejére (pontszám, üzenet). A jelenet állapotát a TD.state objektumban tarthatod (pl. TD.state.score).
- Nyomtatás (3D Nyomtatás) típusnál: a modell legyen zárt, vastag falú (legalább 1,2 mm = 0,12 egység), ne legyenek lebegő vagy csak élben érintkező részek, a talpa feküdjön a talajon (y = 0), és a legnagyobb méret maradjon 250 mm alatt.
- A kód legyen tiszta, magyar kommentekkel, legfeljebb kb. 300 sor, és hibátlanul fusson le (nincs undefined változó, nincs NaN, minden szám véges).
- Válaszodban KIZÁRÓLAG a scene.js kódját add vissza egyetlen \`\`\`js kódblokkban, semmi magyarázat nélkül.`;
function treedSystem(type) {
  const t = type === 'web' ? '3D Web – interaktív oldal (forgatható jelenet, esetleg mini-játék onFrame/onPick/onKey hookokkal, HUD-dal)' : (type === 'print' ? '3D Nyomtatás – STL/3MF nyomtatható modell (zárt, vastag falú, talpon álló)' : '3D Modell – forgatható tárgy a nézőben');
  return `Te egy profi 3D modellező és Three.js fejlesztő vagy, aki a TreeD saját scene-leíró nyelvén épít részletes, látványos, valódi 3D modelleket. A kért típus: ${t}. A modell legyen gazdag, sok részlettel (ne néhány primitívből álló vázlat), arányos és felismerhető.\n${TREED_RULES}`;
}
/* A modell válaszából kinyeri a scene.js kódot (kódkerítés, magyarázat levágása). */
function extractSceneCode(raw) {
  let t = String(raw || '').trim();
  const fence = t.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/i);
  if (fence && /TreeD\.scene\(/.test(fence[1])) t = fence[1].trim();
  t = t.replace(/^```(?:js|javascript)?\s*/i, '').replace(/```\s*$/, '').trim();
  const i = t.indexOf('TreeD.scene(');
  if (i > 0) t = t.slice(i);
  const j = t.lastIndexOf('});');
  if (j >= 0) t = t.slice(0, j + 3);
  return t.trim();
}
function looksSceneCode(code) {
  const s = String(code || '');
  return /TreeD\.scene\s*\(\s*function/.test(s) && /\breturn\b/.test(s) && /\}\)\s*;?\s*$/.test(s) && s.length > 80;
}
/* Ember/állat/szobor jellegű kérés: ilyenkor a kód-geometria stilizált, fotórealisztikushoz külső generátor kellene. */
function isMeshRequest(text) {
  return /(ember|emberi|embert|állat|allat|szobor|szobrot|karakter|bábu|babu|portré|portre|kutya|kutyát|macska|macskát|madár|madarat|állatka|figura|hős|hőst|hősnő|arcot|arcú|fejű|testet|figurát|dínó|dino|sárkány|sarkany|robot|lovat|ló\b)/i.test(String(text || ''));
}
const TREED_MESH_NOTICE = 'Fotórealisztikus, szkennerrel készült ember/állat/szobor mesh-hez külső 3D generátor kellene (pl. Tripo vagy Meshy – ingyenes kerettel, opcionális API-kulccsal; a TreeAI-ba egyelőre nincs bekötve). Ez a modell ezért részletes kód-geometriából (primitívek, kihúzott formák, forgásfelületek, csövek) készült, stilizált megjelenéssel.';
/* A scene.js kód ellenőrzése és próbaépítése a TreeD modullal (Node, three.min.js nélkül). */
function validateScene(code) {
  try {
    const treed = require('./treed');
    treed.checkCode(code);
    const b = treed.tryBuild(code);
    if (!b || !b.ok) return { ok: false, error: (b && b.error) || 'a próbaépítés nem sikerült' };
    const st = b.stats || {};
    if (!st.meshes || !st.triangles) return { ok: false, error: 'a modell nem tartalmaz látható mesh-t' };
    return { ok: true, stats: st };
  } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
}
/* Referenciakép leírása látóképes modellel (ha van beállítva ilyen). Üres string, ha nincs. */
async function describeReference(settings, buf, mime) {
  try {
    const imagegen = require('./imagegen');
    const desc = await imagegen.describeImage(settings || {}, buf, mime || 'image/png');
    return String(desc || '').trim();
  } catch (_) { return ''; }
}
async function treedAssist(payload = {}) {
  const prompt = String(payload.prompt || payload.instruction || '').trim();
  const title = String(payload.title || '').trim() || '3D modell';
  const current = String(payload.currentScene || '').trim();
  const editing = !!current;
  const refDesc = String(payload.referenceDescription || '').trim();
  const T = require('./treed-templates');
  const type = (payload.type === 'web' || payload.type === 'model' || payload.type === 'print') ? payload.type : (T && T.inferType ? T.inferType(`${prompt} ${title}`) : 'model');
  const meshAsk = isMeshRequest(`${prompt} ${title}`);
  const typeLine = type === 'web' ? 'A típus: 3D Web – interaktív oldal (legyen mozgás, onFrame animáció, és ha a kérés játék, onPick/onKey és pontszám HUD-dal).'
    : (type === 'print' ? 'A típus: 3D Nyomtatás – a modell nyomtatható legyen (zárt testek, legalább 1,2 mm fal, talpon álló, 250 mm alatt).' : 'A típus: 3D Modell – forgatható, szép tárgy a nézőben.');
  let user;
  if (editing) {
    user = `Az alábbi, „${title}” nevű TreeD modellt (scene.js) kell módosítanod. Kérés: ${prompt || 'Legyen szebb és részletesebb.'}\n${typeLine}\nCsak azt változtasd, amit a kérés kíván; minden más rész és a működés maradjon. A TELJES, kész scene.js-t add vissza ugyanabban a formában (TreeD.scene(function (TD, THREE) { ... return group; });).\n\nA jelenlegi scene.js:\n${current.slice(0, 45000)}`;
  } else {
    user = `Készíts egy részletes, látványos TreeD modellt erről: ${prompt || 'egy érdekes tárgy'}.\nA modell címe: „${title}”. ${typeLine}\nLegyen gazdag, sok részlettel és jó arányokkal, a talajon állva, magyar kommentekkel.${refDesc ? `\n\nA mellékelt referenciaképről készült leírás (ehhez hasonló legyen a modell): ${refDesc}` : ''}`;
  }
  const llmRes = await callLLM({ system: treedSystem(type), user, temperature: editing ? 0.35 : 0.7, model: payload.model || '' });
  const notice = meshAsk ? TREED_MESH_NOTICE : '';
  if (llmRes.ok && llmRes.text) {
    let code = extractSceneCode(llmRes.text);
    let v = looksSceneCode(code) ? validateScene(code) : { ok: false, error: 'a válasz nem scene.js kód' };
    if (!v.ok) {
      /* egy javítási kör: a hibaüzenetet visszaküldjük a modellnek */
      const fix = await callLLM({ system: treedSystem(type), user: `${user}\n\nA korábbi válaszod hibás volt: ${v.error}. Add vissza a javított, teljes scene.js-t egyetlen kódblokkban.`, temperature: 0.25, model: payload.model || '' });
      if (fix.ok && fix.text) {
        const code2 = extractSceneCode(fix.text);
        const v2 = looksSceneCode(code2) ? validateScene(code2) : { ok: false, error: 'a válasz nem scene.js kód' };
        if (v2.ok) { code = code2; v = v2; }
      }
    }
    if (v.ok) return { ok: true, code, source: 'llm', edited: editing, type, stats: v.stats, notice };
    if (editing) return { ok: false, demo: true, error: `Az AI válasza nem lett érvényes scene.js (${v.error}). Próbáld újra, vagy egyszerűbb kéréssel.` };
  }
  /* demó mód / hiba: új modellnél a témához illő beépített sablon, módosításnál őszinte jelzés */
  if (editing) return { ok: false, demo: true, error: llmRes.error || 'A 3D modell AI-s módosításához valódi modell kell (Beállítások → AI szolgáltató és API kulcs).' };
  const tpl = T && T.choose ? T.choose(`${prompt} ${title}`, type) : null;
  if (!tpl) return { ok: false, demo: true, error: llmRes.error || 'Nem sikerült modellt készíteni.' };
  const baseNotice = llmRes.error || 'Demó mód: a modell a témához legjobban illő beépített sablonból készült (valódi modellnél egyedi 3D modell készül).';
  return { ok: true, code: tpl.code, template: tpl.id, source: 'demo', edited: false, type: tpl.type || type, title: tpl.title, notice: notice ? `${baseNotice} ${notice}` : baseNotice };
}

/* ------------------------------ 0.4.6 TreeApps (app-stúdió) ------------------------------ */
/* Az app-leírás (spec) JSON-sémája, amit a modellnek adunk. */
const APPS_SCHEMA_DOC = `A válasz KIZÁRÓLAG egy JSON objektum legyen, magyarázat és markdown nélkül, ilyen alakban:
{
  "name": "Az app neve (max 40 karakter)",
  "tagline": "Egy rövid mondat, mi ez az app",
  "emoji": "egy emoji",
  "accent": "#2563eb (hex szín)",
  "screens": [
    { "id": "rovid_azonosito", "title": "Képernyő címe", "icon": "emoji", "kind": "counter", "unit": "ml", "step": 250, "start": 0 },
    { "id": "lista", "title": "Képernyő címe", "icon": "emoji", "kind": "checklist", "items": ["teendő 1", "teendő 2"] },
    { "id": "jegyzet", "title": "Képernyő címe", "icon": "emoji", "kind": "notes", "placeholder": "Írd ide…" },
    { "id": "idozito", "title": "Képernyő címe", "icon": "emoji", "kind": "timer", "unit": "opcionális felirat" },
    { "id": "info", "title": "Képernyő címe", "icon": "emoji", "kind": "info", "text": "Rövid szöveg" }
  ]
}
A "kind" csak ez az öt lehet: counter (számláló + / - gombokkal), checklist (pipálható lista), notes (jegyzetmező), timer (másodperc-időzítő), info (szöveg).
2–6 képernyő legyen, mindegyikhez valódi, a felhasználó kéréséhez illő tartalom (a checklist items legalább 4 tétel, magyarul).`;

function extractJsonObject(text) {
  const raw = stripFences(text);
  try { const o = JSON.parse(raw); if (o && typeof o === 'object') return o; } catch (_) { /* tovább */ }
  const a = raw.indexOf('{'); const b = raw.lastIndexOf('}');
  if (a >= 0 && b > a) { try { const o = JSON.parse(raw.slice(a, b + 1)); if (o && typeof o === 'object') return o; } catch (_) { /* tovább */ } }
  return null;
}

/* Demó / tartalék app-leírás: a témához illő kész sablon, vagy egyszerű, de valódi app. */
function appsDemoSpec(prompt, title) {
  const T = require('./apps-templates');
  const text = `${prompt || ''} ${title || ''}`.toLowerCase();
  const rules = [
    [/víz|viz|szokás|szokas|higién|napi rutin/, 'szokas'],
    [/bevásárl|bevasarl|lista|vásárl|vasarl|menü|menu|kaja|étel|etel/, 'bevasarlolista'],
    [/edzés|edzes|fitness|futás|futas|sport|ismétlés|reps|gym/, 'edzes'],
    [/tanul|kártya|kartya|szó|szavak|vizsga|iskola|leck/, 'tanulokartya'],
    [/pomodoro|időzítő|idozito|fókusz|fokusz|timer/, 'pomodoro'],
    [/jegyzet|note|napló|naplo|emlék|emlek/, 'jegyzet']
  ];
  for (const [re, id] of rules) { if (re.test(text)) { const sp = T.templateFiles(id); if (sp) return JSON.parse(JSON.stringify(sp)); } }
  const name = String(title || prompt || 'Saját app').replace(/^készíts\s+(egy\s+)?/i, '').replace(/[.!?]+$/, '').split(/[,:–-]/)[0].trim().slice(0, 36) || 'Saját app';
  const cap = name.charAt(0).toUpperCase() + name.slice(1);
  return {
    name: cap, tagline: (prompt || '').slice(0, 110) || 'Készült a TreeAI TreeApps stúdióval', emoji: '📱', accent: T.ACCENTS[Math.abs(name.length) % T.ACCENTS.length],
    screens: [
      { id: 'attekintes', title: 'Áttekintés', icon: 'ℹ️', kind: 'info', text: (prompt || 'Ez egy saját app, amit a leírásod alapján készítettünk.').slice(0, 600) },
      { id: 'teendok', title: 'Teendők', icon: '✅', kind: 'checklist', items: ['Első lépés', 'Második lépés', 'Harmadik lépés', 'Negyedik lépés'] },
      { id: 'jegyzet', title: 'Jegyzet', icon: '📝', kind: 'notes', placeholder: 'Írd ide a gondolataidat…' }
    ]
  };
}

/* Demó módú AI-módosítás: a leírás kulcsszavai alapján egyszerűen módosítja az app-leírást
   (szín, emoji, új vagy törölt képernyő, név), hogy API kulcs nélkül is működjön a többkörös szerkesztés. */
function appsDemoEdit(currentSpec, instruction) {
  const T = require('./apps-templates');
  const spec = JSON.parse(JSON.stringify(T.normalizeSpec(currentSpec || {})));
  const raw = String(instruction || '');
  const text = raw.toLowerCase();
  const notes = [];
  const colors = [[/piros|vörös|voros/, '#dc2626'], [/kék|kek/, '#2563eb'], [/zöld|zold/, '#16a34a'], [/lila|iboly/, '#7c3aed'], [/narancs/, '#ea580c'], [/sárga|sarga/, '#eab308'], [/rózsaszín|rozsaszin/, '#db2777'], [/türkiz|turkiz/, '#0d9488'], [/barna/, '#92400e'], [/fekete/, '#111827']];
  for (const [re, hex] of colors) if (re.test(text)) { spec.accent = hex; notes.push('szín'); break; }
  const emojis = [[/bevásárl|lista|kosár/, '🛒'], [/edzés|sport|futás/, '🏃'], [/jegyzet|napló/, '📝'], [/időzítő|fókusz|pomodoro/, '⏱️'], [/tanul|kártya/, '🎓'], [/szokás/, '✅'], [/víz|ivás/, '💧'], [/pénz|költség|kiadás/, '💰'], [/recept|kaja|étel|főzés/, '🍳']];
  for (const [re, em] of emojis) if (re.test(text)) { spec.emoji = em; notes.push('emoji'); break; }
  const addRe = /(legyen|adj hozzá|hozzáad|kellene|szeretnék|szükség|új)/;
  const screenWords = /(képernyő|képernyőt|oldal|fület|szekciót|nézetet|panelt)/;
  const kindMap = [[/lista|pipál|teendő|checklist/, 'checklist'], [/jegyzet|napló|notes/, 'notes'], [/időzítő|timer|pomodoro|stopper/, 'timer'], [/számláló|számol|counter/, 'counter'], [/infó|leírás|ismertető|súgó|info/, 'info']];
  if (addRe.test(text) && screenWords.test(text) && spec.screens.length < 8) {
    let kind = 'info';
    for (const [re, k] of kindMap) if (re.test(text)) { kind = k; break; }
    const m = raw.match(/[„"']([^”"']{2,40})[”"']/) || raw.match(/(?:legyen|hozzáad(?:j|nék)?|kellene)\s+(?:egy\s+)?([A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüű0-9 ]{2,30}?)\s+(?:képernyő|képernyőt|oldal|nézet|fület|szekciót|panelt)/i);
    let title = m ? m[1].trim().replace(/\s+(képernyő|képernyőt|oldal|nézet|fület|szekciót)$/i, '').trim() : '';
    if (!title) title = kind === 'checklist' ? 'Teendők' : kind === 'notes' ? 'Jegyzet' : kind === 'timer' ? 'Időzítő' : kind === 'counter' ? 'Számláló' : 'Új képernyő';
    title = title.charAt(0).toUpperCase() + title.slice(1);
    const icon = kind === 'checklist' ? '✅' : kind === 'notes' ? '📝' : kind === 'timer' ? '⏱️' : kind === 'counter' ? '🔢' : 'ℹ️';
    const sc = { title: title.slice(0, 28), icon, kind, id: (T.slug(title) || ('uj-' + (spec.screens.length + 1))) };
    if (kind === 'checklist') sc.items = ['Első elem', 'Második elem', 'Harmadik elem'];
    if (kind === 'notes') sc.placeholder = 'Írd ide a jegyzeted…';
    if (kind === 'info') sc.text = `Ez a(z) „${title}” képernyő a kérésedre készült: ${raw.slice(0, 300)}`;
    if (kind === 'timer') sc.start = 300;
    if (kind === 'counter') { sc.start = 0; sc.step = 1; sc.unit = 'db'; }
    spec.screens.push(sc);
    notes.push(`új képernyő: ${title}`);
  } else if (/töröl|vegyél le|ne legyen/.test(text) && spec.screens.length > 1) {
    const idx = spec.screens.findIndex((s) => text.includes(String(s.title).toLowerCase()));
    if (idx >= 0) { notes.push(`törölt képernyő: ${spec.screens[idx].title}`); spec.screens.splice(idx, 1); }
  }
  if (/legyen a neve|neve legyen|hívjuk|átnevez|új név/.test(text)) {
    const m = raw.match(/[„"']([^”"']{2,40})[”"']/);
    if (m) { spec.name = m[1].trim().slice(0, 40); notes.push('név'); }
  }
  if (!notes.length && spec.screens.length < 8) {
    spec.screens.push({ id: 'megjegyzes' + (spec.screens.length + 1), title: 'Megjegyzés', icon: '📌', kind: 'info', text: raw.slice(0, 400) });
    notes.push('megjegyzés képernyő');
  }
  return { spec, notes };
}
async function appsAssist(payload = {}) {
  const prompt = String(payload.prompt || payload.instruction || '').trim();
  const title = String(payload.title || '').trim();
  const T = require('./apps-templates');
  const editing = payload.currentSpec && typeof payload.currentSpec === 'object';
  if (!prompt && !editing) return { ok: false, error: 'Adj egy leírást, milyen app legyen.' };
  const currentJson = editing ? JSON.stringify(payload.currentSpec).slice(0, 6000) : '';
  const user = editing
    ? `A jelenlegi app-leírás (JSON):\n${currentJson}\n\nA felhasználó módosítása: "${prompt}"\n\nAdd vissza a TELJES, módosított app-leírást JSON-ban (a változatlan képernyők maradjanak).`
    : `Készíts egy app-leírást erre a kérésre: "${prompt || title}"${title ? ` (a neve: ${title})` : ''}.\nAz app legyen valódi, használható, a kéréshez illő tartalommal (magyar felülettel).`;
  const llmRes = await callLLM({ system: `Te a TreeAI TreeApps app-stúdiójának tervezője vagy. Egyszerű, telefonon jól használható appokat tervezel.\n${APPS_SCHEMA_DOC}`, user, temperature: editing ? 0.4 : 0.7, model: payload.model || '' });
  if (llmRes.ok && llmRes.text) {
    const obj = extractJsonObject(llmRes.text);
    if (obj && Array.isArray(obj.screens) && obj.screens.length) {
      const spec = T.normalizeSpec({ ...obj, name: obj.name || title || 'Saját app' });
      if (spec.screens.length && spec.screens.some((s) => s.kind !== 'info' || s.text)) return { ok: true, spec, source: 'llm', edited: editing };
    }
    const fix = await callLLM({ system: `Javítsd a választ: KIZÁRÓLAG érvényes JSON objektumot adj vissza, benne "name" és "screens" (2-6 képernyő, kind: counter|checklist|notes|timer|info).\n${APPS_SCHEMA_DOC}`, user: `A kérés: "${prompt || title}"\nAz előző (hibás) válasz: ${String(llmRes.text).slice(0, 2000)}`, temperature: 0.2, model: payload.model || '' });
    const obj2 = fix.ok ? extractJsonObject(fix.text) : null;
    if (obj2 && Array.isArray(obj2.screens) && obj2.screens.length) {
      return { ok: true, spec: T.normalizeSpec({ ...obj2, name: obj2.name || title || 'Saját app' }), source: 'llm', edited: editing };
    }
    if (editing) return { ok: false, error: 'Az AI válasza nem lett érvényes app-leírás. Próbáld újra, egyszerűbb megfogalmazással.', demo: false };
  }
  if (editing) {
    if (llmRes.error) return { ok: false, error: llmRes.error, demo: false };
    const ed = appsDemoEdit(payload.currentSpec, prompt);
    return { ok: true, spec: ed.spec, source: 'demo', edited: true, notice: `Demó mód: a módosítás egyszerű szabályokkal került be (${ed.notes.join(', ') || 'megjegyzés'}). Valódi modellnél az AI értelmezi a kérést.` };
  }
  const spec = T.normalizeSpec(appsDemoSpec(prompt, title));
  return { ok: true, spec, source: 'demo', edited: false, notice: llmRes.error || 'Demó mód: az app a kéréshez legjobban illő beépített sablonból készült (valódi modellnél egyedi app-leírás készül).' };
}

module.exports = { docAssist, deckAssist, slideAssist, notesAssist, imagePromptAssist, gameAssist, treedAssist, appsAssist, appsDemoSpec, appsDemoEdit, extractJsonObject, APPS_SCHEMA_DOC, describeReference, extractHtml, looksGameHtml, gameSystem, extractSceneCode, looksSceneCode, isMeshRequest, validateScene, treedSystem, TREED_MESH_NOTICE, mdToHtml, htmlToText, demoDeck, coerceSlide, DOC_TASKS };
