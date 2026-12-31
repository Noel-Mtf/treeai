'use strict';
/*
 * Word (.docx) WYSIWYG segéd: HTML ↔ OOXML törzs.
 *  - docxToHtml(buffer): a DOCX-et HTML-re alakítja (mammoth), hogy a felületen
 *    formázottan (félkövér, dőlt, címsorok, listák, táblázatok) lehessen szerkeszteni.
 *  - htmlToBody(html): a szerkesztő HTML-jéből WordprocessingML <w:body> tartalmat ír
 *    (bekezdések, címsorok, igazítás, félkövér/dőlt/aláhúzott/áthúzott/szín, listák, táblázatok).
 *  - writeDocx(existingBuffer, html): a meglévő .docx szövegtörzsét cseréli (a szakasz- és
 *    oldalbeállítások, stíluslapok, képek helye megmarad).
 *  - newDocx(html): önálló, érvényes .docx csomag (pl. a régi .doc szövegéből).
 *  - htmlToText(html): a HTML egyszerű szövege soronként (az AI és a keresés számára).
 */
const AdmZip = require('adm-zip');

function xmlEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function decodeEnt(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
}
const VOID = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'col']);
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'section', 'article', 'header', 'footer', 'figure', 'figcaption']);

function parseAttrs(str) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(str || ''))) out[m[1].toLowerCase()] = decodeEnt(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '');
  return out;
}
function parseHtml(html) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const src = String(html == null ? '' : html).replace(/<!--[\s\S]*?-->/g, '');
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[4] !== undefined) { stack[stack.length - 1].children.push({ text: decodeEnt(m[4]) }); continue; }
    const closing = !!m[1];
    const tag = m[2].toLowerCase();
    const attrStr = m[3] || '';
    if (tag === 'br') { stack[stack.length - 1].children.push({ tag: 'br', attrs: {}, children: [] }); continue; }
    if (tag === 'img') { stack[stack.length - 1].children.push({ tag: 'img', attrs: parseAttrs(attrStr), children: [] }); continue; }
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    const node = { tag, attrs: parseAttrs(attrStr), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!/\/\s*$/.test(attrStr) && !VOID.has(tag)) stack.push(node);
  }
  return root;
}

