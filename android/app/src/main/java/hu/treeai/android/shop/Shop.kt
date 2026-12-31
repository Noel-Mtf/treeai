package hu.treeai.android.shop

import hu.treeai.android.core.AppJson
import hu.treeai.android.model.BasketItem
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.URI
import kotlin.math.abs
import kotlin.math.roundToLong

/**
 * TreeAI – áruház-semleges bevásárlókosár (Android 1.0.1).
 *
 * Tiszta logika (hálózat és Android nélkül tesztelhető): ismert áruház-adaptálók, termékadat-kinyerés
 * (JSON-LD Product, microdata, Open Graph, gyakori ár-selectorok), találatlista-olvasás, kosár-modell
 * és összesítés (áruház szerinti csoportok, kiszállítás, végösszeg), valamint a checkout-űrlap óvatos
 * kitöltő szkriptje (soha nem kattint a Megrendelés gombra).
 *
 * Az árak és a kiszállítási díjak az áruházak oldaláról, illetve becslésből származnak; a végleges
 * összeget mindig az áruház kosár-oldala mutatja.
 */
@Serializable
data class Store(
    val id: String,
    val name: String,
    val domains: List<String>,
    val currency: String,
    val search: String = "",
    val cart: String = "",
    val shippingFlat: Double? = null,
    val shippingFreeAbove: Double = 0.0
)

/** Az URL alapján azonosított áruház: ismert adaptáló vagy általános, domain szerinti csoport. */
@Serializable
data class StoreRef(
    val id: String,
    val name: String,
    val domain: String = "",
    val known: Boolean = false,
    val currency: String = "",
    val shippingFlat: Double? = null,
    val shippingFreeAbove: Double = 0.0
)

@Serializable
data class PriceHit(val price: Double, val currency: String = "")

@Serializable
data class ProductHit(
    val url: String = "",
    val name: String = "",
    val brand: String = "",
    val price: Double? = null,
    val currency: String = "",
    val image: String = "",
    val description: String = "",
    val inStock: Boolean? = null,
    val source: String = "",
    val storeId: String = "web:unknown",
    val storeName: String = "Ismeretlen áruház",
    val storeDomain: String = "",
    val storeKnown: Boolean = false
)

@Serializable
data class BasketLine(
    val id: String,
    val name: String,
    val brand: String = "",
    val url: String = "",
    val image: String = "",
    val qty: Int = 1,
    val price: Double? = null,
    val currency: String = "HUF",
    val lineTotal: Double? = null
)

@Serializable
data class BasketGroup(
    val storeId: String,
    val storeName: String,
    val storeDomain: String = "",
    val known: Boolean = false,
    val items: List<BasketLine> = emptyList(),
    val count: Int = 0,
    val currency: String = "HUF",
    val mixed: Boolean = false,
    val subtotal: Double = 0.0,
    val unknownPrice: Boolean = false,
    val shipping: Double? = null,
    val shippingFree: Boolean = false,
    val shippingKnown: Boolean = false,
    val shippingText: String = "",
    val total: Double = 0.0
)

@Serializable
data class CurrencyTotal(val currency: String, val total: Double)

@Serializable
data class BasketSummary(
    val groups: List<BasketGroup> = emptyList(),
    val totals: List<CurrencyTotal> = emptyList(),
    val itemCount: Int = 0,
    val storeCount: Int = 0,
    val currency: String = "",
    val grandTotal: Double? = null,
    val mixedCurrency: Boolean = false
)

data class AddResult(val basket: List<BasketItem>, val item: BasketItem, val merged: Boolean)

data class UpdateResult(val basket: List<BasketItem>, val item: BasketItem? = null, val removed: Boolean = false, val error: String = "")

@Serializable
data class CheckoutRule(val key: String, val src: String, val ac: String, val re: String)

data class CheckoutReport(val filled: List<String>, val missing: List<String>) {
    val ok: Boolean get() = filled.isNotEmpty()
}

object Shop {

    /* ------------------------------- áruházak ------------------------------- */
    /* A kereső- és kosár-címek az áruházak nyilvános oldalai; ha egy áruház felépítése változik,
       az általános út (webkeresés + termékoldal-elemzés) akkor is működik. A szállítási díjak becslések. */
    val STORES: List<Store> = listOf(
        Store("tesco", "Tesco", listOf("tesco.hu"), "HUF", "https://bevasarlas.tesco.hu/groceries/hu-HU/search?query={q}", "https://bevasarlas.tesco.hu/groceries/hu-HU/cart", 1990.0, 15000.0),
        Store("auchan", "Auchan", listOf("auchan.hu"), "HUF", "https://www.auchan.hu/kereses?q={q}", "https://www.auchan.hu/kosar", 1490.0, 20000.0),
        Store("interspar", "Interspar", listOf("interspar.hu"), "HUF", "https://www.interspar.hu/kereses?q={q}", "https://www.interspar.hu/kosar", 1990.0, 20000.0),
        Store("spar", "Spar", listOf("spar.hu"), "HUF", "https://www.spar.hu/kereses?q={q}", "https://www.spar.hu/kosar", 1990.0, 20000.0),
        Store("penny", "Penny", listOf("penny.hu"), "HUF", "https://www.penny.hu/kereses?q={q}", "https://www.penny.hu/kosar", 1490.0, 15000.0),
        Store("lidl", "Lidl", listOf("lidl.hu"), "HUF", "https://www.lidl.hu/q/search?q={q}", "https://www.lidl.hu/m/cart", 1990.0, 25000.0),
        Store("aldi", "Aldi", listOf("aldi.hu"), "HUF", "https://www.aldi.hu/kereses?q={q}", "https://www.aldi.hu/kosar", 1990.0, 20000.0),
        Store("rossmann", "Rossmann", listOf("rossmann.hu"), "HUF", "https://www.rossmann.hu/kereses?q={q}", "https://www.rossmann.hu/kosar", 1590.0, 15000.0),
        Store("dm", "DM", listOf("dm.hu"), "HUF", "https://www.dm.hu/kereses?q={q}", "https://www.dm.hu/kosar", 1590.0, 15000.0),
        Store("mediamarkt", "MediaMarkt", listOf("mediamarkt.hu"), "HUF", "https://www.mediamarkt.hu/hu/search.html?query={q}", "https://www.mediamarkt.hu/hu/cart", 2990.0, 25000.0),
        Store("alza", "Alza", listOf("alza.hu"), "HUF", "https://www.alza.hu/search.htm?exps={q}", "https://www.alza.hu/order.htm", 1490.0, 20000.0),
        Store("emag", "eMAG", listOf("emag.hu"), "HUF", "https://www.emag.hu/search/{q}", "https://www.emag.hu/cart", 1490.0, 20000.0),
        Store("ikea", "IKEA", listOf("ikea.hu", "ikea.com"), "HUF", "https://www.ikea.com/hu/hu/search/?q={q}", "https://www.ikea.com/hu/hu/shoppingcart/", 2990.0, 0.0)
    )

