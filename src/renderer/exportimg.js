'use strict';

/* TreeAI – beszélgetés (vagy egy üzenet) exportja PNG képként.
 * 0.3.1: a renderer canvas-szel rajzolja ki a chatet (nincs külső könyvtár, nincs hálózat),
 * a PNG adatot a főfolyamat menti a gépre (mentési ablakkal, vagy teszt módban a megadott mappába). */
(function () {
  const W = 1000;
  const PAD = 36;
  const CARD_W = W - PAD * 2;
  const INNER = 18;
  const FONT = '"Segoe UI", "Inter", system-ui, -apple-system, "Noto Sans", "DejaVu Sans", sans-serif';
  const MAX_H = 16000;
  const MAX_MSG = 200;
  const C = {
    page: '#f3f5f4', card: '#ffffff', border: '#e1e6e3', ink: '#1f2a24', muted: '#68756e',
    userBg: '#eef6ef', userBorder: '#cfe3d2', planBg: '#fff8e6', planBorder: '#efd9a3',
    errBg: '#fdecec', errBorder: '#f3c2c2', brand: '#2f6b45', chip: '#eef2f0'
  };
  const PLAN_STATUS = { pending: 'Jóváhagyásra vár', approved: 'Jóváhagyva', cancelled: 'Elvetve', superseded: 'Elavult' };

  function esc(s) { return String(s === null || s === undefined ? '' : s); }

  /* Markdown → olvasható sima szöveg (a képen nem kell HTML-renderelés). */
  function plain(md) {
    let t = esc(md);
    t = t.replace(/\r\n/g, '\n');
    t = t.replace(/```[a-zA-Z0-9_+-]*\n?/g, '');
    t = t.replace(/`([^`]+)`/g, '$1');
    t = t.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1');
    t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
    t = t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2').replace(/(^|[^_])_([^_\n]+)_/g, '$1$2');
    t = t.replace(/~~([^~]+)~~/g, '$1');
    t = t.replace(/^#{1,6}\s+/gm, '');
    t = t.replace(/^>\s?/gm, '');
    t = t.replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, '');
    t = t.replace(/^\s*([-*+])\s+/gm, '• ');
    t = t.replace(/^\s*(\d+)[.)]\s+/gm, '$1. ');
    t = t.replace(/\|/g, '  ·  ');
    t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return t;
  }

  function fmtInt(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function fmtUsd(v) {
    const n = Number(v) || 0;
    const dec = n > 0 && n < 0.01 ? 4 : (n < 1 ? 3 : 2);
    return '$' + n.toFixed(dec).replace('.', ',');
  }
  function dateStr(iso) {
    try { return new Date(iso).toLocaleString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return ''; }
  }
  function timeStr(iso) {
    try { return new Date(iso).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return ''; }
  }

  /* Szövegtördelés a canvas mért szélessége alapján. */
  function wrap(ctx, text, maxWidth) {
    const out = [];
    const paras = esc(text).split('\n');
    for (const para of paras) {
      if (!para.trim()) { out.push(''); continue; }
      const words = para.split(/\s+/).filter((w) => w.length);
      let line = '';
      for (const w of words) {
        const test = line ? line + ' ' + w : w;
        if (ctx.measureText(test).width <= maxWidth) { line = test; continue; }
        if (line) { out.push(line); line = ''; }
        let rest = w;
        while (ctx.measureText(rest).width > maxWidth && rest.length > 1) {
          let k = rest.length;
          while (k > 1 && ctx.measureText(rest.slice(0, k)).width > maxWidth) k--;
          out.push(rest.slice(0, k)); rest = rest.slice(k);
        }
        line = rest;
      }
      if (line) out.push(line);
    }
    return out.length ? out : [''];
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function ownerInfo(conv) {
    try {
      if (conv.ownerType === 'group') {
        const g = (window.TreeState && window.TreeState.groups ? window.TreeState.groups : []).find((x) => x.id === conv.ownerId);
        return { name: g ? g.name : 'Csapat', kind: 'Csapat', emoji: '🧩' };
      }
      const a = (window.TreeState && window.TreeState.agents ? window.TreeState.agents : []).find((x) => x.id === conv.ownerId);
      return a ? { name: a.name, kind: a.kind === 'bit' ? 'TreeBit' : 'TreeByte', emoji: a.emoji || '🤖' } : { name: 'Asszisztens', kind: 'TreeBit', emoji: '🤖' };
    } catch (_) { return { name: 'Asszisztens', kind: 'TreeBit', emoji: '🤖' }; }
  }

  /* A beszélgetés blokkjai (a méréshez és a rajzoláshoz közös adat). */
  function buildBlocks(conv, opts) {
    const blocks = [];
    const msgs = Array.isArray(conv.messages) ? conv.messages : [];
    let list = msgs;
    let truncated = false;
    if (opts.singleMessageId) {
      const one = msgs.find((m) => m.id === opts.singleMessageId);
      list = one ? [one] : [];
    } else if (msgs.length > MAX_MSG) {
      list = msgs.slice(msgs.length - MAX_MSG); truncated = true;
    }
    for (const m of list) {
      if (m.role === 'activity') continue;
      if (m.role === 'user') {
        const atts = (m.attachments || []).map((a) => a.name || 'fájl');
        blocks.push({ type: 'user', name: 'Te', time: timeStr(m.createdAt), text: plain(m.content || ''), atts });
      } else if (m.role === 'assistant') {
        const files = (m.files || []).map((f) => f.name || 'fájl');
        const cards = (m.cards || []).map((c) => c.title || c.type || 'kártya');
        let usage = '';
        if (m.usage && (Number(m.usage.input) || Number(m.usage.output))) {
          usage = `${fmtInt(m.usage.input)} be · ${fmtInt(m.usage.output)} ki`;
          if (m.usage.costUsd !== undefined && m.usage.costUsd !== null && Number.isFinite(Number(m.usage.costUsd))) usage += ` · ≈ ${fmtUsd(m.usage.costUsd)}`;
          if (m.usage.estimated) usage = '≈ ' + usage;
        }
        blocks.push({ type: 'assistant', name: m.senderName || ownerInfo(conv).name, kind: m.delegatedBy ? 'részfeladat' : ownerInfo(conv).kind, time: timeStr(m.createdAt), text: plain(m.content || ''), files, cards, usage });
      } else if (m.role === 'plan') {
        const p = m.plan || {};
        blocks.push({ type: 'plan', title: p.title || m.content || 'Terv', status: PLAN_STATUS[p.status || 'pending'] || p.status || '', steps: (p.steps || []).map((s, i) => `${i + 1}. ${s}`), sub: `Terv mód · ${(p.steps || []).length} lépés${p.source === 'demo' ? ' · heurisztikus vázlat' : ''}` });
      } else if (m.role === 'error') {
        blocks.push({ type: 'error', text: 'Hiba: ' + plain(m.content || '') });
      }
    }
    return { blocks, truncated };
  }

  /* Egy blokk méretezése (a ctx csak mérésre kell). */
  function measure(ctx, b) {
    const textW = CARD_W - INNER * 2 - 42;
    if (b.type === 'user' || b.type === 'assistant') {
      ctx.font = `400 15px ${FONT}`;
      b._lines = wrap(ctx, b.text || '', textW);
      let h = INNER + 20 + 8 + b._lines.length * 22;
      if (b.atts && b.atts.length) { b._atts = wrap(ctx, '📎 ' + b.atts.join(', '), textW); h += b._atts.length * 20 + 4; }
      if (b.files && b.files.length) { b._files = wrap(ctx, '📎 ' + b.files.join(', '), textW); h += b._files.length * 20 + 4; }
      if (b.cards && b.cards.length) { b._cards = wrap(ctx, '▸ ' + b.cards.join(' · '), textW); h += b._cards.length * 20 + 4; }
      if (b.usage) { b._usage = true; h += 22; }
      b.h = h + INNER - 4;
      return;
    }
    if (b.type === 'plan') {
      ctx.font = `400 15px ${FONT}`;
      b._steps = wrap(ctx, b.steps.join('\n'), textW);
      ctx.font = `600 17px ${FONT}`;
      b._title = wrap(ctx, b.title, textW);
      b.h = INNER + 22 + b._title.length * 24 + b._steps.length * 22 + 14;
      return;
    }
    if (b.type === 'error') {
      ctx.font = `400 15px ${FONT}`;
      b._lines = wrap(ctx, b.text, textW);
      b.h = INNER * 2 + b._lines.length * 22;
      return;
    }
    b.h = 0;
  }

  function drawBlock(ctx, b, y) {
    const x = PAD;
    const tW = CARD_W - INNER * 2 - 42;
    if (b.type === 'user' || b.type === 'assistant') {
      const isUser = b.type === 'user';
      roundRect(ctx, x, y, CARD_W, b.h, 14);
      ctx.fillStyle = isUser ? C.userBg : C.card; ctx.fill();
      ctx.strokeStyle = isUser ? C.userBorder : C.border; ctx.lineWidth = 1; ctx.stroke();
      // Avatar kör
      const ax = x + INNER; const ay = y + INNER + 2;
      ctx.beginPath(); ctx.arc(ax + 14, ay + 14, 15, 0, Math.PI * 2);
      ctx.fillStyle = isUser ? '#d7e8da' : '#e6efe9'; ctx.fill();
      ctx.fillStyle = C.brand; ctx.font = `700 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(isUser ? 'Te' : (b.name || 'A').slice(0, 1).toUpperCase(), ax + 14, ay + 15);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      // Név és idő
      const tx = x + INNER + 42;
      ctx.fillStyle = C.ink; ctx.font = `600 13.5px ${FONT}`; ctx.fillText(b.name || '', tx, ay + 11);
      const nw = ctx.measureText(b.name || '').width;
      ctx.fillStyle = C.muted; ctx.font = `400 12px ${FONT}`;
      const tag = (b.kind ? b.kind + ' · ' : '') + (b.time || '');
      ctx.fillText(tag, tx + nw + 8, ay + 11);
      // Szöveg
      let ly = ay + 20 + 22;
      ctx.fillStyle = C.ink; ctx.font = `400 15px ${FONT}`;
      for (const line of b._lines) { if (line) ctx.fillText(line, tx, ly); ly += 22; }
      if (b._atts) { ctx.fillStyle = C.muted; ctx.font = `400 13px ${FONT}`; for (const line of b._atts) { ctx.fillText(line, tx, ly); ly += 20; } ly += 4; }
      if (b._files) { ctx.fillStyle = C.muted; ctx.font = `400 13px ${FONT}`; for (const line of b._files) { ctx.fillText(line, tx, ly); ly += 20; } ly += 4; }
      if (b._cards) { ctx.fillStyle = C.muted; ctx.font = `400 13px ${FONT}`; for (const line of b._cards) { ctx.fillText(line, tx, ly); ly += 20; } ly += 4; }
      if (b._usage) { ctx.fillStyle = C.muted; ctx.font = `400 12px ${FONT}`; ctx.fillText(b.usage, tx, ly + 4); }
      return;
    }
    if (b.type === 'plan') {
      roundRect(ctx, x, y, CARD_W, b.h, 14);
      ctx.fillStyle = C.planBg; ctx.fill(); ctx.strokeStyle = C.planBorder; ctx.lineWidth = 1; ctx.stroke();
      const tx = x + INNER;
      ctx.fillStyle = '#8a6d1f'; ctx.font = `700 12.5px ${FONT}`;
      ctx.fillText('TERV · ' + (b.status || '').toUpperCase() + ' · ' + (b.sub || ''), tx, y + INNER + 10);
      let ly = y + INNER + 36;
      ctx.fillStyle = C.ink; ctx.font = `600 17px ${FONT}`;
      for (const line of b._title) { ctx.fillText(line, tx, ly); ly += 24; }
      ctx.font = `400 15px ${FONT}`;
      for (const line of b._steps) { if (line) ctx.fillText(line, tx, ly); ly += 22; }
      return;
    }
    if (b.type === 'error') {
      roundRect(ctx, x, y, CARD_W, b.h, 14);
      ctx.fillStyle = C.errBg; ctx.fill(); ctx.strokeStyle = C.errBorder; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#8f2b2b'; ctx.font = `400 15px ${FONT}`;
      let ly = y + INNER + 16;
      for (const line of b._lines) { if (line) ctx.fillText(line, x + INNER, ly); ly += 22; }
    }
  }

  function safeName(s) {
    return String(s || 'treeai-beszelgetes').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 70) || 'treeai-beszelgetes';
  }

  async function exportConversation(conv, opts = {}) {
    if (!conv || !Array.isArray(conv.messages)) { if (typeof toast === 'function') toast('Nincs exportálható beszélgetés.', 'error'); return { ok: false }; }
    const mc = document.createElement('canvas'); mc.width = W; mc.height = 10;
    const mctx = mc.getContext('2d');
    const oi = ownerInfo(conv);
    const { blocks, truncated } = buildBlocks(conv, opts);
    // Fejléc és lábléc magassága
    const HEAD_H = 118;
    const FOOT_H = 54;
    let y = HEAD_H + 14;
    const gaps = [];
    for (const b of blocks) { measure(mctx, b); gaps.push(y); y += b.h + 14; }
    let total = y + FOOT_H;
    const limited = total > MAX_H;
    if (limited) total = MAX_H;
    const scale = 1;
    const canvas = document.createElement('canvas');
    canvas.width = W * scale; canvas.height = Math.ceil(total) * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = C.page; ctx.fillRect(0, 0, W, total);
    // Fejléc
    ctx.fillStyle = C.card; ctx.fillRect(0, 0, W, HEAD_H);
    ctx.fillStyle = C.border; ctx.fillRect(0, HEAD_H - 1, W, 1);
    ctx.fillStyle = C.brand; ctx.fillRect(PAD, 26, 5, 26);
    ctx.fillStyle = C.ink; ctx.font = `700 22px ${FONT}`; ctx.textBaseline = 'alphabetic';
    const title = String(conv.title || 'Beszélgetés').slice(0, 90);
    ctx.fillText(title, PAD + 16, 47);
    ctx.fillStyle = C.muted; ctx.font = `400 13px ${FONT}`;
    const sub = `${oi.emoji} ${oi.name} · ${oi.kind} · ${blocks.filter((b) => b.type !== 'plan').length} üzenet · ${dateStr(conv.updatedAt || conv.createdAt || Date.now())}${truncated ? ' · (az utolsó 200 üzenet)' : ''}`;
    ctx.fillText(sub.slice(0, 140), PAD + 16, 72);
    ctx.textAlign = 'right'; ctx.fillStyle = C.brand; ctx.font = `700 16px ${FONT}`;
    ctx.fillText('TreeAI', W - PAD, 46);
    ctx.fillStyle = C.muted; ctx.font = `400 12px ${FONT}`;
    ctx.fillText('beszélgetés export', W - PAD, 66);
    ctx.textAlign = 'left';
    // Blokkok
    let idx = 0;
    for (const b of blocks) {
      const by = gaps[idx];
      if (by + b.h > total - FOOT_H) break;
      drawBlock(ctx, b, by);
      idx++;
    }
    // Lábléc
    ctx.fillStyle = C.muted; ctx.font = `400 12px ${FONT}`; ctx.textAlign = 'center';
    ctx.fillText(`TreeAI · ${dateStr(Date.now())}${limited || idx < blocks.length ? ' · a kép a mérethatár miatt rövidítve' : ''}`, W / 2, total - 22);
    ctx.textAlign = 'left';
    const dataUrl = canvas.toDataURL('image/png');
    const base = safeName(opts.singleMessageId ? (conv.title || 'uzenet') + ' – üzenet' : (conv.title || 'treeai-beszelgetes'));
    const res = await window.treeai.invoke('export:savePng', { dataUrl, defaultName: base + '.png' });
    if (res && res.ok) { if (typeof toast === 'function') toast(`Kép mentve: ${res.path}`, 'ok'); return res; }
    if (res && res.canceled) return { ok: false, canceled: true };
    if (typeof toast === 'function') toast((res && res.error) || 'A kép mentése nem sikerült.', 'error');
    return res || { ok: false };
  }

  /* --------------------- 0.4.0: PDF export (A4 oldalak) -------------------- */
  // A beszélgetés blokkjait A4-arányú (1000×1414) oldalakra tördeljük: oldalanként egy kép,
  // a főfolyamat ezekből pdf-lib-bel egyetlen PDF-et készít. A hosszú üzeneteket (több oldalra
  // nyúló szöveg) folytatás-darabokra vágjuk, hogy egy blokk ne szakadjon ketté az oldal alján.
  const PDF_PH = 1414;
  const PDF_HEAD = 118;
  const PDF_HEAD_SLIM = 76;
  const PDF_FOOT = 48;
  const PDF_GAP = 14;
  const PDF_MAX_PAGES = 60;

  function splitTallBlocks(blocks) {
    const MAXB = 1080;
    const out = [];
    for (const b of blocks) {
      if (!['user', 'assistant', 'error'].includes(b.type) || b.h <= MAXB) { out.push(b); continue; }
      const lines = b._lines || [];
      const isErr = b.type === 'error';
      const baseH = isErr ? INNER * 2 : (INNER + 20 + 8 + INNER - 4);
      let tailExtra = 0;
      if (!isErr) {
        if (b._atts) tailExtra += b._atts.length * 20 + 4;
        if (b._files) tailExtra += b._files.length * 20 + 4;
        if (b._cards) tailExtra += b._cards.length * 20 + 4;
        if (b._usage) tailExtra += 22;
      }
      const per = Math.max(6, Math.floor((MAXB - baseH - Math.min(tailExtra, 320)) / 22));
      let idx = 0; let part = 0;
      while (idx < lines.length) {
        const slice = lines.slice(idx, idx + per);
        const isLast = idx + per >= lines.length;
        const nb = { ...b, _lines: slice };
        if (part > 0) { nb.name = (b.name || '') + ' (folytatás)'; nb.kind = ''; nb.time = ''; }
        if (!isLast) { nb._atts = null; nb._files = null; nb._cards = null; nb._usage = false; }
        nb.h = baseH + slice.length * 22 + (isErr ? 0 : ((nb._atts ? nb._atts.length * 20 + 4 : 0) + (nb._files ? nb._files.length * 20 + 4 : 0) + (nb._cards ? nb._cards.length * 20 + 4 : 0) + (nb._usage ? 22 : 0)));
        out.push(nb);
        idx += per; part++;
      }
    }
    return out;
  }

  function paginateBlocks(blocks) {
    const pages = [];
    let cur = null;
    const start = () => { cur = { blocks: [], y: 0 }; pages.push(cur); return cur; };
    start();
    for (const b of blocks) {
      const head = pages.length === 1 ? PDF_HEAD : PDF_HEAD_SLIM;
      const avail = PDF_PH - head - PDF_FOOT - PDF_GAP;
      if (cur.blocks.length && cur.y + b.h > avail) start();
      cur.blocks.push(b);
      cur.y += b.h + PDF_GAP;
    }
    return pages;
  }

  function drawPdfHeader(ctx, oi, conv, meta, pageNo) {
    if (pageNo === 1) {
      ctx.fillStyle = C.card; ctx.fillRect(0, 0, W, PDF_HEAD);
      ctx.fillStyle = C.border; ctx.fillRect(0, PDF_HEAD - 1, W, 1);
      ctx.fillStyle = C.brand; ctx.fillRect(PAD, 26, 5, 26);
      ctx.fillStyle = C.ink; ctx.font = `700 22px ${FONT}`; ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(conv.title || 'Beszélgetés').slice(0, 90), PAD + 16, 47);
      ctx.fillStyle = C.muted; ctx.font = `400 13px ${FONT}`;
      const sub = `${oi.emoji} ${oi.name} · ${oi.kind} · ${meta.count} üzenet · ${dateStr(conv.updatedAt || conv.createdAt || Date.now())}${meta.truncated ? ' · (az utolsó 200 üzenet)' : ''}`;
      ctx.fillText(sub.slice(0, 140), PAD + 16, 72);
      ctx.textAlign = 'right'; ctx.fillStyle = C.brand; ctx.font = `700 16px ${FONT}`;
      ctx.fillText('TreeAI', W - PAD, 46);
      ctx.fillStyle = C.muted; ctx.font = `400 12px ${FONT}`;
      ctx.fillText('beszélgetés export · PDF', W - PAD, 66);
      ctx.textAlign = 'left';
    } else {
      ctx.fillStyle = C.card; ctx.fillRect(0, 0, W, PDF_HEAD_SLIM);
      ctx.fillStyle = C.border; ctx.fillRect(0, PDF_HEAD_SLIM - 1, W, 1);
      ctx.fillStyle = C.ink; ctx.font = `600 16px ${FONT}`; ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(conv.title || 'Beszélgetés').slice(0, 90), PAD, 44);
      ctx.textAlign = 'right'; ctx.fillStyle = C.muted; ctx.font = `400 12px ${FONT}`;
      ctx.fillText(`${oi.name} · TreeAI · folytatás`, W - PAD, 44);
      ctx.textAlign = 'left';
    }
  }

  async function exportConversationPdf(conv, opts = {}) {
    if (!conv || !Array.isArray(conv.messages)) { if (typeof toast === 'function') toast('Nincs exportálható beszélgetés.', 'error'); return { ok: false }; }
    const mc = document.createElement('canvas'); mc.width = W; mc.height = 10;
    const mctx = mc.getContext('2d');
    const oi = ownerInfo(conv);
    const { blocks, truncated } = buildBlocks(conv, opts);
    for (const b of blocks) measure(mctx, b);
    const parts = splitTallBlocks(blocks);
    const pages = paginateBlocks(parts);
    if (pages.length > PDF_MAX_PAGES) {
      if (typeof toast === 'function') toast(`A beszélgetés túl hosszú egy PDF-hez (legfeljebb ${PDF_MAX_PAGES} oldal).`, 'error');
      return { ok: false, error: 'too_long' };
    }
    const meta = { count: blocks.filter((b) => b.type !== 'plan').length, truncated };
    const dataUrls = [];
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = PDF_PH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = C.page; ctx.fillRect(0, 0, W, PDF_PH);
      drawPdfHeader(ctx, oi, conv, meta, i + 1);
      let y = (i === 0 ? PDF_HEAD : PDF_HEAD_SLIM) + PDF_GAP;
      for (const b of page.blocks) { drawBlock(ctx, b, y); y += b.h + PDF_GAP; }
      ctx.fillStyle = C.muted; ctx.font = `400 12px ${FONT}`; ctx.textAlign = 'center';
      ctx.fillText(`TreeAI · ${dateStr(Date.now())} · ${i + 1} / ${pages.length} oldal`, W / 2, PDF_PH - 18);
      ctx.textAlign = 'left';
      dataUrls.push(canvas.toDataURL('image/png'));
    }
    const base = safeName(opts.singleMessageId ? (conv.title || 'uzenet') + ' – üzenet' : (conv.title || 'treeai-beszelgetes'));
    const res = await window.treeai.invoke('export:savePdf', { pages: dataUrls, defaultName: base + '.pdf' });
    if (res && res.ok) { if (typeof toast === 'function') toast(`PDF mentve: ${res.path}`, 'ok'); return res; }
    if (res && res.canceled) return { ok: false, canceled: true };
    if (typeof toast === 'function') toast((res && res.error) || 'A PDF mentése nem sikerült.', 'error');
    return res || { ok: false };
  }

  window.TreeExport = { exportConversation, exportConversationPdf, _plain: plain, _wrap: wrap, _paginate: paginateBlocks, _split: splitTallBlocks };
})();
