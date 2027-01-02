package hu.treeai.android.pages

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import hu.treeai.android.core.AppJson
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.data.Db
import hu.treeai.android.games.Games
import hu.treeai.android.remote.FirestoreClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File

/**
 * Egy telefonról közzétett (vagy közzétételre előkészített) oldal / játék / TreeApp.
 * A HTML a telefonon marad (`filesDir/publish/<id>.html`), innen megy fel a Firestore-ba.
 */
@Serializable
data class PhonePubItem(
    val id: String,
    val kind: String = "page",          // "page" | "game" | "app"
    val title: String = "",
    val description: String = "",
    val emoji: String = "",
    val accent: String = "",
    val accent2: String = "",
    val genre: String = "",
    val mode: String = "",              // játék: "2d" | "3d"
    val sourcePath: String = "",        // a telefonon lévő HTML másolata
    val screens: Int = 0,               // TreeApp: képernyők száma
    val published: Boolean = false,
    val version: Int = 0,
    val chunks: Int = 0,
    val size: Long = 0L,
    val sha: String = "",
    val url: String = "",
    val publishedAt: Long = 0L,
    val updatedAt: Long = 0L
) {
    fun kindLabel(): String = when (kind) {
        "game" -> "Játék"
        "app" -> "TreeApp"
        "treed" -> "3D modell"
        else -> "Weboldal"
    }

    /** A treeaiPages dokumentumba írandó stúdió-jelölések – a laptopos pages.js szerint. */
    fun extraFields(): Map<String, Any?> = when (kind) {
        "game" -> mapOf(
            "kind" to "game",
            "genre" to genre.ifBlank { "Játék" },
            "mode" to if (mode == "3d") "3d" else "2d",
            "emoji" to emoji.ifBlank { if (mode == "3d") "🧊" else "🎮" },
            "accent" to accent.ifBlank { Games.DEFAULT_ACCENT },
            "accent2" to accent2.ifBlank { Games.DEFAULT_ACCENT2 },
            "gameId" to id
        )
        "treed" -> mapOf(
            "kind" to "treed",
            "tdType" to "model",
            "treedId" to id,
            "emoji" to emoji.ifBlank { "🧊" },
            "accent" to accent.ifBlank { "#1a1050" },
            "accent2" to accent2.ifBlank { "#b28bff" }
        )
        "app" -> mapOf(
            "kind" to "app",
            "appId" to id,
            "appName" to title.ifBlank { id },
            "emoji" to emoji.ifBlank { "📱" },
            "accent" to accent.ifBlank { "#2563eb" },
            "screens" to screens
        )
        else -> emptyMap()
    }

    /** Az állapotsor a listához: „v2 · 148 kB · közzétéve 2 perce” vagy „piszkozat”. */
    fun statusLine(): String {
        val parts = ArrayList<String>()
        if (published) {
            if (version > 0) parts.add("v$version")
            if (size > 0) parts.add(fmtBytes(size))
            if (publishedAt > 0) parts.add("közzétéve " + fmtRelative(publishedAt))
        } else {
            parts.add("piszkozat – még nincs közzétéve")
            if (size > 0) parts.add(fmtBytes(size))
        }
        return parts.joinToString(" · ")
    }
}

/**
 * A telefonról közzétett dolgok nyilvántartása (JSON a db mappában) + a közzététel lépései.
 * A tiszta függvények (upsertList, removeList, find, encode, load, publishWith, unpublishWith) tesztelhetők.
 */
object PhonePub {
    private const val FILE = "phonepub.json"
    private val ser = ListSerializer(PhonePubItem.serializer())

    var items: List<PhonePubItem> by mutableStateOf(emptyList())
        private set
    private var loaded = false

    /* ------------------------------ tiszta rész ------------------------------ */

    fun encode(list: List<PhonePubItem>): String = AppJson.encodeToString(ser, list)

    fun decode(text: String): List<PhonePubItem> =
        runCatching { AppJson.decodeFromString(ser, text) }.getOrElse { emptyList() }

    fun upsertList(list: List<PhonePubItem>, item: PhonePubItem): List<PhonePubItem> = list.filter { it.id != item.id } + item

    fun removeList(list: List<PhonePubItem>, id: String): List<PhonePubItem> = list.filter { it.id != id }

    fun find(list: List<PhonePubItem>, ref: String): PhonePubItem? {
        val r = ref.trim()
        if (r.isEmpty()) return null
        return list.firstOrNull { it.id == r }
            ?: list.firstOrNull { it.title.equals(r, ignoreCase = true) }
            ?: list.firstOrNull { it.title.isNotBlank() && r.contains(it.title, ignoreCase = true) }
            ?: list.firstOrNull { it.title.isNotBlank() && it.title.contains(r, ignoreCase = true) }
    }

    fun byKind(list: List<PhonePubItem>, kind: String): List<PhonePubItem> =
        list.filter { it.kind == kind }.sortedByDescending { it.updatedAt }

