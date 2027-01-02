'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { getPaths } = require('./config');
const { readJson, writeJson } = require('./store');

let safeStorage = null;
let vault = { providerApiKey: null, providerKeys: {}, searchApiKey: null, speechApiKey: null, webdavPassword: null, secrets: [], blobs: {} };

function initVault() {
  try {
    // Electron csak app-kész állapotban adja a safeStorage-t; a teszteknél hiányozhat.
    safeStorage = require('electron').safeStorage;
  } catch (_) {
    safeStorage = null;
  }
  vault = readJson(getPaths().files.vault, { providerApiKey: null, secrets: [] });
  if (!Array.isArray(vault.secrets)) vault.secrets = [];
  if (!vault.blobs || typeof vault.blobs !== 'object') vault.blobs = {};
  if (!vault.providerKeys || typeof vault.providerKeys !== 'object') vault.providerKeys = {};
  return vault;
}

function canEncrypt() {
  try { return !!(safeStorage && safeStorage.isEncryptionAvailable()); } catch (_) { return false; }
}

function seal(text) {
  if (canEncrypt()) return 'safe:' + safeStorage.encryptString(text).toString('base64');
  // Ha az operációs rendszer kulcstárolója nem érhető el, legalább ne olvasható szövegként álljon.
  return 'b64:' + Buffer.from(text, 'utf8').toString('base64');
}

function unseal(payload) {
  if (!payload) return null;
  if (payload.startsWith('safe:')) {
    if (!safeStorage) throw new Error('A titkosított tároló most nem érhető el.');
    return safeStorage.decryptString(Buffer.from(payload.slice(5), 'base64'));
  }
  if (payload.startsWith('b64:')) return Buffer.from(payload.slice(4), 'base64').toString('utf8');
  return null;
}

function save() { writeJson(getPaths().files.vault, vault); }

/*
 * API kulcsok (0.3.6): a „providerApiKey” az aktív (Beállításokban kiválasztott) szolgáltató kulcsa,
 * a „providerKeys” pedig szolgáltatónként (preset azonosítóval, pl. openai, nvidia, gemini) őrzi
 * a kulcsokat, így a chatenkénti modellváltásnál („preset|modell”) a megfelelő kulcs használható.
 * Mindkettő ugyanúgy titkosítva (safeStorage / b64) kerül a vault.json-ba.
 */
function setProviderKey(key, preset = '') {
  const value = String(key || '').trim();
  const id = String(preset || '').trim();
  if (id) {
    if (!vault.providerKeys || typeof vault.providerKeys !== 'object') vault.providerKeys = {};
    if (value) vault.providerKeys[id] = seal(value); else delete vault.providerKeys[id];
  } else {
    vault.providerApiKey = value ? seal(value) : null;
  }
  save();
  return true;
}

function hasProviderKey(preset = '') {
  const id = String(preset || '').trim();
  if (id) return !!(vault.providerKeys && vault.providerKeys[id]);
  return !!vault.providerApiKey;
}

function getProviderKey(preset = '') {
  const id = String(preset || '').trim();
  const payload = id ? (vault.providerKeys && vault.providerKeys[id]) : vault.providerApiKey;
  if (!payload) return '';
  try { return unseal(payload) || ''; } catch (_) { return ''; }
}

/** Mely szolgáltatókhoz van mentett kulcs (preset azonosítók listája). */
function providerKeyPresets() { return Object.keys(vault.providerKeys || {}).filter((id) => !!vault.providerKeys[id]); }

function setSearchKey(key) {
  const value = String(key || '').trim();
  vault.searchApiKey = value ? seal(value) : null;
  save();
  return true;
}
function hasSearchKey() { return !!vault.searchApiKey; }
function getSearchKey() {
  if (!vault.searchApiKey) return '';
  try { return unseal(vault.searchApiKey) || ''; } catch (_) { return ''; }
}
/*
 * 0.7.1: a felhasználó saját beszédleírás-kulcsa (Beállítások → Adatok → Beszédleírás és felolvasás).
 * Ugyanúgy titkosítva őrizzük, mint a többi kulcsot. A beépített (build) kulcs NEM itt van, hanem a
 * build-secrets-ben, és soha nem kerül a beállításokba, a szinkronba vagy a naplókba.
 */
