package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.core.b64url
import hu.treeai.android.core.newId
import hu.treeai.android.core.sha256
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** A laptopos TreeAI-val közös, titkosított csoportos chat protokollja. */
object GroupChat {
    const val COLLECTION = "treeaiGroups"
    const val CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
    const val CODE_LEN = 10
    const val MAX_TEXT = 16000
    const val MAX_MEMBERS = 100
    const val MAX_MESSAGES = 400
    const val MAX_COPY_ON_ROTATE = 150
    const val VISIBLE_MS = 3000L
    const val HIDDEN_MS = 20000L
    const val INVALID_CODE = "Érvénytelen vagy visszavont meghívókód."
    private const val KEY_SALT = "treeai-group-salt-v1|"
    private const val KEY_ITERATIONS = 210_000

    @Serializable data class Meta(val name: String, val createdAt: Long, val ownerMemberId: String)
    @Serializable data class Member(val name: String, val joinedAt: Long, val memberId: String, val owner: Boolean = false)
    @Serializable data class RemoteMessage(val id: String, val text: String, val name: String, val kind: String, val senderId: String, val at: Long)

    fun normalizeCode(code: String): String = code.uppercase().filter { it in CODE_ALPHABET }.take(10)
    fun displayCode(code: String): String = normalizeCode(code).let { if (it.length <= 5) it else it.take(5) + "-" + it.drop(5) }
    fun newCode(random: SecureRandom = SecureRandom()): String = buildString { repeat(CODE_LEN) { append(CODE_ALPHABET[random.nextInt(CODE_ALPHABET.length)]) } }
    fun groupId(code: String): String = b64url(sha256("treeai-group-room|${normalizeCode(code)}")).take(32)
    fun groupPath(code: String): String = "$COLLECTION/${groupId(code)}"
    fun metaPath(code: String): String = "${groupPath(code)}/meta"
    fun membersPath(code: String): String = "${groupPath(code)}/members"
    fun messagesPath(code: String): String = "${groupPath(code)}/messages"
    /** Ugyanazok az útvonalak, de már kiszámolt csoportazonosítóval (kódváltás után is jó). */
    fun metaPathOf(groupId: String): String = "$COLLECTION/$groupId/meta"
    fun membersPathOf(groupId: String): String = "$COLLECTION/$groupId/members"
    fun messagesPathOf(groupId: String): String = "$COLLECTION/$groupId/messages"
    fun groupFields(createdAt: Long, updatedAt: Long = createdAt): Map<String, Any?> = mapOf("v" to 1L, "createdAt" to createdAt, "updatedAt" to updatedAt)
    fun metaFields(code: String, name: String, ownerMemberId: String, createdAt: Long = System.currentTimeMillis(), at: Long = createdAt): Map<String, Any?> = mapOf("enc" to encrypt(code, buildJsonObject { put("name", name); put("createdAt", createdAt); put("ownerMemberId", ownerMemberId) }.toString()), "at" to at)
    fun memberFields(code: String, name: String, joinedAt: Long = System.currentTimeMillis(), role: String = "member"): Map<String, Any?> = mapOf("enc" to encrypt(code, buildJsonObject { put("name", name); put("joinedAt", joinedAt) }.toString()), "joinedAt" to joinedAt, "role" to if (role == "owner") "owner" else "member")
    /** A tulajdonos kódváltásakor a régi tagdokumentumba írt titkosított „next” mező (a régi kulccsal). */
    fun nextField(code: String, newCode: String, at: Long): String = encrypt(code, buildJsonObject { put("code", newCode); put("at", at) }.toString())
    fun key(code: String): ByteArray {
        val normalized = normalizeCode(code)
        val spec = PBEKeySpec(normalized.toCharArray(), (KEY_SALT + groupId(normalized)).toByteArray(StandardCharsets.UTF_8), KEY_ITERATIONS, 256)
        return try { SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded } finally { spec.clearPassword() }
    }
    fun encrypt(code: String, text: String, iv: ByteArray? = null): String = if (iv == null) RelayCrypto.seal(text, key(code)) else RelayCrypto.seal(text, key(code), iv)
    fun decrypt(code: String, cipherText: String): String = RelayCrypto.open(cipherText, key(code))
    fun memberId(): String = b64url(ByteArray(12).also { SecureRandom().nextBytes(it) }).take(16)
    fun messageId(at: Long = System.currentTimeMillis()): String = "$at-" + String.format("%06x", SecureRandom().nextInt(0x1000000))

    fun messagePlaintext(text: String, name: String, kind: String): String = buildJsonObject {
        put("text", text); put("name", name); put("kind", kind)
    }.toString()

    fun decodeMessage(code: String, doc: FsDoc): RemoteMessage {
        val o = AppJson.parseToJsonElement(decrypt(code, doc.str("enc") ?: error("Hiányzó titkosított csoportüzenet."))).jsonObject
        return RemoteMessage(doc.id, o["text"]?.jsonPrimitive?.contentOrNull.orEmpty(), o["name"]?.jsonPrimitive?.contentOrNull.orEmpty(), o["kind"]?.jsonPrimitive?.contentOrNull ?: "user", doc.str("from").orEmpty(), doc.long("at") ?: 0L)
    }

    fun aiTrigger(text: String): Boolean {
        val lower = text.lowercase()
        return lower.trimStart().startsWith("/ai") || Regex("(^|[^\\p{L}\\p{N}])@(ai|bit|byte)([^\\p{L}\\p{N}]|$)").containsMatchIn(lower)
    }
    fun mergeMessages(local: List<RemoteMessage>, remote: List<RemoteMessage>): List<RemoteMessage> = (local + remote).distinctBy { it.id }.sortedWith(compareBy<RemoteMessage> { it.at }.thenBy { it.id })
    fun removed(myMemberId: String, members: List<Member>): Boolean = myMemberId.isNotBlank() && members.none { it.memberId == myMemberId }

    /** Firestore-írások közös, tesztelhető adaptere. */
    interface Store {
        fun list(path: String): List<FsDoc>
        fun set(path: String, id: String, fields: Map<String, Any?>)
        fun remove(path: String, id: String)
    }
    class FirestoreStore(private val fs: FirestoreClient = FirestoreClient()) : Store {
        override fun list(path: String) = fs.listPath(path, pageSize = 200, maxPages = 20)
        override fun set(path: String, id: String, fields: Map<String, Any?>) = fs.setPath(path, id, fields)
        override fun remove(path: String, id: String) = fs.deletePath(path, id)
    }

    fun messageFields(code: String, memberId: String, text: String, name: String, kind: String, at: Long = System.currentTimeMillis()): Map<String, Any?> = mapOf(
        "seq" to at * 1000L, "at" to at, "from" to memberId, "enc" to encrypt(code, messagePlaintext(text, name, kind))
    )
}
