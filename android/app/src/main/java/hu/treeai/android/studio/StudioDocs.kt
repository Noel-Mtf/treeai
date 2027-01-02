package hu.treeai.android.studio

import hu.treeai.android.data.Db
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * TreeAI 0.4.2 / Android 1.0.11 – TreeDocs (.treedocs) és TreeSlides (.treeslides) tár.
 *
 * Ugyanaz a natív formátum, mint a laptopon (src/main/studios.js):
 *   ZIP + JSON + beágyazott képek:
 *     - TreeDocs:   document.json   (format "treedocs",   version 1, title, header, footer, theme, html, assets)
 *     - TreeSlides: presentation.json (format "treeslides", version 1, title, theme, size, slides, assets)
 *     - assets/<név>  a képek binárisan; a JSON-ban `asset:<név>`, betöltéskor data URI.
 * A fájlok: <filesDir>/studios/docs/<id>/<id>.treedocs, <filesDir>/studios/slides/<id>/<id>.treeslides.
 * A törlés-jelölők (a felhőszinkronhoz) a <filesDir>/studios/tombstones.json fájlban vannak.
 */
object StudioDocs {
    const val DOCS = "docs"
    const val SLIDES = "slides"
    const val MAX_ASSET_BYTES = 12 * 1024 * 1024
    const val MAX_SLIDES = 120
    private const val MAX_JSON_CHARS = 6 * 1024 * 1024

    /** Csak tesztekhez: ezzel a gyökérkönyvtárral dolgozik a Db helyett. */
    @Volatile var rootOverride: File? = null

    fun root(): File = (rootOverride ?: File(Db.appContext.filesDir, "studios")).apply { mkdirs() }
    private fun kindDir(kind: String): File = File(root(), if (kind == SLIDES) "slides" else "docs").apply { mkdirs() }
    fun safeId(id: String): String = if (Regex("^[a-z0-9][a-z0-9-]{1,80}$", RegexOption.IGNORE_CASE).matches(id)) id else ""
    fun fileFor(kind: String, id: String): File = File(File(kindDir(kind), id), "$id." + if (kind == SLIDES) "treeslides" else "treedocs")
    fun jsonName(kind: String): String = if (kind == SLIDES) "presentation.json" else "document.json"

    /* ------------------------------- adatmodellek ------------------------------- */
    data class StudioItem(
        val id: String, val kind: String, val title: String, val updatedAt: Long, val size: Long,
        val excerpt: String = "", val slideCount: Int = 0
    )

    /** TreeDocs 0.6.0: oldalbeállítás (A4 / Letter / A5 / A3, álló / fekvő, margó mm-ben). */
    data class PageSetup(val size: String = "A4", val orientation: String = "portrait", val margin: Int = 18)
    /** TreeDocs 0.6.0: megjegyzés egy szövegrészlethez (a laptopos formátummal egyezően). */
    data class DocComment(
        val id: String, val quote: String = "", val text: String = "", val author: String = "",
        val at: Long = 0L, val resolved: Boolean = false
    )
    data class Footnote(val id: String, val text: String)
    data class Bookmark(val id: String, val name: String)
    data class TrackedChange(
        val id: String, val text: String, val author: String = "", val at: Long = 0L,
        val accepted: Boolean = false
    )

    data class DocModel(
        val id: String, val title: String, val header: String, val footer: String, val accent: String,
        val html: String, val createdAt: Long, val updatedAt: Long,
        val watermark: String = "", val pageSetup: PageSetup = PageSetup(), val comments: List<DocComment> = emptyList(),
        val footnotes: List<Footnote> = emptyList(), val bookmarks: List<Bookmark> = emptyList(),
        val spellLang: String = "hu", val spellCheck: Boolean = false, val hyphenate: Boolean = true,
        val trackChanges: Boolean = false, val tracked: List<TrackedChange> = emptyList()
    )

    data class SlideVideo(val src: String = "", val poster: String = "", val caption: String = "", val autoplay: Boolean = true, val loop: Boolean = false, val muted: Boolean = true)
    data class SlideElement(
        val id: String, val type: String = "text", val x: Float = 120f, val y: Float = 120f,
        val w: Float = 360f, val h: Float = 120f, val text: String = "", val src: String = "",
        val shape: String = "rect", val color: String = "#2f6b4f", val fill: String = "#e8f2ec",
        val fontSize: Float = 34f, val bold: Boolean = false, val align: String = "left"
    )

    data class SlideModel(
        val id: String, val layout: String, val title: String, val subtitle: String, val bullets: List<String>,
        val imageSrc: String, val imageCaption: String,
        val leftTitle: String, val leftBullets: List<String>, val leftText: String,
        val rightTitle: String, val rightBullets: List<String>, val rightText: String,
        val quoteText: String, val quoteBy: String, val codeLang: String, val codeText: String,
        val tableRows: List<List<String>>, val chartType: String, val chartTitle: String,
        val chartLabels: List<String>, val chartValues: List<Double>, val notes: String,
        val transition: String = "none", val anim: String = "none", val bg: String = "",
        val video: SlideVideo = SlideVideo(), val elements: List<SlideElement> = emptyList()
    )

    data class DeckModel(
        val id: String, val title: String, val themeId: String, val bg: String, val fg: String,
        val accent: String, val accent2: String, val slides: List<SlideModel>, val createdAt: Long, val updatedAt: Long,
        val showNumbers: Boolean = true, val comments: List<DocComment> = emptyList()
    )

    val PAGE_SIZES = listOf("A4", "Letter", "A5", "A3")
    val TRANSITIONS = listOf("none", "fade", "slide", "zoom", "flip", "push")
    val ANIMS = listOf("none", "fade", "up", "left", "zoom")
    fun normPageSetup(size: String?, orientation: String?, margin: Int?): PageSetup =
        PageSetup(
            size = if (size in PAGE_SIZES) size!! else "A4",
            orientation = if (orientation == "landscape") "landscape" else "portrait",
            margin = (margin ?: 18).coerceIn(5, 45)
        )

    data class Theme(val id: String, val name: String, val bg: String, val fg: String, val accent: String, val accent2: String)

    val THEMES: List<Theme> = listOf(
        Theme("forest", "Erdő", "#0f1f18", "#f2f7f3", "#57c98a", "#f2c14e"),
        Theme("paper", "Papír", "#fbf8f1", "#22201c", "#b4532a", "#2f6b4f"),
        Theme("midnight", "Éjfél", "#101828", "#eaf0ff", "#6aa9ff", "#ffb86b"),
        Theme("sunrise", "Napkelte", "#fff4e6", "#2b1c12", "#e8590c", "#1971c2"),
        Theme("ocean", "Óceán", "#0b2b3c", "#e8f6ff", "#39c0ed", "#ffd166"),
        Theme("mono", "Monokróm", "#f5f5f5", "#1a1a1a", "#333333", "#777777")
    )

    fun themeOf(id: String): Theme = THEMES.firstOrNull { it.id == id } ?: THEMES[0]

    /* ------------------------------ JSON segédek ------------------------------ */
    private fun JsonObject.str(k: String): String = (this[k] as? JsonPrimitive)?.contentOrNull ?: ""
    private fun JsonObject.lng(k: String): Long = (this[k] as? JsonPrimitive)?.contentOrNull?.toLongOrNull() ?: 0L
    private fun JsonObject.obj(k: String): JsonObject = this[k] as? JsonObject ?: JsonObject(emptyMap())
    private fun JsonObject.arr(k: String): JsonArray = this[k] as? JsonArray ?: JsonArray(emptyList())
    private fun JsonArray.strList(): List<String> = map { (it as? JsonPrimitive)?.contentOrNull ?: "" }

