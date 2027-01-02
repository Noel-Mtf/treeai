#!/usr/bin/env node
/**
 * TreeAI böngésző-kiterjesztés – áruházi (Edge Add-ons) képek készítése.
 *
 * Kimenet: extensions/treeai-browser/store/
 *   screenshots/1280x800-1.png   (a kiterjesztés popupja egy megnyitott oldal fölött)
 *   screenshots/1280x800-2.png   (a küldött oldal a TreeAI chat beírómezőjében)
 *   screenshots/440x280.png      (kis promóciós kártya)
 *   screenshots/1400x560.png     (nagy promóciós sáv)
 *   logo-300.png                 (300×300 áruházi ikon)
 *
 * Futtatás: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/make-store-shots.js
 * (Electron offscreen renderelés, hálózat és a futó TreeAI nélkül.)
 */
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const EXT = path.join(__dirname, '..', 'extensions', 'treeai-browser');
const OUT = path.join(EXT, 'store');
const SHOTS = path.join(OUT, 'screenshots');
const ICON48 = 'file://' + path.join(EXT, 'icons', 'icon48.png').replace(/\\/g, '/');
const ICON128 = 'file://' + path.join(EXT, 'icons', 'icon128.png').replace(/\\/g, '/');

const BASE_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
    font-family: 'Segoe UI', 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; color: #1c2620; background: #f4f7f5; }
  .caption { position: absolute; left: 0; right: 0; bottom: 0; padding: 18px 26px;
    background: linear-gradient(180deg, rgba(19,34,27,0) 0%, rgba(19,34,27,.82) 45%, rgba(19,34,27,.95) 100%);
    color: #fff; font-size: 22px; font-weight: 600; letter-spacing: .1px; }
  .caption small { display: block; font-weight: 400; font-size: 15px; opacity: .82; margin-top: 4px; }
  .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #e9f3ee; color: #2f6f55;
    font-size: 12px; font-weight: 600; }
