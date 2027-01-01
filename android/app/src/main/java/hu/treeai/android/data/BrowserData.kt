package hu.treeai.android.data

import hu.treeai.android.core.AppJson
import hu.treeai.android.core.newId
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.net.URI
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Beépített böngésző (1.0.18) – adatmodell és tiszta szabályok.
 * Ugyanaz a szerkezet, mint a laptopos src/main/browserdata.js-é, hogy a titkosított
 * szinkron (treeaiNotes/{syncId}/browser/{history,bookmarks,settings,passwords}) mindkét
 * irányban működjön. A jelszavak nyílt szövege SOHA nem kerül a browser-data.json-ba:
 * az AndroidKeyStore-védett SecretStore-ban van (browser:passwords kulcs).
 */
@Serializable
data class BrowserHistoryEntry(
    val id: String = "",
    val url: String = "",
    val title: String = "",
    val host: String = "",
    val at: Long = 0L,
    val synced: Boolean = false
)

@Serializable
data class BrowserBookmark(
    val id: String = "",
    val url: String = "",
    val title: String = "",
    val host: String = "",
    val at: Long = 0L,
    val synced: Boolean = false
)

@Serializable
data class BrowserDownload(
    val id: String = "",
    val url: String = "",
    val name: String = "",
    val path: String = "",
    val at: Long = 0L,
    val size: Long = 0L
)

@Serializable
data class BrowserPassword(
    val id: String = "",
    val site: String = "",
    val url: String = "",
    val username: String = "",
    val password: String = "",
    val note: String = "",
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L
)

/** A böngésző beállításai – a kulcsok és alapértékeik a laptopos browserdata.js szerint. */
@Serializable
data class BrowserSettings(
    val homepage: String = "https://www.google.com/",
    val searchEngine: String = "google",
    val downloadDir: String = "",
    val saveHistory: Boolean = true,
    val passwordManager: Boolean = true,
    val cookies: String = "allow", // allow | session | block
    val zoom: Int = 100,
    val theme: String = "system", // system | light | dark
    val popups: Boolean = true,
    val javascript: Boolean = true,
    val askDownloadDir: Boolean = false,
    val restoreTabs: Boolean = true,
    val linkOpen: String = "ask" // ask | external | internal
)

@Serializable
data class BrowserData(
    val version: Int = 1,
    val settings: BrowserSettings = BrowserSettings(),
    val history: List<BrowserHistoryEntry> = emptyList(),
    val bookmarks: List<BrowserBookmark> = emptyList(),
    val downloads: List<BrowserDownload> = emptyList(),
    val passwords: List<BrowserPassword> = emptyList()
)

/** Egy nap előzményei a treeai://history oldalhoz. */
data class HistoryGroup(val label: String, val items: List<BrowserHistoryEntry>)

/** Keresőmotorok (mind ingyenes, bejelentkezés nélkül használható). */
data class SearchEngine(val id: String, val label: String, val url: String)

object BrowserRules {
    const val MAX_HISTORY = 2000
    const val MASK = "••••••••"
    /** A belső oldalak: a `treeai://` cím és a hozzá tartozó cím. */
    val PAGES: LinkedHashMap<String, String> = linkedMapOf(
        "history" to "Előzmények",
        "password" to "Jelszavak",
        "account" to "Fiók",
        "settings" to "Beállítások",
        "downloads" to "Letöltések",
        "bookmarks" to "Könyvjelzők"
    )
    val ENGINES: List<SearchEngine> = listOf(
        SearchEngine("google", "Google", "https://www.google.com/search?q="),
        SearchEngine("bing", "Bing", "https://www.bing.com/search?q="),
        SearchEngine("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q="),
        SearchEngine("brave", "Brave", "https://search.brave.com/search?q="),
        SearchEngine("startpage", "Startpage", "https://www.startpage.com/sp/search?query="),
        SearchEngine("ecosia", "Ecosia", "https://www.ecosia.org/search?q="),
        SearchEngine("yandex", "Yandex", "https://yandex.com/search/?text=")
    )

