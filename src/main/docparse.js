'use strict';
/* Szövegkinyerés PDF-ből és DOCX-ből külső könyvtár nélkül (tudásbázishoz).
   A PDF-kinyerés „legjobb igyekezet”: a szöveges (nem beszkennelt) PDF-ek túlnyomó részéből kiolvassa a szöveget,
   a beágyazott betűtípusok ToUnicode táblázatát is felhasználja. A szkennelt képes PDF-ekhez OCR kellene. */

const fs = require('fs');
const zlib = require('zlib');

/* ------------------------------- ZIP (DOCX) ------------------------------ */
function readZip(buf) {
  const entries = new Map();
  // End of Central Directory: 0x06054b50, keresés hátulról
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('A DOCX nem érvényes ZIP-fájl.');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    let data = null;
    if (method === 0) data = raw;
    else if (method === 8) { try { data = zlib.inflateRawSync(raw); } catch (_) { data = null; } }
    entries.set(name, data);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function decodeXml(s) {
  return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');
}

function extractDocx(buf) {
  const entries = readZip(buf);
  const doc = entries.get('word/document.xml');
  if (!doc) throw new Error('A DOCX-ből hiányzik a szövegtörzs (word/document.xml).');
  const xml = doc.toString('utf8');
  const parts = [];
  const body = xml.replace(/<w:tab\s*\/>/g, '\t').replace(/<w:br\s*\/>/g, '\n').replace(/<w:cr\s*\/>/g, '\n');
  const paraRe = /<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g;
  const paras = body.match(paraRe) || [body];
  for (const p of paras) {
    const runs = p.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/g) || [];
    const line = runs.map((r) => decodeXml(r.replace(/<[^>]+>/g, ''))).join('').replace(/\u0000/g, '');
    parts.push(line);
  }
  const text = parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) throw new Error('A DOCX nem tartalmaz kinyerhető szöveget.');
  return text;
}

/* --------------------------------- PDF ----------------------------------- */
const WIN_ANSI = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ' };
function winAnsi(code) { return WIN_ANSI[code] || String.fromCharCode(code); }

function hexToStr(h) {
  const clean = h.replace(/[^0-9a-fA-F]/g, '');
  let s = '';
  for (let i = 0; i + 1 < clean.length; i += 2) s += String.fromCharCode(parseInt(clean.substr(i, 2), 16));
  return s;
}

function hexToUnicode(h) {
  // UTF-16BE hex → JS string
  const clean = h.replace(/[^0-9a-fA-F]/g, '');
  let s = '';
  for (let i = 0; i + 3 < clean.length + 1; i += 4) {
    const part = clean.substr(i, 4);
    if (part.length >= 2) s += String.fromCharCode(parseInt(part.padEnd(4, '0'), 16));
  }
  return s;
}

function parseCMap(text, map) {
  const push = (src, dst) => { if (src && dst) map.set(src, dst); };
  const hexes = (block, re) => { let m; while ((m = re.exec(block))) push(m[1].toLowerCase(), hexToUnicode(m[2])); };
  let m;
  const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  while ((m = bfcharRe.exec(text))) hexes(m[1], /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
  const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrangeRe.exec(text))) {
    const block = m[1];
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g;
    let r;
    while ((r = re.exec(block))) {
      const lo = parseInt(r[1], 16); const hi = parseInt(r[2], 16);
      if (hi < lo || hi - lo > 65535) continue;
      const width = r[1].length;
      const pad = (n) => n.toString(16).toLowerCase().padStart(width, '0');
      if (r[3]) {
        const base = hexToUnicode(r[3]);
        const lastCode = base.charCodeAt(base.length - 1);
        for (let c = lo; c <= hi; c++) push(pad(c), base.slice(0, -1) + String.fromCharCode(lastCode + (c - lo)));
      } else if (r[4]) {
        const list = r[4].match(/<([0-9a-fA-F]+)>/g) || [];
        for (let c = lo; c <= hi && c - lo < list.length; c++) push(pad(c), hexToUnicode(list[c - lo].slice(1, -1)));
      }
    }
  }
}

function decodePdfString(raw, cmap) {
  // raw: latin1 string, amely a PDF string bájtjait tartalmazza
  let out = '';
  let twoByte = false;
  if (cmap && cmap.size) { for (const k of cmap.keys()) if (k.length > 2) { twoByte = true; break; } }
  if (twoByte) {
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const code = raw.substr(i, 2).split('').map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
      const mapped = cmap.get(code);
      if (mapped !== undefined) out += mapped;
      else { const c = raw.charCodeAt(i); if (c >= 32 && c < 127) out += String.fromCharCode(c); }
    }
    return out;
  }
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c === 0) continue;
    if (c === 9 || c === 10 || c === 13) { out += ' '; continue; }
    if (c < 32) continue;
    if (cmap && cmap.size) {
      const code = c.toString(16).padStart(2, '0');
      if (cmap.has(code)) { out += cmap.get(code); continue; }
    }
    out += winAnsi(c);
  }
  return out;
}

