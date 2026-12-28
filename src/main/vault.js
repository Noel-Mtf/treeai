'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { getPaths } = require('./config');
const { readJson, writeJson } = require('./store');

let safeStorage = null;
let vault = { providerApiKey: null, searchApiKey: null, webdavPassword: null, secrets: [], blobs: {} };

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

function setProviderKey(key) {
  const value = String(key || '').trim();
  vault.providerApiKey = value ? seal(value) : null;
  save();
  return true;
}

function hasProviderKey() { return !!vault.providerApiKey; }

function getProviderKey() {
  if (!vault.providerApiKey) return '';
  try { return unseal(vault.providerApiKey) || ''; } catch (_) { return ''; }
}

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
    searchKeySet: hasSearchKey(),
    webdavPasswordSet: hasWebdavPassword(),
    secrets: listSecrets()
  };
}

module.exports = {
  initVault, setProviderKey, hasProviderKey, getProviderKey,
  setSearchKey, hasSearchKey, getSearchKey,
  setWebdavPassword, hasWebdavPassword, getWebdavPassword,
  addSecret, listSecrets, getSecretFields, deleteSecret, describe, canEncrypt,
  setBlob, hasBlob, getBlob, deleteBlob, blobNames
};
