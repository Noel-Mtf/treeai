'use strict';
/*
 * 0.2.9: bevásárlókosár-önteszt (hálózat nélkül).
 * - áruház-felismerés (ismert adaptálók, Interspar a Spar előtt, ismeretlen áruház általános út)
 * - ár-olvasás és pénznem-formázás
 * - termékadat-kinyerés: JSON-LD Product, microdata, Open Graph, ár-selectorok, <h1>/<title>
 * - találatlista-olvasás (árral rendelkező és ár nélküli találatok)
 * - kosár-modell: hozzáadás/összevonás, mennyiség, törlés, összesítés áruházak szerint,
 *   kiszállítás (ingyenes felett), ismeretlen áruház, kevert pénznem, szöveges és kártyás alak
 * - checkout kitöltő szkript: vm-ben, hamis DOM-mal (kitöltés, kihagyás, hiányzó mező)
 */
const assert = require('assert');
const vm = require('vm');
const shop = require('../src/main/shop');

/* ----------------------------- áruházak -------------------------------- */
assert.ok(shop.STORES.length >= 13, 'legalább 13 ismert áruház-adaptáló');
for (const id of ['tesco', 'auchan', 'interspar', 'spar', 'penny', 'lidl', 'aldi', 'rossmann', 'dm', 'mediamarkt', 'alza', 'emag', 'ikea']) {
  assert.ok(shop.storeById(id), `van ${id} adaptáló`);
}
let st = shop.storeForUrl('https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l');
assert.strictEqual(st.id, 'tesco', 'tesco.hu → Tesco');
assert.strictEqual(st.known, true, 'ismert áruház');
assert.strictEqual(shop.storeForUrl('https://www.interspar.hu/termek/x').id, 'interspar', 'interspar.hu nem esik a spar.hu alá');
assert.strictEqual(shop.storeForUrl('https://www.spar.hu/termek/x').id, 'spar', 'spar.hu → Spar');
assert.strictEqual(shop.storeForUrl('https://www.alza.hu/detail/xyz').id, 'alza', 'alza.hu → Alza');
st = shop.storeForUrl('https://shop.example.org/termek/abc');
assert.strictEqual(st.known, false, 'ismeretlen áruház: általános út');
assert.strictEqual(st.id, 'web:shop.example.org', 'ismeretlen áruház azonosítója a domain');
assert.strictEqual(st.name, 'shop.example.org', 'ismeretlen áruház neve a domain');
assert.strictEqual(st.shipping, null, 'ismeretlen áruház kiszállítása nem ismert');
assert.strictEqual(shop.resolveStores('mind').length, shop.STORES.length, '„mind” → minden ismert áruház');
assert.strictEqual(shop.resolveStores('').length, shop.STORES.length, 'üres → minden ismert áruház');
const rs = shop.resolveStores('Tesco, Alza');
assert.deepStrictEqual(rs.map((s) => s.id), ['tesco', 'alza'], 'felsorolt áruházak feloldása');
assert.deepStrictEqual(shop.resolveStores('ismeretlen-nev'), [], 'ismeretlen áruháznév → általános út (üres lista)');
assert.strictEqual(shop.storeByName('Interspar').id, 'interspar', 'storeByName név szerint');
assert.ok(shop.searchUrlFor(shop.storeById('tesco'), 'tej 1,5%').includes('tej%201%2C5%25'), 'kereső URL kódolja a kifejezést');
console.log('OK shop: áruház-felismerés, adaptálók, kereső URL');

