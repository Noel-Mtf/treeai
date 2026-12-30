package hu.treeai.android.mcp

import android.content.Context
import hu.treeai.android.core.AppJson
import hu.treeai.android.model.McpServer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.text.Collator
import java.text.Normalizer
import java.util.Locale

/** Egy katalógus-bejegyzés ellenőrzési állapota (a generátor méri, nem a telefon). */
@Serializable
data class ConnectorStatus(
    val http: Int = 0,
    val reachable: Boolean = false,
    val oauth: Boolean? = null,
    val dcr: Boolean = false,
    val checkedAt: String = "",
    val oauthError: String = "",
    val oauthNote: String = ""
)

@Serializable
data class ConnectorOAuth(
    val issuer: String = "",
    val scopes: List<String> = emptyList(),
    // 1.0.6 – a bejelentkezésnél kért scope-ok (ha üres, a scopes megy)
    val requestScopes: List<String> = emptyList()
)

/**
 * Egy távoli MCP-alkalmazás (Connector) a katalógusból. A kézi (curated) bejegyzések magyar
 * leírásúak; a hivatalos MCP Registryből származók angol eredetű leírást hordoznak.
 */
@Serializable
data class Connector(
    val id: String,
    val name: String = "",
    val title: String = "",
    val description: String = "",
    val category: String = "egyéb",
    val url: String = "",
    val transport: String = "http",
    val auth: String = "none",              // oauth | apikey | none
    val manualClient: Boolean = false,
    val website: String = "",
    val featured: Boolean = false,
    val source: String = "curated",         // curated | registry
    val status: ConnectorStatus = ConnectorStatus(),
    val oauth: ConnectorOAuth = ConnectorOAuth(),
    // 1.0.6 – gyűjtemény (pl. „Google Workspace”): közös név alá sorolt bejegyzések
    val family: String = ""
) {
    val label: String get() = title.ifBlank { name }.ifBlank { id }

    /** Melyik beépített OAuth klienssel tud bejelentkezni: jelenleg a Google hivatalos végpontjai. */
    val builtinClient: String get() = Connectors.builtinClientOf(this)

    /** A bejelentkezésnél kért scope-ok szóközzel elválasztva (a katalógus bejegyzéséből). */
    val requestScope: String get() = oauth.requestScopes.ifEmpty { oauth.scopes }.joinToString(" ")
}

@Serializable
data class ConnectorFile(
    val version: Int = 2,
    val count: Int = 0,
    val categories: List<String> = emptyList(),
    val connectors: List<Connector> = emptyList(),
    // 1.0.6 – a gyűjtemények sorrendje és darabszáma (pl. {"Google Workspace": 11})
    val families: Map<String, Int> = emptyMap()
)

/** Katalógus-statisztika a fejléchez. */
data class ConnectorStats(
    val total: Int = 0,
    val oauth: Int = 0,
    val dcr: Int = 0,
    val manualClient: Int = 0,
    val apikey: Int = 0,
    val none: Int = 0,
    val featured: Int = 0,
    val categories: Map<String, Int> = emptyMap(),
    val builtinGoogle: Int = 0,             // ennyi bejegyzés tud a beépített Google klienssel belépni
    val families: Map<String, Int> = emptyMap()
)

/**
 * A Connectors katalógus (ugyanaz a `connectors.json`, mint a laptopos appban). A tiszta
 * függvények (parse, filter, stats, toServer) JVM-teszttel ellenőrzöttek; a load() az
 * assets/connectors.json-t olvassa be egyszer, majd memóriában tartja.
 */
object Connectors {
    const val ASSET = "connectors.json"
    private const val PAGE = 60

    @Volatile private var cache: ConnectorFile? = null

    private val diacritics = Regex("\\p{M}+")

    /** Kisbetűs, ékezet nélküli alak a kereséshez (pl. „Keresése” → „keresese”). */
    fun norm(s: String): String {
        val decomposed = Normalizer.normalize(s, Normalizer.Form.NFD)
        return diacritics.replace(decomposed, "").lowercase(Locale.ROOT).trim()
    }

    fun parse(raw: String): ConnectorFile = AppJson.decodeFromString(ConnectorFile.serializer(), raw)

    fun load(ctx: Context): ConnectorFile {
        cache?.let { return it }
        val text = ctx.applicationContext.assets.open(ASSET).bufferedReader(Charsets.UTF_8).use { it.readText() }
        val file = parse(text)
        cache = file
        return file
    }

    /** Teszthez: a betöltött katalógus eldobása. */
    fun clearCache() { cache = null }

    /** Keresési pontszám a laptopos app szabályai szerint (0 = nincs találat). */
    fun score(c: Connector, query: String): Int {
        val q = norm(query)
        if (q.isEmpty()) return 1
        val name = norm(c.title.ifBlank { c.name })
        val id = norm(c.id)
        return when {
            name == q -> 100
            name.startsWith(q) -> 80
            name.contains(q) -> 60
            id.contains(q) -> 40
            c.family.isNotBlank() && norm(c.family).contains(q) -> 50
            norm(c.category).contains(q) -> 30
            norm(c.description).contains(q) -> 20
            norm(c.url).contains(q) -> 10
            else -> 0
        }
    }