function styleOf(attrs = {}) {
  const out = {};
  const st = String(attrs.style || '');
  const color = (st.match(/color\s*:\s*(#[0-9a-fA-F]{3,8}|rgb\([^)]+\)|[a-z]+)/i) || [])[1];
  if (color) out.color = color;
  if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(st)) out.b = true;
  if (/font-style\s*:\s*italic/i.test(st)) out.i = true;
  if (/text-decoration[^;]*underline/i.test(st)) out.u = true;
  if (/text-decoration[^;]*line-through/i.test(st)) out.strike = true;
  const align = (st.match(/text-align\s*:\s*(left|right|center|justify)/i) || [])[1];
  if (align) out.align = align.toLowerCase();
  return out;
}
function colorHex(c) {
  const s = String(c || '').trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3})$/);
  if (m) return m[1].split('').map((x) => x + x).join('').toUpperCase();
  m = s.match(/^#([0-9a-f]{6})/);
  if (m) return m[1].toUpperCase();
  m = s.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) return [m[1], m[2], m[3]].map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const named = { red: 'FF0000', blue: '0000FF', green: '008000', black: '000000', gray: '808080', grey: '808080', orange: 'FFA500', purple: '800080' };
  return named[s] || null;
}
function collectRuns(node, st, out) {
  for (const ch of node.children || []) {
    if (ch.text !== undefined) { if (ch.text) out.push({ ...st, text: ch.text }); continue; }
    if (ch.tag === 'br') { out.push({ ...st, br: true }); continue; }
    if (ch.tag === 'img') continue;
    const ns = { ...st };
    if (ch.tag === 'b' || ch.tag === 'strong') ns.b = true;
    else if (ch.tag === 'i' || ch.tag === 'em') ns.i = true;
    else if (ch.tag === 'u' || ch.tag === 'ins') ns.u = true;
    else if (ch.tag === 's' || ch.tag === 'strike' || ch.tag === 'del') ns.strike = true;
    else if (ch.tag === 'code' || ch.tag === 'kbd' || ch.tag === 'samp') ns.code = true;
    else if (ch.tag === 'a') { if (!ns.u) ns.u = true; }
    Object.assign(ns, styleOf(ch.attrs));
    collectRuns(ch, ns, out);
  }
  return out;
}
function normalizeRuns(runs) {
  // Üres szövegek kidobása, szomszédos azonos stílusú darabok összevonása.
  const out = [];
  for (const r of runs) {
    if (!r.br && !r.text) continue;
    const prev = out[out.length - 1];
    const key = (x) => [!!x.b, !!x.i, !!x.u, !!x.strike, !!x.code, x.color || ''].join('|');
    if (prev && !r.br && !prev.br && key(prev) === key(r)) prev.text += r.text;
    else out.push({ ...r });
  }
  return out;
}
function runXml(r) {
  if (r.br) return '<w:r><w:br/></w:r>';
  const parts = [];
  if (r.b) parts.push('<w:b/>');
  if (r.i) parts.push('<w:i/>');
  if (r.strike) parts.push('<w:strike/>');
  if (r.u) parts.push('<w:u w:val="single"/>');
  if (r.code) parts.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>');
  const col = r.color ? colorHex(r.color) : null;
  if (col) parts.push(`<w:color w:val="${col}"/>`);
  const rPr = parts.length ? `<w:rPr>${parts.join('')}</w:rPr>` : '';
  const pieces = String(r.text).split('\n');
  const body = pieces.map((p, i) => `${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEsc(p)}</w:t>`).join('');
  return `<w:r>${rPr}${body}</w:r>`;
}
function runsXml(runs) {
  return normalizeRuns(runs).map(runXml).join('');
}
const JC = { left: 'left', right: 'right', center: 'center', justify: 'both' };
function paraXml({ style, align, indent, runs, prefix }) {
  const pPr = [];
  if (style) pPr.push(`<w:pStyle w:val="${style}"/>`);
  if (indent) pPr.push(`<w:ind w:left="${indent}"${indent >= 720 ? ` w:hanging="${Math.min(360, indent)}"` : ''}/>`);
  if (align && JC[align]) pPr.push(`<w:jc w:val="${JC[align]}"/>`);
  const pr = pPr.length ? `<w:pPr>${pPr.join('')}</w:pPr>` : '';
  const all = prefix ? [{ text: prefix }, ...runs] : runs;
  const inner = runsXml(all);
  return `<w:p>${pr}${inner || ''}</w:p>`;
}

function hasBlockChild(node) {
  return (node.children || []).some((c) => c.tag && BLOCK.has(c.tag));
}

