'use strict';
/*
 * TreeAI 0.4.6 – TreeApps (app-stúdió)
 *
 * Egy ötletből (leírásból) valódi app-projekt készül három platformra, külön munkamappákban:
 *   <dataDir>/apps/<id>/android/   Kotlin + Jetpack Compose projekt (APK-t ad)
 *   <dataDir>/apps/<id>/windows/   Electron projekt (.exe-t ad electron-builderrel)
 *   <dataDir>/apps/<id>/ios/       Expo (React Native) projekt felhőbeli fordításhoz + SwiftUI forrás
 *   <dataDir>/apps/<id>/preview.html  élő, telefonkeretes előnézet
 *
 * Fordítás: buildApp() a gépen elérhető eszközökkel (gradlew + Android SDK + Java; npm + electron-builder;
 * EAS CLI felhőbeli iOS buildhez). Ha valami hiányzik, érthető magyar üzenetet ad (needs), nem kér kártyát.
 * Közzététel: a WebPages alá (pages.js), kind: 'app'.
 * Telepítés: a kész APK/.exe a Távoli elérés outboxába (remote.addOutboxFiles) vagy mappa-megnyitás.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const pages = require('./pages');
const preview = require('./preview');
const T = require('./apps-templates');

const SITE_BASE = 'https://treeai-app.web.app';
const GRADLE_SRC = path.join(__dirname, 'apps-gradle');
const PLATFORMS = ['android', 'windows', 'ios'];
const PLATFORM_LABELS = { android: 'Android APK', windows: 'Windows .exe', ios: 'iOS (felhő)' };
const MAX_LOG = 160;
const MAX_BUILD_LOG = 24000;

const S = { dataDir: '', emit: () => {}, relayOptions: {} };

function init(opts = {}) {
  S.dataDir = opts.dataDir || S.dataDir || '';
  S.relayOptions = opts.relayOptions || {};
  S.emit = typeof opts.emit === 'function' ? opts.emit : () => {};
}
function root() {
  if (!S.dataDir) throw new Error('A TreeApps tár nincs beállítva (nincs adatkönyvtár).');
  return path.join(S.dataDir, 'apps');
}
function indexFile() { return path.join(root(), 'index.json'); }
function nowMs() { return Date.now(); }
function emitChanged() { try { S.emit('apps:changed'); } catch (_) { /* ignore */ } }
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function safeId(id) { return /^[a-z0-9][a-z0-9-]{1,80}$/i.test(String(id || '')) ? String(id) : ''; }
function dirOf(id) { return path.join(root(), safeId(id) || String(id || '')); }
function slugify(text) {
  const s = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 22).replace(/-+$/g, '');
  return s || 'app';
}
function newId(title) {
  const idx = readIndex();
  const used = new Set(idx.projects.map((p) => p.id));
  for (let i = 0; i < 40; i++) {
    const id = `${slugify(title)}-${crypto.randomBytes(2).toString('hex')}`;
    if (!used.has(id) && !fs.existsSync(path.join(root(), id))) return id;
  }
  return `${slugify(title)}-${crypto.randomBytes(4).toString('hex')}`;
}
function readIndex() {
  try {
    const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
    return { projects: Array.isArray(j && j.projects) ? j.projects : [] };
  } catch (_) { return { projects: [] }; }
}
function writeIndex(idx) {
  fs.mkdirSync(root(), { recursive: true });
  const tmp = indexFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ projects: idx.projects || [] }, null, 1), 'utf8');
  fs.renameSync(tmp, indexFile());
}

/* ------------------------------ rekordok ------------------------------ */

function normalizeBuild(b) {
  if (!b || typeof b !== 'object') return null;
  return {
    at: Number(b.at) || 0, ok: !!b.ok, needs: String(b.needs || ''), message: String(b.message || '').slice(0, 600),
    log: String(b.log || '').slice(-MAX_BUILD_LOG), artifact: String(b.artifact || ''), artifactPath: String(b.artifactPath || ''),
    size: Number(b.size) || 0, seconds: Number(b.seconds) || 0, autoFixed: !!b.autoFixed
  };
}

