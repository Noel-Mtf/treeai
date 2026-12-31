'use strict';

const app = document.getElementById('app');
const closeBtn = document.getElementById('closeBtn');
let cfg = null;
let busy = false;

const ICONS = {
  lock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  shield: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v5.2c0 4.6 3.1 8.1 7.5 9.8 4.4-1.7 7.5-5.2 7.5-9.8V6L12 3Z"/><path d="m9 12 2 2 4-4"/></svg>',
  globe: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 18.5 12 21c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z"/></svg>',
  eye: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.7"/></svg>',
  eyeOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 3 18 18M10.6 6.1A10.9 10.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.8M6.5 7.5A16.5 16.5 0 0 0 2 12s3.6 6 10 6c1.3 0 2.5-.2 3.6-.7"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  card: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18M7 15h4"/></svg>'
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function humanize(key) {
  const map = {
    username: 'Felhasználónév', user: 'Felhasználónév', email: 'E-mail-cím', password: 'Jelszó',
    code: 'Kód', otp: 'Egyszeri kód', token: 'Token', value: 'Érték', pin: 'PIN-kód',
    cardNumber: 'Kártyaszám', cardName: 'Kártyabirtokos neve', expiry: 'Lejárat', cvc: 'CVC / CVV',
    fullName: 'Teljes név (átvevő)', phone: 'Telefonszám', postalCode: 'Postai irányítószám', city: 'Város',
    street: 'Utca, házszám, emelet/ajtó', note: 'Megjegyzés a futárnak (opcionális)'
  };
  if (map[key]) return map[key];
  return key.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function cancel() {
  if (!cfg) { window.close(); return; }
  secretApi.cancel(cfg.id);
}

closeBtn.addEventListener('click', cancel);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); cancel(); }
});

function fieldEl({ key, label, type = 'text', placeholder = '', maxlength, inputmode, autocomplete = 'off', toggle = false, className = '' }) {
  const input = el('input', {
    id: `f_${key}`, name: key, type, placeholder, maxlength: maxlength || false,
    inputmode: inputmode || false, autocomplete, spellcheck: 'false'
  });
  const wrap = el('div', { class: `input-wrap${toggle ? ' has-toggle' : ''}` }, [input]);
  if (toggle) {
    const btn = el('button', { class: 'toggle-vis', type: 'button', 'aria-label': 'Jelszó megjelenítése', html: ICONS.eye });
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? ICONS.eyeOff : ICONS.eye;
      input.focus();
    });
    wrap.appendChild(btn);
  }
  const wrapOuter = el('div', { class: `field ${className}`.trim() }, [
    el('label', { for: `f_${key}`, text: label }),
    wrap
  ]);
  return wrapOuter;
}

