'use strict';
/*
 * TreeAI Bot – a kisállat viselkedésének állapotgépe (tiszta logika)
 * -------------------------------------------------------------------
 * Ez a modul nem tud az Electronról, a képernyőről vagy az egérről: minden
 * bemenetet (kurzor, tétlenség, képernyőn talált célpontok, ablakhelyzet)
 * paraméterként kap, és „parancsokat” ad vissza, amelyeket a főfolyamat
 * (main.js) hajt végre: repülés egy pontra, zuhanás, követés, pózváltás.
 * Így a viselkedés önteszttel (scripts/pet-selftest.js) ellenőrizhető.
 *
 * Állapotok:
 *   taskbar    – a tálcán (a munkaterület alsó szélén) áll
 *   fly        – repül egy célpontra vagy a tálca egy pontjára
 *   hop        – az unatkozó „felrepül – odébb száll – vissza” ugrások egy lépése
 *   roam       – egy képernyőn lévő szövegen / ikonon / gombon áll
 *   missing    – a célpont eltűnt; 0,5 mp-ig még ugyanúgy áll
 *   scared     – felnéz és megijed
 *   fall       – zuhan (a tálca felé, de legfeljebb fallMaxPx-ig)
 *   surprised  – váratlanul a tálcán ért földet: meglepődve körülnéz
 *   bump       – beverte a fejét a képernyő tetejébe: csillagok
 *   stuck      – a tálcába „akadt” görgetés közben: körülnéz, odébb száll
 *   drag       – a felhasználó húzza (ilyenkor a főfolyamat mozgat)
 *   hoverback  – levegőben elengedték: kis szünet után a tálcára repül
 */
const DEFAULTS = {
  live: true,
  roam: true,
  bored: true,
  footRatio: 0.95,
  boredMinMs: 20000,
  boredMaxMs: 28000,
  roamIdleSec: 30,
  roamCooldownMs: 5000,
  roamRetryMs: 6000,
  dwellMs: 30000,
  missingDelayMs: 500,
  scaredMs: 450,
  fallMaxPx: 90,
  surpriseMs: 1400,
  followMs: 2000,
  bumpMs: 1500,
  stuckMs: 1200,
  hopAsidePx: 40,
  hopLiftPx: 46,
  hopDistPx: 34,
  hopPauseMs: 260,
  hoverBackMs: 450,
  targetMovePx: 6,
  targetMinW: 14,
  targetMinH: 8,
  targetMaxH: 180,
  targetMaxW: 1000,
  cursorRestPx: 26
};

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rectOf(t) { return { x: t.x, y: t.y, w: t.w, h: t.h }; }
function centerOf(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }

class PetBrain {
  constructor(opts = {}) {
    this.cfg = { ...DEFAULTS, ...(opts.config || {}) };
    this.random = typeof opts.random === 'function' ? opts.random : Math.random;
    this.size = Number(opts.size) || 120;
    this.workArea = opts.workArea || { x: 0, y: 0, width: 1920, height: 1040 };
    this.display = opts.display || { x: 0, y: 0, width: 1920, height: 1080 };
    this.pos = { x: opts.x || 0, y: opts.y || 0 };
    this.state = 'taskbar';
    this.pose = 'stand';
    this.anchor = { x: this.pos.x, y: this.pos.y };
    this.target = null;
    this.targetBase = null;
    this.fx = 0.5;
    this.targets = [];
    this.cursor = null;
    this.cursorMovedAt = 0;
    this.idleSec = 0;
    this.seq = null;
    this.seqI = 0;
    this.seqPauseUntil = 0;
    this.dest = null;
    this.followUntil = 0;
    this.boredUntil = 0;
    this.roamAfter = 0;
    this.landedAt = 0;
    this.missingAt = 0;
    this.scaredAt = 0;
    this.bumpAt = 0;
    this.surpriseAt = 0;
    this.stuckAt = 0;
    this.hoverAt = 0;
    this.history = [];
  }

  /* ------------------------------ segédek -------------------------------- */
  ledgeY() { return Math.round(this.workArea.y + this.workArea.height - this.size); }
  maxX() { return this.workArea.x + this.workArea.width - this.size; }
  minX() { return this.workArea.x; }
  rand(a, b) { return a + (b - a) * this.random(); }

