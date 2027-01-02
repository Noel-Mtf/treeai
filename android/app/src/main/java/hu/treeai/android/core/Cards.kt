package hu.treeai.android.core

import kotlinx.serialization.json.*
import java.text.SimpleDateFormat
import java.util.Locale

/**
 * Chat-kártyák adatmodelljei és JSON-építői (1.0.14).
 * A kártya JSON a chat üzenet mellett utazik (ToolCtx.card → ToolTrace.card), és a felület
 * a `type` mező alapján választja ki a rajzolót: "chart" → diagram, "weather" → időjárás,
 * egyébként (type nélkül) a régi összesítő kosár-kártya.
 * Ez a fájl szándékosan nem használ Compose-t, így JVM tesztből közvetlenül hívható.
 */
data class ChartSeries(val name: String, val values: List<Double?>)
data class ChartSpec(
    val type: String,
    val title: String,
    val subtitle: String = "",
    val labels: List<String>,
    val series: List<ChartSeries>,
    val unit: String = "",
    val source: String = ""
)

data class WeatherNow(
    val temp: Double,
    val feels: Double? = null,
    val desc: String = "",
    val emoji: String = "🌡️",
    val humidity: Int? = null,
    val wind: Double? = null,
    val precip: Double? = null,
    val isDay: Boolean = true
)
data class WeatherDay(
    val date: String,
    val long: String,
    val desc: String,
    val emoji: String,
    val min: Double? = null,
    val max: Double? = null,
    val pop: Int? = null
)
data class WeatherCardData(
    val place: String,
    val updatedAt: String = "",
    val current: WeatherNow? = null,
    val todayMin: Double? = null,
    val todayMax: Double? = null,
    val pop: Int? = null,
    val sunrise: String = "",
    val sunset: String = "",
    val daily: List<WeatherDay> = emptyList(),
    val demo: Boolean = false,
    val source: String = ""
)

/** TreeApps chat-kártya (1.0.15): `{type:"app", id, title, emoji, description, accent, screens, platforms, url, published, version, updatedAt}`. */
data class AppCardData(
    val id: String,
    val title: String,
    val emoji: String = "📱",
    val description: String = "",
    val accent: String = "#2563eb",
    val screens: Int = 0,
    val platforms: List<String> = listOf("android", "windows", "ios"),
    val url: String = "",
    val published: Boolean = false,
    val version: Int = 0,
    val updatedAt: Long = 0L
)

/** Egy keresőtalálat (1.0.18). */
data class SearchHit(val title: String, val url: String, val snippet: String = "", val host: String = "", val source: String = "")
/** Keresőtalálat-kártya (1.0.18): `{type:"search", query, provider, note, results}`. */
data class SearchCardData(val query: String, val provider: String = "", val note: String = "", val hits: List<SearchHit> = emptyList())
object Cards {
    const val MAX_LABELS = 60

    /* ------------------------------- típus ---------------------------------- */
    fun typeOf(json: String): String = runCatching {
        (AppJson.parseToJsonElement(json) as? JsonObject)?.get("type")?.let { (it as? JsonPrimitive)?.contentOrNull }
    }.getOrNull().orEmpty()