function render(data) {
  app.textContent = '';
  const agentRow = el('div', { class: 'agent-row' }, [
    el('div', { class: 'agent-avatar' }, [
      data.agentAvatarData ? el('img', { src: data.agentAvatarData, alt: '' }) : document.createTextNode(data.agentEmoji || '🤖')
    ]),
    el('div', { class: 'agent-name' }, [
      el('strong', { text: data.agentName || 'Az ügynök' }),
      document.createTextNode(' biztonságos adatot kér tőled')
    ])
  ]);
  app.appendChild(agentRow);
  app.appendChild(el('h1', { text: data.label || 'Bizalmas adat' }));
  if (data.reason) app.appendChild(el('p', { class: 'reason', text: data.reason }));

  if (data.targetHost) {
    app.appendChild(el('div', { class: 'target-pill', title: data.targetTitle || '' }, [
      el('span', { html: ICONS.globe }),
      el('span', { class: 'target-url' }, [
        data.canFill ? 'Kitöltés ide: ' : 'Cél: ',
        el('strong', { text: data.targetHost })
      ])
    ]));
  }

  const form = el('form', { id: 'secretForm', autocomplete: 'off' });
  const card = el('div', { class: 'card' });
  const fields = [];

  if (data.kind === 'card') {
    fields.push(fieldEl({ key: 'cardName', label: 'Kártyabirtokos neve', placeholder: 'Ahogy a kártyán áll', autocomplete: 'off' }));
    fields.push(fieldEl({ key: 'cardNumber', label: 'Kártyaszám', placeholder: '1234 5678 9012 3456', inputmode: 'numeric', maxlength: 23 }));
    const row = el('div', { class: 'field-row' }, [
      fieldEl({ key: 'expiry', label: 'Lejárat', placeholder: 'HH/ÉÉ', inputmode: 'numeric', maxlength: 7 }),
      fieldEl({ key: 'cvc', label: 'CVC / CVV', placeholder: '123', inputmode: 'numeric', maxlength: 4, type: 'password' })
    ]);
    fields.push(row);
  } else if (data.kind === 'password') {
    fields.push(fieldEl({ key: 'password', label: 'Jelszó', placeholder: 'Írd be a jelszót', type: 'password', toggle: true }));
  } else if (data.kind === 'address') {
    fields.push(fieldEl({ key: 'fullName', label: 'Teljes név (átvevő)', placeholder: 'Ahogy a csomagon álljon', autocomplete: 'name' }));
    fields.push(fieldEl({ key: 'phone', label: 'Telefonszám', placeholder: '+36 30 123 4567', inputmode: 'tel', autocomplete: 'tel' }));
    const row = el('div', { class: 'field-row' }, [
      fieldEl({ key: 'postalCode', label: 'Postai irányítószám', placeholder: '1052', inputmode: 'numeric', maxlength: 12 }),
      fieldEl({ key: 'city', label: 'Város', placeholder: 'Budapest' })
    ]);
    fields.push(row);
    fields.push(fieldEl({ key: 'street', label: 'Utca, házszám, emelet/ajtó', placeholder: 'Deák Ferenc tér 1. 3. em. 12.' }));
    fields.push(fieldEl({ key: 'note', label: 'Megjegyzés a futárnak (opcionális)', placeholder: 'Pl. kapucsengő, hol hagyható a csomag' }));
  } else {
    const keys = data.fieldKeys && data.fieldKeys.length ? data.fieldKeys : ['value'];
    for (const key of keys) {
      const isSecret = /pass|secret|token|pin/i.test(key);
      fields.push(fieldEl({ key, label: humanize(key), type: isSecret ? 'password' : 'text', toggle: isSecret, placeholder: humanize(key) }));
    }
  }
  for (const f of fields) card.appendChild(f);
  form.appendChild(card);

  const note = el('div', { class: `security-note${data.encryptionAvailable ? '' : ' warn'}` }, [
    el('span', { html: ICONS.shield }),
    el('span', {
      text: data.encryptionAvailable
        ? 'Az érték titkosítva, közvetlenül a védett tárolóba kerül. Az AI csak a mentés tényét látja, a titkot soha.'
        : 'Az érték közvetlenül a védett adatmappába kerül, az AI nem látja. Az operációs rendszer kulcstárolója most nem érhető el, ezért alkalmazásszintű védelemmel tároljuk.'
    })
  ]);
  app.appendChild(note);

  const errorBox = el('div', { class: 'error', role: 'alert' });
  const submitBtn = el('button', { class: 'btn btn-primary', type: 'submit', id: 'submitBtn' }, [
    el('span', { html: ICONS.lock }),
    el('span', { text: data.canFill ? 'Kitöltés és mentés' : 'Biztonságos mentés' })
  ]);
  const actions = el('div', { class: 'actions' }, [submitBtn]);
  if (data.canFill) {
    const saveOnly = el('button', { class: 'btn btn-ghost', type: 'button' }, ['Csak mentés, kitöltés nélkül']);
    saveOnly.addEventListener('click', () => submit('save'));
    actions.appendChild(saveOnly);
  }
  form.appendChild(actions);
  form.appendChild(errorBox);
  app.appendChild(form);
  app.appendChild(el('div', { class: 'footer-note', text: 'Az ablak bezárásával megszakítod a kérést. Az adat nem kerül a beszélgetésbe.' }));

  const cardNumberInput = form.querySelector('input[name="cardNumber"]');
  if (cardNumberInput) {
    cardNumberInput.addEventListener('input', () => {
      const digits = cardNumberInput.value.replace(/\D/g, '').slice(0, 19);
      cardNumberInput.value = digits.replace(/(.{4})/g, '$1 ').trim();
    });
  }
  const expiryInput = form.querySelector('input[name="expiry"]');
  if (expiryInput) {
    expiryInput.addEventListener('input', () => {
      const digits = expiryInput.value.replace(/\D/g, '').slice(0, 4);
      expiryInput.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
    });
  }
  const cvcInput = form.querySelector('input[name="cvc"]');
  if (cvcInput) cvcInput.addEventListener('input', () => { cvcInput.value = cvcInput.value.replace(/\D/g, '').slice(0, 4); });

  form.addEventListener('submit', (e) => { e.preventDefault(); submit('fill'); });

  function submit(action) {
    if (busy) return;
    errorBox.classList.remove('show');
    const values = {};
    for (const input of form.querySelectorAll('input[name]')) values[input.name] = input.value;
    let error = '';
    if (data.kind === 'password') {
      if (!values.password) error = 'Add meg a jelszót.';
    } else if (data.kind === 'card') {
      const digits = (values.cardNumber || '').replace(/\D/g, '');
      if (digits.length < 12) error = 'Add meg az érvényes kártyaszámot.';
      else if (!values.expiry || values.expiry.replace(/\D/g, '').length < 4) error = 'Add meg a kártya lejáratát (HH/ÉÉ).';
      else if (!values.cvc || values.cvc.length < 3) error = 'Add meg a CVC/CVV kódot.';
      values.cardNumber = digits;
    } else if (data.kind === 'address') {
      for (const k of Object.keys(values)) values[k] = String(values[k] || '').trim();
      if (!values.fullName) error = 'Add meg az átvevő nevét.';
      else if (!values.postalCode) error = 'Add meg a postai irányítószámot.';
      else if (!values.city) error = 'Add meg a várost.';
      else if (!values.street) error = 'Add meg az utcát és a házszámot.';
    } else {
      const hasValue = Object.values(values).some((v) => String(v).trim());
      if (!hasValue) error = 'Adj meg legalább egy értéket.';
    }
    if (error) {
      errorBox.textContent = error;
      errorBox.classList.add('show');
      return;
    }
    if (data.kind === 'card') {
      const e = values.expiry || '';
      const digits = e.replace(/\D/g, '');
      values.expiry = digits.length >= 4 ? `${digits.slice(0, 2)}/${digits.slice(2, 4)}` : e;
      values.cardName = values.cardName || '';
    }
    busy = true;
    const actualAction = action === 'save' ? 'save' : (data.canFill ? 'fill' : 'save');
    secretApi.submit({ id: data.id, fields: values, action: actualAction }).then((res) => {
      if (res && res.ok === false) {
        busy = false;
        errorBox.textContent = res.error || 'Nem sikerült elmenteni.';
        errorBox.classList.add('show');
      }
    }).catch((err) => {
      busy = false;
      errorBox.textContent = err.message || 'Váratlan hiba.';
      errorBox.classList.add('show');
    });
  }

  const firstInput = form.querySelector('input');
  if (firstInput) {
    // Ebben az ablakban az app.js safeFocus függvénye nincs betöltve, ezért helyben fókuszálunk.
    setTimeout(() => {
      try {
        firstInput.focus();
        if (typeof firstInput.select === 'function') firstInput.select();
      } catch (_) { /* az ablak közben bezárult */ }
    }, 60);
  }
}

secretApi.onInit((data) => {
  cfg = data;
  render(data);
});
