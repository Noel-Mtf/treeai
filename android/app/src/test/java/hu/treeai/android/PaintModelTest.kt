package hu.treeai.android

import hu.treeai.android.paint.PaintModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PaintModelTest {
    @Test fun imageExtensionsCoverTheRequestedFormats() {
        for (e in listOf("png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "ico", "svg")) assertTrue(e, PaintModel.isImageExt(e))
        assertTrue(PaintModel.isImageExt("JPG"))
        assertFalse(PaintModel.isImageExt("pdf"))
        assertFalse(PaintModel.isImageExt("docx"))
        assertEquals("png", PaintModel.extOf("/sdcard/Download/kep.PNG"))
        assertEquals("jpg", PaintModel.extOf("C:\\kepek\\foto.jpg"))
        assertEquals("", PaintModel.extOf("nincs-kiterjesztes"))
    }

    @Test fun formatForKeepsEditableFormatsAndFallsBackToPng() {
        assertEquals("PNG", PaintModel.formatFor("png"))
        assertEquals("JPEG", PaintModel.formatFor("jpg"))
        assertEquals("JPEG", PaintModel.formatFor("jpeg"))
        assertEquals("JPEG", PaintModel.formatFor(".JPG"))
        assertEquals("WEBP", PaintModel.formatFor("webp"))
        // gif, bmp, heic, svg, ico → PNG (amit mindenki megnyit)
        for (e in listOf("gif", "bmp", "heic", "svg", "ico", "ismeretlen")) assertEquals("PNG", PaintModel.formatFor(e))
        assertEquals("png", PaintModel.extForFormat("PNG"))
        assertEquals("jpg", PaintModel.extForFormat("JPEG"))
        assertEquals("webp", PaintModel.extForFormat("webp"))
        assertEquals("png", PaintModel.extForFormat("VALAMI"))
    }

    @Test fun sampleSizeIsPowerOfTwo() {
        assertEquals(1, PaintModel.sampleSizeFor(2048, 2048))
        assertEquals(1, PaintModel.sampleSizeFor(1000, 500))
        assertEquals(2, PaintModel.sampleSizeFor(4096, 1000))
        assertEquals(4, PaintModel.sampleSizeFor(8000, 8000))
        assertEquals(1, PaintModel.sampleSizeFor(0, 100))
        assertEquals(1, PaintModel.sampleSizeFor(-5, -5))
        val s = PaintModel.sampleSizeFor(12000, 3000)
        assertTrue(12000 / s <= PaintModel.MAX_DIM)
        assertEquals(0, s and (s - 1)) // kettő hatvány
    }

    @Test fun parseHexAndHexOfRoundTrip() {
        assertEquals(0xFFFF0000.toInt(), PaintModel.parseHex("#FF0000"))
        assertEquals(0xFFFF0000.toInt(), PaintModel.parseHex("ff0000"))
        assertEquals(0x80123456.toInt(), PaintModel.parseHex("#80123456"))
        assertNull(PaintModel.parseHex("#12345"))
        assertNull(PaintModel.parseHex("zzzzzz"))
        assertNull(PaintModel.parseHex(""))
        assertEquals("#FF0000", PaintModel.hexOf(0xFFFF0000.toInt()))
        assertEquals("#00FF80", PaintModel.hexOf(0x9900FF80.toInt()))
        assertEquals("#000000", PaintModel.hexOf(0))
    }

    @Test fun rectOfNormalizesCornerOrder() {
        val r1 = PaintModel.rectOf(10f, 20f, 30f, 5f)
        assertEquals(10f, r1[0]); assertEquals(5f, r1[1]); assertEquals(30f, r1[2]); assertEquals(20f, r1[3])
        val r2 = PaintModel.rectOf(30f, 5f, 10f, 20f)
        assertTrue(r1.contentEquals(r2))
    }

    @Test fun shapePointsForLineRectAndEllipse() {
        val line = PaintModel.shapePoints("line", 0f, 0f, 10f, 10f)
        assertEquals(2, line.size)
        assertEquals(0f, line[0].x); assertEquals(10f, line[1].y)

        val rect = PaintModel.shapePoints("rect", 10f, 20f, 0f, 0f)
        assertEquals(5, rect.size)
        assertEquals(rect.first(), rect.last()) // zárt
        assertEquals(0f, rect[0].x); assertEquals(0f, rect[0].y)
        assertEquals(10f, rect[1].x); assertEquals(20f, rect[2].y)

        val ell = PaintModel.shapePoints("ellipse", 0f, 0f, 100f, 50f, steps = 16)
        assertEquals(17, ell.size)
        // a középpont (50, 25), a sugár (50, 25) → minden pont a téglalapon belül
        for (p in ell) {
            assertTrue(p.x >= -0.01f && p.x <= 100.01f)
            assertTrue(p.y >= -0.01f && p.y <= 50.01f)
        }
        assertEquals(100f, ell[0].x, 0.01f); assertEquals(25f, ell[0].y, 0.01f) // a 0 szög a jobb szélen
        assertEquals(9, PaintModel.shapePoints("ellipse", 0f, 0f, 10f, 10f, steps = 2).size) // legalább 8 lépés → 9 pont
    }

    @Test fun saveNameKeepsBaseAndAddsTimestamp() {
        assertEquals("kep-szerkesztett-1234.png", PaintModel.saveName("kep.png", 1234))
        assertEquals("foto-szerkesztett-99.png", PaintModel.saveName("foto.jpeg", 99))
        assertEquals("festmeny-szerkesztett-1.png", PaintModel.saveName(null, 1))
        assertEquals("festmeny-szerkesztett-1.png", PaintModel.saveName("", 1))
    }

    @Test fun paletteRemovesDuplicates() {
        val p = PaintModel.paletteOf(listOf(1, 2, 3), listOf(3, 4, 5))
        assertEquals(listOf(1, 2, 3, 4, 5), p)
    }
}