    fun engine(id: String): SearchEngine = ENGINES.firstOrNull { it.id == id } ?: ENGINES[0]

    /** `treeai://history` (vagy `treeai:history`, `treeai://password/`) → "history"; különben null. */
    fun internalPage(url: String): String? {
        val u = url.trim().lowercase()
        if (!u.startsWith("treeai:")) return null
        val rest = u.removePrefix("treeai:").trimStart('/').substringBefore('?').substringBefore('#').trim('/')
        return if (rest in PAGES) rest else if (rest.isBlank()) "home" else null
    }

    fun isInternal(url: String): Boolean = internalPage(url) != null

    /** A `treeai://` címek nem mennek a hálózatra (a WebView nem töltheti be őket). */
    fun isWebUrl(url: String): Boolean = url.startsWith("http://", true) || url.startsWith("https://", true)

    fun hostOf(url: String): String = runCatching { URI(url).host ?: "" }.getOrNull()?.removePrefix("www.").orEmpty()

    fun searchUrl(engineId: String, query: String): String =
        engine(engineId).url + URLEncoder.encode(query, "UTF-8")

    /** Favicon-szolgáltatás (Google s2) a találatkártyához és az előzménylistához. */
    fun faviconUrl(host: String): String =
        if (host.isBlank()) "" else "https://www.google.com/s2/favicons?sz=64&domain=" + URLEncoder.encode(host, "UTF-8")

    /**
     * A beírt szöveg feloldása URL-lé, ahogy a laptopos normalizeUrlInput:
     *  - `treeai://…` → belső oldal (változatlanul)
     *  - `http(s)://…` → változatlanul
     *  - szóköz nélküli, pontot tartalmazó szöveg → https://…
     *  - minden más → keresés a beállított keresőmotorral
     */
    fun normalize(input: String, engineId: String = "google", home: String = "https://www.google.com/"): String {
        val t = input.trim()
        if (t.isBlank()) return home.ifBlank { "https://www.google.com/" }
        if (internalPage(t) != null) return t
        if (isWebUrl(t)) return t
        if (t.contains(" ")) return searchUrl(engineId, t)
        if (t.startsWith("localhost") || t.startsWith("127.0.0.1") || t.startsWith("10.0.0.")) return "http://$t"
        if (!t.contains(".") || t.startsWith(".") || t.endsWith(".")) return searchUrl(engineId, t)
        return "https://$t"
    }

