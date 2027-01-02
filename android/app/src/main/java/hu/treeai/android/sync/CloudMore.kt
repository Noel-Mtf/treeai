package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Db
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.RelayCrypto
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import java.io.File
import java.nio.charset.StandardCharsets

object CloudMore {
    const val ENC_VERSION = 2L; const val MAX_CT_CHARS = 850_000; const val AUTO_FIRST_MS = 9_000L; const val AUTO_INTERVAL_MS = 300_000L
    private const val STATE_FILE = "more-sync-state.json"; const val DEVICE = "android"
    data class Entry(val syncedAt: Long = 0L, val deletedAt: Long = 0L)
    data class Local(val id: String, val updatedAt: Long, val data: JsonObject)
    data class Remote(val docId: String, val id: String, val item: String, val updatedAt: Long, val deleted: Boolean, val device: String, val updateTime: String?, val payload: JsonObject)
    data class Op(val type: String, val id: String, val payload: JsonObject? = null, val updatedAt: Long = 0L, val deleted: Boolean = false, val remote: Remote? = null, val sender: String = "")
    data class Plan(val ops: List<Op>)
    /** A felhő írás-olvasás, ahogy a szinkron használja (a FirestoreClient az alapértelmezett; teszthez hamisítható). */
    interface MoreCloud {
        fun list(path: String): List<hu.treeai.android.remote.FsDoc>
        fun set(path: String, docId: String, fields: Map<String, Any?>, precondition: Map<String, String>?)
    }
    class RealCloud(private val fs: FirestoreClient = FirestoreClient()) : MoreCloud {
        override fun list(path: String) = fs.listPath(path, pageSize = 100, maxPages = 10)
        override fun set(path: String, docId: String, fields: Map<String, Any?>, precondition: Map<String, String>?) = fs.setPath(path, docId, fields, precondition)
    }
    data class Result(val ok: Boolean = true, val at: Long = System.currentTimeMillis(), val pushed: Int = 0, val pulled: Int = 0, val removed: Int = 0, val skipped: Int = 0, val error: String = "", val skippedItems: List<String> = emptyList())

    fun syncId(code: String) = CloudNotes.syncId(code)
    fun path(code: String) = "treeaiNotes/${syncId(code.trim())}/more"
    fun docIdFor(item: String, id: String, single: Boolean = false) = if (single) item else "${item}__$id"
    fun parseDocId(s: String): Pair<String, String> { val i = s.indexOf("__"); return if (i < 0) s to s else s.substring(0, i) to s.substring(i + 2) }
    fun stable(v: JsonElement): String = when (v) { is JsonObject -> "{" + v.keys.sorted().joinToString(",") { "\"$it\":" + stable(v[it]!!) } + "}"; is JsonArray -> "[" + v.joinToString(",") { stable(it) } + "]"; is JsonPrimitive -> v.toString() }
    fun payload(item: String, id: String, data: JsonObject?, at: Long, deleted: Boolean = false) = buildJsonObject { put("v", ENC_VERSION); put("item", item); put("id", id); put("updatedAt", at); if (deleted) put("deleted", true) else put("data", data ?: buildJsonObject {}) }
    private fun fields(docId: String, p: JsonObject, at: Long, deleted: Boolean, code: String, device: String) = mapOf<String, Any?>("id" to docId, "updatedAt" to at, "rev" to 1L, "deleted" to deleted, "device" to device, "encVersion" to ENC_VERSION, "ct" to RelayCrypto.seal(p.toString(), CloudNotes.key(code)))

    fun planItem(item: String, locals: List<Local>, state: Map<String, Entry>, remote: List<Remote>, nowMs: Long, device: String = DEVICE, single: Boolean = false): Plan {
        val lm = locals.associateBy { it.id }; val live = remote.filter { !it.deleted }.associateBy { it.id }; val dead = remote.filter { it.deleted }.associateBy { it.id }; val ops = ArrayList<Op>(); val pending = HashSet<String>()
        fun state(id: String, at: Long, deletedAt: Long = 0L) { ops += Op("state", id, updatedAt = at, deleted = deletedAt > 0) }
        fun push(id: String, p: JsonObject, at: Long, deleted: Boolean, r: Remote?) { ops += Op("push", id, p, at, deleted, r) }
        for ((id, e) in state) if (id !in lm && e.deletedAt == 0L) { val r = live[id] ?: dead[id]; if (r != null && !r.deleted && r.updatedAt > e.syncedAt) { ops += Op("apply", id, r.payload, r.updatedAt, sender = r.device); state(id, r.updatedAt); continue }; val at = maxOf(nowMs, e.syncedAt + 1); push(id, payload(item, id, null, at, true), at, true, r); state(id, at, at); pending += id }
        for ((id, l) in lm) {
            val at = maxOf(1L, l.updatedAt); val p = payload(item, id, l.data, at); val r = live[id]; val d = dead[id]
            if (d != null) { if (d.updatedAt > at) { ops += Op("remove", id, updatedAt = d.updatedAt); state(id, d.updatedAt, d.updatedAt) } else { push(id, p, at, false, d); state(id, at) }; continue }
            if (r == null) { push(id, p, at, false, null); state(id, at); continue }
            when { r.updatedAt > at -> { ops += Op("apply", id, r.payload, r.updatedAt, sender = r.device); state(id, r.updatedAt) }; r.updatedAt < at -> { push(id, p, at, false, r); state(id, at) }; stable(p) == stable(r.payload) -> state(id, at); device == "desktop" && r.device != "desktop" -> { push(id, p, at + 1, false, r); state(id, at + 1) }; else -> { ops += Op("apply", id, r.payload, r.updatedAt, sender = r.device); state(id, r.updatedAt) } }
        }
        for ((id, r) in live) if (id !in lm && id !in pending) { val e = state[id]; if (e != null && e.deletedAt >= r.updatedAt) { push(id, payload(item, id, null, e.deletedAt, true), e.deletedAt, true, r); state(id, e.deletedAt, e.deletedAt) } else { ops += Op("apply", id, r.payload, r.updatedAt, sender = r.device); state(id, r.updatedAt) } }
        return Plan(ops)
    }

