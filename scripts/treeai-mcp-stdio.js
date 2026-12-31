#!/usr/bin/env node
'use strict';
/*
 * TreeAI 0.4.0 – MCP stdio híd.
 *
 * A külső MCP-kliensek (pl. Claude Desktop) stdio módban indítják ezt a szkriptet:
 * a stdin-en érkező JSON-RPC üzeneteket a futó TreeAI app MCP-szerverének helyi HTTP
 * végpontjára továbbítja (127.0.0.1), és a választ a stdout-ra írja.
 *
 * Csak beépített Node modulokat használ – nincs függőség, nincs telepítés.
 * A kapcsolat adatait (port, token) a TreeAI írja ki: <adatmappa>/mcp/server.json
 * (alapértelmezett adatmappa: C:\TreeAI-Data Windowson, ~/TreeAI-Data máshol;
 *  felülírható a TREEAI_DATA_DIR környezeti változóval).
 *
 * Ha a TreeAI app épp nem fut, a híd egyértelmű hibaüzenetet ad vissza a kliensnek
 * (és a stderr-re is kiírja), nem omlik össze.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const readline = require('readline');

const APP_NAME = 'TreeAI';

function candidateInfoFiles() {
  const out = [];
  if (process.env.TREEAI_MCP_INFO) out.push(process.env.TREEAI_MCP_INFO);
  const dirs = [];
  if (process.env.TREEAI_DATA_DIR) dirs.push(process.env.TREEAI_DATA_DIR);
  if (process.platform === 'win32') {
    dirs.push('C:\\TreeAI-Data');
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'TreeAI-Data'));
  } else {
    dirs.push(path.join(os.homedir(), 'TreeAI-Data'));
  }
  for (const d of dirs) out.push(path.join(d, 'mcp', 'server.json'));
  return out;
}

function readInfo() {
  for (const f of candidateInfoFiles()) {
    try {
      if (!fs.existsSync(f)) continue;
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (j && j.port) {
        return { port: Number(j.port), token: String(j.token || ''), url: j.url || `http://127.0.0.1:${j.port}/mcp`, file: f };
      }
    } catch (_) { /* próbáljuk a következőt */ }
  }
  // Környezeti változóval közvetlenül is megadható
  if (process.env.TREEAI_MCP_URL) {
    return { port: 0, token: String(process.env.TREEAI_MCP_TOKEN || ''), url: process.env.TREEAI_MCP_URL, file: '' };
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitInfo(ms) {
  const end = Date.now() + ms;
  for (;;) {
    const info = readInfo();
    if (info) return info;
    if (Date.now() >= end) return null;
    await sleep(250);
  }
}

function post(info, payload) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(info.url); } catch (err) { return reject(new Error('Hibás MCP cím.')); }
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request({
      hostname: u.hostname, port: u.port || 80, path: u.pathname + (u.search || ''), method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream',
        'Content-Length': body.length, 'Authorization': `Bearer ${info.token || ''}`
      },
      timeout: 15 * 60 * 1000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => { try { req.destroy(); } catch (_) { /* ignore */ } reject(new Error('A TreeAI nem válaszolt időben.')); });
    req.on('error', (err) => reject(err));
    req.end(body);
  });
}

function send(obj) {
  try { process.stdout.write(`${JSON.stringify(obj)}\n`); } catch (_) { /* ignore */ }
}
function errText(msg) { try { process.stderr.write(`[treeai-mcp] ${msg}\n`); } catch (_) { /* ignore */ } }

function sseMessages(text) {
  const out = [];
  for (const block of String(text || '').split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
    if (!data) continue;
    try { out.push(JSON.parse(data)); } catch (_) { /* ignore */ }
  }
  return out;
}

async function handleLine(line) {
  let msg;
  try { msg = JSON.parse(line); } catch (_) {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Hibás JSON.' } });
    return;
  }
  const isRequest = msg && typeof msg === 'object' && msg.id !== undefined && msg.id !== null;
  const method = msg && msg.method ? String(msg.method) : '';
  const fail = (text) => {
    if (isRequest) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: text } });
    else errText(text);
  };
  // A TreeAI app elindulásakor kicsit várunk az initialize kérésre (a kliens ezt küldi először).
  let info = readInfo();
  if (!info) info = await waitInfo(method === 'initialize' ? 12000 : 1500);
  if (!info) {
    const f = candidateInfoFiles()[0];
    fail(`${APP_NAME} nem fut, vagy az MCP-szerver mód ki van kapcsolva. Indítsd el a TreeAI-t, és a Beállítások › MCP › MCP szerver nézetben kapcsold be a szerver módot (${f} nem található).`);
    return;
  }
  let res;
  try { res = await post(info, msg); }
  catch (err) {
    // Az app bezárult vagy más porton fut: még egyszer frissítjük a kapcsolat adatait.
    const again = readInfo();
    if (again && again.port !== info.port) { try { res = await post(again, msg); } catch (err2) { fail(`${APP_NAME} nem érhető el (${err2.code || err2.message}). Indítsd el a TreeAI appot.`); return; } }
    else { fail(`${APP_NAME} nem érhető el (${err.code || err.message}). Indítsd el a TreeAI appot, és ellenőrizd, hogy fut-e az MCP-szerver (Beállítások › MCP › MCP szerver).`); return; }
  }
  if (res.status === 202 || res.status === 204) return; // értesítés: nincs válasz
  const ct = String(res.headers['content-type'] || '');
  if (res.status === 200) {
    if (ct.includes('text/event-stream')) { for (const m of sseMessages(res.body)) send(m); return; }
    const t = res.body.trim();
    if (!t) return;
    try { send(JSON.parse(t)); } catch (_) { errText(`Érvénytelen válasz: ${t.slice(0, 200)}`); }
    return;
  }
  // Hiba: ha JSON-RPC hiba jött, továbbítjuk; különben egyértelmű üzenet.
  try {
    const j = JSON.parse(res.body);
    if (j && j.error) { send({ jsonrpc: '2.0', id: isRequest ? msg.id : null, error: j.error }); return; }
  } catch (_) { /* nem JSON */ }
  const hint = res.status === 401 ? 'A token nem érvényes – másold be újra a TreeAI Beállítások › MCP › MCP szerver nézetéből (esetleg újrageneráltad).' : `${APP_NAME} hiba (HTTP ${res.status}).`;
  fail(hint);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let chain = Promise.resolve();
rl.on('line', (line) => {
  const t = line.trim();
  if (!t) return;
  chain = chain.then(() => handleLine(t)).catch((err) => errText(err && err.message ? err.message : String(err)));
});
rl.on('close', () => { chain.then(() => process.exit(0)); });