    /** Előzmények csoportosítása: Ma, Tegnap, majd „2027. 12. 30.” (a legfrissebb elöl). */
    fun groupByDay(items: List<BrowserHistoryEntry>, now: Long = System.currentTimeMillis(), tz: TimeZone = TimeZone.getDefault()): List<HistoryGroup> {
        val sorted = items.sortedByDescending { it.at }
        fun dayStart(ms: Long): Long {
            val c = Calendar.getInstance(tz)
            c.timeInMillis = ms
            c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0)
            return c.timeInMillis
        }
        val today = dayStart(now)
        val yesterday = today - 24 * 60 * 60 * 1000L
        val fmt = SimpleDateFormat("yyyy. MM. dd.", Locale.forLanguageTag("hu"))
        fmt.timeZone = tz
        val groups = LinkedHashMap<String, MutableList<BrowserHistoryEntry>>()
        for (e in sorted) {
            val d = dayStart(e.at)
            val label = when {
                d >= today -> "Ma"
                d >= yesterday -> "Tegnap"
                else -> fmt.format(Date(e.at))
            }
            groups.getOrPut(label) { ArrayList() }.add(e)
        }
        return groups.map { HistoryGroup(it.key, it.value) }
    }

    fun timeLabel(ms: Long): String {
        val c = Calendar.getInstance()
        c.timeInMillis = ms
        return String.format(Locale.US, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE))
    }

    /* ------------------------------- CSV ------------------------------- */
    /** Egyszerű, de helyes CSV-olvasó (idézőjeles mezők, „""” escape, soron belüli újsorok). */
    fun parseCsv(text: String): List<List<String>> {
        val rows = ArrayList<List<String>>()
        var row = ArrayList<String>()
        val cell = StringBuilder()
        var inQuotes = false
        var i = 0
        val s = text.removePrefix("\uFEFF")
        while (i < s.length) {
            val ch = s[i]
            if (inQuotes) {
                if (ch == '"') {
                    if (i + 1 < s.length && s[i + 1] == '"') { cell.append('"'); i++ } else inQuotes = false
                } else cell.append(ch)
            } else when (ch) {
                '"' -> inQuotes = true
                ',' -> { row.add(cell.toString()); cell.setLength(0) }
                '\r' -> { /* kihagyjuk */ }
                '\n' -> { row.add(cell.toString()); cell.setLength(0); rows.add(row); row = ArrayList() }
                else -> cell.append(ch)
            }
            i++
        }
        if (cell.isNotEmpty() || row.isNotEmpty()) { row.add(cell.toString()); rows.add(row) }
        return rows.filter { it.any { c -> c.isNotBlank() } }
    }

    fun csvCell(v: String): String =
        if (v.any { it == ',' || it == '"' || it == '\n' || it == '\r' }) "\"" + v.replace("\"", "\"\"") + "\"" else v

    private fun headerIndex(header: List<String>, vararg names: String): Int {
        for (n in names) {
            val i = header.indexOfFirst { it.trim().lowercase() == n }
            if (i >= 0) return i
        }
        return -1
    }

    /**
     * Jelszó-import CSV-ből. Felismert formátumok:
     *  - Chrome / Edge:  name,url,username,password,note
     *  - Bitwarden:      folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp
     *  - általános: url/uri, username, password, name/site oszlopok
     */
    fun parsePasswordCsv(text: String, now: Long = System.currentTimeMillis()): List<BrowserPassword> {
        val rows = parseCsv(text)
        if (rows.isEmpty()) return emptyList()
        val header = rows[0].map { it.trim().lowercase() }
        val urlCol = headerIndex(header, "url", "login_uri", "uri", "website")
        val userCol = headerIndex(header, "username", "login_username", "user", "login")
        val passCol = headerIndex(header, "password", "login_password", "pass")
        if (passCol < 0) return emptyList()
        val nameCol = headerIndex(header, "name", "title", "site")
        val noteCol = headerIndex(header, "note", "notes")
        val out = ArrayList<BrowserPassword>()
        for (r in rows.drop(1)) {
            val pass = r.getOrNull(passCol)?.trim().orEmpty()
            if (pass.isEmpty()) continue
            val url = r.getOrNull(urlCol)?.trim().orEmpty().takeIf { urlCol >= 0 }.orEmpty()
            val user = r.getOrNull(userCol)?.trim().orEmpty().takeIf { userCol >= 0 }.orEmpty()
            val name = r.getOrNull(nameCol)?.trim().orEmpty().takeIf { nameCol >= 0 }.orEmpty().ifBlank { hostOf(url) }
            val note = r.getOrNull(noteCol)?.trim().orEmpty().takeIf { noteCol >= 0 }.orEmpty()
            out.add(BrowserPassword(id = newId("pw"), site = name, url = url, username = user, password = pass, note = note, createdAt = now, updatedAt = now))
        }
        return out
    }

    fun passwordsToCsv(list: List<BrowserPassword>): String {
        val sb = StringBuilder("name,url,username,password,note\n")
        for (p in list) sb.append(listOf(p.site, p.url, p.username, p.password, p.note).joinToString(",") { csvCell(it) }).append('\n')
        return sb.toString()
    }

    fun passwordsToJson(list: List<BrowserPassword>): String = AppJson.encodeToString(ListSerializer(BrowserPassword.serializer()), list)

    fun historyToJson(list: List<BrowserHistoryEntry>): String =
        AppJson.encodeToString(ListSerializer(BrowserHistoryEntry.serializer()), list)

    fun historyToCsv(list: List<BrowserHistoryEntry>): String {
        val sb = StringBuilder("url,title,time\n")
        for (h in list) sb.append(listOf(h.url, h.title, isoLocal(h.at)).joinToString(",") { csvCell(it) }).append('\n')
        return sb.toString()
    }

    fun historyToHtml(list: List<BrowserHistoryEntry>, title: String = "TreeAI előzmények"): String {
        val sb = StringBuilder()
        sb.append("<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>")
        sb.append(escHtml(title)).append("</title><style>body{font-family:system-ui,sans-serif;margin:24px;background:#fafafa;color:#111}h2{margin-top:28px}a{color:#0b57d0;text-decoration:none}a:hover{text-decoration:underline}.u{color:#5f6368;font-size:13px}.t{color:#5f6368;font-size:12px}</style></head><body><h1>")
        sb.append(escHtml(title)).append("</h1>")
        for (g in groupByDay(list)) {
            sb.append("<h2>").append(escHtml(g.label)).append("</h2><ul>")
            for (h in g.items) {
                sb.append("<li><a href=\"").append(escHtml(h.url)).append("\">").append(escHtml(h.title.ifBlank { h.url })).append("</a> ")
                sb.append("<span class=\"t\">").append(timeLabel(h.at)).append("</span><div class=\"u\">").append(escHtml(h.url)).append("</div></li>")
            }
            sb.append("</ul>")
        }
        sb.append("</body></html>")
        return sb.toString()
    }

    private fun isoLocal(ms: Long): String = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date(ms))

    fun escHtml(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    fun validUrl(url: String): Boolean = isWebUrl(url) || isInternal(url)
}

