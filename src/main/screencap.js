'use strict';
/* TreeAI 0.3.5 – a laptop képernyőjének felvétele a telefonos vezérléshez (és az AI-nak).
 * Electron desktopCapturer: a főképernyő képét JPEG-ként adjuk vissza, a kért legnagyobb
 * szélességre kicsinyítve (az arányt megtartva). A válasz: { jpeg: Buffer, w, h, screenW, screenH }
 * ahol a w/h a kép mérete, a screenW/screenH a valódi képernyő (fizikai) mérete pixelekben. */

async function capture({ quality = 55, maxWidth = 1280 } = {}) {
  const { desktopCapturer, screen } = require('electron');
  const display = screen.getPrimaryDisplay();
  const scale = Number(display.scaleFactor) || 1;
  const fullW = Math.max(1, Math.round(display.size.width * scale));
  const fullH = Math.max(1, Math.round(display.size.height * scale));
  const q = Math.max(20, Math.min(90, Math.round(Number(quality) || 55)));
  const targetW = Math.max(320, Math.min(fullW, Math.round(Number(maxWidth) || 1280)));
  const targetH = Math.max(1, Math.round((targetW * fullH) / fullW));
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: targetW, height: targetH }, fetchWindowIcons: false });
  if (!sources || !sources.length) throw new Error('Nem érhető el képernyőforrás (zárolt képernyő vagy hiányzó képernyő).');
  let src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
  let img = src.thumbnail;
  if (!img || img.isEmpty()) throw new Error('A képernyőkép üres (zárolt képernyő vagy védett tartalom).');
  const size = img.getSize();
  // Ha a platform nem tartotta az arányt, a valódi méretre igazítjuk.
  if (size.width && size.height && Math.abs(size.width / size.height - fullW / fullH) > 0.02) {
    img = img.resize({ width: size.width, height: Math.round((size.width * fullH) / fullW), quality: 'good' });
  }
  const out = img.getSize();
  const jpeg = img.toJPEG(q);
  return { jpeg, w: out.width, h: out.height, screenW: fullW, screenH: fullH };
}

module.exports = { capture };