    fun storeById(id: String): Store? = STORES.firstOrNull { it.id == id }

    fun storeByName(name: String): Store? {
        val q = name.trim().lowercase()
        if (q.isEmpty()) return null
        return STORES.firstOrNull { it.id == q || it.name.lowercase() == q }
            ?: STORES.firstOrNull { q.contains(it.name.lowercase()) || it.domains.any { d -> q.contains(d) } }
    }

    fun hostOf(url: String): String {
        return try {
            val h = URI(url.trim()).host?.lowercase() ?: return ""
            h.removePrefix("www.")
        } catch (_: Exception) { "" }
    }

    /** Az URL alapján az áruház (ismert adaptáló) vagy általános, domain szerinti csoport. */
    fun storeForUrl(url: String): StoreRef {
        val host = hostOf(url)
        if (host.isEmpty()) return StoreRef("web:unknown", "Ismeretlen áruház")
        // A hosszabb domain előbb: interspar.hu nem eshet a spar.hu alá.
        val sorted = STORES.sortedByDescending { s -> s.domains.maxOf { it.length } }
        val hit = sorted.firstOrNull { s -> s.domains.any { d -> host == d || host.endsWith(".$d") } }
        if (hit != null) return StoreRef(hit.id, hit.name, host, true, hit.currency, hit.shippingFlat, hit.shippingFreeAbove)
        return StoreRef("web:$host", host, host, false)
    }

    /** A felhasználó/ügynök által megadott áruházkifejezés feloldása. Üres vagy „mind” → az összes ismert áruház. */
    fun resolveStores(arg: String): List<Store> {
        val q = arg.trim()
        if (q.isEmpty() || Regex("^(mind|mindegyik|all|auto|automatikus|barmelyik|bármelyik)$", RegexOption.IGNORE_CASE).matches(q)) return STORES
        val out = mutableListOf<Store>()
        for (p in q.split(',', ';').map { it.trim() }.filter { it.isNotEmpty() }) {
            val s = storeByName(p)
            if (s != null && !out.contains(s)) out.add(s)
        }
        return out
    }

    fun knownStoreList(): String = STORES.joinToString(", ") { "${it.name} (${it.id})" }

    fun searchUrlFor(store: Store?, query: String): String {
        if (store == null || store.search.isEmpty()) return ""
        return store.search.replace("{q}", enc(query.trim()))
    }

    fun enc(s: String): String = try { java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20") } catch (_: Exception) { s }

    /* --------------------------- szöveg-segédek ----------------------------- */

    private val ENTITIES = mapOf(
        "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ",
        "aacute" to "á", "eacute" to "é", "iacute" to "í", "oacute" to "ó", "uacute" to "ú",
        "ouml" to "ö", "uuml" to "ü", "odblac" to "ő", "udblac" to "ű", "Aacute" to "Á", "Eacute" to "É",
        "Iacute" to "Í", "Oacute" to "Ó", "Uacute" to "Ú", "Ouml" to "Ö", "Uuml" to "Ü", "Ő" to "Ő", "Ű" to "Ű",
        "euro" to "€", "pound" to "£", "copy" to "©", "ndash" to "–", "mdash" to "—", "hellip" to "…"
    )

    fun decodeEntities(s: String): String {
        if (!s.contains('&')) return s
        var out = s
        out = Regex("&#x([0-9a-fA-F]{1,6});").replace(out) { m ->
            val cp = m.groupValues[1].toIntOrNull(16)
            if (cp != null && cp > 0) String(Character.toChars(cp)) else m.value
        }
        out = Regex("&#(\\d{1,7});").replace(out) { m ->
            val cp = m.groupValues[1].toIntOrNull()
            if (cp != null && cp > 0) String(Character.toChars(cp)) else m.value
        }
        out = Regex("&([a-zA-Z]+);").replace(out) { m -> ENTITIES[m.groupValues[1]] ?: m.value }
        return out
    }

    fun stripTags(html: String): String =
        Regex("<script[\\s\\S]*?</script>", RegexOption.IGNORE_CASE).replace(html, " ")
            .let { Regex("<style[\\s\\S]*?</style>", RegexOption.IGNORE_CASE).replace(it, " ") }
            .let { Regex("<[^>]+>").replace(it, " ") }

    fun cleanText(s: String): String = decodeEntities(stripTags(s)).replace(Regex("\\s+"), " ").trim()

    /** Egy nyitótag attribútumai (kisbetűs kulcsokkal). */
    fun parseAttrs(tag: String): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        val re = Regex("([a-zA-Z_:][-a-zA-Z0-9_:.]*)\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s\"'>]+))")
        for (m in re.findAll(tag)) {
            val g = m.groupValues
            out[g[1].lowercase()] = when {
                g[3].isNotEmpty() -> g[3]
                g[4].isNotEmpty() -> g[4]
                else -> g[5]
            }
        }
        return out
    }

    /* ------------------------------ ár-olvasás ------------------------------ */