/** A jelszavak titkos tárolója – Androidon a SecretStore (AndroidKeyStore), tesztekben hamis. */
interface BrowserSecrets {
    fun get(key: String): String
    fun set(key: String, value: String)
    fun remove(key: String)
}

object AndroidBrowserSecrets : BrowserSecrets {
    override fun get(key: String): String = runCatching { SecretStore.get(key) }.getOrDefault("")
    override fun set(key: String, value: String) { runCatching { SecretStore.set(key, value) } }
    override fun remove(key: String) { runCatching { SecretStore.remove(key) } }
}

/**
 * A böngésző tárolója: a browser-data.json (beállítások, előzmények, könyvjelzők, letöltések)
 * és a titkosított jelszó-tár. Minden módosítás után ment és szól (onChange).
 */
object BrowserStore {
    const val FILE = "browser-data.json"
    const val PW_KEY = "browser:passwords"
    const val MAX_DOWNLOADS = 100
    private var file: File? = null
    private var secrets: BrowserSecrets = AndroidBrowserSecrets
    @Volatile var data: BrowserData = BrowserData()
        private set
    var onChange: (String) -> Unit = {}

    /** Tesztbarát inicializálás: a fájl és a titkos tár injektálható. */
    @Synchronized
    fun init(dir: File, secretBackend: BrowserSecrets = AndroidBrowserSecrets) {
        file = File(dir, FILE)
        secrets = secretBackend
        load()
    }

    @Synchronized
    fun load() {
        val f = file
        val base = runCatching {
            if (f != null && f.exists()) AppJson.decodeFromString(BrowserData.serializer(), f.readText(StandardCharsets.UTF_8)) else BrowserData()
        }.getOrNull() ?: BrowserData()
        val pws = runCatching {
            val raw = secrets.get(PW_KEY)
            if (raw.isBlank()) emptyList() else AppJson.decodeFromString(ListSerializer(BrowserPassword.serializer()), raw)
        }.getOrDefault(emptyList())
        data = base.copy(version = 1, history = base.history.filter { BrowserRules.validUrl(it.url) }.sortedByDescending { it.at }.take(BrowserRules.MAX_HISTORY), bookmarks = base.bookmarks.filter { BrowserRules.validUrl(it.url) }, downloads = base.downloads.take(MAX_DOWNLOADS), passwords = pws)
    }

    @Synchronized
    fun save() {
        val f = file
        val d = data
        if (f != null) runCatching {
            f.parentFile?.mkdirs()
            val tmp = File(f.parentFile, f.name + ".tmp")
            tmp.writeText(AppJson.encodeToString(BrowserData.serializer(), d.copy(passwords = emptyList())), StandardCharsets.UTF_8)
            if (!tmp.renameTo(f)) { f.writeText(tmp.readText(StandardCharsets.UTF_8), StandardCharsets.UTF_8); tmp.delete() }
        }
        runCatching { secrets.set(PW_KEY, AppJson.encodeToString(ListSerializer(BrowserPassword.serializer()), d.passwords)) }
    }

