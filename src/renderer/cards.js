'use strict';
/**
 * TreeCards – a chatbeli válasz-kártyák (Siri/Gemini stílusú időjárás, diagram, útvonal, helyzet).
 * Használat: window.TreeCards.render(cards, { compact }) → HTML. A kártyák a msg.cards mezőből jönnek
 * (a main folyamat az eszközök eredményéhez fűzött @@TREEAI_CARD@@ jelölőt leválasztja róluk).
 */
(function () {
  function esc(s) {
    if (window.TreeMarkdown && window.TreeMarkdown.escapeHtml) return window.TreeMarkdown.escapeHtml(s);
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const num = (v, d = 0) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(Number(v).toFixed(d)));
  function hhmm(iso) {
    const m = /T(\d{2}:\d{2})/.exec(String(iso || ''));
    if (m) return m[1];
    const d = new Date(iso || Date.now());
    return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function durText(min) {
    const m = Math.round(Number(min) || 0);
    if (m >= 60) return `${Math.floor(m / 60)} ó ${m % 60} p`;
    return `${m} perc`;
  }

  function weatherCard(c, compact) {
    const cur = c.current || {};
    const today = c.today || {};
    const place = c.place || {};
    const air = c.air || null;
    const meta = [];
    if (cur.feels !== undefined && cur.feels !== null) meta.push(`<span class="wmeta"><b>Érzi</b> ${esc(num(cur.feels))}°</span>`);
    if (cur.humidity !== undefined && cur.humidity !== null) meta.push(`<span class="wmeta"><b>Pára</b> ${esc(num(cur.humidity))}%</span>`);
    if (cur.wind !== undefined && cur.wind !== null) meta.push(`<span class="wmeta"><b>Szél</b> ${esc(num(cur.wind))} km/h</span>`);
    if (today.pop !== undefined && today.pop !== null) meta.push(`<span class="wmeta"><b>Csapadék</b> ${esc(num(today.pop))}%</span>`);
    if (today.sunrise || today.sunset) meta.push(`<span class="wmeta"><b>Nap</b> ↑${esc(today.sunrise || '–')} ↓${esc(today.sunset || '–')}</span>`);
    if (air && air.aqi !== null && air.aqi !== undefined) meta.push(`<span class="wmeta"><b>Levegő</b> ${esc(num(air.aqi))}${c.airLabel ? ` (${esc(c.airLabel)})` : ''}</span>`);
    if (air && air.uv !== null && air.uv !== undefined) meta.push(`<span class="wmeta"><b>UV</b> ${esc(num(air.uv, 1))}</span>`);

    const hours = (c.hourly || []).slice(0, compact ? 8 : 12).map((h) => `<div class="whour"><span class="whour-t">${esc(h.time)}</span><span class="whour-e">${esc(h.emoji || '')}</span><span class="whour-temp">${esc(num(h.temp))}°</span>${h.pop ? `<span class="whour-pop">${esc(num(h.pop))}%</span>` : '<span class="whour-pop"></span>'}</div>`).join('');
    const days = (c.daily || []).slice(0, compact ? 4 : 5).map((d, i) => `<div class="wday"><span class="wday-name">${esc(i === 0 ? 'Ma' : (d.short || ''))}</span><span class="wday-e">${esc(d.emoji || '')}</span><span class="wday-desc">${esc(d.desc || '')}</span><span class="wday-pop">${d.pop ? esc(num(d.pop)) + '%' : ''}</span><span class="wday-temp"><b>${esc(num(d.max))}°</b> <i>${esc(num(d.min))}°</i></span></div>`).join('');

    return `<div class="wcard${compact ? ' compact' : ''}${c.demo ? ' demo' : ''}">
      <div class="wcard-top">
        <div class="wcard-place"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg><span>${esc(place.label || 'Ismeretlen hely')}</span></div>
        <div class="wcard-badges">${c.demo ? '<span class="wbadge demo">minta adat</span>' : ''}${place.source ? `<span class="wbadge">${esc(place.source)}</span>` : ''}</div>
      </div>
      <div class="wcard-now">
        <div class="wcard-emoji">${esc(cur.emoji || '🌡️')}</div>
        <div class="wcard-temp">${esc(num(cur.temp))}<span>°C</span></div>
        <div class="wcard-desc"><b>${esc(cur.desc || '')}</b><span>${today.max !== undefined && today.max !== null ? `max ${esc(num(today.max))}° · min ${esc(num(today.min))}°` : ''}${today.windMax ? ` · széllökés ${esc(num(today.windMax))} km/h` : ''}</span></div>
      </div>
      <div class="wcard-meta">${meta.join('')}</div>
      ${hours ? `<div class="wcard-hours">${hours}</div>` : ''}
      ${days ? `<div class="wcard-days">${days}</div>` : ''}
      <div class="wcard-foot">${esc(c.source || 'Open-Meteo')} · frissítve ${esc(hhmm(c.updatedAt))}</div>
    </div>`;
  }

  function routeCard(c, compact) {
    const from = c.from || {}; const to = c.to || {};
    const url = /^https:\/\/(www\.)?google\.[a-z.]+\/maps\//i.test(String(c.googleUrl || '')) ? c.googleUrl : '';
    return `<div class="rcard${compact ? ' compact' : ''}">
      <div class="rcard-head"><span class="rcard-ico"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg></span><b>Útvonal</b><span class="rbadge">${esc(c.modeLabel || c.mode || 'autóval')}</span>${c.approx ? '<span class="rbadge warn">becsült</span>' : ''}</div>
      <div class="rcard-pts">
        <div class="rcard-pt"><i class="rdot from"></i><div><b>${esc(from.label || '?')}</b>${from.sourceLabel ? `<small>${esc(from.sourceLabel)}</small>` : ''}</div></div>
        <div class="rcard-stem"></div>
        <div class="rcard-pt"><i class="rdot to"></i><div><b>${esc(to.label || '?')}</b>${to.sourceLabel ? `<small>${esc(to.sourceLabel)}</small>` : ''}</div></div>
      </div>
      <div class="rcard-stats">
        <div><b>${esc(c.durationText || durText(c.durationMin))}</b><span>becsült menetidő</span></div>
        <div><b>${esc(num(c.distanceKm, 1))} km</b><span>távolság</span></div>
      </div>
      ${url ? `<a class="rcard-link" href="${esc(url)}" target="_blank" rel="noreferrer">Útvonal a Google Mapsben <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg></a>` : ''}
      <div class="rcard-foot">${esc(c.source || 'OSRM')}${c.approx ? ' – az útvonalszolgáltatás most nem érhető el, légvonalból becsülve' : ''}</div>
    </div>`;
  }

  function placeCard(c) {
    const p = c.place || {};
    return `<div class="pcard"><span class="pcard-ico"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg></span><div><b>${esc(p.label || '?')}</b><span>${p.lat !== undefined ? `${esc(p.lat)}, ${esc(p.lon)}` : ''}${p.sourceLabel ? ` · ${esc(p.sourceLabel)}` : ''}</span></div></div>`;
  }

  function chartCard(c) {
    if (!window.TreeCharts) return '';
    return `<div class="chart-wrap">${window.TreeCharts.render(c.spec || c)}</div>`;
  }

  function one(c, opts) {
    if (!c || typeof c !== 'object') return '';
    switch (c.type) {
      case 'weather': return weatherCard(c, !!opts.compact);
      case 'route': return routeCard(c, !!opts.compact);
      case 'place': return placeCard(c);
      case 'chart': return chartCard(c);
      default: return '';
    }
  }

  function render(cards, opts = {}) {
    const list = Array.isArray(cards) ? cards : (cards ? [cards] : []);
    const html = list.map((c) => one(c, opts)).filter(Boolean).join('');
    if (!html) return '';
    return `<div class="msg-cards${opts.compact ? ' compact' : ''}">${html}</div>`;
  }

  window.TreeCards = { render, one, weatherCard, routeCard, placeCard, chartCard };
})();
