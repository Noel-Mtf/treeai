package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.core.b64url
import hu.treeai.android.core.sha256
import hu.treeai.android.data.Db
import hu.treeai.android.model.Attachment
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.File
import java.nio.charset.StandardCharsets
/**
 * Beszélgetés-szinkron (1.0.7) a treeaiNotes/{syncId}/chats útvonalon – a laptopos
 * src/main/chat-sync.js párja. Ugyanaz a szoba (szinkronkód → syncId), ugyanaz a kulcs
 * (PBKDF2 + AES-256-GCM) és UGYANAZ a payload-szerkezet, különben a két eszköz nem
 * értené egymást. A titkosított tartalom a felhőben soha nem olvasható.
 * Csoportos beszélgetés nem szinkronizálódik (saját mechanizmusa van).
 */
object CloudChats {
    const val ENC_VERSION = 2L
    const val MAX_CT_CHARS = 850_000
    private const val STATE_FILE = "chat-sync-state.json"
    private val ROLES = setOf("user", "assistant", "system", "tool")
    data class Result(val pushed: Int = 0, val pulled: Int = 0, val removed: Int = 0, val error: String = "")
    /** Egy beszélgetés szinkron-állapota: utolsó egyeztetett idő, tartalom-ujjlenyomat, törlés ideje. */
    data class Entry(val at: Long = 0L, val hash: String = "", val deletedAt: Long = 0L)
    private data class Remote(
        val id: String, val updatedAt: Long, val rev: Long, val deleted: Boolean,
        val device: String, val updateTime: String?, val payload: JsonObject?
    )
    fun syncId(code: String): String = CloudNotes.syncId(code)
    fun path(code: String): String = "treeaiNotes/${syncId(code)}/chats"
    fun key(code: String): ByteArray = CloudNotes.key(code)
    /* ------------------------------ payload ------------------------------- */
    private fun attachmentMeta(a: Attachment): JsonObject = buildJsonObject {
        put("name", a.name.take(200))
        put("type", a.mime.take(120))
        put("size", maxOf(0L, a.size))
        if (a.kind.isNotBlank()) put("kind", a.kind.take(40))
    }
    fun messagePayload(m: Message): JsonObject = buildJsonObject {
        put("id", m.id)
        put("role", m.role)
        put("content", m.content)
        put("createdAt", m.createdAt)
        if (m.model.isNotBlank()) put("model", m.model.take(120))
        put("tokensIn", m.tokensIn)
        put("tokensOut", m.tokensOut)
        put("costUsd", m.costUsd)
        if (m.error.isNotBlank()) put("error", m.error.take(400))
        if (m.senderName.isNotBlank()) put("senderName", m.senderName.take(120))
        if (m.senderId.isNotBlank()) put("senderId", m.senderId.take(120))
        if (m.reasoning.isNotBlank()) put("reasoning", m.reasoning.take(24_000))
        put("attachments", buildJsonArray { m.attachments.forEach { add(attachmentMeta(it)) } })
    }
    fun payloadOf(c: Conversation): JsonObject = buildJsonObject {
        put("v", ENC_VERSION)
        put("id", c.id)
        put("title", c.title.take(300))
        put("titleAuto", c.titleAuto)
        put("model", c.model.take(120))
        if (c.reasoning.isNotBlank()) put("reasoning", c.reasoning.take(20))
        put("ownerType", "agent")
        put("ownerId", c.agentId)
        put("createdAt", c.createdAt)
        put("updatedAt", c.updatedAt)
        put("kind", "local")
        put("messages", buildJsonArray {
            for (m in c.messages) if (m.role in ROLES) add(messagePayload(m))
        })
        if (c.branchedFrom.isNotBlank()) put("branchedFrom", c.branchedFrom)
        if (c.pinned) put("pinned", true)
    }
    /** Kulcsoktól független, stabil szöveges alak (a két eszköz payloadjának összehasonlításához). */
    fun canon(el: JsonElement): String = when (el) {
        is JsonObject -> "{" + el.keys.sorted().joinToString(",") { k -> JsonPrimitive(k).toString() + ":" + canon(el[k]!!) } + "}"
        is JsonArray -> "[" + el.joinToString(",") { canon(it) } + "]"
        is JsonPrimitive -> if (el.isString) JsonPrimitive(el.content).toString() else {
            val d = el.doubleOrNull
            if (d != null && d == Math.floor(d) && Math.abs(d) < 1e15) d.toLong().toString() else (el.contentOrNull ?: "null")
        }
    }
    fun hashOf(p: JsonObject): String = sha256(canon(p).toByteArray(StandardCharsets.UTF_8)).joinToString("") { "%02x".format(it) }.take(32)
    /** Méretkorlát: a legrégebbi üzenetek elhagyása, legalább egy marad. Idempotens. */
    fun trimPayload(p: JsonObject): JsonObject {
        fun size(o: JsonObject) = o.toString().toByteArray(StandardCharsets.UTF_8).size
        if (size(p) <= MAX_CT_CHARS) return p
        var msgs = (p["messages"] as? JsonArray ?: JsonArray(emptyList())).toMutableList()
        val extra = LinkedHashMap<String, JsonElement>(p)
        extra["truncated"] = JsonPrimitive(true)
        var out = JsonObject(extra)
        while (msgs.size > 1 && size(out) > MAX_CT_CHARS) msgs.removeAt(0)
        out = JsonObject(LinkedHashMap(extra).apply { put("messages", JsonArray(msgs)) })
        if (size(out) > MAX_CT_CHARS) {
            msgs = msgs.map { m ->
                val o = m.jsonObject
                val copy = LinkedHashMap<String, JsonElement>(o)
                copy["content"] = JsonPrimitive((o["content"]?.jsonPrimitive?.contentOrNull ?: "").take(60_000))
                copy["attachments"] = JsonArray(emptyList())
                JsonObject(copy)
            }.toMutableList()
            out = JsonObject(LinkedHashMap(extra).apply { put("messages", JsonArray(msgs)) })
        }
        return out
    }
    /** Távoli payload → helyi beszélgetés. A helyi mezők (kosár, terv mód) megmaradnak. */
    fun convFromPayload(p: JsonObject, base: Conversation?): Conversation {
        val id = p["id"]?.jsonPrimitive?.contentOrNull ?: base?.id ?: ""
        val msgs = (p["messages"] as? JsonArray ?: JsonArray(emptyList())).mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val role = o["role"]?.jsonPrimitive?.contentOrNull ?: "user"
            Message(
                id = o["id"]?.jsonPrimitive?.contentOrNull ?: "",
                role = role,
                content = o["content"]?.jsonPrimitive?.contentOrNull ?: "",
                createdAt = o["createdAt"]?.jsonPrimitive?.longOrNull ?: 0L,
                attachments = (o["attachments"] as? JsonArray ?: JsonArray(emptyList())).mapNotNull { a ->
                    val ao = a as? JsonObject ?: return@mapNotNull null
                    Attachment(
                        name = ao["name"]?.jsonPrimitive?.contentOrNull ?: "",
                        kind = ao["kind"]?.jsonPrimitive?.contentOrNull ?: "file",
                        size = ao["size"]?.jsonPrimitive?.longOrNull ?: 0L,
                        mime = ao["type"]?.jsonPrimitive?.contentOrNull ?: ""
                    )
                },
                error = o["error"]?.jsonPrimitive?.contentOrNull ?: "",
                model = o["model"]?.jsonPrimitive?.contentOrNull ?: "",
                tokensIn = o["tokensIn"]?.jsonPrimitive?.intOrNull ?: 0,
                tokensOut = o["tokensOut"]?.jsonPrimitive?.intOrNull ?: 0,
                costUsd = o["costUsd"]?.jsonPrimitive?.doubleOrNull ?: 0.0,
                senderName = o["senderName"]?.jsonPrimitive?.contentOrNull ?: "",
                senderId = o["senderId"]?.jsonPrimitive?.contentOrNull ?: "",
                reasoning = o["reasoning"]?.jsonPrimitive?.contentOrNull ?: ""
            )
        }
        return Conversation(
            id = id,
            agentId = p["ownerId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: base?.agentId ?: "bit",
            title = p["title"]?.jsonPrimitive?.contentOrNull ?: base?.title ?: "Új beszélgetés",
            createdAt = p["createdAt"]?.jsonPrimitive?.longOrNull ?: base?.createdAt ?: 0L,
            updatedAt = p["updatedAt"]?.jsonPrimitive?.longOrNull ?: base?.updatedAt ?: 0L,
            messages = msgs,
            planMode = base?.planMode,
            pinned = p["pinned"]?.jsonPrimitive?.booleanOrNull ?: false,
            basket = base?.basket ?: emptyList(),
            branchedFrom = p["branchedFrom"]?.jsonPrimitive?.contentOrNull ?: "",
            model = p["model"]?.jsonPrimitive?.contentOrNull ?: "",
            kind = "local",
            titleAuto = p["titleAuto"]?.jsonPrimitive?.booleanOrNull ?: false,
            reasoning = p["reasoning"]?.jsonPrimitive?.contentOrNull ?: ""
        )
    }
    /** Kié a frissebb tartalom: "remote" vagy "local". Azonos időnél a laptop nyer. */
    internal fun winner(localAt: Long, remoteAt: Long, remoteDevice: String, remoteDeleted: Boolean): String {
        if (remoteAt > localAt) return "remote"
        if (localAt > remoteAt) return "local"
        if (remoteDeleted) return "remote"
        if (remoteDevice == "desktop") return "remote"
        return "local"
    }
    fun encrypt(code: String, payload: JsonObject): String = RelayCrypto.seal(payload.toString(), key(code))
    fun decrypt(code: String, ct: String): JsonObject = AppJson.parseToJsonElement(RelayCrypto.open(ct, key(code))).jsonObject
    /* ------------------------------ állapot ------------------------------- */
    private fun stateFile(): File = File(Db.root, STATE_FILE)
    private fun loadState(): LinkedHashMap<String, Entry> {
        val out = LinkedHashMap<String, Entry>()
        runCatching {
            val f = stateFile()
            if (!f.exists()) return out
            val o = AppJson.parseToJsonElement(f.readText(StandardCharsets.UTF_8)).jsonObject
            for ((id, v) in o) {
                val e = v as? JsonObject ?: continue
                out[id] = Entry(
                    at = e["at"]?.jsonPrimitive?.longOrNull ?: 0L,
                    hash = e["hash"]?.jsonPrimitive?.contentOrNull ?: "",
                    deletedAt = e["deletedAt"]?.jsonPrimitive?.longOrNull ?: 0L
                )
            }
        }
        return out
    }
    private fun saveState(state: Map<String, Entry>) {
        runCatching {
            val o = buildJsonObject {
                for ((id, e) in state) put(id, buildJsonObject {
                    put("at", e.at); put("hash", e.hash); if (e.deletedAt > 0) put("deletedAt", e.deletedAt)
                })
            }
            stateFile().parentFile?.mkdirs()
            stateFile().writeText(o.toString(), StandardCharsets.UTF_8)
        }
    }
    private fun docFields(id: String, payload: JsonObject, at: Long, deleted: Boolean, rev: Long, code: String, device: String): Map<String, Any?> = mapOf(
        "id" to id, "updatedAt" to at, "rev" to rev, "deleted" to deleted,
        "device" to device, "encVersion" to ENC_VERSION, "ct" to encrypt(code, payload)
    )
    /* ------------------------------- szinkron ----------------------------- */
    fun sync(fs: FirestoreClient = FirestoreClient(), device: String = "android"): Result {
        val s = Db.settings.value
        if (!s.syncChats) return Result(error = "A beszélgetés-szinkron nincs bekapcsolva.")
        val code = s.syncCode.trim()
        if (code.isBlank()) return Result(error = "Nincs megadva szinkronkód.")
        return try {
            val p = path(code)
            val state = loadState()
            val now = System.currentTimeMillis()
            val remote = HashMap<String, Remote>()
            // Minden távoli dokumentumot előbb kiolvasunk és ellenőrzünk – hiba esetén nincs helyi változás.
            for (d in fs.listPath(p, pageSize = 100, maxPages = 10)) {
                val id = d.str("id") ?: d.id
                if (d.long("encVersion") != ENC_VERSION) throw IllegalArgumentException("Ismeretlen chat-szinkron verzió ($id).")
                val ct = d.str("ct") ?: throw IllegalArgumentException("Hiányzó titkosított beszélgetés ($id).")
                val deleted = d.bool("deleted") == true
                val payload = decrypt(code, ct)
                remote[id] = Remote(id, d.long("updatedAt") ?: 0L, d.long("rev") ?: 0L, deleted, d.str("device") ?: "", d.updateTime, payload)
            }
            var pushed = 0; var pulled = 0; var removed = 0
            // 1) Helyben törölt beszélgetések: sírkő a felhőbe (hogy a másik eszközön is eltűnjön).
            for ((id, e) in state.toMap()) {
                if (e.deletedAt == 0L && Db.chat(id) == null) {
                    val r = remote[id]
                    if (r == null || (!r.deleted && r.updatedAt <= e.at)) {
                        val t = maxOf(now, (r?.updatedAt ?: 0L) + 1)
                        val tomb = buildJsonObject { put("v", ENC_VERSION); put("id", id); put("deleted", true) }
                        fs.setPath(p, id, docFields(id, tomb, t, true, (r?.rev ?: 0L) + 1, code, device), r?.updateTime?.let { mapOf("updateTime" to it) })
                        state[id] = e.copy(deletedAt = t)
                        pushed++
                    }
                }
            }
            // 2) Helyi élő beszélgetések.
            for (c in Db.chats.toList()) {
                if (c.kind == "group") continue
                val localPayload = trimPayload(payloadOf(c))
                val localHash = hashOf(localPayload)
                val r = remote[c.id]
                if (r == null) {
                    fs.setPath(p, c.id, docFields(c.id, localPayload, c.updatedAt, false, 1, code, device), null)
                    state[c.id] = Entry(c.updatedAt, localHash)
                    pushed++
                    continue
                }
                if (r.deleted) {
                    if (winner(c.updatedAt, r.updatedAt, r.device, true) == "remote") {
                        Db.deleteChat(c.id)
                        state.remove(c.id)
                        removed++
                    } else {
                        val t = r.updatedAt + 1
                        fs.setPath(p, c.id, docFields(c.id, localPayload, t, false, r.rev + 1, code, device), r.updateTime?.let { mapOf("updateTime" to it) })
                        state[c.id] = Entry(t, localHash)
                        pushed++
                    }
                    continue
                }
                val rp = r.payload
                val same = rp != null && hashOf(trimPayload(rp)) == localHash
                if (same) {
                    if (c.updatedAt != r.updatedAt) Db.saveChat(c.copy(updatedAt = r.updatedAt))
                    state[c.id] = Entry(r.updatedAt, localHash)
                    continue
                }
                if (winner(c.updatedAt, r.updatedAt, r.device, false) == "remote" && rp != null) {
                    val next = convFromPayload(rp, c)
                    if (next != c) { Db.saveChat(next); pulled++ }
                    state[c.id] = Entry(r.updatedAt, hashOf(trimPayload(rp)))
                } else {
                    val t = maxOf(c.updatedAt, r.updatedAt + 1)
                    val sent = if (t == c.updatedAt) localPayload else trimPayload(payloadOf(c.copy(updatedAt = t)))
                    fs.setPath(p, c.id, docFields(c.id, sent, t, false, r.rev + 1, code, device), r.updateTime?.let { mapOf("updateTime" to it) })
                    if (t != c.updatedAt) Db.saveChat(c.copy(updatedAt = t))
                    state[c.id] = Entry(t, hashOf(sent))
                    pushed++
                }
            }
            // 3) Távoli beszélgetések, amelyek helyben nincsenek (és nem most töröltük őket).
            for ((id, r) in remote) {
                if (Db.chat(id) != null) continue
                val e = state[id]
                if (e != null && e.deletedAt > 0) {
                    if (r.updatedAt > e.deletedAt && !r.deleted && r.payload != null) {
                        Db.saveChat(convFromPayload(r.payload, null))
                        state[id] = Entry(r.updatedAt, hashOf(trimPayload(r.payload)))
                        pulled++
                    }
                    continue
                }
                if (r.deleted) { state.remove(id); continue }
                val rp = r.payload ?: continue
                Db.saveChat(convFromPayload(rp, null))
                state[id] = Entry(r.updatedAt, hashOf(trimPayload(rp)))
                pulled++
            }
            saveState(state)
            Db.save("chats")
            Result(pushed, pulled, removed)
        } catch (e: Exception) {
            Result(error = e.message ?: e.javaClass.simpleName)
        }
    }
    /** Állapot-tisztítás (pl. kijelentkezéskor vagy szinkronkód váltásakor). */
    fun resetState() { runCatching { stateFile().delete() } }
    /** A szinkronkód ujjlenyomata – csak a naplózáshoz, nem titok. */
    fun roomId(code: String): String = b64url(sha256("treeai-chat-room|${code.trim()}")).take(8)
}