    private fun commit(what: String, next: BrowserData) {
        data = next
        save()
        runCatching { onChange(what) }
    }

    /* ----------------------------- előzmények ----------------------------- */
    @Synchronized
    fun addHistory(url: String, title: String, at: Long = System.currentTimeMillis()): BrowserHistoryEntry? {
        if (!BrowserRules.isWebUrl(url)) return null
        if (!data.settings.saveHistory) return null
        val cleanTitle = title.trim().ifBlank { BrowserRules.hostOf(url).ifBlank { url } }.take(300)
        val last = data.history.firstOrNull()
        if (last != null && last.url == url && at - last.at < 60_000L) {
            val updated = last.copy(title = cleanTitle, at = maxOf(at, last.at))
            commit("history", data.copy(history = listOf(updated) + data.history.drop(1)))
            return updated
        }
        val e = BrowserHistoryEntry(id = newId("h"), url = url, title = cleanTitle, host = BrowserRules.hostOf(url), at = at)
        val merged = (listOf(e) + data.history).sortedByDescending { it.at }.take(BrowserRules.MAX_HISTORY)
        commit("history", data.copy(history = merged))
        return e
    }

    @Synchronized
    fun removeHistory(id: String) { commit("history", data.copy(history = data.history.filter { it.id != id })) }

    @Synchronized
    fun clearHistory() { commit("history", data.copy(history = emptyList())) }

    fun searchHistory(query: String): List<BrowserHistoryEntry> {
        val q = query.trim().lowercase()
        if (q.isBlank()) return data.history
        return data.history.filter { it.url.lowercase().contains(q) || it.title.lowercase().contains(q) || it.host.lowercase().contains(q) }
    }

    /* ----------------------------- könyvjelzők ---------------------------- */
    @Synchronized
    fun addBookmark(url: String, title: String, at: Long = System.currentTimeMillis()): BrowserBookmark? {
        if (!BrowserRules.validUrl(url)) return null
        if (data.bookmarks.any { it.url == url }) return null
        val b = BrowserBookmark(id = newId("b"), url = url, title = title.trim().ifBlank { BrowserRules.hostOf(url).ifBlank { url } }.take(300), host = BrowserRules.hostOf(url), at = at)
        commit("bookmarks", data.copy(bookmarks = listOf(b) + data.bookmarks))
        return b
    }

    @Synchronized
    fun removeBookmark(id: String) { commit("bookmarks", data.copy(bookmarks = data.bookmarks.filter { it.id != id })) }

    @Synchronized
    fun removeBookmarkByUrl(url: String) { commit("bookmarks", data.copy(bookmarks = data.bookmarks.filter { it.url != url })) }

    fun isBookmarked(url: String): Boolean = data.bookmarks.any { it.url == url }

    /* ------------------------------ letöltések ---------------------------- */
    @Synchronized
    fun addDownload(url: String, name: String, path: String = "", size: Long = 0L, at: Long = System.currentTimeMillis()): BrowserDownload {
        val d = BrowserDownload(id = newId("dl"), url = url, name = name.ifBlank { url.substringAfterLast('/').ifBlank { "letöltés" } }, path = path, at = at, size = size)
        commit("downloads", data.copy(downloads = (listOf(d) + data.downloads).take(MAX_DOWNLOADS)))
        return d
    }

    @Synchronized
    fun removeDownload(id: String) { commit("downloads", data.copy(downloads = data.downloads.filter { it.id != id })) }

    @Synchronized
    fun clearDownloads() { commit("downloads", data.copy(downloads = emptyList())) }

