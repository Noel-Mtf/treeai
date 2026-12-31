package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.core.newId
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.GroupChatInfo
import hu.treeai.android.model.GroupMember
import hu.treeai.android.model.Message
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * Csoportos chat kezelő (Android 1.0.10) – pontosan a laptopos `src/main/groupchat.js` titkosított
 * Firestore-formátumával dolgozik, hogy a laptopos és az androidos tagok ugyanabban a csoportban
 * beszélgethessenek:
 *
 *  - `treeaiGroups/<groupId>`                    : { v, createdAt, updatedAt }
 *  - `treeaiGroups/<groupId>/meta/info`          : { enc: { name, createdAt, ownerMemberId }, at }
 *  - `treeaiGroups/<groupId>/members/<memberId>` : { enc: { name, joinedAt }, joinedAt, role: owner|member, next? }
 *  - `treeaiGroups/<groupId>/messages/<msgId>`   : { seq, at, from: memberId, enc: { text, name, kind: user|ai } }
 *
 * A titkosítás kulcsa a meghívókódból származik (PBKDF2-HMAC-SHA256, 210 000 kör, AES-256-GCM),
 * a csoportazonosító pedig sha256("treeai-group-room|<kód>") első 32 base64url karaktere.
 *
 * A osztály szándékosan független az Android-API-któl (a [GroupChat.Store] adatbázis-írást és
 * -olvasást végez, a [clock], [codeGen], [memberIdGen] és [msgIdGen] pedig tesztben cserélhető).
 */