    private val CURRENCY_WORDS = listOf(
        "HUF" to Regex("(?:^|[^a-z])(?:huf|ft)\\b|forint", RegexOption.IGNORE_CASE),
        "EUR" to Regex("€|\\beur\\b|euró", RegexOption.IGNORE_CASE),
        "USD" to Regex("\\$|\\busd\\b|dollár", RegexOption.IGNORE_CASE),
        "GBP" to Regex("£|\\bgbp\\b", RegexOption.IGNORE_CASE),
        "PLN" to Regex("zł|\\bpln\\b", RegexOption.IGNORE_CASE),
        "CZK" to Regex("kč|\\bczk\\b", RegexOption.IGNORE_CASE),
        "RON" to Regex("\\bron\\b|\\blei\\b", RegexOption.IGNORE_CASE)
    )

    fun detectCurrency(text: String): String {
        for ((code, re) in CURRENCY_WORDS) if (re.containsMatchIn(text)) return code
        return ""
    }

    /** „1 299 Ft”, „1.299,00 Ft”, „12,99 €”, „€12.99”, „1,299.00” → szám. */
    fun normalizeNumber(raw: String): Double? {
        var s = raw.replace(Regex("[\\s\\u00a0'’]"), "").replace(Regex(",-$"), "")
        if (s.isEmpty()) return null
        val hasDot = s.contains('.'); val hasComma = s.contains(',')
        if (hasDot && hasComma) {
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(".", "").replace(',', '.')
            else s = s.replace(",", "")
        } else if (hasComma) {
            val parts = s.split(',')
            if (parts.size > 2 || (parts[parts.size - 1].length == 3 && parts[0].length <= 3)) s = s.replace(",", "")
            else s = s.replace(',', '.')
        } else if (hasDot) {
            val parts = s.split('.')
            if (parts.size > 2 || (parts[parts.size - 1].length == 3 && parts[0].length <= 3)) s = s.replace(".", "")
        }
        return s.toDoubleOrNull()
    }

    private const val NUM = "(\\d[\\d\\s.,'’]*\\d|\\d)"
    private const val CUR = "(?:Ft\\b|HUF\\b|€|EUR\\b|\\$|USD\\b|£|GBP\\b|zł|PLN\\b|Kč|CZK\\b|lei\\b|RON\\b)"

    /** Ár kiolvasása szövegből. Először pénznemhez kötött számot keres („1 299 Ft”, „€ 12,99”),
     *  aztán (ha loose) bármely számot, ami árra utal. */
    fun parsePrice(text: String, loose: Boolean = false): PriceHit? {
        val t = text.replace('\u00a0', ' ')
        val patterns = listOf(
            Regex("$NUM\\s*(?:,-)?\\s*$CUR", RegexOption.IGNORE_CASE),
            Regex("$CUR\\s*$NUM", RegexOption.IGNORE_CASE)
        )
        for (re in patterns) {
            val m = re.find(t) ?: continue
            val n = normalizeNumber(m.groupValues[1]) ?: continue
            return PriceHit(n, detectCurrency(m.value))
        }
        if (!loose) return null
        val m = Regex(NUM).find(t) ?: return null
        val n = normalizeNumber(m.groupValues[1]) ?: return null
        return PriceHit(n, detectCurrency(t))
    }

    fun round2(n: Double): Double = (n * 100.0).roundToLong() / 100.0

    fun formatMoney(n: Double?, currency: String): String {
        if (n == null || n.isNaN() || n.isInfinite()) return "–"
        val cur = currency.uppercase()
        val hasFrac = abs(n - Math.round(n)) > 0.004
        val dec = if (hasFrac) 2 else 0
        val neg = n < 0
        val absN = abs(n)
        val intPart = absN.toLong().toString()
        val grouped = intPart.reversed().chunked(3).joinToString(" ").reversed()
        val frac = if (dec == 2) "," + ((absN * 100).roundToLong() % 100).toString().padStart(2, '0') else ""
        val num = (if (neg) "-" else "") + grouped + frac
        return when (cur) {
            "HUF" -> "$num Ft"
            "EUR" -> "$num €"
            "USD" -> "\$$num"
            "GBP" -> "£$num"
            "" -> num
            else -> "$num $cur"
        }
    }

    /* --------------------------- JSON-LD és termék --------------------------- */

    private val LENIENT = Json { isLenient = true; ignoreUnknownKeys = true }

    fun extractJsonLd(html: String): List<String> {
        val out = mutableListOf<String>()
        val re = Regex("<script[^>]+type\\s*=\\s*[\"']application/ld\\+json[\"'][^>]*>([\\s\\S]*?)</script>", RegexOption.IGNORE_CASE)
        for (m in re.findAll(html)) {
            val raw = m.groupValues[1].trim().removePrefix("<![CDATA[").removeSuffix("]]>").trim()
            if (raw.isNotEmpty()) out.add(raw)
        }
        return out
    }

    private fun typeOf(o: JsonObject): String {
        val t = o["@type"] ?: return ""
        return when (t) {
            is JsonArray -> t.joinToString(" ") { (it as? JsonPrimitive)?.content ?: "" }
            is JsonPrimitive -> t.content
            else -> ""
        }
    }

    private fun findProductNode(el: JsonElement?, depth: Int = 0): JsonObject? {
        if (el == null || depth > 8) return null
        when (el) {
            is JsonObject -> {
                val t = typeOf(el)
                if (t.contains("Product", ignoreCase = true)) return el
                for ((k, v) in el) {
                    if (k == "@context") continue
                    val hit = findProductNode(v, depth + 1)
                    if (hit != null) return hit
                }
            }
            is JsonArray -> for (v in el) { val hit = findProductNode(v, depth + 1); if (hit != null) return hit }
            else -> {}
        }
        return null
    }

    private fun prim(o: JsonObject, key: String): String {
        val v = o[key] ?: return ""
        return when (v) {
            is JsonPrimitive -> v.content
            is JsonArray -> (v.firstOrNull() as? JsonPrimitive)?.content ?: ""
            else -> ""
        }
    }