/* A HTML-t blokkokra bontjuk: bekezdések, címsorok, listaelemek, táblázatok. */
function buildBlocks(root) {
  const blocks = [];
  let inlineBuf = [];
  const flush = () => {
    if (!inlineBuf.length) return;
    const runs = normalizeRuns(collectRuns({ children: inlineBuf }, {}, []));
    inlineBuf = [];
    if (!runs.length) return;
    if (runs.every((r) => !r.br && !String(r.text).trim())) return;
    blocks.push({ type: 'p', runs, style: null, align: null });
  };
  const walkList = (listNode, level, ordered, startIndex = 1) => {
    let n = startIndex;
    for (const li of listNode.children || []) {
      if (li.tag !== 'li') { if (li.tag && BLOCK.has(li.tag)) walk(li); continue; }
      if (hasBlockChild(li)) {
        // li > p / nested list: az első inline részt listaelemként, a többi blokkot külön
        let first = true;
        const inlineKids = [];
        const flushInline = () => {
          if (!inlineKids.length) return;
          const runs = normalizeRuns(collectRuns({ children: inlineKids }, {}, []));
          inlineKids.length = 0;
          if (!runs.length) return;
          const prefix = ordered ? `${n}. ` : '• ';
          blocks.push({ type: 'p', runs, style: null, align: null, indent: 360 * level, prefix, list: true });
          if (ordered) n += 1;
          first = false;
        };
        for (const ch of li.children) {
          if (ch.tag && (ch.tag === 'ul' || ch.tag === 'ol')) { flushInline(); walkList(ch, level + 1, ch.tag === 'ol'); }
          else if (ch.tag && BLOCK.has(ch.tag)) { flushInline(); walk(ch); }
          else inlineKids.push(ch);
        }
        flushInline();
        if (first) {
          blocks.push({ type: 'p', runs: [], style: null, align: null, indent: 360 * level, prefix: ordered ? `${n}. ` : '• ', list: true });
          if (ordered) n += 1;
        }
      } else {
        const runs = normalizeRuns(collectRuns(li, {}, []));
        const prefix = ordered ? `${n}. ` : '• ';
        blocks.push({ type: 'p', runs, style: null, align: null, indent: 360 * level, prefix, list: true });
        if (ordered) n += 1;
      }
    }
  };
  const tableBlock = (tbl) => {
    const rows = [];
    const gather = (node) => {
      for (const ch of node.children || []) {
        if (ch.tag === 'tr') {
          const cells = [];
          for (const td of ch.children || []) {
            if (td.tag !== 'td' && td.tag !== 'th') continue;
            const runs = normalizeRuns(collectRuns(td, td.tag === 'th' ? { b: true } : {}, []));
            cells.push(runs);
          }
          if (cells.length) rows.push(cells);
        } else if (ch.tag === 'thead' || ch.tag === 'tbody' || ch.tag === 'tfoot') gather(ch);
      }
    };
    gather(tbl);
    if (rows.length) blocks.push({ type: 'table', rows });
  };
  const walk = (node) => {
    for (const ch of node.children || []) {
      if (ch.text !== undefined) { inlineBuf.push(ch); continue; }
      const t = ch.tag;
      if (!BLOCK.has(t)) { inlineBuf.push(ch); continue; }
      if (t === 'p' || t === 'div' || t === 'blockquote' || t === 'pre' || t === 'section' || t === 'article' || t === 'header' || t === 'footer' || t === 'figure' || t === 'figcaption') {
        if (hasBlockChild(ch)) { flush(); walk(ch); continue; }
        flush();
        const runs = normalizeRuns(collectRuns(ch, {}, []));
        const st = styleOf(ch.attrs);
        if (t === 'blockquote') runs.forEach((r) => { r.i = true; r.color = r.color || '#555555'; });
        blocks.push({ type: 'p', runs, style: t === 'pre' ? 'CodeBlock' : null, align: st.align || null, indent: t === 'blockquote' ? 360 : 0 });
        continue;
      }
      if (t === 'h1' || t === 'h2' || t === 'h3' || t === 'h4' || t === 'h5' || t === 'h6') {
        flush();
        const runs = normalizeRuns(collectRuns(ch, {}, []));
        blocks.push({ type: 'p', runs, style: `Heading${t[1]}`, align: styleOf(ch.attrs).align || null });
        continue;
      }
      if (t === 'ul' || t === 'ol') { flush(); walkList(ch, 1, t === 'ol'); continue; }
      if (t === 'li') { flush(); walkList({ children: [ch] }, 1, false); continue; }
      if (t === 'table') { flush(); tableBlock(ch); continue; }
      if (t === 'hr') { flush(); blocks.push({ type: 'p', runs: [], style: null, align: null }); continue; }
      inlineBuf.push(ch);
    }
  };
  walk(root);
  flush();
  return blocks;
}