/* --------------------------- ár és pénznem ------------------------------ */
assert.strictEqual(shop.normalizeNumber('1 299'), 1299, 'szóközös ezres');
assert.strictEqual(shop.normalizeNumber('1.299'), 1299, 'ponttal tagolt ezres');
assert.strictEqual(shop.normalizeNumber('1,299.00'), 1299, 'angol formátum');
assert.strictEqual(shop.normalizeNumber('1.299,50'), 1299.5, 'magyar tizedesvessző');
assert.strictEqual(shop.normalizeNumber('12,99'), 12.99, 'euró tizedesvessző');
assert.strictEqual(shop.normalizeNumber('12.99'), 12.99, 'pont tizedes');
assert.strictEqual(shop.normalizeNumber('abc'), null, 'szöveg: nincs szám');
let pp = shop.parsePrice('Akciós ár: 1 299 Ft');
assert.deepStrictEqual(pp, { price: 1299, currency: 'HUF' }, '„1 299 Ft”');
pp = shop.parsePrice('€ 12,99');
assert.deepStrictEqual(pp, { price: 12.99, currency: 'EUR' }, '„€ 12,99”');
pp = shop.parsePrice('19,99 zł');
assert.deepStrictEqual(pp, { price: 19.99, currency: 'PLN' }, '„19,99 zł”');
pp = shop.parsePrice('249 Kč');
assert.deepStrictEqual(pp, { price: 249, currency: 'CZK' }, '„249 Kč”');
assert.strictEqual(shop.parsePrice('2 db 500 ml'), null, 'pénznem nélküli szám nem ár (szigorú mód)');
assert.deepStrictEqual(shop.parsePrice('2 db', { loose: true }), { price: 2, currency: '' }, 'laza mód: bármely szám');
assert.strictEqual(shop.formatMoney(1299, 'HUF'), '1 299 Ft', 'HUF formázás');
assert.strictEqual(shop.formatMoney(12.99, 'EUR'), '12,99 €', 'EUR formázás');
assert.strictEqual(shop.formatMoney(5, 'USD'), '$5.00', 'USD formázás');
assert.strictEqual(shop.formatMoney(null, 'HUF'), '–', 'hiányzó ár');
assert.strictEqual(shop.detectCurrency('ár: 500 forint'), 'HUF', 'pénznem szóból');
console.log('OK shop: ár-olvasás és pénznem-formázás');

/* ----------------------- termékadat-kinyerés --------------------------- */
const jsonLdHtml = `<!doctype html><html><head><title>Tej 1,5% 1L | Tesco</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},{"@type":"Product","name":"Tesco Tej 1,5% 1 l","brand":{"@type":"Brand","name":"Tesco"},"sku":"123456","image":"https://cdn.tesco.hu/tej.jpg","description":"Friss tej","offers":{"@type":"Offer","price":"429","priceCurrency":"HUF","availability":"https://schema.org/InStock","url":"https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l"}}]}</script>
</head><body><h1>Tesco Tej 1,5% 1 l</h1></body></html>`;
let p = shop.parseProduct(jsonLdHtml, 'https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l');
assert.strictEqual(p.ok, true, 'JSON-LD: van termékadat');
assert.strictEqual(p.name, 'Tesco Tej 1,5% 1 l', 'JSON-LD: név');
assert.strictEqual(p.brand, 'Tesco', 'JSON-LD: márka objektumból');
assert.strictEqual(p.price, 429, 'JSON-LD: ár');
assert.strictEqual(p.currency, 'HUF', 'JSON-LD: pénznem');
assert.strictEqual(p.inStock, true, 'JSON-LD: készlet');
assert.strictEqual(p.source, 'JSON-LD', 'JSON-LD: ár forrása');
assert.strictEqual(p.storeId, 'tesco', 'JSON-LD: áruház');
assert.strictEqual(p.storeKnown, true, 'JSON-LD: ismert áruház');
assert.deepStrictEqual(p.shipping, { flat: 1990, freeAbove: 15000 }, 'JSON-LD: kiszállítási becslés az áruháztól');
assert.strictEqual(p.sku, '123456', 'JSON-LD: cikkszám');

