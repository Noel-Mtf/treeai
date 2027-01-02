package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.core.b64url
import hu.treeai.android.core.sha256
import hu.treeai.android.data.Db
import hu.treeai.android.model.Note
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.nio.charset.StandardCharsets
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** Jegyzet-szinkron a treeaiNotes/{syncId}/notes útvonalon. */
object CloudNotes {
    const val ENC_VERSION = 1L
    private const val KEY_SALT_PREFIX = "treeai-notes-salt-v1|"
    private const val PBKDF2_ITERATIONS = 210_000
    private const val KEY_BITS = 256

    data class Result(val pushed: Int = 0, val pulled: Int = 0, val removed: Int = 0, val error: String = "")
    private data class RemoteNote(val id: String, val title: String, val body: String, val updatedAt: Long, val rev: Long, val deleted: Boolean, val device: String, val encrypted: Boolean, val updateTime: String?)

    fun syncId(syncCode: String): String = b64url(sha256("treeai-notes-room|${syncCode.trim()}")) .take(32)
    fun path(syncCode: String): String = "treeaiNotes/${syncId(syncCode)}/notes"

    // A kulcsszármaztatás (210 000 iteráció) lassú, ezért kódonként egyszer számoljuk ki.
    private val keyCache = java.util.concurrent.ConcurrentHashMap<String, ByteArray>()
    fun key(syncCode: String): ByteArray {
        val code = syncCode.trim()
        keyCache[code]?.let { return it }
        val salt = (KEY_SALT_PREFIX + syncId(code)).toByteArray(StandardCharsets.UTF_8)
        val spec = PBEKeySpec(code.toCharArray(), salt, PBKDF2_ITERATIONS, KEY_BITS)
        val k = try { SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded }
        finally { spec.clearPassword() }
        if (keyCache.size > 8) keyCache.clear()
        keyCache[code] = k
        return k
    }

    fun plaintext(title: String, body: String): String = buildJsonObject {
        put("title", title)
        put("body", body)
    }.toString()

    fun decodePlaintext(json: String): Pair<String, String> {
        val o = AppJson.parseToJsonElement(json).jsonObject
        val title = o["title"]?.jsonPrimitive?.contentOrNull ?: throw IllegalArgumentException("A titkosított jegyzet címe nem string.")
        val body = o["body"]?.jsonPrimitive?.contentOrNull ?: throw IllegalArgumentException("A titkosított jegyzet törzse nem string.")
        return title to body
    }

    fun encrypt(syncCode: String, title: String, body: String): String =
        RelayCrypto.seal(plaintext(title, body), key(syncCode))

    internal fun encrypt(syncCode: String, title: String, body: String, iv: ByteArray): String =
        RelayCrypto.seal(plaintext(title, body), key(syncCode), iv)

    fun decrypt(syncCode: String, ct: String): Pair<String, String> =
        decodePlaintext(RelayCrypto.open(ct, key(syncCode)))