function tableXml(rows) {
  const cols = Math.max(...rows.map((r) => r.length), 1);
  const width = Math.floor(9360 / cols);
  const border = '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:left w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:right w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="808080"/></w:tblBorders>';
  const trs = rows.map((r) => `<w:tr>${Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paraXml({ runs: r[ci] || [] })}</w:tc>`).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${border}</w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${trs}</w:tbl>`;
}

function htmlToBody(html) {
  const root = parseHtml(html);
  const blocks = buildBlocks(root);
  const out = blocks.map((b) => (b.type === 'table' ? tableXml(b.rows) : paraXml(b)));
  if (!out.length) out.push('<w:p/>');
  // A Word megköveteli, hogy a táblázat után bekezdés álljon, ha az a törzs vége.
  if (out[out.length - 1].startsWith('<w:tbl')) out.push('<w:p/>');
  return out.join('');
}

function htmlToText(html) {
  const root = parseHtml(html);
  const blocks = buildBlocks(root);
  const lines = [];
  for (const b of blocks) {
    if (b.type === 'table') {
      for (const r of b.rows) lines.push(r.map((runs) => runs.map((x) => (x.br ? ' ' : x.text)).join('')).join('\t'));
    } else {
      lines.push((b.prefix || '') + b.runs.map((x) => (x.br ? ' ' : x.text)).join(''));
    }
  }
  return lines.join('\n');
}

function textToHtml(text) {
  const hEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return String(text == null ? '' : text).replace(/\r/g, '').split('\n')
    .map((l) => `<p>${hEsc(l) || '<br>'}</p>`)
    .join('');
}

async function docxToHtml(buf) {
  try {
    const res = await require('mammoth').convertToHtml({ buffer: buf }, {
      styleMap: [
        "p[style-name='Title'] => h1.doc-title:fresh",
        "p[style-name='Heading 1'] => h1:fresh",
        "p[style-name='Heading 2'] => h2:fresh",
        "p[style-name='Heading 3'] => h3:fresh",
        "p[style-name='Heading 4'] => h4:fresh",
        "p[style-name='Heading 5'] => h5:fresh",
        "p[style-name='Heading 6'] => h6:fresh"
      ]
    });
    let html = String(res.value || '');
    // A felesleges üres bekezdések levágása a végekről.
    html = html.replace(/^(<p>\s*<\/p>)+/, '').replace(/(<p>\s*<\/p>)+$/, '');
    const messages = (res.messages || []).map((m) => m.message).filter(Boolean);
    return { html, warnings: messages.slice(0, 4) };
  } catch (err) {
    return { html: null, error: err.message || String(err), warnings: [] };
  }
}

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function documentXml(body) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W_NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}
const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W_NS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="hu-HU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="4"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading6"><w:name w:val="heading 6"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="5"/></w:pPr><w:rPr><w:b/><w:i/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr></w:style>
</w:styles>`;

function newDocx(html) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(CONTENT_TYPES, 'utf8'));
  zip.addFile('_rels/.rels', Buffer.from(ROOT_RELS, 'utf8'));
  zip.addFile('word/document.xml', Buffer.from(documentXml(htmlToBody(html)), 'utf8'));
  zip.addFile('word/styles.xml', Buffer.from(STYLES, 'utf8'));
  zip.addFile('word/_rels/document.xml.rels', Buffer.from(DOC_RELS, 'utf8'));
  return zip.toBuffer();
}

function writeDocx(existingBuf, html) {
  const zip = new AdmZip(existingBuf);
  const entry = zip.getEntry('word/document.xml');
  if (!entry) throw new Error('A DOCX-ből hiányzik a szövegtörzs (word/document.xml).');
  const xml = entry.getData().toString('utf8');
  const bodyMatch = xml.match(/<w:body[^>]*>([\s\S]*)<\/w:body>/);
  if (!bodyMatch) throw new Error('A DOCX szövegtörzse nem szerkeszthető.');
  const inner = bodyMatch[1];
  const sectMatch = inner.match(/<w:sectPr[\s\S]*?<\/w:sectPr>\s*$/);
  const sect = sectMatch ? sectMatch[0] : '';
  let newXml = xml.replace(bodyMatch[0], `<w:body>${htmlToBody(html)}${sect}</w:body>`);
  // Ha a dokumentumhoz nem tartozott stíluslap, a sajátunkat is bevesszük, hogy a címsorok formázottak legyenek.
  if (!zip.getEntry('word/styles.xml')) {
    zip.addFile('word/styles.xml', Buffer.from(STYLES, 'utf8'));
    const rels = zip.getEntry('word/_rels/document.xml.rels');
    if (rels) {
      let r = rels.getData().toString('utf8');
      if (!/styles\.xml/.test(r)) r = r.replace('</Relationships>', '<Relationship Id="rIdTreeAiStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
      zip.updateFile('word/_rels/document.xml.rels', Buffer.from(r, 'utf8'));
    }
    const ct = zip.getEntry('[Content_Types].xml');
    if (ct) {
      let c = ct.getData().toString('utf8');
      if (!/styles\.xml/.test(c)) c = c.replace('</Types>', '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
      zip.updateFile('[Content_Types].xml', Buffer.from(c, 'utf8'));
    }
  }
  zip.updateFile('word/document.xml', Buffer.from(newXml, 'utf8'));
  return zip.toBuffer();
}

module.exports = { parseHtml, buildBlocks, htmlToBody, htmlToText, textToHtml, docxToHtml, writeDocx, newDocx, runXml, xmlEsc, decodeEnt };