const microHtml = `<html><body><div itemscope itemtype="https://schema.org/Product">
<span itemprop="name">Kávé pörkölt szem 500 g</span><span itemprop="brand">Omnia</span>
<div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="price" content="2 990"><meta itemprop="priceCurrency" content="HUF"><link itemprop="availability" href="https://schema.org/OutOfStock"></div></div></body></html>`;
p = shop.parseProduct(microHtml, 'https://www.auchan.hu/termek/kave-500g');
assert.strictEqual(p.name, 'Kávé pörkölt szem 500 g', 'microdata: név');
assert.strictEqual(p.price, 2990, 'microdata: ár a content attribútumból');
assert.strictEqual(p.currency, 'HUF', 'microdata: pénznem');
assert.strictEqual(p.inStock, false, 'microdata: nincs készleten');
assert.strictEqual(p.source, 'microdata', 'microdata: ár forrása');
assert.strictEqual(p.storeId, 'auchan', 'microdata: áruház');

const ogHtml = `<html><head><meta property="og:title" content="Kézi kávédaráló"><meta property="product:price:amount" content="12.99"><meta property="product:price:currency" content="EUR"><meta property="product:brand" content="Hario"><meta property="og:image" content="https://shop.example.org/img/grinder.jpg"></head><body></body></html>`;
p = shop.parseProduct(ogHtml, 'https://shop.example.org/termek/kavedaralo');
assert.strictEqual(p.name, 'Kézi kávédaráló', 'Open Graph: név');
assert.strictEqual(p.price, 12.99, 'Open Graph: ár');
assert.strictEqual(p.currency, 'EUR', 'Open Graph: pénznem');
assert.strictEqual(p.brand, 'Hario', 'Open Graph: márka');
assert.strictEqual(p.source, 'Open Graph', 'Open Graph: ár forrása');
assert.strictEqual(p.storeKnown, false, 'Open Graph: ismeretlen áruház → általános út');
assert.strictEqual(p.storeId, 'web:shop.example.org', 'Open Graph: ismeretlen áruház azonosítója');
assert.strictEqual(p.shipping, null, 'Open Graph: nincs becsült kiszállítás');

const selHtml = `<html><body><h1 class="product-title">Pepsi Max 1,5 l</h1><div class="product-brand">Pepsi</div><span class="price-value">599 Ft</span><span class="price-old">799 Ft</span></body></html>`;
p = shop.parseProduct(selHtml, 'https://www.penny.hu/termek/pepsi-max-15l');
assert.strictEqual(p.name, 'Pepsi Max 1,5 l', 'selector: név a h1-ből');
assert.strictEqual(p.price, 599, 'selector: első található ár');
assert.strictEqual(p.source, 'ár-selector', 'selector: ár forrása');
assert.strictEqual(p.brand, 'Pepsi', 'selector: márka');

const noPriceHtml = `<html><head><title>Valami termék</title></head><body><h1>Valami termék a polcon</h1><p>Leírás</p></body></html>`;
p = shop.parseProduct(noPriceHtml, 'https://www.dm.hu/termek/valami');
assert.strictEqual(p.ok, true, 'ár nélkül is van termékadat');
assert.strictEqual(p.price, null, 'ár nélkül: price null');
assert.strictEqual(p.currency, 'HUF', 'ár nélkül: az áruház pénzneme');
assert.strictEqual(p.source, 'nincs ár az oldalon', 'ár nélkül: forrás jelzése');
assert.strictEqual(p.name, 'Valami termék a polcon', 'ár nélkül: név a h1-ből');
const emptyP = shop.parseProduct('<html><body></body></html>', '');
assert.strictEqual(emptyP.ok, false, 'üres oldal: nincs termékadat');
assert.strictEqual(shop.looksLikeProductPath('https://www.tesco.hu/termek/tej'), true, 'termék-útvonal felismerése');
assert.strictEqual(shop.looksLikeProductPath('https://www.tesco.hu/kosar'), false, 'kosár-útvonal nem termék');
assert.strictEqual(shop.looksLikeProductPath('https://www.tesco.hu/'), false, 'főoldal nem termék');
console.log('OK shop: termékadat-kinyerés (JSON-LD, microdata, Open Graph, selector, ár nélkül)');