  configure(patch = {}) {
    if (patch.config) this.cfg = { ...this.cfg, ...patch.config };
    if (patch.size) this.size = Number(patch.size) || this.size;
    if (patch.workArea) this.workArea = patch.workArea;
    if (patch.display) this.display = patch.display;
    return this;
  }

  setPose(p, out, force) {
    if (p === this.pose && !force) return;
    this.pose = p;
    out.push({ type: 'pose', pose: p });
  }

  setState(s) { this.state = s; this.history.push(s); if (this.history.length > 40) this.history.shift(); }

  /* A tálcán töltött idő újraindítása (boredom + roam cooldown). */
  restOnTaskbar(now) {
    this.boredUntil = now + this.rand(this.cfg.boredMinMs, this.cfg.boredMaxMs);
    this.roamAfter = now + this.cfg.roamCooldownMs;
  }

  /* A kisállat a tálcára érkezett: innen indul a tétlenségi időzítő. */
  enterTaskbar(now, pos) {
    if (pos) this.pos = { x: Math.round(pos.x), y: Math.round(pos.y) };
    this.pos.y = this.ledgeY();
    this.pos.x = clamp(this.pos.x, this.minX(), this.maxX());
    this.anchor = { x: this.pos.x, y: this.pos.y };
    this.setState('taskbar');
    this.target = null;
    this.targetBase = null;
    this.seq = null;
    this.pendingHop = false;
    this.followUntil = 0;
    this.landedAt = now;
    this.restOnTaskbar(now);
  }

