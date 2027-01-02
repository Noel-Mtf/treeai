package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.core.b64url
import hu.treeai.android.core.sha256
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.security.SecureRandom

/**
 * Közös szerkesztési szoba a desktop collab-docs.js protokolljával azonos formátumban.
 *
 * A desktop nem hoz létre külön szobadokumentumot: az items, comments és presence
 * alkolekciók önmagukban jelentik a szobát. A boríték kulcsa a megosztási kódból,
 * a notes-sync kulcsderiválásával készül.
 */
object CloudCollab {
    const val COLLECTION = "treeaiCollab"
    const val ENC_VERSION = 1L
    const val CHUNK_CHARS = 700000
    const val MAX_CT_CHARS = 780000
    const val MAX_TOTAL_CHARS = CHUNK_CHARS * 14
    const val DEVICE = "android"

    private val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    private val random = SecureRandom()

    data class Room(val id: String, val code: String, val kind: String, val title: String)
    data class PushResult(val ok: Boolean, val rev: Long = 0L, val conflict: Boolean = false, val remote: Pull? = null, val error: String = "")
    data class Pull(
        val payload: String = "", val rev: Long = 0L, val author: String = "",
        val updatedAt: Long = 0L, val newer: Boolean = false, val kind: String = "",
        val title: String = "", val error: String = ""
    )
    data class Comment(val text: String, val author: String, val anchor: String = "", val at: Long = 0L)

    /** A desktop roomId pontos képlete: sha256('treeai-collab|' + trim(code)), base64url, 32. */
    fun roomId(code: String): String = b64url(sha256("treeai-collab|${code.trim()}")) .take(32)

    /** A desktop kódformátuma: 8 karakter, 4-4 tagolással, I/O/1/0 nélkül. */
    fun normalizeCode(code: String?): String {
        val s = (code ?: "").trim().uppercase().replace(Regex("[\\s-]"), "")
            .replace(Regex("[^A-Z0-9]"), "")
        return if (s.length < 6) "" else s
    }

    fun generateCode(): String {
        val raw = buildString { repeat(8) { append(alphabet[random.nextInt(alphabet.length)]) } }
        return raw.substring(0, 4) + "-" + raw.substring(4)
    }

    fun itemsPath(code: String): String = "$COLLECTION/${roomId(code)}/items"
    fun chunksPath(code: String): String = "$COLLECTION/${roomId(code)}/chunks"
    fun commentsPath(code: String): String = "$COLLECTION/${roomId(code)}/comments"
    fun presencePath(code: String): String = "$COLLECTION/${roomId(code)}/presence"

    /** Új kódot készít; a tényleges elem feltöltését a push végzi. */
    fun create(kind: String, title: String, author: String): Pair<Room, String> {
        val code = generateCode()
        val room = Room(roomId(code), code, validKind(kind), title)
        return room to code
    }

    /** A szobát az items alkolekció első, azonos típusú eleméből állítja elő. */
    fun join(code: String, kind: String = ""): Room? {
        val clean = normalizeCode(code)
        if (clean.isBlank()) return null
        return runCatching {
            val docs = FirestoreClient().listPath(itemsPath(clean), pageSize = 100, maxPages = 10)
            val wanted = kind.takeIf { it.isNotBlank() }?.let(::validKind)
            val doc = docs.firstOrNull { it.bool("deleted") != true && (wanted == null || validKind(it.str("kind")) == wanted) }
                ?: return null
            val item = decodeItem(clean, doc)
            Room(roomId(clean), clean, item.kind, item.title)
        }.getOrNull()
    }

