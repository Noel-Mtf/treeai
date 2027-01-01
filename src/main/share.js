'use strict';
/*
 * TreeAI – Megosztás és továbbítás (0.3.1)
 *
 * A felhasználó bármit megoszthat / továbbíthat az app „személyei” között – és a személyek között
 * ott van a Bit és minden Byte ügynök is. A megosztott tartalom (szöveg, kép, fájl, link) a
 * kiválasztott ügynök beszélgetésébe kerül (meglévőbe vagy újba), és az ügynök válaszol rá.
 *
 * Ez a modul a főfolyamat oldali logika: címzettek listája, a tartalom beillesztése a
 * beszélgetésbe (a mellékleteket az ügynök munkaterületére másolja, hogy az agent-runner
 * elérje őket), majd a válasz elindítása a runnerrel.
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');

const MAX_TEXT = 40000;
const MAX_FILES = 10;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif'];

function kindOf(name) {
  return IMAGE_EXT.includes(path.extname(String(name || '')).toLowerCase()) ? 'image' : 'file';
}

function safeName(name) {
  const base = path.basename(String(name || 'fajl'));
  const cleaned = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().slice(0, 80);
  return cleaned || 'fajl';
}

function inside(abs, dir) {
  const rel = path.relative(path.resolve(dir), path.resolve(abs));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/* ------------------------------- címzettek ------------------------------- */
// A „személyek”: a Bit és minden Byte ügynök (elöl a Bit, utána a Byte ügynökök), végül a csapatok.
function targets() {
  const agents = Array.isArray(store.listAgents()) ? store.listAgents() : [];
  const convs = typeof store.listAllConversations === 'function' ? store.listAllConversations() : [];
  const byOwner = new Map();
  for (const c of convs) {
    const key = `${c.ownerType || 'agent'}:${c.ownerId}`;
    if (!byOwner.has(key)) byOwner.set(key, []);
    byOwner.get(key).push({ id: c.id, title: c.title || 'Új beszélgetés', updatedAt: c.updatedAt || c.createdAt || '' });
  }
  for (const list of byOwner.values()) list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const out = [];
  const sorted = [...agents].sort((a, b) => (a.kind === 'bit' ? 0 : 1) - (b.kind === 'bit' ? 0 : 1));
  for (const a of sorted) {
    const list = byOwner.get(`agent:${a.id}`) || [];
    out.push({
      type: 'agent', id: a.id, kind: a.kind === 'bit' ? 'bit' : 'byte', name: a.name || (a.kind === 'bit' ? 'Bit' : 'Byte'),
      emoji: a.emoji || (a.kind === 'bit' ? '🌿' : '🦉'), tagline: a.tagline || '',
      label: a.kind === 'bit' ? 'TreeBit' : 'TreeByte',
      conversations: list, lastConversationId: list.length ? list[0].id : null
    });
  }
  const groups = typeof store.listGroups === 'function' ? store.listGroups() : [];
  for (const g of groups || []) {
    const list = byOwner.get(`group:${g.id}`) || [];
    const members = (g.members || []).map((id) => store.getAgent(id)?.name).filter(Boolean);
    out.push({
      type: 'group', id: g.id, kind: 'group', name: g.name || 'Csapat', emoji: '👥', tagline: members.join(', '), label: 'Csapat',
      conversations: list, lastConversationId: list.length ? list[0].id : null
    });
  }
  return out;
}

function resolveTarget(t) {
  if (!t || !t.id) return null;
  if (t.type === 'group') {
    const g = store.getGroup(t.id);
    if (!g) return null;
    const lead = store.getAgent(g.leadId) || store.getAgent((g.memberIds || [])[0]);
    if (!lead) return null;
    return { ownerType: 'group', ownerId: g.id, wsAgentId: lead.id, name: g.name || 'Csapat' };
  }
  const a = store.getAgent(t.id);
  if (!a) return null;
  return { ownerType: 'agent', ownerId: a.id, wsAgentId: a.id, name: a.name || 'Ügynök' };
}

