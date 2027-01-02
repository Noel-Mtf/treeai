package hu.treeai.android.sync

import hu.treeai.android.agent.Memory
import hu.treeai.android.data.Db
import hu.treeai.android.model.MemoryItem
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * 1.0.16 – a hosszú távú memória titkosított szinkronja (a laptopos src/main/memory-sync.js párja).
 *
 * Útvonal: treeaiNotes/{syncId}/memory – a treeaiNotes/{syncId}/{doc=**} szabály alá esik, így
 * a Firestore-szabályok változtatás nélkül engedik. Ugyanaz a szoba (syncId) és kulcs (PBKDF2 +
 * AES-256-GCM), mint a jegyzet- és beszélgetés-szinkronnál (CloudNotes.key).
 * A boríték nyílt tartalma (payload) közös JSON a laptoppal:
 *   { v:2, id, scope:'global'|'agent:<id>', agentId, text, createdAt, updatedAt, source, deleted? }
 * Ütközés: a frissebb updatedAt nyer; azonos időnél a desktop nyer. Törlés: deleted:true tombstone.
 */
object CloudMemory {
    const val ENC_VERSION = 2L
    const val DEVICE = "android"

    data class Result(val pushed: Int = 0, val pulled: Int = 0, val removed: Int = 0, val error: String = "")

    private data class Remote(
        val id: String, val updatedAt: Long, val deleted: Boolean, val device: String,
        val updateTime: String?, val agentId: String, val text: String, val createdAt: Long, val source: String
    )

    fun syncId(code: String): String = CloudNotes.syncId(code)
    fun path(code: String): String = "treeaiNotes/${syncId(code)}/memory"
    fun key(code: String): ByteArray = CloudNotes.key(code)

    fun scopeOf(agentId: String): String = if (agentId.isBlank()) "global" else "agent:$agentId"
    fun agentIdOfScope(scope: String): String = if (scope.startsWith("agent:")) scope.removePrefix("agent:") else ""

    fun payloadOf(m: MemoryItem): JsonObject = buildJsonObject {
        put("v", ENC_VERSION)
        put("id", m.id)
        put("scope", scopeOf(m.agentId))
        put("agentId", m.agentId)
        put("text", m.text.take(500))
        put("createdAt", m.createdAt)
        put("updatedAt", if (m.updatedAt > 0) m.updatedAt else m.createdAt)
        put("source", m.source.take(20))
        if (m.deleted) put("deleted", true)
    }

    fun itemFromPayload(p: JsonObject, id: String): MemoryItem {
        val agentId = p["agentId"]?.jsonPrimitive?.contentOrNull
            ?: agentIdOfScope(p["scope"]?.jsonPrimitive?.contentOrNull ?: "global")
        val created = p["createdAt"]?.jsonPrimitive?.longOrNull ?: 0L
        val updated = p["updatedAt"]?.jsonPrimitive?.longOrNull ?: created
        return MemoryItem(
            id = id,
            text = p["text"]?.jsonPrimitive?.contentOrNull ?: "",
            createdAt = created,
            agentId = agentId,
            updatedAt = updated,
            deleted = p["deleted"]?.jsonPrimitive?.booleanOrNull ?: false,
            source = p["source"]?.jsonPrimitive?.contentOrNull ?: "user"
        )
    }

    fun encrypt(code: String, payload: JsonObject): String = RelayCrypto.seal(payload.toString(), key(code))
    fun decrypt(code: String, ct: String): JsonObject = hu.treeai.android.core.AppJson.parseToJsonElement(RelayCrypto.open(ct, key(code))) as JsonObject

    private fun fields(id: String, payload: JsonObject, at: Long, deleted: Boolean, rev: Long, code: String, device: String): Map<String, Any?> = mapOf(
        "id" to id, "updatedAt" to at, "rev" to rev, "deleted" to deleted,
        "device" to device, "encVersion" to ENC_VERSION, "ct" to encrypt(code, payload)
    )

    fun sync(fs: FirestoreClient = FirestoreClient(), device: String = DEVICE): Result {
        val s = Db.settings.value
        if (!s.memorySync) return Result(error = "A memória-szinkron nincs bekapcsolva.")
        val code = s.syncCode.trim()
        if (code.isBlank()) return Result(error = "Nincs megadva szinkronkód.")
        return try {
            val p = path(code)
            val remote = HashMap<String, Remote>()
            for (d in fs.listPath(p, pageSize = 100, maxPages = 10)) {
                val id = d.str("id") ?: d.id
                if (d.long("encVersion") != ENC_VERSION) throw IllegalArgumentException("Ismeretlen memória-szinkron verzió ($id).")
                val ct = d.str("ct") ?: throw IllegalArgumentException("Hiányzó titkosított memória ($id).")
                val payload = decrypt(code, ct)
                val it = itemFromPayload(payload, id)
                remote[id] = Remote(id, d.long("updatedAt") ?: it.updatedAt, d.bool("deleted") == true, d.str("device") ?: "", d.updateTime, it.agentId, it.text, it.createdAt, it.source)
            }
            var pushed = 0; var pulled = 0; var removed = 0
            val now = System.currentTimeMillis()
            val local = Db.memory.toList()
            val localIds = local.map { it.id }.toSet()

            for (m in local) {
                val r = remote[m.id]
                val lat = if (m.updatedAt > 0) m.updatedAt else m.createdAt
                if (r == null) {
                    fs.setPath(p, m.id, fields(m.id, payloadOf(m), lat, m.deleted, m.rev, code, device), null)
                    pushed++
                    continue
                }
                val cmp = CloudNotes.compare(lat, m.deleted, device, r.updatedAt, r.deleted, r.device)
                val same = r.agentId == m.agentId && r.text == m.text && r.deleted == m.deleted
                if (cmp > 0 || (cmp == 0 && !same && device == "desktop")) {
                    fs.setPath(p, m.id, fields(m.id, payloadOf(m), maxOf(lat, r.updatedAt + 1), m.deleted, r.updatedAt + 1, code, device), r.updateTime?.let { mapOf("updateTime" to it) })
                    pushed++
                } else if (cmp < 0 || (cmp == 0 && !same)) {
                    // a távoli a frissebb (vagy azonos időnél a laptop nyer)
                    val item = MemoryItem(id = m.id, text = r.text, createdAt = r.createdAt, agentId = r.agentId, updatedAt = r.updatedAt, deleted = r.deleted, source = r.source)
                    if (r.deleted) { if (Db.memory.any { it.id == m.id && !it.deleted }) { Db.memory.removeAll { it.id == m.id }; removed++ } }
                    else if (Memory.applyRemote(item)) pulled++
                }
            }
            for ((id, r) in remote) {
                if (id in localIds) continue
                if (r.deleted) continue
                val item = MemoryItem(id = id, text = r.text, createdAt = r.createdAt, agentId = r.agentId, updatedAt = r.updatedAt, deleted = false, source = r.source)
                Db.memory.add(item)
                pulled++
            }
            Db.save("memory")
            Result(pushed, pulled, removed)
        } catch (e: Exception) {
            Result(error = e.message ?: e.javaClass.simpleName)
        }
    }
}
