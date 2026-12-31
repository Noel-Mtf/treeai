'use strict';
/**
 * Archívum-szerkesztő (0.3.8) – ZIP írás/olvasás az adm-zip csomaggal.
 * A RAR/7z csak olvasható (kibontás a fájlmegnyitóval); szerkesztésnél a módosított tartalomból új ZIP készül.
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
function norm(rel) { return String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.\.(\/|$)/g, ''); }
function openZip(abs) {
  if (!fs.existsSync(abs)) throw new Error('Az archívum nem található: ' + abs);
  return new AdmZip(abs);
}
function list(abs) {
  const zip = openZip(abs);
  return zip.getEntries().map((e) => ({ name: e.entryName, dir: e.isDirectory, size: e.header.size, compressed: e.header.compressedSize }));
}
function extract(abs, dest, entries = null) {
  const zip = openZip(abs);
  const wanted = entries && entries.length ? new Set(entries.map(norm)) : null;
  const root = path.resolve(dest);
  fs.mkdirSync(root, { recursive: true });
  const out = [];
  for (const e of zip.getEntries()) {
    const rel = norm(e.entryName);
    if (!rel) continue;
    if (wanted && ![...wanted].some((w) => rel === w || rel.startsWith(w.replace(/\/$/, '') + '/'))) continue;
    const target = path.resolve(root, rel);
    if (!target.startsWith(root + path.sep) && target !== root) throw new Error('Biztonsági hiba: az archívum bejegyzése kilépne a célmappából: ' + rel);
    if (e.isDirectory) { fs.mkdirSync(target, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.getData());
    out.push(rel);
  }
  return out;
}
function addFile(abs, entryName, content) {
  const zip = openZip(abs);
  const name = norm(entryName);
  if (!name) throw new Error('Hiányzó bejegyzés-név.');
  const buf = Buffer.isBuffer(content) ? content : fs.readFileSync(String(content));
  zip.addFile(name, buf);
  zip.writeZip(abs);
  return { ok: true, name, bytes: buf.length };
}
function addDir(abs, entryName) {
  const zip = openZip(abs);
  const name = norm(entryName).replace(/\/?$/, '/');
  zip.addFile(name, Buffer.alloc(0));
  zip.writeZip(abs);
  return { ok: true, name };
}
function remove(abs, entryName) {
  const zip = openZip(abs);
  const name = norm(entryName);
  const before = zip.getEntries().length;
  zip.deleteFile(name);
  const after = zip.getEntries().length;
  if (before === after) throw new Error('Nincs ilyen bejegyzés: ' + name);
  zip.writeZip(abs);
  return { ok: true, removed: before - after };
}
function rename(abs, from, to) {
  const zip = openZip(abs);
  const a = norm(from), b = norm(to);
  const entry = zip.getEntry(a);
  if (!entry) throw new Error('Nincs ilyen bejegyzés: ' + a);
  if (entry.isDirectory) throw new Error('Mappát nem lehet átnevezni ezzel az eszközzel; hozz létre újat és mozgasd a fájlokat.');
  const data = entry.getData();
  zip.deleteFile(a);
  zip.addFile(b, data);
  zip.writeZip(abs);
  return { ok: true, from: a, to: b };
}
function readEntry(abs, entryName) {
  const zip = openZip(abs);
  const entry = zip.getEntry(norm(entryName));
  if (!entry || entry.isDirectory) throw new Error('Nincs ilyen fájl a ZIP-ben: ' + entryName);
  return entry.getData();
}
function editEntry(abs, entryName, content) {
  const zip = openZip(abs);
  const name = norm(entryName);
  const entry = zip.getEntry(name);
  if (!entry || entry.isDirectory) throw new Error('Nincs ilyen fájl a ZIP-ben: ' + name);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  zip.updateFile(entry, buf);
  zip.writeZip(abs);
  return { ok: true, name, bytes: buf.length };
}
module.exports = { list, extract, addFile, addDir, remove, rename, readEntry, editEntry };