    fun sync(fs: FirestoreClient = FirestoreClient(), device: String = "android"): Result {
        val s = Db.settings.value
        if (!s.syncEnabled) return Result(error = "A felhőszinkron nincs bekapcsolva.")
        val code = s.syncCode.trim()
        if (code.isBlank()) return Result(error = "Nincs megadva szinkronkód.")
        return try {
            val p = path(code)
            val remote = HashMap<String, RemoteNote>()
            // Minden távoli tartalmat előbb validálunk/dekódolunk; hiba esetén nincs helyi változás.
            for (d in fs.listPath(p, pageSize = 100, maxPages = 10)) {
                val id = d.str("id") ?: d.id
                val updated = d.long("updatedAt") ?: 0L
                val rev = d.long("rev") ?: 0L
                val deleted = d.bool("deleted") == true
                val remoteNote = if (d.long("encVersion") == ENC_VERSION) {
                    val ct = d.str("ct") ?: throw IllegalArgumentException("Hiányzó titkosított jegyzet: $id")
                    val (title, body) = decrypt(code, ct)
                    RemoteNote(id, title, body, updated, rev, deleted, d.str("device") ?: "", true, d.updateTime)
                } else if (d.fields["encVersion"] == null && d.str("title") != null && d.str("body") != null) {
                    // 1.0.1 plaintext dokumentum: csak beolvassuk, majd a következő sync migrálja.
                    RemoteNote(id, d.str("title")!!, d.str("body")!!, updated, rev, deleted, d.str("device") ?: "desktop", false, d.updateTime)
                } else if (d.fields["encVersion"] != null) {
                    throw IllegalArgumentException("Ismeretlen jegyzet-titkosítási verzió ($id).")
                } else {
                    throw IllegalArgumentException("Érvénytelen régi jegyzet-dokumentum ($id).")
                }
                remote[id] = remoteNote
            }

            var pushed = 0; var pulled = 0; var removed = 0
            val now = System.currentTimeMillis()
            val localSnapshot = Db.notes.toList()

            // A helyi módosítás és a távoli állapot között determinisztikus LWW döntés.
            for (n in localSnapshot) {
                val r = remote[n.id]
                val localWins = r == null || compare(n.updatedAt, n.deleted, "android", r.updatedAt, r.deleted, r.device) > 0
                val same = r != null && compare(n.updatedAt, n.deleted, "android", r.updatedAt, r.deleted, r.device) == 0 &&
                    n.title == r.title && n.body == r.body && n.deleted == r.deleted
                val mustMigrate = r != null && !r.encrypted && !n.deleted
                if (localWins || n.dirty || n.legacyCloud || mustMigrate) {
                    // Dirty helyi adatot csak akkor küldünk, ha nem egy újabb távoli törlés/érték győzött.
                    if (r != null && !localWins && !same && compare(r.updatedAt, r.deleted, r.device, n.updatedAt, n.deleted, "android") > 0) continue
                    fs.setPath(p, n.id, fields(n, code, device), if (r?.updateTime == null) null else mapOf("updateTime" to r.updateTime))
                    val i = Db.notes.indexOfFirst { it.id == n.id }
                    if (i >= 0) Db.notes[i] = n.copy(dirty = false, legacyCloud = false, cloudAt = now)
                    pushed++
                }
            }

            // A távoli győztes helyi alkalmazása; legacy esetén migration-jelző marad a következő syncig.
            for ((id, r) in remote) {
                val local = Db.note(id)
                if (local == null) {
                    if (r.deleted) continue
                    Db.saveNote(Note(id = id, title = r.title, body = r.body, createdAt = r.updatedAt, updatedAt = r.updatedAt, rev = r.rev, dirty = false, deleted = false, cloudAt = now, legacyCloud = !r.encrypted))
                    pulled++
                } else {
                    val remoteWins = compare(r.updatedAt, r.deleted, r.device, local.updatedAt, local.deleted, "android") > 0
                    if (remoteWins) {
                        if (r.deleted) { Db.notes.removeAll { it.id == id }; removed++ }
                        else { Db.saveNote(local.copy(title = r.title, body = r.body, updatedAt = r.updatedAt, rev = r.rev, dirty = false, cloudAt = now, legacyCloud = !r.encrypted)); pulled++ }
                    }
                }
            }
            Db.save("notes")
            Result(pushed, pulled, removed)
        } catch (e: Exception) {
            Result(error = e.message ?: e.javaClass.simpleName)
        }
    }

    /** updatedAt, majd a törlés nyer; élő/élő esetén desktop nyer androiddal szemben. */
    internal fun compare(aTime: Long, aDeleted: Boolean, aDevice: String, bTime: Long, bDeleted: Boolean, bDevice: String): Int {
        if (aTime != bTime) return aTime.compareTo(bTime)
        if (aDeleted != bDeleted) return if (aDeleted) 1 else -1
        if (aDevice == bDevice) return 0
        if (aDevice == "desktop") return 1
        if (bDevice == "desktop") return -1
        return aDevice.compareTo(bDevice)
    }

    private fun fields(n: Note, code: String, device: String): Map<String, Any?> = mapOf(
        "id" to n.id, "updatedAt" to n.updatedAt, "rev" to n.rev, "deleted" to n.deleted,
        "device" to device, "encVersion" to ENC_VERSION, "ct" to encrypt(code, n.title, n.body)
    )
}
