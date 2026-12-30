'use strict';
/* Önellenőrzés és elakadás-észlelés (0.3.0).
 *
 * Minden eszközhívás után a futtató megnézi, tényleg megtörtént-e, amit az eszköz állít:
 * létrejött-e a fájl a megfelelő tartalommal, bekerült-e a Fájltudásba, megváltozott-e a
 * szerkesztő dokumentuma, betöltött-e az oldal a böngészőben. Ha nem, és a hiba átmenetinek
 * tűnik, a futtató magától újrapróbálja; ha végleg nem sikerül, a modell megkapja az
 * ellenőrzés eredményét, és kijavíthatja.
 *
 * A detectBlocked azt ismeri fel, ha az oldal CAPTCHA-t vagy bejelentkezést kér: ilyenkor
 * a futás megáll, a felhasználó értesítést kap, és a válasza után folytatódik.
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const fk = require('./fileknowledge');
const ed = require('./editor');

function absOf(agentId, p) {
  const ws = store.workspaceDir(agentId);
  const raw = String(p || '');
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(ws, raw);
}

function parseJson(text) {
  try { const v = JSON.parse(String(text || '')); return v && typeof v === 'object' ? v : null; } catch (_) { return null; }
}

const OK = { ok: true, retryable: false };

/* Egy eszközhívás eredményének ellenőrzése.
 * Visszatérés: { ok, reason?, retryable? } */
function verifyTool({ name, args = {}, result = '', agent = {}, ctx = {} } = {}) {
  const text = String(result === null || result === undefined ? '' : result);
  const a = args || {};
  const agentId = agent.id || 'byte';
  const failed = (reason, retryable = false) => ({ ok: false, reason, retryable: !!retryable });
  try {
    if (name === 'write_file') {
      const parsed = parseJson(text);
      if (!parsed || !parsed.ok) return failed(text || 'A fájl írása nem sikerült.', true);
      const abs = absOf(agentId, parsed.path || a.path);
      if (!fs.existsSync(abs)) return failed(`A fájl nem jött létre: ${abs}`, true);
      const stat = fs.statSync(abs);
      if (!stat.isFile()) return failed(`A cél nem fájl: ${abs}`, true);
      const expected = String(a.content === undefined || a.content === null ? '' : a.content);
      const expectedBytes = Buffer.byteLength(expected, 'utf8');
      if (Number(parsed.bytes) !== expectedBytes || stat.size !== expectedBytes) {
        return failed(`A fájl mérete nem egyezik (várt ${expectedBytes} bájt, a lemezen ${stat.size} bájt).`, true);
      }
      if (expected.length <= 500000) {
        const disk = fs.readFileSync(abs, 'utf8');
        if (disk !== expected) return failed('A fájl tartalma eltér a leírttól.', true);
      }
      return { ok: true, detail: `${path.basename(abs)} ellenőrizve (${stat.size} bájt)` };
    }

    if (name === 'delete_file') {
      if (/^Hiba:/i.test(text)) return failed(text, false);
      const abs = absOf(agentId, a.path);
      if (fs.existsSync(abs)) return failed(`A fájl még létezik: ${abs}`, true);
      return { ok: true, detail: 'a fájl valóban eltűnt' };
    }

    if (name === 'fk_write') {
      if (/^Hiba:/i.test(text)) return failed(text, true);
      if (!/Elmentve a Fájltudásba/.test(text)) return failed('A Fájltudás nem igazolta a mentést.', true);
      const expected = String(a.content === undefined || a.content === null ? '' : a.content);
      try {
        const file = fk.read(a.path);
        if (file.kind !== 'text') return failed('A Fájltudásba nem szövegfájl került.', true);
        if (String(file.text || '') !== expected) return failed('A Fájltudásban lévő tartalom eltér a leírttól.', true);
        return { ok: true, detail: `${a.path} ellenőrizve a Fájltudásban` };
      } catch (err) { return failed(`A fájl nem található a Fájltudásban: ${err.message || err}`, true); }
    }

    if (name === 'editor_edit' || name === 'editor_write' || name === 'editor_save') {
      if (/^Hiba:/i.test(text)) return failed(text, false);
      const docId = ctx.docId || (ctx.findDoc ? ctx.findDoc(a.id) : null);
      if (name === 'editor_write' && !a.id) {
        if (!/Új dokumentum létrehozva/.test(text)) return failed('Az új dokumentum nem jött létre.', true);
        return OK;
      }
      const doc = docId ? ed.get(docId) : null;
      if (!doc) return failed('A szerkesztő dokumentuma nem található.', false);
      if (name === 'editor_write') {
        const expected = String(a.content === undefined || a.content === null ? '' : a.content);
        if (doc.content !== expected) return failed('A dokumentum tartalma nem egyezik a leírttal.', true);
        return { ok: true, detail: `${doc.name}: ${doc.content.length} karakter ellenőrizve` };
      }
      if (name === 'editor_edit') {
        const content = String(doc.content || '');
        const find = a.find === undefined || a.find === null ? '' : String(a.find);
        const replace = a.replace === undefined || a.replace === null ? '' : String(a.replace);
        if (find && !replace.includes(find) && content.includes(find)) return failed('A keresett szöveg még benne van a dokumentumban.', true);
        if (replace && !content.includes(replace)) return failed('A beírt új szöveg nem található a dokumentumban.', true);
        return { ok: true, detail: `${doc.name} módosítva és ellenőrizve` };
      }
      if (name === 'editor_save') {
        const p = doc.path;
        if (!p || !fs.existsSync(p)) return failed('A mentett fájl nem található a lemezen.', true);
        return { ok: true, detail: `${p} létezik a lemezen` };
      }
    }

    if (name === 'note_create' || name === 'note_update') {
      const parsed = parseJson(text);
      if (!parsed || !parsed.ok) return failed(text || 'A jegyzet művelet nem sikerült.', false);
      const state = store.getNotesState();
      const note = state.notes.find((n) => n.id === parsed.id);
      if (!note) return failed('A jegyzet nem található.', true);
      if (name === 'note_update' && a.body !== undefined && String(note.body) !== String(a.body)) return failed('A jegyzet tartalma nem egyezik a leírttal.', true);
      return { ok: true, detail: 'jegyzet ellenőrizve' };
    }

    if (name === 'browser') {
      const action = a.action || '';
      if (action === 'screenshot') {
        const p = parseJson(text);
        if (!p || !p.ok) return failed(text || 'A képernyőkép nem készült el.', true);
        const abs = absOf(agentId, p.path);
        if (!fs.existsSync(abs)) return failed('A képernyőkép fájlja nem jött létre.', true);
        return { ok: true, detail: 'képernyőkép elmentve' };
      }
      if (/^Hiba:/i.test(text)) return failed(text, ['navigate', 'read', 'reload', 'back', 'forward'].includes(action));
      const page = parseJson(text);
      if (['navigate', 'read', 'reload', 'back', 'forward'].includes(action)) {
        if (!page) return failed('A böngésző nem adott vissza oldaladatot.', true);
        const url = String(page.url || '');
        const title = String(page.title || '');
        const body = String(page.text || '');
        if (!url || url === 'about:blank') return failed('Az oldal nem töltődött be (üres cím).', true);
        if (page.error) return failed(String(page.error), true);
        if (!title && !body.trim()) return failed('Az oldal üresnek tűnik (nincs cím és nincs szöveg).', true);
        return { ok: true, detail: `az oldal betöltve: ${title || url}` };
      }
      return OK;
    }

    if (name === 'web_fetch') {
      if (/^Hiba:/i.test(text)) return failed(text, true);
      if (!/^(Oldal:|URL:)/m.test(text)) return failed('Az oldal tartalma nem érkezett meg.', true);
      return OK;
    }

    if (name === 'run_shell') {
      if (/Kilépési kód: 0\b/.test(text)) return { ok: true, detail: 'a parancs 0 kóddal lefutott' };
      const m = /Kilépési kód: (\d+)/.exec(text);
      return failed(m ? `A parancs ${m[1]} kóddal tért vissza.` : 'A parancs eredménye nem ellenőrizhető.', false);
    }

    if (/^Hiba:/i.test(text)) return failed(text, false);
    return OK;
  } catch (err) {
    return failed(`Az ellenőrzés hibára futott: ${err.message || err}`, false);
  }
}