function normalizeRecord(r) {
  const spec = T.normalizeSpec(r.spec || {});
  const builds = {};
  for (const p of PLATFORMS) { const b = normalizeBuild(r.builds && r.builds[p]); if (b) builds[p] = b; }
  return {
    id: String(r.id || ''),
    name: String(r.name || spec.name || 'Saját app').slice(0, 60),
    tagline: String(r.tagline || spec.tagline || '').slice(0, 160),
    emoji: String(r.emoji || spec.emoji || '📱').slice(0, 8),
    accent: /^#[0-9a-fA-F]{6}$/.test(String(r.accent || '')) ? r.accent : spec.accent,
    prompt: String(r.prompt || '').slice(0, 2000),
    source: String(r.source || 'template'),
    template: String(r.template || ''),
    spec: { ...spec, name: String(r.name || spec.name).slice(0, 48), tagline: String(r.tagline || spec.tagline).slice(0, 140), emoji: String(r.emoji || spec.emoji).slice(0, 8), accent: /^#[0-9a-fA-F]{6}$/.test(String(r.accent || '')) ? r.accent : spec.accent },
    createdAt: Number(r.createdAt) || 0,
    updatedAt: Number(r.updatedAt) || 0,
    published: !!r.published,
    publishedAt: Number(r.publishedAt) || 0,
    version: Number(r.version) || 0,
    url: String(r.url || ''),
    pageId: String(r.pageId || ''),
    size: Number(r.size) || 0,
    chunks: Number(r.chunks) || 0,
    sha: String(r.sha || ''),
    publishedSha: String(r.publishedSha || ''),
    builds,
    log: Array.isArray(r.log) ? r.log.slice(-MAX_LOG).map((l) => ({ at: Number(l.at) || 0, kind: String(l.kind || 'info'), text: String(l.text || '').slice(0, 600) })) : []
  };
}

function artifactOf(dir, platform) {
  const out = { artifact: '', artifactPath: '', size: 0 };
  try {
    if (platform === 'android') {
      const base = path.join(dir, 'android', 'app', 'build', 'outputs', 'apk');
      const hits = [];
      const walk = (d, depth) => {
        if (depth > 3 || !fs.existsSync(d)) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p, depth + 1);
          else if (/\.apk$/i.test(e.name)) hits.push(p);
        }
      };
      walk(base, 0);
      hits.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      if (hits.length) { out.artifact = path.basename(hits[0]); out.artifactPath = hits[0]; out.size = fs.statSync(hits[0]).size; }
    } else if (platform === 'windows') {
      const base = path.join(dir, 'windows', 'dist');
      if (fs.existsSync(base)) {
        const hits = fs.readdirSync(base).filter((n) => /\.exe$/i.test(n)).map((n) => path.join(base, n));
        hits.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
        if (hits.length) { out.artifact = path.basename(hits[0]); out.artifactPath = hits[0]; out.size = fs.statSync(hits[0]).size; }
      }
    } else if (platform === 'ios') {
      const base = path.join(dir, 'ios', 'build');
      if (fs.existsSync(base)) {
        const hits = fs.readdirSync(base).filter((n) => /\.(ipa|app|tar\.gz)$/i.test(n)).map((n) => path.join(base, n));
        if (hits.length) { out.artifact = path.basename(hits[0]); out.artifactPath = hits[0]; out.size = fs.statSync(hits[0]).size; }
      }
    }
  } catch (_) { /* ignore */ }
  return out;
}