    /* ------------------------------ ZIP olvasás/írás ------------------------------ */
    fun readZip(bytes: ByteArray): Pair<String, Map<String, ByteArray>> {
        var jsonText: String? = null
        val assets = LinkedHashMap<String, ByteArray>()
        ZipInputStream(ByteArrayInputStream(bytes)).use { z ->
            while (true) {
                val e = z.nextEntry ?: break
                val name = e.name ?: ""
                if (name == "document.json" || name == "presentation.json") {
                    jsonText = z.readBytes().toString(Charsets.UTF_8)
                } else if (name.startsWith("assets/") && !e.isDirectory) {
                    val n = name.removePrefix("assets/")
                    if (Regex("^[A-Za-z0-9._-]+$").matches(n)) assets[n] = z.readBytes()
                }
            }
        }
        val text = jsonText ?: throw IllegalArgumentException("A fájl nem érvényes TreeDocs/TreeSlides csomag (hiányzik a document.json / presentation.json).")
        return text to assets
    }

    fun writeZip(kind: String, jsonText: String, assets: Map<String, ByteArray>): ByteArray {
        val bos = ByteArrayOutputStream()
        ZipOutputStream(bos).use { z ->
            z.putNextEntry(ZipEntry(jsonName(kind)))
            z.write(jsonText.toByteArray(Charsets.UTF_8))
            z.closeEntry()
            for ((n, b) in assets) {
                z.putNextEntry(ZipEntry("assets/$n"))
                z.write(b)
                z.closeEntry()
            }
        }
        return bos.toByteArray()
    }

    private fun sha1hex(b: ByteArray): String = MessageDigest.getInstance("SHA-1").digest(b).joinToString("") { "%02x".format(it) }

    fun extForMime(mime: String): String {
        val m = mime.lowercase()
        return when {
            m.contains("jpeg") || m.contains("jpg") -> "jpg"
            m.contains("svg") -> "svg"
            m.contains("webp") -> "webp"
            m.contains("gif") -> "gif"
            m.contains("bmp") -> "bmp"
            m.contains("icon") -> "ico"
            m.contains("avif") -> "avif"
            else -> "png"
        }
    }

    fun mimeForExt(name: String): String {
        val e = name.substringAfterLast('.', "").lowercase()
        return when (e) {
            "jpg", "jpeg" -> "image/jpeg"
            "svg" -> "image/svg+xml"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "bmp" -> "image/bmp"
            "ico" -> "image/x-icon"
            "avif" -> "image/avif"
            else -> "image/png"
        }
    }

    private val DATA_URI_RE = Regex("data:(image/(?:png|jpeg|jpg|gif|webp|svg\\+xml|bmp|x-icon|avif));base64,([A-Za-z0-9+/=\\s]+)")
    private val ASSET_RE = Regex("asset:([A-Za-z0-9._-]+)")

    /** A HTML/JSON szövegben lévő data URI képek kiemelése az assets/ mappába (asset:<név> hivatkozássá). */
    fun packDataUris(text: String): Pair<String, Map<String, ByteArray>> {
        val assets = LinkedHashMap<String, ByteArray>()
        val out = DATA_URI_RE.replace(text) { m ->
            val mime = m.groupValues[1]
            val raw = m.groupValues[2].replace(Regex("\\s+"), "")
            val buf = runCatching { Base64.getDecoder().decode(raw) }.getOrNull()
            if (buf == null || buf.isEmpty()) m.value
            else {
                if (buf.size > MAX_ASSET_BYTES) throw IllegalArgumentException("Egy beágyazott kép túl nagy (${buf.size / 1024} kB).")
                val name = "img-" + sha1hex(buf).take(12) + "." + extForMime(mime)
                if (!assets.containsKey(name)) assets[name] = buf
                "asset:$name"
            }
        }
        return out to assets
    }

    /** Az asset:<név> hivatkozások visszaalakítása data URI-vá. */
    fun unpackDataUris(text: String, assets: Map<String, ByteArray>): String =
        ASSET_RE.replace(text) { m ->
            val b = assets[m.groupValues[1]]
            if (b == null) m.value else "data:${mimeForExt(m.groupValues[1])};base64,${Base64.getEncoder().encodeToString(b)}"
        }

    /* ------------------------------ törlés-jelölők ------------------------------ */
    private fun tombFile(): File = File(root(), "tombstones.json")
    fun tombstones(): Map<String, Pair<String, Long>> {
        val f = tombFile()
        if (!f.exists()) return emptyMap()
        val o = runCatching { Json.parseToJsonElement(f.readText()).jsonObject }.getOrNull() ?: return emptyMap()
        val out = LinkedHashMap<String, Pair<String, Long>>()
        for ((k, v) in o) {
            val vo = v as? JsonObject ?: continue
            out[k] = (if (vo.str("kind") == SLIDES) SLIDES else DOCS) to vo.lng("updatedAt")
        }
        return out
    }
    private fun writeTombstones(t: Map<String, Pair<String, Long>>) {
        val o = buildJsonObject { for ((k, v) in t) put(k, buildJsonObject { put("kind", v.first); put("updatedAt", v.second) }) }
        tombFile().writeText(o.toString())
    }
    fun addTombstone(id: String, kind: String, at: Long = System.currentTimeMillis()) {
        val t = tombstones().toMutableMap(); t[id] = (if (kind == SLIDES) SLIDES else DOCS) to at; writeTombstones(t)
    }
    fun dropTombstone(id: String) {
        val t = tombstones().toMutableMap(); if (t.remove(id) != null) writeTombstones(t)
    }

    /* ------------------------------- lista / olvasás ------------------------------- */
    fun stripHtml(html: String): String = html.replace(Regex("<[^>]+>"), " ").replace(Regex("\\s+"), " ").trim()

    fun list(kind: String): List<StudioItem> {
        val dir = kindDir(kind)
        val out = ArrayList<StudioItem>()
        val names = dir.listFiles { f -> f.isDirectory }?.map { it.name } ?: return out
        for (id in names) {
            val f = fileFor(kind, id)
            if (!f.exists()) continue
            val parsed = runCatching { Json.parseToJsonElement(readZip(f.readBytes()).first).jsonObject }.getOrNull() ?: continue
            val title = parsed.str("title").ifBlank { id }
            val at = parsed.lng("updatedAt").takeIf { it > 0 } ?: f.lastModified()
            if (kind == SLIDES) {
                val slides = parsed.arr("slides")
                out.add(StudioItem(id, kind, title, at, f.length(), slideCount = slides.size))
            } else {
                out.add(StudioItem(id, kind, title, at, f.length(), excerpt = stripHtml(parsed.str("html")).take(140)))
            }
        }
        out.sortByDescending { it.updatedAt }
        return out
    }

    fun exists(kind: String, id: String): Boolean { val sid = safeId(id); return sid.isNotEmpty() && fileFor(kind, sid).exists() }

    fun rawZip(kind: String, id: String): ByteArray? {
        val sid = safeId(id); if (sid.isEmpty()) return null
        val f = fileFor(kind, sid); return if (f.exists()) f.readBytes() else null
    }

