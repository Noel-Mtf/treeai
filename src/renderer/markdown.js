'use strict';

(function () {
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    const u = String(url || '').trim();
    if (/^(https?:|mailto:)/i.test(u)) return u;
    if (/^www\./i.test(u)) return 'https://' + u;
    return '#';
  }

  function inline(text) {
    let s = String(text == null ? '' : text);
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000C${codes.length - 1}\u0000`; });
    s = escapeHtml(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, url) => `<img src="${escapeHtml(safeUrl(url))}" alt="${alt}" loading="lazy">`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, url) => `<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noreferrer">${label}</a>`);
    s = s.replace(/(^|[\s(])((?:https?:\/\/|www\.)[^\s<)]+[^\s<).,;:!?])/g, (m, pre, url) => `${pre}<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noreferrer">${url}</a>`);
    s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[^_\w])_([^_\n]+)_(?![\w_])/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(codes[Number(i)])}</code>`);
    return s;
  }

  function splitRow(line) {
    let l = line.trim();
    if (l.startsWith('|')) l = l.slice(1);
    if (l.endsWith('|')) l = l.slice(0, -1);
    return l.split('|').map((c) => c.trim());
  }

  function renderMarkdown(src) {
    const text = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    if (!text.trim()) return '';
    const codeBlocks = [];
    let work = text.replace(/```([\w+-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const i = codeBlocks.length;
      let html = '';
      if (String(lang || '').toLowerCase() === 'chart' && window.TreeCharts) {
        try {
          const spec = JSON.parse(code);
          html = `<div class="md-chart">${window.TreeCharts.render(spec)}</div>`;
        } catch (err) { html = ''; }
      }
      if (!html) html = `<pre class="md-code"><div class="md-code-lang">${escapeHtml(lang || 'kód')}</div><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`;
      codeBlocks.push(html);
      return `\n\u0001CB${i}\u0001\n`;
    });
    const lines = work.split('\n');
    const out = [];
    let i = 0;
    let para = [];

    const flushPara = () => {
      if (!para.length) return;
      out.push(`<p>${para.map((l) => inline(l)).join('<br>')}</p>`);
      para = [];
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) { flushPara(); i++; continue; }
      const cb = trimmed.match(/^\u0001CB(\d+)\u0001$/);
      if (cb) { flushPara(); out.push(codeBlocks[Number(cb[1])]); i++; continue; }
      const h = line.match(/^(#{1,4})\s+(.+)$/);
      if (h) {
        flushPara();
        const level = h[1].length;
        out.push(`<h${level}>${inline(h[2])}</h${level}>`);
        i++; continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); out.push('<hr>'); i++; continue; }
      if (/^\s*>/.test(line)) {
        flushPara();
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { quote.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        out.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`);
        continue;
      }
      // táblázat
      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        flushPara();
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim()) { rows.push(splitRow(lines[i])); i++; }
        out.push(`<div class="md-table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      // lista
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        flushPara();
        const ordered = /^\s*\d+[.)]\s+/.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          let item = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '');
          i++;
          while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) { item += ' ' + lines[i].trim(); i++; }
          const task = item.match(/^\[([ xX])\]\s+(.*)$/);
          if (task) items.push(`<li class="md-task"><input type="checkbox" disabled ${task[1].toLowerCase() === 'x' ? 'checked' : ''}> <span>${inline(task[2])}</span></li>`);
          else items.push(`<li>${inline(item)}</li>`);
        }
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      para.push(line);
      i++;
    }
    flushPara();
    return out.join('\n');
  }

  window.TreeMarkdown = { render: renderMarkdown, escapeHtml, inline };
})();