    /* ------------------------------- jelszavak ---------------------------- */
    @Synchronized
    fun savePassword(site: String, url: String, username: String, password: String, note: String = "", id: String = "", now: Long = System.currentTimeMillis()): BrowserPassword? {
        if (password.isBlank()) return null
        val cleanUrl = url.trim().let { if (it.isBlank() || it.startsWith("http") || it.startsWith("treeai:")) it else "https://$it" }
        val existing = if (id.isNotBlank()) data.passwords.firstOrNull { it.id == id } else data.passwords.firstOrNull { it.url == cleanUrl && it.username.equals(username.trim(), true) }
        val p = if (existing != null) existing.copy(site = site.trim().ifBlank { BrowserRules.hostOf(cleanUrl) }, url = cleanUrl, username = username.trim(), password = password, note = note, updatedAt = now)
        else BrowserPassword(id = newId("pw"), site = site.trim().ifBlank { BrowserRules.hostOf(cleanUrl) }, url = cleanUrl, username = username.trim(), password = password, note = note, createdAt = now, updatedAt = now)
        val list = if (existing != null) data.passwords.map { if (it.id == existing.id) p else it } else data.passwords + p
        commit("passwords", data.copy(passwords = list))
        return p
    }

    @Synchronized
    fun deletePassword(id: String) { commit("passwords", data.copy(passwords = data.passwords.filter { it.id != id })) }

    /** CSV import: visszaadja, hány új és hány frissített jelszó lett. */
    @Synchronized
    fun importPasswordsCsv(text: String, now: Long = System.currentTimeMillis()): Pair<Int, Int> {
        val incoming = BrowserRules.parsePasswordCsv(text, now)
        var added = 0; var updated = 0
        val list = data.passwords.toMutableList()
        for (p in incoming) {
            val i = list.indexOfFirst { it.url == p.url && it.username.equals(p.username, true) }
            if (i >= 0) { list[i] = list[i].copy(password = p.password, note = p.note, site = p.site.ifBlank { list[i].site }, updatedAt = now); updated++ }
            else { list.add(p); added++ }
        }
        if (added + updated > 0) commit("passwords", data.copy(passwords = list))
        return added to updated
    }

    /* ------------------------------ beállítások --------------------------- */
    @Synchronized
    fun updateSettings(transform: (BrowserSettings) -> BrowserSettings) {
        val next = transform(data.settings).copy(zoom = transform(data.settings).zoom.coerceIn(50, 250))
        if (next != data.settings) commit("settings", data.copy(settings = next))
    }

    /* ------------------------------- szinkron ----------------------------- */
    /** Ugyanaz a payload, amit a laptopos browserdata.js buildSyncItem ad. */
    fun buildSyncItem(item: String): JsonObject = when (item) {
        "history" -> buildJsonObject {
            put("v", 1)
            put("items", buildJsonArray {
                for (h in data.history.take(BrowserRules.MAX_HISTORY)) add(buildJsonObject { put("url", h.url); put("title", h.title); put("at", h.at) })
            })
        }
        "bookmarks" -> buildJsonObject {
            put("v", 1)
            put("items", buildJsonArray {
                for (b in data.bookmarks) add(buildJsonObject { put("url", b.url); put("title", b.title); put("at", b.at) })
            })
        }
        "settings" -> buildJsonObject {
            put("v", 1)
            put("settings", AppJson.encodeToJsonElement(BrowserSettings.serializer(), data.settings))
        }
        "passwords" -> buildJsonObject {
            put("v", 1)
            put("items", buildJsonArray {
                for (p in data.passwords) add(buildJsonObject {
                    put("site", p.site); put("url", p.url); put("username", p.username); put("password", p.password)
                    put("note", p.note); put("createdAt", p.createdAt); put("updatedAt", p.updatedAt)
                })
            })
        }
        else -> buildJsonObject { put("v", 1) }
    }