    /** A desktop items/{id} mezőihez és titkosított item-borítékához igazodó feltöltés. */
    fun push(room: Room, author: String, payloadKind: String, payload: String, expectedRev: Long? = null): PushResult = runCatching {
        val fs = FirestoreClient()
        val docs = fs.listPath(itemsPath(room.code), pageSize = 100, maxPages = 10)
        val old = docs.firstOrNull { (it.str("id") ?: it.id) == room.id }
            ?: docs.filter { it.bool("deleted") != true && validKind(it.str("kind")) == validKind(payloadKind) }
                .maxByOrNull { it.long("rev") ?: 0L }
        val remoteRev = old?.long("rev") ?: 0L
        if (expectedRev != null && remoteRev > expectedRev) {
            return PushResult(false, remoteRev, conflict = true, remote = old?.let { toPull(room.code, it, expectedRev) })
        }
        val rev = remoteRev + 1L
        val at = System.currentTimeMillis()
        val itemId = room.id
        val ct = encryptItem(room.code, validKind(payloadKind), itemId, room.title, payload, rev, at, author)
        require(ct.length <= MAX_TOTAL_CHARS) { "A megosztott tartalom túl nagy." }
        val fields = mapOf(
            "id" to itemId, "updatedAt" to at, "rev" to rev, "deleted" to false,
            "device" to DEVICE, "encVersion" to ENC_VERSION, "kind" to validKind(payloadKind),
            "chunked" to false, "chunks" to 0L, "size" to ct.length.toLong(), "ct" to ct
        )
        fs.setPath(itemsPath(room.code), itemId, fields, old?.updateTime?.let { mapOf("updateTime" to it) })
        PushResult(true, rev)
    }.getOrElse { PushResult(false, error = it.message ?: it.javaClass.simpleName) }

    /** A szoba legfrissebb, nem törölt itemjét fejti vissza. */
    fun pull(room: Room): Pull = runCatching {
        val doc = FirestoreClient().listPath(itemsPath(room.code), pageSize = 100, maxPages = 10)
            .filter { it.bool("deleted") != true }
            .maxWithOrNull(compareBy<FsDoc> { it.long("rev") ?: 0L }.thenBy { it.long("updatedAt") ?: 0L })
            ?: return Pull(error = "A szobában nincs dokumentum.")
        toPull(room.code, doc, null)
    }.getOrElse { Pull(error = it.message ?: it.javaClass.simpleName) }

    /** A desktop comments dokumentumának titkosított c mezőjét írja. */
    fun comment(room: Room, author: String, text: String, anchor: String = ""): Boolean = runCatching {
        val at = System.currentTimeMillis()
        val id = RelayCrypto.newEid()
        val obj = buildJsonObject { put("id", id); put("author", author); put("text", text); put("anchor", anchor); put("at", at) }.toString()
        val docId = "${validKind(room.kind)}__${room.id}__$id"
        FirestoreClient().setPath(commentsPath(room.code), docId, mapOf(
            "id" to docId, "item" to room.id, "kind" to validKind(room.kind),
            "updatedAt" to at, "encVersion" to ENC_VERSION, "device" to DEVICE,
            "ct" to encryptRaw(room.code, obj)
        ))
        true
    }.getOrDefault(false)

    fun comments(room: Room): List<Comment> = runCatching {
        FirestoreClient().listPath(commentsPath(room.code), pageSize = 100, maxPages = 10)
            .filter { it.str("item") == room.id && validKind(it.str("kind")) == validKind(room.kind) }
            .map { decodeComment(room.code, it.str("ct") ?: "") }
            .sortedBy { it.at }
    }.getOrDefault(emptyList())

    /** A desktop presence dokumentuma: id, updatedAt, encVersion, ct. */
    fun presence(room: Room, author: String): Boolean = runCatching {
        val at = System.currentTimeMillis()
        val id = author
        val obj = buildJsonObject {
            put("id", id); put("name", author); put("color", "")
            put("kind", validKind(room.kind)); put("itemId", room.id); put("updatedAt", at)
        }.toString()
        FirestoreClient().setPath(presencePath(room.code), id, mapOf(
            "id" to id, "updatedAt" to at, "encVersion" to ENC_VERSION, "ct" to encryptRaw(room.code, obj)
        ))
        true
    }.getOrDefault(false)