/* --------------------------- találatlista ------------------------------- */
const searchHtml = `<html><body><ul>
<li><a href="/groceries/hu-HU/product/tej-1l">Tesco Tej 1,5% 1 l</a><span class="price">429 Ft</span></li>
<li><a href="/groceries/hu-HU/product/tej-25l">Tesco Tej 2,8% 1 l</a><span class="price">499 Ft</span></li>
<li><a href="/groceries/hu-HU/cart">Kosár</a></li>
<li><a href="https://masik.hu/termek/x">Más áruház terméke</a><span>999 Ft</span></li>
</ul></body></html>`;
const hits = shop.parseSearchResults(searchHtml, shop.storeById('tesco'), 'https://bevasarlas.tesco.hu/groceries/hu-HU/search?query=tej');
assert.strictEqual(hits.length, 2, 'találatlista: csak az áruház termékei, árral');
assert.strictEqual(hits[0].name, 'Tesco Tej 1,5% 1 l', 'találat: név');
assert.strictEqual(hits[0].price, 429, 'találat: ár');
assert.strictEqual(hits[0].currency, 'HUF', 'találat: pénznem');
assert.ok(hits[0].url.startsWith('https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l'), 'találat: abszolút URL');
const plainHtml = `<html><body><a href="/termek/kave-500g">Kávé 500 g</a><a href="/termek/tea-20db">Tea 20 filter</a><a href="/kereses?q=x">Keresés</a></body></html>`;
const plainHits = shop.parseSearchResults(plainHtml, shop.storeById('auchan'), 'https://www.auchan.hu/kereses?q=kave');
assert.strictEqual(plainHits.length, 2, 'találatlista ár nélkül: termékre hasonló hivatkozások');
assert.strictEqual(plainHits[0].price, null, 'ár nélküli találat: price null');
console.log('OK shop: találatlista-olvasás');

/* ------------------------------ kosár ----------------------------------- */
let basket = [];
let r = shop.addItem(basket, p2('Tesco Tej 1,5% 1 l', 'Tesco', 429, 'HUF', 'https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l', 'tesco'), 2);
basket = r.basket;
assert.strictEqual(basket.length, 1, 'első tétel a kosárba');
assert.strictEqual(basket[0].qty, 2, 'mennyiség 2');
assert.strictEqual(basket[0].storeId, 'tesco', 'tétel áruháza');
assert.strictEqual(r.merged, false, 'új tétel nem összevonás');
r = shop.addItem(basket, p2('Tesco Tej 1,5% 1 l', 'Tesco', 429, 'HUF', 'https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l?utm_source=x', 'tesco'), 1);
basket = r.basket;
assert.strictEqual(basket.length, 1, 'ugyanaz az URL (utm nélkül) összevonódik');
assert.strictEqual(basket[0].qty, 3, 'összevonásnál a mennyiség nő');
assert.strictEqual(r.merged, true, 'merged jelzés');
r = shop.addItem(basket, p2('Kávé pörkölt szem 500 g', 'Omnia', 2990, 'HUF', 'https://www.auchan.hu/termek/kave-500g', 'auchan'), 1);
basket = r.basket;
r = shop.addItem(basket, p2('Kézi kávédaráló', 'Hario', 12.99, 'EUR', 'https://shop.example.org/termek/kavedaralo', 'web:shop.example.org'), 1);
basket = r.basket;
assert.strictEqual(basket.length, 3, 'három tétel három áruházból');
let s = shop.summarize(basket);
assert.strictEqual(s.storeCount, 3, 'három áruház-csoport');
assert.strictEqual(s.itemCount, 5, '5 db összesen');
let g = s.groups.find((x) => x.storeId === 'tesco');
assert.strictEqual(g.subtotal, 1287, 'Tesco részösszeg: 3 × 429');
assert.strictEqual(g.shipping, 1990, 'Tesco kiszállítás a becsült díj (15000 Ft alatt)');
assert.strictEqual(g.shippingKnown, true, 'Tesco kiszállítás ismert');
assert.strictEqual(g.total, 3277, 'Tesco végösszeg: részösszeg + kiszállítás');
assert.strictEqual(g.known, true, 'Tesco ismert áruház');
g = s.groups.find((x) => x.storeId === 'auchan');
assert.strictEqual(g.subtotal, 2990, 'Auchan részösszeg');
assert.strictEqual(g.total, 4480, 'Auchan végösszeg: 2990 + 1490');
g = s.groups.find((x) => x.storeId === 'web:shop.example.org');
assert.strictEqual(g.known, false, 'ismeretlen áruház csoport: known false');
assert.strictEqual(g.shippingKnown, false, 'ismeretlen áruház: kiszállítás nem ismert');
assert.strictEqual(g.shipping, null, 'ismeretlen áruház: nincs becsült díj');
assert.strictEqual(g.total, 12.99, 'ismeretlen áruház: végösszeg kiszállítás nélkül');
assert.strictEqual(s.mixedCurrency, true, 'kevert pénznem (HUF + EUR)');
assert.strictEqual(s.grandTotal, null, 'kevert pénznemnél nincs egyetlen nagy végösszeg');
assert.deepStrictEqual(s.totals, [{ currency: 'HUF', total: 3277 + 4480 }, { currency: 'EUR', total: 12.99 }], 'pénznemenkénti végösszegek');