class GroupRooms(
    private val store: GroupChat.Store,
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val codeGen: () -> String = { GroupChat.newCode() },
    private val memberIdGen: () -> String = { GroupChat.memberId() },
    private val msgIdGen: (Long) -> String = { at -> GroupChat.messageId(at) }
) {
    /** Emberi hibaüzenetű kivétel (a felület ezt mutatja). */
    class GroupError(message: String) : Exception(message)

    /** A helyi üzenetek azonosítója: a Firestore-üzenet dokumentumazonosítójából (így nem duplázódnak). */
    companion object {
        const val PREFIX = "gm-"
        fun errorText(err: Throwable?): String {
            val m = err?.message ?: return "Ismeretlen hiba."
            if (Regex("ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed|Unable to resolve host|network|Failed to connect|timeout", RegexOption.IGNORE_CASE).containsMatchIn(m)) {
                return "Nincs internetkapcsolat, a csoport szinkronja később újrapróbál."
            }
            return m
        }
    }

    private var lastSeq = 0L
    private fun nextSeq(at: Long): Long {
        var seq = at * 1000L
        if (seq <= lastSeq) seq = lastSeq + 1
        lastSeq = seq
        return seq
    }

    private fun seal(key: ByteArray, obj: JsonObject): String = RelayCrypto.seal(obj.toString(), key)
    private fun open(key: ByteArray, enc: String): JsonObject? = runCatching {
        AppJson.parseToJsonElement(RelayCrypto.open(enc, key)).jsonObject
    }.getOrNull()

    /* ------------------------------ olvasás ------------------------------ */

    private data class RawMember(val id: String, val name: String, val joinedAt: Long, val owner: Boolean, val next: String = "") {
        val role: String get() = if (owner) "owner" else "member"
    }

    private fun readMeta(groupId: String, key: ByteArray): JsonObject? {
        val doc = store.list(GroupChat.metaPathOf(groupId)).firstOrNull { it.id == "info" } ?: return null
        val enc = doc.str("enc") ?: return null
        return open(key, enc)
    }

    private fun readMembers(groupId: String, key: ByteArray): List<RawMember> {
        val out = ArrayList<RawMember>()
        for (d in store.list(GroupChat.membersPathOf(groupId))) {
            val enc = d.str("enc") ?: continue
            val v = open(key, enc) ?: continue
            val name = v["name"]?.jsonPrimitive?.contentOrNull ?: "Tag"
            val joinedAt = v["joinedAt"]?.jsonPrimitive?.longOrNull ?: (d.long("joinedAt") ?: 0L)
            out.add(RawMember(d.id, name, joinedAt, d.str("role") == "owner", d.str("next").orEmpty()))
        }
        return out.sortedWith(compareBy<RawMember> { if (it.owner) 0 else 1 }.thenBy { it.joinedAt }).take(GroupChat.MAX_MEMBERS)
    }

    private fun readMessages(groupId: String, key: ByteArray): List<GroupChat.RemoteMessage> {
        val out = ArrayList<Pair<Long, GroupChat.RemoteMessage>>()
        for (d in store.list(GroupChat.messagesPathOf(groupId))) {
            val enc = d.str("enc") ?: continue
            val v = open(key, enc) ?: continue
            val at = d.long("at") ?: 0L
            val kind = if (v["kind"]?.jsonPrimitive?.contentOrNull == "ai") "ai" else "user"
            out.add((d.long("seq") ?: 0L) to GroupChat.RemoteMessage(
                id = d.id,
                text = v["text"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                name = v["name"]?.jsonPrimitive?.contentOrNull.orEmpty().ifBlank { "Tag" },
                kind = kind,
                senderId = d.str("from").orEmpty(),
                at = at
            ))
        }
        return out.sortedWith(compareBy<Pair<Long, GroupChat.RemoteMessage>> { it.second.at }.thenBy { it.first }.thenBy { it.second.id })
            .map { it.second }.takeLast(GroupChat.MAX_MESSAGES)
    }

    /* ------------------------------ létrehozás / csatlakozás ------------------------------ */

    private fun welcome(agentId: String, title: String, info: GroupChatInfo, at: Long, text: String): Conversation {
        val msg = Message(id = newId("m"), role = "info", content = text, createdAt = at)
        return Conversation(
            id = newId("c"), agentId = agentId, title = title, createdAt = at, updatedAt = at,
            messages = listOf(msg), kind = "group", groupCode = info.code, groupId = info.groupId,
            memberId = info.memberId, groupOwner = info.owner, titleAuto = false, group = info
        )
    }

    /** Új csoport létrehozása: a csoport, a titkosított meta és a tulajdonos tagdokumentuma felmegy a Firestore-ba. */
    fun create(name: String, myName: String, agentId: String): Conversation {
        val cleanName = name.trim().take(80).ifBlank { "Csoport" }
        val me = myName.trim().take(40).ifBlank { "Tulajdonos" }
        val code = codeGen()
        val groupId = GroupChat.groupId(code)
        val key = GroupChat.key(code)
        val memberId = memberIdGen()
        val at = clock()
        try {
            store.set(GroupChat.COLLECTION, groupId, GroupChat.groupFields(at))
            store.set(GroupChat.metaPathOf(groupId), "info", GroupChat.metaFields(code, cleanName, memberId, at, at))
            store.set(GroupChat.membersPathOf(groupId), memberId, GroupChat.memberFields(code, me, at, "owner"))
        } catch (e: Exception) {
            throw GroupError(errorText(e))
        }
        val info = GroupChatInfo(
            code = code, groupId = groupId, memberId = memberId, owner = true, name = cleanName, myName = me,
            joinedAt = at, members = listOf(GroupMember(memberId, me, at, "owner")), lastSyncAt = at
        )
        return welcome(agentId, cleanName, info, at, "Csoport létrehozva. Meghívókód: ${GroupChat.displayCode(code)} – ezzel csatlakozhatnak a tagok.")
    }

    /** Csatlakozás meghívókóddal (a kötőjel és a kis-nagybetű nem számít). Rossz vagy visszavont kódnál [GroupChat.INVALID_CODE]. */
    fun join(rawCode: String, myName: String, agentId: String): Conversation {
        val code = GroupChat.normalizeCode(rawCode)
        if (code.length != GroupChat.CODE_LEN) throw GroupError(GroupChat.INVALID_CODE)
        val me = myName.trim().take(40).ifBlank { "Tag" }
        val groupId = GroupChat.groupId(code)
        val key = GroupChat.key(code)
        val metaDoc = try {
            store.list(GroupChat.metaPathOf(groupId)).firstOrNull { it.id == "info" }
        } catch (e: Exception) {
            throw GroupError(errorText(e))
        }
        val meta = metaDoc?.str("enc")?.let { open(key, it) }
        val gname = meta?.get("name")?.jsonPrimitive?.contentOrNull.orEmpty()
        if (gname.isBlank()) throw GroupError(GroupChat.INVALID_CODE)
        val memberId = memberIdGen()
        val at = clock()
        try {
            store.set(GroupChat.membersPathOf(groupId), memberId, GroupChat.memberFields(code, me, at, "member"))
        } catch (e: Exception) {
            throw GroupError(errorText(e))
        }
        val info = GroupChatInfo(
            code = code, groupId = groupId, memberId = memberId, owner = false, name = gname, myName = me,
            joinedAt = at, members = listOf(GroupMember(memberId, me, at, "member"))
        )
        val conv = welcome(agentId, gname, info, at, "Csatlakoztál a(z) „$gname” csoporthoz.")
        return sync(conv)
    }

    /* ------------------------------ szinkron ------------------------------ */

    /**
     * A csoport szinkronja: tagok, meta, üzenetek olvasása és visszafejtése, az újak beillesztése.
     * Kezeli a kódváltást (a saját tagdokumentum „next” mezője) és az eltávolítást is.
     * Hálózati hiba esetén nem dob: a visszaadott beszélgetés `group.error` mezőjében jelzi.
     */
    fun sync(conv: Conversation): Conversation {
        var g = conv.group ?: return conv
        if (g.left) return conv
        return try {
            var key = GroupChat.key(g.code)
            var members = readMembers(g.groupId, key)
            val mine = members.firstOrNull { it.id == g.memberId }
            val nextCode = mine?.next?.takeIf { it.isNotBlank() }?.let { open(key, it) }
                ?.get("code")?.jsonPrimitive?.contentOrNull.orEmpty().let { GroupChat.normalizeCode(it) }
            if (nextCode.length == GroupChat.CODE_LEN && nextCode != g.code) {
                // A tulajdonos új kódot generált: átállunk az új szobára (a régi kulccsal titkosított üzenetből).
                g = g.copy(code = nextCode, groupId = GroupChat.groupId(nextCode), owner = false, removed = false, error = "")
                key = GroupChat.key(g.code)
                members = readMembers(g.groupId, key)
            }
            val me = members.firstOrNull { it.id == g.memberId }
            if (members.isNotEmpty() && me == null) {
                return conv.copy(group = g.copy(removed = true, error = "Eltávolítottak a csoportból.", lastSyncAt = clock()))
            }
            g = g.copy(
                members = members.map { GroupMember(it.id, it.name, it.joinedAt, it.role) },
                owner = me?.owner == true,
                myName = me?.name ?: g.myName
            )
            val gname = readMeta(g.groupId, key)?.get("name")?.jsonPrimitive?.contentOrNull.orEmpty()
            if (gname.isNotBlank()) g = g.copy(name = gname)
            val incoming = readMessages(g.groupId, key)
            val have = conv.messages.map { it.id }.filter { it.startsWith(PREFIX) }.map { it.removePrefix(PREFIX) }.toSet()
            val added = incoming.filter { it.id !in have }.map { r ->
                Message(
                    id = PREFIX + r.id, role = if (r.kind == "ai") "assistant" else "user", content = r.text,
                    createdAt = r.at, senderName = r.name, senderId = r.senderId
                )
            }
            val now = clock()
            g = g.copy(lastSyncAt = now, error = "", removed = false)
            conv.copy(
                title = g.name.ifBlank { conv.title },
                updatedAt = if (added.isNotEmpty()) now else conv.updatedAt,
                messages = (conv.messages + added).sortedBy { it.createdAt },
                group = g, groupCode = g.code, groupId = g.groupId, groupOwner = g.owner
            )
        } catch (e: Exception) {
            conv.copy(group = g.copy(lastSyncAt = clock(), error = errorText(e)))
        }
    }

    /* ------------------------------ üzenetküldés ------------------------------ */

    /** Üzenet feladása a csoportba (titkosítva a Firestore-ba), és a helyi másolat hozzáadása. */
    fun post(conv: Conversation, text: String, kind: String = "user", name: String? = null): Pair<Conversation, Message> {
        val g = conv.group ?: throw GroupError("Ez nem csoportos beszélgetés.")
        if (g.removed) throw GroupError("Eltávolítottak a csoportból.")
        if (g.left) throw GroupError("Kiléptél a csoportból.")
        val body = text.trim().take(GroupChat.MAX_TEXT)
        if (body.isBlank()) throw GroupError("Az üzenet nem lehet üres.")
        val senderName = (name ?: g.myName).trim().take(40).ifBlank { "Én" }
        val at = clock()
        val msgId = msgIdGen(at)
        val fields = mapOf(
            "seq" to nextSeq(at), "at" to at, "from" to g.memberId,
            "enc" to GroupChat.encrypt(g.code, GroupChat.messagePlaintext(body, senderName, kind))
        )
        try {
            store.set(GroupChat.messagesPathOf(g.groupId), msgId, fields)
        } catch (e: Exception) {
            throw GroupError(errorText(e))
        }
        val m = Message(
            id = PREFIX + msgId, role = if (kind == "ai") "assistant" else "user", content = body,
            createdAt = at, senderName = senderName, senderId = g.memberId
        )
        return conv.copy(messages = (conv.messages + m).sortedBy { it.createdAt }, updatedAt = at) to m
    }

    /** Az AI válaszának felküldése a csoportba (kind: "ai"). */
    fun postAi(conv: Conversation, text: String, agentName: String): Conversation = post(conv, text, "ai", agentName).first

    /* ------------------------------ tagság ------------------------------ */

    /** Kilépés: a saját tagdokumentum törlése (best effort), a beszélgetés helyben megmarad, jelölve. */
    fun leave(conv: Conversation): Conversation {
        val g = conv.group ?: throw GroupError("Ez nem csoportos beszélgetés.")
        runCatching { store.remove(GroupChat.membersPathOf(g.groupId), g.memberId) }
        return conv.copy(group = g.copy(left = true, error = "Kiléptél a csoportból."))
    }

    /** Tag eltávolítása (csak a tulajdonos; a saját magát nem, arra a Kilépés van). */
    fun removeMember(conv: Conversation, memberId: String): Conversation {
        val g = conv.group ?: throw GroupError("Ez nem csoportos beszélgetés.")
        if (!g.owner) throw GroupError("Csak a csoport tulajdonosa távolíthat el tagot.")
        if (memberId.isBlank() || memberId == g.memberId) throw GroupError("Saját magadat nem távolíthatod el; használd a Kilépés gombot.")
        try {
            store.remove(GroupChat.membersPathOf(g.groupId), memberId)
        } catch (e: Exception) {
            throw GroupError(errorText(e))
        }
        return conv.copy(group = g.copy(members = g.members.filter { it.id != memberId }))
    }

    /**
     * Új meghívókód (csak a tulajdonos): új kód → új szoba → új kulcs. A tagok és a legutóbbi üzenetek
     * átíródnak az új szobába, a régi tagdokumentumokba titkosított „next” mező kerül, amiből a többi
     * tag appja automatikusan átáll; a régi meta és üzenetek törlődnek (a régi kód új belépésre nem jó).
     */
    fun rotate(conv: Conversation): Conversation {
        val g = conv.group ?: throw GroupError("Ez nem csoportos beszélgetés.")
        if (!g.owner) throw GroupError("Csak a csoport tulajdonosa generálhat új kódot.")
        val oldKey = GroupChat.key(g.code)
        val oldMembers = readMembers(g.groupId, oldKey)
        val oldMessages = readMessages(g.groupId, oldKey)
        val newCode = codeGen()
        val newGroupId = GroupChat.groupId(newCode)
        val newKey = GroupChat.key(newCode)
        val at = clock()
        val createdAt = g.joinedAt.takeIf { it > 0 } ?: at
        try {
            store.set(GroupChat.COLLECTION, newGroupId, GroupChat.groupFields(createdAt, at))
            store.set(GroupChat.metaPathOf(newGroupId), "info", GroupChat.metaFields(newCode, g.name.ifBlank { conv.title }, g.memberId, createdAt, at))
            for (m in oldMembers) store.set(GroupChat.membersPathOf(newGroupId), m.id, GroupChat.memberFields(newCode, m.name, m.joinedAt, m.role))
            if (oldMembers.none { it.id == g.memberId }) {
                store.set(GroupChat.membersPathOf(newGroupId), g.memberId, GroupChat.memberFields(newCode, g.myName.ifBlank { "Tulajdonos" }, createdAt, "owner"))
            }
            for (msg in oldMessages.takeLast(GroupChat.MAX_COPY_ON_ROTATE)) {
                store.set(GroupChat.messagesPathOf(newGroupId), msg.id, mapOf(
                    "seq" to nextSeq(at), "at" to msg.at, "from" to msg.senderId,
                    "enc" to GroupChat.encrypt(newCode, GroupChat.messagePlaintext(msg.text, msg.name, msg.kind))
                ))
            }
        } catch (e: Exception) {
            throw GroupError(errorText(e))
        }
        // A régi tagok értesítése: a régi tagdokumentumukba titkosított „next” mező (a régi kulccsal).
        runCatching {
            val next = GroupChat.nextField(g.code, newCode, at)
            for (d in store.list(GroupChat.membersPathOf(g.groupId))) {
                val enc = d.str("enc") ?: continue
                store.set(GroupChat.membersPathOf(g.groupId), d.id, mapOf(
                    "enc" to enc, "joinedAt" to (d.long("joinedAt") ?: 0L),
                    "role" to if (d.str("role") == "owner") "owner" else "member", "next" to next
                ))
            }
        }
        runCatching { store.remove(GroupChat.metaPathOf(g.groupId), "info") }
        runCatching { for (d in store.list(GroupChat.messagesPathOf(g.groupId))) store.remove(GroupChat.messagesPathOf(g.groupId), d.id) }
        val ng = g.copy(code = newCode, groupId = newGroupId, lastSyncAt = at, error = "")
        return conv.copy(group = ng, groupCode = newCode, groupId = newGroupId)
    }
}
