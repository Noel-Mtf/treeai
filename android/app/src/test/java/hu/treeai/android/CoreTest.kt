package hu.treeai.android

import hu.treeai.android.core.autoTitle
import hu.treeai.android.core.b64
import hu.treeai.android.core.b64Decode
import hu.treeai.android.core.b64url
import hu.treeai.android.core.b64urlDecode
import hu.treeai.android.core.estimateTokens
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtDuration
import hu.treeai.android.core.fmtNumber
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.core.fmtUsd
import hu.treeai.android.core.fmtUsdFine
import hu.treeai.android.core.newId
import hu.treeai.android.core.sha256
import hu.treeai.android.core.singleLine
import hu.treeai.android.core.truncate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreTest {
    @Test fun b64urlRoundtrip() {
        val bytes = ByteArray(64) { (it * 7 - 30).toByte() }
        val s = b64url(bytes)
        assertTrue(!s.contains("+") && !s.contains("/") && !s.contains("="))
        assertEquals(bytes.toList(), b64urlDecode(s).toList())
        assertEquals(bytes.toList(), b64Decode(b64(bytes)).toList())
        assertEquals(0, b64urlDecode("").size)
    }

    @Test fun sha256KnownVector() {
        // "abc" SHA-256 = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
        val hex = sha256("abc").joinToString("") { "%02x".format(it) }
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", hex)
        // több részből ugyanaz, mint egyben
        assertEquals(sha256("ab".toByteArray(), "c".toByteArray()).toList(), sha256("abc").toList())
    }

    @Test fun autoTitle() {
        assertEquals("Új beszélgetés", autoTitle("   "))
        assertEquals("Szia, hogy vagy?", autoTitle("  Szia,\n  hogy vagy?  "))
        val long = "a".repeat(80)
        val t = autoTitle(long)
        assertEquals(48, t.length)
        assertTrue(t.endsWith("…"))
    }

    @Test fun fmtUsd() {
        assertEquals("0,00 $", fmtUsd(0.0))
        assertEquals("1,25 $", fmtUsd(1.25))
        assertEquals("0,00 $", fmtUsd(-1.0))
        assertEquals("0,0123 $", fmtUsdFine(0.0123))
        assertTrue(fmtNumber(1234567L).replace(" ", "").replace("\u00a0", "").replace("\u202f", "").startsWith("1234"))
    }

    @Test fun fmtBytes() {
        assertEquals("512 B", fmtBytes(512))
        assertEquals("1.0 KB", fmtBytes(1024))
        assertEquals("1.5 MB", fmtBytes(1024L * 1024L * 3 / 2))
        assertEquals("2.00 GB", fmtBytes(2L * 1024 * 1024 * 1024))
    }

    @Test fun estimateTokens() {
        assertEquals(1, estimateTokens(""))
        assertEquals(2, estimateTokens("abcd"))
        assertEquals(26, estimateTokens("x".repeat(100)))
    }

    @Test fun truncateAndSingleLine() {
        assertEquals("abc", truncate("abc", 10))
        assertEquals("abc", truncate("abcdef", 4).removeSuffix("…"))
        assertEquals(4, truncate("abcdef", 4).length)
        assertTrue(truncate("abcdef", 4).endsWith("…"))
        assertEquals("a b c", singleLine("  a \n\t b   c  "))
    }

    @Test fun fmtRelativeFixedNow() {
        val now = 1_800_000_000_000L
        assertEquals("", fmtRelative(0L, now))
        assertEquals("most", fmtRelative(now - 10_000, now))
        assertEquals("most", fmtRelative(now + 50_000, now))
        assertEquals("5 perccel ezelőtt", fmtRelative(now - 5 * 60_000, now))
        assertEquals("2 órával ezelőtt", fmtRelative(now - 2 * 3_600_000, now))
        assertEquals("tegnap", fmtRelative(now - 30 * 3_600_000, now))
        assertEquals("3 nappal ezelőtt", fmtRelative(now - 3 * 86_400_000, now))
        // egy hétnél régebbi: dátum
        assertTrue(fmtRelative(now - 10 * 86_400_000L, now).length >= 8)
    }

    @Test fun fmtDuration() {
        assertEquals("400 ms", fmtDuration(400))
        assertEquals("5.0 s", fmtDuration(5_000))
        assertEquals("2 perc 03 mp", fmtDuration(123_000))
        assertEquals("1 óra 0 perc", fmtDuration(3_600_000))
        assertEquals("1 óra 1 perc", fmtDuration(3_660_000))
    }

    @Test fun newIdUniqueWithPrefix() {
        val a = newId("chat")
        val b = newId("chat")
        assertTrue(a.startsWith("chat"))
        assertTrue(a != b)
    }
}