// ingyenes kiszállítás a küszöb felett
let freeBasket = shop.addItem([], p2('Nagy bevásárlás', '', 8000, 'HUF', 'https://bevasarlas.tesco.hu/groceries/hu-HU/product/nagy', 'tesco'), 2).basket;
let fs = shop.summarize(freeBasket);
assert.strictEqual(fs.groups[0].subtotal, 16000, 'ingyenes szállítás teszt: részösszeg 16000');
assert.strictEqual(fs.groups[0].shipping, 0, '15000 Ft felett ingyenes a kiszállítás');
assert.strictEqual(fs.groups[0].shippingFree, true, 'shippingFree jelzés');
assert.ok(/ingyenes/.test(fs.groups[0].shippingText), 'kiszállítás szövege: ingyenes');
assert.strictEqual(fs.grandTotal, 16000, 'egy pénznemnél grandTotal = egyetlen végösszeg');
assert.strictEqual(fs.currency, 'HUF', 'egy pénznem: currency');

// mennyiség módosítás, törlés, keresés
let up = shop.updateQty(basket, 'Kávé', 4);
assert.strictEqual(up.item.qty, 4, 'updateQty név-részlettel');
assert.strictEqual(up.item.storeId, 'auchan', 'a név-részlet a megfelelő tételt találja');
up = shop.updateQty(up.basket, up.item.id, 0);
assert.strictEqual(up.removed, true, 'qty 0 → törlés');
assert.strictEqual(up.basket.length, 2, 'törlés után két tétel');
let rm = shop.removeItem(up.basket, 'shop.example.org/termek/kavedaralo');
assert.strictEqual(rm.basket.length, 1, 'removeItem URL-részlettel');
assert.ok(shop.findItem(rm.basket, 'tej'), 'findItem név-részlettel');
assert.strictEqual(shop.findItem(rm.basket, 'nincs ilyen'), null, 'findItem: nincs találat');
assert.ok(shop.updateQty(rm.basket, 'nincs ilyen', 2).error, 'updateQty ismeretlen tételre hibát jelez');
assert.strictEqual(shop.summarize([]).storeCount, 0, 'üres kosár: nulla csoport');
assert.strictEqual(shop.formatBasketText(shop.summarize([])), 'A bevásárlókosár üres.', 'üres kosár szövege');