    /* ------------------------------ TreeApps kártya ------------------------------ */
    /** TreeApp chat-kártya beolvasása. `null`, ha nem app-kártya, vagy nincs címe és azonosítója. */
    fun parseApp(json: String): AppCardData? {
        val root = runCatching { AppJson.parseToJsonElement(json) as? JsonObject }.getOrNull() ?: return null
        if (typeOf(json) != "app") return null
        val id = root.str("id").ifBlank { root.str("appId") }
        val title = root.str("title").ifBlank { root.str("name") }
        if (id.isBlank() && title.isBlank()) return null
        val platforms = (root["platforms"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }?.filter { it.isNotBlank() }
            ?: listOf("android", "windows", "ios")
        val published = when (val p = root["published"] as? JsonPrimitive) {
            null -> root.str("url").isNotBlank()
            else -> p.booleanOrNull ?: (p.contentOrNull == "true")
        }
        return AppCardData(
            id = id,
            title = title.ifBlank { id },
            emoji = root.str("emoji", "📱").ifBlank { "📱" },
            description = root.str("description"),
            accent = root.str("accent", "#2563eb").let { if (Regex("^#[0-9a-fA-F]{6}$").matches(it)) it else "#2563eb" },
            screens = root.numOrNull("screens")?.toInt() ?: 0,
            platforms = platforms,
            url = root.str("url"),
            published = published,
            version = root.numOrNull("version")?.toInt() ?: 0,
            updatedAt = root.numOrNull("updatedAt")?.toLong() ?: 0L
        )
    }

    /* ------------------------------- diagram -------------------------------- */
    private fun JsonObject.numOrNull(k: String): Double? = (this[k] as? JsonPrimitive)?.let { if (it is JsonNull) null else it.doubleOrNull ?: it.contentOrNull?.replace(',', '.')?.toDoubleOrNull() }
    private fun JsonObject.str(k: String, def: String = ""): String = (this[k] as? JsonPrimitive)?.let { if (it is JsonNull) null else it.contentOrNull } ?: def

    private fun parseValues(el: JsonElement?): List<Double?> = when (el) {
        is JsonArray -> el.map { v ->
            val p = v as? JsonPrimitive
            if (p == null || p is JsonNull) null else p.doubleOrNull ?: p.contentOrNull?.replace(',', '.')?.toDoubleOrNull()
        }
        else -> emptyList()
    }

    /** Diagram-specifikáció beolvasása `{type:"chart", spec:{…}}` vagy közvetlen spec JSON-ból. */
    fun parseChart(json: String): ChartSpec? {
        val root = runCatching { AppJson.parseToJsonElement(json) as? JsonObject }.getOrNull() ?: return null
        val spec: JsonObject = if (root["spec"] is JsonObject) root["spec"] as JsonObject else root
        val rawType = spec.str("type").lowercase().let { if (it == "chart" || it.isBlank()) "line" else it }
        val type = if (rawType in setOf("line", "bar", "pie", "area")) rawType else "line"
        val labels0 = (spec["labels"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
        val seriesList = mutableListOf<ChartSeries>()
        when (val s = spec["series"]) {
            is JsonArray -> if (s.isNotEmpty() && s.all { it is JsonPrimitive && it !is JsonNull }) {
                // sima számokból álló sor, pl. "series":[3,7]
                seriesList.add(ChartSeries("Érték", parseValues(s)))
            } else for (item in s) {
                when (item) {
                    is JsonObject -> seriesList.add(ChartSeries(item.str("name").ifBlank { "Érték" }, parseValues(item["values"])))
                    is JsonArray -> seriesList.add(ChartSeries("Érték", parseValues(item)))
                    is JsonPrimitive -> if (item !is JsonNull && item.doubleOrNull != null) seriesList.add(ChartSeries("Érték", listOf(item.doubleOrNull)))
                    else -> {}
                }
            }
            is JsonObject -> seriesList.add(ChartSeries(s.str("name").ifBlank { "Érték" }, parseValues(s["values"])))
            is JsonPrimitive -> if (s !is JsonNull && s.doubleOrNull != null) seriesList.add(ChartSeries("Érték", listOf(s.doubleOrNull)))
            else -> {}
        }
        if (seriesList.isEmpty() || seriesList.all { it.values.isEmpty() }) return null
        var labels = labels0
        var series: List<ChartSeries> = seriesList
        val maxLen = series.maxOf { it.values.size }
        if (labels.isEmpty()) labels = (1..maxLen).map { it.toString() }
        // Ha több adatpont van, mint címke, a címkéket a végéhez igazítjuk (idősor: a legutóbbiak maradnak).
        var n = maxOf(labels.size, maxLen)
        if (n > MAX_LABELS) n = MAX_LABELS
        if (labels.size > n) labels = labels.takeLast(n)
        if (labels.size < n) labels = labels + (labels.size + 1..n).map { it.toString() }
        series = series.map { s0 -> ChartSeries(s0.name, if (s0.values.size > n) s0.values.takeLast(n) else s0.values + List(n - s0.values.size) { null }) }
        val title = spec.str("title").ifBlank { "Diagram" }
        val subtitle = spec.str("subtitle")
        val unit = spec.str("unit").ifBlank { spec.str("yUnit") }
        val source = spec.str("source")
        return ChartSpec(type, title, subtitle, labels, series, unit, source)
    }

    /** Diagram kártya JSON a chathez: `{"type":"chart","spec":{…}}`. */
    fun chartCard(spec: ChartSpec): String = buildJsonObject {
        put("type", "chart")
        put("spec", buildJsonObject {
            put("type", spec.type)
            put("title", spec.title)
            if (spec.subtitle.isNotBlank()) put("subtitle", spec.subtitle)
            put("labels", buildJsonArray { spec.labels.forEach { add(it) } })
            put("series", buildJsonArray {
                spec.series.forEach { s ->
                    add(buildJsonObject {
                        put("name", s.name)
                        put("values", buildJsonArray { s.values.forEach { v -> if (v == null || v.isNaN() || v.isInfinite()) add(JsonNull) else add(JsonPrimitive(v)) } })
                    })
                }
            })
            if (spec.unit.isNotBlank()) put("unit", spec.unit)
            if (spec.source.isNotBlank()) put("source", spec.source)
        })
    }.toString()

    /** Tengelyek alsó/felső határa a rajzoláshoz (kerekített, olvasható értékekkel). */
    fun axisBounds(spec: ChartSpec): Pair<Double, Double> {
        val vals = spec.series.flatMap { it.values }.filterNotNull().filter { !it.isNaN() && !it.isInfinite() }
        if (vals.isEmpty()) return 0.0 to 1.0
        var lo = vals.minOrNull() ?: 0.0
        var hi = vals.maxOrNull() ?: 1.0
        if (spec.type == "bar" && lo > 0) lo = 0.0
        if (hi == lo) { hi = lo + 1.0; if (lo > 0) lo -= 1.0 }
        val span = hi - lo
        lo -= span * 0.08; hi += span * 0.08
        if (spec.type == "bar" && lo < 0 && (vals.minOrNull() ?: 0.0) > 0) lo = 0.0
        return lo to hi
    }

    /** Szám rövid, olvasható formája a tengelyre (pl. 365.6 → "366", 0.00251 → "0,0025"). */
    fun fmtAxis(v: Double, span: Double = 0.0): String {
        if (span > 0.0 && span.isFinite()) {
            // szűk tartomány (pl. 363–366 Ft árfolyam): annyi tizedes, amennyi a lépéshez kell
            val step = span / 2.0
            val dec = kotlin.math.ceil(-kotlin.math.log10(step)).toInt().coerceIn(0, 6)
            val s = String.format(Locale.US, "%.${dec}f", v)
            return if (dec > 0) s.replace('.', ',') else s
        }
        val a = kotlin.math.abs(v)
        return when {
            a >= 1000 -> String.format(Locale.US, "%.0f", v)
            a >= 100 -> String.format(Locale.US, "%.0f", v)
            a >= 10 -> String.format(Locale.US, "%.1f", v)
            a >= 1 -> String.format(Locale.US, "%.2f", v)
            a == 0.0 -> "0"
            a >= 0.01 -> String.format(Locale.US, "%.3f", v)
            else -> String.format(Locale.US, "%.5f", v)
        }.let { it.replace('.', ',') }
    }

    /** Érték formázása mértékegységgel (a kártya felirataihoz, összefoglalókhoz). */
    fun fmtValue(v: Double): String {
        val a = kotlin.math.abs(v)
        val s = when {
            a >= 1000 -> String.format(Locale.US, "%,.0f", v).replace(',', ' ')
            a >= 100 -> String.format(Locale.US, "%.1f", v)
            a >= 1 -> String.format(Locale.US, "%.2f", v)
            else -> String.format(Locale.US, "%.4f", v)
        }
        return s.replace('.', ',')
    }

    /* ------------------------------- időjárás ------------------------------- */
    /** WMO időjárás-kód → magyar leírás. */
    fun weatherDesc(code: Int): String = when (code) {
        0 -> "Derült"; 1 -> "Túlnyomóan derült"; 2 -> "Részben felhős"; 3 -> "Borult"
        45, 48 -> "Köd"; 51 -> "Szitáló eső"; 53 -> "Gyenge szitálás"; 55 -> "Erős szitálás"
        56, 57 -> "Fagyos szitálás"; 61 -> "Gyenge eső"; 63 -> "Eső"; 65 -> "Erős eső"
        66, 67 -> "Fagyos eső"; 71 -> "Gyenge havazás"; 73 -> "Havazás"; 75 -> "Erős havazás"
        77 -> "Hószemcse"; 80 -> "Gyenge zápor"; 81 -> "Zápor"; 82 -> "Heves zápor"
        85 -> "Gyenge hózápor"; 86 -> "Erős hózápor"; 95 -> "Zivatar"; 96, 99 -> "Jégesős zivatar"
        else -> "Ismeretlen"
    }
    /** WMO időjárás-kód → emoji (nappal ☀️, éjjel 🌙). */
    fun weatherEmoji(code: Int, isDay: Boolean = true): String = when (code) {
        0 -> if (isDay) "☀️" else "🌙"
        1 -> if (isDay) "🌤️" else "🌙"
        2 -> "⛅"; 3 -> "☁️"
        45, 48 -> "🌫️"
        51, 53 -> "🌦️"; 55, 56, 57 -> "🌧️"
        61, 80 -> "🌦️"; 63, 66, 67, 81 -> "🌧️"; 65, 82 -> "🌧️"
        71, 73, 75, 77, 85 -> "🌨️"; 86 -> "❄️"
        95, 96, 99 -> "⛈️"
        else -> "🌡️"
    }
    /** ISO nap (YYYY-MM-DD) → magyar hosszú napnév („Csütörtök”). */
    fun longDayName(iso: String): String = runCatching {
        val d = SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(iso.substring(0, 10)) ?: return@runCatching iso
        val name = SimpleDateFormat("EEEE", Locale("hu", "HU")).format(d)
        name.replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale("hu", "HU")) else it.toString() }
    }.getOrDefault(iso)

    /** Időjárás-kártya JSON a chathez. */
    fun weatherCard(
        place: String, lat: Double? = null, lon: Double? = null, updatedAt: String = "",
        current: WeatherNow? = null, todayMin: Double? = null, todayMax: Double? = null, pop: Int? = null,
        sunrise: String = "", sunset: String = "", daily: List<WeatherDay> = emptyList(),
        source: String = "Open-Meteo", demo: Boolean = false
    ): String = buildJsonObject {
        put("type", "weather")
        put("place", buildJsonObject {
            put("label", place.ifBlank { "Pontos helyzeted" })
            if (lat != null) put("lat", lat)
            if (lon != null) put("lon", lon)
        })
        if (updatedAt.isNotBlank()) put("updatedAt", updatedAt)
        if (current != null) put("current", buildJsonObject {
            put("temp", current.temp)
            current.feels?.let { put("feels", it) }
            put("desc", current.desc)
            put("emoji", current.emoji)
            current.humidity?.let { put("humidity", it) }
            current.wind?.let { put("wind", it) }
            current.precip?.let { put("precip", it) }
            put("isDay", current.isDay)
        })
        put("today", buildJsonObject {
            todayMin?.let { put("min", it) }
            todayMax?.let { put("max", it) }
            pop?.let { put("pop", it) }
            if (sunrise.isNotBlank()) put("sunrise", sunrise)
            if (sunset.isNotBlank()) put("sunset", sunset)
        })
        put("daily", buildJsonArray {
            daily.forEach { d ->
                add(buildJsonObject {
                    put("date", d.date); put("long", d.long); put("desc", d.desc); put("emoji", d.emoji)
                    d.min?.let { put("min", it) }; d.max?.let { put("max", it) }; d.pop?.let { put("pop", it) }
                })
            }
        })
        put("source", source)
        put("demo", demo)
    }.toString()

    fun parseWeather(json: String): WeatherCardData? {
        val root = runCatching { AppJson.parseToJsonElement(json) as? JsonObject }.getOrNull() ?: return null
        if (root.str("type") != "weather") return null
        val placeObj = root["place"] as? JsonObject
        val cur = root["current"] as? JsonObject
        val today = root["today"] as? JsonObject
        val now = cur?.let {
            val t = it.numOrNull("temp") ?: return@let null
            WeatherNow(
                temp = t, feels = it.numOrNull("feels"), desc = it.str("desc"), emoji = it.str("emoji", "🌡️"),
                humidity = (it["humidity"] as? JsonPrimitive)?.intOrNull, wind = it.numOrNull("wind"),
                precip = it.numOrNull("precip"), isDay = (it["isDay"] as? JsonPrimitive)?.booleanOrNull ?: true
            )
        }
        val daily = (root["daily"] as? JsonArray)?.mapNotNull { el ->
            val d = el as? JsonObject ?: return@mapNotNull null
            WeatherDay(
                date = d.str("date"), long = d.str("long").ifBlank { longDayName(d.str("date")) }, desc = d.str("desc"),
                emoji = d.str("emoji", "🌡️"), min = d.numOrNull("min"), max = d.numOrNull("max"),
                pop = (d["pop"] as? JsonPrimitive)?.intOrNull
            )
        } ?: emptyList()
        return WeatherCardData(
            place = placeObj?.str("label").orEmpty().ifBlank { "Pontos helyzeted" },
            updatedAt = root.str("updatedAt"),
            current = now,
            todayMin = today?.numOrNull("min"), todayMax = today?.numOrNull("max"),
            pop = (today?.get("pop") as? JsonPrimitive)?.intOrNull,
            sunrise = today?.str("sunrise").orEmpty(), sunset = today?.str("sunset").orEmpty(),
            daily = daily, demo = (root["demo"] as? JsonPrimitive)?.booleanOrNull ?: false,
            source = root.str("source")
        )
    }

    /* ------------------------------ árfolyamok ------------------------------- */
    val CURRENCY_NAMES: Map<String, String> = mapOf(
        "EUR" to "euró", "USD" to "amerikai dollár", "HUF" to "magyar forint", "GBP" to "angol font", "CHF" to "svájci frank",
        "PLN" to "lengyel złoty", "CZK" to "cseh korona", "RON" to "román lej", "SEK" to "svéd korona", "NOK" to "norvég korona",
        "DKK" to "dán korona", "JPY" to "japán jen", "CNY" to "kínai jüan", "AUD" to "ausztrál dollár", "CAD" to "kanadai dollár",
        "BRL" to "brazil reál", "INR" to "indiai rúpia", "KRW" to "dél-koreai von", "MXN" to "mexikói peso", "TRY" to "török líra",
        "ZAR" to "dél-afrikai rand", "ILS" to "izraeli sékel", "IDR" to "indonéz rúpia", "MYR" to "maláj ringgit",
        "NZD" to "új-zélandi dollár", "PHP" to "fülöp-szigeteki peso", "SGD" to "szingapúri dollár", "THB" to "thai baht",
        "BGN" to "bolgár leva", "ISK" to "izlandi korona"
    )
    val CURRENCY_FLAGS: Map<String, String> = mapOf(
        "EUR" to "🇪🇺", "USD" to "🇺🇸", "HUF" to "🇭🇺", "GBP" to "🇬🇧", "CHF" to "🇨🇭", "PLN" to "🇵🇱", "CZK" to "🇨🇿", "RON" to "🇷🇴",
        "SEK" to "🇸🇪", "NOK" to "🇳🇴", "DKK" to "🇩🇰", "JPY" to "🇯🇵", "CNY" to "🇨🇳", "AUD" to "🇦🇺", "CAD" to "🇨🇦", "BRL" to "🇧🇷",
        "INR" to "🇮🇳", "KRW" to "🇰🇷", "MXN" to "🇲🇽", "TRY" to "🇹🇷", "ZAR" to "🇿🇦", "ILS" to "🇮🇱", "IDR" to "🇮🇩", "MYR" to "🇲🇾",
        "NZD" to "🇳🇿", "PHP" to "🇵🇭", "SGD" to "🇸🇬", "THB" to "🇹🇭", "BGN" to "🇧🇬", "ISK" to "🇮🇸"
    )
    val FRANKFURTER_SYMBOLS: List<String> = listOf(
        "EUR", "USD", "HUF", "GBP", "CHF", "PLN", "CZK", "RON", "SEK", "NOK", "DKK", "JPY", "CNY", "AUD", "CAD", "BRL", "INR",
        "KRW", "MXN", "TRY", "ZAR", "ILS", "IDR", "MYR", "NZD", "PHP", "SGD", "THB", "BGN", "ISK"
    )
    fun currencyName(code: String): String = CURRENCY_NAMES[code.uppercase()] ?: code.uppercase()
    fun currencyFlag(code: String): String = CURRENCY_FLAGS[code.uppercase()] ?: ""
    /** ISO dátum → „12.31.” rövid alak. */
    fun shortDate(iso: String): String {
        val p = iso.split('-')
        return if (p.size == 3) "${p[1].toIntOrNull() ?: p[1]}.${p[2].toIntOrNull() ?: p[2]}." else iso
    }
    /** Árfolyam formázása: HUF vagy ≥100 → 2 tizedes, ≥1 → 4, kisebb → 5. */
    fun fmtRate(v: Double?, sym: String): String {
        if (v == null) return "–"
        return when {
            sym.uppercase() == "HUF" || v >= 100 -> String.format(Locale.US, "%.2f", v)
            v >= 1 -> String.format(Locale.US, "%.4f", v)
            else -> String.format(Locale.US, "%.5f", v)
        }
    }
    /** Árfolyam-idősor → diagram-specifikáció (a desktop rates.js chartSpec mintájára). */
    fun ratesChartSpec(base: String, dates: List<String>, values: Map<String, List<Double?>>, title: String = ""): ChartSpec {
        val syms = values.keys.toList()
        val labels = dates.map { shortDate(it) }
        val sub = if (dates.isNotEmpty()) "${shortDate(dates.first())} – ${shortDate(dates.last())} · Európai Központi Bank" else "Európai Központi Bank"
        return ChartSpec(
            type = "line",
            title = title.ifBlank { "$base árfolyam (${syms.joinToString(", ")})" },
            subtitle = sub,
            labels = labels,
            series = syms.map { s -> ChartSeries("$s (${currencyName(s)})", values[s] ?: emptyList()) },
            unit = "1 $base =",
            source = "ECB · frankfurter.dev"
        )
    }
    /** Markdown táblázat az aznapi árfolyamokból. */
    fun ratesMarkdown(base: String, rates: Map<String, Double>, change: Map<String, Double> = emptyMap()): String {
        val rows = rates.entries.map { (s, v) ->
            val ch = change[s]?.let { "${if (it > 0) "+" else ""}${String.format(Locale.US, "%.2f", it)}%" } ?: "–"
            "| 1 $base | ${currencyFlag(s)} $s | ${fmtRate(v, s)} | $ch |"
        }
        return (listOf("| Átváltás | Célpénznem | Árfolyam | Változás az időszakban |", "|---|---|---|---|") + rows).joinToString("\n")
    }
    /* --------------------------- keresőtalálat kártya (1.0.18) --------------------------- */
    /**
     * A `web_search` találatai Chrome-szerű kártyán: `{type:"search", query, provider, note, results:[{title,url,snippet,host,source}]}`.
     * Ugyanaz az alak, mint a laptopos 0.4.9 kártyája (src/renderer/cards.js searchCard), így a két app ugyanazt rajzolja.
     */
    fun parseSearch(json: String): SearchCardData? {
        val root = runCatching { AppJson.parseToJsonElement(json) as? JsonObject }.getOrNull() ?: return null
        if (typeOf(json) != "search") return null
        val hits = (root["results"] as? JsonArray)?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val url = o.str("url")
            val title = o.str("title").ifBlank { url }
            if (url.isBlank() && title.isBlank()) return@mapNotNull null
            SearchHit(title = title, url = url, snippet = o.str("snippet").replace(Regex("\\s+"), " ").trim(), host = o.str("host").ifBlank { searchHost(url) }, source = o.str("source"))
        }?.take(8).orEmpty()
        val query = root.str("query")
        if (hits.isEmpty() && query.isBlank()) return null
        return SearchCardData(query = query, provider = root.str("provider"), note = root.str("note"), hits = hits)
    }
    /** A kártya JSON-ja a találatokból. A címeket és az összefoglalókat rövidre vágja, hogy a kártya olvasható maradjon. */
    fun searchCard(query: String, hits: List<SearchHit>, provider: String = "", note: String = ""): String = buildJsonObject {
        put("type", "search")
        put("query", query.take(200))
        if (provider.isNotBlank()) put("provider", provider.take(40))
        if (note.isNotBlank()) put("note", note.take(200))
        putJsonArray("results") {
            hits.take(8).forEach { h ->
                addJsonObject {
                    put("title", h.title.replace(Regex("\\s+"), " ").trim().take(160).ifBlank { h.url })
                    put("url", h.url.take(600))
                    put("snippet", h.snippet.replace(Regex("\\s+"), " ").trim().take(280))
                    put("host", h.host.ifBlank { searchHost(h.url) })
                    if (h.source.isNotBlank()) put("source", h.source.take(40))
                }
            }
        }
    }.toString()
    /** A cím gazdája (kisbetűs, a www. nélkül) – a faviconhoz és a kártya feliratához. */
    fun searchHost(url: String): String {
        val u = url.trim()
        val host = runCatching { java.net.URI(u).host }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://([^/?#]+)").find(u)?.groupValues?.getOrNull(1)?.substringBefore(':')
            ?: ""
        return host.lowercase().removePrefix("www.")
    }
}
