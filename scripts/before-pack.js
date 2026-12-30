'use strict';
/*
 * electron-builder „beforePack” hook: a titkok (GOOGLE_CLIENT_SECRET) a csomagolás
 * pillanatában kerülnek be a buildbe (src/main/build-secrets.json), így akkor is
 * működik, ha valaki nem a scripts/dist.js-t használja, hanem közvetlenül az
 * electron-buildert indítja. A takarítást a scripts/dist.js végzi (clean).
 */
const secrets = require('./build-secrets');

module.exports = async function beforePack() {
  const res = secrets.write();
  if (res.written) console.log('[TreeAI] build-secrets: bekerül a buildbe → ' + res.keys.join(', '));
  else console.log('[TreeAI] build-secrets: nincs beállított titok (GOOGLE_CLIENT_SECRET) – a kész appban a Google-bejelentkezés jelezni fogja, hogy hiányzik.');
};