function decorate(r) {
  const rec = normalizeRecord(r);
  const dir = path.join(root(), rec.id);
  const exists = fs.existsSync(path.join(dir, 'preview.html')) && fs.existsSync(path.join(dir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'));
  const dirty = !!(rec.published && rec.sha && rec.publishedSha && rec.sha !== rec.publishedSha);
  const artifacts = {};
  for (const p of PLATFORMS) artifacts[p] = artifactOf(dir, p);
  const builds = { ...rec.builds };
  for (const p of PLATFORMS) {
    if (artifacts[p].artifactPath) {
      const b = builds[p] || { at: 0, ok: true, needs: '', message: '', log: '', seconds: 0, autoFixed: false };
      builds[p] = { ...b, artifact: artifacts[p].artifact, artifactPath: artifacts[p].artifactPath, size: artifacts[p].size };
    }
  }
  return {
    ...rec, dir, exists, dirty, builds, artifacts,
    url: rec.published ? (rec.url || '') : '',
    screens: rec.spec.screens.map((s) => ({ title: s.title, icon: s.icon, kind: s.kind })),
    platformLabels: PLATFORM_LABELS
  };
}

function listApps() {
  return readIndex().projects.map(decorate).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
function getApp(id) {
  const key = String(id || '').trim();
  if (!key) return null;
  const rec = readIndex().projects.find((p) => p.id === key);
  return rec ? decorate(rec) : null;
}
function findApp(ref) {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const direct = getApp(raw);
  if (direct) return direct;
  const list = listApps();
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const clean = raw.toLowerCase().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/?pages\//i, '').replace(/\/+$/, '');
  let hit = list.find((p) => p.id.toLowerCase() === clean || (p.pageId && p.pageId.toLowerCase() === clean));
  if (hit) return hit;
  hit = list.find((p) => norm(p.name) === norm(raw));
  if (hit) return hit;
  hit = list.find((p) => norm(p.name).includes(norm(raw)) || norm(raw).includes(norm(p.name)));
  if (hit) return hit;
  hit = list.find((p) => path.resolve(p.dir) === path.resolve(raw) || raw.replace(/\\/g, '/').endsWith('/' + p.id));
  return hit || null;
}
function saveRecord(rec) {
  const idx = readIndex();
  const i = idx.projects.findIndex((p) => p.id === rec.id);
  const clean = normalizeRecord(rec);
  if (i >= 0) idx.projects[i] = clean; else idx.projects.push(clean);
  writeIndex(idx);
  return getApp(rec.id);
}
function addLog(rec, kind, text) {
  rec.log = Array.isArray(rec.log) ? rec.log : [];
  rec.log.push({ at: nowMs(), kind: String(kind || 'info'), text: String(text || '').slice(0, 600) });
  if (rec.log.length > MAX_LOG) rec.log = rec.log.slice(-MAX_LOG);
}

/* ------------------------------ források kiírása ------------------------------ */

function writeTree(base, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(base, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const prev = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (prev !== content) fs.writeFileSync(abs, content, 'utf8');
  }
}

function ensureGradleWrapper(androidDir) {
  const files = ['gradlew', 'gradlew.bat', path.join('gradle', 'wrapper', 'gradle-wrapper.jar'), path.join('gradle', 'wrapper', 'gradle-wrapper.properties')];
  if (!fs.existsSync(GRADLE_SRC)) return false;
  let ok = true;
  for (const f of files) {
    const src = path.join(GRADLE_SRC, f);
    const dst = path.join(androidDir, f);
    if (!fs.existsSync(src)) { ok = false; continue; }
    if (!fs.existsSync(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
  }
  try { if (process.platform !== 'win32') fs.chmodSync(path.join(androidDir, 'gradlew'), 0o755); } catch (_) { /* ignore */ }
  return ok;
}

/* A teljes projekt újraírása a spec alapján (Android, Windows, iOS, előnézet, spec.json). */
function writeSources(rec) {
  const dir = path.join(root(), rec.id);
  fs.mkdirSync(dir, { recursive: true });
  const spec = T.normalizeSpec({ ...rec.spec, name: rec.name, tagline: rec.tagline, emoji: rec.emoji, accent: rec.accent });
  const previewHtml = T.previewHtml(spec);
  fs.writeFileSync(path.join(dir, 'preview.html'), previewHtml, 'utf8');
  fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec, null, 2), 'utf8');
  /* Android: a csomagnév az app nevéből származik, ezért átnevezésnél a régi forrásmappa törlődik. */
  const androidDir = path.join(dir, 'android');
  const javaDir = path.join(androidDir, 'app', 'src', 'main', 'java');
  if (fs.existsSync(javaDir)) { try { fs.rmSync(javaDir, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
  writeTree(androidDir, T.androidFiles(spec));
  ensureGradleWrapper(androidDir);
  writeTree(path.join(dir, 'windows'), T.windowsFiles(spec));
  writeTree(path.join(dir, 'ios'), T.iosFiles(spec));
  return spec;
}

function specSha(rec) { return sha256(JSON.stringify(rec.spec || {})).slice(0, 24); }

/* ------------------------------ létrehozás / módosítás ------------------------------ */

function specFromTemplate(templateId) {
  const sp = T.templateFiles(String(templateId || ''));
  return sp ? JSON.parse(JSON.stringify(sp)) : null;
}

function baseRecord(id, spec, extra) {
  const now = nowMs();
  const rec = normalizeRecord({
    id, name: spec.name, tagline: spec.tagline, emoji: spec.emoji, accent: spec.accent, spec,
    prompt: extra.prompt || '', source: extra.source || 'template', template: extra.template || '',
    createdAt: now, updatedAt: now, published: false, version: 0, url: '', builds: {}, log: []
  });
  rec.sha = specSha(rec);
  return rec;
}

/* App létrehozása kész spec-ből vagy sablonból (az AI-t a createAppAI hívja). */
function createApp(opts = {}) {
  let spec = null; let template = String(opts.template || ''); let source = String(opts.source || '');
  if (opts.spec && typeof opts.spec === 'object') spec = T.normalizeSpec(opts.spec);
  else if (template) spec = T.normalizeSpec(specFromTemplate(template) || {});
  if (!spec) spec = T.normalizeSpec(T.TEMPLATES[0].spec);
  if (opts.name) spec.name = String(opts.name).trim().slice(0, 48) || spec.name;
  if (opts.emoji) spec.emoji = String(opts.emoji).slice(0, 8);
  if (opts.accent && /^#[0-9a-fA-F]{6}$/.test(String(opts.accent))) spec.accent = opts.accent;
  if (opts.tagline) spec.tagline = String(opts.tagline).slice(0, 140);
  if (!source) source = opts.spec ? 'ai' : 'template';
  const id = newId(spec.name);
  const rec = baseRecord(id, spec, { prompt: String(opts.prompt || '').slice(0, 2000), source, template });
  addLog(rec, 'create', `App létrehozva: ${spec.name} (${spec.screens.length} képernyő) – Android, Windows és iOS projekt kész`);
  writeSources(rec);
  const saved = saveRecord(rec);
  emitChanged();
  return saved || getApp(id);
}

/* App létrehozása leírásból: valódi modellnél AI tervezi az app-leírást, demó módban sablon. */
async function createAppAI(opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  const title = String(opts.title || '').trim();
  const template = String(opts.template || '').trim();
  let notice = '';
  if (opts.spec && typeof opts.spec === 'object') {
    return { app: createApp({ ...opts, spec: opts.spec, source: opts.source || 'ai' }), notice: '' };
  }
  if (template && !opts.useAI) {
    const app = createApp({ ...opts, template, source: 'template' });
    return { app, notice: '' };
  }
  if (!prompt && !title) throw new Error('Adj meg egy leírást, milyen app legyen.');
  let spec = null; let source = 'demo';
  try {
    const studioAi = require('./studio-ai');
    const ai = await studioAi.appsAssist({ prompt, title, model: opts.model || '' });
    if (ai && ai.ok && ai.spec) { spec = ai.spec; source = ai.source === 'llm' ? 'ai' : 'demo'; if (ai.notice) notice = ai.notice; }
    else if (ai && ai.error) notice = ai.error;
  } catch (err) { notice = (err && err.message) || String(err); }
  if (!spec) { spec = T.normalizeSpec(require('./studio-ai').appsDemoSpec(prompt, title)); source = 'demo'; }
  if (title) spec.name = title.slice(0, 48);
  const app = createApp({ ...opts, spec, source, template: '' });
  return { app, notice };
}

function updateApp(ref, patch = {}) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  const cur = normalizeRecord(rec);
  const sp = patch.spec && typeof patch.spec === 'object' ? patch.spec : null;
  const nextSpec = sp ? T.normalizeSpec({ ...cur.spec, ...sp }) : cur.spec;
  // Ha a módosítás a specifikáción keresztül érkezik (pl. az AI átnevezi vagy átszínezi az appot),
  // a rekord fejlécében lévő név, szín és emoji is kövesse azt.
  const patchName = patch.name != null && String(patch.name).trim() ? String(patch.name) : (sp && sp.name && String(sp.name).trim() ? String(sp.name) : '');
  const patchEmoji = patch.emoji != null && String(patch.emoji).trim() ? String(patch.emoji) : (sp && sp.emoji ? String(sp.emoji) : '');
  const patchAccent = patch.accent != null && /^#[0-9a-fA-F]{6}$/.test(String(patch.accent)) ? String(patch.accent)
    : (sp && sp.accent && /^#[0-9a-fA-F]{6}$/.test(String(sp.accent)) ? String(sp.accent) : '');
  const merged = normalizeRecord({
    ...cur,
    name: patchName ? patchName.trim().slice(0, 48) : cur.name,
    tagline: patch.tagline != null ? String(patch.tagline).slice(0, 140) : (sp && sp.tagline != null && patch.spec ? String(sp.tagline).slice(0, 140) : cur.tagline),
    emoji: patchEmoji ? patchEmoji.slice(0, 8) : cur.emoji,
    accent: patchAccent || cur.accent,
    spec: nextSpec,
    prompt: patch.prompt != null ? String(patch.prompt).slice(0, 2000) : cur.prompt
  });
  merged.spec = { ...merged.spec, name: merged.name, tagline: merged.tagline, emoji: merged.emoji, accent: merged.accent };
  merged.sha = specSha(merged);
  merged.updatedAt = nowMs();
  addLog(merged, 'edit', patch.note ? String(patch.note).slice(0, 300) : 'Az app forrásai frissültek');
  writeSources(merged);
  saveRecord(merged);
  emitChanged();
  return getApp(merged.id);
}

/* AI-s módosítás: a leírás alapján az app-leírás (spec) változik, majd a források újraíródnak. */
async function aiEditApp(ref, instruction, opts = {}) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  const text = String(instruction || '').trim();
  if (!text) throw new Error('Írd le, mit módosítsunk az appon.');
  const studioAi = require('./studio-ai');
  const ai = await studioAi.appsAssist({ currentSpec: rec.spec, instruction: text, prompt: text, model: opts.model || '' });
  if (!ai || !ai.ok || !ai.spec) throw new Error((ai && ai.error) || 'Az AI nem tudta módosítani az appot.');
  const out = updateApp(rec.id, { spec: ai.spec, note: `AI módosítás: ${text.slice(0, 200)}` });
  return { app: out, notice: ai.notice || '', source: ai.source };
}

/* ------------------------------ fordítás (build) ------------------------------ */

function tail(s, n) {
  const t = String(s || '');
  return t.length > (n || MAX_BUILD_LOG) ? t.slice(-(n || MAX_BUILD_LOG)) : t;
}

function which(cmd) {
  try {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    if (r.status === 0 && String(r.stdout || '').trim()) return String(r.stdout).trim().split(/\r?\n/)[0];
  } catch (_) { /* ignore */ }
  return '';
}

function findJava() {
  const cands = [];
  if (process.env.JAVA_HOME) cands.push(path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'));
  const w = which('java');
  if (w) cands.push(w);
  for (const c of cands) { if (c && fs.existsSync(c)) return { exe: c, home: path.dirname(path.dirname(c)) }; }
  return null;
}

function findAndroidSdk(projectDir) {
  const cands = [];
  if (process.env.ANDROID_HOME) cands.push(process.env.ANDROID_HOME);
  if (process.env.ANDROID_SDK_ROOT) cands.push(process.env.ANDROID_SDK_ROOT);
  try {
    const lp = path.join(projectDir, 'local.properties');
    if (fs.existsSync(lp)) { const m = fs.readFileSync(lp, 'utf8').match(/sdk\.dir\s*=\s*(.+)/); if (m) cands.push(m[1].trim().replace(/\\\\/g, '\\')); }
  } catch (_) { /* ignore */ }
  const home = process.env.HOME || process.env.USERPROFILE || '';
  if (home) {
    cands.push(path.join(home, 'Android', 'Sdk'), path.join(home, 'Library', 'Android', 'sdk'), path.join(home, 'AppData', 'Local', 'Android', 'Sdk'));
  }
  if (process.env.LOCALAPPDATA) cands.push(path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'));
  for (const c of cands) { try { if (c && fs.existsSync(path.join(c, 'platforms'))) return c; } catch (_) { /* ignore */ } }
  return '';
}

function run(cmd, args, opts = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd, env: opts.env || process.env, encoding: 'utf8',
    maxBuffer: 48 * 1024 * 1024, timeout: opts.timeout || 15 * 60 * 1000,
    shell: process.platform === 'win32', windowsHide: true
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  return { code: r.status == null ? -1 : r.status, out, seconds: Math.round((Date.now() - t0) / 100) / 10, error: r.error ? String(r.error.message || r.error) : '' };
}

/* Ismert hibák felismerése és magyar magyarázat. */
function diagnose(platform, log) {
  const t = String(log || '');
  if (/Could not resolve|Could not GET|No cached version/i.test(t)) return 'Hiányzó függőség vagy nincs internet a fordítás közben (Gradle letöltés).';
  if (/SDK location not found|ANDROID_HOME|sdk\.dir/i.test(t)) return 'Az Android SDK helye nincs beállítva (ANDROID_HOME vagy android/local.properties).';
  if (/Unsupported class file major version|invalid source release|UnsupportedClassVersion/i.test(t)) return 'A Java verzió nem megfelelő: Java 17 kell a fordításhoz.';
  if (/e: file:\/\/|Compilation error|Unresolved reference/i.test(t)) return 'Kotlin fordítási hiba – a generált forrás újraírása a specből javíthatja (próbáld újra).';
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|network/i.test(t)) return 'Hálózati hiba a fordítás közben.';
  if (platform === 'windows' && /electron-builder|Cannot find module/i.test(t)) return 'Hiányzó csomag (node_modules) – az npm install nem futott le.';
  if (platform === 'ios' && /not logged in|EXPO_TOKEN|login/i.test(t)) return 'Az Expo/EAS fiók nincs bejelentkezve (ingyenes fiók kell hozzá).';
  return '';
}

function recordBuild(rec, platform, build) {
  const idx = readIndex();
  const target = idx.projects.find((p) => p.id === rec.id);
  if (!target) return;
  target.builds = target.builds || {};
  target.builds[platform] = normalizeBuild(build);
  target.updatedAt = nowMs();
  writeIndex(idx);
}

function buildAndroid(rec) {
  const dir = path.join(rec.dir, 'android');
  if (!fs.existsSync(path.join(dir, 'gradlew')) && !fs.existsSync(path.join(dir, 'gradlew.bat'))) ensureGradleWrapper(dir);
  const java = findJava();
  if (!java) {
    return { ok: false, needs: 'java', message: 'A fordítás Java 17-et igényel, ami ezen a gépen nem található. Telepítsd az ingyenes JDK 17-et (adoptium.net), vagy nyisd meg az android/ mappát Android Studióban. A projekt kész, bármikor fordítható.' };
  }
  const sdk = findAndroidSdk(dir);
  if (!sdk) {
    return { ok: false, needs: 'android-sdk', message: 'Android SDK nem található ezen a gépen (ANDROID_HOME). A projekt kész az android/ mappában: Android Studióval vagy a parancssori SDK-val egy lépésben APK lesz belőle. Alternatíva: töltsd fel a mappát GitHubra, és az Actions ingyen fordít APK-t.' };
  }
  const gradlew = path.join(dir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  if (!fs.existsSync(gradlew)) {
    return { ok: false, needs: 'gradle', message: 'A generált projektben nincs Gradle wrapper (gradlew). Telepítsd a Gradle-t, vagy nyisd meg a mappát Android Studióban.' };
  }
  const env = { ...process.env, JAVA_HOME: java.home, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk, PATH: `${path.join(java.home, 'bin')}${path.delimiter}${process.env.PATH || ''}` };
  const r = run(gradlew, ['assembleDebug', '--console=plain'], { cwd: dir, env, timeout: 15 * 60 * 1000 });
  const log = tail(r.out + (r.error ? `\n${r.error}` : ''));
  try { fs.writeFileSync(path.join(rec.dir, 'build-android.log'), log, 'utf8'); } catch (_) { /* ignore */ }
  const art = artifactOf(rec.dir, 'android');
  if (r.code === 0 && art.artifactPath) {
    return { ok: true, log, seconds: r.seconds, artifact: art.artifact, artifactPath: art.artifactPath, size: art.size, message: `Elkészült: ${art.artifact}` };
  }
  const hint = diagnose('android', log);
  return { ok: false, log, seconds: r.seconds, message: hint || 'Az Android fordítás hibával állt le. A részletes napló a projekt mappájában (build-android.log) és a stúdió naplójában látszik.' };
}

function buildWindows(rec) {
  const dir = path.join(rec.dir, 'windows');
  const npm = which('npm');
  if (!npm) {
    return { ok: false, needs: 'node', message: 'A Windows .exe fordításhoz Node.js kell (ingyenes: nodejs.org). A projekt kész a windows/ mappában: Node.js-szel a build-windows.bat (vagy npm install && npm run dist) elkészíti az .exe-t. Fejlesztés közben npm start-tal azonnal fut.' };
  }
  const env = { ...process.env };
  let log = ''; let seconds = 0;
  const nm = path.join(dir, 'node_modules');
  if (!fs.existsSync(nm)) {
    const ins = run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], { cwd: dir, env, timeout: 12 * 60 * 1000 });
    log += ins.out + (ins.error ? `\n${ins.error}` : ''); seconds += ins.seconds;
    if (ins.code !== 0) {
      const t = tail(log);
      try { fs.writeFileSync(path.join(rec.dir, 'build-windows.log'), t, 'utf8'); } catch (_) { /* ignore */ }
      return { ok: false, log: t, seconds, message: diagnose('windows', t) || 'Az npm install nem sikerült (hálózat vagy hiányzó Node.js).' };
    }
  }
  const dist = run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dist'], { cwd: dir, env, timeout: 15 * 60 * 1000 });
  log += dist.out + (dist.error ? `\n${dist.error}` : ''); seconds += dist.seconds;
  const t = tail(log);
  try { fs.writeFileSync(path.join(rec.dir, 'build-windows.log'), t, 'utf8'); } catch (_) { /* ignore */ }
  const art = artifactOf(rec.dir, 'windows');
  if (dist.code === 0 && art.artifactPath) {
    return { ok: true, log: t, seconds, artifact: art.artifact, artifactPath: art.artifactPath, size: art.size, message: `Elkészült: ${art.artifact}` };
  }
  return { ok: false, log: t, seconds, message: diagnose('windows', t) || 'A Windows .exe fordítása hibával állt le (a napló a stúdióban és a windows/ mappában).' };
}

function buildIos(rec) {
  const dir = path.join(rec.dir, 'ios');
  const token = process.env.EXPO_TOKEN || '';
  const npx = which('npx');
  if (!token || !npx) {
    return { ok: false, needs: 'expo', message: 'Az iOS app felhőben fordul: az ingyenes Expo/EAS fiókkal (kártya és telefonszám nélkül) a TreeAI elkészíti a buildet. Most nincs bejelentkezve Expo fiók (EXPO_TOKEN), ezért a projekt kész a ios/ mappában: npx eas build -p ios --profile preview. Előnézet: npx expo start. A végleges iPhone-telepítés/App Store Apple Developer Programot igényel (99 USD/év, kártya) – ezt a TreeAI nem kéri.' };
  }
  const r = run(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', 'eas-cli@latest', 'build', '-p', 'ios', '--profile', 'preview', '--non-interactive'], { cwd: dir, env: { ...process.env, EXPO_TOKEN: token }, timeout: 20 * 60 * 1000 });
  const t = tail(r.out + (r.error ? `\n${r.error}` : ''));
  try { fs.writeFileSync(path.join(rec.dir, 'build-ios.log'), t, 'utf8'); } catch (_) { /* ignore */ }
  if (r.code === 0) {
    const url = (t.match(/https:\/\/expo\.dev\/[^\s]+/i) || [])[0] || '';
    return { ok: true, log: t, seconds: r.seconds, message: 'Az iOS build elindult a felhőben.' + (url ? ` Állapot és letöltés: ${url}` : ''), artifact: url };
  }
  return { ok: false, log: t, seconds: r.seconds, message: diagnose('ios', t) || 'Az iOS felhőbeli build nem indult el (Expo/EAS fiók, hálózat).' };
}

/* Fordítás. autoFix: hiba után a források újraíródnak a specből, és még egyszer próbálja (automatikus hibajavítás). */
function buildApp(ref, platform, opts = {}) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  const plat = PLATFORMS.includes(String(platform)) ? String(platform) : 'android';
  writeSources(rec);
  addLog(rec, 'build', `Fordítás indult: ${PLATFORM_LABELS[plat]}`);
  let res = plat === 'android' ? buildAndroid(rec) : plat === 'windows' ? buildWindows(rec) : buildIos(rec);
  let autoFixed = false;
  const retriable = res.ok === false && !res.needs && /Kotlin|Gradle|Compilation|Unresolved|Could not/i.test(String(res.log || '') + ' ' + String(res.message || ''));
  if (!res.ok && retriable && opts.autoFix !== false) {
    writeSources(rec);
    res = plat === 'android' ? buildAndroid(rec) : plat === 'windows' ? buildWindows(rec) : buildIos(rec);
    autoFixed = true;
  }
  const build = { at: nowMs(), ok: !!res.ok, needs: res.needs || '', message: res.message || '', log: tail(res.log || '', MAX_BUILD_LOG), artifact: res.artifact || '', artifactPath: res.artifactPath || '', size: Number(res.size) || 0, seconds: Number(res.seconds) || 0, autoFixed };
  recordBuild(rec, plat, build);
  const after = getApp(rec.id);
  const rec2 = normalizeRecord(after);
  addLog(rec2, res.ok ? 'ok' : 'error', `${PLATFORM_LABELS[plat]}: ${res.ok ? (res.message || 'kész') : (res.message || 'hiba')}${autoFixed ? ' (automatikus javítás után)' : ''}`);
  saveRecord(rec2);
  emitChanged();
  return { ...build, app: getApp(rec.id) };
}

/* ------------------------------ telepítés, export, előnézet ------------------------------ */

function artifactFor(rec, platform) {
  const plat = PLATFORMS.includes(String(platform)) ? String(platform) : 'android';
  const art = artifactOf(rec.dir, plat);
  return { plat, ...art };
}

/* Telepítés: a kész APK/.exe a Távoli elérés outboxába kerül (a telefon letölti), vagy a mappa nyílik meg. */
function installApp(ref, platform, opts = {}) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  const art = artifactFor(rec, platform);
  if (!art.artifactPath) {
    const label = PLATFORM_LABELS[art.plat];
    return { ok: false, error: art.plat === 'ios' ? 'iOS: a kész build az Expo/EAS oldaláról tölthető le (az ingyenes fiókkal).' : `Még nincs kész ${label}. Előbb fordítsd le („Fordítás”).` };
  }
  let outbox = [];
  try {
    const remote = require('./remote');
    if (opts.toRemote !== false && remote && typeof remote.addOutboxFiles === 'function') {
      const added = remote.addOutboxFiles([art.artifactPath]);
      outbox = Array.isArray(added) ? added : [];
    }
  } catch (_) { outbox = []; }
  const rec2 = normalizeRecord(rec);
  addLog(rec2, 'install', `${art.artifact} elküldve a telefonra (Távoli elérés)` + (outbox.length ? '' : ' – nincs párosított telefon, a mappa nyílik meg'));
  saveRecord(rec2);
  emitChanged();
  return { ok: true, method: outbox.length ? 'remote' : 'folder', artifact: art.artifact, path: art.artifactPath, size: art.size, files: outbox };
}

function exportZip(ref, platform) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  const plat = PLATFORMS.includes(String(platform)) ? String(platform) : 'android';
  const src = path.join(rec.dir, plat);
  if (!fs.existsSync(src)) throw new Error('A projektben nincs ' + plat + ' mappa.');
  const outDir = path.join(rec.dir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `${rec.id}-${plat}.zip`);
  const zip = new AdmZip();
  const skip = (rel) => /(^|[\\/])(node_modules|\.gradle|\.kotlin|build|dist)([\\/]|$)/.test(rel);
  zip.addLocalFolder(src, plat, (p) => !skip(p));
  zip.writeZip(out);
  return { ok: true, path: out, size: fs.statSync(out).size };
}

async function previewApp(ref) {
  const rec = findApp(ref);
  if (!rec) return { ok: false, error: 'Nincs ilyen TreeApp.' };
  const file = path.join(rec.dir, 'preview.html');
  if (!fs.existsSync(file)) writeSources(rec);
  const res = await preview.previewFile(file);
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Az előnézet nem indult el.' };
  return { ...res, appId: rec.id, title: rec.name, url: res.url };
}

function appExtra(rec) {
  return { kind: 'app', appId: rec.id, appName: rec.name, emoji: rec.emoji || '📱', accent: rec.accent || '#2563eb', screens: rec.spec.screens.length };
}

async function publishApp(ref) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  const file = path.join(rec.dir, 'preview.html');
  if (!fs.existsSync(file)) throw new Error('A projekt mappájában nincs előnézet – hozd létre újra az appot.');
  const html = fs.readFileSync(file, 'utf8');
  const desc = rec.tagline || `${rec.name} – TreeAI TreeApps app`;
  let pageId = rec.pageId || '';
  const prec = pageId ? pages.getPage(pageId) : null;
  if (prec && prec.exists) {
    fs.writeFileSync(path.join(prec.dir, 'index.html'), html, 'utf8');
    pages.updatePageMeta(prec.id, { title: rec.name, description: desc });
    pageId = prec.id;
  } else {
    const created = pages.createPage({ title: rec.name, description: desc, html });
    pageId = created.id;
    fs.writeFileSync(path.join(created.dir, 'index.html'), html, 'utf8');
  }
  const pub = await pages.publishPage(pageId, appExtra(rec));
  const now = nowMs();
  const idx = readIndex();
  const target = idx.projects.find((p) => p.id === rec.id);
  if (target) {
    Object.assign(target, {
      published: true, publishedAt: rec.publishedAt || now, version: Number(pub.version) || 1,
      url: pages.publicUrl(pageId), pageId, size: Number(pub.size) || 0, chunks: Number(pub.chunks) || 0,
      publishedSha: rec.sha, sha: rec.sha, updatedAt: now
    });
    writeIndex(idx);
  }
  const rec2 = normalizeRecord(getApp(rec.id));
  addLog(rec2, 'publish', `Közzétéve: ${pages.publicUrl(pageId)}`);
  saveRecord(rec2);
  emitChanged();
  const out = getApp(rec.id);
  return { ...out, url: pages.publicUrl(pageId) };
}

async function unpublishApp(ref) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  if (rec.pageId) { try { await pages.unpublishPage(rec.pageId); } catch (_) { /* a helyi állapot akkor is frissül */ } }
  const idx = readIndex();
  const target = idx.projects.find((p) => p.id === rec.id);
  if (target) { target.published = false; target.url = ''; target.updatedAt = nowMs(); writeIndex(idx); }
  emitChanged();
  return { ...getApp(rec.id), published: false, url: '' };
}

async function deleteApp(ref, { remote = true } = {}) {
  const rec = findApp(ref);
  if (!rec) throw new Error('Nincs ilyen TreeApp: ' + ref);
  let remoteOk = false; let remoteError = '';
  if (rec.pageId) {
    try {
      const r = await pages.deletePage(rec.pageId, { remote });
      remoteOk = !!(r && r.remoteOk);
      remoteError = (r && r.remoteError) || '';
    } catch (err) { remoteError = (err && err.message) || String(err); }
  }
  const idx = readIndex();
  idx.projects = idx.projects.filter((p) => p.id !== rec.id);
  writeIndex(idx);
  try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  emitChanged();
  return { ok: true, id: rec.id, removed: true, pageId: rec.pageId || '', remoteOk, remoteError };
}

function getState() {
  return {
    ok: true,
    root: S.dataDir ? root() : '',
    siteBase: SITE_BASE,
    platforms: PLATFORMS.map((p) => ({ id: p, label: PLATFORM_LABELS[p] })),
    ideas: T.IDEAS,
    templates: T.TEMPLATES.map((t) => ({ id: t.id, emoji: t.emoji, title: t.title, desc: t.desc })),
    projects: listApps()
  };
}

module.exports = {
  init, root, getState,
  listApps, getApp, findApp, createApp, createAppAI, updateApp, aiEditApp, deleteApp,
  buildApp, installApp, exportZip, previewApp, publishApp, unpublishApp,
  PLATFORMS, PLATFORM_LABELS,
  _build: { slugify, newId, writeSources, artifactOf, findJava, findAndroidSdk, diagnose, ensureGradleWrapper, specSha }
};
