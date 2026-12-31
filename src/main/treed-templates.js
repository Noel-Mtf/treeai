'use strict';
/*
 * TreeAI 0.4.4 – TreeD sablonok és inspiráció
 *
 * Minden sablon egy teljes magyar promptból és egy működő scene.js kódból áll (TreeD runtime API).
 * A kód a nézőben és Node-ban (export) is ugyanúgy fut. A `keys` a prompt alapján történő
 * sablonválasztáshoz kell (demó mód / téma szerinti javaslat), a `type`: 'web' | 'model' | 'print'.
 */

const CATEGORIES = [
  { id: 'ipari', label: 'Ipari formatervezés és művészet', emoji: '💠' },
  { id: 'mindennapi', label: 'Mindennapi tárgyak', emoji: '☕' },
  { id: 'epiteszet', label: 'Építészet', emoji: '🏛️' },
  { id: 'tudomany', label: 'Tudomány és technika', emoji: '🔬' },
  { id: 'jatekok', label: 'Játékok', emoji: '🎮' }
];

const TYPE_LABELS = {
  web: '3D Web – interaktív oldal',
  model: '3D Modell – forgatható tárgy',
  print: '3D Nyomtatás – STL / 3MF'
};

const TEMPLATES = [
  /* ------------------------------ Ipari formatervezés és művészet ------------------------------ */
  {
    id: 'vaza', title: 'Kerámia váza', category: 'ipari', type: 'model', emoji: '🏺', accent: '#3a2a5c', accent2: '#f2c9a0',
    desc: 'Karcsú, ívelt kerámia váza arany gyűrűkkel és márvány talppal.',
    keys: ['váza', 'vaza', 'kerámia', 'keramia', 'porcelán', 'porcelan', 'edény', 'edeny'],
    prompt: 'Készíts egy elegáns kerámia vázát: karcsú, ívelt test, szűkülő nyak, arany nyakgyűrű és egy arany díszgyűrű a hasán, márvány talpon áll. A felület selymes kerámia, a háttér hajnali fény, a talajon látszódjon az árnyék.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'dawn', ground: true });
  const g = TD.group('Váza');
  const profile = [[0, 0], [0.52, 0], [0.6, 0.1], [0.86, 0.55], [0.98, 1.15], [0.9, 1.75], [0.62, 2.25], [0.4, 2.55], [0.36, 2.72], [0.46, 2.86], [0.5, 2.92], [0.42, 2.95]];
  g.add(TD.lathe({ points: profile, seg: 72, mat: 'ceramic', name: 'váza test' }));
  g.add(TD.torus({ r: 0.47, tube: 0.045, mat: 'gold', pos: [0, 2.74, 0], rot: [90, 0, 0], name: 'nyak gyűrű' }));
  g.add(TD.torus({ r: 0.9, tube: 0.05, mat: 'gold', pos: [0, 1.2, 0], rot: [90, 0, 0], name: 'dísz gyűrű' }));
  g.add(TD.cyl({ r: 0.62, r2: 0.58, h: 0.08, mat: 'marble', pos: [0, 0.04, 0], name: 'talp' }));
  return g;
});`
  },
  {
    id: 'szobor', title: 'Absztrakt szobor', category: 'ipari', type: 'model', emoji: '🗿', accent: '#1b2440', accent2: '#e9eef5',
    desc: 'Króm spirál arany gömbbel, márvány talapzaton – galériai darab.',
    keys: ['szobor', 'spirál', 'spiral', 'absztrakt', 'művészet', 'muveszet', 'galéria', 'galeria', 'króm', 'krom'],
    prompt: 'Készíts egy absztrakt modern szobrot: króm spirál tekeredik felfelé egy márvány talapzatról, a tetején arany gömb, körülötte egy arany gyűrű lebeg. Stúdióvilágítás, erős fémcsillanás, árnyék a talapzaton.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'studio', ground: true });
  const g = TD.group('Absztrakt szobor');
  g.add(TD.box({ w: 1.9, h: 0.5, d: 1.9, mat: 'marble', pos: [0, 0.25, 0], name: 'talapzat' }));
  g.add(TD.box({ w: 1.5, h: 0.16, d: 1.5, mat: 'black', pos: [0, 0.58, 0], name: 'talapzat lap' }));
  const pts = [];
  for (let i = 0; i <= 90; i++) {
    const t = i / 90;
    const a = t * Math.PI * 5.2;
    const r = 0.35 + t * 0.95;
    pts.push([Math.cos(a) * r, 0.72 + t * 2.9, Math.sin(a) * r]);
  }
  g.add(TD.tube({ points: pts, r: 0.13, mat: 'chrome', tubularSeg: 260, radialSeg: 16, name: 'spirál' }));
  g.add(TD.sphere({ r: 0.42, mat: 'gold', pos: [0, 3.98, 0], ws: 48, hs: 32, name: 'arany gömb' }));
  g.add(TD.torus({ r: 1.05, tube: 0.07, mat: 'gold', pos: [0, 2.2, 0], rot: [70, 20, 0], tseg: 96, name: 'gyűrű' }));
  return g;
});`
  },
  {
    id: 'auto', title: 'Koncepcióautó', category: 'ipari', type: 'model', emoji: '🚗', accent: '#2a0f1a', accent2: '#ff5a5a',
    desc: 'Piros sportos koncepcióautó, üveg szélvédővel, fényes kerekekkel és fémlökhárítóval.',
    keys: ['autó', 'auto', 'kocsi', 'sportautó', 'sportauto', 'jármű', 'jarmu', 'koncepció', 'koncepcio', 'jármű', 'car'],
    prompt: 'Készíts egy sportos koncepcióautót: piros, áramvonalas karosszéria, üveg szélvédő és oldalablakok, négy nagy fekete kerék arany felnivel, sárga fényszórók, hátsó szárny. Stúdióvilágítás, padlón árnyék.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'studio', ground: true });
  const g = TD.group('Koncepcióautó');
  const profile = [[-2.05, 0.28], [2.05, 0.28], [2.1, 0.5], [1.75, 0.72], [0.85, 0.8], [0.3, 1.18], [-0.85, 1.18], [-1.65, 0.82], [-2.05, 0.66]];
  g.add(TD.extrude({ shape: profile, depth: 1.86, bevel: 0.09, curveSeg: 12, mat: 'red', name: 'karosszéria' }));
  g.add(TD.box({ w: 1.05, h: 0.3, d: 1.88, mat: 'glass', pos: [-0.27, 1.03, 0], name: 'szélvédő' }));
  g.add(TD.box({ w: 1.9, h: 0.06, d: 0.5, mat: 'black', pos: [0, 0.26, 0], name: 'padlólemez' }));
  for (const x of [-1.3, 1.3]) {
    for (const z of [-0.9, 0.9]) {
      g.add(TD.cyl({ r: 0.36, h: 0.28, seg: 40, mat: 'rubber', pos: [x, 0.36, z], rot: [90, 0, 0], name: 'kerék' }));
      g.add(TD.cyl({ r: 0.21, h: 0.31, seg: 32, mat: 'gold', pos: [x, 0.36, z], rot: [90, 0, 0], name: 'felni' }));
    }
  }
  for (const z of [-0.6, 0.6]) g.add(TD.sphere({ r: 0.12, mat: 'yellow', emissive: 0xffe066, emissiveIntensity: 1.2, pos: [2.06, 0.6, z], name: 'fényszóró' }));
  g.add(TD.box({ w: 0.18, h: 0.07, d: 1.7, mat: 'black', pos: [-1.98, 1.02, 0], name: 'hátsó szárny' }));
  for (const z of [-0.7, 0.7]) g.add(TD.box({ w: 0.1, h: 0.22, d: 0.08, mat: 'black', pos: [-1.95, 0.9, z], name: 'szárny tartó' }));
  return g;
});`
  },

  /* ------------------------------ Mindennapi tárgyak ------------------------------ */
  {
    id: 'bogre', title: 'Kávésbögre', category: 'mindennapi', type: 'model', emoji: '☕', accent: '#2a1a12', accent2: '#e8b98a',
    desc: 'Fehér kerámia bögre arany peremmel, kávéval és ívelt füllel.',
    keys: ['bögre', 'bogre', 'kávé', 'kave', 'csésze', 'csesze', 'pohár', 'pohar', 'mug'],
    prompt: 'Készíts egy fehér kerámia kávésbögrét: vastag falú, ívelt fül, arany perem, tetején kávé. Meleg stúdióvilágítás, a bögre alatt árnyék.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'studio', ground: true });
  const g = TD.group('Kávésbögre');
  const profile = [[0, 0], [0.56, 0], [0.62, 0.06], [0.64, 0.98], [0.62, 1.0], [0.58, 0.98], [0.57, 0.14], [0, 0.14]];
  g.add(TD.lathe({ points: profile, seg: 64, mat: 'ceramic', name: 'bögre' }));
  const hp = [];
  for (let i = 0; i <= 20; i++) {
    const a = -Math.PI / 2 + (i / 20) * Math.PI;
    hp.push([0.62 + Math.cos(a) * 0.42, 0.55 + Math.sin(a) * 0.36, 0]);
  }
  g.add(TD.tube({ points: hp, r: 0.075, mat: 'ceramic', name: 'fül' }));
  g.add(TD.cyl({ r: 0.575, h: 0.02, mat: 'brown', pos: [0, 0.86, 0], seg: 48, name: 'kávé' }));
  g.add(TD.torus({ r: 0.645, tube: 0.03, mat: 'gold', pos: [0, 0.98, 0], rot: [90, 0, 0], tseg: 96, name: 'perem' }));
  return g;
});`
  },
  {
    id: 'lampa', title: 'Asztali lámpa', category: 'mindennapi', type: 'model', emoji: '💡', accent: '#141a33', accent2: '#ffd166',
    desc: 'Rézből készült asztali lámpa arany búrával és izzó fénnyel, éjszakai hangulatban.',
    keys: ['lámpa', 'lampa', 'világítás', 'vilagitas', 'búra', 'bura', 'izzó', 'izzo'],
    prompt: 'Készíts egy rézből készült asztali lámpát: széles, ívelt réz talp, vékony szár, gömb csukló, arany kúpos búra, benne izzó fény. Éjszakai háttér, a búra alatt ragyogás.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'night', ground: true });
  const g = TD.group('Asztali lámpa');
  const base = [[0, 0], [0.75, 0], [0.8, 0.04], [0.72, 0.14], [0.36, 0.22], [0.14, 0.3], [0.09, 0.42]];
  g.add(TD.lathe({ points: base, seg: 64, mat: 'copper', name: 'talp' }));
  g.add(TD.cyl({ r: 0.07, h: 1.5, mat: 'copper', pos: [0, 1.1, 0], name: 'szár' }));
  g.add(TD.sphere({ r: 0.16, mat: 'gold', pos: [0, 1.9, 0], name: 'csukló' }));
  const shade = [[0.22, 0], [0.5, 0], [0.62, -0.1], [0.72, -0.78], [0.68, -0.8], [0.24, -0.05]];
  g.add(TD.lathe({ points: shade, seg: 64, mat: 'gold', pos: [0, 2.64, 0], name: 'búra' }));
  g.add(TD.sphere({ r: 0.2, mat: 'neon', pos: [0, 2.42, 0], name: 'izzó' }));
  return g;
});`
  },
  {
    id: 'kulcstarto', title: 'Kulcstartó névvel', category: 'mindennapi', type: 'print', emoji: '🔑', accent: '#10243d', accent2: '#4a8cff',
    desc: 'Nyomtatható kulcstartó tábla felirattal, lyukkal és fém karikával. Remixelhető: írd át a feliratot!',
    keys: ['kulcstartó', 'kulcstarto', 'kulcs', 'kulcskarika', 'nyomtatás', 'nyomtatas', 'név', 'nev', 'keychain'],
    prompt: 'Készíts egy nyomtatható kulcstartót: 44 × 19 mm-es kék tábla lekerekített szélekkel, bal oldalon 3 mm-es lyuk a karikának, rajta fehér domború felirat: ANNA, fém kulcskarikával. Alkalmas 3D nyomtatásra, legalább 3 mm vastag.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'white', ground: true });
  const g = TD.group('Kulcstartó');
  g.add(TD.extrude({ shape: { rect: [4.4, 1.9] }, holes: [{ circle: 0.32, x: -1.72, y: 0 }], depth: 0.32, bevel: 0.04, curveSeg: 32, mat: 'blue', pos: [0, 1.0, 0], name: 'tábla' }));
  g.add(TD.text({ text: 'ANNA', size: 0.95, depth: 0.14, mat: 'white', pos: [0.38, 1.0, 0.2], name: 'felirat' }));
  g.add(TD.torus({ r: 0.5, tube: 0.07, mat: 'metal', pos: [-1.95, 1.0, 0], tseg: 64, name: 'kulcskarika' }));
  return g;
});`
  },

  /* ------------------------------ Építészet ------------------------------ */
  {
    id: 'haz', title: 'Családi ház', category: 'epiteszet', type: 'model', emoji: '🏡', accent: '#1f2a1a', accent2: '#ffb36b',
    desc: 'Fehér falú, cseréptetős családi ház ajtóval, ablakokkal, kéménnyel és fákkal.',
    keys: ['ház', 'haz', 'otthon', 'lakás', 'lakas', 'tető', 'teto', 'kert', 'villa', 'house'],
    prompt: 'Készíts egy családi házat: fehér falak, piros cseréptető, fa bejárati ajtó, üvegablakok elöl és oldalt, tégla kémény, gyep, kerti ösvény és két fa. Naplementés fény, árnyékok a gyepen.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'sunset', ground: true });
  const g = TD.group('Családi ház');
  g.add(TD.box({ w: 14, h: 0.2, d: 10, mat: 'leaf', pos: [0, -0.1, 0], name: 'gyep' }));
  g.add(TD.box({ w: 6, h: 2.6, d: 4, mat: 'white', pos: [0, 1.3, 0], name: 'falak' }));
  g.add(TD.extrude({ shape: [[-3.5, 0], [3.5, 0], [0, 2.1]], depth: 4.6, curveSeg: 4, mat: 'brick', pos: [0, 2.6, 0], name: 'tető' }));
  g.add(TD.box({ w: 0.9, h: 1.75, d: 0.12, mat: 'wood', pos: [0, 0.88, 2.03], name: 'ajtó' }));
  g.add(TD.sphere({ r: 0.06, mat: 'gold', pos: [0.32, 0.9, 2.11], name: 'kilincs' }));
  for (const x of [-1.9, 1.9]) g.add(TD.box({ w: 1.2, h: 0.95, d: 0.1, mat: 'glass', pos: [x, 1.6, 2.03], name: 'ablak' }));
  for (const x of [-3.03, 3.03]) g.add(TD.box({ w: 0.1, h: 0.95, d: 1.3, mat: 'glass', pos: [x, 1.6, 0], name: 'oldalablak' }));
  g.add(TD.box({ w: 0.55, h: 1.7, d: 0.55, mat: 'brick', pos: [1.7, 3.95, -0.8], name: 'kémény' }));
  g.add(TD.box({ w: 1.1, h: 0.06, d: 2.6, mat: 'stone', pos: [0, 0.02, 3.4], name: 'ösvény' }));
  for (const [x, z, s] of [[4.6, 2.4, 1.0], [-4.4, 2.0, 0.85]]) {
    g.add(TD.cyl({ r: 0.16 * s, h: 1.3 * s, mat: 'brown', pos: [x, 0.65 * s, z], name: 'fatörzs' }));
    g.add(TD.sphere({ r: 0.8 * s, mat: 'leaf', pos: [x, 1.65 * s, z], ws: 24, hs: 16, name: 'lomb' }));
  }
  return g;
});`
  },
  {
    id: 'hid', title: 'Ívhíd', category: 'epiteszet', type: 'model', emoji: '🌉', accent: '#12233d', accent2: '#ffb36b',
    desc: 'Kő ívhíd víz fölött, pillérekkel, korláttal, naplementében.',
    keys: ['híd', 'hid', 'ívhíd', 'ivhid', 'pillér', 'piller', 'folyó', 'folyo', 'bridge'],
    prompt: 'Készíts egy kő ívhidat: hosszú hídpálya, két nagy kőív alatta, erős pillérek, fém korlát oszlopokkal, alatta víz. Naplementés fény, tükröződő víz.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'sunset', ground: false });
  const g = TD.group('Ívhíd');
  g.add(TD.plane({ w: 26, h: 14, mat: 'water', rot: [-90, 0, 0], pos: [0, -1.7, 0], name: 'víz' }));
  g.add(TD.box({ w: 15, h: 0.32, d: 2.6, mat: 'stone', pos: [0, 1.2, 0], name: 'hídpálya' }));
  for (const z of [-0.9, 0.9]) {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      pts.push([-4.4 + t * 8.8, -1.6 + Math.sin(Math.PI * t) * 2.64, z]);
    }
    g.add(TD.tube({ points: pts, r: 0.2, mat: 'stone', tubularSeg: 96, radialSeg: 14, name: 'ív' }));
  }
  for (const x of [-5.9, 5.9]) g.add(TD.box({ w: 1.5, h: 3.0, d: 2.9, mat: 'stone', pos: [x, -0.2, 0], name: 'pillér' }));
  for (const z of [-1.25, 1.25]) {
    g.add(TD.box({ w: 15, h: 0.08, d: 0.08, mat: 'metal', pos: [0, 1.8, z], name: 'korlát' }));
    for (let x = -7; x <= 7; x += 1.75) g.add(TD.cyl({ r: 0.05, h: 0.55, mat: 'metal', pos: [x, 1.6, z], name: 'korlát oszlop' }));
  }
  return g;
});`
  },
  {
    id: 'torony', title: 'Felhőkarcoló', category: 'epiteszet', type: 'model', emoji: '🏙️', accent: '#0a1030', accent2: '#7ff0ff',
    desc: 'Üveg felhőkarcoló 12 emelettel, fém födémekkel, antennával és neon bejárattal.',
    keys: ['felhőkarcoló', 'felhokarcolo', 'torony', 'irodaház', 'irodahaz', 'épület', 'epulet', 'skyscraper', 'város', 'varos'],
    prompt: 'Készíts egy modern felhőkarcolót: üveg torny, amely felfelé fokozatosan keskenyedik, 12 emelet fém födémekkel, tetején antenna jelzőfénnyel, neon bejárat. Éjszakai háttér.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'night', ground: true });
  const g = TD.group('Felhőkarcoló');
  g.add(TD.box({ w: 4.6, h: 0.5, d: 4.6, mat: 'stone', pos: [0, 0.25, 0], name: 'talapzat' }));
  let y = 0.5;
  for (let i = 0; i < 12; i++) {
    const w = 3.2 - i * 0.16;
    g.add(TD.box({ w: w, h: 1.0, d: w, mat: 'glass', pos: [0, y + 0.5, 0], name: 'emelet ' + (i + 1) }));
    g.add(TD.box({ w: w + 0.1, h: 0.12, d: w + 0.1, mat: 'metal', pos: [0, y + 1.0, 0], name: 'födém ' + (i + 1) }));
    y += 1.0;
  }
  g.add(TD.box({ w: 0.5, h: 2.2, d: 0.5, mat: 'metal', pos: [0, y + 1.1, 0], name: 'antennarúd' }));
  g.add(TD.sphere({ r: 0.17, mat: 'neon', pos: [0, y + 2.3, 0], name: 'jelzőfény' }));
  g.add(TD.box({ w: 1.5, h: 0.75, d: 0.18, mat: 'neon', pos: [0, 0.95, 1.6], name: 'bejárat' }));
  return g;
});`
  },

  /* ------------------------------ Tudomány és technika ------------------------------ */
  {
    id: 'atom', title: 'Atommodell', category: 'tudomany', type: 'model', emoji: '⚛️', accent: '#0b1230', accent2: '#7ff0ff',
    desc: 'Atommag protonokkal és neutronokkal, három elektronpálya, keringő elektronokkal.',
    keys: ['atom', 'elektron', 'proton', 'neutron', 'mag', 'pálya', 'palya', 'fizika', 'kémia', 'kemia'],
    prompt: 'Készíts egy atommodellt: középen protonok és neutronok sűrű magja, körülötte három különböző síkban álló neon elektronpálya, rajtuk keringő arany elektronok. Sötét kék háttér, animált keringés.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'night', ground: false });
  const g = TD.group('Atommodell');
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const r = i === 0 ? 0 : 0.28;
    g.add(TD.sphere({ r: 0.26, mat: i % 2 ? 'red' : 'chrome', pos: [Math.cos(a) * r, ((i % 3) - 1) * 0.2, Math.sin(a) * r], ws: 24, hs: 16, name: 'nukleon' }));
  }
  const orbits = [];
  for (let i = 0; i < 3; i++) {
    const o = TD.group('pálya ' + (i + 1));
    o.rotation.set(i === 1 ? 1.0 : (i === 2 ? -1.0 : 0), i === 2 ? 0.6 : 0, i === 0 ? 0 : (i === 1 ? 0.5 : 0.4));
    const R = 1.5 + i * 0.45;
    o.add(TD.torus({ r: R, tube: 0.018, mat: 'neon', tseg: 128, rseg: 6, name: 'pálya' }));
    const e = TD.sphere({ r: 0.13, mat: 'gold', pos: [R, 0, 0], ws: 20, hs: 14, name: 'elektron' });
    o.add(e);
    g.add(o);
    orbits.push({ e: e, r: R, sp: 1.4 - i * 0.35, dir: i % 2 ? -1 : 1 });
  }
  TD.onFrame(function (ctx, t) {
    for (let i = 0; i < orbits.length; i++) {
      const o = orbits[i];
      const a = t * o.sp * o.dir;
      o.e.position.set(Math.cos(a) * o.r, Math.sin(a) * o.r, 0);
    }
  });
  return g;
});`
  },
  {
    id: 'dns', title: 'DNS kettős hélix', category: 'tudomany', type: 'model', emoji: '🧬', accent: '#0e2233', accent2: '#5cffc8',
    desc: 'Kétszálú DNS spirál bázispárokkal, kékkel és zölddel.',
    keys: ['dns', 'hélix', 'helix', 'gén', 'gen', 'örökítőanyag', 'orokitoanyag', 'biológia', 'biologia', 'molekula'],
    prompt: 'Készíts egy DNS kettős hélixet: két egymás körül tekeredő szál, közöttük színes bázispárok, mint egy csavart létra. Kék és zöld szálak, arany és lila bázispárok, stúdióvilágítás.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'studio', ground: false });
  const g = TD.group('DNS kettős hélix');
  const turns = 2.2;
  const R = 0.9;
  const H = 4.4;
  const N = 48;
  const a = [];
  const b = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const ang = t * turns * Math.PI * 2;
    const y = t * H - H / 2;
    a.push([Math.cos(ang) * R, y, Math.sin(ang) * R]);
    b.push([-Math.cos(ang) * R, y, -Math.sin(ang) * R]);
  }
  g.add(TD.tube({ points: a, r: 0.1, mat: 'blue', tubularSeg: 320, radialSeg: 14, name: 'szál A' }));
  g.add(TD.tube({ points: b, r: 0.1, mat: 'teal', tubularSeg: 320, radialSeg: 14, name: 'szál B' }));
  for (let i = 0; i <= 26; i++) {
    const t = i / 26;
    const ang = t * turns * Math.PI * 2;
    const y = t * H - H / 2;
    const x = Math.cos(ang) * R;
    const z = Math.sin(ang) * R;
    g.add(TD.tube({ points: [[x, y, z], [-x, y, -z]], r: 0.045, mat: i % 2 ? 'gold' : 'purple', tubularSeg: 2, radialSeg: 8, name: 'bázispár' }));
  }
  return g;
});`
  },
  {
    id: 'naprendszer', title: 'Naprendszer', category: 'tudomany', type: 'web', emoji: '🪐', accent: '#060a24', accent2: '#ffc94d',
    desc: 'Interaktív Naprendszer: nyolc bolygó kering a Nap körül, kattints rájuk az ismeretterjesztő adatért.',
    keys: ['naprendszer', 'nap', 'bolygó', 'bolygo', 'föld', 'fold', 'mars', 'jupiter', 'szaturnusz', 'csillagászat', 'csillagaszat', 'solar', 'planet'],
    prompt: 'Készíts egy interaktív Naprendszert: középen ragyogó Nap, körülötte nyolc bolygó kering különböző sebességgel, pályagyűrűkkel, a Szaturnusznak gyűrűje van. Kattintásra egy bolygóra írja ki a képernyő tetejére az adatait. Sötét csillagos háttér.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'night', ground: false });
  const g = TD.group('Naprendszer');
  g.add(TD.sphere({ r: 1.15, mat: 'yellow', emissive: 0xffc94d, emissiveIntensity: 1.6, ws: 48, hs: 32, name: 'Nap' }));
  const planets = [
    { n: 'Merkúr', r: 0.13, d: 2.2, c: 'stone', sp: 1.6, info: 'Merkúr – a Naphoz legközelebbi, legkisebb bolygó.' },
    { n: 'Vénusz', r: 0.2, d: 2.9, c: 'orange', sp: 1.2, info: 'Vénusz – forró, sűrű légkörű bolygó.' },
    { n: 'Föld', r: 0.22, d: 3.7, c: 'blue', sp: 1.0, info: 'Föld – az egyetlen ismert élő bolygó.' },
    { n: 'Mars', r: 0.17, d: 4.5, c: 'red', sp: 0.8, info: 'Mars – a vörös bolygó, két holddal.' },
    { n: 'Jupiter', r: 0.5, d: 5.9, c: 'brown', sp: 0.55, info: 'Jupiter – a legnagyobb bolygó, Nagy Vörös Folttal.' },
    { n: 'Szaturnusz', r: 0.42, d: 7.2, c: 'gold', sp: 0.42, info: 'Szaturnusz – híres gyűrűiről.' },
    { n: 'Uránusz', r: 0.3, d: 8.4, c: 'teal', sp: 0.3, info: 'Uránusz – oldalára billent jégóriás.' },
    { n: 'Neptunusz', r: 0.29, d: 9.5, c: 'blue', sp: 0.24, info: 'Neptunusz – a legtávolabbi bolygó.' }
  ];
  const items = [];
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i];
    const orbit = TD.group(p.n + ' pálya');
    orbit.add(TD.torus({ r: p.d, tube: 0.012, mat: 'matte', tseg: 160, rseg: 6, name: p.n + ' pálya' }));
    const holder = TD.group(p.n);
    holder.add(TD.sphere({ r: p.r, mat: p.c, pos: [p.d, 0, 0], ws: 28, hs: 18, name: p.n }));
    if (p.n === 'Szaturnusz') holder.add(TD.torus({ r: 0.78, tube: 0.07, mat: 'gold', pos: [p.d, 0, 0], rot: [75, 0, 0], tseg: 64, rseg: 8, name: 'gyűrű' }));
    orbit.add(holder);
    g.add(orbit);
    items.push({ holder: holder, a0: i * 0.9, sp: p.sp, info: p.info, name: p.n });
  }
  TD.setHud('Kattints egy bolygóra! Húzd a képet a forgatáshoz.');
  TD.onPick(function (hit) {
    if (hit && hit.name) {
      const it = items.filter(function (x) { return x.name === hit.name; })[0];
      TD.setHud(it ? it.info : ('Kiválasztva: ' + hit.name));
    } else TD.setHud('Kattints egy bolygóra!');
  });
  TD.onFrame(function (ctx, t) {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      it.holder.rotation.z = it.a0 + t * it.sp * 0.5;
    }
  });
  return g;
});`
  },
  {
    id: 'fogaskerek', title: 'Fogaskerék', category: 'tudomany', type: 'print', emoji: '⚙️', accent: '#1a1d24', accent2: '#c9ced6',
    desc: 'Nyomtatható 18 fogú fogaskerék aggyal és tengelyfurattal (34 mm átmérő).',
    keys: ['fogaskerék', 'fogaskerek', 'fogaskerék', 'gear', 'kerék', 'kerek', 'mechanika', 'hajtómű', 'hajtomu'],
    prompt: 'Készíts egy nyomtatható fogaskereket: 18 egyenes fog, 34 mm külső átmérő, 5 mm vastag tárcsa, kiemelkedő agy 8,6 mm vastagsággal és 8,4 mm-es tengelyfurattal. Alkalmas 3D nyomtatásra, legalább 2 mm falvastagsággal.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'white', ground: true });
  const g = TD.group('Fogaskerék');
  g.add(TD.extrude({ shape: { gear: { r1: 1.7, r2: 1.4, teeth: 18, hole: 0.42 } }, depth: 0.5, bevel: 0.04, curveSeg: 32, mat: 'metal', pos: [0, 1.7, 0], name: 'fogaskerék' }));
  g.add(TD.lathe({ points: [[0.42, -0.43], [0.78, -0.43], [0.78, 0.43], [0.42, 0.43], [0.42, -0.43]], seg: 64, mat: 'metal', pos: [0, 1.7, 0], rot: [90, 0, 0], name: 'agy' }));
  return g;
});`
  },

  /* ------------------------------ Játékok ------------------------------ */
  {
    id: 'kockajatek', title: 'Kocka-kattintó', category: 'jatekok', type: 'web', emoji: '🟥', accent: '#1a1030', accent2: '#ff6fb5',
    desc: '3D mini-játék: 30 másodperc alatt kattints minél több színes kockára – minden találat színt vált.',
    keys: ['kocka', 'kattint', 'clicker', 'ügyesség', 'ugyesseg', 'pont', 'játék', 'jatek', 'game', 'reflex'],
    prompt: 'Készíts egy 3D kattintós mini-játékot: 3×3-as kockarács lebeg a talaj fölött, minden kocka más színű és lassan billeg. Kattintásra a kocka felugrik, színt vált és pontot ad. 30 másodperc alatt minél több pont. A pontszám és a hátralévő idő a képernyő tetején látszódjon, a játék végén kattintásra újraindul.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'studio', ground: true, bg: '#101a33' });
  const g = TD.group('Kocka-kattintó');
  const PAL = [0xff5a5a, 0xff9a3c, 0xffd23b, 0x5ad86a, 0x2fd0c0, 0x4a8cff, 0x9a6bff, 0xff6fb5, 0xffc94d];
  const cubes = [];
  for (let i = 0; i < 9; i++) {
    const x = ((i % 3) - 1) * 1.5;
    const z = (Math.floor(i / 3) - 1) * 1.5;
    const m = TD.box({ w: 0.95, h: 0.95, d: 0.95, mat: 'matte', pos: [x, 0.85, z], name: 'kocka-' + i });
    m.material.color.set(PAL[i]);
    m.material.roughness = 0.35;
    m.userData.base = 0.85;
    m.userData.pop = 0;
    m.userData.phase = i * 0.7;
    g.add(m);
    cubes.push(m);
  }
  let score = 0;
  let timeLeft = 30;
  let over = false;
  let t0 = -1;
  function hud() {
    TD.setHud(over ? ('Játék vége! Pontszám: ' + score + ' – kattints egy kockára az újrakezdéshez') : ('Pontszám: ' + score + ' · Hátralévő idő: ' + Math.ceil(timeLeft) + ' mp'));
  }
  hud();
  TD.onPick(function (hit) {
    if (over) { score = 0; timeLeft = 30; over = false; t0 = -1; hud(); return; }
    if (!hit || !hit.object || String(hit.object.name).indexOf('kocka-') !== 0) return;
    const m = hit.object;
    m.userData.pop = 1;
    score += 1;
    m.material.color.set(PAL[Math.floor(Math.random() * PAL.length)]);
    hud();
  });
  TD.onFrame(function (ctx, t, dt) {
    if (!over) {
      if (t0 < 0) t0 = t;
      timeLeft = 30 - (t - t0);
      if (timeLeft <= 0) { timeLeft = 0; over = true; hud(); } else hud();
    }
    for (let i = 0; i < cubes.length; i++) {
      const m = cubes[i];
      if (m.userData.pop > 0) { m.userData.pop = Math.max(0, m.userData.pop - dt * 3.2); }
      const pop = m.userData.pop;
      const s = 1 + Math.sin(pop * Math.PI) * 0.32;
      m.scale.set(s, s, s);
      m.position.y = m.userData.base + Math.sin(t * 2 + m.userData.phase) * 0.09 + pop * 0.5;
      m.rotation.y = Math.sin(t * 1.1 + m.userData.phase) * 0.35;
    }
  });
  return g;
});`
  },
  {
    id: 'csillag', title: 'Csillaggyűjtő', category: 'jatekok', type: 'web', emoji: '⭐', accent: '#0a1030', accent2: '#ffd166',
    desc: '3D mini-játék: kattints az úszkáló arany csillagokra, mielőtt lejár a 30 másodperc.',
    keys: ['csillag', 'gyűjt', 'gyujt', 'star', 'űr', 'ur', 'kattint', 'pont', 'játék', 'jatek', 'game'],
    prompt: 'Készíts egy 3D csillaggyűjtő mini-játékot: hét arany csillag lebeg a térben, lassan forognak és billegnek. Kattintásra a csillag eltűnik, új helyen jelenik meg és 10 pontot ad. 30 másodperc az idő, a pontszám és az idő a képernyő tetején. A játék végén kattintásra újraindul.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'night', ground: false });
  const g = TD.group('Csillaggyűjtő');
  const stars = [];
  let score = 0;
  let timeLeft = 30;
  let over = false;
  let t0 = -1;
  function place(m) {
    const a = Math.random() * Math.PI * 2;
    const r = 1.1 + Math.random() * 2.6;
    m.position.set(Math.cos(a) * r, 0.5 + Math.random() * 2.4, Math.sin(a) * r);
    m.userData.by = m.position.y;
  }
  for (let i = 0; i < 7; i++) {
    const m = TD.extrude({ shape: { star: { r1: 0.42, r2: 0.19, points: 5 } }, depth: 0.16, bevel: 0.03, mat: i % 2 ? 'gold' : 'yellow', name: 'csillag-' + i });
    m.userData.ph = i * 1.1;
    m.userData.pop = 0;
    place(m);
    g.add(m);
    stars.push(m);
  }
  TD.setHud('Kattints a csillagokra! 30 másodperced van.');
  TD.onPick(function (hit) {
    if (over) { score = 0; timeLeft = 30; over = false; t0 = -1; TD.setHud('Kattints a csillagokra! 30 másodperced van.'); return; }
    if (!hit || !hit.object || String(hit.object.name).indexOf('csillag-') !== 0) return;
    score += 10;
    hit.object.userData.pop = 1;
    hit.object.scale.set(0.01, 0.01, 0.01);
    place(hit.object);
  });
  TD.onFrame(function (ctx, t, dt) {
    if (!over) {
      if (t0 < 0) t0 = t;
      timeLeft = 30 - (t - t0);
      if (timeLeft <= 0) { timeLeft = 0; over = true; TD.setHud('Játék vége! Pontszám: ' + score + ' – kattints az újrakezdéshez'); }
      else TD.setHud('Pontszám: ' + score + ' · Idő: ' + Math.ceil(timeLeft) + ' mp');
    }
    for (let i = 0; i < stars.length; i++) {
      const m = stars[i];
      m.rotation.y += dt * 1.6;
      m.rotation.z = Math.sin(t * 1.3 + m.userData.ph) * 0.25;
      if (m.userData.pop > 0) { m.userData.pop = Math.max(0, m.userData.pop - dt * 4); const s = 1 - m.userData.pop; m.scale.set(s, s, s); }
      m.position.y = m.userData.by + Math.sin(t * 2 + m.userData.ph) * 0.22;
    }
  });
  return g;
});`
  },
  {
    id: 'varazsgomb', title: 'Varázsgömb', category: 'jatekok', type: 'web', emoji: '🔮', accent: '#0b1026', accent2: '#9a6bff',
    desc: 'Interaktív varázsgömb: kattintásra színt vált a mag és a lebegő gyűrűk, közben folyamatosan forognak.',
    keys: ['gömb', 'gomb', 'varázs', 'varazs', 'interaktív', 'interaktiv', 'szín', 'szin', 'labda', 'bogyó', 'bogyo'],
    prompt: 'Készíts egy interaktív varázsgömböt: üveg burokban ragyogó mag lebeg, körülötte két fém gyűrű forog, márvány talapzaton. Kattintásra a mag, a burok és a gyűrűk színt váltanak (arany, neon, piros, lila, zöld, kék, rózsaszín), a képernyő tetején látszódjon az aktuális szín.',
    code: `TreeD.scene(function (TD, THREE) {
  TD.stage({ env: 'night', ground: true, bg: '#0b1026' });
  const g = TD.group('Varázsgömb');
  const NAMES = ['arany', 'neon', 'piros', 'lila', 'zöld', 'kék', 'rózsaszín'];
  const HEX = ['#ffc94d', '#7ff0ff', '#e23b3b', '#8a4dff', '#2fbf5a', '#2f6cff', '#ff6fb5'];
  let idx = 0;
  const core = TD.sphere({ r: 0.85, mat: 'gold', ws: 48, hs: 32, name: 'mag' });
  const shell = TD.sphere({ r: 1.25, mat: 'glass', ws: 64, hs: 40, name: 'burok' });
  const r1 = TD.torus({ r: 1.6, tube: 0.035, mat: 'neon', tseg: 128, name: 'gyűrű 1' });
  const r2 = TD.torus({ r: 1.85, tube: 0.03, mat: 'chrome', tseg: 128, name: 'gyűrű 2' });
  g.add(core);
  g.add(shell);
  g.add(r1);
  g.add(r2);
  g.add(TD.lathe({ points: [[0, 0], [0.95, 0], [1.05, 0.12], [0.55, 0.42], [0, 0.44]], seg: 48, mat: 'marble', pos: [0, -1.85, 0], name: 'talapzat' }));
  TD.setHud('Kattints a gömbbe – változik a szín! (arany)');
  TD.onPick(function (hit) {
    if (!hit) return;
    idx = (idx + 1) % HEX.length;
    const c = new THREE.Color(HEX[idx]);
    core.material.color.copy(c);
    core.material.emissive.copy(c);
    shell.material.color.copy(c);
    r1.material.color.copy(c);
    r1.material.emissive.copy(c);
    TD.setHud('Szín: ' + NAMES[idx] + ' · Kattints újra!');
  });
  TD.onFrame(function (ctx, t) {
    r1.rotation.set(t * 0.6, t * 0.4, 0);
    r2.rotation.set(-t * 0.35, 0, t * 0.5);
    core.rotation.y = t * 0.3;
    core.position.y = 0.1 + Math.sin(t * 1.8) * 0.08;
  });
  return g;
});`
  }
];

/* Inspiráció ötletek a panelhez (a chatbe küldhető promptok). */
const IDEAS = [
  { emoji: '🏺', title: 'Kerámia váza', type: 'model', prompt: 'Készíts egy elegáns kerámia vázát arany gyűrűkkel, márvány talpon.' },
  { emoji: '🚗', title: 'Koncepcióautó', type: 'model', prompt: 'Készíts egy piros sportos koncepcióautót üvegablakokkal és arany felnikkel.' },
  { emoji: '🔑', title: 'Kulcstartó névvel', type: 'print', prompt: 'Készíts egy nyomtatható kulcstartót „PÉTER” felirattal, lyukkal és fém karikával.' },
  { emoji: '🏡', title: 'Családi ház', type: 'model', prompt: 'Készíts egy családi házat cseréptetővel, kerttel és fákkal.' },
  { emoji: '🌉', title: 'Ívhíd', type: 'model', prompt: 'Készíts egy kőből épült ívhídat pillérekkel és vízzel.' },
  { emoji: '🪐', title: 'Naprendszer', type: 'web', prompt: 'Készíts egy interaktív Naprendszert, kattintásra írja ki a bolygók adatait.' },
  { emoji: '⚙️', title: 'Fogaskerék', type: 'print', prompt: 'Készíts egy nyomtatható 18 fogú fogaskereket tengelyfurattal.' },
  { emoji: '🧬', title: 'DNS hélix', type: 'model', prompt: 'Készíts egy DNS kettős hélixet színes bázispárokkal.' },
  { emoji: '🟥', title: 'Kocka-kattintó', type: 'web', prompt: 'Készíts egy 3D kocka-kattintós mini-játékot 30 másodperces idővel.' },
  { emoji: '⭐', title: 'Csillaggyűjtő', type: 'web', prompt: 'Készíts egy 3D csillaggyűjtő mini-játékot, kattints a lebegő csillagokra.' },
  { emoji: '🔮', title: 'Varázsgömb', type: 'web', prompt: 'Készíts egy interaktív varázsgömböt, ami kattintásra színt vált.' },
  { emoji: '🪑', title: 'Modern szék', type: 'model', prompt: 'Készíts egy modern étkezőszéket fából és fémből, kényelmes ülőfelülettel.' }
];

function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function byId(id) { return TEMPLATES.find((t) => t.id === String(id || '')) || null; }
function list() {
  return TEMPLATES.map((t) => ({ id: t.id, title: t.title, category: t.category, type: t.type, emoji: t.emoji, accent: t.accent, accent2: t.accent2, desc: t.desc, prompt: t.prompt }));
}
/* A típus következtetése a leírásból, ha a felhasználó nem választott. */
function inferType(text) {
  const s = norm(text);
  if (/\bnyomtat|3d print|3d-nyomtat|stl|3mf|falvastag|nyomtathato|nyomtatasra|printable|keychain|kulcstarto|tartó\b|tarto\b|allvany|állvány/.test(s)) return 'print';
  if (/\b(jatek|játék|game|interaktiv|interaktív|kattint|click|weboldal|oldal|mini-?jatek|szimulacio|szimuláció|animacio|animáció|kering|forog|mozog|pörög|porog|naprendszer|szines\?|varazsgomb|varázsgömb)\b/.test(s)) return 'web';
  return 'model';
}
/* A legjobban illő sablon kiválasztása (típus szerint előnyben). */
function choose(prompt, type) {
  const text = norm(prompt);
  let best = null; let bestScore = 0;
  for (const t of TEMPLATES) {
    let score = 0;
    for (const k of t.keys || []) {
      const kk = norm(k);
      if (kk && text.includes(kk)) score += kk.length >= 4 ? 2 : 1;
    }
    if (type && t.type === type) score += 2;
    if (score > bestScore) { bestScore = score; best = t; }
  }
  if (!best) {
    const pool = TEMPLATES.filter((t) => !type || t.type === type);
    best = pool[0] || TEMPLATES[0];
  }
  return best;
}

module.exports = { CATEGORIES, TYPE_LABELS, TEMPLATES, IDEAS, list, byId, inferType, choose, norm };