    fun members(room: Room, maxAgeMs: Long = 120000L): List<String> = runCatching {
        val now = System.currentTimeMillis()
        FirestoreClient().listPath(presencePath(room.code), pageSize = 100, maxPages = 10).mapNotNull { d ->
            val at = d.long("updatedAt") ?: 0L
            if (at < now - maxAgeMs) null else runCatching { decodePresence(room.code, d.str("ct") ?: "") }.getOrNull()
        }
    }.getOrDefault(emptyList())

    fun leave(room: Room, author: String): Boolean = runCatching {
        FirestoreClient().deletePath(presencePath(room.code), author)
        true
    }.getOrDefault(false)

    /** Tiszta konfliktussegéd: csak a magasabb távoli rev számít újabbnak. */
    internal fun isConflict(remoteRev: Long, expectedRev: Long?): Boolean = expectedRev != null && remoteRev > expectedRev

    internal fun filterMembersByAge(entries: List<Pair<String, Long>>, now: Long, maxAgeMs: Long): List<String> =
        entries.filter { it.second >= now - maxAgeMs }.map { it.first }

    /** A desktop RelayCrypto.notesSealRaw megfelelője, tesztelhető Firestore nélkül. */
    fun encryptRaw(code: String, plaintext: String): String = RelayCrypto.seal(plaintext, CloudNotes.key(code))
    fun decryptRaw(code: String, ciphertext: String): String = RelayCrypto.open(ciphertext, CloudNotes.key(code))

    internal fun encryptComment(code: String, text: String, author: String, anchor: String, at: Long, id: String = "c1"): String =
        encryptRaw(code, buildJsonObject { put("id", id); put("author", author); put("text", text); put("anchor", anchor); put("at", at) }.toString())

    private fun validKind(kind: String?): String = if (kind == "slides" || kind == "pdf") kind else "docs"
    private fun encryptItem(code: String, kind: String, id: String, title: String, payload: String, rev: Long, at: Long, author: String): String =
        encryptRaw(code, buildJsonObject { put("kind", kind); put("id", id); put("title", title); put("payload", payload); put("rev", rev); put("updatedAt", at); put("author", author) }.toString())

    private data class Item(val kind: String, val id: String, val title: String, val payload: String, val rev: Long, val updatedAt: Long, val author: String)
    private fun decodeItem(code: String, d: FsDoc): Item {
        val o = AppJson.parseToJsonElement(decryptRaw(code, d.str("ct") ?: "")).jsonObject
        return Item(validKind(o["kind"]?.jsonPrimitive?.contentOrNull), o["id"]?.jsonPrimitive?.contentOrNull ?: d.id,
            o["title"]?.jsonPrimitive?.contentOrNull.orEmpty(), o["payload"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            o["rev"]?.jsonPrimitive?.longOrNull ?: d.long("rev") ?: 1L, o["updatedAt"]?.jsonPrimitive?.longOrNull ?: d.long("updatedAt") ?: 0L,
            o["author"]?.jsonPrimitive?.contentOrNull.orEmpty())
    }
    private fun toPull(code: String, d: FsDoc, localRev: Long?): Pull {
        val x = decodeItem(code, d)
        return Pull(x.payload, x.rev, x.author, x.updatedAt, localRev != null && x.rev > localRev, x.kind, x.title)
    }
    private fun decodeComment(code: String, ct: String): Comment {
        val o = AppJson.parseToJsonElement(decryptRaw(code, ct)).jsonObject
        return Comment(o["text"]?.jsonPrimitive?.contentOrNull.orEmpty(), o["author"]?.jsonPrimitive?.contentOrNull.orEmpty(), o["anchor"]?.jsonPrimitive?.contentOrNull.orEmpty(), o["at"]?.jsonPrimitive?.longOrNull ?: 0L)
    }
    private fun decodePresence(code: String, ct: String): String = AppJson.parseToJsonElement(decryptRaw(code, ct)).jsonObject["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
}
