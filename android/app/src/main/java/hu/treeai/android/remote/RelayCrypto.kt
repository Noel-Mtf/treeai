package hu.treeai.android.remote

import hu.treeai.android.core.b64url
import hu.treeai.android.core.b64urlDecode
import hu.treeai.android.core.sha256
import java.io.ByteArrayOutputStream
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * A TreeAI átjáró titkosítása – pontosan ugyanaz, mint a desktop src/main/relay.js-ben:
 *  - room  = base64url(sha256("treeai-relay-room|" + secret)) első 32 karaktere
 *  - kulcs = HKDF-SHA256(ikm = base64url_decode(secret), salt = "treeai-relay-salt-v1", info = "treeai-relay-key-v1", 32 bájt)
 *  - seal  = base64url_nopad(iv(12) || tag(16) || ct), AES-256-GCM, a nyílt szöveg UTF-8 JSON
 */
object RelayCrypto {
    const val SALT = "treeai-relay-salt-v1"
    const val INFO = "treeai-relay-key-v1"
    const val CHUNK_SIZE = 240000
    const val MAX_ENVELOPE_BYTES = 4 * 1024 * 1024

    fun room(secret: String): String = b64url(sha256("treeai-relay-room|$secret")).take(32)

    fun newSecret(): String {
        val b = ByteArray(32)
        SecureRandom().nextBytes(b)
        return b64url(b)
    }

    fun hkdfSha256(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int = 32): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        val realSalt = if (salt.isEmpty()) ByteArray(32) else salt
        mac.init(SecretKeySpec(realSalt, "HmacSHA256"))
        val prk = mac.doFinal(ikm)
        mac.init(SecretKeySpec(prk, "HmacSHA256"))
        val out = ByteArrayOutputStream()
        var t = ByteArray(0)
        var counter = 1
        while (out.size() < length) {
            mac.reset()
            mac.update(t)
            mac.update(info)
            mac.update(counter.toByte())
            t = mac.doFinal()
            out.write(t)
            counter++
        }
        return out.toByteArray().copyOf(length)
    }

    fun key(secret: String): ByteArray = hkdfSha256(b64urlDecode(secret), SALT.toByteArray(Charsets.UTF_8), INFO.toByteArray(Charsets.UTF_8), 32)

    fun seal(plain: String, key: ByteArray, iv: ByteArray = ByteArray(12).also { SecureRandom().nextBytes(it) }): String {
        require(iv.size == 12) { "Az IV 12 bájt kell legyen." }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        val out = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))   // ct || tag
        val tag = out.copyOfRange(out.size - 16, out.size)
        val ct = out.copyOfRange(0, out.size - 16)
        val packed = ByteArray(12 + 16 + ct.size)
        System.arraycopy(iv, 0, packed, 0, 12)
        System.arraycopy(tag, 0, packed, 12, 16)
        System.arraycopy(ct, 0, packed, 28, ct.size)
        return b64url(packed)
    }

    fun open(packed: String, key: ByteArray): String {
        val buf = b64urlDecode(packed)
        if (buf.size < 29) throw IllegalArgumentException("Sérült boríték.")
        val iv = buf.copyOfRange(0, 12)
        val tag = buf.copyOfRange(12, 28)
        val ct = buf.copyOfRange(28, buf.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        val all = ByteArray(ct.size + 16)
        System.arraycopy(ct, 0, all, 0, ct.size)
        System.arraycopy(tag, 0, all, ct.size, 16)
        return String(cipher.doFinal(all), Charsets.UTF_8)
    }

    fun chunk(s: String, size: Int = CHUNK_SIZE): List<String> {
        if (s.isEmpty()) return listOf("")
        if (s.length <= size) return listOf(s)
        val out = ArrayList<String>()
        var i = 0
        while (i < s.length) { out.add(s.substring(i, minOf(i + size, s.length))); i += size }
        return out
    }

    fun newEid(): String {
        val b = ByteArray(9)
        SecureRandom().nextBytes(b)
        return b64url(b)
    }

    /** Egy boríték darabjai: (eid, parts). */
    fun pack(obj: String, key: ByteArray): Pair<String, List<String>> = newEid() to chunk(seal(obj, key))

    /** A dokumentumokból összeállítja a teljes borítékokat. */
    class Group(val eid: String, val n: Int) {
        val parts = HashMap<Int, String>()
        val docs = ArrayList<String>()
        var at: Long = 0
        fun complete() = parts.size >= n
        fun joined(): String {
            val sb = StringBuilder()
            for (i in 0 until n) sb.append(parts[i] ?: "")
            return sb.toString()
        }
    }

    fun collect(docs: List<FsDoc>): Pair<List<Group>, List<Group>> {
        val groups = LinkedHashMap<String, Group>()
        for (d in docs) {
            val eid = d.str("eid") ?: continue
            val g = groups.getOrPut(eid) { Group(eid, d.long("n")?.toInt() ?: 1) }
            g.parts[d.long("p")?.toInt() ?: 0] = d.str("ct") ?: ""
            g.docs.add(d.id)
            g.at = maxOf(g.at, d.long("at") ?: 0L)
        }
        val complete = ArrayList<Group>()
        val incomplete = ArrayList<Group>()
        for (g in groups.values) if (g.complete()) complete.add(g) else incomplete.add(g)
        return complete to incomplete
    }
}