// szöveges és kártyás alak
const txt = shop.formatBasketText(s, { added: { name: 'Kézi kávédaráló', qty: 1 }, merged: false });
assert.ok(txt.includes('Bevásárlókosár – 3 áruház, 5 tétel'), 'szöveg: fejléc');
assert.ok(txt.includes('Tesco') && txt.includes('Auchan') && txt.includes('shop.example.org'), 'szöveg: áruházak');
assert.ok(txt.includes('3 db × 429 Ft = 1 287 Ft'), 'szöveg: tétel mennyiség × ár = összeg');
assert.ok(txt.includes('Áruház-végösszeg: 3 277 Ft'), 'szöveg: áruház-végösszeg');
assert.ok(txt.includes('Végösszeg (HUF): 7 757 Ft') && txt.includes('Végösszeg (EUR): 12,99 €'), 'szöveg: kevert pénznemű végösszegek');
assert.ok(txt.includes('ismeretlen áruház, általános út'), 'szöveg: ismeretlen áruház jelzése');
assert.ok(txt.includes('Betettem a kosárba: Kézi kávédaráló (1 db).'), 'szöveg: hozzáadás jelzése');
const card = shop.basketCard(s);
assert.strictEqual(card.type, 'basket', 'kártya típusa');
assert.strictEqual(card.groups.length, 3, 'kártya: három csoport');
assert.strictEqual(card.groups[0].items[0].lineTotal, 1287, 'kártya: tétel sorösszeg');
assert.strictEqual(card.mixedCurrency, true, 'kártya: kevert pénznem');
const cardJson = JSON.stringify(card);
assert.ok(!cardJson.includes('"__proto__"'), 'kártya: tiszta JSON');
const fp = shop.formatProduct(p);
assert.ok(fp.includes('Ár:') && fp.includes('Áruház:') && fp.includes('A kosárba a basket_add'), 'formatProduct: fő sorok');
console.log('OK shop: kosár-modell, összesítés, kiszállítás, kevert pénznem, szöveg és kártya');

