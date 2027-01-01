'use strict';
/*
 * TreeAI 0.4.4 – TreeD runtime (scene-építő API)
 *
 * Ez a fájl a TreeD modellek közös nyelve: ugyanaz a `scene.js` fut a nézőben (böngésző, valódi
 * Three.js WebGL-lel) és a főfolyamatban (Node, export: GLB / STL / 3MF / OBJ, nyomtatási ellenőrzés).
 * A scene.js így néz ki:
 *
 *   TreeD.scene(function (TD, THREE) {
 *     const g = TD.group('Autó');
 *     g.add(TD.box({ w: 2, h: 0.4, d: 1, mat: 'metal', pos: [0, 0.3, 0], name: 'alváz' }));
 *     g.add(TD.cyl({ r: 0.3, h: 0.2, mat: 'rubber', pos: [0.7, 0.2, 0.5], rot: [90, 0, 0], name: 'kerék' }));
 *     return g;
 *   });
 *
 * A TD.rot értékei FOKBAN vannak (a belső radianra vált). A primitívek méreteit a TD naplózza
 * (TD._parts), ebből lesz a nyomtatási falvastagság-ellenőrzés és a modell-összegzés.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TreeDRuntime = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const VERSION = '0.4.4';
  const DEG = Math.PI / 180;

  /* ------------------------------ 5x7 pixelbetűk (3D szöveghez) ------------------------------ */
  const FONT = {
    A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
    C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
    D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
    E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
    F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
    G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'],
    H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
    K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
    L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
    M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
    N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
    O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
    Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
    R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
    S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
    T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
    U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
    W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
    X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
    Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
    Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
    '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
    '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
    '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
    '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
    '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
    '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
    '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
    '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
    '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
    '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
    '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
    '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
    '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
    '/': ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....'],
    ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....']
  };
  function foldChar(ch) {
    const c = String(ch || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return c || ' ';
  }

  /* ------------------------------ anyagok ------------------------------ */
  /* Minden előbeállítás: color, metalness, roughness, opacity, emissive, tex (eljárásos textúra). */
  const MATS = {
    metal: { color: 0xc9ced6, metalness: 1, roughness: 0.28 },
    gold: { color: 0xffc94d, metalness: 1, roughness: 0.22 },
    chrome: { color: 0xe9eef5, metalness: 1, roughness: 0.08 },
    copper: { color: 0xd9804f, metalness: 1, roughness: 0.32 },
    glass: { color: 0xbfe6ff, metalness: 0.1, roughness: 0.04, transparent: true, opacity: 0.38 },
    wood: { color: 0xa9743f, metalness: 0, roughness: 0.78, tex: 'wood' },
    stone: { color: 0x9a958c, metalness: 0, roughness: 0.95, tex: 'stone' },
    brick: { color: 0xb5563c, metalness: 0, roughness: 0.9, tex: 'brick' },
    marble: { color: 0xf2efe9, metalness: 0, roughness: 0.32, tex: 'marble' },
    matte: { color: 0xd8d8d8, metalness: 0, roughness: 1 },
    plastic: { color: 0x2f8cff, metalness: 0, roughness: 0.42 },
    rubber: { color: 0x22262b, metalness: 0, roughness: 0.96 },
    ceramic: { color: 0xf7f3ea, metalness: 0, roughness: 0.22 },
    neon: { color: 0x7ff0ff, metalness: 0, roughness: 0.3, emissive: 0x7ff0ff, emissiveIntensity: 1.3 },
    lava: { color: 0xff5a2b, metalness: 0, roughness: 0.5, emissive: 0xff4a1a, emissiveIntensity: 0.9 },
    leaf: { color: 0x3fae5a, metalness: 0, roughness: 0.8, tex: 'fabric' },
    fabric: { color: 0x7a5cff, metalness: 0, roughness: 0.95, tex: 'fabric' },
    water: { color: 0x2b8cff, metalness: 0.2, roughness: 0.06, transparent: true, opacity: 0.55 },
    white: { color: 0xf4f6fa, metalness: 0, roughness: 0.6 },
    black: { color: 0x16181d, metalness: 0.1, roughness: 0.5 },
    red: { color: 0xe23b3b, metalness: 0, roughness: 0.5 },
    orange: { color: 0xff8a2b, metalness: 0, roughness: 0.5 },
    yellow: { color: 0xffd23b, metalness: 0, roughness: 0.5 },
    green: { color: 0x2fbf5a, metalness: 0, roughness: 0.5 },
    blue: { color: 0x2f6cff, metalness: 0, roughness: 0.5 },
    purple: { color: 0x8a4dff, metalness: 0, roughness: 0.5 },
    pink: { color: 0xff6fb5, metalness: 0, roughness: 0.5 },
    teal: { color: 0x1fbfb0, metalness: 0, roughness: 0.5 },
    brown: { color: 0x7a4a24, metalness: 0, roughness: 0.8, tex: 'wood' }
  };

  /* ------------------------------ eljárásos textúrák (csak böngészőben) ------------------------------ */
  function makeCanvasTex(THREE, kind) {
    if (typeof document === 'undefined') return null;
    try {
      const c = document.createElement('canvas'); c.width = 256; c.height = 256;
      const g = c.getContext('2d');
      let seed = 7;
      const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      if (kind === 'wood') {
        g.fillStyle = '#a9743f'; g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 70; i++) {
          g.strokeStyle = `rgba(${60 + Math.floor(rnd() * 40)},${34 + Math.floor(rnd() * 26)},${12 + Math.floor(rnd() * 16)},${0.12 + rnd() * 0.25})`;
          g.lineWidth = 1 + rnd() * 3;
          g.beginPath();
          const y = rnd() * 256; g.moveTo(0, y);
          for (let x = 0; x <= 256; x += 16) g.lineTo(x, y + Math.sin(x / 22 + i) * (2 + rnd() * 3));
          g.stroke();
        }
      } else if (kind === 'stone') {
        g.fillStyle = '#9a958c'; g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 900; i++) {
          const v = Math.floor(120 + rnd() * 70);
          g.fillStyle = `rgba(${v},${v - 4},${v - 10},${0.12 + rnd() * 0.3})`;
          const r = 1 + rnd() * 6; g.beginPath(); g.arc(rnd() * 256, rnd() * 256, r, 0, 6.3); g.fill();
        }
      } else if (kind === 'brick') {
        g.fillStyle = '#7c3b2c'; g.fillRect(0, 0, 256, 256);
        const bh = 32; const bw = 64;
        for (let row = 0; row < 256 / bh; row++) {
          for (let col = -1; col < 256 / bw + 1; col++) {
            const x = col * bw + (row % 2 ? bw / 2 : 0); const y = row * bh;
            const t = rnd();
            g.fillStyle = `rgb(${150 + Math.floor(t * 50)},${62 + Math.floor(t * 26)},${44 + Math.floor(t * 20)})`;
            g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
          }
        }
      } else if (kind === 'marble') {
        g.fillStyle = '#f2efe9'; g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 26; i++) {
          g.strokeStyle = `rgba(120,120,140,${0.06 + rnd() * 0.16})`;
          g.lineWidth = 0.6 + rnd() * 2.4;
          g.beginPath(); let x = rnd() * 256; let y = 0; g.moveTo(x, y);
          while (y < 256) { x += (rnd() - 0.5) * 30; y += 8 + rnd() * 14; g.lineTo(x, y); }
          g.stroke();
        }
      } else if (kind === 'fabric') {
        g.fillStyle = '#7a5cff'; g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 256; i += 4) {
          g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(i, 0, 2, 256);
          g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(0, i, 256, 2);
        }
      } else {
        g.fillStyle = '#cccccc'; g.fillRect(0, 0, 256, 256);
      }
      const t = new THREE.CanvasTexture(c);
      t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2);
      if (THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 4;
      return t;
    } catch (_) { return null; }
  }

  /* ------------------------------ a runtime ------------------------------ */
  function create(THREE) {
    if (!THREE) throw new Error('A TreeD runtime-hoz THREE kell.');
    const texCache = {};
    const hooks = { frame: [], pick: [], key: [] };
    const S = {
      parts: [], stage: {}, hud: '', builder: null, group: null, built: false, error: '',
      stats: { meshes: 0, triangles: 0 }, tex: 0
    };

    function v3(a, dflt) {
      if (a == null) return dflt || [0, 0, 0];
      if (typeof a === 'number') return [a, a, a];
      if (Array.isArray(a)) return [Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0];
      return dflt || [0, 0, 0];
    }
    function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
    function material(mat, opts) {
      let m = mat;
      if (m && typeof m === 'object' && m.isMaterial) return m;
      let spec;
      const name = typeof m === 'string' ? m.trim() : '';
      if (name && /^#[0-9a-f]{3,8}$/i.test(name)) spec = { color: new THREE.Color(name), metalness: 0.05, roughness: 0.6 };
      else if (name && MATS[name.toLowerCase()]) spec = { ...MATS[name.toLowerCase()] };
      else if (name) spec = { ...MATS.matte, color: 0x9aa3b2 };
      else spec = { ...MATS.matte };
      const o = opts && typeof opts === 'object' ? opts : {};
      const p = {
        color: spec.color, metalness: spec.metalness != null ? spec.metalness : 0.1, roughness: spec.roughness != null ? spec.roughness : 0.6,
        transparent: !!spec.transparent, opacity: spec.opacity != null ? spec.opacity : 1,
        emissive: spec.emissive || 0x000000, emissiveIntensity: spec.emissiveIntensity != null ? spec.emissiveIntensity : 1
      };
      if (o.color != null) p.color = o.color;
      if (o.metalness != null) p.metalness = num(o.metalness, p.metalness);
      if (o.roughness != null) p.roughness = num(o.roughness, p.roughness);
      if (o.opacity != null) { p.opacity = num(o.opacity, 1); p.transparent = p.opacity < 1; }
      if (o.emissive != null) p.emissive = o.emissive;
      if (o.emissiveIntensity != null) p.emissiveIntensity = num(o.emissiveIntensity, 1);
      if (o.wireframe) p.wireframe = true;
      if (o.flatShading) p.flatShading = true;
      if (o.doubleSide) p.side = THREE.DoubleSide;
      const texKind = o.tex || spec.tex;
      if (texKind && typeof texKind === 'string') {
        if (!(texKind in texCache)) texCache[texKind] = makeCanvasTex(THREE, texKind);
        if (texCache[texKind]) p.map = texCache[texKind];
      }
      if (o.texUrl && typeof o.texUrl === 'string' && /^data:image\//.test(o.texUrl)) {
        try {
          const img = new Image(); img.onload = () => { if (p.map && p.map.dispose) p.map.dispose(); p.map = new THREE.Texture(img); p.map.needsUpdate = true; p.needsUpdate = true; };
          img.src = o.texUrl;
        } catch (_) { /* ignore */ }
      }
      const m2 = new THREE.MeshStandardMaterial(p);
      return m2;
    }
    function applyTransform(obj, o) {
      const pos = v3(o && o.pos, [0, 0, 0]);
      const rot = v3(o && o.rot, [0, 0, 0]);
      obj.position.set(pos[0], pos[1], pos[2]);
      obj.rotation.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
      if (o && o.scale != null) {
        const sc = typeof o.scale === 'number' ? [o.scale, o.scale, o.scale] : v3(o.scale, [1, 1, 1]);
        obj.scale.set(sc[0] || 1, sc[1] || 1, sc[2] || 1);
      }
      if (o && o.name) obj.name = String(o.name);
      if (o && o.castShadow === false) obj.castShadow = false;
      return obj;
    }
    function register(obj, kind, dims, o) {
      S.parts.push({ kind, name: (o && o.name) || '', dims: dims.map((x) => Math.round(Math.abs(num(x, 0)) * 1000) / 1000), mat: (o && typeof o.mat === 'string') ? o.mat : '' });
      return obj;
    }
    function finish(mesh, kind, dims, o) {
      mesh.castShadow = !(o && o.castShadow === false);
      mesh.receiveShadow = !(o && o.receiveShadow === false);
      mesh.userData.td = { kind, dims };
      register(mesh, kind, dims, o);
      return mesh;
    }

    /* ---------- primitívek ---------- */
    const TD = {
      version: VERSION,
      THREE,
      MATS,
      materials: Object.keys(MATS),
      scene(fn) { S.builder = fn; return TD; },
      group(name) { const g = new THREE.Group(); if (name) g.name = String(name); return g; },
      material(name, opts) { return material(name, opts); },
      stage(o) { if (o && typeof o === 'object') Object.assign(S.stage, o); return TD; },
      setStage(o) { return TD.stage(o); },
      onFrame(cb) { if (typeof cb === 'function') hooks.frame.push(cb); return TD; },
      onPick(cb) { if (typeof cb === 'function') hooks.pick.push(cb); return TD; },
      onKey(cb) { if (typeof cb === 'function') hooks.key.push(cb); return TD; },
      setHud(text) { S.hud = String(text == null ? '' : text).slice(0, 200); if (typeof TD._hudSink === 'function') { try { TD._hudSink(S.hud); } catch (_) { /* ignore */ } } return TD; },
      hud() { return S.hud; },
      hooks,
      state: S,
      _hudSink: null,
      get parts() { return S.parts; },

      box(o = {}) {
        const w = num(o.w, 1), h = num(o.h, 1), d = num(o.d, 1);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, num(o.wSeg, 1), num(o.hSeg, 1), num(o.dSeg, 1)), material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        return finish(mesh, 'box', [w, h, d], o);
      },
      cyl(o = {}) {
        const r = num(o.r, 0.5), r2 = o.r2 != null ? num(o.r2, r) : r, h = num(o.h, 1), seg = Math.max(3, Math.min(96, Math.round(num(o.seg, 32))));
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r2, h, seg, 1, !!o.open), material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        return finish(mesh, 'cyl', [Math.max(r, r2) * 2, h, Math.max(r, r2) * 2], o);
      },
      cone(o = {}) {
        const r = num(o.r, 0.5), h = num(o.h, 1), seg = Math.max(3, Math.min(96, Math.round(num(o.seg, 32))));
        const mesh = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg, 1, !!o.open), material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        return finish(mesh, 'cone', [r * 2, h, r * 2], o);
      },
      sphere(o = {}) {
        const r = num(o.r, 0.5), ws = Math.max(6, Math.min(96, Math.round(num(o.ws, 32)))), hs = Math.max(4, Math.min(64, Math.round(num(o.hs, 20))));
        const args = [r, ws, hs];
        if (o.phiStart != null || o.phiLength != null || o.thetaStart != null || o.thetaLength != null) {
          args.push(num(o.phiStart, 0), o.phiLength != null ? num(o.phiLength, Math.PI * 2) : Math.PI * 2, num(o.thetaStart, 0), o.thetaLength != null ? num(o.thetaLength, Math.PI) : Math.PI);
        }
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(...args), material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        return finish(mesh, 'sphere', [r * 2, r * 2, r * 2], o);
      },
      torus(o = {}) {
        const r = num(o.r, 0.6), tube = num(o.tube, 0.18), rs = Math.max(3, Math.min(48, Math.round(num(o.rseg, 16)))), ts = Math.max(8, Math.min(128, Math.round(num(o.tseg, 48))));
        const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, tube, rs, ts, o.arc != null ? num(o.arc, Math.PI * 2) : Math.PI * 2), material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        return finish(mesh, 'torus', [(r + tube) * 2, (r + tube) * 2, tube * 2], o);
      },
      plane(o = {}) {
        const w = num(o.w, 2), h = num(o.h, 2);
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h, num(o.wSeg, 1), num(o.hSeg, 1)), material(o.mat || 'matte', { doubleSide: true, ...o }));
        applyTransform(mesh, o);
        mesh.castShadow = false;
        return finish(mesh, 'plane', [w, h, 0.001], { ...o, castShadow: false });
      },
      /* Kihúzás (Extrude): shape lehet [[x,y],...] pontsor, { rect:[w,h] }, { circle:r }, { star:{r1,r2,points} }, { gear:{r1,r2,teeth} } */
      extrude(o = {}) {
        const shape = new THREE.Shape();
        const sh = o.shape;
        if (Array.isArray(sh) && sh.length >= 3) {
          sh.forEach((p, i) => { const x = num(p[0], 0), y = num(p[1], 0); if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y); });
          shape.closePath();
        } else if (sh && sh.rect) {
          const w = num(sh.rect[0], 1), h = num(sh.rect[1], 1);
          shape.moveTo(-w / 2, -h / 2); shape.lineTo(w / 2, -h / 2); shape.lineTo(w / 2, h / 2); shape.lineTo(-w / 2, h / 2); shape.closePath();
        } else if (sh && sh.circle != null) {
          const r = num(sh.circle, 0.5);
          shape.absarc(0, 0, r, 0, Math.PI * 2, false);
        } else if (sh && sh.star) {
          const r1 = num(sh.star.r1, 1), r2 = num(sh.star.r2, 0.45), pts = Math.max(3, Math.min(24, Math.round(num(sh.star.points, 5))));
          for (let i = 0; i < pts * 2; i++) { const a = (i / (pts * 2)) * Math.PI * 2 - Math.PI / 2; const r = i % 2 ? r2 : r1; const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y); }
          shape.closePath();
        } else if (sh && sh.gear) {
          const r1 = num(sh.gear.r1, 1), r2 = num(sh.gear.r2, 0.8), teeth = Math.max(6, Math.min(60, Math.round(num(sh.gear.teeth, 12))));
          const hole = num(sh.gear.hole, r1 * 0.3);
          const step = (Math.PI * 2) / teeth;
          for (let i = 0; i < teeth; i++) {
            const a0 = i * step, a1 = a0 + step * 0.22, a2 = a0 + step * 0.5, a3 = a0 + step * 0.72;
            const pts = [[a0, r2], [a1, r2], [a2, r1], [a3, r1]];
            pts.forEach(([a, r], k) => { const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i === 0 && k === 0) shape.moveTo(x, y); else shape.lineTo(x, y); });
          }
          shape.closePath();
          if (hole > 0.01) { const hpath = new THREE.Path(); hpath.absarc(0, 0, hole, 0, Math.PI * 2, true); shape.holes.push(hpath); }
        } else {
          const w = num(o.w, 1), h = num(o.h, 1);
          shape.moveTo(-w / 2, -h / 2); shape.lineTo(w / 2, -h / 2); shape.lineTo(w / 2, h / 2); shape.lineTo(-w / 2, h / 2); shape.closePath();
        }
        const depth = num(o.depth, 0.4);
        const bevel = num(o.bevel, 0);
        if (Array.isArray(o.holes)) {
          for (const h of o.holes) {
            if (!h) continue;
            const hp = new THREE.Path();
            if (h.circle != null) hp.absarc(num(h.x, 0), num(h.y, 0), num(h.circle, 0.1), 0, Math.PI * 2, true);
            else if (Array.isArray(h.points) && h.points.length >= 3) {
              h.points.forEach((p, i) => { const x = num(p[0], 0), y = num(p[1], 0); if (i === 0) hp.moveTo(x, y); else hp.lineTo(x, y); });
              hp.closePath();
            } else continue;
            shape.holes.push(hp);
          }
        }
        const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: Math.max(8, Math.round(num(o.curveSeg, 24))), steps: 1 });
        geo.translate(0, 0, -depth / 2);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        return finish(mesh, 'extrude', [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z], o);
      },
      /* Forgásfelület (Lathe): points: [[r, y], ...] */
      lathe(o = {}) {
        const pts = (Array.isArray(o.points) ? o.points : [[0, 0], [0.5, 0], [0.5, 1], [0, 1]]).map((p) => new THREE.Vector2(Math.max(0.0001, num(p[0], 0)), num(p[1], 0)));
        const seg = Math.max(3, Math.min(128, Math.round(num(o.seg, 40))));
        const geo = new THREE.LatheGeometry(pts, seg);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        return finish(mesh, 'lathe', [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z], o);
      },
      /* Cső (Tube) egy 3D pontsoron végig */
      tube(o = {}) {
        const raw = Array.isArray(o.points) && o.points.length >= 2 ? o.points : [[0, 0, 0], [0, 1, 0]];
        const pts = raw.map((p) => new THREE.Vector3(num(p[0], 0), num(p[1], 0), num(p[2], 0)));
        const curve = new THREE.CatmullRomCurve3(pts, !!o.closed, o.curveType || 'centripetal', 0.5);
        const r = num(o.r, 0.1);
        const tseg = Math.max(4, Math.min(400, Math.round(num(o.tubularSeg, Math.max(24, pts.length * 16)))));
        const rseg = Math.max(3, Math.min(32, Math.round(num(o.radialSeg, 12))));
        const geo = new THREE.TubeGeometry(curve, tseg, r, rseg, !!o.closed);
        const mesh = new THREE.Mesh(geo, material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        return finish(mesh, 'tube', [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z], o);
      },
      /* 3D szöveg: beépített 5x7 pixelbetűk kihúzva (nincs külső betűtípus) */
      text(o = {}) {
        const text = String(o.text != null ? o.text : (o.value != null ? o.value : 'TEXT'));
        const size = num(o.size, 1);
        const depth = num(o.depth, size * 0.18);
        const s = size / 7;
        const chars = [...text].map(foldChar);
        const base = new THREE.BoxGeometry(s, s, depth).toNonIndexed();
        const bpos = base.attributes.position.array; const bnor = base.attributes.normal.array;
        const vertsPer = base.attributes.position.count;
        const cells = [];
        let col = 0;
        for (const ch of chars) {
          const glyph = FONT[ch] || FONT['?'];
          for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (glyph[r][c] === '#') cells.push([col + c, 6 - r]);
          col += 6;
        }
        const totalCols = Math.max(1, col - 1);
        const offsetX = -(totalCols * s) / 2;
        const offsetY = -(7 * s) / 2;
        const n = cells.length * vertsPer;
        const pos = new Float32Array(n * 3); const nor = new Float32Array(n * 3);
        let k = 0;
        for (const [cx, cy] of cells) {
          const dx = offsetX + cx * s + s / 2; const dy = offsetY + cy * s + s / 2;
          for (let i = 0; i < vertsPer; i++) {
            pos[k * 3] = bpos[i * 3] + dx; pos[k * 3 + 1] = bpos[i * 3 + 1] + dy; pos[k * 3 + 2] = bpos[i * 3 + 2];
            nor[k * 3] = bnor[i * 3]; nor[k * 3 + 1] = bnor[i * 3 + 1]; nor[k * 3 + 2] = bnor[i * 3 + 2];
            k++;
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.computeBoundingBox();
        const mesh = new THREE.Mesh(geo, material(o.mat || 'gold', o));
        applyTransform(mesh, o);
        const bb = geo.boundingBox;
        return finish(mesh, 'text', [bb.max.x - bb.min.x, bb.max.y - bb.min.y, depth], o);
      },
      /* Nyers mesh saját BufferGeometry-vel: { positions:[...], indices:[...], mat } */
      mesh(o = {}) {
        let geo;
        if (o.geometry && o.geometry.isBufferGeometry) geo = o.geometry;
        else {
          geo = new THREE.BufferGeometry();
          const p = Array.isArray(o.positions) ? o.positions : [];
          geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
          if (Array.isArray(o.indices) && o.indices.length) geo.setIndex(o.indices);
          geo.computeVertexNormals();
        }
        const mesh = new THREE.Mesh(geo, material(o.mat || 'matte', o));
        applyTransform(mesh, o);
        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        return finish(mesh, 'mesh', [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z], o);
      }
    };

    /* ---------- összeállítás ---------- */
    function countTriangles(group) {
      let tris = 0; let meshes = 0;
      group.traverse((o) => {
        if (!o.isMesh) return;
        meshes++;
        const g = o.geometry; if (!g || !g.attributes || !g.attributes.position) return;
        const c = g.index ? g.index.count : g.attributes.position.count;
        tris += Math.floor(c / 3);
      });
      return { tris, meshes };
    }
    function computeStats(group) {
      group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(group);
      const size = new THREE.Vector3(); const center = new THREE.Vector3();
      box.getSize(size); box.getCenter(center);
      const t = countTriangles(group);
      return {
        meshes: t.meshes, triangles: t.tris,
        size: [round3(size.x), round3(size.y), round3(size.z)],
        center: [round3(center.x), round3(center.y), round3(center.z)],
        min: [round3(box.min.x), round3(box.min.y), round3(box.min.z)],
        max: [round3(box.max.x), round3(box.max.y), round3(box.max.z)]
      };
    }
    function round3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }

    /* A regisztrált építő futtatása; visszaadja a THREE.Group-ot. */
    TD.build = function build() {
      S.parts = []; S.hud = ''; S.error = ''; S.built = false;
      hooks.frame.length = 0; hooks.pick.length = 0; hooks.key.length = 0;
      if (typeof S.builder !== 'function') throw new Error('A scene.js nem hívta meg a TreeD.scene(...) függvényt.');
      const out = S.builder(TD, THREE);
      let group = out;
      if (!group || !group.isObject3D) {
        if (Array.isArray(out)) { group = new THREE.Group(); out.forEach((o) => { if (o && o.isObject3D) group.add(o); }); }
        else throw new Error('A scene.js építője nem adott vissza Three.js objektumot (group/mesh).');
      }
      if (typeof out.isMesh === 'boolean' && out.isMesh) { const g = new THREE.Group(); g.add(out); group = g; }
      S.group = group;
      S.built = true;
      S.stats = computeStats(group);
      return group;
    };
    /* Kód futtatása (Node): a scene.js szövegét lefuttatja, majd megépíti. */
    TD.run = function run(code) {
      S.builder = null;
      // eslint-disable-next-line no-new-func
      const fn = new Function('TreeD', 'THREE', `"use strict";\n${String(code || '')}\n;return TreeD.build();`);
      return fn(TD, THREE);
    };
    TD.stats = () => ({ ...S.stats });
    TD.reset = () => { S.parts = []; S.hud = ''; S.stage = {}; S.builder = null; S.group = null; S.built = false; hooks.frame.length = 0; hooks.pick.length = 0; hooks.key.length = 0; };
    return TD;
  }

  return { VERSION, create, MATS, FONT };
});