    fun loadDoc(id: String): DocModel? {
        val sid = safeId(id); if (sid.isEmpty()) return null
        val f = fileFor(DOCS, sid); if (!f.exists()) return null
        val (jsonText, assets) = runCatching { readZip(f.readBytes()) }.getOrNull() ?: return null
        val o = runCatching { Json.parseToJsonElement(jsonText).jsonObject }.getOrNull() ?: return null
        val th = o.obj("theme")
        val ps = o.obj("pageSetup")
        val pageSetup = normPageSetup(ps.str("size"), ps.str("orientation"), ps.str("margin").toIntOrNull())
        val comments = o.arr("comments").mapIndexedNotNull { i, el ->
            val c = el as? JsonObject ?: return@mapIndexedNotNull null
            val text = c.str("text"); val quote = c.str("quote")
            if (text.isBlank() && quote.isBlank()) return@mapIndexedNotNull null
            DocComment(
                id = c.str("id").ifBlank { "c${i + 1}" }.take(60), quote = quote.take(300), text = text.take(2000),
                author = c.str("author").take(80), at = c.lng("at"), resolved = (c["resolved"] as? JsonPrimitive)?.contentOrNull == "true"
            )
        }.take(200)
        val footnotes = o.arr("footnotes").mapIndexedNotNull { i, el ->
            val x = el as? JsonObject ?: return@mapIndexedNotNull null
            val text = x.str("text"); if (text.isBlank()) return@mapIndexedNotNull null
            Footnote(x.str("id").ifBlank { (i + 1).toString() }.take(20), text.take(2000))
        }.take(300)
        val bookmarks = o.arr("bookmarks").mapIndexed { i, el ->
            val x = el as? JsonObject ?: JsonObject(emptyMap())
            Bookmark(x.str("id").ifBlank { "bm-${i + 1}" }.take(60), x.str("name").ifBlank { "Könyvjelző ${i + 1}" }.take(120))
        }.take(300)
        val tracked = o.arr("trackedChanges").mapIndexedNotNull { i, el ->
            val x = el as? JsonObject ?: return@mapIndexedNotNull null
            val text = x.str("text"); if (text.isBlank()) return@mapIndexedNotNull null
            TrackedChange(x.str("id").ifBlank { "tc-${i + 1}" }.take(60), text.take(4000), x.str("author").take(80), x.lng("at"), x.str("status") == "accepted")
        }.take(300)
        return DocModel(
            id = sid, title = o.str("title").ifBlank { "Névtelen dokumentum" },
            header = o.str("header"), footer = o.str("footer"),
            accent = th.str("accent").ifBlank { "#2f6b4f" },
            html = unpackDataUris(o.str("html"), assets).ifBlank { "<p></p>" },
            createdAt = o.lng("createdAt"), updatedAt = o.lng("updatedAt").takeIf { it > 0 } ?: f.lastModified(),
            watermark = o.str("watermark").take(80), pageSetup = pageSetup, comments = comments,
            footnotes = footnotes, bookmarks = bookmarks, spellLang = if (o.str("spellLang") == "en") "en" else "hu",
            spellCheck = o.str("spellCheck") == "true", hyphenate = o.str("hyphenate") != "false",
            trackChanges = o.str("trackChanges") == "true", tracked = tracked
        )
    }

    fun loadDeck(id: String): DeckModel? {
        val sid = safeId(id); if (sid.isEmpty()) return null
        val f = fileFor(SLIDES, sid); if (!f.exists()) return null
        val (jsonText, assets) = runCatching { readZip(f.readBytes()) }.getOrNull() ?: return null
        val unpacked = runCatching { Json.parseToJsonElement(unpackDataUris(jsonText, assets)).jsonObject }.getOrNull() ?: return null
        val o = unpacked
        val th = o.obj("theme")
        val base = themeOf(th.str("id"))
        val slides = o.arr("slides").mapIndexed { i, el -> parseSlide(el as? JsonObject ?: JsonObject(emptyMap()), i) }
        return DeckModel(
            id = sid, title = o.str("title").ifBlank { "Névtelen diasor" },
            themeId = th.str("id").ifBlank { base.id },
            bg = th.str("bg").ifBlank { base.bg }, fg = th.str("fg").ifBlank { base.fg },
            accent = th.str("accent").ifBlank { base.accent }, accent2 = th.str("accent2").ifBlank { base.accent2 },
            slides = slides.ifEmpty { listOf(parseSlide(JsonObject(emptyMap()), 0)) },
            createdAt = o.lng("createdAt"), updatedAt = o.lng("updatedAt").takeIf { it > 0 } ?: f.lastModified(),
            showNumbers = (o["showNumbers"] as? JsonPrimitive)?.contentOrNull != "false",
            comments = parseComments(o.arr("comments"))
        )
    }

    private fun parseComments(a: JsonArray): List<DocComment> = a.mapIndexedNotNull { i, el ->
        val c = el as? JsonObject ?: return@mapIndexedNotNull null
        val text = c.str("text"); val quote = c.str("quote")
        if (text.isBlank() && quote.isBlank()) null else DocComment(c.str("id").ifBlank { "c${i + 1}" }.take(60), quote.take(300), text.take(2000), c.str("author").take(80), c.lng("at"), c.str("resolved") == "true")
    }.take(200)