    /** Közzététel egy tetszőleges sinkre (élesben Firestore, tesztben memória). Visszaadja a frissített elemet. */
    fun publishWith(
        sink: FsSink,
        item: PhonePubItem,
        html: String,
        syncCode: String = "",
        uid: String = "",
        now: Long = System.currentTimeMillis()
    ): PhonePubItem {
        val r = Publish.publish(
            sink = sink,
            id = item.id,
            title = item.title,
            description = item.description,
            html = html,
            extra = item.extraFields(),
            prevVersion = item.version,
            prevChunks = item.chunks,
            prevPublishedAt = item.publishedAt,
            owner = Pages.ownerHash(syncCode),
            uid = uid,
            now = now
        )
        return item.copy(
            published = true,
            version = r.version,
            chunks = r.chunks,
            size = r.size,
            sha = r.sha,
            url = r.url,
            publishedAt = if (item.publishedAt > 0) item.publishedAt else now,
            updatedAt = now
        )
    }

    fun unpublishWith(
        sink: FsSink,
        item: PhonePubItem,
        syncCode: String = "",
        uid: String = "",
        now: Long = System.currentTimeMillis()
    ): PhonePubItem {
        Publish.unpublish(
            sink = sink,
            id = item.id,
            title = item.title,
            description = item.description,
            prevVersion = item.version,
            prevSize = item.size,
            prevSha = item.sha,
            prevChunks = item.chunks,
            prevPublishedAt = item.publishedAt,
            extra = item.extraFields(),
            owner = Pages.ownerHash(syncCode),
            uid = uid,
            now = now
        )
        return item.copy(published = false, chunks = 0, updatedAt = now)
    }

    fun deleteWith(sink: FsSink, item: PhonePubItem) {
        Publish.remove(sink, item.id, item.chunks)
    }

    /* ------------------------------ tároló ------------------------------ */

    private fun file(): File = File(Db.root, FILE).also { it.parentFile?.mkdirs() }

    private fun ensureLoaded() {
        if (loaded) return
        loaded = true
        items = runCatching { if (file().exists()) decode(file().readText()) else emptyList() }.getOrElse { emptyList() }
    }

    private fun persist() {
        runCatching {
            val f = file()
            val tmp = File(f.parentFile, "$FILE.tmp")
            tmp.writeText(encode(items))
            if (!tmp.renameTo(f)) { f.writeText(encode(items)); tmp.delete() }
        }
    }

    fun all(): List<PhonePubItem> { ensureLoaded(); return items }

    fun ofKind(kind: String): List<PhonePubItem> = byKind(all(), kind)

    fun byId(id: String): PhonePubItem? = all().firstOrNull { it.id == id }

    fun find(ref: String): PhonePubItem? = find(all(), ref)

    /** Elmenti (vagy frissíti) az elemet a nyilvántartásban. */
    fun save(item: PhonePubItem) {
        ensureLoaded()
        items = upsertList(items, item)
        persist()
    }

    fun forget(id: String) {
        ensureLoaded()
        items = removeList(items, id)
        persist()
    }

    /* ------------------------------ HTML tároló ------------------------------ */

    fun publishDir(): File = File(Db.appContext.filesDir, "publish").apply { mkdirs() }

    fun htmlPath(id: String): File = File(publishDir(), "$id.html")

    /** A HTML helyi mentése (a feltöltött fájl vagy a generált app) – visszaadja az útvonalat. */
    fun saveHtml(id: String, html: String): String {
        val f = htmlPath(id)
        f.writeText(html)
        return f.absolutePath
    }

    fun readHtml(path: String): String? = runCatching { File(path).takeIf { it.exists() }?.readText() }.getOrNull()

    fun readItemHtml(item: PhonePubItem): String? = readHtml(item.sourcePath)

    /* ------------------------------ éles műveletek ------------------------------ */

    /** Közzététel / újraközzététel a Firestore-ba, majd a nyilvántartás frissítése. */
    suspend fun publishNow(item: PhonePubItem, html: String, syncCode: String): PhonePubItem = withContext(Dispatchers.IO) {
        val client = FirestoreClient()
        client.ensureToken()
        val out = publishWith(ClientSink(client), item, html, syncCode, client.currentUid, System.currentTimeMillis())
        save(out)
        out
    }

    suspend fun unpublishNow(item: PhonePubItem, syncCode: String): PhonePubItem = withContext(Dispatchers.IO) {
        val client = FirestoreClient()
        client.ensureToken()
        val out = unpublishWith(ClientSink(client), item, syncCode, client.currentUid, System.currentTimeMillis())
        save(out)
        out
    }

    suspend fun deleteNow(item: PhonePubItem): Unit = withContext(Dispatchers.IO) {
        val client = FirestoreClient()
        client.ensureToken()
        deleteWith(ClientSink(client), item)
        forget(item.id)
        runCatching { if (item.sourcePath.isNotBlank()) File(item.sourcePath).delete() }
    }
}
