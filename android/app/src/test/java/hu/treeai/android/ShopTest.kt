package hu.treeai.android

import hu.treeai.android.model.BasketItem
import hu.treeai.android.shop.ProductHit
import hu.treeai.android.shop.Shop
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShopTest {
    private fun item(
        id: String, name: String, price: Double?, storeId: String, storeName: String,
        qty: Int = 1, currency: String = "HUF", url: String = "https://example.com/$id"
    ) = BasketItem(id = id, url = url, name = name, price = price, currency = currency, qty = qty, storeId = storeId, storeName = storeName)

    @Test fun parsePriceHungarianAndEuro() {
        val a = Shop.parsePrice("1 299 Ft")
        assertNotNull(a); assertEquals(1299.0, a!!.price, 0.001); assertEquals("HUF", a.currency)
        val b = Shop.parsePrice("12,99 €")
        assertNotNull(b); assertEquals(12.99, b!!.price, 0.001); assertEquals("EUR", b.currency)
        val c = Shop.parsePrice("€12.99")
        assertNotNull(c); assertEquals(12.99, c!!.price, 0.001); assertEquals("EUR", c.currency)
        val d = Shop.parsePrice("1.299,00 Ft")
        assertNotNull(d); assertEquals(1299.0, d!!.price, 0.001)
        assertNull(Shop.parsePrice("nincs itt ár"))
        // laza mód: pénznem nélkül is kiolvassa az első számot
        val e = Shop.parsePrice("Raktáron: 5 db", loose = true)
        assertNotNull(e); assertEquals(5.0, e!!.price, 0.001)
        assertNull(Shop.parsePrice("Raktáron: 5 db", loose = false))
    }

    @Test fun normalizeNumberFormats() {
        assertEquals(1299.0, Shop.normalizeNumber("1 299")!!, 0.001)
        assertEquals(1299.0, Shop.normalizeNumber("1.299")!!, 0.001)
        assertEquals(12.99, Shop.normalizeNumber("12,99")!!, 0.001)
        assertEquals(1299.0, Shop.normalizeNumber("1,299.00")!!, 0.001)
        assertEquals(1299.0, Shop.normalizeNumber("1.299,00")!!, 0.001)
        assertNull(Shop.normalizeNumber(""))
    }

    @Test fun formatMoneyByCurrency() {
        assertEquals("1 299 Ft", Shop.formatMoney(1299.0, "HUF"))
        assertEquals("15 000 Ft", Shop.formatMoney(15000.0, "HUF"))
        assertEquals("1 234 567 Ft", Shop.formatMoney(1234567.0, "HUF"))
        assertEquals("12,50 €", Shop.formatMoney(12.5, "EUR"))
        assertEquals("\$0,50", Shop.formatMoney(0.5, "USD"))
        assertEquals("–", Shop.formatMoney(null, "HUF"))
    }

    @Test fun storeForUrlKnownAndUnknown() {
        val t = Shop.storeForUrl("https://bevasarlas.tesco.hu/groceries/hu-HU/products/123")
        assertEquals("tesco", t.id); assertTrue(t.known); assertEquals("Tesco", t.name)
        // Az interspar.hu nem eshet a spar.hu alá
        val i = Shop.storeForUrl("https://www.interspar.hu/termek/123")
        assertEquals("interspar", i.id)
        val u = Shop.storeForUrl("https://shop.example.org/p/1")
        assertFalse(u.known); assertEquals("web:shop.example.org", u.id)
        assertEquals("", Shop.hostOf("nem url"))
    }

    @Test fun parseProductFromJsonLd() {
        val html = """
            <html><head>
            <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Tesco Gazdaságos tej 2,8% 1 l","brand":{"@type":"Brand","name":"Tesco"},"image":"https://img.example/tej.jpg","offers":{"@type":"Offer","price":"429","priceCurrency":"HUF","availability":"https://schema.org/InStock"}}</script>
            </head><body><h1>Tej</h1></body></html>
        """.trimIndent()
        val p = Shop.parseProduct(html, "https://bevasarlas.tesco.hu/groceries/hu-HU/products/tej-1l")
        assertEquals("Tesco Gazdaságos tej 2,8% 1 l", p.name)
        assertEquals("Tesco", p.brand)
        assertEquals(429.0, p.price!!, 0.001)
        assertEquals("HUF", p.currency)
        assertEquals("https://img.example/tej.jpg", p.image)
        assertEquals("JSON-LD", p.source)
        assertEquals(true, p.inStock)
        assertEquals("tesco", p.storeId)
        assertTrue(p.storeKnown)
    }

    @Test fun parseProductFallsBackToOgAndTitle() {
        val html = """
            <html><head><title>Kávé 500 g | Bolt</title>
            <meta property="og:image" content="https://img.example/kave.jpg">
            <meta property="og:description" content="Finom kávé">
            <meta property="product:price:amount" content="3490">
            <meta property="product:price:currency" content="HUF">
            </head><body><h1>Kávé 500 g</h1><p>Készleten</p></body></html>
        """.trimIndent()
        val p = Shop.parseProduct(html, "https://shop.example.org/kave")
        assertEquals("Kávé 500 g", p.name)
        assertEquals(3490.0, p.price!!, 0.001)
        assertEquals("HUF", p.currency)
        assertEquals("Open Graph", p.source)
        assertEquals("Finom kávé", p.description)
        assertEquals(false, p.storeKnown)
        // ha semmi sincs: a megadott név marad
        val q = Shop.parseProduct("<html><body></body></html>", "https://shop.example.org/x", "Kézi név")
        assertEquals("Kézi név", q.name)
        assertNull(q.price)
    }

    @Test fun addItemMergesSameUrlAndKeepsDifferentStores() {
        val p = ProductHit(url = "https://bevasarlas.tesco.hu/groceries/hu-HU/products/123?utm_source=x", name = "Tej", price = 429.0, currency = "HUF", storeId = "tesco", storeName = "Tesco", storeKnown = true)
        val r1 = Shop.addItem(emptyList(), p, 1)
        assertFalse(r1.merged); assertEquals(1, r1.basket.size); assertEquals(1, r1.item.qty)
        // ugyanaz az URL (utm nélkül is) → mennyiség növelése
        val r2 = Shop.addItem(r1.basket, p.copy(url = "https://bevasarlas.tesco.hu/groceries/hu-HU/products/123"), 2)
        assertTrue(r2.merged); assertEquals(1, r2.basket.size); assertEquals(3, r2.basket[0].qty)
        // másik áruház ugyanazzal az URL-lel nem olvad össze
        val r3 = Shop.addItem(r2.basket, p.copy(storeId = "auchan", storeName = "Auchan"), 1)
        assertFalse(r3.merged); assertEquals(2, r3.basket.size)
        assertEquals("tesco", r3.basket[0].storeId)
    }

    @Test fun updateQtyAndRemove() {
        val basket = listOf(
            item("b1", "Tej", 429.0, "tesco", "Tesco"),
            item("b2", "Kenyér", 599.0, "auchan", "Auchan")
        )
        val up = Shop.updateQty(basket, "b1", 4)
        assertEquals(4, up.basket.first { it.id == "b1" }.qty)
        // 0 vagy negatív → törlés
        val zero = Shop.updateQty(basket, "b1", 0)
        assertTrue(zero.removed); assertEquals(1, zero.basket.size); assertNull(zero.basket.firstOrNull { it.id == "b1" })
        // névrészlet alapján is megtalálja
        val byName = Shop.updateQty(basket, "kenyér", 2)
        assertEquals(2, byName.item!!.qty)
        val rm = Shop.removeItem(basket, "b2")
        assertTrue(rm.removed); assertEquals(listOf("b1"), rm.basket.map { it.id })
        assertTrue(Shop.updateQty(basket, "nincs ilyen", 2).error.isNotEmpty())
        assertTrue(Shop.removeItem(basket, "nincs ilyen").error.isNotEmpty())
    }

    @Test fun summarizeGroupsByStoreWithShipping() {
        val basket = listOf(
            item("b1", "Tej", 500.0, "tesco", "Tesco", qty = 2),
            item("b2", "Kenyér", 800.0, "tesco", "Tesco", qty = 1),
            item("b3", "Csoki", 1200.0, "shop.example.org", "shop.example.org", qty = 1)
        )
        val s = Shop.summarize(basket)
        assertEquals(2, s.storeCount); assertEquals(4, s.itemCount)
        assertEquals(listOf("tesco", "shop.example.org"), s.groups.map { it.storeId })
        val t = s.groups[0]
        assertEquals(1800.0, t.subtotal, 0.001)
        assertTrue(t.shippingKnown); assertEquals(1990.0, t.shipping!!, 0.001); assertFalse(t.shippingFree)
        assertEquals(3790.0, t.total, 0.001)
        assertEquals(3, t.count)
        assertEquals(2, t.items.first().qty); assertEquals(1000.0, t.items.first().lineTotal!!, 0.001)
        // ismeretlen áruház: a szállítás nem ismert, a végösszeg csak a termékek
        val u = s.groups[1]
        assertFalse(u.shippingKnown); assertNull(u.shipping); assertEquals(1200.0, u.total, 0.001)
        assertFalse(u.shippingText.isEmpty())
        assertFalse(s.mixedCurrency)
        assertEquals("HUF", s.currency)
        assertEquals(4990.0, s.grandTotal!!, 0.001)
        assertEquals(1, s.totals.size)
    }

    @Test fun summarizeFreeShippingAboveThreshold() {
        val basket = listOf(item("b1", "Nagy tétel", 15000.0, "tesco", "Tesco", qty = 1))
        val g = Shop.summarize(basket).groups[0]
        assertTrue(g.shippingFree); assertTrue(g.shippingKnown); assertEquals(0.0, g.shipping!!, 0.001)
        assertEquals(15000.0, g.total, 0.001)
        assertTrue(g.shippingText.contains("ingyenes"))
    }

    @Test fun summarizeMixedCurrencyAndUnknownPrice() {
        val basket = listOf(
            item("b1", "Tej", 500.0, "tesco", "Tesco", currency = "HUF"),
            item("b2", "Könyv", 9.99, "shop.example.de", "shop.example.de", currency = "EUR"),
            item("b3", "Ajándék", null, "shop.example.de", "shop.example.de", currency = "EUR")
        )
        val s = Shop.summarize(basket)
        assertTrue(s.mixedCurrency)
        assertNull(s.grandTotal)
        assertEquals("", s.currency)
        assertEquals(listOf("HUF", "EUR"), s.totals.map { it.currency })
        // az ismeretlen árú tétel 0-val számol, de jelzi, hogy hiányos
        assertTrue(s.groups[1].unknownPrice)
        assertEquals(9.99, s.groups[1].subtotal, 0.001)
    }

    @Test fun basketCardJsonRoundtrip() {
        val s = Shop.summarize(listOf(item("b1", "Tej", 500.0, "tesco", "Tesco", qty = 2)))
        val json = Shop.basketCardJson(s)
        assertTrue(json.contains("\"storeName\":\"Tesco\""))
        assertTrue(json.contains("\"itemCount\":2"))
        assertTrue(Shop.formatBasketText(s).contains("Tesco"))
        assertTrue(Shop.formatBasketText(s, withUrls = false).isNotEmpty())
    }

    @Test fun cardHelpers() {
        assertEquals("•••• •••• •••• 4242", Shop.maskCardNumber("4242 4242 4242 4242"))
        assertEquals("•••• •••• •••• 1111", Shop.maskCardNumber("4111-1111-1111-1111"))
        assertEquals("", Shop.maskCardNumber("nincs szám"))
        assertEquals("Visa", Shop.brandOfCard("4242 4242 4242 4242"))
        assertEquals("Mastercard", Shop.brandOfCard("5555 5555 5555 4444"))
        assertTrue(Shop.luhnOk("4242 4242 4242 4242"))
        assertFalse(Shop.luhnOk("4242 4242 4242 4241"))
        assertFalse(Shop.luhnOk(""))
    }

    @Test fun prepareCheckoutValuesFormats() {
        val addr = mapOf("fullName" to "Teszt Elek", "postalCode" to "1051", "city" to "Budapest", "street" to "Fő utca 1.", "phone" to "+36 30 123 4567", "email" to "teszt@example.com", "note" to "")
        val card = mapOf("cardNumber" to "4242-4242-4242-4242", "cardName" to "TESZT ELEK", "expiry" to "12/2028", "cvc" to "123")
        val v = Shop.prepareCheckoutValues(addr, card)
        assertEquals("Teszt Elek", v["fullName"])
        assertEquals("4242 4242 4242 4242", v["cardNumber"])
        assertEquals("TESZT ELEK", v["cardName"])
        assertEquals("12/28", v["expiry"])
        assertEquals("123", v["cvc"])
        assertEquals("Budapest", v["city"])
        // az üres megjegyzés nem kerül bele
        assertFalse(v.containsKey("note"))
        // más lejárat-formák
        assertEquals("07/27", Shop.prepareCheckoutValues(emptyMap(), mapOf("expiry" to "7/27"))["expiry"])
        assertEquals("03/29", Shop.prepareCheckoutValues(emptyMap(), mapOf("expiry" to "2029-03"))["expiry"])
        assertEquals("11/26", Shop.prepareCheckoutValues(emptyMap(), mapOf("expiry" to "1126"))["expiry"])
        // rövid kártyaszám nem csoportosítva, csak a számjegyek
        assertEquals("123456789012", Shop.prepareCheckoutValues(emptyMap(), mapOf("cardNumber" to "1234 5678 9012"))["cardNumber"])
        assertTrue(Shop.prepareCheckoutValues(emptyMap(), emptyMap()).isEmpty())
    }

    @Test fun checkoutFillScriptNeverSubmits() {
        val v = Shop.prepareCheckoutValues(mapOf("fullName" to "Teszt Elek", "city" to "Budapest"), mapOf("cardNumber" to "4242424242424242", "expiry" to "12/28", "cvc" to "123"))
        val js = Shop.checkoutFillScript(v)
        assertTrue(js.contains("4242 4242 4242 4242"))
        assertTrue(js.contains("Teszt Elek"))
        assertTrue(js.contains("cc-number"))
        // soha nem kattint és nem küld be: a jóváhagyás a felhasználóé
        assertFalse(js.contains(".click("))
        assertFalse(js.contains(".submit("))
        assertFalse(js.contains("requestSubmit"))
        assertFalse(js.contains("submit()"))
        // a szkript egy tömböt ad vissza
        assertTrue(js.contains("return report"))
    }

    @Test fun summarizeCheckoutReport() {
        val r = Shop.summarizeCheckoutReport(listOf("cardNumber: ok", "expiry: ok", "cvc: missing", "phone: missing"))
        assertEquals(listOf("cardNumber", "expiry"), r.filled)
        assertEquals(listOf("cvc", "phone"), r.missing)
        assertTrue(r.ok)
        val empty = Shop.summarizeCheckoutReport(emptyList())
        assertFalse(empty.ok); assertTrue(empty.filled.isEmpty())
    }
}
