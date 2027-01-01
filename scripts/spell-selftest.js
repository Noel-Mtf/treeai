'use strict';
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const spell = require('../src/main/spell'); let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
(async () => {
  let t = Date.now(); spell.load('hu'); spell.load('en'); const loadMs = Date.now() - t; ok(loadMs < 3000, `load ${loadMs} ms`); console.log(`OK load hu+en (${loadMs} ms)`);
  for (const [w,l,v] of [['magyarország','hu',1],['magyarorság','hu',0],['tükörfúrógép','hu',1],['árvíztűrő','hu',1],['házban','hu',1],['házakban','hu',1],['emberekkel','hu',1],['the','en',1],['running','en',1],['beautiful','en',1],['beautifull','en',0]]) ok(spell.check(w,l) === !!v, `${w} check`);
  ok(spell.suggest('magyarorság','hu').includes('magyarország'), 'hu suggestion'); ok(spell.suggest('beautifull','en').includes('beautiful'), 'en suggestion');
  for (const [w,l,min] of [['magyarország','hu',3],['internationalization','en',4]]) { const p=spell.hyphenate(w,l); ok(p.length >= min && p.join('') === w, `${w} hyphenation`); }
  const sc=spell.spellCheckText('A link https://example.com és a 12345 szám, the.', 'en'); ok(!sc.errors.some(e => /https|12345/.test(e.word)), 'URL/numbers ignored');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'treeai-spell-')); spell.setUserDir(dir); spell.addWord('TreeAIkülönszó','hu'); ok(spell.check('TreeAIkülönszó','hu'), 'addWord'); spell.removeWord('TreeAIkülönszó','hu'); ok(!spell.check('TreeAIkülönszó','hu'), 'removeWord'); fs.rmSync(dir,{recursive:true,force:true});
  t=Date.now(); for(let i=0;i<2000;i++) spell.check('magyarország','hu'); const perf=Date.now()-t; ok(perf<2000, `performance ${perf} ms`); console.log(`OK performance 2000 check (${perf} ms)`);
  console.log(`spell-selftest: minden rendben (${n} ellenőrzés)`);
})().catch(e=>{ console.error('HIBA: '+(e.stack||e)); process.exit(1); });