    private fun parseOffer(p: JsonObject): Triple<Double?, String, Boolean?> {
        val offers = p["offers"] ?: return Triple(null, "", null)
        val list: List<JsonObject> = when (offers) {
            is JsonArray -> offers.mapNotNull { it as? JsonObject }
            is JsonObject -> listOf(offers)
            else -> emptyList()
        }
        var price: Double? = null; var currency = ""; var stock: Boolean? = null
        for (o in list) {
            val nested = (o["offers"] as? JsonObject)?.let { listOf(it) } ?: emptyList()
            for (x in listOf(o) + nested) {
                if (price == null) {
                    val raw = prim(x, "price").ifEmpty { prim(x, "lowPrice") }
                    if (raw.isNotEmpty()) price = normalizeNumber(raw) ?: raw.toDoubleOrNull()
                }
                if (currency.isEmpty()) currency = prim(x, "priceCurrency").uppercase()
                val av = prim(x, "availability")
                if (stock == null && av.isNotEmpty()) stock = when {
                    av.contains("InStock", true) -> true
                    av.contains("OutOfStock", true) || av.contains("SoldOut", true) -> false
                    else -> null
                }
            }
        }
        return Triple(price, currency, stock)
    }

    /** Termékadat kinyerése egy termékoldal HTML-jéből. A `source` jelzi, melyik módszer találta az árat. */
    fun parseProduct(html: String, url: String, fallbackName: String = ""): ProductHit {
        val ref = storeForUrl(url)
        var name = ""; var brand = ""; var price: Double? = null; var currency = ""
        var image = ""; var desc = ""; var stock: Boolean? = null; var source = ""

        // 1) JSON-LD Product
        for (raw in extractJsonLd(html)) {
            val node = try { findProductNode(LENIENT.parseToJsonElement(raw)) } catch (_: Exception) { null } ?: continue
            if (name.isEmpty()) name = prim(node, "name")
            if (brand.isEmpty()) {
                val b = node["brand"]
                brand = when (b) {
                    is JsonObject -> prim(b, "name")
                    is JsonPrimitive -> b.content
                    else -> ""
                }
            }
            if (image.isEmpty()) {
                val im = node["image"]
                image = when (im) {
                    is JsonPrimitive -> im.content
                    is JsonArray -> (im.firstOrNull() as? JsonPrimitive)?.content ?: ""
                    is JsonObject -> prim(im, "url")
                    else -> ""
                }
            }
            if (desc.isEmpty()) desc = prim(node, "description")
            val (p, c, s) = parseOffer(node)
            if (price == null && p != null) { price = p; currency = c; source = "JSON-LD"; if (stock == null) stock = s }
            if (name.isNotEmpty() && price != null) break
        }

        // 2) microdata
        if (price == null) {
            val mp = Regex("itemprop\\s*=\\s*[\"']price[\"'][^>]*content\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)
                ?: Regex("content\\s*=\\s*[\"']([^\"']+)[\"'][^>]*itemprop\\s*=\\s*[\"']price[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)
            val n = mp?.let { normalizeNumber(it) }
            if (n != null) {
                price = n; source = "microdata"
                currency = Regex("itemprop\\s*=\\s*[\"']priceCurrency[\"'][^>]*content\\s*=\\s*[\"']([A-Za-z]{3})[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)?.uppercase() ?: ""
            }
        }

        // 3) Open Graph
        if (price == null) {
            val og = Regex("<meta[^>]+(?:property|name)\\s*=\\s*[\"'](?:og:price:amount|product:price:amount|product:sale_price:amount)[\"'][^>]*content\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)
            val n = og?.let { normalizeNumber(it) }
            if (n != null) {
                price = n; source = "Open Graph"
                currency = Regex("<meta[^>]+(?:property|name)\\s*=\\s*[\"'](?:og:price:currency|product:price:currency)[\"'][^>]*content\\s*=\\s*[\"']([A-Za-z]{3})[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)?.uppercase() ?: ""
            }
        }

        // 4) gyakori ár-selectorok
        if (price == null) {
            val sel = Regex("<[a-zA-Z][^>]*(?:class|id|data-testid|data-price)\\s*=\\s*[\"'][^\"']*(?:price|ar|ár|price-value|product-price|sale-price)[^\"']*[\"'][^>]*>([\\s\\S]{0,200}?)</", RegexOption.IGNORE_CASE)
            for (m in sel.findAll(html).take(40)) {
                val hit = parsePrice(cleanText(m.groupValues[1]), loose = false) ?: parsePrice(cleanText(m.groupValues[0].take(400)), loose = false) ?: continue
                price = hit.price; currency = hit.currency; source = "selector"; break
            }
        }
        if (currency.isEmpty()) currency = ref.currency.ifEmpty { detectCurrency(html.take(200_000)) }

        // név, kép, leírás
        if (name.isEmpty()) {
            name = Regex("<h1[^>]*>([\\s\\S]*?)</h1>", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)?.let { cleanText(it) } ?: ""
        }
        if (name.isEmpty()) {
            name = Regex("<title[^>]*>([\\s\\S]*?)</title>", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)?.let { cleanText(it) } ?: ""
            name = name.split("|").firstOrNull()?.trim() ?: name
        }
        if (name.isEmpty()) name = fallbackName
        if (image.isEmpty()) {
            image = Regex("<meta[^>]+(?:property|name)\\s*=\\s*[\"']og:image[\"'][^>]*content\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1) ?: ""
        }
        if (desc.isEmpty()) {
            desc = Regex("<meta[^>]+(?:property|name)\\s*=\\s*[\"'](?:og:description|description)[\"'][^>]*content\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)?.let { cleanText(it) } ?: ""
        }
        if (stock == null) {
            val low = html.lowercase()
            stock = when {
                low.contains("nincs készleten") || low.contains("out of stock") || low.contains("elfogyott") -> false
                low.contains("készleten") || low.contains("in stock") || low.contains("raklapon") -> true
                else -> null
            }
        }
        if (brand.isEmpty()) {
            brand = Regex("<meta[^>]+(?:property|name)\\s*=\\s*[\"']product:brand[\"'][^>]*content\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1) ?: ""
        }
        return ProductHit(
            url = url, name = name.take(240), brand = brand.take(120), price = price,
            currency = currency.ifEmpty { "HUF" }, image = image, description = desc.take(600), inStock = stock,
            source = source.ifEmpty { "nincs" }, storeId = ref.id, storeName = ref.name, storeDomain = ref.domain, storeKnown = ref.known
        )
    }

    /* --------------------------- találatlista-olvasás ------------------------ */

    private fun resolveUrl(base: String, href: String): String {
        if (href.isBlank() || href.startsWith("javascript:") || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return ""
        return try { URI(base).resolve(href.trim()).toString() } catch (_: Exception) { if (href.startsWith("http")) href else "" }
    }

    /** Találati lista olvasása egy áruház keresőoldaláról: link + ár közelsége alapján. */
    fun parseSearchResults(html: String, baseUrl: String, limit: Int = 12): List<ProductHit> {
        val out = LinkedHashMap<String, ProductHit>()
        val re = Regex("<a\\b([^>]*)>([\\s\\S]*?)</a>", RegexOption.IGNORE_CASE)
        for (m in re.findAll(html)) {
            if (out.size >= limit) break
            val attrs = parseAttrs(m.groupValues[1])
            val href = attrs["href"] ?: continue
            val url = resolveUrl(baseUrl, href)
            if (url.isEmpty() || !url.startsWith("http")) continue
            val key = urlKey(url)
            if (out.containsKey(key)) continue
            val inner = cleanText(m.groupValues[2])
            val titleAttr = decodeEntities(attrs["title"] ?: attrs["aria-label"] ?: "").trim()
            var name = titleAttr.ifEmpty { inner }
            // Az anchor szövege néha az árat is tartalmazza: vágjuk le az ártól.
            val priceIn = parsePrice(inner, loose = false)
            if (priceIn != null) {
                val idx = inner.indexOfFirst { it.isDigit() }
                if (idx > 2) name = inner.substring(0, idx).trim().trimEnd('-', '–', '|', ',')
            }
            var priceHit = priceIn
            var window = ""
            if (priceHit == null) {
                val start = m.range.last + 1
                val end = minOf(html.length, start + 500)
                window = html.substring(start, end)
                priceHit = parsePrice(cleanText(window), loose = false)
            }
            val nameOk = name.length in 3..220 && name.any { it.isLetter() } && !Regex("^(kosár|kosar|tovább|tovabb|megnézem|megnezem|részletek|reszletek)$", RegexOption.IGNORE_CASE).matches(name)
            if (!nameOk) continue
            // Csak termékszerű link: van ára, vagy a címében/útvonalában termékre utaló jel van.
            val looksProduct = priceHit != null || Regex("(/p/|/product|/termek|/termék|/tp/|-p-|\\.html)", RegexOption.IGNORE_CASE).containsMatchIn(url)
            if (!looksProduct) continue
            val ref = storeForUrl(url)
            var img = Regex("<img[^>]+(?:src|data-src)\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(m.groupValues[2])?.groupValues?.get(1) ?: ""
            img = resolveUrl(baseUrl, img)
            out[key] = ProductHit(
                url = url, name = name.take(200), price = priceHit?.price,
                currency = (priceHit?.currency?.ifEmpty { null } ?: ref.currency.ifEmpty { "HUF" }),
                image = img, source = if (priceHit != null) "találati lista" else "link",
                storeId = ref.id, storeName = ref.name, storeDomain = ref.domain, storeKnown = ref.known
            )
        }
        return out.values.toList()
    }

    /* ------------------------------- kosár --------------------------------- */

    fun urlKey(url: String): String {
        val u = url.trim()
        if (u.isEmpty()) return ""
        return try {
            val uri = URI(u)
            val host = (uri.host ?: "").lowercase().removePrefix("www.")
            val path = (uri.path ?: "").trimEnd('/').lowercase()
            val query = uri.query.orEmpty().split('&').filter { it.isNotEmpty() && !Regex("^(utm_|gclid|fbclid|ref=|_ga)", RegexOption.IGNORE_CASE).containsMatchIn(it) }.sorted().joinToString("&")
            host + path + (if (query.isNotEmpty()) "?$query" else "")
        } catch (_: Exception) { u.lowercase() }
    }

    fun productToItem(p: ProductHit, qty: Int = 1, now: Long = System.currentTimeMillis()): BasketItem = BasketItem(
        id = hu.treeai.android.core.newId("b"),
        url = p.url, name = p.name.ifEmpty { "Termék" }, brand = p.brand, price = p.price,
        currency = p.currency.ifEmpty { "HUF" }, qty = qty.coerceAtLeast(1), image = p.image,
        storeId = p.storeId, storeName = p.storeName, storeDomain = p.storeDomain, storeKnown = p.storeKnown,
        inStock = p.inStock, source = p.source, addedAt = now
    )

    /** Tétel hozzáadása; ugyanaz az URL (és áruház) → mennyiség növelése. */
    fun addItem(basket: List<BasketItem>, product: ProductHit, qty: Int = 1): AddResult {
        val item = productToItem(product, qty)
        val key = urlKey(item.url)
        val idx = if (key.isEmpty()) -1 else basket.indexOfFirst { urlKey(it.url) == key && it.storeId == item.storeId }
        if (idx >= 0) {
            val old = basket[idx]
            val merged = old.copy(
                qty = old.qty + item.qty,
                price = item.price ?: old.price,
                name = item.name.ifEmpty { old.name },
                brand = old.brand.ifEmpty { item.brand },
                image = old.image.ifEmpty { item.image }
            )
            val list = basket.toMutableList(); list[idx] = merged
            return AddResult(list, merged, true)
        }
        return AddResult(basket + item, item, false)
    }

    /** Tétel keresése azonosító, URL vagy névrészlet alapján. */
    fun findItem(basket: List<BasketItem>, ref: String): BasketItem? {
        val r = ref.trim()
        if (r.isEmpty()) return null
        return basket.firstOrNull { it.id == r }
            ?: basket.firstOrNull { urlKey(it.url) == urlKey(r) && it.url.isNotEmpty() }
            ?: basket.firstOrNull { it.url.equals(r, ignoreCase = true) }
            ?: basket.firstOrNull { it.name.contains(r, ignoreCase = true) }
    }

    fun updateQty(basket: List<BasketItem>, ref: String, qty: Int): UpdateResult {
        val hit = findItem(basket, ref) ?: return UpdateResult(basket, error = "Nincs ilyen tétel a kosárban: $ref")
        if (qty <= 0) return UpdateResult(basket.filter { x -> x.id != hit.id }, hit, removed = true)
        val list = basket.map { x -> if (x.id == hit.id) x.copy(qty = qty) else x }
        return UpdateResult(list, list.first { x -> x.id == hit.id })
    }

    fun removeItem(basket: List<BasketItem>, ref: String): UpdateResult {
        val hit = findItem(basket, ref) ?: return UpdateResult(basket, error = "Nincs ilyen tétel a kosárban: $ref")
        return UpdateResult(basket.filter { x -> x.id != hit.id }, hit, removed = true)
    }

    /* ------------------------------ összesítés ------------------------------ */

    private fun shippingFor(ref: StoreRef?, subtotal: Double, currency: String): Triple<Boolean, Double?, String> {
        // (ismert, költség, szöveg)
        val st = if (ref != null && ref.known) storeById(ref.id) else null
        if (st == null) return Triple(false, null, "az áruház kosár-oldalán látszik")
        val cur = currency.ifEmpty { st.currency }
        val freeAbove = st.shippingFreeAbove
        val flat = st.shippingFlat
        if (freeAbove > 0 && subtotal >= freeAbove) return Triple(true, 0.0, "ingyenes (${formatMoney(freeAbove, cur)} felett)")
        if (flat == null || flat <= 0.0) return Triple(true, 0.0, "ingyenes")
        val extra = if (freeAbove > 0) ", ${formatMoney(freeAbove, cur)} felett ingyenes" else ""
        return Triple(true, flat, "${formatMoney(flat, cur)} (becsült$extra)")
    }

    fun summarize(basket: List<BasketItem>): BasketSummary {
        val map = LinkedHashMap<String, MutableList<BasketItem>>()
        for (it in basket) {
            val sid = it.storeId.ifEmpty { "web:unknown" }
            map.getOrPut(sid) { mutableListOf() }.add(it)
        }
        val groups = mutableListOf<BasketGroup>()
        for ((sid, list) in map) {
            val first = list.first()
            val st = storeById(sid)
            val ref = if (st != null) StoreRef(st.id, st.name, first.storeDomain, true, st.currency, st.shippingFlat, st.shippingFreeAbove) else StoreRef(sid, first.storeName.ifEmpty { "Ismeretlen áruház" }, first.storeDomain, false)
            val lines = list.map { it ->
                val price = it.price?.let { p -> round2(p) }
                val qty = it.qty.coerceAtLeast(1)
                val currency = it.currency.ifEmpty { st?.currency ?: "HUF" }.uppercase()
                BasketLine(it.id, it.name.ifEmpty { "Termék" }, it.brand, it.url, it.image, qty, price, currency, price?.let { p -> round2(p * qty) })
            }
            val currencies = lines.map { it.currency }.distinct()
            val currency = currencies.first()
            val subtotal = round2(lines.sumOf { it.lineTotal ?: 0.0 })
            val (known, shipCost, shipText) = shippingFor(ref, subtotal, currency)
            val total = round2(subtotal + (shipCost ?: 0.0))
            groups.add(
                BasketGroup(
                    storeId = sid, storeName = ref.name, storeDomain = ref.domain, known = ref.known,
                    items = lines, count = lines.sumOf { it.qty }, currency = currency, mixed = currencies.size > 1,
                    subtotal = subtotal, unknownPrice = lines.any { it.price == null },
                    shipping = shipCost, shippingFree = known && (shipCost ?: 0.0) == 0.0, shippingKnown = known,
                    shippingText = shipText, total = total
                )
            )
        }
        val totalsMap = LinkedHashMap<String, Double>()
        for (g in groups) totalsMap[g.currency] = round2((totalsMap[g.currency] ?: 0.0) + g.total)
        val totals = totalsMap.map { CurrencyTotal(it.key, it.value) }
        val single = totals.size == 1
        return BasketSummary(
            groups = groups, totals = totals, itemCount = groups.sumOf { it.count }, storeCount = groups.size,
            currency = if (single) totals[0].currency else "", grandTotal = if (single) totals[0].total else null,
            mixedCurrency = totals.size > 1
        )
    }

    /** A chatben megjelenő kosár-kártya JSON-je (a ToolTrace.card mezőbe kerül). */
    fun basketCardJson(summary: BasketSummary): String = AppJson.encodeToString(BasketSummary.serializer(), summary)

    fun formatBasketText(summary: BasketSummary, withUrls: Boolean = true): String {
        if (summary.groups.isEmpty()) return "A kosár üres. A basket_add eszközzel tehetsz bele terméket."
        val sb = StringBuilder()
        sb.appendLine("Bevásárlókosár – ${summary.itemCount} tétel, ${summary.storeCount} áruház:")
        for (g in summary.groups) {
            sb.appendLine()
            sb.appendLine("■ ${g.storeName}${if (g.storeDomain.isNotEmpty()) " (${g.storeDomain})" else ""}${if (g.known) "" else " – ismeretlen áruház"}")
            for (l in g.items) {
                val priceTxt = if (l.price == null) "ár az oldalon nem látszik" else formatMoney(l.price, l.currency)
                val line = if (l.price == null) "" else " = ${formatMoney(l.lineTotal, l.currency)}"
                sb.appendLine("  • ${l.name}${if (l.brand.isNotEmpty()) " [${l.brand}]" else ""} – $priceTxt × ${l.qty}$line")
                if (withUrls && l.url.isNotEmpty()) sb.appendLine("    ${l.url}")
            }
            sb.appendLine("  Részösszeg: ${formatMoney(g.subtotal, g.currency)}${if (g.unknownPrice) " (van ismeretlen árú tétel)" else ""}")
            sb.appendLine("  Kiszállítás: ${g.shippingText}")
            sb.appendLine("  Áruház végösszege: ${formatMoney(g.total, g.currency)}")
        }
        sb.appendLine()
        if (summary.mixedCurrency) {
            sb.appendLine("Összesen pénznemenként: " + summary.totals.joinToString(", ") { "${formatMoney(it.total, it.currency)} (${it.currency})" })
        } else {
            sb.appendLine("Összesen: ${formatMoney(summary.grandTotal, summary.currency)} (a becsült kiszállítással együtt)")
        }
        sb.appendLine("A végleges összeget az áruház kosár-oldala mutatja. Fizetés előtt mindig a felhasználó hagyja jóvá!")
        return sb.toString().trimEnd()
    }

    fun formatProduct(p: ProductHit): String {
        val lines = mutableListOf<String>()
        lines.add(p.name.ifEmpty { "Termék" })
        if (p.brand.isNotEmpty()) lines.add("Márka: ${p.brand}")
        lines.add("Ár: " + (if (p.price == null) "az oldalon nem található ár" else formatMoney(p.price, p.currency)))
        if (p.price != null) lines.add("Ár forrása: ${p.source}")
        lines.add("Készlet: " + when (p.inStock) { true -> "készleten"; false -> "nincs készleten"; else -> "ismeretlen" })
        lines.add("Áruház: ${p.storeName}${if (p.storeDomain.isNotEmpty()) " (${p.storeDomain})" else ""}${if (p.storeKnown) "" else " – ismeretlen áruház, általános termékadat-kinyerés"}")
        val st = storeById(p.storeId)
        if (st != null) lines.add("Kiszállítás (becsült): ${formatMoney(st.shippingFlat, p.currency)}${if (st.shippingFreeAbove > 0) ", ${formatMoney(st.shippingFreeAbove, p.currency)} felett ingyenes" else ""}")
        lines.add("URL: ${p.url}")
        if (p.description.isNotEmpty()) lines.add("Leírás: ${p.description}")
        lines.add("A kosárba a basket_add eszközzel teheted (url: ${p.url}).")
        return lines.joinToString("\n")
    }

    fun formatSearchResults(query: String, hits: List<ProductHit>): String {
        if (hits.isEmpty()) return "Nem találtam terméket a(z) „$query” keresésre ezen az áruházon. Próbáld másik áruházzal (shop_search stores: mind), vagy pontosítsd a keresést."
        val sb = StringBuilder("Találatok – „$query” (${hits.size}):\n")
        for ((i, h) in hits.withIndex()) {
            sb.appendLine("${i + 1}. ${h.name} – ${if (h.price == null) "ár nem látszik" else formatMoney(h.price, h.currency)}${if (h.storeDomain.isNotEmpty()) " · ${h.storeDomain}" else ""}")
            sb.appendLine("   ${h.url}")
        }
        sb.append("A termék kosárba tételéhez előbb shop_product (url), majd basket_add (url, qty).")
        return sb.toString()
    }

    /* --------------------- checkout-űrlap kitöltő szkript -------------------- */
    /* Óvatos, általános heurisztika: az űrlapmezőket autocomplete / name / id / placeholder alapján
       ismeri fel. Semmilyen gombot nem kattint meg, és nem küld be semmit. */
    val CHECKOUT_RULES: List<CheckoutRule> = listOf(
        CheckoutRule("cardNumber", "card", "cc-number", "(cc-number|ccnumber|card.?number|cardnumber|kartya.?szam|kartyaszam)"),
        CheckoutRule("cardName", "card", "cc-name", "(cc-name|ccname|cardholder|kartyabirtokos|card.?name|name.?on.?card)"),
        CheckoutRule("expiry", "card", "cc-exp", "(cc-exp|ccmonth|ccyear|expir|lejarat|lejárat|mm.?yy|mm.?ee)"),
        CheckoutRule("cvc", "card", "cc-csc", "(cc-csc|cccsc|\\bcvc\\b|\\bcvv\\b|\\bcsc\\b|biztonsagi.?kod|biztonsági.?kód)"),
        CheckoutRule("fullName", "address", "name", "(full.?name|^name$|^nev$|nev\\b|név|recipient|keresztnev|vezeteknev|first.?name|last.?name|contact.?name|szallitasi.?nev)"),
        CheckoutRule("phone", "address", "tel", "(phone|telefon|mobil|\\btel\\b|cell)"),
        CheckoutRule("email", "address", "email", "(e-?mail)"),
        CheckoutRule("postalCode", "address", "postal-code", "(postal|postcode|\\bzip\\b|iranyitoszam|irsz|ir\\.?sz)"),
        CheckoutRule("city", "address", "address-level2", "(city|town|varos|város|telepules)"),
        CheckoutRule("street", "address", "address-level1", "(street|address|utca|hazszam|házszám|kozter|address-line1)"),
        CheckoutRule("note", "address", "", "(note|comment|megjegyz|instructions|delivery.?info)")
    )

    /** A kitöltendő értékek előkészítése (kártyaszám csoportosítva, lejárat MM/YY). */
    fun prepareCheckoutValues(address: Map<String, String>, card: Map<String, String>): Map<String, String> {
        val values = LinkedHashMap<String, String>()
        for (k in listOf("fullName", "phone", "email", "postalCode", "city", "street", "note")) {
            val v = address[k]?.trim().orEmpty()
            if (v.isNotEmpty()) values[k] = v
        }
        val numberDigits = card["cardNumber"].orEmpty().filter { it.isDigit() }.take(19)
        if (numberDigits.isNotEmpty()) {
            values["cardNumber"] = if (numberDigits.length == 16) numberDigits.chunked(4).joinToString(" ") else numberDigits
        }
        val cardName = card["cardName"]?.trim().orEmpty()
        if (cardName.isNotEmpty()) values["cardName"] = cardName
        val rawExp = card["expiry"]?.trim().orEmpty()
        if (rawExp.isNotEmpty()) {
            val d = rawExp.filter { it.isDigit() }
            var mm = ""; var yy = ""
            val m1 = Regex("^(\\d{1,2})\\s*[/\\-.\\s]\\s*(\\d{2}|\\d{4})$").find(rawExp)
            val m2 = Regex("^(\\d{4})\\s*[/\\-.\\s]\\s*(\\d{1,2})$").find(rawExp)
            when {
                m1 != null -> { mm = m1.groupValues[1].padStart(2, '0'); yy = m1.groupValues[2].takeLast(2) }
                m2 != null -> { yy = m2.groupValues[1].takeLast(2); mm = m2.groupValues[2].padStart(2, '0') }
                d.length == 4 -> { mm = d.substring(0, 2); yy = d.substring(2, 4) }
                d.length == 6 -> {
                    val first2 = d.substring(0, 2).toIntOrNull() ?: 0
                    if (first2 in 1..12) { mm = d.substring(0, 2); yy = d.substring(4, 6) } else { yy = d.substring(2, 4); mm = d.substring(4, 6) }
                }
            }
            values["expiry"] = if (mm.isNotEmpty() && yy.isNotEmpty()) "$mm/$yy" else rawExp
        }
        val cvc = card["cvc"].orEmpty().filter { it.isDigit() }.take(4)
        if (cvc.isNotEmpty()) values["cvc"] = cvc
        return values
    }

    /** A böngészőben (WebView-ban) futtatandó kitöltő szkript. Soha nem nyom meg gombot, nem küld be semmit. */
    fun checkoutFillScript(values: Map<String, String>): String {
        val valuesJson = AppJson.encodeToString(kotlinx.serialization.builtins.MapSerializer(String.serializer(), String.serializer()), values)
        val rulesJson = AppJson.encodeToString(kotlinx.serialization.builtins.ListSerializer(CheckoutRule.serializer()), CHECKOUT_RULES)
        return """(function () {
  var values = $valuesJson;
  var rules = $rulesJson;
  var report = [];
  function norm(s) { try { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { return String(s || '').toLowerCase(); } }
  function setValue(el, val) {
    try {
      if (typeof el.focus === 'function') el.focus();
      var proto = null;
      if (el.tagName === 'TEXTAREA') proto = (typeof HTMLTextAreaElement !== 'undefined') ? HTMLTextAreaElement.prototype : null;
      else proto = (typeof HTMLInputElement !== 'undefined') ? HTMLInputElement.prototype : null;
      var desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
      if (desc && desc.set) desc.set.call(el, val); else el.value = val;
      if (typeof Event === 'function' && typeof el.dispatchEvent === 'function') {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
      }
      return true;
    } catch (e) { return false; }
  }
  var nodes = [];
  try {
    var all = document.querySelectorAll('input, textarea');
    for (var i = 0; i < all.length; i++) nodes.push(all[i]);
  } catch (e) { nodes = []; }
  var used = {};
  for (var n = 0; n < nodes.length; n++) {
    var el = nodes[n];
    try {
      if (el.disabled || el.readOnly) continue;
      if (el.offsetParent === null) continue;
      var type = String(el.type || '').toLowerCase();
      if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'checkbox' || type === 'radio' || type === 'file' || type === 'search') continue;
    } catch (e) { continue; }
    var sig = norm([el.getAttribute('autocomplete'), el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid'), el.title].join(' '));
    var ac = norm(el.getAttribute('autocomplete'));
    if (!sig) continue;
    for (var r = 0; r < rules.length; r++) {
      var rule = rules[r];
      if (used[rule.key]) continue;
      if (!(rule.key in values) || !values[rule.key]) continue;
      var re = new RegExp(rule.re, '');
      var hit = (rule.ac && ac && ac.indexOf(rule.ac) >= 0) || re.test(sig);
      if (!hit) continue;
      if (rule.src === 'card' && type === 'email') continue;
      var ok = setValue(el, values[rule.key]);
      if (ok) { used[rule.key] = true; report.push(rule.key + ': ok'); break; }
    }
  }
  var required = ['fullName', 'postalCode', 'city', 'street', 'cardNumber'];
  for (var k = 0; k < required.length; k++) {
    var key = required[k];
    if ((key in values) && values[key] && !used[key]) report.push(key + ': missing');
  }
  return report;
})()"""
    }

    /** A kitöltő szkript jelentésének összegzése. */
    fun summarizeCheckoutReport(report: List<String>): CheckoutReport {
        val filled = report.filter { it.endsWith(": ok") }.map { it.removeSuffix(": ok") }
        val missing = report.filter { it.endsWith(": missing") }.map { it.removeSuffix(": missing") }
        return CheckoutReport(filled, missing)
    }

    /** Kártyaszám maszkolása: csak az utolsó 4 jegy látszik. */
    fun maskCardNumber(number: String): String {
        val d = number.filter { it.isDigit() }
        if (d.isEmpty()) return ""
        val last4 = d.takeLast(4)
        return "•••• •••• •••• $last4"
    }

    fun brandOfCard(number: String): String {
        val d = number.filter { it.isDigit() }
        return when {
            d.startsWith("4") -> "Visa"
            d.startsWith("5") || d.startsWith("2") -> "Mastercard"
            d.startsWith("34") || d.startsWith("37") -> "Amex"
            d.startsWith("6") -> "Discover"
            else -> "Kártya"
        }
    }

    fun luhnOk(number: String): Boolean {
        val d = number.filter { it.isDigit() }
        if (d.length < 12) return false
        var sum = 0; var alt = false
        for (ch in d.reversed()) {
            var n = ch - '0'
            if (alt) { n *= 2; if (n > 9) n -= 9 }
            sum += n; alt = !alt
        }
        return sum % 10 == 0
    }
}
