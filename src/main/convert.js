'use strict';
/* Univerzális fájlkonvertáló (0.6.0) – a TreeAI minden fő fájlcsaládja között átalakít.
 * Minden konverzió ÚJ fájlt ír, az eredeti érintetlen marad. Tiszta Node (Electron ablak csak
 * a HTML→PDF nyomtatáshoz kell, azt a studio-export.pdfFromHtml adja). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const docparse = require('./docparse');
const docxhtml = require('./docxhtml');
const studioExport = require('./studio-export');
const studios = require('./studios');

const EXT = (p) => String(p || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
const DOC = ['treedocs', 'docx', 'doc', 'rtf', 'odt'];
const SLIDES = ['treeslides', 'pptx', 'ppt'];
const SHEET = ['xlsx', 'xls', 'csv', 'ods'];
const IMAGE = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico', 'svg', 'heic'];
const ARCHIVE = ['zip', '7z', 'rar'];
const TEXT = ['txt', 'md', 'markdown', 'html', 'htm', 'json', 'xml', 'yaml', 'yml', 'js', 'ts', 'css', 'kt', 'java', 'py', 'c', 'cpp', 'cs', 'sql', 'sh', 'bat', 'ini', 'log'];

function kindOfExt(ext) {
  if (ext === 'pdf') return 'pdf';
  if (DOC.includes(ext)) return 'doc';
  if (SLIDES.includes(ext)) return 'slides';
  if (SHEET.includes(ext)) return 'sheet';
  if (IMAGE.includes(ext)) return 'image';
  if (ARCHIVE.includes(ext)) return 'archive';
  if (TEXT.includes(ext)) return 'text';
  return '';
}
const TARGETS = {
  doc: ['pdf', 'docx', 'treedocs', 'html', 'md', 'txt', 'rtf', 'odt', 'epub'],
  slides: ['pdf', 'pptx', 'png', 'html'],
  pdf: ['docx', 'txt', 'html', 'md', 'png', 'pptx', 'xlsx'],
  sheet: ['xlsx', 'csv', 'json', 'html', 'pdf'],
  image: ['png', 'jpg', 'webp', 'bmp', 'gif', 'ico', 'pdf'],
  text: ['txt', 'html', 'md', 'json', 'yaml'],
  archive: ['zip', '7z']
};
const KIND_LABEL = { doc: 'dokumentum', slides: 'diasor', pdf: 'PDF', sheet: 'táblázat', image: 'kép', text: 'szöveg/kód', archive: 'archívum' };

function targetsFor(inputPath) {
  const ext = EXT(inputPath);
  const kind = kindOfExt(ext);
  const list = (TARGETS[kind] || []).filter((t) => t !== ext && !(ext === 'jpeg' && t === 'jpg') && !(ext === 'markdown' && t === 'md') && !(ext === 'htm' && t === 'html') && !(ext === 'yml' && t === 'yaml'));
  return { ext, kind, label: KIND_LABEL[kind] || 'ismeretlen', targets: list };
}
function uniqueOut(inputPath, target, outDir) {
  const dir = outDir || path.dirname(inputPath);
  const base = path.basename(inputPath, path.extname(inputPath));
  let out = path.join(dir, `${base}.${target}`);
  let i = 2;
  while (fs.existsSync(out)) { out = path.join(dir, `${base} (${i}).${target}`); i++; }
  return out;
}

/* ------------------------------ HTML / Markdown / szöveg ------------------------------ */
function decodeEnt(s) {
  return String(s || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'quot') return '"'; if (k === 'apos') return "'"; if (k === 'nbsp') return ' ';
    if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ({ mdash: '–', ndash: '–', hellip: '…', bdquo: '„', ldquo: '“', rdquo: '”', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', oacute: 'ó', Odblacute: 'Ő', odblacute: 'ő', udblacute: 'ű', Udblacute: 'Ű', eacute: 'é', aacute: 'á', iacute: 'í', uacute: 'ú' }[e]) || m;
  });
}
/* Egyszerű, de a gyakori eseteket jól kezelő HTML → Markdown. */
function htmlToMarkdown(html) {
  let s = String(html || '');
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<img\b[^>]*alt="([^"]*)"[^>]*>/gi, '![$1]()').replace(/<img\b[^>]*>/gi, '![]()');
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (m, n, t) => `\n\n${'#'.repeat(Number(n))} ${inline(t).trim()}\n\n`);
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, t) => `\n\n${htmlToMarkdown(t).trim().split('\n').map((l) => `> ${l}`).join('\n')}\n\n`);
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (m, t) => `\n\n\`\`\`\n${decodeEnt(t.replace(/<[^>]+>/g, '')).replace(/\n+$/, '')}\n\`\`\`\n\n`);
  s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (m, t) => `\n\n${tableToMd(t)}\n\n`);
  s = s.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (m, t) => `\n\n${listToMd(t, false)}\n\n`);
  s = s.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (m, t) => `\n\n${listToMd(t, true)}\n\n`);
  s = s.replace(/<hr\b[^>]*>/gi, '\n\n---\n\n');
  s = s.replace(/<br\s*\/?>/gi, '  \n');
  s = s.replace(/<\/p>/gi, '\n\n').replace(/<p\b[^>]*>/gi, '');
  // a bekezdéseken belüli formázás (félkövér, dőlt, aláhúzás, kód, hivatkozás) Markdownra
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, '_$1_').replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEnt(s);
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  function inline(t) {
    return decodeEnt(String(t).replace(/<strong\b[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**').replace(/<b\b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**')
      .replace(/<em\b[^>]*>([\s\S]*?)<\/em>/gi, '*$1*').replace(/<i\b[^>]*>([\s\S]*?)<\/i>/gi, '*$1*')
      .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, '_$1_').replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)').replace(/<[^>]+>/g, ''));
  }
  function listToMd(t, ordered) {
    const items = t.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || [];
    return items.map((li, i) => `${ordered ? `${i + 1}.` : '-'} ${inline(li.replace(/^<li\b[^>]*>|<\/li>$/gi, '')).trim()}`).join('\n');
  }
  function tableToMd(t) {
    const rows = t.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
    const cells = rows.map((r) => (r.match(/<t[hd]\b[^>]*>[\s\S]*?<\/t[hd]>/gi) || []).map((c) => inline(c.replace(/^<t[hd]\b[^>]*>|<\/t[hd]>$/gi, '')).replace(/\|/g, '\\|').trim()));
    if (!cells.length) return '';
    const w = Math.max(...cells.map((r) => r.length));
    const line = (r) => `| ${Array.from({ length: w }, (_, i) => r[i] || '').join(' | ')} |`;
    return [line(cells[0]), `| ${Array.from({ length: w }, () => '---').join(' | ')} |`, ...cells.slice(1).map(line)].join('\n');
  }
}
/* Markdown → HTML (a gyakori jelölések: címsorok, felsorolás, számozás, idézet, kód, táblázat, link, kép, félkövér, dőlt). */
function mdToHtml(md) {
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  const out = [];
  let inCode = false, inUl = false, inOl = false, inQ = false;
  const closeLists = () => { if (inUl) { out.push('</ul>'); inUl = false; } if (inOl) { out.push('</ol>'); inOl = false; } if (inQ) { out.push('</blockquote>'); inQ = false; } };
  const inl = (t) => decodeEnt(String(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>').replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2">').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>'));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) { if (inCode) { out.push('</code></pre>'); inCode = false; } else { closeLists(); out.push('<pre><code>'); inCode = true; } continue; }
    if (inCode) { out.push(l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')); continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      closeLists();
      const cell = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inl(c.trim()));
      const head = cell(l); const rows = []; i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(cell(lines[i])); i++; }
      i--;
      out.push(`<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { closeLists(); out.push(`<h${h[1].length}>${inl(h[2])}</h${h[1].length}>`); continue; }
    if (/^\s*[-*+]\s+/.test(l)) { if (!inUl) { closeLists(); out.push('<ul>'); inUl = true; } out.push(`<li>${inl(l.replace(/^\s*[-*+]\s+/, ''))}</li>`); continue; }
    if (/^\s*\d+[.)]\s+/.test(l)) { if (!inOl) { closeLists(); out.push('<ol>'); inOl = true; } out.push(`<li>${inl(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`); continue; }
    if (/^\s*>\s?/.test(l)) { if (!inQ) { closeLists(); out.push('<blockquote>'); inQ = true; } out.push(`<p>${inl(l.replace(/^\s*>\s?/, ''))}</p>`); continue; }
    if (/^\s*---+\s*$/.test(l)) { closeLists(); out.push('<hr>'); continue; }
    if (!l.trim()) { closeLists(); continue; }
    if (inUl || inOl || inQ) closeLists();
    out.push(`<p>${inl(l)}</p>`);
  }
  if (inCode) out.push('</code></pre>');
  closeLists();
  return out.join('\n');
}
function textToHtmlDoc(title, bodyHtml) {
  return `<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:system-ui,'Segoe UI',Arial,sans-serif;max-width:820px;margin:32px auto;padding:0 18px;line-height:1.55;color:#1d2321}pre{background:#f3f5f4;padding:10px;border-radius:8px;overflow:auto}table{border-collapse:collapse}td,th{border:1px solid #c9d1ce;padding:4px 8px}blockquote{border-left:3px solid #9fb5aa;margin:8px 0;padding:2px 12px;color:#445}img{max-width:100%}</style></head><body>${bodyHtml || ''}</body></html>`;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* JSON ↔ YAML (egyszerű részhalmaz: objektum, tömb, szöveg, szám, logikai, null). */
function toYaml(v, ind = 0) {
  const pad = '  '.repeat(ind);
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return /^[\w\u00C0-\u017F .,:;/()+-]*$/.test(v) && v !== '' && !/^\s|\s$/.test(v) && !/^(true|false|null|~|-?\d+(\.\d+)?)$/.test(v) ? v : JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) { if (!v.length) return '[]'; return '\n' + v.map((x) => `${pad}- ${toYaml(x, ind + 1).replace(/^\n/, '')}`).join('\n'); }
  const keys = Object.keys(v || {});
  if (!keys.length) return '{}';
  return '\n' + keys.map((k) => { const val = toYaml(v[k], ind + 1); return `${pad}${/^[\w.-]+$/.test(k) ? k : JSON.stringify(k)}:${val.startsWith('\n') ? val : ' ' + val}`; }).join('\n');
}
function parseYaml(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
  let i = 0;
  const scalar = (s) => {
    s = s.trim();
    if (s === '' || s === 'null' || s === '~') return null;
    if (s === 'true') return true; if (s === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (/^".*"$/.test(s) || /^'.*'$/.test(s)) { try { return s[0] === '"' ? JSON.parse(s) : s.slice(1, -1).replace(/''/g, "'"); } catch (_) { return s.slice(1, -1); } }
    if (/^\[.*\]$/.test(s)) { try { return JSON.parse(s); } catch (_) { return s.slice(1, -1).split(',').map((x) => scalar(x)); } }
    return s;
  };
  const indentOf = (l) => l.match(/^ */)[0].length;
  function parseBlock(ind) {
    if (i >= lines.length) return null;
    if (/^\s*-(\s|$)/.test(lines[i])) {
      const arr = [];
      while (i < lines.length && indentOf(lines[i]) === ind && /^\s*-(\s|$)/.test(lines[i])) {
        const rest = lines[i].replace(/^\s*-\s?/, ''); i++;
        if (/^[^:]+:(\s|$)/.test(rest) && !/^["']/.test(rest)) { const k = rest.slice(0, rest.indexOf(':')).trim(); const v = rest.slice(rest.indexOf(':') + 1).trim(); const o = {}; o[k] = v ? scalar(v) : (i < lines.length && indentOf(lines[i]) > ind ? parseBlock(indentOf(lines[i])) : null); while (i < lines.length && indentOf(lines[i]) > ind && /^\s*[^:]+:/.test(lines[i])) { const sub = lines[i]; const sk = sub.slice(0, sub.indexOf(':')).trim(); const sv = sub.slice(sub.indexOf(':') + 1).trim(); i++; o[sk] = sv ? scalar(sv) : (i < lines.length && indentOf(lines[i]) > indentOf(sub) ? parseBlock(indentOf(lines[i])) : null); } arr.push(o); } else arr.push(scalar(rest));
      }
      return arr;
    }
    const obj = {};
    while (i < lines.length && indentOf(lines[i]) === ind) {
      const l = lines[i]; const c = l.indexOf(':'); if (c < 0) { i++; continue; }
      const k = l.slice(0, c).trim().replace(/^["']|["']$/g, ''); const v = l.slice(c + 1).trim(); i++;
      if (v) obj[k] = scalar(v);
      else if (i < lines.length && indentOf(lines[i]) > ind) obj[k] = parseBlock(indentOf(lines[i]));
      else obj[k] = null;
    }
    return obj;
  }
  return parseBlock(lines.length ? indentOf(lines[0]) : 0);
}

/* ------------------------------ régi formátumok olvasása ------------------------------ */
function decodeRtf(s) {
  let out = '';
  const st = [];
  let uc = 1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{') { st.push({ uc }); continue; }
    if (c === '}') { const t = st.pop(); if (t) uc = t.uc; continue; }
    if (c === '\\') {
      const m = s.slice(i).match(/^\\([a-z]+)(-?\d+)? ?/i);
      if (m) {
        i += m[0].length - 1;
        const w = m[1].toLowerCase();
        if (w === 'par' || w === 'line') out += '\n';
        else if (w === 'tab') out += '\t';
        else if (w === 'uc') uc = Number(m[2]) || 1;
        else if (w === 'u') { let n = Number(m[2]); if (n < 0) n += 65536; out += String.fromCharCode(n); for (let k = 0; k < uc; k++) { if (s[i + 1] === '\\' && s[i + 2] === "'") i += 3; else i++; } }
        else if (w === 'fonttbl' || w === 'colortbl' || w === 'stylesheet' || w === 'info') { const end = s.indexOf('}', i); i = end < 0 ? s.length : end; }
        continue;
      }
      const h = s.slice(i).match(/^\\'([0-9a-f]{2})/i);
      if (h) { i += 3; out += Buffer.from([parseInt(h[1], 16)])[0] >= 0x80 ? Buffer.from([parseInt(h[1], 16)]).toString('latin1') : Buffer.from([parseInt(h[1], 16)]).toString('latin1'); continue; }
      if (s[i + 1] === '*' ) { const end = s.indexOf('}', i); i = end < 0 ? s.length : end; continue; }
      i++; if (s[i] === '\\' || s[i] === '{' || s[i] === '}') out += s[i];
      continue;
    }
    if (c === '\r' || c === '\n') continue;
    out += c;
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}
function extractOdtText(xml) {
  const paras = String(xml || '').match(/<text:(p|h)\b[^>]*>[\s\S]*?<\/text:\1>/gi) || [];
  return paras.map((p) => decodeEnt(p.replace(/<text:s\/>/g, ' ').replace(/<text:tab\/>/g, '\t').replace(/<text:line-break\/>/g, '\n').replace(/<[^>]+>/g, ''))).join('\n');
}
async function loadDoc(filePath) {
  const ext = EXT(filePath);
  const buf = fs.readFileSync(filePath);
  const title = path.basename(filePath, path.extname(filePath));
  if (ext === 'treedocs') {
    const z = studios.readZip(buf);
    const doc = studios.normalizeDoc(JSON.parse(z.jsonText), 'conv', title);
    doc.html = studios.unpackDataUris(doc.html, z.assets);
    doc.title = doc.title || title;
    return doc;
  }
  if (ext === 'docx') { const r = await docxhtml.docxToHtml(buf); const html = typeof r === 'string' ? r : ((r && r.html) || ''); return { title, html: html || '<p></p>', header: '', footer: '', theme: { accent: '#2f6b4f', font: 'system' } }; }
  if (ext === 'doc') {
    const WordExtractor = require('word-extractor');
    const ex = await new WordExtractor().extract(filePath);
    const text = String(ex.getBody() || '').replace(/\r/g, '');
    return { title, html: docxhtml.textToHtml(text), header: '', footer: '', theme: { accent: '#2f6b4f', font: 'system' } };
  }
  if (ext === 'rtf') return { title, html: docxhtml.textToHtml(decodeRtf(buf.toString('latin1'))), header: '', footer: '', theme: { accent: '#2f6b4f', font: 'system' } };
  if (ext === 'odt') {
    const AdmZip = require('adm-zip');
    const e = new AdmZip(buf).getEntry('content.xml');
    if (!e) throw new Error('Az ODT-ből hiányzik a tartalom (content.xml).');
    return { title, html: docxhtml.textToHtml(extractOdtText(e.getData().toString('utf8'))), header: '', footer: '', theme: { accent: '#2f6b4f', font: 'system' } };
  }
  throw new Error(`A(z) .${ext} fájl nem dokumentum.`);
}
async function loadDeck(filePath) {
  const ext = EXT(filePath);
  const title = path.basename(filePath, path.extname(filePath));
  if (ext === 'treeslides') {
    const z = studios.readZip(fs.readFileSync(filePath));
    const raw = JSON.parse(studios.unpackDataUris(z.jsonText, z.assets));
    return studios.normalizeDeck(raw, 'conv', title);
  }
  throw new Error(`A(z) .${ext} prezentáció beolvasása ehhez a konverzióhoz nem támogatott (a TreeSlides szerkesztő .treeslides fájlt olvas; .pptx import a TreeSlides panelen keresztül készül).`);
}
/* ------------------------------ írók ------------------------------ */
function textToRtf(text) {
  let body = '';
  for (const ch of String(text || '')) {
    const code = ch.codePointAt(0);
    if (ch === '\n') body += '\\par\n';
    else if (ch === '\\' || ch === '{' || ch === '}') body += '\\' + ch;
    else if (code < 128) body += ch;
    else if (code <= 0xffff) body += `\\u${code > 32767 ? code - 65536 : code}?`;
    else { const v = code - 0x10000; for (const u of [0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)]) body += `\\u${u - 65536}?`; }
  }
  return `{\\rtf1\\ansi\\ansicpg1250\\deff0{\\fonttbl{\\f0 Calibri;}}\\viewkind4\\uc1\\pard\\f0\\fs22 ${body}}`;
}
function writeOdt(title, text) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/vnd.oasis.opendocument.text'));
  const paras = String(text || '').split('\n').map((l) => `<text:p>${esc(l)}</text:p>`).join('');
  zip.addFile('content.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body><office:text>${paras}</office:text></office:body></office:document-content>`, 'utf8'));
  zip.addFile('meta.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.2"><office:meta><dc:title>${esc(title)}</dc:title></office:meta></office:document-meta>`, 'utf8'));
  zip.addFile('styles.xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"/>', 'utf8'));
  zip.addFile('META-INF/manifest.xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>', 'utf8'));
  return zip.toBuffer();
}
function writeEpub(title, html) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip();
  const body = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '');
  zip.addFile('mimetype', Buffer.from('application/epub+zip'));
  zip.addFile('META-INF/container.xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', 'utf8'));
  zip.addFile('OEBPS/ch1.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="hu"><head><title>${esc(title)}</title></head><body>${body}</body></html>`, 'utf8'));
  zip.addFile('OEBPS/content.opf', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">treeai-${Date.now()}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:language>hu</dc:language></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`, 'utf8'));
  return zip.toBuffer();
}
function icoFromPng(png, w, h) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
  head.writeUInt8(w >= 256 ? 0 : w, 6); head.writeUInt8(h >= 256 ? 0 : h, 7); head.writeUInt8(0, 8); head.writeUInt8(0, 9);
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}
function svgSize(buf) {
  const s = buf.toString('utf8', 0, Math.min(buf.length, 4000));
  const w = Number((s.match(/\bwidth="([\d.]+)/) || [])[1]); const h = Number((s.match(/\bheight="([\d.]+)/) || [])[1]);
  if (w && h) return { w: Math.round(w), h: Math.round(h) };
  const vb = (s.match(/viewBox="([\d.\s-]+)"/) || [])[1];
  if (vb) { const p = vb.trim().split(/[\s,]+/).map(Number); if (p.length === 4 && p[2] && p[3]) return { w: Math.round(p[2]), h: Math.round(p[3]) }; }
  return { w: 512, h: 512 };
}
async function imageToCanvas(buf, ext) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  if (ext === 'heic') {
    const heic = require('heic-convert');
    const jpg = await heic({ buffer: buf, format: 'JPEG', quality: 0.95 });
    buf = Buffer.from(jpg); ext = 'jpg';
  }
  if (ext === 'ico') {
    // ICO: a beágyazott PNG-t (ha van) használjuk; különben az első BMP-t nem dekódoljuk.
    const n = buf.readUInt16LE(4);
    for (let i = 0; i < n; i++) { const off = buf.readUInt32LE(6 + i * 16 + 12); const len = buf.readUInt32LE(6 + i * 16 + 8); if (buf.slice(off, off + 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) { buf = buf.slice(off, off + len); ext = 'png'; break; } }
  }
  if (ext === 'bmp') {
    const bmp = require('bmp-js').decode(buf);
    const cv = createCanvas(bmp.width, bmp.height); const ctx = cv.getContext('2d');
    const img = ctx.createImageData(bmp.width, bmp.height);
    for (let i = 0, j = 0; i < bmp.data.length; i += 4, j += 4) { img.data[j] = bmp.data[i + 2]; img.data[j + 1] = bmp.data[i + 1]; img.data[j + 2] = bmp.data[i]; img.data[j + 3] = bmp.data[i + 3]; }
    ctx.putImageData(img, 0, 0);
    return { canvas: cv, w: bmp.width, h: bmp.height };
  }
  let img;
  if (ext === 'svg') {
    const sz = svgSize(buf);
    img = await loadImage(buf, { width: sz.w, height: sz.h });
  } else img = await loadImage(buf);
  const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
  const cv = createCanvas(w, h); const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas: cv, w, h };
}
async function convertImage(filePath, target, outPath) {
  const ext = EXT(filePath);
  const buf = fs.readFileSync(filePath);
  const { canvas, w, h } = await imageToCanvas(buf, ext);
  if (target === 'pdf') {
    const { PDFDocument } = require('pdf-lib');
    const png = canvas.toBuffer('image/png');
    const d = await PDFDocument.create();
    const img = await d.embedPng(png);
    const sc = Math.min(1, 1000 / Math.max(w, h));
    const page = d.addPage([w * sc, h * sc]);
    page.drawImage(img, { x: 0, y: 0, width: w * sc, height: h * sc });
    fs.writeFileSync(outPath, await d.save());
    return { note: 'A kép PDF-oldalként, a képarány megtartásával készült.' };
  }
  if (target === 'png') { fs.writeFileSync(outPath, canvas.toBuffer('image/png')); return {}; }
  if (target === 'jpg') { fs.writeFileSync(outPath, canvas.toBuffer('image/jpeg', 92)); return {}; }
  if (target === 'webp') { fs.writeFileSync(outPath, canvas.toBuffer('image/webp', 90)); return {}; }
  if (target === 'bmp') {
    const bmp = require('bmp-js'); const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    const rgba = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i += 4) { rgba[i] = data[i + 2]; rgba[i + 1] = data[i + 1]; rgba[i + 2] = data[i]; rgba[i + 3] = data[i + 3]; }
    fs.writeFileSync(outPath, bmp.encode({ data: rgba, width: w, height: h }).data);
    return {};
  }
  if (target === 'gif') {
    const { GIFEncoder, quantize, applyPalette } = require('gifenc');
    const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    const palette = quantize(data, 256);
    const index = applyPalette(data, palette);
    const gif = GIFEncoder();
    gif.writeFrame(index, w, h, { palette });
    gif.finish();
    fs.writeFileSync(outPath, Buffer.from(gif.bytes()));
    return {};
  }
  if (target === 'ico') {
    const side = Math.min(256, Math.max(w, h));
    const { createCanvas } = require('@napi-rs/canvas');
    const cv = createCanvas(side, side); const ctx = cv.getContext('2d');
    const sc = Math.min(side / w, side / h); const dw = Math.round(w * sc), dh = Math.round(h * sc);
    ctx.drawImage(canvas, Math.round((side - dw) / 2), Math.round((side - dh) / 2), dw, dh);
    fs.writeFileSync(outPath, icoFromPng(cv.toBuffer('image/png'), side, side));
    return {};
  }
  throw new Error(`Képből .${target} nem készíthető.`);
}
/* ------------------------------ PDF ------------------------------ */
async function pdfText(filePath) {
  const buf = fs.readFileSync(filePath);
  let text = '';
  try { text = docparse.extractPdf(buf); } catch (_) { text = ''; }
  if (!text || text.replace(/\s/g, '').length < 4) {
    try { const pe = require('./pdfedit'); const pages = pe.pageTexts(buf); text = (pages || []).join('\n\n'); } catch (_) { /* ignore */ }
  }
  return String(text || '');
}
async function pdfToImages(filePath, outDir, base, scale = 2, maxPages = 200) {
  const mod = await import('pdf-to-img');
  const doc = await mod.pdf(filePath, { scale });
  const files = []; let i = 0;
  for await (const img of doc) {
    i++; if (i > maxPages) break;
    const f = path.join(outDir, `${base}-${i}.png`);
    fs.writeFileSync(f, img); files.push(f);
  }
  return files;
}
async function convertPdf(filePath, target, outPath) {
  const base = path.basename(outPath, path.extname(outPath));
  const dir = path.dirname(outPath);
  if (target === 'txt' || target === 'html' || target === 'md') {
    const text = await pdfText(filePath);
    if (!text.trim()) throw new Error('A PDF-ből nem sikerült szöveget kinyerni (beszkennelt PDF – előbb futtass OCR-t a PDF Szerkesztőben).');
    if (target === 'txt') fs.writeFileSync(outPath, text, 'utf8');
    else if (target === 'md') fs.writeFileSync(outPath, htmlToMarkdown(docxhtml.textToHtml(text)), 'utf8');
    else fs.writeFileSync(outPath, textToHtmlDoc(base, docxhtml.textToHtml(text)), 'utf8');
    return {};
  }
  if (target === 'docx') {
    const text = await pdfText(filePath);
    if (!text.trim()) throw new Error('A PDF-ből nem sikerült szöveget kinyerni (beszkennelt PDF – előbb futtass OCR-t).');
    fs.writeFileSync(outPath, studioExport.docxFromHtml(docxhtml.textToHtml(text)));
    return { note: 'A PDF szövege bekezdésenként Word-dokumentumba került.' };
  }
  if (target === 'xlsx') {
    const XLSX = require('xlsx'); const text = await pdfText(filePath);
    const rows = text.split('\n').map((l) => [l]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows.length ? rows : [['']]), 'PDF szöveg');
    fs.writeFileSync(outPath, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    return { note: 'A PDF sorai táblázat sorai lettek.' };
  }
  if (target === 'png') {
    const files = await pdfToImages(filePath, dir, base, 2);
    if (files.length === 1) { fs.renameSync(files[0], outPath); return {}; }
    return { files, note: `Az összes oldal külön képként készült el (${files.length} db, a fájlnév végén az oldalszámmal).` };
  }
  if (target === 'pptx') {
    const imgs = await pdfToImages(filePath, fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-pdf2ppt-')), base, 1.6);
    const PptxGenJS = require('pptxgenjs'); const pptx = new PptxGenJS(); pptx.layout = 'LAYOUT_WIDE';
    for (const f of imgs) { const s = pptx.addSlide(); s.addImage({ path: f, x: 0.1, y: 0.1, w: 13.1, h: 7.3, sizing: { type: 'contain', w: 13.1, h: 7.3 } }); }
    await pptx.writeFile({ fileName: outPath });
    return { note: 'Minden PDF-oldal egy diaként került a prezentációba.' };
  }
  throw new Error(`PDF-ből .${target} nem készíthető.`);
}
/* ------------------------------ táblázatok ------------------------------ */
function readSheet(filePath) {
  const XLSX = require('xlsx'); const ext = EXT(filePath);
  if (ext === 'csv') return XLSX.read(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''), { type: 'string', raw: false });
  return XLSX.read(fs.readFileSync(filePath), { type: 'buffer' });
}
async function convertSheet(filePath, target, outPath) {
  const XLSX = require('xlsx'); const wb = readSheet(filePath);
  const first = wb.SheetNames[0]; const ws = wb.Sheets[first];
  if (target === 'xlsx') { fs.writeFileSync(outPath, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })); return {}; }
  if (target === 'csv') { fs.writeFileSync(outPath, XLSX.utils.sheet_to_csv(ws), 'utf8'); return { note: 'Csak az első munkalap került a CSV-be.' }; }
  if (target === 'json') {
    const data = {}; for (const n of wb.SheetNames) data[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false });
    fs.writeFileSync(outPath, JSON.stringify(wb.SheetNames.length === 1 ? data[first] : data, null, 2), 'utf8'); return {};
  }
  if (target === 'html') { fs.writeFileSync(outPath, textToHtmlDoc(path.basename(outPath, '.html'), wb.SheetNames.map((n) => `<h2>${esc(n)}</h2>${XLSX.utils.sheet_to_html(wb.Sheets[n])}`).join('')), 'utf8'); return {}; }
  if (target === 'pdf') {
    const body = wb.SheetNames.map((n) => `<h2>${esc(n)}</h2>${XLSX.utils.sheet_to_html(wb.Sheets[n])}`).join('');
    fs.writeFileSync(outPath, await studioExport.pdfFromHtml(textToHtmlDoc(path.basename(outPath, '.pdf'), body), { print: { pageSize: 'A4', printBackground: true, landscape: true, margins: { top: 0.5, bottom: 0.5, left: 0.4, right: 0.4 } } }));
    return {};
  }
  throw new Error(`Táblázatból .${target} nem készíthető.`);
}
/* ------------------------------ archívumok ------------------------------ */
async function sevenZipCreate(files, outPath) {
  const mod = require('7z-wasm');
  const inst = await mod({ print: () => {}, printErr: () => {} });
  const base = `/tmp/treeai_c_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const dir = `${base}_d`; inst.FS.mkdir(dir);
  const tops = new Set();
  for (const f of files) {
    tops.add(f.name.split('/')[0]);
    const parts = f.name.split('/'); let cur = dir;
    for (let i = 0; i < parts.length - 1; i++) { cur += '/' + parts[i]; try { inst.FS.mkdir(cur); } catch (_) { /* van */ } }
    inst.FS.writeFile(`${dir}/${f.name}`, f.buf);
  }
  const arc = `${base}.7z`;
  // a munkakönyvtárat a fájlok mappájára állítjuk, így az archívumban nincs felesleges felső mappa
  inst.FS.chdir(dir);
  const code = inst.callMain(['a', arc, ...Array.from(tops), '-y', '-bso0', '-bsp0']);
  if (code !== 0) throw new Error('A 7z archívum készítése nem sikerült.');
  fs.writeFileSync(outPath, Buffer.from(inst.FS.readFile(arc)));
}
async function convertArchive(filePath, target, outPath) {
  const ext = EXT(filePath);
  if (ext === target) { fs.copyFileSync(filePath, outPath); return {}; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-arc-'));
  try {
    let files = [];
    if (ext === 'zip') {
      const AdmZip = require('adm-zip'); const z = new AdmZip(filePath);
      for (const e of z.getEntries()) if (!e.isDirectory) files.push({ name: e.entryName.replace(/\\/g, '/'), buf: e.getData() });
    } else {
      const mod = require('7z-wasm'); const inst = await mod({ print: () => {}, printErr: () => {} });
      const arc = `/tmp/treeai_arc_${Date.now()}${ext === 'rar' ? '.rar' : '.7z'}`; const outDir = arc + '_out';
      inst.FS.writeFile(arc, fs.readFileSync(filePath)); inst.FS.mkdir(outDir);
      const code = inst.callMain(['x', arc, `-o${outDir}`, '-y', '-bso0', '-bsp0']);
      if (code !== 0) throw new Error('A kibontás nem sikerült (sérült vagy titkosított archívum).');
      const walk = (d, pre) => { for (const n of inst.FS.readdir(d).filter((x) => x !== '.' && x !== '..')) { const p = `${d}/${n}`; const rel = pre ? `${pre}/${n}` : n; const st = inst.FS.stat(p); if (inst.FS.isDir(st.mode)) walk(p, rel); else files.push({ name: rel, buf: Buffer.from(inst.FS.readFile(p)) }); } };
      walk(outDir, '');
    }
    if (target === 'zip') { const AdmZip = require('adm-zip'); const z = new AdmZip(); for (const f of files) z.addFile(f.name, f.buf); fs.writeFileSync(outPath, z.toBuffer()); }
    else if (target === '7z') await sevenZipCreate(files, outPath);
    else throw new Error(`Archívumból .${target} nem készíthető.`);
    return {};
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
}

/* ------------------------------ fő belépő ------------------------------ */
async function convertFile(inputPath, target, outPath) {
  const src = path.resolve(String(inputPath || ''));
  if (!fs.existsSync(src)) throw new Error('A forrásfájl nem található.');
  const ext = EXT(src); const kind = kindOfExt(ext); const to = String(target || '').toLowerCase().replace(/^\./, '');
  if (!kind) throw new Error(`A(z) .${ext} fájl átalakítása nem támogatott.`);
  if (!to) throw new Error('Nincs megadva a célformátum.');
  if (to === ext) throw new Error('A célformátum megegyezik a forrással.');
  const out = path.resolve(outPath || uniqueOut(src, to));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  let res = {};
  const title = path.basename(out, path.extname(out));
  if (kind === 'image') res = await convertImage(src, to, out);
  else if (kind === 'pdf') res = await convertPdf(src, to, out);
  else if (kind === 'sheet') res = await convertSheet(src, to, out);
  else if (kind === 'archive') res = await convertArchive(src, to, out);
  else if (kind === 'text') res = await convertText(src, to, out, title);
  else if (kind === 'doc') res = await convertDoc(src, to, out, title);
  else if (kind === 'slides') res = await convertSlides(src, to, out, title);
  else throw new Error('Nem támogatott átalakítás.');
  return { ok: true, path: out, from: ext, to, bytes: fs.existsSync(out) ? fs.statSync(out).size : 0, ...res };
}
async function convertText(src, to, out, title) {
  const ext = EXT(src);
  const raw = fs.readFileSync(src, 'utf8');
  const isMd = ext === 'md' || ext === 'markdown';
  const isHtml = ext === 'html' || ext === 'htm';
  const isJson = ext === 'json'; const isYaml = ext === 'yaml' || ext === 'yml';
  let html = null;
  if (isHtml) html = raw; else if (isMd) html = mdToHtml(raw); else if (isJson || isYaml) html = `<pre>${esc(raw)}</pre>`; else html = docxhtml.textToHtml(raw);
  if (to === 'txt') { fs.writeFileSync(out, isHtml || isMd ? docxhtml.htmlToText(html) : raw, 'utf8'); return {}; }
  if (to === 'html') { fs.writeFileSync(out, textToHtmlDoc(title, html), 'utf8'); return {}; }
  if (to === 'md') {
    if (isHtml) { fs.writeFileSync(out, htmlToMarkdown(raw), 'utf8'); return {}; }
    if (isMd) { fs.writeFileSync(out, raw, 'utf8'); return {}; }
    if (isJson) { try { fs.writeFileSync(out, '```json\n' + JSON.stringify(JSON.parse(raw), null, 2) + '\n```\n', 'utf8'); return {}; } catch (_) { /* sima szöveg */ } }
    fs.writeFileSync(out, raw, 'utf8'); return {};
  }
  if (to === 'json') {
    if (isJson) { fs.writeFileSync(out, raw, 'utf8'); return {}; }
    if (isYaml) { fs.writeFileSync(out, JSON.stringify(parseYaml(raw), null, 2), 'utf8'); return {}; }
    fs.writeFileSync(out, JSON.stringify({ title, text: raw }, null, 2), 'utf8'); return { note: 'A szöveg egy JSON objektum „text” mezőjébe került.' };
  }
  if (to === 'yaml') {
    if (isYaml) { fs.writeFileSync(out, raw, 'utf8'); return {}; }
    let obj; if (isJson) obj = JSON.parse(raw); else obj = { title, text: isHtml || isMd ? docxhtml.htmlToText(html) : raw };
    fs.writeFileSync(out, toYaml(obj).replace(/^\n/, '') + '\n', 'utf8'); return {};
  }
  throw new Error(`Szövegből .${to} nem készíthető.`);
}
async function convertDoc(src, to, out, title) {
  const doc = await loadDoc(src);
  doc.title = title || doc.title;
  if (to === 'pdf') { fs.writeFileSync(out, await studioExport.docPdf(studios.renderDocHtml, doc)); return {}; }
  if (to === 'docx') { fs.writeFileSync(out, studioExport.docxFromHtml(doc.html)); return {}; }
  if (to === 'treedocs') {
    const d = studios.normalizeDoc({ ...doc, html: doc.html || '<p></p>' }, 'conv', doc.title);
    const packed = studios.packDataUris(JSON.stringify(d));
    fs.writeFileSync(out, studios.writeZip('docs', packed.text, packed.assets)); return {};
  }
  if (to === 'html') { fs.writeFileSync(out, studios.renderDocHtml(doc), 'utf8'); return {}; }
  if (to === 'md') { fs.writeFileSync(out, htmlToMarkdown(doc.html), 'utf8'); return {}; }
  if (to === 'txt') { fs.writeFileSync(out, docxhtml.htmlToText(doc.html), 'utf8'); return {}; }
  if (to === 'rtf') { fs.writeFileSync(out, textToRtf(docxhtml.htmlToText(doc.html)), 'latin1'); return {}; }
  if (to === 'odt') { fs.writeFileSync(out, writeOdt(doc.title, docxhtml.htmlToText(doc.html))); return {}; }
  if (to === 'epub') { fs.writeFileSync(out, writeEpub(doc.title, doc.html)); return {}; }
  throw new Error(`Dokumentumból .${to} nem készíthető.`);
}
async function convertSlides(src, to, out, title) {
  const deck = await loadDeck(src);
  if (to === 'pdf') { fs.writeFileSync(out, await studioExport.deckPdf(studios.renderDeckHtml, deck)); return {}; }
  if (to === 'pptx') { fs.writeFileSync(out, await studioExport.pptxFromDeck(deck)); return {}; }
  if (to === 'html') { fs.writeFileSync(out, studios.renderDeckHtml(deck), 'utf8'); return {}; }
  if (to === 'png') {
    const pdfBuf = await studioExport.deckPdf(studios.renderDeckHtml, deck);
    const tmpPdf = out + '.tmp.pdf'; fs.writeFileSync(tmpPdf, pdfBuf);
    try { const files = await pdfToImages(tmpPdf, path.dirname(out), path.basename(out, '.png'), 1.5); if (files.length === 1) { fs.renameSync(files[0], out); return {}; } return { files, note: `Minden dia külön képként készült el (${files.length} db).` }; }
    finally { try { fs.unlinkSync(tmpPdf); } catch (_) { /* ignore */ } }
  }
  throw new Error(`Diasorból .${to} nem készíthető.`);
}

module.exports = { targetsFor, kindOfExt, convertFile, uniqueOut, htmlToMarkdown, mdToHtml, toYaml, parseYaml, decodeRtf, textToRtf, writeOdt, writeEpub, TARGETS, KIND_LABEL };