function unescapePdfLiteral(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== '\\') { out += ch; continue; }
    const n = s[++i];
    if (n === undefined) break;
    if (n === 'n') out += '\n'; else if (n === 'r') out += '\r'; else if (n === 't') out += '\t';
    else if (n === 'b') out += '\b'; else if (n === 'f') out += '\f';
    else if (n === '\r') { if (s[i + 1] === '\n') i++; }
    else if (n === '\n') { /* sortörés folytatás */ }
    else if (n >= '0' && n <= '7') { let oct = n; for (let k = 0; k < 2 && s[i + 1] >= '0' && s[i + 1] <= '7'; k++) oct += s[++i]; out += String.fromCharCode(parseInt(oct, 8)); }
    else out += n;
  }
  return out;
}

function extractTextFromContent(content, cmap) {
  let out = '';
  let i = 0; const n = content.length;
  const pending = [];
  let lastWasText = false;
  let inArray = false;
  while (i < n) {
    const ch = content[i];
    if (ch === '[') { inArray = true; i++; continue; }
    if (ch === ']') { inArray = false; i++; continue; }
    if (ch === '(') {
      // literál string, beágyazott zárójelekkel
      let depth = 1; let j = i + 1; let raw = '';
      while (j < n && depth > 0) {
        const c = content[j];
        if (c === '\\') { raw += c + (content[j + 1] || ''); j += 2; continue; }
        if (c === '(') { depth++; raw += c; j++; continue; }
        if (c === ')') { depth--; if (depth === 0) break; raw += c; j++; continue; }
        raw += c; j++;
      }
      pending.push(unescapePdfLiteral(raw));
      i = j + 1; continue;
    }
    if (ch === '<' && content[i + 1] !== '<') {
      const j = content.indexOf('>', i + 1);
      if (j > 0) { pending.push(hexToStr(content.slice(i + 1, j))); i = j + 1; continue; }
    }
    if (ch === '<' && content[i + 1] === '<') { const j = content.indexOf('>>', i + 2); i = j > 0 ? j + 2 : i + 2; continue; }
    if (/[A-Za-z'"*]/.test(ch)) {
      let j = i; while (j < n && /[A-Za-z0-9'"*]/.test(content[j])) j++;
      const op = content.slice(i, j);
      if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
        const txt = pending.map((p) => decodePdfString(p, cmap)).join('');
        if (txt) { out += txt; lastWasText = true; }
        if (op === "'" || op === '"') out += '\n';
        pending.length = 0;
      } else if (op === 'Td' || op === 'TD' || op === 'T*' || op === 'Tm' || op === 'ET' || op === 'BT') {
        if (out && !out.endsWith('\n')) out += '\n';
        pending.length = 0; lastWasText = false;
      } else { pending.length = 0; }
      i = j; continue;
    }
    if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9')) {
      // szám (pl. TJ kerning): nagy negatív érték szóközt jelent
      let j = i; while (j < n && /[-+0-9.]/.test(content[j])) j++;
      const num = parseFloat(content.slice(i, j));
      if (!Number.isNaN(num) && num < -180) { if (inArray) pending.push(' '); else if (lastWasText && pending.length === 0) out += ' '; }
      i = j; continue;
    }
    i++;
  }
  return out;
}

function extractPdf(buf) {
  const latin = buf.toString('latin1');
  const all = [];
  const re = /stream\r?\n/g; let m;
  while ((m = re.exec(latin))) {
    const start = m.index + m[0].length;
    const end = latin.indexOf('endstream', start);
    if (end < 0) break;
    let raw = buf.subarray(start, end);
    // a stream végét jelző sortörés levágása
    while (raw.length && (raw[raw.length - 1] === 0x0a || raw[raw.length - 1] === 0x0d)) raw = raw.subarray(0, raw.length - 1);
    const dictStart = latin.lastIndexOf('<<', m.index);
    const dict = dictStart >= 0 ? latin.slice(dictStart, m.index) : '';
    let content = null;
    if (/\/FlateDecode/.test(dict)) {
      try { content = zlib.inflateSync(raw).toString('latin1'); } catch (_) { try { content = zlib.inflateRawSync(raw).toString('latin1'); } catch (_2) { content = null; } }
    } else if (!/\/Filter/.test(dict)) content = raw.toString('latin1');
    if (content) all.push(content);
    re.lastIndex = end + 9;
  }
  const cmap = new Map();
  for (const s of all) if (/beginbfchar|beginbfrange/.test(s)) parseCMap(s, cmap);
  const texts = [];
  for (const s of all) {
    if (!/BT[\s\S]{0,4000}?ET|Tj|TJ/.test(s)) continue;
    const t = extractTextFromContent(s, cmap);
    if (t && t.trim()) texts.push(t);
  }
  let text = texts.join('\n');
  text = text.replace(/\r/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  if (!text || text.replace(/\s/g, '').length < 4) throw new Error('A PDF-ből nem sikerült szöveget kinyerni. Lehet, hogy beszkennelt (képes) vagy titkosított PDF.');
  return text;
}

function extractText(filePath) {
  const ext = String(filePath || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  const buf = fs.readFileSync(filePath);
  if (ext === 'pdf') return { text: extractPdf(buf), kind: 'pdf' };
  if (ext === 'docx') return { text: extractDocx(buf), kind: 'docx' };
  return { text: buf.toString('utf8'), kind: ext || 'text' };
}

module.exports = { readZip, extractDocx, extractPdf, extractText };
