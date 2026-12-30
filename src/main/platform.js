'use strict';
/*
 * TreeAI – platformfüggő részek egy helyen
 * ----------------------------------------
 * A kisállat (TreeAI Bot) átlátszó ablaka, a tálcára kicsinyítés, a kisállat
 * lehelyezése és a képernyővezérlés backendje platformonként eltér. Itt minden
 * ilyen döntés tiszta függvény, amely `platform` paramétert kap (alapértelmezés:
 * process.platform), így Windowson, Linuxon és macOS-en ugyanaz a kód fut, és a
 * viselkedés önteszttel ellenőrizhető anélkül, hogy a többi rendszeren kellene
 * futtatni.
 */

const PLATFORM_LABELS = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

function platformLabel(platform = process.platform) {
  return PLATFORM_LABELS[platform] || platform;
}

function isWindows(platform = process.platform) { return platform === 'win32'; }

/* A kisállat ablaka: keret nélküli, átlátszó, mindig felül, a tálcán nem látszik. */
function petWindowOptions({ platform = process.platform, size = 120, x, y, icon } = {}) {
  const opts = {
    width: size, height: size, x, y,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false, backgroundColor: '#00000000',
    title: 'TreeAI Bot', icon
  };
  if (isWindows(platform)) {
    // Windowson a vastag keret (thickFrame) nélkül nincs átméretezés és nincs Aero árnyék az átlátszó ablak körül.
    opts.thickFrame = false;
    opts.roundedCorners = false;
    opts.focusable = true;
    opts.acceptFirstMouse = true;
  } else {
    opts.roundedCorners = false;
  }
  return opts;
}

/* A Quick Chat ablaka: keret nélküli, lekerekített sarkú, a tálcán nem látszik, amíg le nem húzzák oda. */
function quickWindowOptions({ platform = process.platform, icon } = {}) {
  const opts = {
    width: 400, height: 620, minWidth: 340, minHeight: 420,
    frame: false, resizable: true, maximizable: false, minimizable: true, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, show: false, backgroundColor: '#f7f5ef', roundedCorners: true,
    title: 'TreeAI Quick Chat', icon
  };
  if (isWindows(platform)) {
    // Windows 11 lekerekíti; Windows 10-en téglalap lesz, a belső CSS sarok továbbra is lekerekít.
    opts.thickFrame = true;
  }
  return opts;
}

/* A mindig felül réteg szintje. Windowson a 'screen-saver' szint a tálca fölött is marad. */
function alwaysOnTopLevel(platform = process.platform) {
  return isWindows(platform) ? 'screen-saver' : 'floating';
}

/* Csak azokon a rendszereken van értelme a minden munkaterületen láthatóságnak. */
function useAllWorkspaces(platform = process.platform) {
  return platform !== 'win32';
}

/*
 * A kisállat lehelyezése: a munkaterület széleihez igazítjuk.
 * Ha az alsó széléhez ért (14 px-en belül), „ráül” a tálcára; a bal/jobb szélen 60 px-en belül a szélhez tapad.
 */
function settlePetBounds({ bounds, workArea, snapBottom = 14, snapSide = 60, margin = 8 }) {
  let x = bounds.x; let y = bounds.y;
  if (bounds.y + bounds.height >= workArea.y + workArea.height - snapBottom) y = workArea.y + workArea.height - bounds.height;
  if (bounds.x + bounds.width / 2 < workArea.x + snapSide) x = workArea.x + margin;
  if (bounds.x + bounds.width / 2 > workArea.x + workArea.width - snapSide) x = workArea.x + workArea.width - bounds.width - margin;
  if (y < workArea.y) y = workArea.y;
  if (x < workArea.x) x = workArea.x;
  if (x > workArea.x + workArea.width - bounds.width) x = workArea.x + workArea.width - bounds.width;
  if (y > workArea.y + workArea.height - bounds.height) y = workArea.y + workArea.height - bounds.height;
  return { x: Math.round(x), y: Math.round(y) };
}

/*
 * A Quick Chat tálcára húzása: ha az ablak alsó széle a munkaterület aljához ér, összecsuklik a tálcára.
 * Windowson ez a megszokott „lehúzom a tálcára” mozdulat; Linuxon és macOS-en ugyanez a logika működik
 * (a munkaterület alsó széle ott is a tálca/dock felett van).
 */
function taskbarSnap({ bounds, workArea, platform = process.platform, threshold } = {}) {
  const limit = threshold !== undefined ? threshold : (isWindows(platform) ? 8 : 12);
  const bottom = bounds.y + bounds.height;
  const waBottom = workArea.y + workArea.height;
  return { snap: bottom >= waBottom - limit, distance: waBottom - bottom, threshold: limit };
}

/* A tálcára kicsinyítés lépései. */
function quickMinimizePlan(platform = process.platform) {
  return { showInTaskbar: true, minimize: true, restoreShowsInTaskbarAgain: true, platform };
}

/* Képernyővezérlés (kattintás, gépelés, billentyű) backendje. */
function screenBackend({ platform = process.platform, hasXdotool = false } = {}) {
  if (platform === 'win32') {
    return { kind: 'powershell', available: true, label: 'Windows PowerShell + user32.dll / SendKeys' };
  }
  if (platform === 'linux') {
    if (hasXdotool) return { kind: 'xdotool', available: true, label: 'xdotool' };
    return { kind: 'none', available: false, label: 'nincs', error: 'Ezen a rendszeren nincs xdotool, így a kattintás, gépelés és billentyűküldés nem végezhető el. Telepítsd: sudo apt install xdotool' };
  }
  return { kind: 'none', available: false, label: 'nincs', error: 'A képernyővezérlés (kattintás, gépelés) csak Windowson és Linuxon (xdotool) támogatott.' };
}

/* A képernyőkép minden platformon Electron desktopCapturerrel készül, ez csak leírás. */
function screenshotBackend() {
  return { kind: 'desktopCapturer', available: true, label: 'Electron desktopCapturer' };
}

module.exports = {
  platformLabel, isWindows, petWindowOptions, quickWindowOptions, alwaysOnTopLevel, useAllWorkspaces,
  settlePetBounds, taskbarSnap, quickMinimizePlan, screenBackend, screenshotBackend
};