    private fun stateFile() = File(Db.root, STATE_FILE)
    private fun loadState(): MutableMap<String, MutableMap<String, Entry>> = runCatching { AppJson.parseToJsonElement(if (stateFile().exists()) stateFile().readText() else "{}").jsonObject.mapValues { (_, x) -> x.jsonObject.mapValues { (_, e) -> Entry(e.jsonObject["syncedAt"]?.jsonPrimitive?.longOrNull ?: 0L, e.jsonObject["deletedAt"]?.jsonPrimitive?.longOrNull ?: 0L) }.toMutableMap() }.toMutableMap() }.getOrDefault(mutableMapOf())
    private fun saveState(s: Map<String, Map<String, Entry>>) { runCatching { stateFile().parentFile?.mkdirs(); stateFile().writeText(buildJsonObject { for ((item, rows) in s) put(item, buildJsonObject { for ((id, e) in rows) put(id, buildJsonObject { put("syncedAt", e.syncedAt); put("deletedAt", e.deletedAt) }) }) }.toString(), StandardCharsets.UTF_8) } }

    fun sync(fs: MoreCloud = RealCloud(), device: String = DEVICE, adapters: List<MoreAdapter> = MORE_ADAPTERS): Result {
        val settings = Db.settings.value; val code = settings.syncCode.trim(); val at = System.currentTimeMillis()
        if (!settings.syncMore) return Result(false, at, error = "A több adat szinkronja nincs bekapcsolva.")
        if (code.isBlank()) return Result(false, at, error = "Nincs megadva szinkronkód.")
        return try {
            val enabled = adapters.filter { it.id !in settings.syncMoreDisabled }; val supported = enabled.map { it.id }.toSet()
            val rem = fs.list(path(code)).mapNotNull { d ->
                val docId = d.str("id") ?: d.id; val parsed = parseDocId(docId); if (parsed.first !in supported) return@mapNotNull null
                if (d.long("encVersion") != ENC_VERSION) throw IllegalArgumentException("Ismeretlen adat-szinkron verzió ($docId).")
                val ct = d.str("ct") ?: throw IllegalArgumentException("Hiányzó titkosított adat ($docId).")
                val p = AppJson.parseToJsonElement(RelayCrypto.open(ct, CloudNotes.key(code))).jsonObject
                Remote(docId, p["id"]?.jsonPrimitive?.contentOrNull ?: parsed.second, parsed.first, d.long("updatedAt") ?: 0L, d.bool("deleted") == true, d.str("device") ?: "", d.updateTime, p)
            }
            val allState = loadState(); var pushed = 0; var pulled = 0; var removed = 0; var skipped = 0; val skippedItems = ArrayList<String>()
            for (a in enabled) { val st = allState.getOrPut(a.id) { mutableMapOf() }; val plan = planItem(a.id, a.list(), st, rem.filter { it.item == a.id }, at, device, a.single); for (op in plan.ops) when (op.type) {
                "state" -> st[op.id] = Entry(op.updatedAt, if (op.deleted) op.updatedAt else 0L)
                "apply" -> if (op.payload != null && a.apply(op.id, op.payload["data"] as? JsonObject ?: buildJsonObject {}, op.updatedAt, op.sender)) pulled++
                "remove" -> if (a.remove(op.id)) removed++
                "push" -> { val p = op.payload!!; val ct = RelayCrypto.seal(p.toString(), CloudNotes.key(code)); if (!op.deleted && ct.length > MAX_CT_CHARS) { skipped++; if (skippedItems.size < 12) skippedItems += "${a.id}/${op.id}"; continue }; val r = op.remote; val pre = if (r?.updateTime != null) mapOf("updateTime" to r.updateTime) else if (r == null) mapOf("exists" to "false") else null; val docId = docIdFor(a.id, op.id, a.single); fs.set(path(code), docId, fields(docId, p, op.updatedAt, op.deleted, code, device), pre); pushed++ }
            } }
            saveState(allState); Result(true, at, pushed, pulled, removed, skipped, skippedItems = skippedItems)
        } catch (e: Exception) { Result(false, at, error = e.message ?: e.javaClass.simpleName) }
    }
    private var job: Job? = null
    fun startAuto(scope: CoroutineScope) { stopAuto(); job = scope.launch(Dispatchers.IO) { delay(AUTO_FIRST_MS); if (Db.settings.value.syncMore && Db.settings.value.syncCode.isNotBlank()) sync(); while (isActive) { delay(AUTO_INTERVAL_MS); if (Db.settings.value.syncMore && Db.settings.value.syncCode.isNotBlank()) sync() } } }
    fun stopAuto() { job?.cancel(); job = null }
    fun syncNow(): Result = sync()
}