    /** A távoli payload beolvasztása (a laptopos applySyncItem szabályai szerint). Visszaadja a változások számát. */
    @Synchronized
    fun applySyncItem(item: String, payload: JsonObject): Int {
        val now = System.currentTimeMillis()
        var n = 0
        when (item) {
            "history" -> {
                val seen = data.history.map { "${it.url}|${it.at / 60000}" }.toMutableSet()
                val merged = data.history.toMutableList()
                for (el in (payload["items"] as? JsonArray) ?: JsonArray(emptyList())) {
                    val o = el as? JsonObject ?: continue
                    val url = o.str("url"); val at = o.long("at")
                    if (!BrowserRules.isWebUrl(url) || at <= 0) continue
                    val key = "$url|${at / 60000}"
                    if (!seen.add(key)) continue
                    merged.add(BrowserHistoryEntry(id = newId("h"), url = url, title = o.str("title").ifBlank { BrowserRules.hostOf(url) }.take(300), host = BrowserRules.hostOf(url), at = at, synced = true))
                    n++
                }
                if (n > 0) commit("history", data.copy(history = merged.sortedByDescending { it.at }.take(BrowserRules.MAX_HISTORY)))
            }
            "bookmarks" -> {
                val have = data.bookmarks.map { it.url }.toMutableSet()
                val list = data.bookmarks.toMutableList()
                for (el in (payload["items"] as? JsonArray) ?: JsonArray(emptyList())) {
                    val o = el as? JsonObject ?: continue
                    val url = o.str("url")
                    if (!BrowserRules.validUrl(url) || !have.add(url)) continue
                    list.add(BrowserBookmark(id = newId("b"), url = url, title = o.str("title").ifBlank { BrowserRules.hostOf(url) }.take(300), host = BrowserRules.hostOf(url), at = o.long("at").takeIf { it > 0 } ?: now, synced = true))
                    n++
                }
                if (n > 0) commit("bookmarks", data.copy(bookmarks = list))
            }
            "settings" -> {
                val s = payload["settings"] as? JsonObject ?: return 0
                val incoming = runCatching { AppJson.decodeFromJsonElement(BrowserSettings.serializer(), s) }.getOrNull() ?: return 0
                val next = incoming.copy(zoom = incoming.zoom.coerceIn(50, 250), cookies = incoming.cookies.takeIf { it in setOf("allow", "session", "block") } ?: "allow", theme = incoming.theme.takeIf { it in setOf("system", "light", "dark") } ?: "system", linkOpen = incoming.linkOpen.takeIf { it in setOf("ask", "external", "internal") } ?: "ask")
                if (next != data.settings) { commit("settings", data.copy(settings = next)); n = 1 }
            }
            "passwords" -> {
                val list = data.passwords.toMutableList()
                for (el in (payload["items"] as? JsonArray) ?: JsonArray(emptyList())) {
                    val o = el as? JsonObject ?: continue
                    val pass = o.str("password")
                    if (pass.isBlank()) continue
                    val url = o.str("url"); val user = o.str("username")
                    val i = list.indexOfFirst { it.url == url && it.username.equals(user, true) }
                    if (i >= 0) {
                        if (o.long("updatedAt") > list[i].updatedAt) {
                            list[i] = list[i].copy(site = o.str("site").ifBlank { list[i].site }, password = pass, note = o.str("note"), updatedAt = o.long("updatedAt")); n++
                        }
                    } else {
                        list.add(BrowserPassword(id = newId("pw"), site = o.str("site"), url = url, username = user, password = pass, note = o.str("note"), createdAt = o.long("createdAt").takeIf { it > 0 } ?: now, updatedAt = o.long("updatedAt").takeIf { it > 0 } ?: now))
                        n++
                    }
                }
                if (n > 0) commit("passwords", data.copy(passwords = list))
            }
        }
        return n
    }

    private fun JsonObject.str(k: String): String = (this[k] as? JsonPrimitive)?.contentOrNull.orEmpty()
    private fun JsonObject.long(k: String): Long = (this[k] as? JsonPrimitive)?.contentOrNull?.toLongOrNull() ?: 0L

    /** Rövid összefoglaló a Beállításokhoz és a naplóhoz. */
    fun summary(): String = "${data.history.size} előzmény · ${data.bookmarks.size} könyvjelző · ${data.passwords.size} jelszó · ${data.downloads.size} letöltés"
}

private fun JsonObject.longOf(k: String): Long = (this[k] as? JsonPrimitive)?.contentOrNull?.toLongOrNull() ?: 0L
