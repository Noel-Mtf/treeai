'use strict';
/*
 * TreeAI – Windows telepítő készítése (electron-builder).
 * Futtatás: npm run dist            (telepítő + latest.yml, publikálás nélkül)
 *           npm run dist:publish    (ha a GH_TOKEN be van állítva, közvetlenül a GitHub Release-be tölti)
 *
 * A frissítési csatorna a GitHub Releases (package.json → build.publish: provider "github",
 * owner Noel-Mtf, repo treeai, releaseType release). Az electron-builder ezt írja az
 * app-update.yml-be, és a telepített app a GitHub Releases legutóbbi kiadásából frissül
 * (a latest.yml, a TreeAI-Setup-x.y.z.exe és a .blockmap fájlok a kiadás mellékletei).
 *
 * A scripts/publish-update.js állítja össze a letöltő oldalt (release/ – csak HTML és
 * version.json, ez kerül a Firebase Hostingra), és kiírja a gh release create parancsot.
 *
 * Egyéni (generic) frissítési kiszolgáló: a Beállítások → Névjegy → „Egyéni frissítési
 * kiszolgáló címe” mezővel, vagy futásidőben a TREEAI_UPDATE_URL környezeti változóval
 * adható meg. A build ezt nem írja felül – a beállított GitHub-os kiadás marad érvényben.
 */
const path = require('path');
const { spawnSync } = require('child_process');
const buildSecrets = require('./build-secrets');
const args = process.argv.slice(2);
const env = { ...process.env };
if (env.TREEAI_UPDATE_URL) {
  console.warn('[TreeAI] TREEAI_UPDATE_URL be van állítva, de a build a GitHub Releases-t használja (package.json → build.publish); ez a változó csak futásidőben, egyéni (generic) frissítési kiszolgálóként számít.');
}
// Ha a felhasználó nem adott meg --publish kapcsolót, alapból nem töltünk fel semmit:
// a feltöltés a GitHub Actions „GitHub Release” lépése, vagy a publish:update által kiírt
// gh release create parancs dolga.
const hasPublishFlag = args.some((a) => a === '--publish' || a.startsWith('--publish='));
const publishArgs = hasPublishFlag ? [] : ['--publish', 'never'];
const bin = path.join(__dirname, '..', 'node_modules', '.bin', 'electron-builder' + (process.platform === 'win32' ? '.cmd' : ''));
/*
 * Titkok a buildbe: a Google OAuth kliens-titok (GOOGLE_CLIENT_SECRET) a forrásban
 * nincs benne, csak itt, a csomagolás pillanatában kerül a kész appba
 * (src/main/build-secrets.json → app.asar). A build után töröljük, hogy ne maradjon
 * a munkakönyvtárban; a .gitignore amúgy is kizárja.
 */
const injected = buildSecrets.write();
if (injected.written) console.log('[TreeAI] build-secrets: bekerül a buildbe → ' + injected.keys.join(', '));
else console.warn('[TreeAI] build-secrets: nincs beállított GOOGLE_CLIENT_SECRET – a kész appban a Google-bejelentkezés jelezni fogja, hogy hiányzik a kliens titka (a többi funkció működik).');
let status = 1;
try {
  const res = spawnSync(bin, ['--win', ...publishArgs, ...args], { stdio: 'inherit', env, shell: process.platform === 'win32' });
  status = res.status == null ? 1 : res.status;
} finally {
  buildSecrets.clean();
}
process.exit(status);
