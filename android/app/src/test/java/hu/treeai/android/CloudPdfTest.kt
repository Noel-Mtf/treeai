package hu.treeai.android

import hu.treeai.android.sync.CloudPdf
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest

class CloudPdfTest {
    private val code = "test-code-42"
    private val syncId = "ufRCzMdjzludByeoPuG--ih1k9KHeGcq"

    @Test fun chunkSplittingAndReassemblyRoundTrip() {
        val bytes = ByteArray(CloudPdf.CHUNK_BYTES + 17) { (it * 31).toByte() }
        val parts = CloudPdf.splitBytes(bytes)
        assertEquals(2, parts.size)
        assertArrayEquals(bytes, CloudPdf.joinBytes(parts.mapIndexed { i, s -> i to s }, parts.size))
    }

    @Test fun hashIsFirst24LowercaseSha256HexCharacters() {
        val ct = "példa-titkosított-darab"
        val expected = MessageDigest.getInstance("SHA-256").digest(ct.toByteArray())
            .joinToString("") { "%02x".format(it.toInt() and 255) }.take(24)
        assertEquals(expected, CloudPdf.hashCt(ct))
        assertEquals(24, CloudPdf.hashCt(ct).length)
    }

    @Test fun envelopeHasPdfKindNameSizeAndTimestamp() {
        val ct = CloudPdf.encryptMeta(code, syncId, "szamla.pdf", 1234L, 5678L)
        assertEquals(CloudPdf.Envelope("pdf", "szamla.pdf", 1234L, 5678L), CloudPdf.decryptMeta(code, syncId, ct))
    }

    @Test fun onlyChangedChunksAreUploaded() {
        val dir = Files.createTempDirectory("cloud-pdf").toFile()
        val f = File(dir, "a.pdf")
        f.writeBytes(ByteArray(CloudPdf.CHUNK_BYTES + 3) { it.toByte() })
        val first = CloudPdf.plan(CloudPdf.PdfFile("p1", f, "a.pdf", 100L), code)
        val pushed = first as CloudPdf.Op.Push
        assertEquals(2, pushed.chunks.size)
        val known = pushed.chunks.associateBy { it.seq }
        val second = CloudPdf.plan(CloudPdf.PdfFile("p1", f, "a.pdf", 101L), code, null, known) as CloudPdf.Op.Push
        assertTrue(second.chunks.isEmpty())
        f.writeBytes(f.readBytes().also { it[it.size - 1] = (it[it.size - 1] + 1).toByte() })
        val third = CloudPdf.plan(CloudPdf.PdfFile("p1", f, "a.pdf", 102L), code, null, known) as CloudPdf.Op.Push
        assertEquals(listOf(1), third.chunks.map { it.seq })
    }

    @Test fun deleteCreatesEncryptedPdfTombstone() {
        val fields = CloudPdf.tombstoneFields(code, "p1", 9000L, 4L)
        assertEquals("p1", fields["id"])
        assertEquals(true, fields["deleted"])
        assertEquals(false, fields["chunked"])
        assertEquals(0L, fields["chunks"])
        assertEquals("pdf", CloudPdf.decryptMeta(code, syncId, fields["ct"] as String).kind)
    }

    @Test fun derivedKeyIvAndChunkMatchDesktopVector() {
        assertEquals("f711fc9bc59510dc774179e90b0bd86e85429b614b41264ec23923a38315cbc9", hex(CloudPdf.key(code)))
        assertEquals("118b5988f1323a4337ab63d3", hex(CloudPdf.chunkIv(syncId, 0, "aGVsbG8=")))
        assertEquals(
            "EYtZiPEyOkM3q2PTJHDz5aXEIw4qJi5Vp1Ag7SXOxEUEbDE1rZjLD9FoYbwbJo-1qiYasV6U3Q",
            CloudPdf.encryptChunk(code, syncId, 0, "aGVsbG8=")
        )
        assertFalse(CloudPdf.encryptChunk(code, syncId, 0, "aGVsbG8=").isEmpty())
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }
}