    /** Szűrés keresés, kategória, kiemeltek és hitelesítés szerint; a találatok relevancia szerint. */
    fun filter(
        all: List<Connector>,
        query: String = "",
        category: String = "",
        featuredOnly: Boolean = false,
        auth: String = "",
        limit: Int = PAGE,
        family: String = ""
    ): List<Connector> {
        val q = query.trim()
        val collator = Collator.getInstance(Locale("hu", "HU"))
        val scored = ArrayList<Pair<Connector, Int>>()
        for (c in all) {
            if (category.isNotBlank() && c.category != category) continue
            if (family.isNotBlank() && norm(c.family) != norm(family)) continue
            if (featuredOnly && !c.featured) continue
            if (auth.isNotBlank() && c.auth != auth) continue
            val sc = score(c, q)
            if (sc > 0) scored.add(c to sc)
        }
        val sorted = scored.sortedWith { a, b ->
            if (q.isNotEmpty() && a.second != b.second) return@sortedWith b.second.compareTo(a.second)
            if (a.first.featured != b.first.featured) return@sortedWith if (a.first.featured) -1 else 1
            collator.compare(a.first.label, b.first.label)
        }
        return if (limit > 0) sorted.take(limit).map { it.first } else sorted.map { it.first }
    }

    fun categories(all: List<Connector>): List<Pair<String, Int>> {
        val counts = LinkedHashMap<String, Int>()
        for (c in all) counts[c.category] = (counts[c.category] ?: 0) + 1
        return counts.entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }).map { it.key to it.value }
    }

    /**
     * Gyűjtemények (family) darabszámmal. Az `order` a katalógus fájlban megadott sorrend
     * (pl. a „Google Workspace” elöl); az azon kívüliek a darabszám szerint következnek.
     */
    fun families(all: List<Connector>, order: List<String> = emptyList()): List<Pair<String, Int>> {
        val counts = LinkedHashMap<String, Int>()
        for (c in all) {
            if (c.family.isBlank()) continue
            counts[c.family] = (counts[c.family] ?: 0) + 1
        }
        val out = ArrayList<Pair<String, Int>>()
        for (name in order) if (counts.containsKey(name) && out.none { it.first == name }) out.add(name to counts.getValue(name))
        for ((name, count) in counts) if (out.none { it.first == name }) out.add(name to count)
        return out
    }

    fun stats(all: List<Connector>): ConnectorStats {
        var total = 0; var oauth = 0; var dcr = 0; var manual = 0; var apikey = 0; var none = 0; var featured = 0
        var builtinGoogle = 0
        val cats = HashMap<String, Int>()
        for (c in all) {
            if (!c.status.reachable) continue
            total++
            when (c.auth) {
                "oauth" -> { oauth++; if (c.status.dcr) dcr++; if (c.manualClient) manual++ }
                "apikey" -> apikey++
                else -> none++
            }
            if (c.featured) featured++
            if (c.builtinClient == "google") builtinGoogle++
            cats[c.category] = (cats[c.category] ?: 0) + 1
        }
        return ConnectorStats(total, oauth, dcr, manual, apikey, none, featured, cats, builtinGoogle, families(all).toMap())
    }

    fun get(all: List<Connector>, id: String): Connector? = all.firstOrNull { it.id == id }

    /**
     * Melyik beépített OAuth klienssel tud bejelentkezni a bejegyzés (jelenleg csak a Google):
     * OAuth + saját kliens (manualClient) + a Google hivatalos végpontja (*.googleapis.com).
     */
    fun builtinClientOf(c: Connector): String {
        if (c.auth != "oauth" || !c.manualClient) return ""
        val host = runCatching { java.net.URI(c.url).host }.getOrNull()?.lowercase(Locale.ROOT) ?: return ""
        return if (host == "googleapis.com" || host.endsWith(".googleapis.com")) "google" else ""
    }

    /** Rövid címke a hitelesítési módhoz. */
    fun authLabel(c: Connector, builtinAvailable: Boolean = false): String = when (c.auth) {
        "oauth" -> when {
            c.manualClient && c.builtinClient == "google" && builtinAvailable -> "Beépített Google kliens"
            c.manualClient -> "Saját kliens-azonosító"
            else -> "Bejelentkezés böngészőben"
        }
        "apikey" -> "API-kulcs"
        else -> "Kulcs nélkül"
    }

    fun authHint(c: Connector, builtinAvailable: Boolean = false): String = when (c.auth) {
        "oauth" -> when {
            c.manualClient && c.builtinClient == "google" && builtinAvailable ->
                "OAuth 2.1 bejelentkezés a Google-fiókoddal. A TreeAI beépített Google OAuth kliensét használja, nincs szükség saját kliens-azonosítóra; a bejelentkezés a böngészőben történik."
            c.manualClient ->
                "OAuth 2.1 bejelentkezés a szolgáltatás oldalán. A szolgáltatás saját OAuth alkalmazást kér (ingyenes): a kliens-azonosítót a csatlakoztatásnál kell megadni."
            else -> "OAuth 2.1 bejelentkezés a szolgáltatás saját oldalán, a böngészőben – automatikus kliensregisztrációval."
        }
        "apikey" -> "A szolgáltatás API-kulcsot kér; a kulcs a titkosított tárolóba kerül, nem a beállításfájlba."
        else -> "Ez a szerver bejelentkezés és kulcs nélkül használható."
    }

    /** A katalógus-bejegyzésből a tárolt MCP-kiszolgáló (a titkok nem ide kerülnek). */
    fun toServer(c: Connector): McpServer = McpServer(
        id = "mcp-" + c.id,
        name = c.label,
        url = c.url,
        enabled = true,
        authType = c.auth,
        connectorId = c.id,
        website = c.website,
        issuer = c.oauth.issuer,
        scope = c.requestScope,
        useDcr = !c.manualClient,
        clientId = "",
        tokenEndpointAuthMethod = "",
        apiKeyHeader = "Authorization",
        apiKeyPrefix = "Bearer ",
        account = "",
        builtinClient = c.builtinClient,
        useOwnClient = false
    )

    fun isConnected(servers: List<McpServer>, c: Connector): Boolean = servers.any { it.connectorId == c.id }
}
