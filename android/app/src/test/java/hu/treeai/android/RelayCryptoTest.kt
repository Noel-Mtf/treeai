package hu.treeai.android

import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.RelayCrypto
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Az átjáró titkosítása bitre ugyanaz kell legyen, mint a laptop TreeAI relay.js-ében –
 * a tesztvektorokat a laptop kódjával (node relay.js) számoltuk ki.
 */
class RelayCryptoTest {
    private val secret = "teszt-titok-1234567890abcdef"

    private fun hex(b: ByteArray): String = b.joinToString("") { "%02x".format(it) }

    @Test fun roomMatchesDesktop() {
        assertEquals("ofoaAWkufmqL5oBrjaCxavpC3IeT64eF", RelayCrypto.room(secret))
    }

    @Test fun keyMatchesDesktop() {
        assertEquals("3701d75b756c678920a6a9ac33e2c8bd0af8e8077db737ec526b8a4ccd925ad9", hex(RelayCrypto.key(secret)))
    }

    @Test fun sealMatchesDesktopWithFixedIv() {
        val key = RelayCrypto.key(secret)
        val iv = ByteArray(12) { 7 }
        val packed = RelayCrypto.seal("""{"hello":"világ","n":42}""", key, iv)
        assertEquals("BwcHBwcHBwcHBwcHwwinnfftYCp5klwFsyJlNkSfLeDwGzsthQVmsBVWXjdYO6g1VebJ-3c", packed)
        // és visszafejthető a saját nyitóval
        assertEquals("""{"hello":"világ","n":42}""", RelayCrypto.open(packed, key))
    }

    @Test fun sealOpenRoundtripWithRandomIv() {
        val key = RelayCrypto.key(secret)
        val plain = """{"type":"req","text":"Szia, ez egy hosszú üzenet – ékezetekkel, emojival 🚀 és idézőjelekkel \"is\"."}"""
        val a = RelayCrypto.seal(plain, key)
        val b = RelayCrypto.seal(plain, key)
        assertNotEquals("minden titkosítás új IV-t kap", a, b)
        assertEquals(plain, RelayCrypto.open(a, key))
        assertEquals(plain, RelayCrypto.open(b, key))
    }

    @Test fun openWithWrongKeyFails() {
        val key = RelayCrypto.key(secret)
        val other = RelayCrypto.key("masik-titok-0000000000000000000")
        val packed = RelayCrypto.seal("titkos szöveg", key)
        var failed = false
        try { RelayCrypto.open(packed, other) } catch (e: Exception) { failed = true }
        assertTrue("idegen kulccsal nem nyílik meg", failed)
    }

    @Test fun tamperedEnvelopeFails() {
        val key = RelayCrypto.key(secret)
        val packed = RelayCrypto.seal("titkos szöveg", key)
        val bytes = java.util.Base64.getUrlDecoder().decode(packed)
        bytes[bytes.size - 1] = (bytes[bytes.size - 1].toInt() xor 1).toByte()
        val bad = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        var failed = false
        try { RelayCrypto.open(bad, key) } catch (e: Exception) { failed = true }
        assertTrue("a módosított boríték nem nyílik meg", failed)
    }

    @Test fun newSecretIs32RandomBytes() {
        val s1 = RelayCrypto.newSecret()
        val s2 = RelayCrypto.newSecret()
        assertNotEquals(s1, s2)
        assertEquals(32, java.util.Base64.getUrlDecoder().decode(s1).size)
        assertFalse(s1.contains("="))
        assertEquals(43, s1.length)
    }

    @Test fun chunkSplitsAndJoins() {
        assertEquals(listOf(""), RelayCrypto.chunk("", 10))
        assertEquals(listOf("abc"), RelayCrypto.chunk("abc", 10))
        assertEquals(listOf("12345", "67890", "abc"), RelayCrypto.chunk("1234567890abc", 5))
        assertEquals("1234567890abc", RelayCrypto.chunk("1234567890abc", 5).joinToString(""))
    }

    @Test fun packProducesEnvelopeAndCollectRestoresIt() {
        val key = RelayCrypto.key(secret)
        val (eid, parts) = RelayCrypto.pack("""{"ok":true}""", key)
        assertTrue(eid.isNotBlank())
        assertEquals(1, parts.size)
        val doc = FsDoc("d1", mapOf("eid" to eid, "n" to 1L, "p" to 0L, "ct" to parts[0], "at" to 1234L))
        val (complete, incomplete) = RelayCrypto.collect(listOf(doc))
        assertEquals(1, complete.size)
        assertEquals(0, incomplete.size)
        val g = complete[0]
        assertTrue(g.complete())
        assertEquals(1234L, g.at)
        assertEquals("""{"ok":true}""", RelayCrypto.open(g.joined(), key))
    }

    @Test fun collectHandlesMultiPartOutOfOrderAndIncomplete() {
        val key = RelayCrypto.key(secret)
        val big = "x".repeat(600_000)
        val (eid, parts) = RelayCrypto.pack(big, key)
        val n = parts.size.toLong()
        // a rejtjel (base64) nagyobb a nyílt szövegnél, ezért 4 darab lesz, az utolsó rövidebb
        assertEquals(4, parts.size)
        assertTrue(parts.dropLast(1).all { it.length == RelayCrypto.CHUNK_SIZE })
        assertTrue(parts.last().length <= RelayCrypto.CHUNK_SIZE)
        // fordított sorrendben, hiányosan érkeznek a dokumentumok
        val docs = listOf(
            FsDoc("a", mapOf("eid" to eid, "n" to n, "p" to n - 1, "ct" to parts.last(), "at" to 5L)),
            FsDoc("b", mapOf("eid" to eid, "n" to n, "p" to 0L, "ct" to parts[0], "at" to 7L))
        )
        val (c1, i1) = RelayCrypto.collect(docs)
        assertEquals(0, c1.size)
        assertEquals(1, i1.size)
        assertEquals(2, i1[0].parts.size)
        // megérkeznek a hiányzó középső darabok
        val rest = (1 until (parts.size - 1)).map { i -> FsDoc("c$i", mapOf("eid" to eid, "n" to n, "p" to i.toLong(), "ct" to parts[i], "at" to 3L)) }
        val (c2, i2) = RelayCrypto.collect(docs + rest)
        assertEquals(1, c2.size)
        assertEquals(0, i2.size)
        assertEquals(7L, c2[0].at)
        assertEquals(big, RelayCrypto.open(c2[0].joined(), key))
    }

    @Test fun hkdfMatchesRfcVectorLength() {
        val out = RelayCrypto.hkdfSha256("ikm".toByteArray(), "salt".toByteArray(), "info".toByteArray(), 64)
        assertEquals(64, out.size)
        val again = RelayCrypto.hkdfSha256("ikm".toByteArray(), "salt".toByteArray(), "info".toByteArray(), 64)
        assertArrayEquals(out, again)
    }
}