function setSpeechKey(key) {
  const value = String(key || '').trim();
  vault.speechApiKey = value ? seal(value) : null;
  save();
  return true;
}
function hasSpeechKey() { return !!vault.speechApiKey; }
function getSpeechKey() {
  if (!vault.speechApiKey) return '';
  try { return unseal(vault.speechApiKey) || ''; } catch (_) { return ''; }
}
function setWebdavPassword(password) {
  const value = String(password || '');
  vault.webdavPassword = value ? seal(value) : null;
  save();
  return true;
}
function hasWebdavPassword() { return !!vault.webdavPassword; }
function getWebdavPassword() {
  if (!vault.webdavPassword) return '';
  try { return unseal(vault.webdavPassword) || ''; } catch (_) { return ''; }
}
function addSecret({ label, kind = 'password', agentId = null, fields, selectors = null }) {
  const id = 'sec_' + crypto.randomBytes(6).toString('hex');
  const fieldMeta = Object.keys(fields || {}).map((key) => ({ key, type: key.toLowerCase().includes('password') || key === 'cvc' || key === 'cardNumber' ? 'secret' : 'text' }));
  const entry = {
    id,
    label: String(label || 'Megjegyzés nélküli titok').slice(0, 120),
    kind,
    agentId,
    fieldsMeta: fieldMeta,
    selectors: selectors && typeof selectors === 'object' ? selectors : null,
    encrypted: seal(JSON.stringify(fields || {})),
    createdAt: new Date().toISOString()
  };
  vault.secrets.push(entry);
  save();
  return publicMeta(entry);
}

function publicMeta(entry) {
  return {
    id: entry.id,
    label: entry.label,
    kind: entry.kind,
    agentId: entry.agentId || null,
    fieldsMeta: entry.fieldsMeta || [],
    createdAt: entry.createdAt
  };
}

function listSecrets() { return vault.secrets.map(publicMeta); }

function getSecretFields(id) {
  const entry = vault.secrets.find((s) => s.id === id);
  if (!entry) return null;
  try {
    return { entry, fields: JSON.parse(unseal(entry.encrypted) || '{}') };
  } catch (_) {
    return null;
  }
}

function deleteSecret(id) {
  const idx = vault.secrets.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  vault.secrets.splice(idx, 1);
  save();
  return true;
}

/* Általános titkos tároló (fiók tokenek, csatorna kulcsok) név szerint. */
function setBlob(name, value) {
  if (!vault.blobs) vault.blobs = {};
  if (value === null || value === undefined || value === '') delete vault.blobs[name];
  else vault.blobs[name] = seal(typeof value === 'string' ? value : JSON.stringify(value));
  save();
  return true;
}
function hasBlob(name) { return !!(vault.blobs && vault.blobs[name]); }
function getBlob(name) {
  if (!vault.blobs || !vault.blobs[name]) return '';
  try { return unseal(vault.blobs[name]) || ''; } catch (_) { return ''; }
}
function deleteBlob(name) { if (vault.blobs && vault.blobs[name]) { delete vault.blobs[name]; save(); } return true; }
function blobNames() { return Object.keys(vault.blobs || {}); }

function describe() {
  return {
    encryptionAvailable: canEncrypt(),
    providerKeySet: hasProviderKey(),
    providerKeys: providerKeyPresets(),
    searchKeySet: hasSearchKey(),
    speechKeySet: hasSpeechKey(),
    webdavPasswordSet: hasWebdavPassword(),
    secrets: listSecrets()
  };
}

module.exports = {
  initVault, setProviderKey, hasProviderKey, getProviderKey, providerKeyPresets,
  setSearchKey, hasSearchKey, getSearchKey,
  setSpeechKey, hasSpeechKey, getSpeechKey,
  setWebdavPassword, hasWebdavPassword, getWebdavPassword,
  addSecret, listSecrets, getSecretFields, deleteSecret, describe, canEncrypt,
  setBlob, hasBlob, getBlob, deleteBlob, blobNames
};
