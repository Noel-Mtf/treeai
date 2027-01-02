'use strict';
/*
 * 0.2.8: Markdown-kiterjesztések öntesztje – KaTeX-képletek és Mermaid-diagramok.
 * A renderer markdown.js-ét egy minimális, könyvtár nélküli homokozóban futtatja,
 * a KaTeX és a Mermaid helyett egyszerű utánzatot ad, így Electron és hálózat nélkül is fut.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'markdown.js'), 'utf8');

const mathCalls = [];
let mermaidMode = 'ok';
let mermaidInits = 0;
let mermaidRenders = 0;

function fakeEl(tag) {
  const classes = new Set();
  return {
    tagName: String(tag || 'div').toUpperCase(),
    className: '', innerHTML: '', textContent: '', dataset: {}, style: {}, children: [],
    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (c) => classes.has(c) },
    appendChild(c) { this.children.push(c); return c; },
    remove() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
}

const ctx = vm.createContext({ console, setTimeout, clearTimeout, Date, Promise });
ctx.window = ctx;
ctx.document = {
  documentElement: { dataset: { theme: 'light' } },
  getElementById() { return null; },
  createElement: (tag) => fakeEl(tag),
  head: { appendChild() {} }
};
ctx.katex = {
  renderToString(tex, opts) {
    mathCalls.push({ tex, opts });
    return `<span class="katex">${tex}</span>`;
  }
};
ctx.mermaid = {
  initialize() { mermaidInits++; },
  async render(id, src) {
    mermaidRenders++;
    if (mermaidMode === 'fail') throw new Error('Parse error on line 1');
    return { svg: `<svg id="${id}" data-src="${String(src).replace(/"/g, '&quot;')}"></svg>` };
  }
};

vm.runInContext(code, ctx, { filename: 'markdown.js' });
const MD = ctx.TreeMarkdown;
assert.ok(MD && typeof MD.render === 'function' && typeof MD.enhance === 'function' && typeof MD.renderMath === 'function', 'a TreeMarkdown export létezik');

/* --- KaTeX: kijelző és soron belüli képlet --- */
const block = MD.render('$$\nE = mc^2\n$$');
assert.ok(block.includes('md-math-block'), 'a $$...$$ kijelző képlet blokkot kap');
assert.ok(block.includes('<span class="katex">E = mc^2</span>'), 'a kijelző képlet a KaTeX-en megy át');
assert.ok(mathCalls.some((c) => c.tex === 'E = mc^2' && c.opts.displayMode === true), 'a displayMode igaz a blokk-képlethez');
assert.ok(!block.includes('$$'), 'a $$ jelölés eltűnik a kimenetből');

const inline = MD.render('Az energia $E=mc^2$ képlet, és a $\\alpha+\\beta$ is.');
assert.ok(inline.includes('class="md-math"'), 'a $...$ soron belüli képlet');
assert.ok(mathCalls.some((c) => c.tex === 'E=mc^2' && c.opts.displayMode === false), 'a displayMode hamis a soron belüli képlethez');
assert.ok(mathCalls.some((c) => c.tex === '\\alpha+\\beta'), 'a backslash-es képlet is átmegy');

const bracket = MD.render('\\[a^2 + b^2 = c^2\\]');
assert.ok(bracket.includes('md-math-block'), 'a \\[...\\] is kijelző képlet');

/* --- Pénznem és kód nem képlet --- */
const money = MD.render('Az ár $5 és $10 között van, összesen $15.');
assert.ok(!money.includes('md-math'), 'a pénznem ($5, $10) nem lesz képlet');
assert.ok(money.includes('$5') && money.includes('$10'), 'a pénznem szövegként megmarad');
const codeSpan = MD.render('A `$x+y$` kód, nem képlet.');
assert.ok(!codeSpan.includes('md-math'), 'a kódban lévő $ nem lesz képlet');
assert.ok(codeSpan.includes('$x+y$'), 'a kód tartalma megmarad');

/* --- KaTeX hiányában a nyers szöveg marad --- */
const savedKatex = ctx.katex;
delete ctx.katex;
const raw = MD.render('Képlet: $x^2$ itt.');
assert.ok(!raw.includes('md-math'), 'KaTeX nélkül nincs képlet-html');
assert.ok(raw.includes('$x^2$'), 'KaTeX nélkül a nyers szöveg látszik');
ctx.katex = savedKatex;

/* --- Mermaid kódblokk --- */
const dia = MD.render('Íme a folyamat:\n\n```mermaid\ngraph TD\n  A[Indulás] --> B[Vége]\n```\n\nKész.');
assert.ok(dia.includes('class="md-mermaid"'), 'a mermaid blokk md-mermaid konténert kap');
assert.ok(dia.includes('Mermaid diagram'), 'a blokk felirata Mermaid diagram');
assert.ok(/data-md-src="[^"]*graph TD/.test(dia), 'a forrás a data-md-src attribútumba kerül (az enhance() ezt rajzolja)');
assert.ok(dia.includes('md-mermaid-wait'), 'a rajzolás előtt várakozó felirat van');
assert.ok(!/language-mermaid/.test(dia), 'nem sima kódblokként jelenik meg');

/* --- enhance(): sikeres rajzolás --- */
function mermaidNode(src) {
  const node = fakeEl('div');
  node.dataset = {};
  const srcEl = fakeEl('div'); srcEl.textContent = src;
  const out = fakeEl('div');
  node.querySelector = (sel) => (sel === '.md-mermaid-src' ? srcEl : (sel === '.md-mermaid-out' ? out : null));
  node.out = out;
  return node;
}
(async () => {
  const n1 = mermaidNode('graph TD\nA-->B');
  await MD.enhance({ querySelectorAll: () => [n1] });
  assert.strictEqual(mermaidInits, 1, 'a Mermaid initialize egyszer lefut');
  assert.strictEqual(mermaidRenders, 1, 'a Mermaid render lefut');
  assert.ok(n1.classList.contains('ok'), 'sikeres diagram: ok osztály');
  assert.ok(n1.out.innerHTML.includes('<svg'), 'sikeres diagram: SVG kerül a kimenetbe');
  assert.strictEqual(n1.dataset.mermaidDone, '1', 'a feldolgozott csomópont meg van jelölve');

  mermaidMode = 'fail';
  const n2 = mermaidNode('graph TD\nA-->');
  await MD.enhance({ querySelectorAll: () => [n2] });
  assert.ok(n2.classList.contains('err'), 'hibás diagram: err osztály');
  assert.ok(n2.out.innerHTML.includes('md-mermaid-err'), 'hibás diagram: hibaüzenet');
  assert.ok(n2.out.innerHTML.includes('Parse error'), 'hibás diagram: a hiba oka látszik');
  assert.ok(n2.out.children.some((c) => c.tagName === 'PRE'), 'hibás diagram: a forrás kódként is megjelenik');

  // Nincs diagram: nem tölt be semmit és nem hibázik.
  await MD.enhance({ querySelectorAll: () => [] });
  await MD.enhance(null);
  console.log('OK markdown: KaTeX képletek, pénznem-kivétel, Mermaid blokk és enhance()');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });
