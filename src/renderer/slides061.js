/* ==========================================================================
   TreeAI 0.6.1 – TreeSlides 0.6.1 felület
   Videó a dián, szabad pozíciójú elemek (szöveg, kép, videó, alakzat) húzással
   és átméretezéssel, mágneses segédvonalakkal; videó export (WebM); telefonos
   távvezérlő az előadói nézetben; megosztás és közös szerkesztés megjegyzésekkel.
   Klasszikus script, a studios.js után töltődik be – a függvényei globálisak.
   ========================================================================== */
(function () {
  'use strict';
  const SLW = 1280, SLH = 720;
  const MAX_MEDIA = 12 * 1024 * 1024; // a main/studios.js MAX_ASSET_BYTES értéke
  let selId = null;                 // kijelölt szabad elem azonosítója
  let drag = null;                  // folyamatban lévő húzás / átméretezés
  const remote = { on: false, timer: null, info: null };
  const share = { say: '', sayType: '', busy: false, comments: [], users: [], items: [] };
  let shareTimer = null;

  function S() { return (typeof STUDIOS_UI !== 'undefined' && STUDIOS_UI && STUDIOS_UI.s) ? STUDIOS_UI.s : null; }
  function V() { try { return stView('slides'); } catch (_) { return null; } }
  function cur() { const st = S(); if (!st || !st.rec) return null; const d = st.rec.doc || {}; return (d.slides || [])[st.cur] || null; }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  /* ====================== 1. Megjelenítés (videó, alakzat, elemek) ====================== */
  window.stSlideVideoHtml = function (s) {
    const v = s && s.video; if (!v || !v.src) return '';
    const pct = (n, max) => `${(Math.max(0, Math.min(max, Number(n) || 0)) / max * 100).toFixed(3)}%`;
    const attrs = `${v.autoplay !== false ? ' autoplay' : ''}${v.loop ? ' loop' : ''}${v.muted !== false ? ' muted' : ''} playsinline`;
    const poster = v.poster ? ` poster="${esc(v.poster)}"` : '';
    const cap = v.caption ? `<div class="s-video-cap">${esc(v.caption)}</div>` : '';
    return `<div class="s-video" style="left:${pct(90, SLW)};top:${pct(470, SLH)};width:${pct(1100, SLW)};height:${pct(210, SLH)}"><video src="${esc(v.src)}"${poster}${attrs} controls></video>${cap}</div>`;
  };

  window.stSlideShapeSvg = function (kind, color, fill) {
    const c = esc(color || '#2f6b4f'); const f = esc(fill || '#e8f2ec');
    const o = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 200 120" preserveAspectRatio="none">';
    let inner = `<rect x="4" y="6" width="192" height="108" fill="${f}" stroke="${c}" stroke-width="4"/>`;
    if (kind === 'round') inner = `<rect x="4" y="6" width="192" height="108" rx="20" fill="${f}" stroke="${c}" stroke-width="4"/>`;
    else if (kind === 'ellipse') inner = `<ellipse cx="100" cy="60" rx="96" ry="54" fill="${f}" stroke="${c}" stroke-width="4"/>`;
    else if (kind === 'arrow') inner = `<polygon points="4,40 120,40 120,10 196,60 120,110 120,80 4,80" fill="${f}" stroke="${c}" stroke-width="4"/>`;
    else if (kind === 'line') inner = `<line x1="6" y1="60" x2="194" y2="60" stroke="${c}" stroke-width="8" stroke-linecap="round"/>`;
    else if (kind === 'star') inner = `<polygon points="100,4 122,44 166,44 130,70 144,114 100,88 56,114 70,70 34,44 78,44" fill="${f}" stroke="${c}" stroke-width="4"/>`;
    return o + inner + '</svg>';
  };

  window.stSlideElementsHtml = function (s) {
    const els = (s && Array.isArray(s.elements)) ? s.elements : []; if (!els.length) return '';
    const pos = (e) => `left:${(Number(e.x) / SLW * 100).toFixed(3)}%;top:${(Number(e.y) / SLH * 100).toFixed(3)}%;width:${(Number(e.w) / SLW * 100).toFixed(3)}%;height:${(Number(e.h) / SLH * 100).toFixed(3)}%;`;
    return els.map((e) => {
      const st = pos(e);
      if (e.type === 'image') return `<div class="s-el s-el-image" style="${st}">${e.src ? `<img src="${esc(e.src)}" alt="">` : ''}</div>`;
      if (e.type === 'video') return `<div class="s-el s-el-video" style="${st}">${e.src ? `<video src="${esc(e.src)}" autoplay loop muted playsinline controls></video>` : ''}</div>`;
      if (e.type === 'shape') return `<div class="s-el s-el-shape" style="${st}">${window.stSlideShapeSvg(e.shape, e.color, e.fill)}</div>`;
      const align = ['left', 'center', 'right'].includes(e.align) ? e.align : 'left';
      return `<div class="s-el s-el-text" style="${st}text-align:${align};font-size:${Math.round((Number(e.fontSize) || 34) / SLW * 100 * 100) / 100}cqw;${e.bold ? 'font-weight:800;' : ''}">${esc(e.text).replace(/\n/g, '<br>')}</div>`;
    }).join('');
  };

  /* ====================== 2. Vászon-szerkesztés: kijelölés, húzás, átméretezés, mágnes ====================== */
  function canvasBox() { const v = V(); return v ? v.querySelector('#stSlidePreview') : null; }
  function snapOn() { const v = V(); const c = v && v.querySelector('#stSlideSnap'); return !c || c.checked; }

  function removeGuides() {
    const box = canvasBox(); if (!box) return;
    box.querySelectorAll('.st-guide-v, .st-guide-h').forEach((n) => n.remove());
  }
  function showGuides(gv, gh) {
    const box = canvasBox(); if (!box) return;
    const cv = box.querySelector('.trs-canvas'); if (!cv) return;
    removeGuides();
    (gv || []).forEach((x) => { const d = document.createElement('div'); d.className = 'st-guide-v'; d.style.left = `${(x / SLW * 100).toFixed(3)}%`; cv.appendChild(d); });
    (gh || []).forEach((y) => { const d = document.createElement('div'); d.className = 'st-guide-h'; d.style.top = `${(y / SLH * 100).toFixed(3)}%`; cv.appendChild(d); });
  }

  function elToolbar() {
    const b = (act, title, ch) => `<button type="button" class="st-el-tb-btn" data-el-act="${act}" title="${title}">${ch}</button>`;
    return `<div class="st-el-tb">${b('al', 'Bal szélhez igazítás', '⇤')}${b('ac', 'Vízszintesen középre', '↔')}${b('ar', 'Jobb szélhez igazítás', '⇥')}${b('at', 'Felső szélhez', '⤒')}${b('am', 'Függőlegesen középre', '↕')}${b('ab', 'Alsó szélhez', '⤓')}${b('back', 'Hátra (hátrébb a rétegekben)', '▼')}${b('front', 'Előre (előrébb a rétegekben)', '▲')}${b('edit', 'Tartalom szerkesztése', '✎')}${b('del', 'Törlés (Delete)', '✕')}</div>`;
  }

  /* A kijelölő és fogantyú-dobozok rákerülnek az előnézet vásznára. */
  function stElOverlay() {
    const box = canvasBox(); if (!box) return;
    const cv = box.querySelector('.trs-canvas'); if (!cv) return;
    cv.classList.add('st-el-stage');
    cv.querySelectorAll('.st-el-ov').forEach((n) => n.remove());
    const s = cur(); if (!s) return;
    const els = Array.isArray(s.elements) ? s.elements : [];
    if (selId && !els.some((e) => e.id === selId)) selId = null;
    els.forEach((e) => {
      const d = document.createElement('div');
      d.className = 'st-el-ov' + (selId === e.id ? ' sel' : '');
      d.dataset.eid = e.id;
      d.style.cssText = `left:${(e.x / SLW * 100).toFixed(3)}%;top:${(e.y / SLH * 100).toFixed(3)}%;width:${(e.w / SLW * 100).toFixed(3)}%;height:${(e.h / SLH * 100).toFixed(3)}%;`;
      d.innerHTML = (selId === e.id ? elToolbar() : '') + '<span class="st-el-handle" data-handle="se" title="Átméretezés a saroknál"></span>';
      cv.appendChild(d);
    });
  }

  function commitSlide() {
    const st = S(); if (!st || !st.rec) return;
    stMarkDirty('slides');
    renderSlidePreview();          // az előnézet újrarajzolása + kijelölő dobozok
    renderSlideThumbs();           // a kicsinyítés is kövesse
    if (isPanelOpen()) renderPanel();
  }

  function snapAxis(vals, lines, th) {
    // vals: [{p, off}] – a mozgatott doboz három élvonala; lines: [számok]
    let best = null;
    vals.forEach((v) => lines.forEach((L) => {
      const d = L - (v.p + v.off);
      if (Math.abs(d) <= th && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, L };
    }));
    return best;
  }

  function snapRect(el, x, y, w, h) {
    const TH = 8;
    const s = cur() || {};
    const others = (s.elements || []).filter((o) => o.id !== el.id);
    const lx = [0, SLW / 2, SLW]; const ly = [0, SLH / 2, SLH];
    others.forEach((o) => { lx.push(o.x, o.x + o.w / 2, o.x + o.w); ly.push(o.y, o.y + o.h / 2, o.y + o.h); });
    let gv = [], gh = [];
    const bx = snapAxis([{ p: x, off: 0 }, { p: x, off: w / 2 }, { p: x, off: w }], lx, TH);
    if (bx) { x += bx.d; gv = [bx.L]; }
    const by = snapAxis([{ p: y, off: 0 }, { p: y, off: h / 2 }, { p: y, off: h }], ly, TH);
    if (by) { y += by.d; gh = [by.L]; }
    return { x: Math.round(x), y: Math.round(y), gv, gh };
  }

  function snapSize(el, x, y, w, h) {
    const TH = 8;
    const s = cur() || {};
    const others = (s.elements || []).filter((o) => o.id !== el.id);
    const lx = [SLW / 2, SLW]; const ly = [SLH / 2, SLH];
    others.forEach((o) => { lx.push(o.x, o.x + o.w / 2, o.x + o.w); ly.push(o.y, o.y + o.h / 2, o.y + o.h); });
    let gv = [], gh = [];
    const bx = snapAxis([{ p: x, off: w }], lx, TH);
    if (bx) { w = Math.round(w + bx.d); gv = [bx.L]; }
    const by = snapAxis([{ p: y, off: h }], ly, TH);
    if (by) { h = Math.round(h + by.d); gh = [by.L]; }
    return { w: Math.max(40, w), h: Math.max(30, h), gv, gh };
  }

  function onDown(e) {
    if (!e.target || !e.target.closest) return;
    const ov = e.target.closest('#stSlidePreview .st-el-ov'); if (!ov) return;
    if (e.target.closest('.st-el-tb')) return; // az eszköztár gombjai külön kezelődnek
    const s = cur(); if (!s) return;
    const id = ov.dataset.eid; const el = (s.elements || []).find((x) => x.id === id); if (!el) return;
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const cv = ov.parentElement; const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    if (selId !== id) { selId = id; stElOverlay(); }
    drag = {
      el, mode: e.target.closest('.st-el-handle') ? 'resize' : 'move',
      x0: e.clientX, y0: e.clientY, ox: el.x, oy: el.y, ow: el.w, oh: el.h,
      sx: SLW / r.width, sy: SLH / r.height, moved: false
    };
  }

  function onMove(e) {
    if (!drag) return;
    e.preventDefault();
    const d = drag; const dx = (e.clientX - d.x0) * d.sx, dy = (e.clientY - d.y0) * d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 1) d.moved = true;
    const el = d.el;
    if (d.mode === 'move') {
      let nx = Math.max(-200, Math.min(SLW - 20, Math.round(d.ox + dx)));
      let ny = Math.max(-200, Math.min(SLH - 20, Math.round(d.oy + dy)));
      let gv = [], gh = [];
      if (snapOn()) { const r = snapRect(el, nx, ny, el.w, el.h); nx = r.x; ny = r.y; gv = r.gv; gh = r.gh; }
      el.x = nx; el.y = ny;
      stElOverlay(); showGuides(gv, gh);
    } else {
      let nw = Math.max(40, Math.round(d.ow + dx)), nh = Math.max(30, Math.round(d.oh + dy));
      let gv = [], gh = [];
      if (snapOn()) { const r = snapSize(el, el.x, el.y, nw, nh); nw = r.w; nh = r.h; gv = r.gv; gh = r.gh; }
      el.w = Math.min(SLW - el.x, nw); el.h = Math.min(SLH - el.y, nh);
      stElOverlay(); showGuides(gv, gh);
    }
  }

  function onUp() {
    if (!drag) return;
    const moved = drag.moved; drag = null;
    removeGuides();
    if (moved) commitSlide();
  }

  async function elAction(act, btn) {
    const s = cur(); if (!s) return;
    const els = Array.isArray(s.elements) ? s.elements : [];
    const i = els.findIndex((x) => x.id === selId); const el = els[i];
    if (!el) return;
    if (act === 'al') el.x = 0;
    else if (act === 'ac') el.x = Math.round((SLW - el.w) / 2);
    else if (act === 'ar') el.x = SLW - el.w;
    else if (act === 'at') el.y = 0;
    else if (act === 'am') el.y = Math.round((SLH - el.h) / 2);
    else if (act === 'ab') el.y = SLH - el.h;
    else if (act === 'front') { els.splice(i, 1); els.push(el); }
    else if (act === 'back') { els.splice(i, 1); els.unshift(el); }
    else if (act === 'del') { els.splice(i, 1); selId = null; toast('Az elem törölve a diáról.', 'ok'); }
    else if (act === 'edit') { await editElement(el); return; }
    else return;
    commitSlide();
  }

  async function editElement(el) {
    if (el.type === 'text') {
      const t = await promptDialog({ title: 'Szöveg szerkesztése', label: 'A szöveg (több sor is lehet)', value: el.text || '', multiline: true, confirmLabel: 'Mentés' });
      if (t == null) return;
      el.text = String(t);
      commitSlide(); return;
    }
    if (el.type === 'shape') {
      const t = await promptDialog({ title: 'Alakzat', label: 'Milyen alakzat legyen? (téglalap, lekerekített, ellipszis, nyíl, vonal, csillag)', value: el.shape || 'rect', confirmLabel: 'Mentés' });
      if (!t) return;
      el.shape = shapeOf(t); commitSlide(); return;
    }
    // kép vagy videó: csere fájlból
    const inp = document.getElementById('stSlElFile'); if (!inp) return;
    inp.dataset.replace = el.id; inp.dataset.want = el.type; inp.value = ''; inp.click();
  }

  function shapeOf(text) {
    const map = { 'téglalap': 'rect', 'teglalap': 'rect', 'rect': 'rect', 'lekerekített': 'round', 'round': 'round', 'ellipszis': 'ellipse', 'ellipse': 'ellipse', 'kör': 'ellipse', 'kor': 'ellipse', 'nyíl': 'arrow', 'nyil': 'arrow', 'arrow': 'arrow', 'vonal': 'line', 'line': 'line', 'csillag': 'star', 'star': 'star' };
    return map[String(text || '').trim().toLowerCase()] || 'rect';
  }

  /* ====================== 3. Beszúrás: videó és szabad elemek ====================== */
  function readFileAsDataUrl(f) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result || ''));
      fr.onerror = () => rej(new Error('A fájl beolvasása nem sikerült.'));
      fr.readAsDataURL(f);
    });
  }

  async function addVideo() {
    const s = cur(); if (!s) return;
    const useUrl = await confirmDialog({ title: 'Videó beszúrása', message: 'Van internetes hivatkozásod (URL) a videóhoz? Ha nem, a gépedről választhatsz videófájlt (MP4, WebM, OGG, MOV – legfeljebb 12 MB).', confirmLabel: 'Igen, URL', cancelLabel: 'Nem, fájl' });
    if (useUrl) {
      const url = await promptDialog({ title: 'Videó hivatkozása', label: 'A videó URL-je (https://…)', placeholder: 'https://pelda.hu/video.mp4', confirmLabel: 'Beszúrás' });
      if (!url) return;
      const u = String(url).trim();
      if (!/^https?:\/\//i.test(u)) { toast('A videó hivatkozása http:// vagy https:// címmel kezdődjön.', 'error'); return; }
      s.video = { src: u, poster: (s.video && s.video.poster) || '', caption: (s.video && s.video.caption) || '', autoplay: true, loop: false, muted: true };
      commitSlide(); toast('A videó a diára került.', 'ok');
    } else {
      const inp = document.getElementById('stSlVideoFile'); if (!inp) return;
      inp.value = ''; inp.click();
    }
  }

  async function addElement() {
    const s = cur(); if (!s) return;
    const kind = await promptDialog({ title: 'Elem hozzáadása', label: 'Milyen elemet szeretnél? Írd be: szöveg, kép, alakzat vagy videó', value: 'szöveg', confirmLabel: 'Tovább' });
    if (!kind) return;
    const k = String(kind).trim().toLowerCase();
    const id = 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    if (k.startsWith('szöveg') || k === 'text' || k === 'szoveg') {
      const text = await promptDialog({ title: 'Szöveg az elemben', label: 'A szöveg (több sor is lehet)', multiline: true, confirmLabel: 'Beszúrás' });
      if (text == null || !String(text).trim()) return;
      s.elements = Array.isArray(s.elements) ? s.elements : [];
      s.elements.push({ id, type: 'text', x: 340, y: 300, w: 600, h: 120, text: String(text).trim(), fontSize: 40, bold: false, align: 'left' });
    } else if (k.startsWith('kép') || k === 'kep' || k === 'image') {
      const inp = document.getElementById('stSlElFile'); if (!inp) return;
      delete inp.dataset.replace; inp.dataset.want = 'image'; inp.value = ''; inp.click(); return;
    } else if (k.startsWith('videó') || k === 'video' || k === 'vid') {
      const inp = document.getElementById('stSlElFile'); if (!inp) return;
      delete inp.dataset.replace; inp.dataset.want = 'video'; inp.value = ''; inp.click(); return;
    } else if (k.startsWith('alakzat') || k === 'shape') {
      const sh = await promptDialog({ title: 'Alakzat', label: 'Milyen alakzat legyen? (téglalap, lekerekített, ellipszis, nyíl, vonal, csillag)', value: 'téglalap', confirmLabel: 'Beszúrás' });
      if (!sh) return;
      s.elements = Array.isArray(s.elements) ? s.elements : [];
      s.elements.push({ id, type: 'shape', x: 490, y: 250, w: 300, h: 180, shape: shapeOf(sh), color: '#2f6b4f', fill: '#e8f2ec' });
    } else { toast('Válassz: szöveg, kép, alakzat vagy videó.', 'error'); return; }
    selId = id; commitSlide();
    toast('Az elem a diára került – húzd a helyére az előnézetben, a sarkánál méretezheted.', 'ok');
  }

  async function onMediaPicked(input) {
    const f = input.files && input.files[0]; if (!f) return;
    if (f.size > MAX_MEDIA) { toast(`A fájl túl nagy (${(f.size / 1048576).toFixed(1)} MB). Legfeljebb 12 MB lehet, hogy a diasorba beágyazható legyen.`, 'error'); input.value = ''; return; }
    let dataUrl = '';
    try { dataUrl = await readFileAsDataUrl(f); } catch (err) { toast(err.message || 'A fájl beolvasása nem sikerült.', 'error'); return; }
    const s = cur(); if (!s) return;
    if (input.id === 'stSlVideoFile') {
      s.video = { src: dataUrl, poster: '', caption: '', autoplay: true, loop: false, muted: true };
      commitSlide(); toast('A videó a diára került.', 'ok');
      return;
    }
    const isVideo = f.type ? f.type.indexOf('video/') === 0 : /\.(mp4|webm|ogg|mov|m4v)$/i.test(f.name || '');
    const type = isVideo ? 'video' : 'image';
    const rep = input.dataset.replace;
    if (rep) {
      const el = (s.elements || []).find((x) => x.id === rep);
      delete input.dataset.replace;
      if (el) { el.src = dataUrl; el.type = type; commitSlide(); toast('Az elem tartalma kicserélve.', 'ok'); return; }
    }
    if (input.dataset.want && input.dataset.want !== type) { toast(input.dataset.want === 'video' ? 'Videófájlt válassz (MP4, WebM…).' : 'Képfájlt válassz (PNG, JPG, GIF, SVG…).', 'error'); return; }
    s.elements = Array.isArray(s.elements) ? s.elements : [];
    const id = 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    s.elements.push(type === 'video'
      ? { id, type: 'video', x: 340, y: 200, w: 600, h: 340, src: dataUrl }
      : { id, type: 'image', x: 340, y: 200, w: 600, h: 340, src: dataUrl });
    selId = id; commitSlide(); toast('Az elem a diára került.', 'ok');
  }

  /* ====================== 4. Oldalsó panel: elemek, távvezérlő, megosztás ====================== */
  function isPanelOpen() { const v = V(); const p = v && v.querySelector('#stSlidePanel061'); return !!(p && !p.hidden); }

  function openPanel(which) {
    const v = V(); const p = v && v.querySelector('#stSlidePanel061'); if (!p) return;
    p.hidden = false;
    renderPanel();
    if (which) setTimeout(() => { const t = p.querySelector('[data-sl-sec="' + which + '"]'); if (t && t.scrollIntoView) t.scrollIntoView({ block: 'start' }); }, 0);
  }

  function esc2(s) { return esc(String(s == null ? '' : s)); }

  function renderPanel() {
    const v = V(); const body = v && v.querySelector('#stSlidePanel061Body'); if (!body) return;
    const st = S(); if (!st || !st.rec) { body.innerHTML = ''; return; }
    const d = st.rec.doc || {}; const s = cur() || {}; const els = Array.isArray(s.elements) ? s.elements : [];
    const elRow = (e, i) => {
      const label = e.type === 'text' ? ('Szöveg: ' + String(e.text || '').slice(0, 34)) : e.type === 'image' ? 'Kép' : e.type === 'video' ? 'Videó' : ('Alakzat (' + (e.shape || 'rect') + ')');
      return `<div class="st-el-row${selId === e.id ? ' sel' : ''}"><button type="button" class="st-el-pick" data-sl-act="el-pick" data-id="${esc(e.id)}">${esc(label)}</button><button type="button" class="st-el-x" data-sl-act="el-del" data-id="${esc(e.id)}" title="Törlés">✕</button></div>`;
    };
    const code = shareGetCode();
    const cmts = (d.comments || []).map((c) => `<div class="st-cmt"><div class="st-cmt-head"><b>${esc2(c.author || 'Ismeretlen')}</b><span>${c.at ? new Date(Number(c.at)).toLocaleString('hu-HU') : ''}</span></div><div class="st-cmt-text">${esc2(c.text || '')}</div></div>`).join('');
    const shCmts = (share.comments || []).map((c) => `<div class="st-cmt"><div class="st-cmt-head"><b>${esc2(c.author || 'Ismeretlen')}</b><span>${c.at ? new Date(Number(c.at)).toLocaleString('hu-HU') : ''}</span><button type="button" class="st-el-x" data-sl-share="cmt-del" data-id="${esc(c.id)}" title="Megjegyzés törlése">✕</button></div><div class="st-cmt-text">${esc2(c.text || '')}</div></div>`).join('');
    const users = (share.users || []).map((u) => `<span class="st-user" title="${esc2(u.kind || '')}">● ${esc2(u.name || 'TreeAI-felhasználó')}</span>`).join(' ');
    const items = (share.items || []).map((it) => `<div class="st-sh-item"><span>${esc2(it.title || it.id || 'Diasor')}${it.author ? ' – ' + esc2(it.author) : ''}${it.updatedAt ? ' · ' + new Date(Number(it.updatedAt)).toLocaleString('hu-HU') : ''}</span><button type="button" class="btn btn-soft btn-sm" data-sl-share="take" data-id="${esc(it.id)}">Átvétel</button></div>`).join('');
    const rinfo = remote.info ? remoteUrlHtml(remote.info) : '';
    body.innerHTML = `
      <div class="st-sec" data-sl-sec="elements">
        <div class="st-sec-h">${I('layers', 14)} Szabad elemek a dián (${els.length})</div>
        <div class="st-el-list">${els.length ? els.map(elRow).join('') : '<div class="st-dim">Ezen a dián még nincs szabad elem. Az „Elem” gombbal adhatsz hozzá szöveget, képet, alakzatot vagy videót – utána az előnézetben húzhatod, a sarkánál méretezheted, a mágneses vonalak a dia közepéhez és egymáshoz igazítják.</div>'}</div>
        <div class="st-sec-btns"><button type="button" class="btn btn-soft btn-sm" data-sl-act="el-add">${I('plus', 13)} Elem</button><button type="button" class="btn btn-soft btn-sm" data-sl-act="video">${I('play', 13)} Videó</button></div>
      </div>
      <div class="st-sec" data-sl-sec="remote">
        <div class="st-sec-h">${I('smartphone', 14)} Telefonos távvezérlő</div>
        <div class="st-dim">Indítsd el a lejátszást, utána kapcsold be a távvezérlőt. A telefon ugyanabban a Wi-Fi-hálózatban nyissa meg a címet (vagy olvassa be a QR-kódot): léptetheti a diákat, látja a következő diát és a jegyzeteket.</div>
        <div class="st-sec-btns"><button type="button" class="btn btn-soft btn-sm${remote.on ? ' active' : ''}" data-sl-act="remote">${I('smartphone', 13)} ${remote.on ? 'Távvezérlő kikapcsolása' : 'Távvezérlő bekapcsolása'}</button></div>
        <div id="stSlRemoteBox" class="st-remote-box">${rinfo}</div>
      </div>
      <div class="st-sec" data-sl-sec="share">
        <div class="st-sec-h">${I('users', 14)} Megosztás és közös szerkesztés</div>
        <div class="st-dim">Aki ugyanazzal a kóddal csatlakozik, látja és szerkesztheti a diasort, megjegyzéseket fűzhet hozzá. A kód titkosított csatornán működik, a diasor csak a szoba tagjainak látszik.</div>
        <div class="st-sh-row"><input type="text" id="stSlShareCode" class="st-sh-code" placeholder="Megosztási kód" value="${esc(code)}" spellcheck="false" autocomplete="off"><button type="button" class="btn btn-soft btn-sm" data-sl-share="copy">${I('copy', 13)} Másolás</button></div>
        <div class="st-sec-btns">
          <button type="button" class="btn btn-primary btn-sm" data-sl-share="create">${I('plus', 13)} Új megosztás</button>
          <button type="button" class="btn btn-soft btn-sm" data-sl-share="join">Csatlakozás</button>
          <button type="button" class="btn btn-soft btn-sm" data-sl-share="push">${I('upload', 13)} Feltöltés</button>
          <button type="button" class="btn btn-soft btn-sm" data-sl-share="pull">${I('refresh', 13)} Frissítés</button>
          <button type="button" class="btn btn-ghost btn-sm" data-sl-share="leave">Kilépés</button>
        </div>
        <div class="st-sh-say ${share.sayType === 'error' ? 'err' : 'ok'}" id="stSlShareInfo">${esc(share.say || '')}</div>
        <div class="st-sh-users" id="stSlShareUsers">${users ? 'Jelen vannak: ' + users : ''}</div>
        <div class="st-sh-list" id="stSlShareList">${items}</div>
        <div class="st-sec-sub">${I('note', 13)} Megjegyzések</div>
        <div class="st-cmt-list">${cmts || '<div class="st-dim">Ehhez a diasorhoz még nincs megjegyzés.</div>'}</div>
        <div class="st-sh-row"><input type="text" id="stSlCmtText" class="st-sh-code" placeholder="Új megjegyzés a diáshoz…" autocomplete="off"><button type="button" class="btn btn-soft btn-sm" data-sl-share="cmt-add">Küldés</button></div>
        <div class="st-cmt-list" id="stSlShareCmt">${shCmts}</div>
      </div>
      <div class="st-sec" data-sl-sec="video">
        <div class="st-sec-h">${I('download', 14)} Videó export</div>
        <div class="st-dim">A teljes diasor lejátszva, WebM videóként (1280×720). Minden dia a megadott ideig látszik, a lejátszás animációk nélkül, de a diák tartalmával és szabad elemeivel.</div>
        <div class="st-sec-btns"><button type="button" class="btn btn-soft btn-sm" data-sl-act="video-export">${I('download', 13)} Videó készítése (WebM)</button></div>
      </div>`;
  }

  function remoteUrlHtml(info) {
    const urls = (info && (info.urls && info.urls.length ? info.urls : (info.url ? [info.url] : []))) || [];
    const primary = urls[0] || (info && info.local) || '';
    if (!primary) return '';
    const qr = (typeof slQrSvg === 'function') ? slQrSvg(primary, 150) : '';
    return `<div class="st-remote-qr">${qr}</div><div class="st-remote-url">${urls.map((u) => `<div><code>${esc(u)}</code></div>`).join('')}${info.local ? `<div class="st-dim">Ezen a gépen: <code>${esc(info.local)}</code></div>` : ''}</div>`;
  }

  async function panelAction(act, btn) {
    const st = S(); if (!st || !st.rec) return;
    if (act === 'el-add') { await addElement(); renderPanel(); return; }
    if (act === 'video') { await addVideo(); renderPanel(); return; }
    if (act === 'video-export') { await exportVideo(btn); return; }
    if (act === 'remote') { await remoteToggle(btn); renderPanel(); return; }
    if (act === 'el-pick') { selId = btn.dataset.id; renderSlidePreview(); renderPanel(); return; }
    if (act === 'el-del') {
      const s = cur(); if (!s) return;
      const id = btn.dataset.id; const i = (s.elements || []).findIndex((x) => x.id === id);
      if (i >= 0) { s.elements.splice(i, 1); if (selId === id) selId = null; commitSlide(); }
      return;
    }
  }

  /* ====================== 5. Videó export (WebM) ====================== */
  function collectSlideCss() {
    let out = '';
    try {
      for (const sh of Array.from(document.styleSheets || [])) {
        let rules = null; try { rules = sh.cssRules; } catch (_) { continue; }
        if (!rules) continue;
        for (const r of Array.from(rules)) {
          const txt = r.cssText || '';
          if (/\.trs-canvas|\.stc-|\.s-[a-z]|\.st-el-ov|\.trs-player/.test(txt)) out += txt + '\n';
        }
      }
    } catch (_) { /* ignore */ }
    return out;
  }

  function svgForSlide(s, theme, i, total, css) {
    const html = stCanvasHtml(s, theme, i, total);
    const doc = `<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><style>:root{--bg:#fff;--fg:#1d2a22;--accent:#2f6b4f;--line:#d9e2dc;--muted:#6b7a71;}html,body{margin:0;padding:0;background:transparent;}${css}</style></head><body><div style="width:1280px;height:720px;overflow:hidden">${html}</div></body></html>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><foreignObject x="0" y="0" width="1280" height="720">${doc.replace(/^<!DOCTYPE html>/, '')}</foreignObject></svg>`;
    return svg;
  }

  function loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('A kép betöltése nem sikerült.'));
      img.src = src;
    });
  }

  async function svgToImage(svg, w, h) {
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    const img = await loadImage(url);
    return img;
  }

  /* Ha a böngésző a foreignObject-es SVG-t nem engedi vászonra rajzolni (biztonsági korlát),
     tartalék: a diát közvetlenül a vászonra rajzoljuk. */
  async function foreignObjectWorks(css) {
    try {
      const cv = document.createElement('canvas'); cv.width = 64; cv.height = 36;
      const ctx = cv.getContext('2d');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="36"><foreignObject x="0" y="0" width="64" height="36"><div xmlns="http://www.w3.org/1999/xhtml" style="width:64px;height:36px;background:#2f6b4f"></div></foreignObject></svg>`;
      const img = await svgToImage(svg, 64, 36);
      ctx.drawImage(img, 0, 0, 64, 36);
      ctx.getImageData(0, 0, 1, 1);
      return true;
    } catch (_) { return false; }
  }

  async function drawSlideFallback(ctx, s, theme, i, total) {
    const t = theme || stTheme('forest');
    const bg = (s && s.bg) ? s.bg : (t.bg || '#ffffff');
    const fg = t.fg || '#1d2a22';
    const font = t.font || '"Segoe UI", Arial, sans-serif';
    const titleFont = t.titleFont || font;
    ctx.save();
    ctx.fillStyle = bg; ctx.fillRect(0, 0, SLW, SLH);
    const g = ctx.createLinearGradient(0, 0, SLW, 0); g.addColorStop(0, t.accent || '#2f6b4f'); g.addColorStop(1, t.accent2 || '#8fc7a6');
    ctx.fillStyle = g; ctx.fillRect(0, 0, SLW, 12);
    const pad = 76; const maxW = SLW - pad * 2;
    const wrap = (text, w, size, weight, fam) => {
      ctx.font = `${weight || '400'} ${size}px ${fam || font}`;
      const out = [];
      String(text == null ? '' : text).split('\n').forEach((par) => {
        let line = '';
        par.split(/\s+/).forEach((wd) => {
          const tr = line ? line + ' ' + wd : wd;
          if (ctx.measureText(tr).width > w && line) { out.push(line); line = wd; } else line = tr;
        });
        out.push(line);
      });
      return out;
    };
    const text = (str, x, y, w, size, weight, color, fam) => {
      const lines = wrap(str, w, size, weight, fam);
      ctx.fillStyle = color || fg; ctx.textBaseline = 'top';
      let cy = y;
      lines.forEach((ln) => { ctx.fillText(ln, x, cy); cy += size * 1.26; });
      return cy;
    };
    const imgAt = async (src, x, y, w, h) => {
      if (!src) return;
      try { const im = await loadImage(src); const r = Math.min(w / im.width, h / im.height); const dw = im.width * r, dh = im.height * r; ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); } catch (_) { /* ignore */ }
    };
    const bullets = (arr, x, y, w, size) => {
      let cy = y;
      (arr || []).filter((b) => String(b || '').trim()).forEach((b) => {
        ctx.fillStyle = t.accent || '#2f6b4f'; ctx.beginPath(); ctx.arc(x + size * 0.32, cy + size * 0.62, Math.max(4, size * 0.14), 0, Math.PI * 2); ctx.fill();
        cy = text(String(b), x + size * 0.9, cy, w - size * 0.9, size, '400', fg) + size * 0.35;
      });
      return cy;
    };
    const layout = s.layout || 'bullets';
    let y = 66;
    if (layout === 'title' || layout === 'section') {
      const big = 82; const lines = wrap(s.title || '', maxW, big, '800', titleFont);
      let cy = 250 - Math.max(0, lines.length - 2) * 40;
      ctx.font = `800 ${big}px ${titleFont}`; ctx.textBaseline = 'top'; ctx.fillStyle = layout === 'section' ? (t.accent || '#2f6b4f') : fg;
      lines.forEach((ln) => { const w = ctx.measureText(ln).width; ctx.fillText(ln, (SLW - w) / 2, cy); cy += big * 1.2; });
      if (s.subtitle) { ctx.font = `400 34px ${font}`; ctx.fillStyle = fg; const sl = wrap(s.subtitle, maxW, 34, '400', font); sl.forEach((ln) => { const w = ctx.measureText(ln).width; ctx.fillText(ln, (SLW - w) / 2, cy + 14); cy += 44; }); }
    } else {
      if (s.title) y = text(s.title, pad, y, maxW, 52, '800', fg, titleFont) + 26;
      if (layout === 'bullets') bullets(s.bullets, pad, y, maxW, 34);
      else if (layout === 'quote') { const q = (s.quote && s.quote.text) || s.subtitle || ''; const cy = text('„' + q + '”', pad + 20, y + 20, maxW - 40, 44, 'italic', fg, titleFont); if (s.quote && s.quote.by) text('– ' + s.quote.by, pad + 20, cy + 16, maxW, 30, '400', t.muted || fg); }
      else if (layout === 'code') { ctx.fillStyle = '#1e2622'; ctx.fillRect(pad, y, maxW, SLH - y - 80); text((s.code && s.code.text) || '', pad + 24, y + 20, maxW - 48, 26, '400', '#d8efe0', '"Consolas", "Courier New", monospace'); }
      else if (layout === 'image') { await imgAt((s.image && s.image.src) || '', pad, y, maxW, SLH - y - 110); if (s.image && s.image.caption) text(s.image.caption, pad, SLH - 92, maxW, 24, '400', t.muted || fg); }
      else if (layout === 'two-col') {
        const colW = (maxW - 40) / 2;
        bullets((s.left && s.left.bullets) || [], pad, y, colW, 30);
        bullets((s.right && s.right.bullets) || [], pad + colW + 40, y, colW, 30);
      } else if (layout === 'table') {
        const rows = (s.table && s.table.rows) || [];
        const n = Math.max(1, rows.length); const rh = Math.min(56, (SLH - y - 90) / n); const cols = Math.max(1, ...rows.map((r) => r.length)); const cw = maxW / cols;
        rows.forEach((r, ri) => {
          ctx.fillStyle = ri === 0 ? (t.accent || '#2f6b4f') : (ri % 2 ? 'rgba(0,0,0,0.04)' : 'rgba(0,0,0,0.01)');
          ctx.fillRect(pad, y + ri * rh, maxW, rh);
          r.forEach((c, ci) => text(String(c == null ? '' : c), pad + ci * cw + 12, y + ri * rh + rh * 0.26, cw - 24, Math.min(24, rh * 0.5), ri === 0 ? '700' : '400', ri === 0 ? '#ffffff' : fg));
        });
      } else if (layout === 'chart') {
        const ch = s.chart || {}; const vals = (ch.values || []).map((v) => Number(v) || 0); const labels = ch.labels || [];
        const bx = pad + 10, by = y + 20, bw = maxW - 20, bh = SLH - by - 120;
        const mx = Math.max(1, ...vals.map((v) => Math.abs(v)));
        if (ch.type === 'pie') {
          const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1; let a0 = -Math.PI / 2; const cx = SLW / 2, cy = by + bh / 2, R = Math.min(bh, bw) / 2 - 10;
          const cols = ['#2f6b4f', '#8fc7a6', '#e0a33b', '#5b7fd6', '#d6604d', '#8c6bb1', '#4daf8a'];
          vals.forEach((v, k) => { const a1 = a0 + Math.max(0, v) / total * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a0, a1); ctx.closePath(); ctx.fillStyle = cols[k % cols.length]; ctx.fill(); a0 = a1; });
        } else if (ch.type === 'line') {
          ctx.strokeStyle = t.accent || '#2f6b4f'; ctx.lineWidth = 6; ctx.beginPath();
          vals.forEach((v, k) => { const x = bx + (vals.length > 1 ? k / (vals.length - 1) * bw : bw / 2); const yy = by + bh - (Math.abs(v) / mx) * bh; if (k === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy); });
          ctx.stroke();
          vals.forEach((v, k) => { const x = bx + (vals.length > 1 ? k / (vals.length - 1) * bw : bw / 2); const yy = by + bh - (Math.abs(v) / mx) * bh; ctx.beginPath(); ctx.arc(x, yy, 8, 0, Math.PI * 2); ctx.fillStyle = t.accent || '#2f6b4f'; ctx.fill(); });
        } else {
          const bwid = bw / Math.max(1, vals.length) * 0.6;
          vals.forEach((v, k) => { const x = bx + (k + 0.2) * (bw / Math.max(1, vals.length)); const hh = (Math.abs(v) / mx) * bh; ctx.fillStyle = t.accent || '#2f6b4f'; ctx.fillRect(x, by + bh - hh, bwid, hh); });
        }
        ctx.fillStyle = fg; ctx.font = `400 22px ${font}`; ctx.textAlign = 'center';
        labels.forEach((lb, k) => { const x = bx + (k + 0.5) * (bw / Math.max(1, labels.length)); ctx.fillText(String(lb), x, by + bh + 12); });
        ctx.textAlign = 'left';
        if (ch.title) text(ch.title, pad, y - 4, maxW, 30, '700', fg);
      }
    }
    // videó a dián: a lejátszó keretében az első képkockát (ha betölthető), különben jelölőt rajzolunk
    if (s.video && s.video.src) {
      const vx = 90, vy = 470, vw = 1100, vh = 210;
      ctx.fillStyle = '#000'; ctx.fillRect(vx, vy, vw, vh);
      let drawn = false;
      try { if (/^data:video\//.test(s.video.src)) { const v = document.createElement('video'); v.muted = true; v.src = s.video.src; await new Promise((res) => { v.onloadeddata = res; v.onerror = res; setTimeout(res, 1500); }); try { ctx.drawImage(v, vx, vy, vw, vh); drawn = true; } catch (_) { drawn = false; } } } catch (_) { /* ignore */ }
      if (!drawn) { ctx.fillStyle = '#ffffff'; ctx.font = `700 44px ${font}`; ctx.textAlign = 'center'; ctx.fillText('▶  videó', SLW / 2, vy + vh / 2 - 22); ctx.textAlign = 'left'; }
      if (s.video.caption) { ctx.fillStyle = fg; ctx.font = `400 20px ${font}`; ctx.textAlign = 'center'; ctx.fillText(String(s.video.caption), SLW / 2, vy + vh + 8); ctx.textAlign = 'left'; }
    }
    // szabad elemek
    for (const e of (s.elements || [])) {
      const x = Number(e.x) || 0, yy = Number(e.y) || 0, w = Number(e.w) || 0, h = Number(e.h) || 0;
      if (e.type === 'text') {
        const size = Number(e.fontSize) || 34;
        const lines = wrap(e.text || '', w, size, e.bold ? '800' : '400', font);
        ctx.font = `${e.bold ? '800' : '400'} ${size}px ${font}`; ctx.fillStyle = fg; ctx.textBaseline = 'top';
        lines.forEach((ln, k) => {
          const lw = ctx.measureText(ln).width;
          const lx = e.align === 'center' ? x + (w - lw) / 2 : e.align === 'right' ? x + w - lw : x;
          ctx.fillText(ln, lx, yy + k * size * 1.25);
        });
      } else if (e.type === 'image') { await imgAt(e.src, x, yy, w, h); }
      else if (e.type === 'video') { ctx.fillStyle = '#000'; ctx.fillRect(x, yy, w, h); ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.max(18, h * 0.18)}px ${font}`; ctx.textAlign = 'center'; ctx.fillText('▶', x + w / 2, yy + h / 2 - h * 0.1); ctx.textAlign = 'left'; }
      else if (e.type === 'shape') {
        const c = e.color || '#2f6b4f', f = e.fill || '#e8f2ec';
        ctx.lineWidth = Math.max(3, Math.min(w, h) * 0.03); ctx.strokeStyle = c; ctx.fillStyle = f;
        if (e.shape === 'ellipse') { ctx.beginPath(); ctx.ellipse(x + w / 2, yy + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
        else if (e.shape === 'line') { ctx.beginPath(); ctx.moveTo(x, yy + h / 2); ctx.lineTo(x + w, yy + h / 2); ctx.stroke(); }
        else if (e.shape === 'arrow') { const hh = h * 0.3; ctx.beginPath(); ctx.moveTo(x, yy + h / 2 - hh); ctx.lineTo(x + w * 0.62, yy + h / 2 - hh); ctx.lineTo(x + w * 0.62, yy); ctx.lineTo(x + w, yy + h / 2); ctx.lineTo(x + w * 0.62, yy + h); ctx.lineTo(x + w * 0.62, yy + h / 2 + hh); ctx.lineTo(x, yy + h / 2 + hh); ctx.closePath(); ctx.fill(); ctx.stroke(); }
        else if (e.shape === 'star') { const cx = x + w / 2, cy = yy + h / 2, R = Math.min(w, h) / 2; ctx.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? R * 0.45 : R; const a = -Math.PI / 2 + k * Math.PI / 5; ctx[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.stroke(); }
        else if (e.shape === 'round') { const r = Math.min(w, h) * 0.16; ctx.beginPath(); ctx.moveTo(x + r, yy); ctx.arcTo(x + w, yy, x + w, yy + h, r); ctx.arcTo(x + w, yy + h, x, yy + h, r); ctx.arcTo(x, yy + h, x, yy, r); ctx.arcTo(x, yy, x + w, yy, r); ctx.closePath(); ctx.fill(); ctx.stroke(); }
        else { ctx.fillRect(x, yy, w, h); ctx.strokeRect(x, yy, w, h); }
      }
    }
    ctx.fillStyle = t.muted || fg; ctx.font = `400 22px ${font}`; ctx.textAlign = 'right';
    ctx.fillText(`${i + 1} / ${total}`, SLW - 40, SLH - 46);
    ctx.restore();
  }

  async function exportVideo(btn) {
    const st = S(); if (!st || !st.rec) return;
    const slides = (st.rec.doc || {}).slides || []; if (!slides.length) return;
    if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) { toast('A videó export ebben a környezetben nem elérhető (a MediaRecorder nem támogatott).', 'error'); return; }
    const secStr = await promptDialog({ title: 'Videó export', label: 'Hány másodperc legyen minden dia? (1–30)', value: '4', confirmLabel: 'Exportálás' });
    if (secStr == null) return;
    const sec = Math.max(1, Math.min(30, Number(String(secStr).replace(',', '.')) || 4));
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch (_) { return false; } }) || '';
    if (!mime) { toast('A böngészőmotor nem támogatja a WebM videó rögzítését.', 'error'); return; }
    const oldHtml = btn ? btn.innerHTML : ''; const oldDis = btn ? btn.disabled : false;
    if (btn) { btn.disabled = true; btn.textContent = 'Videó készül…'; }
    try {
      const cv = document.createElement('canvas'); cv.width = SLW; cv.height = SLH;
      const ctx = cv.getContext('2d');
      const stream = cv.captureStream(30);
      const track = stream.getVideoTracks()[0];
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4000000 });
      const chunks = []; rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      const finished = new Promise((resolve) => { rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' })); });
      const theme = stDeckTheme(st.rec.doc);
      const css = collectSlideCss();
      const useSvg = await foreignObjectWorks(css);
      rec.start(250);
      for (let i = 0; i < slides.length; i++) {
        if (btn) btn.textContent = `Videó készül… ${i + 1}/${slides.length}`;
        let img = null;
        if (useSvg) {
          try { img = await svgToImage(svgForSlide(slides[i], theme, i, slides.length, css), SLW, SLH); } catch (_) { img = null; }
        }
        const until = performance.now() + sec * 1000;
        // első képkocka
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, SLW, SLH);
        if (img) ctx.drawImage(img, 0, 0, SLW, SLH); else await drawSlideFallback(ctx, slides[i], theme, i, slides.length);
        if (track && track.requestFrame) track.requestFrame();
        while (performance.now() < until) {
          await sleep(33);
          if (img) { ctx.drawImage(img, 0, 0, SLW, SLH); } else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, SLW, SLH); await drawSlideFallback(ctx, slides[i], theme, i, slides.length); }
          if (track && track.requestFrame) track.requestFrame();
        }
      }
      rec.stop();
      const blob = await finished;
      if (!blob || !blob.size) throw new Error('A videó üres lett – a rögzítés nem sikerült.');
      const dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result || '')); fr.onerror = () => rej(new Error('A videó beolvasása nem sikerült.')); fr.readAsDataURL(blob); });
      const safe = String((st.rec.doc && st.rec.doc.title) || 'diasor').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'diasor';
      const r = await inv('studios:saveBinary', { name: `${safe}.webm`, dataUrl });
      if (!r || !r.ok) throw new Error((r && r.error) || 'A videó mentése nem sikerült.');
      if (r.canceled) toast('A videó mentése megszakítva.', '');
      else toast(`A videó elkészült (${slides.length} dia, ${Math.round(blob.size / 1024)} KB): ${r.savedPath}`, 'ok');
    } catch (err) {
      toast('A videó export nem sikerült: ' + (err && err.message ? err.message : err), 'error');
    } finally {
      if (btn) { btn.disabled = oldDis; if (oldHtml) btn.innerHTML = oldHtml; }
    }
  }

  /* ====================== 6. Telefonos távvezérlő az előadói nézetben ====================== */
  function brief(s) { return s ? { title: String(s.title || s.subtitle || ''), notes: String(s.notes || '') } : { title: '', notes: '' }; }
  function remoteState() {
    const st = S(); const p = st.player; const doc = st.rec.doc || {}; const slides = doc.slides || [];
    return { index: p.i, total: slides.length, title: doc.title || 'TreeSlides', cur: brief(slides[p.i]), next: brief(slides[p.i + 1]) };
  }
  async function remoteSync() { if (!remote.on) return; try { await inv('slideremote:sync', remoteState()); } catch (_) { /* ignore */ } }

  async function remoteStart(btn) {
    const st = S(); if (!st || !st.rec) return;
    if (!st.player || !st.player.on) { toast('Előbb indítsd el a lejátszást (Lejátszás gomb), utána kapcsolható a távvezérlő.', 'error'); return; }
    let res = null; try { res = await inv('slideremote:start', remoteState()); } catch (_) { res = null; }
    if (!res || !res.ok) { toast((res && res.error) || 'A távvezérlő nem indult el (talán nincs hálózat).', 'error'); return; }
    remote.on = true; remote.info = res;
    const primary = (res.urls && res.urls[0]) || res.url || res.local || '';
    const info = document.getElementById('stPlayerRemoteInfo');
    if (info) info.innerHTML = primary ? `Távvezérlő be: <b>${esc(primary)}</b>` : 'Távvezérlő be';
    if (btn) btn.classList.add('active');
    if (remote.timer) clearInterval(remote.timer);
    remote.timer = setInterval(remotePoll, 400);
    toast('A telefonos távvezérlő bekapcsolva: ' + primary, 'ok');
    const box = document.getElementById('stSlRemoteBox'); if (box) box.innerHTML = remoteUrlHtml(res);
  }

  async function remoteStop(silent) {
    if (remote.timer) { clearInterval(remote.timer); remote.timer = null; }
    const was = remote.on; remote.on = false; remote.info = null;
    const info = document.getElementById('stPlayerRemoteInfo'); if (info) info.innerHTML = '';
    if (was) { try { await inv('slideremote:stop'); } catch (_) { /* ignore */ } }
    document.querySelectorAll('[data-st-pact="remote"], [data-sl-act="remote"]').forEach((b) => b.classList.remove('active'));
    const box = document.getElementById('stSlRemoteBox'); if (box) box.innerHTML = '';
    if (!silent && was) toast('A távvezérlő kikapcsolva.', '');
  }

  async function remoteToggle(btn) { if (remote.on) await remoteStop(false); else await remoteStart(btn); }

  async function remotePoll() {
    if (!remote.on) return;
    const st = S(); if (!st || !st.player || !st.player.on) { await remoteStop(true); return; }
    let r = null; try { r = await inv('slideremote:poll'); } catch (_) { return; }
    if (!r || !r.ok) return;
    const p = st.player; const slides = (st.rec && st.rec.doc && st.rec.doc.slides) || [];
    let changed = false;
    if (r.cmd) {
      const c = r.cmd;
      if (c.type === 'next') { playerStep(1); changed = true; }
      else if (c.type === 'prev') { playerStep(-1); changed = true; }
      else if (c.type === 'first') { p.i = 0; renderPlayer(); changed = true; }
      else if (c.type === 'last') { p.i = Math.max(0, slides.length - 1); renderPlayer(); changed = true; }
      else if (c.type === 'goto') {
        const idx = Number(c.i);
        p.i = Math.max(0, Math.min(slides.length - 1, idx === 9999 ? slides.length - 1 : (isFinite(idx) ? idx : 0)));
        renderPlayer(); changed = true;
      }
    }
    if (changed || Number(r.index) !== p.i || Number(r.total) !== slides.length) await remoteSync();
  }

  /* ====================== 7. Megosztás és közös szerkesztés ====================== */
  function shareName() { try { return localStorage.getItem('treeai.collab.name') || 'TreeAI-felhasználó'; } catch (_) { return 'TreeAI-felhasználó'; } }
  function shareKey(id) { return 'treeai.collab.code.slides.' + id; }
  function shareGetCode() {
    const st = S(); if (!st || !st.id) return '';
    if (st.shareCode) return st.shareCode;
    try { st.shareCode = localStorage.getItem(shareKey(st.id)) || ''; } catch (_) { st.shareCode = ''; }
    return st.shareCode || '';
  }
  function shareSetCode(code) {
    const st = S(); if (!st) return;
    st.shareCode = String(code || '').trim().toUpperCase();
    try { if (st.shareCode) localStorage.setItem(shareKey(st.id), st.shareCode); else localStorage.removeItem(shareKey(st.id)); } catch (_) { /* ignore */ }
    const v = V(); const inp = v && v.querySelector('#stSlShareCode'); if (inp) inp.value = st.shareCode;
  }
  function sharePayload() {
    const st = S(); if (!st || !st.rec) return '';
    const d = st.rec.doc || {};
    return JSON.stringify({ title: d.title || '', slides: d.slides || [], theme: d.theme || null, showNumbers: d.showNumbers !== false, comments: d.comments || [], updatedAt: Date.now() });
  }
  function shareApplyPayload(payload) {
    const st = S(); if (!st || !st.rec) return false;
    let p = null; try { p = typeof payload === 'string' ? JSON.parse(payload) : payload; } catch (_) { p = null; }
    if (!p || !Array.isArray(p.slides)) return false;
    const d = st.rec.doc;
    if (typeof p.title === 'string' && p.title) d.title = p.title;
    d.slides = p.slides;
    if (p.theme) d.theme = p.theme;
    if (typeof p.showNumbers === 'boolean') d.showNumbers = p.showNumbers;
    if (Array.isArray(p.comments)) d.comments = p.comments;
    st.cur = Math.max(0, Math.min((d.slides || []).length - 1, st.cur || 0));
    selId = null;
    stMarkDirty('slides');
    renderSlideThumbs(); renderSlideForm(); renderSlidePreview();
    stSave('slides');
    return true;
  }
  function shareSay(text, type) { share.say = String(text || ''); share.sayType = type || ''; if (isPanelOpen()) renderPanel(); }

  async function shareRefresh(code) {
    if (!code) return;
    try {
      const [cr, pr] = await Promise.all([
        inv('collab:comments:list', { code, kind: 'slides', id: (S() || {}).id }),
        inv('collab:presence:list', { code })
      ]);
      share.comments = (cr && cr.ok && (cr.comments || cr.items)) || [];
      share.users = (pr && pr.ok && pr.users) || [];
    } catch (_) { /* ignore */ }
    try { const lc = await inv('collab:local', { code }); share.items = (lc && lc.ok && lc.items) || []; } catch (_) { share.items = []; }
  }

  async function shareAction(act, btn) {
    const st = S(); if (!st || !st.rec) return;
    const v = V(); const inp = v && v.querySelector('#stSlShareCode');
    if (inp && act !== 'create') shareSetCode(inp.value);
    const code = shareGetCode();
    const author = shareName();
    if (act === 'copy') { if (!code) { shareSay('Előbb hozz létre megosztást, vagy írd be a kódot.', 'error'); return; } try { await copyText(code); } catch (_) { /* ignore */ } shareSay(`A kód vágólapra másolva: ${code}`, 'ok'); return; }
    if (act === 'create') {
      if (btn) btn.disabled = true;
      let res = null; try { res = await inv('collab:create', { kind: 'slides', id: st.id, title: (st.rec.doc || {}).title || 'Diasor', payload: sharePayload(), author }); } catch (_) { res = null; }
      if (btn) btn.disabled = false;
      if (!res || !res.ok) { shareSay((res && res.error) || 'A megosztás létrehozása nem sikerült.', 'error'); return; }
      shareSetCode(res.code);
      if (res.pushed) shareSay(`Megosztva! A kód: ${res.code} – ezt oszd meg, akivel közösen szerkesztetek.`, 'ok');
      else shareSay(`A kód elkészült (${res.code}), de a feltöltés most nem sikerült: ${res.error || 'hálózati hiba'}. Később a Feltöltés gombbal újrapróbálható.`, 'error');
      try { await inv('collab:presence:set', { code: res.code, user: { id: 'dev-' + Math.random().toString(36).slice(2, 8), name: author, color: '#2f6b4f' }, item: { kind: 'slides', id: st.id } }); } catch (_) { /* ignore */ }
      await shareRefresh(res.code); renderPanel(); return;
    }
    if (!code) { shareSay('Előbb írd be a megosztási kódot, vagy hozz létre újat.', 'error'); return; }
    if (act === 'join') {
      if (btn) btn.disabled = true;
      let res = null; try { res = await inv('collab:join', { code, author }); } catch (_) { res = null; }
      if (btn) btn.disabled = false;
      if (!res || !res.ok) { shareSay((res && res.error) || 'A csatlakozás nem sikerült.', 'error'); return; }
      shareSetCode(code); shareSay(`Csatlakoztál a(z) ${code} szobához (${(res.items || []).length} diasor).`, 'ok');
      await shareRefresh(code); renderPanel(); return;
    }
    if (act === 'push') {
      if (btn) btn.disabled = true;
      let res = null; try { res = await inv('collab:push', { code, kind: 'slides', id: st.id, title: (st.rec.doc || {}).title || 'Diasor', payload: sharePayload(), author }); } catch (_) { res = null; }
      if (res && !res.ok && res.conflict) {
        const ok = await confirmDialog({ title: 'Ütközés a megosztott szobában', message: `Valaki más újabb változatot töltött fel (${res.remote && res.remote.author ? res.remote.author + ', ' : ''}${res.remote && res.remote.updatedAt ? new Date(Number(res.remote.updatedAt)).toLocaleString('hu-HU') : ''}). Ha a tiedet teszed fel, az ő változata felülíródik. Feltöltöd a mostani diasort mindenképp?`, confirmLabel: 'Feltöltés mindenképp', danger: true });
        if (ok) { try { res = await inv('collab:push', { code, kind: 'slides', id: st.id, title: (st.rec.doc || {}).title || 'Diasor', payload: sharePayload(), author, force: true }); } catch (_) { res = null; } }
        else { if (btn) btn.disabled = false; return; }
      }
      if (btn) btn.disabled = false;
      if (!res || !res.ok) { shareSay((res && res.error) || 'A feltöltés nem sikerült.', 'error'); return; }
      shareSay('A diasor felkerült a szobába.', 'ok');
      await shareRefresh(code); renderPanel(); return;
    }
    if (act === 'pull') {
      if (btn) btn.disabled = true;
      let res = null; try { res = await inv('collab:pull', { code }); } catch (_) { res = null; }
      if (btn) btn.disabled = false;
      if (!res || !res.ok) { shareSay((res && res.error) || 'A frissítés nem sikerült.', 'error'); return; }
      shareSay(`A szoba frissítve (${(res.items || []).length} diasor).`, 'ok');
      await shareRefresh(code); renderPanel(); return;
    }
    if (act === 'take') {
      const id = btn && btn.dataset.id;
      let local = null; try { local = await inv('collab:local', { code }); } catch (_) { local = null; }
      const it = ((local && local.ok && local.items) || []).find((x) => String(x.id) === String(id));
      if (!it || !it.payload) { shareSay('A szobában nincs feltölthető változat ehhez a diasorhoz.', 'error'); return; }
      const ok = await confirmDialog({ title: 'Változat átvétele', message: 'A szobában lévő változat felülírja a mostani diasort. A mostani állapot korábbi verzióként megmarad. Folytatod?', confirmLabel: 'Átvétel', danger: false });
      if (!ok) return;
      try { await inv('studios:versionDoc', { kind: 'slides', id: st.id, name: 'Átvétel előtt' }); } catch (_) { /* ignore */ }
      if (shareApplyPayload(it.payload)) { shareSay(`Átvettem a(z) ${code} szoba változatát (${it.author || 'ismeretlen szerző'}).`, 'ok'); toast('A szoba változata átvéve.', 'ok'); }
      else shareSay('A szobában lévő változat nem olvasható (sérült vagy más formátumú).', 'error');
      await shareRefresh(code); renderPanel(); return;
    }
    if (act === 'leave') {
      try { await inv('collab:leave', { code }); } catch (_) { /* ignore */ }
      shareSay(`Kiléptél a(z) ${code} szobából. A kód megjegyzése a gépen marad, később újra csatlakozhatsz.`, 'ok');
      shareSetCode(''); share.comments = []; share.users = []; share.items = [];
      renderPanel(); return;
    }
    if (act === 'cmt-add') {
      const ci = v && v.querySelector('#stSlCmtText'); const text = ci ? String(ci.value || '').trim() : '';
      if (!text) { shareSay('Írd be a megjegyzést, mielőtt elküldöd.', 'error'); return; }
      const c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: text.slice(0, 4000), author, at: Date.now() };
      if (btn) btn.disabled = true;
      let res = null; try { res = await inv('collab:comments:add', { code, kind: 'slides', id: st.id, comment: c }); } catch (_) { res = null; }
      if (btn) btn.disabled = false;
      if (!res || !res.ok) { shareSay((res && res.error) || 'A megjegyzés küldése nem sikerült.', 'error'); return; }
      st.rec.doc.comments = [...(st.rec.doc.comments || []), { id: c.id, text: c.text, author: c.author, at: c.at, resolved: false, shared: true }];
      stMarkDirty('slides');
      shareSay('A megjegyzés felkerült a szobába.', 'ok');
      await shareRefresh(code); renderPanel(); return;
    }
    if (act === 'cmt-del') {
      const id = btn && btn.dataset.id; if (!id) return;
      let res = null; try { res = await inv('collab:comments:delete', { code, kind: 'slides', id: st.id, commentId: id }); } catch (_) { res = null; }
      if (!res || !res.ok) { shareSay((res && res.error) || 'A megjegyzés törlése nem sikerült.', 'error'); return; }
      st.rec.doc.comments = (st.rec.doc.comments || []).filter((c) => c.id !== id);
      stMarkDirty('slides');
      await shareRefresh(code); renderPanel(); return;
    }
  }

  function shareAutoStart() {
    if (shareTimer) { clearInterval(shareTimer); shareTimer = null; }
    shareTimer = setInterval(async () => {
      const st = S(); const v = V(); if (!st || !v || !st.rec) return;
      if (!isPanelOpen()) return;
      if (typeof state === 'undefined' || !state.panel || !state.panel.open || state.panel.tab !== 'slides') return;
      const code = shareGetCode(); if (!code) return;
      try { await inv('collab:pull', { code }); } catch (_) { /* ignore */ }
      await shareRefresh(code);
      try { await inv('collab:presence:set', { code, user: { id: 'dev-' + Math.random().toString(36).slice(2, 8), name: shareName(), color: '#2f6b4f' }, item: { kind: 'slides', id: st.id, slide: st.cur } }); } catch (_) { /* ignore */ }
      renderPanel();
    }, 15000);
  }

  /* ====================== 8. QR-kód a távvezérlő címéhez ====================== */
  function slQrSvg(text, size) {
    if (typeof qrcode !== 'function' || !text) return '';
    try {
      const q = qrcode(0, 'M'); q.addData(text); q.make();
      const n = q.getModuleCount(); const quiet = 2; const total = n + quiet * 2; let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size || 150}" height="${size || 150}" shape-rendering="crispEdges" role="img" aria-label="Távvezérlő QR-kód"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#111111"/></svg>`;
    } catch (_) { return ''; }
  }

  /* ====================== 9. Bekötés a studios.js-be ====================== */
  const _renderSlidePreview = window.renderSlidePreview;
  window.renderSlidePreview = function () { _renderSlidePreview(); try { stElOverlay(); } catch (_) { /* ignore */ } };

  const _selectSlide = window.selectSlide;
  window.selectSlide = function (i) {
    const st = S(); const prev = st ? st.cur : -1;
    _selectSlide(i);
    if (st && st.cur !== prev) { selId = null; try { stElOverlay(); if (isPanelOpen()) renderPanel(); } catch (_) { /* ignore */ } }
  };

  const _fillSlidesEditor = window.fillSlidesEditor;
  window.fillSlidesEditor = function () {
    selId = null;
    _fillSlidesEditor();
    try { if (isPanelOpen()) renderPanel(); } catch (_) { /* ignore */ }
  };

  const _onSlidesExtraAction = window.onSlidesExtraAction;
  window.onSlidesExtraAction = async function (act, btn) {
    if (act === 'slide-video') { await addVideo(); return; }
    if (act === 'slide-el-add') { await addElement(); return; }
    if (act === 'slide-video-export') { await exportVideo(btn); return; }
    if (act === 'slide-remote') { openPanel('remote'); return; }
    if (act === 'slide-share') { openPanel('share'); return; }
    return _onSlidesExtraAction(act, btn);
  };

  const _playerEl = window.playerEl;
  window.playerEl = function () {
    const el = _playerEl();
    if (el && !el.querySelector('[data-st-pact="remote"]')) {
      const bar = el.querySelector('.trs-player-bar');
      if (bar) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn btn-soft btn-sm'; b.dataset.stPact = 'remote';
        b.title = 'Telefonos távvezérlő be- és kikapcsolása';
        b.innerHTML = (typeof I === 'function' ? I('smartphone', 13) : '') + ' Távvezérlő';
        bar.appendChild(b);
      }
      const top = el.querySelector('.trs-player-top');
      if (top) { const info = document.createElement('span'); info.id = 'stPlayerRemoteInfo'; info.className = 'trs-player-remote'; top.appendChild(info); }
    }
    return el;
  };

  const _closePlayer = window.closePlayer;
  window.closePlayer = function () { try { if (remote.on) remoteStop(true); } catch (_) { /* ignore */ } _closePlayer(); };

  /* Egyszeri, dokumentumszintű eseménykezelők (a felület újrarajzolását túlélik). */
  document.addEventListener('click', (e) => {
    const t = e.target; if (!t || !t.closest) return;
    const ea = t.closest('[data-el-act]');
    if (ea && ea.closest('#stSlidePreview')) { e.preventDefault(); e.stopPropagation(); elAction(ea.dataset.elAct, ea); return; }
    const sa = t.closest('[data-sl-act]');
    if (sa) { e.preventDefault(); e.stopPropagation(); panelAction(sa.dataset.slAct, sa); return; }
    const sh = t.closest('[data-sl-share]');
    if (sh) { e.preventDefault(); e.stopPropagation(); shareAction(sh.dataset.slShare, sh); return; }
    const rp = t.closest('[data-st-pact="remote"]');
    if (rp) { e.preventDefault(); e.stopPropagation(); remoteToggle(rp).then(() => { if (isPanelOpen()) renderPanel(); }); return; }
  }, true);

  document.addEventListener('dblclick', (e) => {
    const ov = e.target && e.target.closest && e.target.closest('#stSlidePreview .st-el-ov');
    if (!ov) return;
    const s = cur(); if (!s) return;
    const el = (s.elements || []).find((x) => x.id === ov.dataset.eid);
    if (el && el.type !== 'image' && el.type !== 'video') { e.preventDefault(); selId = el.id; editElement(el); }
  }, true);

  document.addEventListener('mousedown', onDown, true);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);

  document.addEventListener('keydown', (e) => {
    const st = S(); if (!st || !st.rec || !selId) return;
    const a = document.activeElement;
    if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return;
    if (st.player && st.player.on) return;
    const s = cur(); if (!s) return;
    const els = Array.isArray(s.elements) ? s.elements : [];
    const el = els.find((x) => x.id === selId); if (!el) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault(); els.splice(els.indexOf(el), 1); selId = null; commitSlide(); toast('Az elem törölve a diáról.', 'ok'); return;
    }
    const step = e.shiftKey ? 10 : 1; let used = true;
    if (e.key === 'ArrowLeft') el.x -= step;
    else if (e.key === 'ArrowRight') el.x += step;
    else if (e.key === 'ArrowUp') el.y -= step;
    else if (e.key === 'ArrowDown') el.y += step;
    else if (e.key === 'Escape') { selId = null; renderSlidePreview(); return; }
    else used = false;
    if (used) { e.preventDefault(); commitSlide(); }
  });

  document.addEventListener('change', (e) => {
    const t = e.target; if (!t) return;
    if (t.id === 'stSlVideoFile' || t.id === 'stSlElFile') { onMediaPicked(t).then(() => { if (isPanelOpen()) renderPanel(); }); }
  });

  document.addEventListener('input', (e) => {
    const t = e.target; if (!t) return;
    if (t.id === 'stSlShareCode') shareSetCode(t.value);
  });

  shareAutoStart();
})();
