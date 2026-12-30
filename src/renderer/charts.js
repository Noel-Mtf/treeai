'use strict';
/**
 * TreeCharts – SVG diagramok a chathez (vonal, terület, oszlop, kör, fánk), külső könyvtár nélkül.
 * Használat: window.TreeCharts.render(spec) → HTML (kártya kerettel), ahol a spec:
 *   { type:'line'|'bar'|'pie'|'donut', title, subtitle, labels:[...], series:[{name, values:[...]}], unit, yUnit, source }
 * A Markdown ```chart kódblokkja JSON-ként értelmezett spec-et rajzol ki, és az eszközök válasz-kártyái is ezt használják.
 */
(function () {
  const PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'];
  let uid = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtFull(v, unit) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return '–';
    const n = Number(v);
    const abs = Math.abs(n);
    let s;
    if (abs >= 1000000) s = (n / 1000000).toLocaleString('hu-HU', { maximumFractionDigits: 2 }) + ' M';
    else if (abs >= 1) s = n.toLocaleString('hu-HU', { maximumFractionDigits: abs < 10 ? 4 : 2 });
    else s = n.toLocaleString('hu-HU', { maximumFractionDigits: 5 });
    return unit ? `${s} ${unit}` : s;
  }

  function fmtTick(v) {
    const n = Number(v);
    const abs = Math.abs(n);
    if (abs >= 1000000) return (n / 1000000).toLocaleString('hu-HU', { maximumFractionDigits: 1 }) + 'M';
    if (abs >= 1000) return n.toLocaleString('hu-HU', { maximumFractionDigits: 0 });
    if (abs >= 10) return n.toLocaleString('hu-HU', { maximumFractionDigits: 1 });
    return n.toLocaleString('hu-HU', { maximumFractionDigits: abs < 1 ? 3 : 2 });
  }

  function niceNum(range, round) {
    const r = Math.abs(range) || 1;
    const exp = Math.floor(Math.log10(r));
    const f = r / Math.pow(10, exp);
    let nf;
    if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
    else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return nf * Math.pow(10, exp);
  }

  function niceScale(min, max, ticks) {
    let lo = Number(min); let hi = Number(max);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 1; }
    if (lo === hi) { if (lo === 0) { hi = 1; } else { lo -= Math.abs(lo) * 0.1; hi += Math.abs(hi) * 0.1; } }
    const range = niceNum(hi - lo, false);
    const step = niceNum(range / (ticks || 4), true);
    const nmin = Math.floor(lo / step) * step;
    const nmax = Math.ceil(hi / step) * step;
    const out = [];
    for (let v = nmin; v <= nmax + step * 1e-6; v += step) out.push(Math.round(v / step) * step);
    return { min: nmin, max: nmax, step, ticks: out };
  }

  function normalize(spec) {
    if (!spec || typeof spec !== 'object') return null;
    let labels = (Array.isArray(spec.labels) ? spec.labels : []).map((x) => String(x === null || x === undefined ? '' : x));
    let series = (Array.isArray(spec.series) ? spec.series : []).map((s, i) => ({
      name: String((s && s.name) || `Sorozat ${i + 1}`),
      values: (Array.isArray(s && s.values) ? s.values : []).map((v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)))
    }));
    series = series.filter((s) => s.values.some((v) => v !== null));
    if (!series.length) return null;
    const maxLen = Math.max(...series.map((s) => s.values.length), labels.length);
    if (!labels.length) labels = Array.from({ length: maxLen }, (_, i) => String(i + 1));
    while (labels.length < maxLen) labels.push(String(labels.length + 1));
    series = series.map((s) => { const v = s.values.slice(0, labels.length); while (v.length < labels.length) v.push(null); return { name: s.name, values: v }; });
    const type = ['line', 'bar', 'pie', 'donut'].includes(spec.type) ? spec.type : 'line';
    return {
      type, title: String(spec.title || 'Diagram'), subtitle: String(spec.subtitle || ''), labels, series,
      unit: String(spec.unit || ''), yUnit: String(spec.yUnit || spec.unit || ''), source: String(spec.source || ''),
      colors: Array.isArray(spec.colors) && spec.colors.length ? spec.colors : null
    };
  }

  const W = 680; const H = 300; const L = 58; const R = 18; const T = 14; const B = 42;
  const IW = W - L - R; const IH = H - T - B;

  function yAxis(s, sc, y) {
    const parts = [];
    for (const t of sc.ticks) {
      const yy = y(t);
      parts.push(`<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" class="ch-grid"/>`);
      parts.push(`<text x="${L - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end" class="ch-tick">${esc(fmtTick(t))}</text>`);
    }
    return parts.join('');
  }

  function xAxis(s, xAt, baselineY) {
    const parts = [`<line x1="${L}" y1="${baselineY.toFixed(1)}" x2="${W - R}" y2="${baselineY.toFixed(1)}" class="ch-axis"/>`];
    const n = s.labels.length;
    const maxLabels = 9;
    const every = Math.max(1, Math.ceil(n / maxLabels));
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      if (i % every !== 0 && !last) continue;
      // ha az utolsó címke túl közel esne az előzőhöz, hagyjuk ki
      if (last && i % every !== 0 && (i % every) < every * 0.6 && n > 2) continue;
      parts.push(`<text x="${xAt(i).toFixed(1)}" y="${H - B + 20}" text-anchor="middle" class="ch-tick">${esc(String(s.labels[i]).slice(0, 12))}</text>`);
    }
    return parts.join('');
  }

  function lineSvg(s, colors) {
    const all = [];
    s.series.forEach((se) => se.values.forEach((v) => { if (v !== null) all.push(v); }));
    let lo = Math.min(...all); let hi = Math.max(...all);
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    const sc = niceScale(lo - pad, hi + pad, 4);
    const n = s.labels.length;
    const xAt = (i) => L + (n <= 1 ? IW / 2 : (i / (n - 1)) * IW);
    const yAt = (v) => T + IH - ((v - sc.min) / (sc.max - sc.min || 1)) * IH;
    const parts = [yAxis(s, sc, yAt)];
    const baseY = T + IH;
    s.series.forEach((se, si) => {
      const col = colors[si % colors.length];
      const pts = se.values.map((v, i) => (v === null ? null : { x: xAt(i), y: yAt(v), v, i })).filter(Boolean);
      if (!pts.length) return;
      const d = pts.map((p, k) => `${k ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      if (s.series.length <= 2) {
        const gid = `chg${++uid}`;
        const area = `${d} L${pts[pts.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L${pts[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`;
        parts.push(`<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${col}" stop-opacity="0.24"/><stop offset="100%" stop-color="${col}" stop-opacity="0.02"/></linearGradient></defs>`);
        parts.push(`<path d="${area}" fill="url(#${gid})" stroke="none"/>`);
      }
      parts.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`);
      if (pts.length <= 32) {
        for (const p of pts) {
          const tip = `${s.labels[p.i]} · ${se.name}: ${fmtFull(p.v, s.unit)}`;
          parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${pts.length === 1 ? 4.5 : 3.2}" fill="#ffffff" stroke="${col}" stroke-width="2"><title>${esc(tip)}</title></circle>`);
        }
      }
    });
    parts.push(xAxis(s, xAt, baseY));
    return `<svg class="ch-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.title)}" preserveAspectRatio="xMidYMid meet">${parts.join('')}</svg>`;
  }

  function barSvg(s, colors) {
    const all = [];
    s.series.forEach((se) => se.values.forEach((v) => { if (v !== null) all.push(v); }));
    const lo = Math.min(0, ...all); const hi = Math.max(0, ...all);
    const sc = niceScale(lo, hi === lo ? lo + 1 : hi, 4);
    const yAt = (v) => T + IH - ((v - sc.min) / (sc.max - sc.min || 1)) * IH;
    const parts = [yAxis(s, sc, yAt)];
    const n = s.labels.length; const groups = s.series.length;
    const slot = IW / Math.max(1, n);
    const barW = Math.max(3, Math.min(36, (slot * 0.74) / groups));
    const baseY = yAt(0);
    for (let i = 0; i < n; i++) {
      const start = L + slot * i + (slot - barW * groups) / 2;
      s.series.forEach((se, si) => {
        const v = se.values[i];
        if (v === null) return;
        const col = colors[si % colors.length];
        const yy = yAt(v);
        const top = Math.min(yy, baseY); const h = Math.max(1, Math.abs(baseY - yy));
        const x = start + si * barW;
        const tip = `${s.labels[i]} · ${se.name}: ${fmtFull(v, s.unit)}`;
        parts.push(`<rect x="${(x + 0.6).toFixed(1)}" y="${top.toFixed(1)}" width="${Math.max(1, barW - 1.2).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${col}" class="ch-bar"><title>${esc(tip)}</title></rect>`);
      });
    }
    const xAt = (i) => L + slot * i + slot / 2;
    parts.push(xAxis(s, xAt, baseY));
    return `<svg class="ch-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.title)}" preserveAspectRatio="xMidYMid meet">${parts.join('')}</svg>`;
  }

  function pieSvg(s, colors) {
    const donut = s.type === 'donut';
    const vals = s.series[0].values.map((v) => (v === null ? 0 : Math.max(0, v)));
    const total = vals.reduce((a, b) => a + b, 0);
    if (!total) return '<div class="chart-error">A kördiagramhoz pozitív számértékek kellenek.</div>';
    const cx = 170; const cy = 150; const r = 104; const ir = donut ? 58 : 0;
    const parts = [];
    const nonZero = vals.filter((v) => v > 0).length;
    if (nonZero === 1) {
      const idx = vals.findIndex((v) => v > 0);
      const col = colors[idx % colors.length];
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${(r + ir) / 2}" fill="none" stroke="${col}" stroke-width="${r - ir}"><title>${esc(`${s.labels[idx]}: ${fmtFull(vals[idx], s.unit)} (100%)`)}</title></circle>`);
    } else {
      let a0 = -Math.PI / 2;
      for (let i = 0; i < vals.length; i++) {
        if (!vals[i]) continue;
        const frac = vals[i] / total;
        const a1 = a0 + frac * Math.PI * 2;
        const col = colors[i % colors.length];
        const large = a1 - a0 > Math.PI ? 1 : 0;
        const p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)];
        const p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
        let d;
        if (donut) {
          const i1 = [cx + ir * Math.cos(a1), cy + ir * Math.sin(a1)];
          const i0 = [cx + ir * Math.cos(a0), cy + ir * Math.sin(a0)];
          d = `M${p0[0].toFixed(2)} ${p0[1].toFixed(2)} A${r} ${r} 0 ${large} 1 ${p1[0].toFixed(2)} ${p1[1].toFixed(2)} L${i1[0].toFixed(2)} ${i1[1].toFixed(2)} A${ir} ${ir} 0 ${large} 0 ${i0[0].toFixed(2)} ${i0[1].toFixed(2)} Z`;
        } else {
          d = `M${cx} ${cy} L${p0[0].toFixed(2)} ${p0[1].toFixed(2)} A${r} ${r} 0 ${large} 1 ${p1[0].toFixed(2)} ${p1[1].toFixed(2)} Z`;
        }
        parts.push(`<path d="${d}" fill="${col}" stroke="#ffffff" stroke-width="1.5" class="ch-slice"><title>${esc(`${s.labels[i]}: ${fmtFull(vals[i], s.unit)} (${Math.round(frac * 1000) / 10}%)`)}</title></path>`);
        a0 = a1;
      }
    }
    // jelmagyarázat a jobb oldalon
    const lx = 316; const rows = Math.min(vals.length, 10);
    const rowH = Math.min(26, 236 / Math.max(1, rows));
    const ly0 = cy - (rows * rowH) / 2 + rowH / 2;
    for (let i = 0; i < rows; i++) {
      const y = ly0 + i * rowH;
      const pct = Math.round((vals[i] / total) * 1000) / 10;
      parts.push(`<rect x="${lx}" y="${(y - 9).toFixed(1)}" width="12" height="12" rx="3" fill="${colors[i % colors.length]}"/>`);
      parts.push(`<text x="${lx + 20}" y="${(y + 1).toFixed(1)}" class="ch-legend-text">${esc(String(s.labels[i]).slice(0, 18))}</text>`);
      parts.push(`<text x="${W - R}" y="${(y + 1).toFixed(1)}" text-anchor="end" class="ch-legend-val">${esc(fmtFull(vals[i], s.unit))} · ${pct}%</text>`);
    }
    return `<svg class="ch-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.title)}" preserveAspectRatio="xMidYMid meet">${parts.join('')}</svg>`;
  }

  function render(spec) {
    try {
      const s = normalize(spec);
      if (!s) return '<div class="chart-error">A diagram adatai hiányosak (címkék és számértékek kellenek).</div>';
      const colors = s.colors || PALETTE;
      const isPie = s.type === 'pie' || s.type === 'donut';
      const svg = isPie ? pieSvg(s, colors) : (s.type === 'bar' ? barSvg(s, colors) : lineSvg(s, colors));
      let legend = '';
      if (!isPie && (s.series.length > 1 || s.series[0].name !== 'Érték')) {
        legend = `<div class="ch-legend">${s.series.map((se, i) => `<span class="ch-legend-item"><i style="background:${colors[i % colors.length]}"></i>${esc(se.name)}</span>`).join('')}</div>`;
      }
      const foot = [s.yUnit ? `${s.yUnit}` : '', s.source || ''].filter(Boolean).join(' · ');
      return `<div class="chart-card"><div class="chart-head"><div class="chart-title">${esc(s.title)}</div>${s.subtitle ? `<div class="chart-sub">${esc(s.subtitle)}</div>` : ''}</div>${legend}${svg}${foot ? `<div class="chart-foot">${esc(foot)}</div>` : ''}</div>`;
    } catch (err) {
      return `<div class="chart-error">A diagram rajzolása nem sikerült.</div>`;
    }
  }

  window.TreeCharts = { render, normalize, PALETTE, fmtFull };
})();
