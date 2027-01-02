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

  /* Kosár-kártya: áruházak szerinti csoportok, tételek, kiszállítás, áruház-végösszeg, nagy végösszeg. */
  function money(n, cur) {
    if (n === null || n === undefined || !Number.isFinite(Number(n))) return '–';
    const v = Number(n);
    const code = String(cur || '').toUpperCase();
    const frac = Math.abs(v - Math.round(v)) > 0.004;
    const dec = frac ? 2 : 0;
    if (code === 'HUF') {
      const parts = v.toFixed(dec).split('.');
      return `${parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${parts[1] ? ',' + parts[1] : ''} Ft`;
    }
    if (code === 'EUR') return `${v.toFixed(2).replace('.', ',')} €`;
    if (code === 'USD') return `$${v.toFixed(2)}`;
    if (code === 'GBP') return `£${v.toFixed(2)}`;
    if (code === 'PLN') return `${v.toFixed(2).replace('.', ',')} zł`;
    if (code === 'CZK') return `${v.toFixed(2).replace('.', ',')} Kč`;
    if (code === 'RON') return `${v.toFixed(2).replace('.', ',')} lei`;
    return `${v.toFixed(2)} ${code}`.trim();
  }
  function basketCard(c) {
    const groups = Array.isArray(c.groups) ? c.groups : [];
    const icon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h2.4l2.2 11.1a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 2-1.6L21 7H6"/></svg>';
    if (!groups.length) {
      return `<div class="bcard empty"><div class="bcard-head"><span class="bcard-ico">${icon}</span><div class="bcard-title"><b>Bevásárlókosár</b><span>A kosár üres</span></div></div></div>`;
    }
    const stores = groups.map((g) => {
      const items = (g.items || []).map((it) => {
        const priceTxt = it.price === null || it.price === undefined ? 'ár nélkül' : `${esc(it.qty)} db × ${esc(money(it.price, it.currency))}`;
        const lineTxt = it.lineTotal === null || it.lineTotal === undefined ? '–' : esc(money(it.lineTotal, it.currency));
        const name = esc(it.name || 'Termék');
        const title = it.url ? `<a class="bcard-name" href="${esc(it.url)}" target="_blank" rel="noreferrer">${name}</a>` : `<span class="bcard-name">${name}</span>`;
        return `<div class="bcard-item">
          <div class="bcard-item-main">${title}${it.brand ? `<small>${esc(it.brand)}</small>` : ''}</div>
          <div class="bcard-unit">${esc(priceTxt)}</div>
          <div class="bcard-line">${lineTxt}</div>
        </div>`;
      }).join('');
      const shipTxt = g.shippingKnown
        ? (g.shippingFree ? `Ingyenes <i>${esc(g.shippingText || '')}</i>` : `${esc(money(g.shipping, g.currency))} <i>becsült</i>`)
        : `<i>${esc(g.shippingText || 'az áruház kosár-oldalán látszik')}</i>`;
      return `<div class="bcard-store">
        <div class="bcard-store-head">
          <b>${esc(g.storeName || 'Áruház')}</b>${g.storeDomain ? `<small>${esc(g.storeDomain)}</small>` : ''}
          <span class="bcard-badge${g.known ? '' : ' warn'}">${g.known ? 'ismert áruház' : 'általános út'}</span>
        </div>
        <div class="bcard-items">${items}</div>
        <div class="bcard-sums">
          <div><span>Részösszeg</span><b>${esc(money(g.subtotal, g.currency))}</b></div>
          <div><span>Kiszállítás</span><b>${shipTxt}</b></div>
          <div class="bcard-store-total"><span>Áruház-végösszeg</span><b>${esc(money(g.total, g.currency))}</b></div>
        </div>
      </div>`;
    }).join('');
    const totals = Array.isArray(c.totals) ? c.totals : [];
    const totalHtml = c.mixedCurrency && totals.length
      ? totals.map((t) => `<div class="bcard-total"><span>Végösszeg (${esc(t.currency)})</span><b>${esc(money(t.total, t.currency))}</b></div>`).join('')
      : `<div class="bcard-total"><span>Végösszeg</span><b>${esc(money(c.grandTotal, c.currency))}</b></div>`;
    return `<div class="bcard">
      <div class="bcard-head">
        <span class="bcard-ico">${icon}</span>
        <div class="bcard-title"><b>Bevásárlókosár</b><span>${esc(c.storeCount || groups.length)} áruház · ${esc(c.itemCount || 0)} tétel</span></div>
        <span class="rbadge">több áruházból összeállítva</span>
      </div>
      <div class="bcard-groups">${stores}</div>
      <div class="bcard-foot">
        ${totalHtml}
        <div class="bcard-note">Az árak az áruházak oldaláról származnak, a kiszállítás díja becsült. Fizetés előtt a TreeAI jóváhagyást kér, és a Megrendelés gombot nem nyomja meg.</div>
      </div>
    </div>`;
  }

  /* 0.4.1 – WebPages: a közzétett vagy piszkozat weboldal kártyája a chatben. */
  function pageCard(c) {
    const pub = !!c.published;
    const url = c.url || '';
    const id = c.id || '';
    const meta = [];
    if (c.justPublished) meta.push(pub ? 'most közzétéve' : 'frissítve');
    meta.push(pub ? `v${c.version || 1}` : 'piszkozat');
    return `<div class="pgc${pub ? ' published' : ''}">
      <div class="pgc-head">
        <span class="pgc-ico">${pub ? '🌐' : '📝'}</span>
        <div class="pgc-title"><b>${esc(c.title || 'Névtelen oldal')}</b>${c.description ? `<span>${esc(c.description)}</span>` : ''}</div>
        <span class="pgc-badge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
      </div>
      ${pub && url ? `<div class="pgc-url"><a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(url)}</a></div>` : ''}
      <div class="pgc-foot">
        <span class="pgc-meta">${esc(meta.join(' · '))}${id ? ` · <code>${esc(id)}</code>` : ''}</span>
        <div class="pgc-actions">
          ${pub ? `<button class="btn btn-primary btn-sm" data-page-open="${esc(id)}" title="Az oldal megnyitása a böngészőben">Megnyitás</button>` : ''}
          <button class="btn btn-soft btn-sm" data-page-republish="${esc(id)}" title="${pub ? 'Újraközzététel a munkamappa fájljaiból' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${pub ? 'Újraközzététel' : 'Közzététel'}</button>
          ${pub ? `<button class="btn btn-soft btn-sm" data-page-copy="${esc(url)}" title="A nyilvános link a vágólapra kerül">Link másolása</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-page-panel="1" title="A WebPages panel megnyitása (projektjeim, előnézet, QR)">Oldalak</button>
        </div>
      </div>
    </div>`;
  }
  // 0.4.2: TreeDocs dokumentum kártya a chatben
  function docCard(c) {
    const pub = !!c.published;
    const url = c.url || '';
    const id = c.id || '';
    const meta = [];
    if (c.justPublished) meta.push(pub ? 'most közzétéve' : 'frissítve');
    meta.push(pub ? `v${c.version || 1}` : 'piszkozat');
    if (c.words) meta.push(`${c.words} szó`);
    return `<div class="docc${pub ? ' published' : ''}">
      <div class="docc-head">
        <span class="docc-ico">${pub ? '🌐' : '📄'}</span>
        <div class="docc-title"><b>${esc(c.title || 'Névtelen dokumentum')}</b>${c.excerpt ? `<span>${esc(c.excerpt)}</span>` : ''}</div>
        <span class="docc-badge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
      </div>
      ${pub && url ? `<div class="docc-url"><a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(url)}</a></div>` : ''}
      <div class="docc-foot">
        <span class="docc-meta">${esc(meta.join(' · '))}${id ? ` · <code>${esc(id)}</code>` : ''}</span>
        <div class="docc-actions">
          <button class="btn btn-primary btn-sm" data-doc-open="${esc(id)}" title="A dokumentum megnyitása a TreeDocs szerkesztőben">Megnyitás</button>
          <button class="btn btn-soft btn-sm" data-doc-publish="${esc(id)}" title="${pub ? 'Újraközzététel a mostani tartalommal' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${pub ? 'Újraközzététel' : 'Közzététel'}</button>
          ${pub ? `<button class="btn btn-soft btn-sm" data-doc-copy="${esc(url)}" title="A nyilvános link a vágólapra kerül">Link másolása</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-doc-panel="1" title="A TreeDocs panel megnyitása (dokumentumaim, sablonok)">Dokumentumok</button>
        </div>
      </div>
    </div>`;
  }
  // 0.4.2: TreeSlides diasor kártya a chatben
  function slidesCard(c) {
    const pub = !!c.published;
    const url = c.url || '';
    const id = c.id || '';
    const meta = [];
    if (c.justPublished) meta.push(pub ? 'most közzétéve' : 'frissítve');
    meta.push(pub ? `v${c.version || 1}` : 'piszkozat');
    if (c.slideCount) meta.push(`${c.slideCount} dia`);
    if (c.theme) meta.push(String(c.theme));
    return `<div class="slc${pub ? ' published' : ''}">
      <div class="slc-head">
        <span class="slc-ico">${pub ? '🌐' : '🎬'}</span>
        <div class="slc-title"><b>${esc(c.title || 'Névtelen diasor')}</b>${c.firstTitle ? `<span>${esc(c.firstTitle)}</span>` : ''}</div>
        <span class="slc-badge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
      </div>
      ${pub && url ? `<div class="slc-url"><a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(url)}</a></div>` : ''}
      <div class="slc-foot">
        <span class="slc-meta">${esc(meta.join(' · '))}${id ? ` · <code>${esc(id)}</code>` : ''}</span>
        <div class="slc-actions">
          <button class="btn btn-primary btn-sm" data-slides-play="${esc(id)}" title="A diasor lejátszása teljes képernyőn">Lejátszás</button>
          <button class="btn btn-soft btn-sm" data-slides-open="${esc(id)}" title="A diasor megnyitása szerkesztésre">Szerkesztés</button>
          <button class="btn btn-soft btn-sm" data-slides-publish="${esc(id)}" title="${pub ? 'Újraközzététel a mostani tartalommal' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${pub ? 'Újraközzététel' : 'Közzététel'}</button>
          ${pub ? `<button class="btn btn-soft btn-sm" data-slides-copy="${esc(url)}" title="A nyilvános link a vágólapra kerül">Link másolása</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-slides-panel="1" title="A TreeSlides panel megnyitása (diasoraim, sablonok)">Diasorok</button>
        </div>
      </div>
    </div>`;
  }
  /* 0.4.9 – Keresés: a web_search találatai Chrome-szerű kártyán (favicon, cím, URL, összefoglaló). */
  function searchHost(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
  }
  function searchFav(url) {
    const host = searchHost(url);
    const letter = (host || '?').trim()[0].toUpperCase();
    let h = 0;
    for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) % 360;
    return `<span class="sc-fav" style="background:hsl(${h} 52% 46%)">${esc(letter)}</span>`;
  }
  function searchCard(c, compact) {
    const results = (Array.isArray(c.results) ? c.results : []).slice(0, compact ? 5 : 8);
    if (!results.length) return '';
    const rows = results.map((r) => {
      const url = String(r.url || '');
      const host = r.host || searchHost(url);
      const snippet = String(r.snippet || '').trim();
      return `<a class="sc-row" href="${esc(url)}" target="_blank" rel="noreferrer">
        ${searchFav(url)}
        <span class="sc-body">
          <span class="sc-site"><span class="sc-host">${esc(host || 'találat')}</span><span class="sc-path">${esc(url.replace(/^https?:\/\/[^/]+/i, '').slice(0, 70) || '')}</span></span>
          <span class="sc-title">${esc(r.title || url)}</span>
          ${snippet ? `<span class="sc-snippet">${esc(snippet)}</span>` : ''}
        </span>
      </a>`;
    }).join('');
    return `<div class="search-card">
      <div class="sc-head">
        <div class="sc-query"><span class="sc-ico">${window.TreeIcons ? window.TreeIcons.icon('search', 15) : ''}</span><b>${esc(c.query || 'Keresés')}</b></div>
        <div class="sc-meta">${esc(results.length)} találat${c.provider ? ` · ${esc(c.provider === 'builtin' ? 'beépített keresés' : c.provider)}` : ''}</div>
      </div>
      <div class="sc-list">${rows}</div>
      ${c.note ? `<div class="sc-note">${esc(c.note)}</div>` : ''}
    </div>`;
  }
  function one(c, opts = {}) {
    if (!c || typeof c !== 'object') return '';
    switch (c.type) {
      case 'search': return searchCard(c, !!opts.compact);
      case 'weather': return weatherCard(c, !!opts.compact);
      case 'route': return routeCard(c, !!opts.compact);
      case 'place': return placeCard(c);
      case 'chart': return chartCard(c);
      case 'basket': return basketCard(c);
      case 'page': return pageCard(c);
      case 'doc': return docCard(c);
      case 'slides': return slidesCard(c);
      case 'game': return gameCard(c);
      case 'treed': return treedCard(c);
      case 'app': return appCard(c);
      default: return '';
    }
  }

  function render(cards, opts = {}) {
    const list = Array.isArray(cards) ? cards : (cards ? [cards] : []);
    const html = list.map((c) => one(c, opts)).filter(Boolean).join('');
    if (!html) return '';
    return `<div class="msg-cards${opts.compact ? ' compact' : ''}">${html}</div>`;
  }

  /* 0.4.3 – Játékok: a játék kártyája a chatben (borító, cím, mód, állapot, Játék / Közzététel). */
  function gameCard(c) {
    const pub = !!c.published;
    const url = c.url || '';
    const id = c.id || '';
    const meta = [];
    if (c.justPublished) meta.push(pub ? 'most közzétéve' : 'frissítve');
    meta.push(pub ? `v${c.version || 1}` : 'piszkozat');
    if (c.mode) meta.push(c.mode === '3d' ? '3D · Three.js' : '2D · HTML5');
    if (c.genre) meta.push(String(c.genre));
    if (c.plays) meta.push(`${c.plays} játék`);
    const g1 = esc(c.accent || '#5b8cff');
    const g2 = esc(c.accent2 || '#8b5cf6');
    return `<div class="gmc${pub ? ' published' : ''}">
      <div class="gmc-cover" style="background:linear-gradient(135deg, ${g1}, ${g2})"><span>${esc(c.emoji || '🎮')}</span></div>
      <div class="gmc-body">
        <div class="gmc-head">
          <div class="gmc-title"><b>${esc(c.title || 'Névtelen játék')}</b>${c.description ? `<span>${esc(c.description)}</span>` : ''}</div>
          <span class="gmc-badge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
        </div>
        ${pub && url ? `<div class="gmc-url"><a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(url)}</a></div>` : ''}
        <div class="gmc-foot">
          <span class="gmc-meta">${esc(meta.join(' · '))}${id ? ` · <code>${esc(id)}</code>` : ''}</span>
          <div class="gmc-actions">
            <button class="btn btn-primary btn-sm" data-game-play="${esc(id)}" title="A játék kipróbálása a beépített böngészőben">Játék</button>
            <button class="btn btn-soft btn-sm" data-game-publish="${esc(id)}" title="${pub ? 'Újraközzététel a mostani tartalommal' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${pub ? 'Újraközzététel' : 'Közzététel'}</button>
            ${pub ? `<button class="btn btn-soft btn-sm" data-game-copy="${esc(url)}" title="A nyilvános link a vágólapra kerül">Link másolása</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-game-panel="1" title="A Játékok panel megnyitása (játékkönyvtár, borítók, új játék)">Játékok</button>
          </div>
        </div>
      </div>
    </div>`;
  }
  /* 0.4.4 – TreeD: a 3D modell kártyája a chatben (típus, háromszögek, méret, Néző / Közzététel). */
  function treedCard(c) {
    const pub = !!c.published;
    const url = c.url || '';
    const id = c.id || '';
    const meta = [];
    if (c.justPublished) meta.push(pub ? 'most közzétéve' : 'frissítve');
    meta.push(pub ? `v${c.version || 1}` : 'piszkozat');
    if (c.typeLabel) meta.push(String(c.typeLabel));
    else if (c.tdType) meta.push(c.tdType === 'web' ? '3D Web' : c.tdType === 'print' ? '3D nyomtatás' : '3D modell');
    if (c.triangles) meta.push(`${Number(c.triangles).toLocaleString('hu-HU')} háromszög`);
    if (Array.isArray(c.sizeCm) && c.sizeCm[0]) meta.push(`${c.sizeCm.map((x) => Math.round((Number(x) || 0) * 10)).join(' × ')} mm`);
    const g1 = esc(c.accent || '#22355c');
    const g2 = esc(c.accent2 || '#7fd8ff');
    return `<div class="gmc tmc${pub ? ' published' : ''}">
      <div class="gmc-cover" style="background:linear-gradient(135deg, ${g1}, ${g2})"><span>${esc(c.emoji || '🧊')}</span></div>
      <div class="gmc-body">
        <div class="gmc-head">
          <div class="gmc-title"><b>${esc(c.title || 'Névtelen 3D modell')}</b>${c.description ? `<span>${esc(c.description)}</span>` : ''}</div>
          <span class="gmc-badge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
        </div>
        ${pub && url ? `<div class="gmc-url"><a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(url)}</a></div>` : ''}
        <div class="gmc-foot">
          <span class="gmc-meta">${esc(meta.join(' · '))}${id ? ` · <code>${esc(id)}</code>` : ''}</span>
          <div class="gmc-actions">
            <button class="btn btn-primary btn-sm" data-treed-open="${esc(id)}" title="A 3D modell megnyitása a forgatható nézőben">Néző</button>
            <button class="btn btn-soft btn-sm" data-treed-publish="${esc(id)}" title="${pub ? 'Újraközzététel a mostani tartalommal' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${pub ? 'Újraközzététel' : 'Közzététel'}</button>
            ${pub ? `<button class="btn btn-soft btn-sm" data-treed-copy="${esc(url)}" title="A nyilvános link a vágólapra kerül">Link másolása</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-treed-panel="1" title="A TreeD panel megnyitása (projektjeim, sablonok, új modell)">TreeD</button>
          </div>
        </div>
      </div>
    </div>`;
  }
  /* 0.4.6 – TreeApps: az app kártyája a chatben (borító, cím, képernyők, állapot, Megnyitás / Közzététel). */
  function appCard(c) {
    const pub = !!c.published;
    const url = c.url || '';
    const id = c.id || '';
    const meta = [];
    if (c.justPublished) meta.push(pub ? 'most közzétéve' : 'frissítve');
    meta.push(pub ? `v${c.version || 1}` : 'piszkozat');
    if (c.screens) meta.push(`${c.screens} képernyő`);
    if (c.platforms && c.platforms.length) meta.push(String(c.platforms.join(' · ')));
    const g1 = esc(c.accent || '#2563eb');
    return `<div class="gmc amc${pub ? ' published' : ''}">
      <div class="gmc-cover" style="background:linear-gradient(135deg, ${g1}, #0f172a)"><span>${esc(c.emoji || '📱')}</span></div>
      <div class="gmc-body">
        <div class="gmc-head">
          <div class="gmc-title"><b>${esc(c.title || 'Névtelen app')}</b>${c.description ? `<span>${esc(c.description)}</span>` : ''}</div>
          <span class="gmc-badge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
        </div>
        ${pub && url ? `<div class="gmc-url"><a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(url)}</a></div>` : ''}
        <div class="gmc-foot">
          <span class="gmc-meta">${esc(meta.join(' · '))}${id ? ` · <code>${esc(id)}</code>` : ''}</span>
          <div class="gmc-actions">
            <button class="btn btn-primary btn-sm" data-apps-open="${esc(id)}" title="Az app előnézete telefonkeretben a beépített böngészőben">Megnyitás</button>
            <button class="btn btn-soft btn-sm" data-apps-publish="${esc(id)}" title="${pub ? 'Újraközzététel a mostani tartalommal' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${pub ? 'Újraközzététel' : 'Közzététel'}</button>
            ${pub ? `<button class="btn btn-soft btn-sm" data-apps-copy="${esc(url)}" title="A nyilvános link a vágólapra kerül">Link másolása</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-apps-panel="1" title="A TreeApps panel megnyitása (appjaim, sablonok, új app)">TreeApps</button>
          </div>
        </div>
      </div>
    </div>`;
  }
  window.TreeCards = { render, one, weatherCard, routeCard, placeCard, chartCard, basketCard, pageCard, docCard, slidesCard, gameCard, treedCard, appCard };
})();