    private fun parseSlide(r: JsonObject, i: Int): SlideModel {
        fun col(k: String): JsonObject = r.obj(k)
        val img = r.obj("image"); val q = r.obj("quote"); val c = r.obj("code"); val ch = r.obj("chart"); val tb = r.obj("table")
        val rows = tb.arr("rows").map { row -> (row as? JsonArray)?.strList() ?: emptyList() }
        val layout = r.str("layout").let { if (it in setOf("title", "section", "bullets", "image", "two-col", "quote", "code", "table", "chart", "blank")) it else "bullets" }
        val v = r.obj("video")
        val elements = r.arr("elements").mapIndexed { j, el ->
            val x = el as? JsonObject ?: JsonObject(emptyMap())
            fun n(k: String, d: Float) = x.str(k).toFloatOrNull() ?: d
            SlideElement(x.str("id").ifBlank { "e${j + 1}" }, if (x.str("type") in setOf("text", "image", "video", "shape")) x.str("type") else "text",
                n("x", 120f).coerceIn(-200f, 1480f), n("y", 120f).coerceIn(-200f, 920f), n("w", 360f).coerceIn(24f, 1280f), n("h", 120f).coerceIn(24f, 720f),
                x.str("text").take(2000), x.str("src"), x.str("shape").ifBlank { "rect" }, x.str("color").ifBlank { "#2f6b4f" }, x.str("fill").ifBlank { "#e8f2ec" }, n("fontSize", 34f), x.str("bold") == "true", x.str("align").ifBlank { "left" })
        }.take(80)
        return SlideModel(
            id = r.str("id").ifBlank { "s${i + 1}" }, layout = layout,
            title = r.str("title"), subtitle = r.str("subtitle"), bullets = r.arr("bullets").strList(),
            imageSrc = img.str("src"), imageCaption = img.str("caption"),
            leftTitle = col("left").str("title"), leftBullets = col("left").arr("bullets").strList(), leftText = col("left").str("text"),
            rightTitle = col("right").str("title"), rightBullets = col("right").arr("bullets").strList(), rightText = col("right").str("text"),
            quoteText = q.str("text"), quoteBy = q.str("by"),
            codeLang = c.str("lang"), codeText = c.str("text"),
            tableRows = rows,
            chartType = ch.str("type").ifBlank { "bar" }, chartTitle = ch.str("title"),
            chartLabels = ch.arr("labels").strList(),
            chartValues = ch.arr("values").map { (it as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull() ?: 0.0 },
            notes = r.str("notes"),
            transition = r.str("transition").let { if (it in TRANSITIONS) it else "none" },
            anim = r.str("anim").let { if (it in ANIMS) it else "none" },
            bg = r.str("bg").let { if (Regex("^#[0-9a-fA-F]{3,8}$").matches(it)) it else "" },
            video = SlideVideo(v.str("src"), v.str("poster"), v.str("caption").take(300), v.str("autoplay") != "false", v.str("loop") == "true", v.str("muted") != "false"),
            elements = elements
        )
    }

    private fun writeFile(f: File, bytes: ByteArray) {
        f.parentFile?.mkdirs()
        val tmp = File(f.parentFile, f.name + ".tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(f)) { f.writeBytes(bytes); tmp.delete() }
    }

    /* ------------------------------- TreeDocs mentés ------------------------------- */
    /** A dokumentum mentése: a HTML-ben lévő képek visszakerülnek az assets/ mappába. */
    fun saveDoc(id: String, title: String, html: String): Boolean {
        val sid = safeId(id); if (sid.isEmpty()) return false
        val f = fileFor(DOCS, sid); if (!f.exists()) return false
        val (jsonText, _) = readZip(f.readBytes())
        val o = Json.parseToJsonElement(jsonText).jsonObject.toMutableMap()
        val (packed, assets) = packDataUris(html)
        if (packed.length > MAX_JSON_CHARS) throw IllegalArgumentException("A dokumentum túl nagy.")
        val now = System.currentTimeMillis()
        o["format"] = JsonPrimitive("treedocs"); o["version"] = JsonPrimitive(1); o["id"] = JsonPrimitive(sid)
        o["title"] = JsonPrimitive(title.trim().ifBlank { "Névtelen dokumentum" }.take(200))
        o["html"] = JsonPrimitive(packed)
        o["updatedAt"] = JsonPrimitive(now)
        o["assets"] = buildJsonObject { for ((n, b) in assets) put(n, buildJsonObject { put("mime", JsonPrimitive(mimeForExt(n))); put("size", JsonPrimitive(b.size)) }) }
        writeFile(f, writeZip(DOCS, JsonObject(o).toString(), assets))
        dropTombstone(sid)
        return true
    }

    /* ------------------- TreeDocs 0.6.0: oldalbeállítás, vízjel, megjegyzések ------------------- */
    private fun editDoc(id: String, change: (MutableMap<String, JsonElement>) -> Unit): Boolean {
        val sid = safeId(id); if (sid.isEmpty()) return false
        val f = fileFor(DOCS, sid); if (!f.exists()) return false
        val (jsonText, assets) = readZip(f.readBytes())
        val rootObj = Json.parseToJsonElement(jsonText).jsonObject.toMutableMap()
        change(rootObj)
        rootObj["format"] = JsonPrimitive("treedocs"); rootObj["version"] = JsonPrimitive(1); rootObj["id"] = JsonPrimitive(sid)
        rootObj["updatedAt"] = JsonPrimitive(System.currentTimeMillis())
        writeFile(f, writeZip(DOCS, JsonObject(rootObj).toString(), assets))
        dropTombstone(sid)
        return true
    }

    /** Fejléc, lábléc, vízjel és oldalbeállítás mentése; a null értékű mezők változatlanok maradnak. */
    fun setDocMeta(id: String, header: String? = null, footer: String? = null, watermark: String? = null, pageSetup: PageSetup? = null): Boolean = editDoc(id) { root ->
        if (header != null) root["header"] = JsonPrimitive(header.take(200))
        if (footer != null) root["footer"] = JsonPrimitive(footer.take(200))
        if (watermark != null) root["watermark"] = JsonPrimitive(watermark.take(80))
        if (pageSetup != null) {
            val p = normPageSetup(pageSetup.size, pageSetup.orientation, pageSetup.margin)
            root["pageSetup"] = buildJsonObject { put("size", p.size); put("orientation", p.orientation); put("margin", p.margin) }
        }
    }

    fun setDocComments(id: String, comments: List<DocComment>): Boolean = editDoc(id) { root ->
        root["comments"] = JsonArray(comments.take(200).mapIndexed { i, c ->
            buildJsonObject {
                put("id", c.id.ifBlank { "c${i + 1}" }.take(60)); put("quote", c.quote.take(300)); put("text", c.text.take(2000))
                put("author", c.author.take(80)); put("at", if (c.at > 0) c.at else System.currentTimeMillis()); put("resolved", c.resolved)
            }
        })
    }

    /** Megjegyzés hozzáadása; visszaadja az új megjegyzések számát, vagy -1-et hiba esetén. */
    fun addDocComment(id: String, quote: String, text: String, author: String = ""): Int {
        val doc = loadDoc(id) ?: return -1
        if (doc.comments.size >= 200) return -1
        val c = DocComment(id = "c" + Integer.toHexString((Math.random() * 0xffffff).toInt()), quote = quote.take(300), text = text.take(2000), author = author.take(80), at = System.currentTimeMillis())
        val list = doc.comments + c
        return if (setDocComments(id, list)) list.size else -1
    }

    fun setDocFeatures(id: String, footnotes: List<Footnote>? = null, bookmarks: List<Bookmark>? = null, spellLang: String? = null, spellCheck: Boolean? = null, hyphenate: Boolean? = null, trackChanges: Boolean? = null, tracked: List<TrackedChange>? = null): Boolean = editDoc(id) { root ->
        fun arr(items: List<JsonElement>) = JsonArray(items.take(300))
        if (footnotes != null) root["footnotes"] = arr(footnotes.map { buildJsonObject { put("id", it.id.take(20)); put("text", it.text.take(2000)) } })
        if (bookmarks != null) root["bookmarks"] = arr(bookmarks.map { buildJsonObject { put("id", it.id.take(60)); put("name", it.name.take(120)) } })
        if (spellLang != null) root["spellLang"] = JsonPrimitive(if (spellLang == "en") "en" else "hu")
        if (spellCheck != null) root["spellCheck"] = JsonPrimitive(spellCheck)
        if (hyphenate != null) root["hyphenate"] = JsonPrimitive(hyphenate)
        if (trackChanges != null) root["trackChanges"] = JsonPrimitive(trackChanges)
        if (tracked != null) root["trackedChanges"] = arr(tracked.map { buildJsonObject { put("id", it.id.take(60)); put("text", it.text.take(4000)); put("author", it.author.take(80)); put("at", it.at); put("status", if (it.accepted) "accepted" else "pending") } })
    }

    fun insertFootnote(id: String, text: String): Int {
        val d = loadDoc(id) ?: return -1
        val n = generateSequence(1) { it + 1 }.first { i -> d.footnotes.none { it.id == i.toString() } }
        val f = d.footnotes + Footnote(n.toString(), text.trim().take(2000))
        return if (text.isBlank() || !setDocFeatures(id, footnotes = f)) -1 else n
    }

    fun addTrackedInsertion(id: String, text: String, author: String = ""): Boolean {
        if (text.isBlank()) return false
        val d = loadDoc(id) ?: return false
        val c = TrackedChange("tc-" + Integer.toHexString((Math.random() * 0xffffff).toInt()), text.take(4000), author.take(80), System.currentTimeMillis())
        return setDocFeatures(id, trackChanges = true, tracked = d.tracked + c)
    }

    fun resolveTrackedChanges(id: String, accept: Boolean, changeId: String? = null): Boolean {
        val d = loadDoc(id) ?: return false
        val kept = d.tracked.filter { changeId == null || it.id == changeId }.map { it.copy(accepted = accept) }
        val rest = if (changeId == null) emptyList() else d.tracked.filter { it.id != changeId }
        return setDocFeatures(id, tracked = rest + if (accept) kept else emptyList())
    }

    /* ------------------------------- TreeSlides szerkesztés ------------------------------- */
    private fun editDeck(id: String, change: (MutableMap<String, JsonElement>, MutableList<MutableMap<String, JsonElement>>) -> Unit): Boolean {
        val sid = safeId(id); if (sid.isEmpty()) return false
        val f = fileFor(SLIDES, sid); if (!f.exists()) return false
        val (jsonText, assets) = readZip(f.readBytes())
        val rootObj = Json.parseToJsonElement(jsonText).jsonObject.toMutableMap()
        val mslides = ((rootObj["slides"] as? JsonArray) ?: JsonArray(emptyList()))
            .map { ((it as? JsonObject) ?: JsonObject(emptyMap())).toMutableMap() }.toMutableList()
        change(rootObj, mslides)
        rootObj["format"] = JsonPrimitive("treeslides"); rootObj["version"] = JsonPrimitive(1); rootObj["id"] = JsonPrimitive(sid)
        rootObj["slides"] = JsonArray(mslides.map { JsonObject(it) })
        rootObj["updatedAt"] = JsonPrimitive(System.currentTimeMillis())
        writeFile(f, writeZip(SLIDES, JsonObject(rootObj).toString(), assets))
        dropTombstone(sid)
        return true
    }

    fun renameDeck(id: String, title: String): Boolean = editDeck(id) { root, _ -> root["title"] = JsonPrimitive(title.trim().ifBlank { "Névtelen diasor" }.take(200)) }

    /** Egy dia szöveges mezőinek mentése (cím, alcím, felsorolás, előadói jegyzet). */
    fun saveSlideText(id: String, index: Int, title: String, subtitle: String, bullets: List<String>, notes: String): Boolean = editDeck(id) { _, slides ->
        if (index !in slides.indices) return@editDeck
        val s = slides[index]
        s["title"] = JsonPrimitive(title.take(300))
        s["subtitle"] = JsonPrimitive(subtitle.take(400))
        s["bullets"] = JsonArray(bullets.map { JsonPrimitive(it.take(600)) })
        s["notes"] = JsonPrimitive(notes.take(4000))
    }

    fun addSlide(id: String): Int = run {
        var newIndex = -1
        editDeck(id) { _, slides ->
            if (slides.size >= MAX_SLIDES) return@editDeck
            val n = slides.size + 1
            val s = mutableMapOf<String, JsonElement>(
                "id" to JsonPrimitive("s$n-" + Integer.toHexString((Math.random() * 0xffff).toInt())),
                "layout" to JsonPrimitive("bullets"),
                "title" to JsonPrimitive("Új dia"),
                "subtitle" to JsonPrimitive(""),
                "bullets" to JsonArray(listOf(JsonPrimitive(""))),
                "notes" to JsonPrimitive("")
            )
            slides.add(s); newIndex = slides.size - 1
        }
        newIndex
    }

    fun deleteSlide(id: String, index: Int): Boolean = editDeck(id) { _, slides ->
        if (index !in slides.indices) return@editDeck
        slides.removeAt(index)
        if (slides.isEmpty()) slides.add(mutableMapOf("id" to JsonPrimitive("s1"), "layout" to JsonPrimitive("title"), "title" to JsonPrimitive(""), "bullets" to JsonArray(emptyList())))
    }

    fun moveSlide(id: String, from: Int, to: Int): Boolean = editDeck(id) { _, slides ->
        if (from !in slides.indices || to !in slides.indices || from == to) return@editDeck
        val s = slides.removeAt(from); slides.add(to, s)
    }

    /** TreeSlides 0.6.0: diaszámok ki/be. */
    fun setDeckShowNumbers(id: String, show: Boolean): Boolean = editDeck(id) { root, _ -> root["showNumbers"] = JsonPrimitive(show) }

    private fun elementJson(e: SlideElement) = buildJsonObject {
        put("id", e.id); put("type", e.type); put("x", e.x); put("y", e.y); put("w", e.w); put("h", e.h)
        put("text", e.text.take(2000)); put("src", e.src); put("shape", e.shape); put("color", e.color); put("fill", e.fill); put("fontSize", e.fontSize); put("bold", e.bold); put("align", e.align)
    }

    fun setDeckComments(id: String, comments: List<DocComment>): Boolean = editDeck(id) { root, _ ->
        root["comments"] = JsonArray(comments.take(200).map { buildJsonObject { put("id", it.id); put("quote", it.quote); put("text", it.text); put("author", it.author); put("at", if (it.at > 0) it.at else System.currentTimeMillis()); put("resolved", it.resolved) } })
    }
    fun addDeckComment(id: String, text: String, author: String = "", slide: Int = -1): Boolean {
        val d = loadDeck(id) ?: return false; if (text.isBlank()) return false
        val c = DocComment("c" + Integer.toHexString((Math.random() * 0xffffff).toInt()), if (slide >= 0) "dia:${slide + 1}" else "", text.take(2000), author.take(80), System.currentTimeMillis())
        return setDeckComments(id, d.comments + c)
    }
    fun setSlideVideo(id: String, index: Int, video: SlideVideo): Boolean = editDeck(id) { _, slides ->
        if (index !in slides.indices) return@editDeck
        slides[index]["video"] = buildJsonObject { put("src", video.src); put("poster", video.poster); put("caption", video.caption.take(300)); put("autoplay", video.autoplay); put("loop", video.loop); put("muted", video.muted) }
    }
    fun addSlideElement(id: String, index: Int, element: SlideElement): Boolean = editDeck(id) { _, slides ->
        if (index !in slides.indices) return@editDeck
        val a = (slides[index]["elements"] as? JsonArray)?.toMutableList() ?: mutableListOf()
        if (a.size < 80) a.add(elementJson(element)); slides[index]["elements"] = JsonArray(a)
    }
    fun moveSlideElement(id: String, index: Int, elementId: String, x: Float, y: Float): Boolean = editDeck(id) { _, slides ->
        if (index !in slides.indices) return@editDeck
        val a = (slides[index]["elements"] as? JsonArray)?.map { (it as? JsonObject)?.toMutableMap() ?: mutableMapOf() }?.toMutableList() ?: return@editDeck
        a.firstOrNull { it["id"]?.let { v -> (v as? JsonPrimitive)?.contentOrNull } == elementId }?.apply { put("x", JsonPrimitive(x.coerceIn(-200f, 1480f))); put("y", JsonPrimitive(y.coerceIn(-200f, 920f))) }
        slides[index]["elements"] = JsonArray(a.map { JsonObject(it) })
    }
    fun deleteSlideElement(id: String, index: Int, elementId: String): Boolean = editDeck(id) { _, slides ->
        if (index !in slides.indices) return@editDeck
        slides[index]["elements"] = JsonArray(((slides[index]["elements"] as? JsonArray) ?: JsonArray(emptyList())).filter { (it as? JsonObject)?.str("id") != elementId })
    }

    /**
     * TreeSlides 0.6.0: egy dia áttűnése (transition), belépő animációja (anim) és saját háttere (bg).
     * A null értékű mezők változatlanok maradnak; üres bg törli a dia saját hátterét.
     */
    fun setSlideFx(id: String, index: Int, transition: String? = null, anim: String? = null, bg: String? = null): Boolean {
        val d = loadDeck(id) ?: return false
        if (index !in d.slides.indices) return false
        if (transition != null && transition !in TRANSITIONS) return false
        if (anim != null && anim !in ANIMS) return false
        if (bg != null && bg.isNotEmpty() && !Regex("^#[0-9a-fA-F]{3,8}$").matches(bg)) return false
        return editDeck(id) { _, slides ->
            val s = slides[index]
            if (transition != null) s["transition"] = JsonPrimitive(transition)
            if (anim != null) s["anim"] = JsonPrimitive(anim)
            if (bg != null) s["bg"] = JsonPrimitive(bg)
        }
    }

    /** Új diasor a semmiből (a laptopos starterDeck mintájára). */
    fun createDeck(title: String): String {
        val sid = newId(SLIDES, title)
        val now = System.currentTimeMillis()
        val th = themeOf("forest")
        val slides = listOf(
            mutableMapOf<String, JsonElement>("id" to JsonPrimitive("s1"), "layout" to JsonPrimitive("title"), "title" to JsonPrimitive(title.ifBlank { "Névtelen diasor" }), "subtitle" to JsonPrimitive("Készült a TreeAI TreeSlides stúdiójában"), "bullets" to JsonArray(emptyList())),
            mutableMapOf<String, JsonElement>("id" to JsonPrimitive("s2"), "layout" to JsonPrimitive("bullets"), "title" to JsonPrimitive("Miről lesz szó?"), "bullets" to JsonArray(listOf(JsonPrimitive("Első gondolat"), JsonPrimitive("Második gondolat"), JsonPrimitive("Harmadik gondolat"))))
        )
        val o = buildJsonObject {
            put("format", "treeslides"); put("version", 1); put("id", sid); put("title", title.ifBlank { "Névtelen diasor" })
            put("theme", buildJsonObject { put("id", th.id); put("name", th.name); put("bg", th.bg); put("fg", th.fg); put("accent", th.accent); put("accent2", th.accent2) })
            put("size", buildJsonObject { put("w", 1280); put("h", 720) })
            put("slides", JsonArray(slides.map { JsonObject(it) }))
            put("assets", buildJsonObject { })
            put("createdAt", now); put("updatedAt", now)
        }
        writeFile(fileFor(SLIDES, sid), writeZip(SLIDES, o.toString(), emptyMap()))
        return sid
    }

    /** Új dokumentum a semmiből. */
    fun createDoc(title: String): String {
        val sid = newId(DOCS, title)
        val now = System.currentTimeMillis()
        val t = title.ifBlank { "Névtelen dokumentum" }
        val html = "<h1>${escHtml(t)}</h1><p>Kezdj el írni, vagy nyisd meg a laptopon a TreeDocs stúdiót, és kérd meg a TreeBit/TreeByte-ot, hogy írjon, folytasson, fogalmazzon át vagy készítsen táblázatot.</p>"
        val o = buildJsonObject {
            put("format", "treedocs"); put("version", 1); put("id", sid); put("title", t)
            put("header", ""); put("footer", "")
            put("theme", buildJsonObject { put("accent", "#2f6b4f"); put("font", "system") })
            put("html", html)
            put("assets", buildJsonObject { })
            put("createdAt", now); put("updatedAt", now)
        }
        writeFile(fileFor(DOCS, sid), writeZip(DOCS, o.toString(), emptyMap()))
        return sid
    }

    /* ------------------------------- törlés / import ------------------------------- */
    fun remove(kind: String, id: String, tombstone: Boolean = true) {
        val sid = safeId(id); if (sid.isEmpty()) return
        val dir = File(kindDir(kind), sid); if (dir.exists()) dir.deleteRecursively()
        if (tombstone) addTombstone(sid, kind)
    }

    fun slugify(text: String): String {
        val s = java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFD).replace(Regex("[\\u0300-\\u036f]"), "")
            .lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(24).trim('-')
        return s.ifBlank { "dokumentum" }
    }

    private fun newId(kind: String, title: String): String {
        val pre = if (kind == SLIDES) "deck" else "doc"
        for (i in 0 until 40) {
            val rnd = Integer.toHexString((Math.random() * 0xffff).toInt()).padStart(4, '0')
            val id = "$pre-${slugify(title)}-$rnd"
            if (!File(kindDir(kind), id).exists()) return id
        }
        return "$pre-${slugify(title)}-${System.currentTimeMillis().toString(16)}"
    }

    /**
     * Egy .treedocs / .treeslides csomag importálása a tárba (új azonosítóval).
     * Visszaadja a (fajta, azonosító) párt, vagy null-t, ha a fájl nem érvényes.
     */
    fun importZip(kind: String, bytes: ByteArray, title: String = ""): Pair<String, String>? {
        val (jsonText, assets) = runCatching { readZip(bytes) }.getOrNull() ?: return null
        val o = runCatching { Json.parseToJsonElement(jsonText).jsonObject }.getOrNull() ?: return null
        val t = title.ifBlank { o.str("title") }.ifBlank { if (kind == SLIDES) "Importált diasor" else "Importált dokumentum" }
        val sid = newId(kind, t)
        val now = System.currentTimeMillis()
        val m = o.toMutableMap()
        m["id"] = JsonPrimitive(sid); m["title"] = JsonPrimitive(t.take(200))
        if (kind == DOCS) { m["format"] = JsonPrimitive("treedocs") } else { m["format"] = JsonPrimitive("treeslides") }
        if (m["createdAt"] == null) m["createdAt"] = JsonPrimitive(now)
        m["updatedAt"] = JsonPrimitive(now)
        writeFile(fileFor(kind, sid), writeZip(kind, JsonObject(m).toString(), assets))
        dropTombstone(sid)
        return kind to sid
    }

    /** A felhőszinkronhoz: minden helyi elem és törlés-jelölő. */
    fun syncItems(): Pair<List<StudioItem>, Map<String, Pair<String, Long>>> {
        val items = list(DOCS) + list(SLIDES)
        return items to tombstones()
    }

    /**
     * Távoli csomag alkalmazása: a ZIP-et ellenőrizzük, az updatedAt-ot a távoli időre állítjuk,
     * majd a helyi tárba írjuk. Sérült csomagnál false.
     */
    fun applyRemote(kind: String, id: String, zipBase64: String, updatedAt: Long): Boolean {
        val sid = safeId(id); if (sid.isEmpty()) return false
        val bytes = runCatching { Base64.getDecoder().decode(zipBase64) }.getOrNull() ?: return false
        val (jsonText, assets) = runCatching { readZip(bytes) }.getOrNull() ?: return false
        val o = runCatching { Json.parseToJsonElement(jsonText).jsonObject }.getOrNull() ?: return false
        val at = if (updatedAt > 0) updatedAt else System.currentTimeMillis()
        // 0.6.1: ha a távoli csomag a saját azonosítójával és idejével érkezett, bájtazonosan írjuk le – így a két
        // eszköz ugyanazt a csomagot tárolja, és a szinkron alapvonala (a csomag sha1-je) nem csúszik el.
        if (o.str("id") == sid && o.lng("updatedAt") == at) {
            writeFile(fileFor(kind, sid), bytes)
        } else {
            val m = o.toMutableMap()
            m["id"] = JsonPrimitive(sid)
            m["updatedAt"] = JsonPrimitive(at)
            writeFile(fileFor(kind, sid), writeZip(kind, JsonObject(m).toString(), assets))
        }
        dropTombstone(sid)
        return true
    }
    /**
     * 0.6.1: ütközési másolat – ha ugyanazt a TreeDocs dokumentumot mindkét eszközön módosították (vagy az egyik
     * törölte, a másik módosította), a helyi változat „(ütközés – másik eszköz)” néven új dokumentumként megmarad.
     */
    fun saveConflictCopy(kind: String, id: String, suffix: String = "ütközés – másik eszköz"): StudioItem? {
        val sid = safeId(id); if (sid.isEmpty()) return null
        val f = fileFor(kind, sid); if (!f.exists()) return null
        val (jsonText, assets) = runCatching { readZip(f.readBytes()) }.getOrNull() ?: return null
        val o = runCatching { Json.parseToJsonElement(jsonText).jsonObject }.getOrNull() ?: return null
        val base = o.str("title").ifBlank { if (kind == SLIDES) "Diasor" else "Dokumentum" }
        val title = "$base ($suffix)".take(200)
        val nid = newId(kind, title)
        val now = System.currentTimeMillis()
        val m = o.toMutableMap()
        m["id"] = JsonPrimitive(nid); m["title"] = JsonPrimitive(title)
        m["createdAt"] = JsonPrimitive(now); m["updatedAt"] = JsonPrimitive(now)
        writeFile(fileFor(kind, nid), writeZip(kind, JsonObject(m).toString(), assets))
        dropTombstone(nid)
        return StudioItem(nid, kind, title, now, fileFor(kind, nid).length())
    }

    /* ------------------------------- HTML render ------------------------------- */
    fun escHtml(s: String?): String = (s ?: "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")

    private const val DOC_CSS = """
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #f3f1ea; color: #1f231f; font-family: -apple-system, Roboto, "Segoe UI", sans-serif; }
    .doc { max-width: 820px; margin: 0 auto; padding: 26px 22px 60px; background: #fffdf9; min-height: 100vh; font-size: 16px; line-height: 1.65; }
    .doc h1 { font-size: 30px; line-height: 1.2; margin: 0 0 14px; }
    .doc h2 { font-size: 23px; margin: 22px 0 10px; }
    .doc h3 { font-size: 19px; margin: 18px 0 8px; }
    .doc p { margin: 0 0 12px; }
    .doc ul, .doc ol { padding-left: 24px; margin: 0 0 12px; }
    .doc blockquote { margin: 12px 0; padding: 6px 14px; border-left: 4px solid #2f6b4f; background: #f1f5f1; }
    .doc pre { background: #1d2420; color: #eaf5ee; padding: 12px 14px; border-radius: 10px; overflow-x: auto; font-size: 13px; white-space: pre-wrap; }
    .doc code { font-family: monospace; }
    .doc table { border-collapse: collapse; width: 100%; margin: 10px 0 14px; font-size: 14px; }
    .doc th, .doc td { border: 1px solid #cfd6cf; padding: 6px 8px; text-align: left; vertical-align: top; }
    .doc th { background: #eef3ef; }
    .doc img { max-width: 100%; height: auto; border-radius: 8px; }
    .doc .page-break { height: 0; border-top: 2px dashed #c9c3b5; margin: 24px 0; page-break-after: always; }
    .doc .toc { background: #f4f6f3; border: 1px solid #dfe5df; border-radius: 10px; padding: 10px 14px; margin: 0 0 16px; }
    .doc .toc-title { font-weight: 700; margin-bottom: 4px; }
    .doc .toc-item { display: block; color: #2f6b4f; text-decoration: none; padding: 1px 0; }
    .doc .toc-item.lvl2 { padding-left: 14px; font-size: 14px; }
    .doc .toc-item.lvl3 { padding-left: 28px; font-size: 13px; }
    .doc-footnotes { margin-top: 26px; padding-top: 10px; border-top: 1px solid #cfdad4; font-size: 0.9em; color: #36443c; }
    .doc-footnotes ol { padding-left: 22px; margin: 0; }
    .doc-wm { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-32deg); font-size: 76px; font-weight: 800; letter-spacing: 4px; color: #1c2420; opacity: 0.10; white-space: nowrap; pointer-events: none; z-index: 9; font-family: Arial, sans-serif; }
    """

    /** A dokumentum teljes HTML-je a WebView-ba (szerkeszthető módban a törzs contenteditable). */
    fun renderDocHtml(doc: DocModel, editable: Boolean = false): String {
        val edit = if (editable) " contenteditable=\"true\" spellcheck=\"false\"" else ""
        val ps = normPageSetup(doc.pageSetup.size, doc.pageSetup.orientation, doc.pageSetup.margin)
        val wh = when (ps.size) { "Letter" -> 216 to 279; "A5" -> 148 to 210; "A3" -> 297 to 420; else -> 210 to 297 }
        val wmm = if (ps.orientation == "landscape") wh.second else wh.first
        val wm = doc.watermark.trim()
        // A képernyőn a telefonhoz igazodó szélesség és margó marad; nyomtatáskor a valódi lapméret és margó érvényesül.
        val pageCss = "@page { size: ${ps.size} ${ps.orientation}; margin: ${ps.margin}mm; }" +
            " .doc { max-width: ${wmm}mm; }" +
            " @media print { .doc { max-width: none; padding: 0; } }"
        val footnotesHtml = if (doc.footnotes.isEmpty()) "" else "<section class=\"doc-footnotes\"><strong>Lábjegyzetek</strong><ol>" + doc.footnotes.joinToString("") { "<li value=\"${escHtml(it.id)}\">${escHtml(it.text).replace("\n", "<br>")}</li>" } + "</ol></section>"
        return "<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
            "<title>${escHtml(doc.title)}</title><style>$DOC_CSS$pageCss</style></head><body>" +
            "<article class=\"doc\" id=\"doc\"$edit>${doc.html}$footnotesHtml</article>" +
            (if (wm.isNotBlank()) "<div class=\"doc-wm\">${escHtml(wm)}</div>" else "") +
            "</body></html>"
    }

    private const val DECK_PRINT_CSS = """
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .slide { width: 100%; height: 100vh; page-break-after: always; break-after: page; padding: 9% 8%; display: flex; flex-direction: column; justify-content: center; position: relative; overflow: hidden; }
    .s-title { font-size: 34px; line-height: 1.15; font-weight: 800; margin: 0 0 16px; }
    h1 { font-size: 46px; line-height: 1.1; margin: 0 0 14px; font-weight: 800; }
    .s-sub { font-size: 20px; opacity: 0.82; margin: 0; }
    ul { margin: 0; padding-left: 28px; font-size: 22px; line-height: 1.5; }
    li { margin: 8px 0; }
    blockquote { font-size: 28px; line-height: 1.35; font-style: italic; margin: 0; padding-left: 20px; border-left: 6px solid currentColor; }
    .s-by { font-size: 18px; opacity: 0.75; margin-top: 16px; font-style: normal; }
    pre { background: rgba(0,0,0,0.35); color: #eaf5ee; padding: 18px 22px; border-radius: 12px; font-size: 17px; line-height: 1.45; white-space: pre-wrap; font-family: monospace; margin: 0; }
    table { width: 100%; border-collapse: collapse; font-size: 18px; }
    th, td { border: 1px solid currentColor; padding: 8px 10px; text-align: left; }
    .s-img { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; }
    .s-img img { max-width: 100%; max-height: 58vh; object-fit: contain; border-radius: 10px; }
    .s-cap { font-size: 15px; opacity: 0.8; }
    .s-cols { display: flex; gap: 30px; flex: 1; min-height: 0; }
    .s-cols > div { flex: 1; }
    .s-cols h3 { font-size: 22px; margin: 0 0 8px; }
    .s-cols ul { font-size: 18px; }
    .s-cols p { font-size: 17px; line-height: 1.5; }
    .s-chart-title { font-size: 17px; opacity: 0.85; margin-bottom: 6px; text-align: center; }
    .s-chart svg { max-width: 100%; max-height: 56vh; }
    .s-chart { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
    .s-num { position: absolute; right: 36px; bottom: 24px; font-size: 15px; opacity: 0.55; }
    """

    private fun slideBodyHtml(s: SlideModel): String {
        val sb = StringBuilder()
        when (s.layout) {
            "title" -> { sb.append("<h1>${escHtml(s.title)}</h1>"); if (s.subtitle.isNotBlank()) sb.append("<p class=\"s-sub\">${escHtml(s.subtitle)}</p>") }
            "section" -> { sb.append("<div class=\"s-title\">${escHtml(s.title)}</div>"); if (s.subtitle.isNotBlank()) sb.append("<p class=\"s-sub\">${escHtml(s.subtitle)}</p>") }
            "image" -> {
                if (s.title.isNotBlank()) sb.append("<div class=\"s-title\">${escHtml(s.title)}</div>")
                if (s.imageSrc.isNotBlank()) sb.append("<div class=\"s-img\"><img src=\"${escHtml(s.imageSrc)}\">${if (s.imageCaption.isNotBlank()) "<div class=\"s-cap\">${escHtml(s.imageCaption)}</div>" else ""}</div>")
            }
            "two-col" -> {
                if (s.title.isNotBlank()) sb.append("<div class=\"s-title\">${escHtml(s.title)}</div>")
                sb.append("<div class=\"s-cols\"><div>")
                if (s.leftTitle.isNotBlank()) sb.append("<h3>${escHtml(s.leftTitle)}</h3>")
                if (s.leftBullets.any { it.isNotBlank() }) sb.append("<ul>${s.leftBullets.filter { it.isNotBlank() }.joinToString("") { "<li>${escHtml(it)}</li>" }}</ul>")
                if (s.leftText.isNotBlank()) sb.append("<p>${escHtml(s.leftText)}</p>")
                sb.append("</div><div>")
                if (s.rightTitle.isNotBlank()) sb.append("<h3>${escHtml(s.rightTitle)}</h3>")
                if (s.rightBullets.any { it.isNotBlank() }) sb.append("<ul>${s.rightBullets.filter { it.isNotBlank() }.joinToString("") { "<li>${escHtml(it)}</li>" }}</ul>")
                if (s.rightText.isNotBlank()) sb.append("<p>${escHtml(s.rightText)}</p>")
                sb.append("</div></div>")
            }
            "quote" -> { sb.append("<blockquote>${escHtml(s.quoteText)}</blockquote>"); if (s.quoteBy.isNotBlank()) sb.append("<div class=\"s-by\">– ${escHtml(s.quoteBy)}</div>") }
            "code" -> { if (s.title.isNotBlank()) sb.append("<div class=\"s-title\">${escHtml(s.title)}</div>"); sb.append("<pre>${escHtml(s.codeText)}</pre>") }
            "table" -> {
                if (s.title.isNotBlank()) sb.append("<div class=\"s-title\">${escHtml(s.title)}</div>")
                sb.append("<table>")
                s.tableRows.forEachIndexed { ri, row -> sb.append("<tr>"); row.forEach { cell -> sb.append(if (ri == 0) "<th>${escHtml(cell)}</th>" else "<td>${escHtml(cell)}</td>") }; sb.append("</tr>") }
                sb.append("</table>")
            }
            "chart" -> {
                if (s.title.isNotBlank()) sb.append("<div class=\"s-title\">${escHtml(s.title)}</div>")
                if (s.chartTitle.isNotBlank()) sb.append("<div class=\"s-chart-title\">${escHtml(s.chartTitle)}</div>")
                sb.append("<div class=\"s-chart\">${chartSvg(s.chartType, s.chartLabels, s.chartValues, 640, 360)}</div>")
            }
            "blank" -> {}
            else -> {
                if (s.title.isNotBlank()) sb.append("<div class=\"s-title\">${escHtml(s.title)}</div>")
                if (s.bullets.any { it.isNotBlank() }) sb.append("<ul>${s.bullets.filter { it.isNotBlank() }.joinToString("") { "<li>${escHtml(it)}</li>" }}</ul>")
            }
        }
        return sb.toString()
    }

    /** Diagram SVG (oszlop, vonal, kör) a nyomtatáshoz és a megosztáshoz – a laptopos chartSvg mintájára. */
    fun chartSvg(type: String, labels: List<String>, values: List<Double>, w: Int = 640, h: Int = 360): String {
        if (values.isEmpty()) return ""
        val max = (values.maxOrNull() ?: 1.0).let { if (it <= 0.0) 1.0 else it }
        val sb = StringBuilder("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 $w $h\" width=\"$w\" height=\"$h\">")
        if (type == "pie") {
            val total = values.sum().let { if (it <= 0.0) 1.0 else it }
            val cx = w / 2.0; val cy = h / 2.0; val r = minOf(w, h) * 0.38
            var a0 = -Math.PI / 2
            val colors = listOf("#57c98a", "#f2c14e", "#6aa9ff", "#ff8a65", "#ba68c8", "#4db6ac", "#e57373", "#9ccc65")
            values.forEachIndexed { i, v ->
                val a1 = a0 + 2 * Math.PI * (v / total)
                val x0 = cx + r * Math.cos(a0); val y0 = cy + r * Math.sin(a0)
                val x1 = cx + r * Math.cos(a1); val y1 = cy + r * Math.sin(a1)
                val large = if (a1 - a0 > Math.PI) 1 else 0
                sb.append("<path d=\"M%.1f %.1f L%.1f %.1f A%.1f %.1f 0 %d 1 %.1f %.1f Z\" fill=\"%s\"/>".format(cx, cy, x0, y0, r, r, large, x1, y1, colors[i % colors.size]))
                a0 = a1
            }
        } else {
            val pad = 28.0; val bottom = h - 34.0
            val plotW = w - pad * 2; val plotH = h - 56.0
            // tengely
            sb.append("<line x1=\"%.1f\" y1=\"%.1f\" x2=\"%.1f\" y2=\"%.1f\" stroke=\"currentColor\" stroke-opacity=\"0.35\"/>".format(pad, bottom, w - pad, bottom))
            val n = values.size
            val step = plotW / n
            if (type == "line") {
                val pts = values.mapIndexed { i, v -> "%.1f,%.1f".format(pad + step * (i + 0.5), bottom - plotH * (v / max)) }
                sb.append("<polyline fill=\"none\" stroke=\"#57c98a\" stroke-width=\"5\" points=\"${pts.joinToString(" ")}\"/>")
                values.forEachIndexed { i, v -> sb.append("<circle cx=\"%.1f\" cy=\"%.1f\" r=\"6\" fill=\"#57c98a\"/>".format(pad + step * (i + 0.5), bottom - plotH * (v / max))) }
            } else {
                val bw = step * 0.6
                values.forEachIndexed { i, v ->
                    val bh = plotH * (v / max)
                    sb.append("<rect x=\"%.1f\" y=\"%.1f\" width=\"%.1f\" height=\"%.1f\" rx=\"6\" fill=\"#57c98a\"/>".format(pad + step * i + (step - bw) / 2, bottom - bh, bw, bh))
                }
            }
            labels.forEachIndexed { i, l ->
                if (i < n) sb.append("<text x=\"%.1f\" y=\"%.1f\" font-size=\"16\" text-anchor=\"middle\" fill=\"currentColor\">%s</text>".format(pad + step * (i + 0.5), h - 12.0, escHtml(l.take(10))))
            }
        }
        sb.append("</svg>")
        return sb.toString()
    }

    /** A diasor nyomtatható HTML-je (minden dia külön lapon, a témaszínekkel). */
    fun renderDeckPrintHtml(deck: DeckModel): String {
        val sb = StringBuilder()
        sb.append("<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>${escHtml(deck.title)}</title><style>$DECK_PRINT_CSS</style></head><body>")
        deck.slides.forEachIndexed { i, s ->
            val bg = s.bg.ifBlank { deck.bg }
            val num = if (deck.showNumbers) "<div class=\"s-num\">${i + 1} / ${deck.slides.size}</div>" else ""
            sb.append("<section class=\"slide\" style=\"background:${escHtml(bg)};color:${escHtml(deck.fg)};\">${slideBodyHtml(s)}$num</section>")
        }
        sb.append("</body></html>")
        return sb.toString()
    }

    /** A dokumentum megosztható HTML-je (ugyanaz, mint a nyomtatási nézet). */
    fun renderDocPrintHtml(doc: DocModel): String = renderDocHtml(doc, editable = false)

    /* ------------------------------- titkosított szinkron boríték ------------------------------- */
    /** Ugyanaz a boríték, mint a laptop docs-sync.js-ében: RelayCrypto.seal (iv|tag|ct, base64url) + PBKDF2 kulcs. */
    fun sealEnvelope(code: String, kind: String, title: String, updatedAt: Long, zipBase64: String): String {
        val payload = buildJsonObject {
            put("kind", if (kind == SLIDES) SLIDES else DOCS); put("title", title); put("updatedAt", updatedAt); put("zip", zipBase64)
        }.toString()
        return RelayCrypto.seal(payload, key(code))
    }
    fun openEnvelope(code: String, ct: String): Triple<String, String, String> { // kind, title, zipBase64
        val o = Json.parseToJsonElement(RelayCrypto.open(ct, key(code))).jsonObject
        return Triple(if (o.str("kind") == SLIDES) SLIDES else DOCS, o.str("title"), o.str("zip"))
    }
    private fun key(code: String): ByteArray = hu.treeai.android.sync.CloudNotes.key(code)
}