  /* --------------------------- célpont kezelés ---------------------------- */
  isValidTarget(t) {
    const c = this.cfg;
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.w) || !Number.isFinite(t.h)) return false;
    if (t.w < c.targetMinW || t.h < c.targetMinH || t.h > c.targetMaxH || t.w > c.targetMaxW) return false;
    const d = this.display;
    const wa = this.workArea;
    if (t.x < d.x - 2 || t.y < d.y - 2) return false;
    if (t.x + t.w > d.x + d.width + 2) return false;
    if (t.y + t.h > wa.y + wa.height - 6) return false; // a tálca sávjában nincs mit megállni
    if (t.kind === 'text' && String(t.label || '').trim().length < 2) return false;
    // a saját ablakunkat (a kisállatot) ne válasszuk célpontnak
    const p = this.pos;
    const overlap = !(t.x + t.w < p.x + 4 || t.x > p.x + this.size - 4 || t.y + t.h < p.y + 4 || t.y > p.y + this.size - 4);
    if (overlap) return false;
    return true;
  }

  pickTarget(excludeId) {
    const cands = (this.targets || []).filter((t) => t && t.id !== excludeId && this.isValidTarget(t));
    if (!cands.length) return null;
    const i = Math.floor(this.random() * cands.length) % cands.length;
    return cands[i];
  }

  /* Hol álljon a kisállat, ha a megadott célpontra száll (ablak bal felső sarka). */
  landingPos(t, fx) {
    const frac = fx === undefined ? (t.fx !== undefined ? t.fx : this.fx) : fx;
    const cx = t.x + t.w * frac;
    let x = Math.round(cx - this.size / 2);
    let y = Math.round(t.y + t.h + 2 - this.size * this.cfg.footRatio);
    x = clamp(x, this.minX(), this.maxX());
    y = clamp(y, this.display.y, this.ledgeY());
    return { x, y };
  }

  /* A megadott célpont új változata a frissen beolvasott listából. */
  findTarget(t) {
    if (!t) return null;
    const list = this.targets || [];
    let same = list.find((x) => x.id === t.id);
    if (same) return same;
    // ha az azonosító megváltozott (pl. OCR), a legközelebbi azonos típusú és feliratú elem
    const near = list.filter((x) => x.kind === t.kind && String(x.label || '') === String(t.label || '') && Math.abs(x.y - t.y) < 120 && Math.abs(x.x - t.x) < 400)
      .sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y));
    return near[0] || null;
  }

  /* ------------------------------ repülés -------------------------------- */
  arcFor(from, to, lift) {
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    if (lift !== undefined) return lift;
    return Math.round(clamp(dist * 0.16, 22, 110));
  }

  flyTo(now, out, to, kind, extra = {}) {
    this.dest = { x: Math.round(to.x), y: Math.round(to.y), kind, ...extra };
    this.setState('fly');
    this.setPose('fly', out);
    out.push({ type: 'flyTo', x: this.dest.x, y: this.dest.y, kind, arc: this.arcFor(this.pos, this.dest, extra.arc), targetId: extra.targetId });
  }

  flyToTaskbar(now, out, fromX) {
    const x = clamp(fromX === undefined ? this.pos.x : fromX, this.minX(), this.maxX());
    this.flyTo(now, out, { x, y: this.ledgeY() }, 'taskbar');
  }

  startFlyToTarget(now, t, out) {
    const fx = 0.3 + this.random() * 0.4;
    this.target = t;
    this.targetBase = rectOf(t);
    this.fx = fx;
    const p = this.landingPos(t, fx);
    this.flyTo(now, out, p, 'target', { targetId: t.id, fx });
  }

  /* ------------------------------ ugrások -------------------------------- */
  startSeq(now, out, steps) {
    this.seq = steps;
    this.seqI = 0;
    this.nextHop(now, out);
  }

  nextHop(now, out) {
    if (!this.seq || this.seqI >= this.seq.length) {
      const last = this.seq && this.seq[this.seq.length - 1];
      this.seq = null;
      this.enterTaskbar(now, { x: last ? last.x : this.pos.x, y: this.ledgeY() });
      this.setPose('stand', out);
      return;
    }
    const s = this.seq[this.seqI];
    this.seqI += 1;
    this.dest = { x: Math.round(s.x), y: Math.round(s.y), kind: 'hop' };
    this.setState('hop');
    this.setPose('fly', out);
    out.push({ type: 'flyTo', x: this.dest.x, y: this.dest.y, kind: 'hop', arc: s.arc !== undefined ? s.arc : this.cfg.hopLiftPx });
  }

  hopDir() {
    const c = this.anchor.x + this.size / 2;
    const mid = this.display.x + this.display.width / 2;
    return c <= mid ? 1 : -1;
  }

  hopAside(now, out) {
    const d = this.hopDir();
    const x = clamp(this.anchor.x + d * this.cfg.hopAsidePx, this.minX(), this.maxX());
    const y = this.ledgeY();
    this.startSeq(now, out, [{ x, y, arc: this.cfg.hopLiftPx }]);
  }

  /* ------------------------- a fő belépési pontok ------------------------- */
  tick(now, input = {}) {
    const out = [];
    if (input.size) this.size = Number(input.size) || this.size;
    if (input.workArea) this.workArea = input.workArea;
    if (input.display) this.display = input.display;
    if (input.pos) this.pos = { x: Math.round(input.pos.x), y: Math.round(input.pos.y) };
    if (input.cursor !== undefined) this.cursor = input.cursor;
    if (input.cursorMovedAt) this.cursorMovedAt = input.cursorMovedAt;
    if (input.idleSec !== undefined) this.idleSec = Number(input.idleSec) || 0;
    if (Array.isArray(input.targets)) this.targets = input.targets;
    if (!this.cfg.live) return out;
    if (this.state === 'drag') return out;

    switch (this.state) {
      case 'taskbar': this.tickTaskbar(now, out); break;
      case 'fly': break; // a főfolyamat repíti; érkezéskor arrived()
      case 'hop': this.tickHopPause(now, out); break;
      case 'roam': this.tickRoam(now, out); break;
      case 'missing': this.tickMissing(now, out); break;
      case 'scared': this.tickScared(now, out); break;
      case 'fall': break; // a főfolyamat ejti; földet éréskor landed()
      case 'surprised': this.tickTimed(now, out, this.surpriseAt, this.cfg.surpriseMs, () => { this.hopAside(now, out); }); break;
      case 'bump': this.tickTimed(now, out, this.bumpAt, this.cfg.bumpMs, () => { this.flyToTaskbar(now, out); }); break;
      case 'stuck': this.tickTimed(now, out, this.stuckAt, this.cfg.stuckMs, () => { this.hopAside(now, out); }); break;
      case 'hoverback': if (now - this.hoverAt >= this.cfg.hoverBackMs) this.flyToTaskbar(now, out); break;
      default: this.enterTaskbar(now, this.pos); this.setPose('stand', out); break;
    }
    return out;
  }

  tickTimed(now, out, since, ms, fn) {
    if (now - since >= ms) fn();
  }

  cursorNearPet() {
    const c = this.cursor;
    if (!c) return false;
    const r = this.cfg.cursorRestPx;
    return c.x >= this.pos.x - r && c.x <= this.pos.x + this.size + r && c.y >= this.pos.y - r && c.y <= this.pos.y + this.size + r;
  }

  tickTaskbar(now, out) {
    // a tálcán állunk: a pozíció a tálca szélén legyen
    this.pos.y = this.ledgeY();
    // a landolás utáni rövid „boldog” póz után visszatérünk a semleges állásba
    if (this.pose !== 'stand' && now - this.landedAt > 900) this.setPose('stand', out);
    // ha az egér a kisállaton (vagy közvetlenül mellette) van, újraindul az unalom-időzítő
    if (this.cursorNearPet() || (this.cursorMovedAt && now - this.cursorMovedAt < 900)) {
      this.restOnTaskbar(now);
    }
    // 1) hosszú tétlenség a gépen: szálljon át egy szövegre / ikonra / gombra
    if (this.cfg.roam && now >= this.roamAfter && this.idleSec >= this.cfg.roamIdleSec) {
      const t = this.pickTarget(null);
      if (t) { this.startFlyToTarget(now, t, out); return; }
      this.roamAfter = now + this.cfg.roamRetryMs;
    }
    // 2) unatkozó kis repülés: fel, kicsit odébb, fel, vissza (csak teljes módban)
    if (this.cfg.bored !== false && now >= this.boredUntil) {
      const d = this.hopDir();
      const side = clamp(this.anchor.x + d * this.cfg.hopDistPx, this.minX(), this.maxX());
      const y = this.ledgeY();
      this.startSeq(now, out, [
        { x: side, y, arc: this.cfg.hopLiftPx },
        { x: this.anchor.x, y, arc: this.cfg.hopLiftPx }
      ]);
    }
  }

  tickRoam(now, out) {
    const t = this.target;
    if (!t) { this.flyToTaskbar(now, out); return; }
    const cur = this.findTarget(t);
    if (!cur) {
      // a szöveg/ikon eltűnt: 0,5 mp-ig még ugyanúgy áll, aztán felnéz és megijed
      this.setState('missing');
      this.missingAt = now;
      return;
    }
    const base = this.targetBase;
    const dx = cur.x - base.x;
    const dy = cur.y - base.y;
    if (Math.abs(dx) > this.cfg.targetMovePx || Math.abs(dy) > this.cfg.targetMovePx) {
      // a célpont elmozdult (pl. görgetés): a kisállat vele megy
      this.target = cur;
      this.targetBase = rectOf(cur);
      if (!this.followUntil) this.followUntil = now + this.cfg.followMs;
      const nx = clamp(this.pos.x + dx, this.minX(), this.maxX());
      const ny = this.pos.y + dy;
      const top = this.display.y + 2;
      const ledge = this.ledgeY();
      if (ny <= top) {
        // lefelé görgettek: a madár felért a képernyő tetejére -> fejbe verés
        this.pos = { x: nx, y: top };
        this.setState('bump');
        this.bumpAt = now;
        this.setPose('bump', out);
        out.push({ type: 'bump', x: this.pos.x, y: this.pos.y });
        return;
      }
      if (ny >= ledge) {
        // felfelé görgettek és a tálcában megakadt
        this.pos = { x: nx, y: ledge };
        this.anchor = { x: nx, y: ledge };
        this.setState('stuck');
        this.stuckAt = now;
        this.setPose('look', out);
        out.push({ type: 'followTo', x: nx, y: ledge });
        return;
      }
      this.pos = { x: nx, y: ny };
      out.push({ type: 'followTo', x: nx, y: ny });
    }
    if (this.followUntil && now >= this.followUntil) { this.flyToTaskbar(now, out); return; }
    // sokáig egy helyen áll: váltson másik célpontra
    if (!this.followUntil && now - this.landedAt >= this.cfg.dwellMs) {
      const other = this.pickTarget(t.id);
      if (other) { this.startFlyToTarget(now, other, out); return; }
      this.flyToTaskbar(now, out);
    }
  }

  tickMissing(now, out) {
    if (now - this.missingAt >= this.cfg.missingDelayMs) {
      this.setState('scared');
      this.scaredAt = now;
      this.setPose('scared', out);
      out.push({ type: 'scared' });
    }
  }

  tickScared(now, out) {
    if (now - this.scaredAt < this.cfg.scaredMs) return;
    const ledge = this.ledgeY();
    const toY = Math.min(ledge, this.pos.y + this.cfg.fallMaxPx);
    this.setState('fall');
    this.setPose('fall', out);
    out.push({ type: 'fallTo', x: this.pos.x, y: toY, toTaskbar: toY >= ledge });
  }

  /* ------------------------------ események ------------------------------- */
  /* A főfolyamat értesítése: a repülés véget ért. */
  arrived(now) {
    const out = [];
    const d = this.dest || {};
    if (this.state === 'hop') {
      this.pos = { x: d.x, y: d.y };
      if (this.seq && this.seqI < this.seq.length) {
        // egy kis szünet a két ugrás között: a helyén áll egy pillanatra
        this.setPose('happy', out);
        this.seqPauseUntil = now + this.cfg.hopPauseMs;
        this.pendingHop = true;
      } else {
        const last = this.seq && this.seq[this.seq.length - 1];
        this.seq = null;
        this.enterTaskbar(now, { x: last ? last.x : d.x, y: this.ledgeY() });
        this.setPose('happy', out);
      }
      return out;
    }
    if (this.state !== 'fly') return out;
    if (d.kind === 'target') {
      this.pos = { x: d.x, y: d.y };
      this.setState('roam');
      this.landedAt = now;
      this.followUntil = 0;
      this.target = this.target || this.targets.find((t) => t.id === d.targetId) || null;
      this.targetBase = this.target ? rectOf(this.target) : null;
      this.setPose('stand', out);
      out.push({ type: 'landed', on: 'target', targetId: d.targetId });
    } else {
      this.enterTaskbar(now, { x: d.x, y: this.ledgeY() });
      this.setPose('stand', out);
      out.push({ type: 'landed', on: 'taskbar' });
    }
    return out;
  }

  /* Az ugrás utáni kis szünet letelt: jöhet a következő ugrás. */
  tickHopPause(now, out) {
    if (this.pendingHop && now >= this.seqPauseUntil) {
      this.pendingHop = false;
      this.nextHop(now, out);
    }
  }

  /* A főfolyamat értesítése: a zuhanás véget ért. */
  landed(now, { onTaskbar } = {}) {
    const out = [];
    if (this.state !== 'fall') return out;
    if (onTaskbar) {
      this.pos.y = this.ledgeY();
      this.pos.x = clamp(this.pos.x, this.minX(), this.maxX());
      this.anchor = { x: this.pos.x, y: this.pos.y };
      this.setState('surprised');
      this.surpriseAt = now;
      this.setPose('surprised', out);
      out.push({ type: 'landed', on: 'taskbar-short' });
    } else {
      this.flyToTaskbar(now, out, this.pos.x);
    }
    return out;
  }

  /* A felhasználó húzni kezdi: megszakítunk mindent, ami épp zajlik. */
  dragStart(now) {
    this.seq = null;
    this.pendingHop = false;
    this.dest = null;
    this.target = null;
    this.followUntil = 0;
    this.setState('drag');
    return [];
  }

  /* A felhasználó elengedte: a tálcán marad, különben visszarepül oda. */
  dragEnd(now, { pos, onTaskbar } = {}) {
    const out = [];
    if (pos) this.pos = { x: Math.round(pos.x), y: Math.round(pos.y) };
    if (onTaskbar) {
      this.enterTaskbar(now, this.pos);
      this.setPose('stand', out, true);
    } else {
      this.setState('hoverback');
      this.hoverAt = now;
      this.setPose('stand', out, true);
    }
    return out;
  }
}

module.exports = { PetBrain, DEFAULTS };
