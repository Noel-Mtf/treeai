package hu.treeai.android.pages

import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.sha256
import hu.treeai.android.remote.FirestoreClient
import java.text.Normalizer
import java.util.Locale
import kotlin.random.Random

/**
 * TreeAI Android – közzététel a telefonról (1.0.15).
 *
 * A laptopos `src/main/pages.js` formátumát követi pontosan, hogy a telefonon közzétett
 * oldal / játék / TreeApp ugyanúgy jelenjen meg a https://treeai-app.web.app/pages/<id> címen:
 *   - `treeaiPages/<id>`: leíró dokumentum (cím, leírás, verzió, darabszám, méret, sha, owner, uid,
 *     időpontok, valamint a stúdió jelölései: kind, genre, mode, emoji, accent, appId, …)
 *   - `treeaiPages/<id>/chunks/<i>`: legfeljebb ~650 kB-os darabok ({ i, data, page })
 * A Hostingon lévő statikus betöltő ezekből állítja össze és mutatja meg az oldalt.
 */
interface FsSink {
    fun set(path: String, docId: String, fields: Map<String, Any?>)
    fun delete(path: String, docId: String)
}

/** Éles Firestore-írás a meglévő REST klienssel (anonim bejelentkezés). */
class ClientSink(private val client: FirestoreClient) : FsSink {
    override fun set(path: String, docId: String, fields: Map<String, Any?>) = client.setPath(path, docId, fields)
    override fun delete(path: String, docId: String) = client.deletePath(path, docId)
}

data class PublishResult(
    val id: String,
    val url: String,
    val version: Int,
    val chunks: Int,
    val size: Long,
    val sha: String
)

object Publish {
    const val COLLECTION = Pages.COLLECTION
    const val CHUNK_BYTES = 650_000
    const val MAX_BYTES = 9 * 1024 * 1024
    const val MAX_TITLE = 80
    const val MAX_DESC = 300

    /** A visszavonás után is megtartott stúdió-jelölések (a laptopos pages.js listája). */
    val KEEP_KEYS = listOf("kind", "genre", "mode", "emoji", "accent", "accent2", "gameId", "appId", "appName", "screens", "tdType", "treedId", "triangles")

    fun hex(b: ByteArray): String {
        val sb = StringBuilder(b.size * 2)
        for (x in b) sb.append(String.format("%02x", x.toInt() and 0xff))
        return sb.toString()
    }

    /** A csomag ellenőrző összege: sha256 első 24 hex karaktere (mint a laptopon). */
    fun sha24(html: String): String = hex(sha256(html)).take(24)

    fun byteSize(html: String): Long = html.toByteArray(Charsets.UTF_8).size.toLong()

    /** URL-barát azonosító-töredék: ékezetek nélküli kisbetű, csak a-z0-9 és kötőjel. */
    fun slug(text: String, fallback: String = "oldal"): String {
        val norm = Normalizer.normalize(text, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
        val s = norm.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-").trim('-').take(40).trim('-')
        return s.ifBlank { fallback }
    }

    /** Rövid, olvasható azonosító: „kertinaplo-a3f9”. */
    fun newId(base: String, random: Random = Random.Default): String =
        slug(base) + "-" + hex(ByteArray(2) { random.nextInt(256).toByte() })

    /** Legalább egy HTML-jellegű tag vagy doctype legyen benne – különben nem oldal. */
    fun looksLikeHtml(text: String): Boolean =
        Regex("<(!doctype\\s+html|html|head|body|script|style|div|main|section|canvas|svg|h1|p)\\b", RegexOption.IGNORE_CASE)
            .containsMatchIn(text.take(6000))

    /** A szöveg darabolása UTF-8-ban legfeljebb [maxBytes] bájos darabokra (surrogate pár nem törik el). */
    fun chunkText(str: String, maxBytes: Int = CHUNK_BYTES): List<String> {
        val s = str
        if (s.isEmpty()) return listOf("")
        val limit = maxBytes.coerceAtLeast(4)
        val out = ArrayList<String>()
        var start = 0
        val n = s.length
        while (start < n) {
            var end = start
            var bytes = 0
            while (end < n) {
                val cp = s.codePointAt(end)
                val b = utf8Len(cp)
                if (bytes + b > limit && end > start) break
                bytes += b
                end += Character.charCount(cp)
            }
            if (end == start) end = start + Character.charCount(s.codePointAt(start))
            out.add(s.substring(start, end))
            start = end
        }
        return out
    }

    private fun utf8Len(cp: Int): Int = when {
        cp < 0x80 -> 1
        cp < 0x800 -> 2
        cp < 0x10000 -> 3
        else -> 4
    }

    fun joinChunks(chunks: List<String>): String = chunks.joinToString("")

    /** A leíró dokumentum mezői – a laptopos `remoteFields()` megfelelője. */
    fun remoteFields(
        id: String,
        title: String,
        description: String,
        published: Boolean,
        version: Int,
        chunks: Int,
        size: Long,
        sha: String,
        uid: String,
        owner: String,
        updatedAt: Long,
        publishedAt: Long,
        extra: Map<String, Any?> = emptyMap()
    ): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        for ((k, v) in extra) if (v != null) m[k] = v
        m["id"] = id
        m["title"] = title
        m["description"] = description
        m["url"] = Pages.publicUrl(id)
        m["published"] = published
        m["version"] = version
        m["chunks"] = chunks
        m["size"] = size
        m["sha"] = sha
        m["uid"] = uid
        m["owner"] = owner
        m["updatedAt"] = updatedAt
        m["publishedAt"] = publishedAt
        return m
    }

