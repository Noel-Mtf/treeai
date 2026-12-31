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

module.exports = { docAssist, deckAssist, slideAssist, notesAssist, imagePromptAssist, gameAssist, extractHtml, looksGameHtml, gameSystem, mdToHtml, htmlToText, demoDeck, coerceSlide, DOC_TASKS };