`;

// A kiterjesztés popupjának képe (ugyanaz a felépítés és színek, mint a popup.html/popup.css-ben).
function popupHtml() {
  return `
  <div class="xpop">
    <div class="xhead"><img src="${ICON48}"><div><div class="xtitle">TreeAI</div><div class="xsub">Oldal vagy kijelölés küldése a chatbe</div></div></div>
    <div class="xstatus"><span class="xdot"></span>TreeAI fut – készen áll (127.0.0.1:47820)</div>
    <div class="xbtn xprimary"><span class="xico">&#128196;</span><span><b>Oldal küldése</b><small>A megnyitott lap címe és szövege</small></span></div>
    <div class="xbtn"><span class="xico">&#9998;</span><span><b>Kijelölés küldése</b><small>A kijelölt szöveg az oldalról</small></span></div>
    <div class="xmsg">Az oldal elküldve – a TreeBit beírómezőjében folytathatod.</div>
    <div class="xset">Beállítások (port és token)</div>
    <div class="xfoot">Gyorsbillentyű: Alt+Shift+1 (oldal), Alt+Shift+2 (kijelölés) · Jobb klikk is működik.</div>
  </div>
  <style>
    .xpop { color: #1c2620; width: 340px; background: #fff; border: 1px solid #d9e2dc; border-radius: 12px; padding: 12px 13px;
      box-shadow: 0 18px 44px rgba(15,30,22,.28), 0 2px 6px rgba(15,30,22,.12); font-size: 13px; }
    .xhead { display: flex; align-items: center; gap: 9px; margin-bottom: 10px; }
    .xhead img { width: 34px; height: 34px; border-radius: 8px; }
    .xtitle { font-weight: 700; font-size: 15px; line-height: 1.15; }
    .xsub { color: #64716a; font-size: 12px; }
    .xstatus { display: flex; align-items: center; gap: 7px; font-size: 12.5px; margin-bottom: 10px;
      padding: 7px 10px; border-radius: 8px; background: #e9f3ee; border: 1px solid #cfe3d8; color: #24513f; }
    .xdot { width: 8px; height: 8px; border-radius: 50%; background: #2f8f5b; flex: none; }
    .xbtn { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 11px; border-radius: 9px;
      border: 1px solid #e3e8e4; margin-bottom: 7px; background: #fff; }
    .xbtn b { display: block; font-size: 13px; }
    .xbtn small { display: block; color: #64716a; font-size: 11.5px; }
    .xbtn.xprimary { background: #2f6f55; border-color: #2f6f55; color: #fff; }
    .xbtn.xprimary small { color: #d7e9e0; }
    .xico { font-size: 17px; width: 20px; text-align: center; }
    .xmsg { color: #2f8f5b; font-size: 12px; margin: 2px 0 8px; min-height: 15px; }
    .xset { border-top: 1px solid #e3e8e4; padding-top: 8px; color: #64716a; font-size: 12.5px; }
    .xfoot { color: #64716a; font-size: 11px; margin-top: 7px; }
  </style>`;
}

// 1) A popup egy megnyitott cikk fölött (1280×800)
function shotBrowser() {
  return `<!DOCTYPE html><html lang="hu"><head><meta charset="utf-8"><style>${BASE_CSS}
    body { background: #dfe6e2; }
    .win { position: absolute; inset: 0; background: #fff; display: flex; flex-direction: column; }
    .tabs { display: flex; align-items: flex-end; gap: 4px; background: #eef2ef; padding: 10px 14px 0; }
    .tab { padding: 8px 16px; border-radius: 9px 9px 0 0; font-size: 13px; color: #4a5a51; background: transparent; }
    .tab.on { background: #fff; color: #1c2620; font-weight: 600; box-shadow: 0 -1px 0 #d9e2dc; }
    .bar { display: flex; align-items: center; gap: 10px; padding: 9px 14px; border-bottom: 1px solid #e3e8e4; background: #fff; }
    .nav { color: #7a8880; font-size: 15px; letter-spacing: 6px; }
    .addr { flex: 1; background: #f1f5f2; border: 1px solid #e3e8e4; border-radius: 999px; padding: 7px 16px; font-size: 13px; color: #33463c; }
    .extico { width: 36px; height: 36px; border-radius: 9px; background: #e9f3ee; display: flex; align-items: center; justify-content: center; border: 1px solid #cfe3d8; }
    .extico img { width: 24px; height: 24px; }
    .page { flex: 1; padding: 42px 64px 150px; max-width: 1000px; }
    .page h1 { font-size: 40px; margin: 0 0 6px; letter-spacing: -.4px; }
    .page .lead { color: #5d6d64; font-size: 17px; margin: 0 0 26px; }
    .page p { font-size: 17px; line-height: 1.65; color: #2a3a32; margin: 0 0 16px; }
    .page .sel { background: #cfe9dc; border-radius: 4px; padding: 1px 3px; }
    .page h2 { font-size: 23px; margin: 30px 0 10px; }
    .popwrap { position: absolute; right: 24px; top: 96px; }
    .arrow { position: absolute; right: 372px; top: 106px; width: 26px; height: 26px; border-radius: 50%; background: #2f6f55; color: #fff;
      display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 700; box-shadow: 0 3px 10px rgba(0,0,0,.25); }
  </style></head><body>
    <div class="win">
      <div class="tabs"><div class="tab on">Kerti napló – tavaszi veteményezés</div><div class="tab">Időjárás a héten</div><div class="tab">Új lap</div></div>
      <div class="bar"><span class="nav">&#8592; &#8594; &#10227;</span><div class="addr">https://kertinaplo.hu/tavasz</div>
        <div class="extico"><img src="${ICON48}"></div></div>
      <div class="page">
        <h1>Kerti napló</h1>
        <div class="lead">Tavaszi veteményezés a kiskertben – mit, mikor és hova ültessünk?</div>
        <p>A tavasz a kert legmozgalmasabb időszaka. A talaj felmelegedése után sorban kerülnek a földbe a hideget jól tűrő zöldségek, majd májusban a melegkedvelő palánták.</p>
        <p><span class="sel">A paradicsom palántákat május közepén ültessük ki, napos, déli fekvésű ágyásba, 50–60 cm tőtávolságra. Az első két hétben karózzuk meg, és csak reggel öntözzük.</span></p>
        <h2>Vetési naptár</h2>
        <p>Március: sárgarépa, retek, spenót. Április: borsó, saláta, kapor. Május: paradicsom, paprika, uborka, cukkini.</p>
        <p>A jegyzeteket a TreeAI chatjébe küldve azonnal kérhetsz tőle öntözési tervet, kártevő-felderítést vagy bevásárlólistát a hiányzó magokból.</p>
      </div>
      <div class="arrow">1</div>
      <div class="popwrap">${popupHtml()}</div>
      <div class="caption">Egy kattintás: az oldal vagy a kijelölés a TreeAI chatjébe
        <small>A TreeAI böngésző-kiterjesztés (Chrome/Edge, Manifest V3) – helyi, tokennel védett végpont, semmi nem megy a felhőbe.</small></div>
    </div>
  </body></html>`;
}

// 2) A küldött oldal a TreeBit beírómezőjében (1280×800)
function shotChat() {
  return `<!DOCTYPE html><html lang="hu"><head><meta charset="utf-8"><style>${BASE_CSS}
    body { background: #f4f7f5; }
    .app { position: absolute; inset: 0; display: flex; }
    .side { width: 250px; background: #fbfcfb; border-right: 1px solid #e3e8e4; padding: 16px 12px; }
    .brand { display: flex; align-items: center; gap: 9px; padding: 4px 6px 16px; }
    .brand img { width: 30px; height: 30px; border-radius: 8px; }
    .brand b { font-size: 16px; letter-spacing: .2px; }
    .sgroup { color: #64716a; font-size: 11px; font-weight: 700; letter-spacing: .7px; margin: 14px 8px 6px; }
    .sitem { padding: 9px 10px; border-radius: 9px; font-size: 13.5px; color: #2a3a32; display: flex; align-items: center; gap: 8px; }
    .sitem.on { background: #e9f3ee; color: #24513f; font-weight: 600; }
    .dotb { width: 22px; height: 22px; border-radius: 50%; background: #2f6f55; color: #fff; font-size: 11px; display: flex; align-items: center; justify-content: center; font-weight: 700; }
    .main { flex: 1; display: flex; flex-direction: column; background: #fff; }
    .top { padding: 14px 22px; border-bottom: 1px solid #e3e8e4; font-weight: 700; font-size: 15px; display: flex; align-items: center; gap: 8px; }
    .msgs { flex: 1; padding: 22px 26px; overflow: hidden; }
    .msg { display: flex; gap: 10px; margin-bottom: 18px; }
    .msg .av { width: 28px; height: 28px; border-radius: 50%; background: #2f6f55; color: #fff; font-size: 12px; font-weight: 700; display: flex; align-items: center; justify-content: center; flex: none; }
    .msg .av.b { background: #e9f3ee; color: #2f6f55; }
    .bub { background: #f4f7f5; border: 1px solid #e3e8e4; border-radius: 12px; padding: 11px 14px; font-size: 14px; line-height: 1.55; max-width: 720px; }
    .bub.user { background: #2f6f55; border-color: #2f6f55; color: #fff; }
    .bub .lbl { font-size: 12px; opacity: .75; margin-bottom: 4px; }
    .composer { margin: 0 22px 104px; border: 1px solid #cfe3d8; border-radius: 14px; background: #fff; box-shadow: 0 4px 16px rgba(20,40,30,.08); }
    .chip { display: flex; align-items: center; gap: 10px; margin: 10px 10px 0; padding: 9px 11px; border-radius: 10px; background: #e9f3ee; border: 1px solid #cfe3d8; }
    .chip img { width: 20px; height: 20px; }
    .chip b { font-size: 13px; display: block; color: #24513f; }
    .chip small { font-size: 11.5px; color: #5b7a6b; }
    .inp { padding: 12px 14px 10px; font-size: 14px; color: #2a3a32; }
    .inp .caret { display: inline-block; width: 2px; height: 17px; background: #2f6f55; vertical-align: -3px; margin-left: 2px; }
    .send { margin: 0 12px 12px auto; width: 36px; height: 36px; border-radius: 50%; background: #2f6f55; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 16px; }
  </style></head><body>
    <div class="app">
      <div class="side">
        <div class="brand"><img src="${ICON48}"><b>TreeAI</b></div>
        <div class="sgroup">TREEBIT</div>
        <div class="sitem on"><span class="dotb">B</span>Bit</div>
        <div class="sgroup">TREEBYTE</div>
        <div class="sitem"><span class="dotb">Y</span>Byte</div>
        <div class="sgroup">CSOPORTOK</div>
        <div class="sitem"><span class="dotb">K</span>Kertklub</div>
      </div>
      <div class="main">
        <div class="top"><span class="pill">TreeBit</span> Bit – Kerti napló</div>
        <div class="msgs">
          <div class="msg"><div class="av b">B</div><div class="bub">Szia! Miben segíthetek ma a kertben?</div></div>
          <div class="msg"><div class="av">N</div><div class="bub user">A megnyitott oldalt elküldtem – nézd meg, és készíts belőle öntözési tervet a hétre.</div></div>
          <div class="msg"><div class="av b">B</div><div class="bub">Megvan a <b>Kerti napló – tavaszi veteményezés</b> oldal (kertinaplo.hu/tavasz). A paradicsom palánták kiültetése május közepe, 50–60 cm tőtávolság, reggeli öntözés – ebből készítek heti tervet.</div></div>
        </div>
        <div class="composer">
          <div class="chip"><img src="${ICON48}"><div><b>Kerti napló – tavaszi veteményezés</b>
            <small>kertinaplo.hu/tavasz · 2 480 karakter szöveg · a böngésző-kiterjesztésből</small></div></div>
          <div class="inp">Készíts öntözési tervet a hétre a palántáknak, és egy bevásárlólistát a hiányzó magokból.<span class="caret"></span></div>
          <div class="send">&#10148;</div>
        </div>
      </div>
      <div class="caption">A küldött oldal a TreeBit beírómezőjében – cím, URL és a szöveg
        <small>Az oldalból kártya lesz a chatben, a szöveget a TreeBit és a TreeByte is látja.</small></div>
    </div>
  </body></html>`;
}

// 3) Kis promóciós kártya (440×280)
function shotSmall() {
  return `<!DOCTYPE html><html lang="hu"><head><meta charset="utf-8"><style>${BASE_CSS}
    body { background: linear-gradient(140deg, #2f6f55 0%, #1f4a39 100%); color: #fff; }
    .wrap { position: absolute; inset: 0; padding: 26px 28px; display: flex; flex-direction: column; justify-content: space-between; }
    .logo { width: 64px; height: 64px; border-radius: 16px; background: rgba(255,255,255,.14); display: flex; align-items: center; justify-content: center; }
    .logo img { width: 44px; height: 44px; }
    h1 { font-size: 31px; margin: 0; letter-spacing: -.3px; }
    p { font-size: 15.5px; line-height: 1.45; margin: 6px 0 0; color: #d9ece3; }
    .badge { align-self: flex-start; background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.22); border-radius: 999px;
      padding: 5px 12px; font-size: 12.5px; font-weight: 600; }
  </style></head><body>
    <div class="wrap">
      <div class="logo"><img src="${ICON128}"></div>
      <div><h1>TreeAI – oldal és kijelölés küldése</h1>
        <p>A megnyitott oldal vagy a kijelölt szöveg egy kattintással a TreeAI chatjébe.</p></div>
      <div class="badge">Chrome · Edge · Manifest V3</div>
    </div>
  </body></html>`;
}

// 4) Nagy promóciós sáv (1400×560)
function shotLarge() {
  const feat = (t, d) => `<div class="feat"><span class="tick">&#10003;</span><div><b>${t}</b><small>${d}</small></div></div>`;
  return `<!DOCTYPE html><html lang="hu"><head><meta charset="utf-8"><style>${BASE_CSS}
    body { background: linear-gradient(125deg, #24513f 0%, #2f6f55 52%, #3f8a6c 100%); color: #fff; }
    .wrap { position: absolute; inset: 0; padding: 52px 64px; display: flex; gap: 56px; align-items: center; }
    .left { flex: 1.05; }
    .right { flex: 1; display: flex; justify-content: center; }
    .logo { width: 76px; height: 76px; border-radius: 18px; background: rgba(255,255,255,.14); display: flex; align-items: center; justify-content: center; margin-bottom: 22px; }
    .logo img { width: 52px; height: 52px; }
    h1 { font-size: 46px; line-height: 1.12; margin: 0 0 12px; letter-spacing: -.6px; }
    .sub { font-size: 19px; color: #d9ece3; margin: 0 0 26px; line-height: 1.45; }
    .feat { display: flex; gap: 12px; margin-bottom: 13px; align-items: flex-start; }
    .feat .tick { width: 24px; height: 24px; border-radius: 50%; background: rgba(255,255,255,.2); display: flex; align-items: center; justify-content: center; font-size: 13px; flex: none; margin-top: 1px; }
    .feat b { font-size: 17px; display: block; }
    .feat small { font-size: 14px; color: #cfe6da; }
  </style></head><body>
    <div class="wrap">
      <div class="left">
        <div class="logo"><img src="${ICON128}"></div>
        <h1>Az oldal, amit olvasol,<br>egy kattintással a TreeAI-ban</h1>
        <p class="sub">Küldd át a megnyitott lapot vagy a kijelölt szöveget a TreeBit / TreeByte chatjébe – ott kártyaként megjelenik, és azonnal dolgozhatsz vele.</p>
        ${feat('Oldal küldése', 'A lap címe, URL-je és a teljes szövege a beírómezőbe kerül')}
        ${feat('Kijelölés küldése', 'Csak a bejelölt rész – idézetként, forrással')}
        ${feat('Gyorsbillentyű és jobb klikk', 'Alt+Shift+1 oldal, Alt+Shift+2 kijelölés')}
      </div>
      <div class="right">${popupHtml()}</div>
    </div>
  </body></html>`;
}

const SHOT_LIST = [
  { file: '1280x800-1.png', w: 1280, h: 800, html: shotBrowser() },
  { file: '1280x800-2.png', w: 1280, h: 800, html: shotChat() },
  { file: '440x280.png', w: 440, h: 280, html: shotSmall() },
  { file: '1400x560.png', w: 1400, h: 560, html: shotLarge() }
];

async function capture(win, file) {
  await new Promise((r) => setTimeout(r, 350));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(SHOTS, file), img.toPNG());
  const st = fs.statSync(path.join(SHOTS, file));
  return { file, w: img.getSize().width, h: img.getSize().height, bytes: st.size };
}

app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const out = [];
  const win = new BrowserWindow({
    width: 1400, height: 560, show: false, frame: false, resizable: false, useContentSize: true,
    webPreferences: { offscreen: true, sandbox: false, contextIsolation: true, nodeIntegration: false, webSecurity: false }
  });
  win.on('closed', () => process.stdout.write('WINDOW CLOSED\n'));
  win.webContents.on('render-process-gone', (e, d) => process.stdout.write('GONE ' + JSON.stringify(d) + '\n'));
  win.webContents.on('did-fail-load', (e, code, desc) => process.stdout.write('FAILLOAD ' + code + ' ' + desc + '\n'));
  for (const s of SHOT_LIST) {
    win.setContentSize(s.w, s.h);
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(s.html));
    await new Promise((r) => setTimeout(r, 500));
    const img = await win.webContents.capturePage();
    const png = img.toPNG();
    fs.writeFileSync(path.join(SHOTS, s.file), png);
    out.push({ file: s.file, w: img.getSize().width, h: img.getSize().height, bytes: png.length });
  }
  win.destroy();
  // 300×300 áruházi ikon a 128-as ikonból (átlátszó háttérrel)
  const src = nativeImage.createFromPath(path.join(EXT, 'icons', 'icon128.png'));
  const big = src.resize({ width: 300, height: 300, quality: 'best' });
  fs.writeFileSync(path.join(OUT, 'logo-300.png'), big.toPNG());
  out.push({ file: 'logo-300.png', w: 300, h: 300, bytes: fs.statSync(path.join(OUT, 'logo-300.png')).size });
  process.stdout.write(JSON.stringify(out, null, 1) + '\n');
  app.exit(0);
}).catch((e) => { process.stderr.write('HIBA ' + (e && e.stack || e) + '\n'); app.exit(1); });