    /**
     * Közzététel vagy újraközzététel: előbb a darabok, utána a leíró dokumentum (így a betöltő
     * soha nem lát félkész oldalt), végül a már nem kellő régi darabok törlése.
     */
    fun publish(
        sink: FsSink,
        id: String,
        title: String,
        description: String,
        html: String,
        extra: Map<String, Any?> = emptyMap(),
        prevVersion: Int = 0,
        prevChunks: Int = 0,
        prevPublishedAt: Long = 0L,
        owner: String = "",
        uid: String = "",
        now: Long = System.currentTimeMillis()
    ): PublishResult {
        require(id.isNotBlank()) { "Hiányzik az azonosító." }
        require(html.isNotBlank()) { "Az oldal tartalma üres." }
        val bytes = byteSize(html)
        require(bytes <= MAX_BYTES) {
            "A fájl túl nagy a közzétételhez (${fmtBytes(bytes)}). Legfeljebb 9 MB-os HTML tölthető fel a telefonról."
        }
        val chunks = chunkText(html, CHUNK_BYTES)
        val sha = sha24(html)
        val version = prevVersion + 1
        for (i in chunks.indices) {
            sink.set("$COLLECTION/$id/chunks", i.toString(), mapOf("i" to i, "data" to chunks[i], "page" to id))
        }
        var i = chunks.size
        while (i < prevChunks) {
            runCatching { sink.delete("$COLLECTION/$id/chunks", i.toString()) }
            i++
        }
        val fields = remoteFields(
            id = id,
            title = title.trim().take(MAX_TITLE).ifBlank { id },
            description = description.trim().take(MAX_DESC),
            published = true,
            version = version,
            chunks = chunks.size,
            size = bytes,
            sha = sha,
            uid = uid,
            owner = owner,
            updatedAt = now,
            publishedAt = if (prevPublishedAt > 0L) prevPublishedAt else now,
            extra = extra
        )
        sink.set(COLLECTION, id, fields)
        return PublishResult(id, Pages.publicUrl(id), version, chunks.size, bytes, sha)
    }

    /** Visszavonás: a darabok törlődnek, a dokumentum `published = false` lesz, a jelölések megmaradnak. */
    fun unpublish(
        sink: FsSink,
        id: String,
        title: String,
        description: String,
        prevVersion: Int,
        prevSize: Long,
        prevSha: String,
        prevChunks: Int,
        prevPublishedAt: Long,
        extra: Map<String, Any?> = emptyMap(),
        owner: String = "",
        uid: String = "",
        now: Long = System.currentTimeMillis()
    ) {
        for (i in 0 until prevChunks) runCatching { sink.delete("$COLLECTION/$id/chunks", i.toString()) }
        val keep = LinkedHashMap<String, Any?>()
        for (k in KEEP_KEYS) { val v = extra[k]; if (v != null && v != "") keep[k] = v }
        val fields = remoteFields(
            id = id, title = title, description = description, published = false, version = prevVersion,
            chunks = 0, size = prevSize, sha = prevSha, uid = uid, owner = owner,
            updatedAt = now, publishedAt = prevPublishedAt, extra = keep
        )
        sink.set(COLLECTION, id, fields)
    }

    /** Teljes törlés: a darabok és a leíró dokumentum is. */
    fun remove(sink: FsSink, id: String, prevChunks: Int) {
        for (i in 0 until prevChunks) runCatching { sink.delete("$COLLECTION/$id/chunks", i.toString()) }
        sink.delete(COLLECTION, id)
    }

    /** Érthető hibaüzenet a közzététel hibáira (a laptopos pages.js mintájára). */
    fun friendlyError(e: Throwable): String {
        val msg = e.message ?: e.javaClass.simpleName
        return when {
            Regex("PERMISSION_DENIED|permission|403", RegexOption.IGNORE_CASE).containsMatchIn(msg) ->
                "A közzétételt a Firestore-szabályok elutasították. A treeaiPages gyűjteménynek engednie kell a bejelentkezett felhasználó írását."
            Regex("Unable to resolve host|Failed to connect|timeout|időtúllépés|ECONNREFUSED|ENOTFOUND", RegexOption.IGNORE_CASE).containsMatchIn(msg) ->
                "A közzétételhez nincs internetkapcsolat (vagy a Firestore nem érhető el): $msg"
            Regex("Anonim bejelentkezés|Token frissítés|Hitelesítés", RegexOption.IGNORE_CASE).containsMatchIn(msg) ->
                "Nem sikerült a névtelen Firebase-bejelentkezés a közzétételhez: $msg"
            else -> msg
        }
    }
}