/* ----------------------- checkout kitöltő szkript ----------------------- */
function makeDom(fields) {
  class FakeEl {
    constructor(a) {
      this.attrs = a.attrs || {};
      this.name = this.attrs.name || '';
      this.id = this.attrs.id || '';
      this.type = a.type || 'text';
      this.tagName = a.tagName || 'INPUT';
      this.placeholder = this.attrs.placeholder || '';
      this.title = this.attrs.title || '';
      this.disabled = !!a.disabled;
      this.readOnly = !!a.readOnly;
      this.offsetParent = a.hidden ? null : {};
      this.events = [];
      this._v = '';
    }
    get value() { return this._v; }
    set value(v) { this._v = String(v); }
    getAttribute(k) { const v = this.attrs[k]; return v === undefined ? null : v; }
    focus() {}
    dispatchEvent(ev) { this.events.push(ev.type); return true; }
  }
  const els = fields.map((f) => new FakeEl(f));
  return {
    els,
    sandbox: {
      document: { querySelectorAll: () => els },
      HTMLInputElement: FakeEl,
      HTMLTextAreaElement: FakeEl,
      Event: function Event(type) { this.type = type; }
    }
  };
}
const checkoutInput = {
  address: { fullName: 'Kiss Péter', phone: '+36 30 123 4567', email: 'kiss@example.hu', postalCode: '1052', city: 'Budapest', street: 'Váci utca 12.', note: 'Kapucsengő: 3' },
  card: { cardNumber: '4111111111111111', cardName: 'KISS PETER', expiry: '2027-05', cvc: '123' }
};
const prep = shop.prepareCheckoutValues(checkoutInput);
assert.strictEqual(prep.cardNumber, '4111 1111 1111 1111', 'kártyaszám 4-es csoportokban');
assert.strictEqual(prep.expiry, '05/27', 'lejárat MM/YY');
assert.strictEqual(prep.cvc, '123', 'CVC');
const script = shop.checkoutFillScript(checkoutInput);
assert.strictEqual(typeof script, 'string', 'checkoutFillScript: szöveget ad');
new vm.Script(script); // szintaxis-ellenőrzés
assert.ok(!/\.click\s*\(/.test(script) && !/submit\s*\(/.test(script), 'a kitöltő szkript soha nem kattint és nem küld be');

let dom = makeDom([
  { attrs: { name: 'cardnumber', autocomplete: 'cc-number' } },
  { attrs: { name: 'cardholder', autocomplete: 'cc-name' } },
  { attrs: { name: 'exp', autocomplete: 'cc-exp' } },
  { attrs: { name: 'cvc', autocomplete: 'cc-csc' } },
  { attrs: { name: 'name', autocomplete: 'name' } },
  { attrs: { name: 'phone', autocomplete: 'tel' } },
  { attrs: { name: 'email', autocomplete: 'email' } },
  { attrs: { name: 'postalcode', autocomplete: 'postal-code' } },
  { attrs: { name: 'city', autocomplete: 'address-level2' } },
  { attrs: { name: 'street', autocomplete: 'street-address' } },
  { attrs: { name: 'note', tagName: 'TEXTAREA' }, type: 'text' },
  { attrs: { name: 'postalcode', autocomplete: 'postal-code' }, hidden: true }, // rejtett: kihagyja
  { attrs: { name: 'cardnumber2', autocomplete: 'cc-number' }, disabled: true } // letiltott: kihagyja
]);
let report = vm.runInNewContext(script, dom.sandbox);
assert.ok(Array.isArray(report), 'a szkript jelentéslistát ad vissza');
let sum = shop.summarizeCheckoutReport(report);
assert.strictEqual(sum.ok, true, 'kitöltés: ok');
for (const k of ['cardNumber', 'cardName', 'expiry', 'cvc', 'fullName', 'phone', 'email', 'postalCode', 'city', 'street', 'note']) {
  assert.ok(sum.filled.includes(k), `kitöltve: ${k}`);
}
assert.strictEqual(sum.missing.length, 0, 'nincs hiányzó kötelező mező');
assert.strictEqual(dom.els[0].value, '4111 1111 1111 1111', 'kártyaszám beírva');
assert.strictEqual(dom.els[4].value, 'Kiss Péter', 'név beírva');
assert.strictEqual(dom.els[9].value, 'Váci utca 12.', 'utca beírva');
assert.deepStrictEqual(dom.els[0].events, ['input', 'change', 'blur'], 'input/change/blur események');
assert.strictEqual(dom.els[11].value, '', 'rejtett mezőt nem tölt');
assert.strictEqual(dom.els[12].value, '', 'letiltott mezőt nem tölt');

// hiányzó mezők: nincs utca és nincs kártyaszám a lapon
dom = makeDom([
  { attrs: { name: 'name', autocomplete: 'name' } },
  { attrs: { name: 'city', autocomplete: 'address-level2' } },
  { attrs: { name: 'postalcode', autocomplete: 'postal-code' } }
]);
report = vm.runInNewContext(script, dom.sandbox);
sum = shop.summarizeCheckoutReport(report);
assert.strictEqual(sum.ok, true, 'részleges kitöltés is ok');
assert.strictEqual(sum.missing.slice().sort().join(','), 'cardNumber,street', 'hiányzó kötelező mezők jelzése');
assert.ok(report.includes('street: missing'), 'a jelentés szövegesen is jelzi a hiányt');
// ismeretlen űrlap: semmi sem illeszkedik
dom = makeDom([{ attrs: { name: 'kereses' } }]);
report = vm.runInNewContext(script, dom.sandbox);
sum = shop.summarizeCheckoutReport(report);
assert.strictEqual(sum.ok, false, 'illeszkedő mező nélkül ok=false');
assert.strictEqual(sum.filled.length, 0, 'semmi sem kitöltve');
assert.strictEqual(sum.missing.length, 5, 'mind az öt kötelező mező hiányzik');
assert.deepStrictEqual(shop.summarizeCheckoutReport(null), { ok: false, filled: [], missing: [] }, 'hiányzó jelentés kezelése');
console.log('OK shop: checkout kitöltő szkript (kitöltés, események, rejtett/letiltott kihagyás, hiányzó mezők)');

/* ----------------------------- demó ágak -------------------------------- */
const llm = require('../src/main/llm');
(async () => {
  let res = llm.demoDecide('Tedd a kosárba: https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l (2 db)', new Set(['shop_product', 'basket_add', 'basket_show', 'web_search']), []);
  assert.strictEqual(res.toolCalls[0].function.name, 'shop_product', 'demó: termék-URL → shop_product');
  res = llm.demoDecide('Mutasd a kosarat', new Set(['shop_product', 'basket_add', 'basket_show', 'web_search']), []);
  assert.strictEqual(res.toolCalls[0].function.name, 'basket_show', 'demó: „Mutasd a kosarat” → basket_show');
  res = llm.demoDecide('Vedd ki a kosárból a tejet', new Set(['basket_remove', 'basket_update', 'basket_show']), []);
  assert.strictEqual(res.toolCalls[0].function.name, 'basket_remove', 'demó: kosárból kivétel → basket_remove');
  res = llm.demoDecide('Ürítsd a kosarat', new Set(['basket_remove', 'basket_clear', 'basket_show']), []);
  assert.strictEqual(res.toolCalls[0].function.name, 'basket_clear', 'demó: kosár ürítése → basket_clear');
  res = llm.demoDecide('Vedd fel a bankkártyámat és a szállítási címemet', new Set(['shop_setup', 'shop_checkout', 'shop_profile', 'request_secret']), []);
  assert.strictEqual(res.toolCalls[0].function.name, 'shop_setup', 'demó: kártya + cím → shop_setup (titkos ablak)');
  res = llm.demoDecide('Fizesd ki a kosarat', new Set(['shop_setup', 'shop_checkout', 'shop_profile']), []);
  assert.strictEqual(res.toolCalls[0].function.name, 'shop_checkout', 'demó: fizetés → shop_checkout (jóváhagyás)');
  res = llm.demoDecide('Keress Tesco-ban tejet', new Set(['shop_search', 'web_search']), []);
  assert.strictEqual(res.toolCalls[0].function.name, 'shop_search', 'demó: áruházi keresés → shop_search');
  // lánc: shop_product eredményéből kosárba tétel
  let after = llm.demoAfterTools(['shop_product'], ['Termék: Tej\nÁr: 429 Ft\nURL: https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l'], 'Tedd a kosárba: https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l (2 db)', { sent: 0 });
  assert.strictEqual(after.toolCalls[0].function.name, 'basket_add', 'demó lánc: shop_product → basket_add');
  const args = JSON.parse(after.toolCalls[0].function.arguments);
  assert.strictEqual(args.url, 'https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l', 'lánc: URL az eredményből');
  assert.strictEqual(args.qty, 2, 'lánc: mennyiség a szövegből');
  after = llm.demoAfterTools(['basket_add'], ['Bevásárlókosár – 1 áruház, 1 tétel\n\nTesco\n- Tej – 2 db × 429 Ft = 858 Ft\n\nVégösszeg: 2 848 Ft'], 'Tedd a kosárba a tejet', { sent: 0 });
  assert.ok(after.toolCalls.length === 0 && after.content.includes('kosár-kártya'), 'demó: basket_add után szöveg a kosár-kártyáról');
  after = llm.demoAfterTools(['shop_checkout'], ['A Megrendelés/Fizetés gombot NEM nyomtam meg.'], 'Fizesd ki', { sent: 0 });
  assert.ok(after.content.includes('NEM nyomtam meg'), 'demó: shop_checkout válasz');
  console.log('OK shop: demó ágak és shop_product → basket_add lánc');
  console.log('Minden bevásárlókosár-önteszt sikeres.');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });

function p2(name, brand, price, currency, url, storeId) {
  const store = shop.storeById(storeId);
  return {
    name, brand, price, currency, url,
    storeId, storeName: store ? store.name : storeId, storeDomain: store ? store.domain : storeId.replace(/^web:/, ''), storeKnown: !!store,
    shipping: store ? store.shipping : null, image: '', inStock: true, source: 'teszt'
  };
}