/* ------------------------------ tartalom -------------------------------- */
function autoTitle(text, files, url) {
  const firstLine = String(text || '').split(/\r?\n/).map((l) => l.replace(/[#>*_`]+/g, ' ').trim()).find(Boolean);
  if (firstLine) return `Megosztva: ${firstLine.slice(0, 60)}`;
  if (files && files.length) return `Megosztva: ${files[0].name || 'fájl'}`;
  if (url) { try { return `Megosztva: ${new URL(url).hostname}`; } catch (_) { return 'Megosztva: link'; } }
  return 'Megosztott tartalom';
}

// A mellékletet az ügynök munkaterületére teszi (a runner csak a munkaterületen belüli fájlt lát).
function placeFile(ws, f, idx) {
  if (!f) return null;
  const stamp = Date.now().toString(36) + '-' + (idx + 1);
  if (typeof f.content === 'string') {
    const name = safeName(f.name || 'megosztott-tartalom.md');
    const dir = path.join(ws, 'shared');
    fs.mkdirSync(dir, { recursive: true });
    const abs = path.join(dir, `${stamp}-${name}`);
    fs.writeFileSync(abs, f.content, 'utf8');
    return { name, path: path.relative(ws, abs).split(path.sep).join('/'), size: Buffer.byteLength(f.content, 'utf8'), kind: kindOf(name) };
  }
  if (f.path) {
    const abs = path.resolve(String(f.path));
    let st = null;
    try { st = fs.statSync(abs); } catch (_) { st = null; }
    if (!st || !st.isFile()) return null;
    if (st.size > MAX_FILE_BYTES) return { error: `A(z) „${path.basename(abs)}” fájl túl nagy (max. 50 MB).` };
    if (inside(abs, ws)) {
      return { name: f.name || path.basename(abs), path: path.relative(ws, abs).split(path.sep).join('/'), size: st.size, kind: kindOf(f.name || abs) };
    }
    const dir = path.join(ws, 'shared');
    fs.mkdirSync(dir, { recursive: true });
    const name = safeName(f.name || path.basename(abs));
    const dest = path.join(dir, `${stamp}-${name}`);
    fs.copyFileSync(abs, dest);
    return { name, path: path.relative(ws, dest).split(path.sep).join('/'), size: st.size, kind: kindOf(name) };
  }
  return null;
}

/*
 * send(payload, { emit, runner })
 * payload: {
 *   targets: [{ type:'agent'|'group', id, conversationId?: string|null }],
 *   text?: string, url?: string, files?: [{ name?, path? , content? }], source?: string
 * }
 * Visszatérés: { ok:true, results:[{ targetType, targetId, targetName, ok, conversationId, runId, messageId, error? }] }
 */
async function send(payload, { emit, runner } = {}) {
  const list = Array.isArray(payload && payload.targets) ? payload.targets : [];
  if (!list.length) return { ok: false, error: 'Válassz legalább egy címzettet.' };
  let text = String((payload && payload.text) || '').trim();
  const url = String((payload && payload.url) || '').trim();
  if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: 'A link csak http(s) cím lehet.' };
  if (url && !text.includes(url)) text = text ? `${text}\n\n${url}` : url;
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n…`;
  const files = (Array.isArray(payload && payload.files) ? payload.files : []).slice(0, MAX_FILES);
  if (!text && !files.length) return { ok: false, error: 'Nincs mit megosztani.' };
  if (!runner) return { ok: false, error: 'A válaszmotor nem érhető el.' };
  const source = String((payload && payload.source) || 'share').slice(0, 40);

  const results = [];
  for (const t of list.slice(0, 12)) {
    const target = resolveTarget(t);
    if (!target) { results.push({ targetType: t && t.type, targetId: t && t.id, ok: false, error: 'A címzett nem található.' }); continue; }
    try {
      const ws = store.workspaceDir(target.wsAgentId);
      const attachments = [];
      let fileError = null;
      files.forEach((f, i) => {
        const placed = placeFile(ws, f, i);
        if (placed && placed.error) fileError = placed.error;
        else if (placed) attachments.push(placed);
      });
      let conv = null;
      let created = false;
      if (t.conversationId) {
        const c = store.getConversation(t.conversationId);
        if (c && c.ownerType === target.ownerType && c.ownerId === target.ownerId) conv = c;
      }
      if (!conv) {
        conv = store.createConversation({ ownerType: target.ownerType, ownerId: target.ownerId, title: autoTitle(text, attachments, url) });
        created = true;
      }
      // Ha épp fut válasz ebben a beszélgetésben, a megosztott üzenet akkor is bekerül, a válasz pedig sorban következik.
      const userMsg = {
        id: store.uid('msg'), role: 'user', content: text, attachments, createdAt: store.now(),
        shared: { source, at: store.now(), created }
      };
      conv.messages.push(userMsg);
      conv.updatedAt = store.now();
      store.saveConversation(conv);
      if (emit) {
        emit('message:added', { conversationId: conv.id, message: userMsg });
        emit('conversations:changed', { conversationId: conv.id });
      }
      const started = runner.startTurn(conv.id, { plan: false });
      if (started && started.ok === false) {
        results.push({ targetType: target.ownerType, targetId: target.ownerId, targetName: target.name, ok: true, conversationId: conv.id, runId: null, messageId: userMsg.id, created, error: started.error || 'A válasz nem indult el.' });
      } else {
        results.push({ targetType: target.ownerType, targetId: target.ownerId, targetName: target.name, ok: true, conversationId: conv.id, runId: started && started.runId, messageId: userMsg.id, created, error: fileError || null });
      }
    } catch (err) {
      results.push({ targetType: target.ownerType, targetId: target.ownerId, targetName: target.name, ok: false, error: err.message || String(err) });
    }
  }
  const okAny = results.some((r) => r.ok);
  if (!okAny) return { ok: false, error: results[0]?.error || 'A megosztás nem sikerült.', results };
  return { ok: true, results };
}

/* --------------------------- Windows: Beérkező fájlok ------------------- */
// A Windows megosztási felület (jobb klikk → „Megosztás → TreeAI”, SendTo parancsikon) az appot
// egy fájlútvonallal indítja el. Az első példány a második példánytól megkapja az argv-t, és a
// megosztás ablakot előre kitöltve megnyitja.
function incomingFromArgv(argv, { exePath, appPath } = {}) {
  const out = [];
  const list = Array.isArray(argv) ? argv.slice(1) : [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'string') continue;
    if (raw.startsWith('-') || raw.startsWith('--')) continue;
    let p = raw.trim().replace(/^"|"$/g, '');
    if (p === '.' || p === './') continue;
    if (exePath && path.resolve(p) === path.resolve(exePath)) continue;
    if (appPath && path.resolve(p) === path.resolve(appPath)) continue;
    if (/^[a-z]+:\/\//i.test(p)) { out.push({ url: p }); continue; }
    try {
      const abs = path.resolve(p);
      if (fs.existsSync(abs)) {
        const st = fs.statSync(abs);
        if (st.isFile()) out.push({ path: abs, name: path.basename(abs), size: st.size, kind: kindOf(abs) });
        else if (st.isDirectory()) out.push({ path: abs, name: path.basename(abs), kind: 'folder' });
      }
    } catch (_) { /* nem fájl */ }
  }
  return out;
}

module.exports = { targets, send, resolveTarget, incomingFromArgv, placeFile, autoTitle, kindOf, safeName, MAX_TEXT, MAX_FILES, MAX_FILE_BYTES };
