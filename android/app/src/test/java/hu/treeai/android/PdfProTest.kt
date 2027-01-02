package hu.treeai.android

import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import hu.treeai.android.studio.PdfPro
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Before
import org.junit.Test

class PdfProTest {
    @Before
    fun pdfBoxOnlyOnAndroid() {
        // A pdfbox-android a betűkészleteit és az AFM-erőforrásokat az Android AssetManageréből tölti,
        // ezért tiszta JVM egységteszten nem indul el; eszközön (instrumentált környezetben) működik.
        val ready = try {
            Class.forName("com.tom_roush.pdfbox.pdmodel.font.PDType1Font").getField("HELVETICA").get(null)
            true
        } catch (_: Throwable) {
            false
        }
        Assume.assumeTrue("PDFBox-android erőforrások csak Androidon érhetők el – a PDFBox-tesztek eszközön futnak", ready)
    }
    private fun sample(): java.io.File {
        val file = Files.createTempFile("treeai-pdfpro", ".pdf").toFile()
        PDDocument().use { document ->
            val page = PDPage(PDRectangle.LETTER)
            document.addPage(page)
            PDPageContentStream(document, page).use { stream ->
                stream.beginText()
                stream.setFont(PDType1Font.HELVETICA, 18f)
                stream.newLineAtOffset(72f, 700f)
                stream.showText("Known word")
                stream.endText()
            }
            document.documentInformation.title = "Titulus teszt"
            document.save(file)
        }
        return file
    }

    @Test fun `textItems finds word with top coordinates and rewrite replaces it`() {
        val source = sample()
        val items = PdfPro.textItems(source, 0)
        val known = items.firstOrNull { it.text.contains("Known") }
        assertTrue("A kivonatolt sor hiányzik", known != null)
        assertTrue(known!!.x > 0f)
        assertTrue(known.y > 0f)
        val output = Files.createTempFile("treeai-rewrite", ".pdf").toFile()
        assertTrue(PdfPro.rewriteText(source, output, known, "Új őű szöveg"))
        val rewritten = PdfPro.textItems(output, 0).joinToString(" ")
        assertTrue(rewritten.contains("Új őű szöveg"))
        assertFalse(rewritten.contains("Known word"))
    }

    @Test fun `protect unlock and permissions`() {
        val source = sample()
        val protected = Files.createTempFile("treeai-protected", ".pdf").toFile()
        val options = PdfPro.ProtectOpts("user", "owner", allowPrint = false, allowCopy = false, allowEdit = true)
        assertTrue(PdfPro.protect(source, protected, options))
        assertTrue(PdfPro.isEncrypted(protected))
        assertTrue(PdfPro.permissions(protected, "user").any { it.contains("Szerkesztés") })
        assertFalse(PdfPro.permissions(protected, "bad").isNotEmpty())
        val unlocked = Files.createTempFile("treeai-unlocked", ".pdf").toFile()
        assertTrue(PdfPro.unlock(protected, unlocked, "user"))
        assertFalse(PdfPro.isEncrypted(unlocked))
        val wrong = Files.createTempFile("treeai-wrong", ".pdf").toFile()
        assertFalse(PdfPro.unlock(protected, wrong, "bad"))
    }

    @Test fun `removeMetadata clears title`() {
        val source = sample()
        val output = Files.createTempFile("treeai-metadata", ".pdf").toFile()
        assertTrue(PdfPro.removeMetadata(source, output))
        PDDocument.load(output).use { assertEquals(null, it.documentInformation.title) }
    }
}