/* Elakadás észlelése a böngésző eredményéből (CAPTCHA, robotvédelem, bejelentkezés). */
const CAPTCHA_RE = /(captcha|recaptcha|hcaptcha|i'?m not a robot|nem vagyok robot|verify you are human|verify that you are human|emberi ellenőrzés|ellenőrizze, hogy ember|cf-challenge|challenge-platform|checking your browser|just a moment|attention required|ddos-guard|robot check|bot detection|are you a robot)/i;
const LOGIN_URL_RE = /(login|signin|sign-in|sign_in|auth|account|belepes|bejelentkez|session|sso)/i;
const LOGIN_TITLE_RE = /(bejelentkez|jelentkezz be|log ?in|sign ?in|belépés|login|hozzáférés megtagadva|access denied)/i;

function detectBlocked({ name, args = {}, result = '' } = {}) {
  if (name !== 'browser') return null;
  const action = args.action || '';
  if (!['navigate', 'read', 'reload', 'back', 'forward'].includes(action)) return null;
  const page = parseJson(result);
  if (!page) return null;
  const url = String(page.url || '');
  const title = String(page.title || '');
  const text = String(page.text || '');
  const hay = `${title}\n${text}`;
  if (CAPTCHA_RE.test(hay)) {
    return { kind: 'captcha', reason: `Az oldal robotvédelmet / CAPTCHA-t kér (${title || url}). Oldd meg a Böngésző panelen, majd folytasd.`, url };
  }
  if ((LOGIN_URL_RE.test(url) || LOGIN_TITLE_RE.test(title)) && LOGIN_TITLE_RE.test(hay)) {
    return { kind: 'login', reason: `Az oldal bejelentkezést kér (${title || url}). Jelentkezz be a Böngésző panelen, majd folytasd.`, url };
  }
  return null;
}

module.exports = { verifyTool, detectBlocked, absOf, CAPTCHA_RE, LOGIN_URL_RE };
