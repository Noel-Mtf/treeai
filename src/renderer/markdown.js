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

  // A Markdown inline-elemek: a `kód` és a backslash-szel escape-elt karakterek (pl. \*)
  // egyetlen balról jobbra menetben kerülnek félre, így a WYSIWYG jegyzet visszaalakított
  // szövege hűen visszaolvasható (a csillag, aláhúzás stb. nem lesz véletlenül formázás).
  const ESCAPABLE = '\\`*_{}[]()#+-.!~|>';
  /* KaTeX-képlet (ha a katex.min.js betöltődött). Hiba vagy hiányzó könyvtár esetén
     a nyers szöveget adja vissza, hogy semmi ne tűnjön el. */
  function renderMath(tex, display) {
    const src = String(tex == null ? '' : tex).trim();
    if (!src) return '';
    if (window.katex && typeof window.katex.renderToString === 'function') {
      try {
        const html = window.katex.renderToString(src, { displayMode: !!display, throwOnError: false, strict: 'ignore', trust: false });
        return display ? `<div class="md-math-block">${html}</div>` : `<span class="md-math">${html}</span>`;
      } catch (_) { /* a nyers szöveg marad */ }
    }
    return display ? `<pre class="md-code"><code>${escapeHtml(src)}</code></pre>` : `<code class="md-math-raw">${escapeHtml(src)}</code>`;
  }
  function inline(text) {
    const raw = String(text == null ? '' : text);
    const stash = [];
    const put = (html) => { stash.push(html); return `\u0000${stash.length - 1}\u0000`; };
    let s = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      // \\( ... \\) : soron belüli képlet
      if (ch === '\\' && raw[i + 1] === '(') {
        const end = raw.indexOf('\\)', i + 2);
        if (end > i + 2) { s += put(renderMath(raw.slice(i + 2, end), false)); i = end + 1; continue; }
      }
      // $ ... $ : soron belüli képlet (a pénznemhez hasonló „$5 és $10” nem képlet)
      if (ch === '$' && window.katex && raw[i + 1] && !/\s/.test(raw[i + 1])) {
        const rest = raw.slice(i + 1);
        const m = rest.match(/^([^$\n]*?[^\s$])\$(?!\d)/);
        if (m) { s += put(renderMath(m[1], false)); i = i + m[1].length + 1; continue; }
      }
      if (ch === '\\' && i + 1 < raw.length && ESCAPABLE.includes(raw[i + 1])) { s += put(escapeHtml(raw[i + 1])); i++; continue; }
      if (ch === '`') {
        const end = raw.indexOf('`', i + 1);
        const nl = raw.indexOf('\n', i + 1);
        if (end > i + 1 && (nl < 0 || end < nl)) { s += put(`<code>${escapeHtml(raw.slice(i + 1, end))}</code>`); i = end; continue; }
      }
      s += escapeHtml(ch);
    }
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => `<img src="${escapeHtml(safeUrl(url))}" alt="${alt}" loading="lazy">`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noreferrer">${label}</a>`);
    s = s.replace(/(^|[\s(])((?:https?:\/\/|www\.)[^\s<)]+[^\s<).,;:!?])/g, (m, pre, url) => `${pre}<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noreferrer">${url}</a>`);
    s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[^_\w])_([^_\n]+)_(?![\w_])/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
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
      // Mermaid-diagram: a forrást megtartjuk, a rajzot az enhance() készíti el (aszinkron).
      if (!html && String(lang || '').toLowerCase() === 'mermaid') {
        html = `<div class="md-mermaid" data-md-src="${escapeHtml('```mermaid\n' + code + '```')}"><div class="md-code-lang">Mermaid diagram</div><div class="md-mermaid-body"><div class="md-mermaid-src" hidden>${escapeHtml(code)}</div><div class="md-mermaid-out"><span class="md-mermaid-wait">Diagram rajzolása…</span></div></div></div>`;
      }
      // A diagram eredeti forrását is megtartjuk (data-md-src), hogy a WYSIWYG jegyzet
      // mentésekor ne vesszen el a diagram leírása.
      if (!html) html = `<pre class="md-code"><div class="md-code-lang">${escapeHtml(lang || 'kód')}</div><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`;
      else html = html.replace('<div class="md-chart">', `<div class="md-chart" data-md-src="${escapeHtml('```chart\n' + code + '```')}">`);
      codeBlocks.push(html);
      return `\n\u0001CB${i}\u0001\n`;
    });
    // Kijelző képletek: $$ ... $$ (akár több soron) és \\[ ... \\]
    const mathBlocks = [];
    work = work.replace(/\$\$[ \t]*\n([\s\S]+?)\n[ \t]*\$\$/g, (_, tex) => {
      const idx = mathBlocks.length; mathBlocks.push(renderMath(tex, true)); return `\n\u0001MB${idx}\u0001\n`;
    });
    work = work.replace(/\$\$([^$\n]+?)\$\$/g, (_, tex) => {
      const idx = mathBlocks.length; mathBlocks.push(renderMath(tex, true)); return `\n\u0001MB${idx}\u0001\n`;
    });
    work = work.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => {
      const idx = mathBlocks.length; mathBlocks.push(renderMath(tex, true)); return `\n\u0001MB${idx}\u0001\n`;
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
      const mb = trimmed.match(/^\u0001MB(\d+)\u0001$/);
      if (mb) { flushPara(); out.push(mathBlocks[Number(mb[1])]); i++; continue; }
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

  /* A Mermaid-könyvtárat csak akkor töltjük be, amikor először van diagram (gyorsabb indulás). */
  let mermaidPromise = null;
  function loadMermaid() {
    if (window.mermaid) return Promise.resolve(window.mermaid);
    if (mermaidPromise) return mermaidPromise;
    mermaidPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/mermaid/mermaid.min.js';
      s.onload = () => { if (window.mermaid) resolve(window.mermaid); else reject(new Error('A Mermaid nem indult el.')); };
      s.onerror = () => { mermaidPromise = null; reject(new Error('A Mermaid könyvtár nem tölthető be.')); };
      document.head.appendChild(s);
    });
    return mermaidPromise;
  }
  let mermaidSeq = 0;
  function mermaidTheme() {
    const t = document.documentElement.dataset.theme || 'light';
    if (t === 'dark') return 'dark';
    if (t === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    return 'default';
  }
  /* A render() szinkron HTML-jét követően hívandó: a Mermaid-diagramokat SVG-vé alakítja. */
  async function enhance(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const nodes = Array.from(root.querySelectorAll('.md-mermaid:not([data-mermaid-done])'));
    if (!nodes.length) return;
    let mermaid = null;
    try { mermaid = await loadMermaid(); } catch (err) { /* lent minden csomópont hibaüzenetet kap */ }
    for (const node of nodes) {
      if (node.dataset.mermaidDone) continue;
      node.dataset.mermaidDone = '1';
      const srcEl = node.querySelector('.md-mermaid-src');
      const out = node.querySelector('.md-mermaid-out');
      if (!out) continue;
      const code = String(srcEl ? srcEl.textContent : '').trim();
      if (!code) continue;
      if (!mermaid) {
        node.classList.add('err');
        out.innerHTML = `<div class="md-mermaid-err">A diagram nem rajzolható meg: a Mermaid könyvtár nem tölthető be.</div>`;
        continue;
      }
      const id = `mmd-${Date.now()}-${++mermaidSeq}`;
      try {
        try {
          mermaid.initialize({
            startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
            theme: mermaidTheme(), fontFamily: 'inherit',
            flowchart: { htmlLabels: true, curve: 'basis' }, sequence: { useMaxWidth: true }
          });
        } catch (_) { /* alapbeállításokkal próbáljuk */ }
        const res = await mermaid.render(id, code);
        out.innerHTML = res && res.svg ? res.svg : '';
        if (res && typeof res.bindFunctions === 'function') { try { res.bindFunctions(out); } catch (_) { /* ignore */ } }
        node.classList.add('ok');
        if (!out.innerHTML) throw new Error('üres rajz');
      } catch (err) {
        node.classList.add('err');
        const msg = String((err && err.message) || err || '').replace(/\s+/g, ' ').slice(0, 240);
        out.innerHTML = `<div class="md-mermaid-err">A diagram nem rajzolható meg: ${escapeHtml(msg)}</div>`;
        try { const orphan = document.getElementById(`d${id}`); if (orphan) orphan.remove(); } catch (_) { /* ignore */ }
        const pre = document.createElement('pre'); pre.className = 'md-code';
        const c = document.createElement('code'); c.textContent = code;
        pre.appendChild(c); out.appendChild(pre);
      }
    }
  }
  window.TreeMarkdown = { render: renderMarkdown, enhance, renderMath, escapeHtml, inline };
})();
