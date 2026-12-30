package hu.treeai.android

import hu.treeai.android.docparse.DocParse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class DocParseTest {
    private val xml = """<?xml version="1.0" encoding="UTF-8"?><w:document><w:body><w:p><w:r><w:t>Első</w:t></w:r><w:r><w:t xml:space="preserve"> bekezdés</w:t></w:r></w:p><w:p><w:r><w:t>Második</w:t></w:r><w:r><w:tab/><w:t>fül</w:t></w:r></w:p></w:body></w:document>"""

    private fun docx(xml: String): ByteArray {
        val bos = ByteArrayOutputStream()
        ZipOutputStream(bos).use { zip ->
            zip.putNextEntry(ZipEntry("word/document.xml"))
            zip.write(xml.toByteArray(Charsets.UTF_8))
            zip.closeEntry()
            zip.putNextEntry(ZipEntry("docProps/core.xml"))
            zip.write("<x/>".toByteArray())
            zip.closeEntry()
        }
        return bos.toByteArray()
    }

    @Test fun docxXmlToText() {
        val t = DocParse.docxXmlToText(xml)
        assertEquals("Első bekezdés\nMásodik\tfül", t)
        // entitások és üres bekezdések
        val e = DocParse.docxXmlToText("<w:p><w:r><w:t>A &amp; B &lt;c&gt;</w:t></w:r></w:p><w:p></w:p><w:p></w:p><w:p></w:p><w:p><w:r><w:t>Vége</w:t></w:r></w:p>")
        assertTrue(e.startsWith("A & B <c>"))
        assertTrue(e.endsWith("Vége"))
        assertFalse(e.contains("\n\n\n"))
        // sortörés
        assertTrue(DocParse.docxXmlToText("<w:p><w:r><w:t>a</w:t><w:br/><w:t>b</w:t></w:r></w:p>").contains("a\nb"))
    }

    @Test fun extractDocxFromZip() {
        val t = DocParse.extractDocx(docx(xml))
        assertEquals("Első bekezdés\nMásodik\tfül", t)
        // nem zip: üres eredmény, nincs kivétel
        assertEquals("", DocParse.extractDocx("nem zip".toByteArray()))
        // zip, de nincs benne word/document.xml
        val bos = ByteArrayOutputStream()
        ZipOutputStream(bos).use { zip -> zip.putNextEntry(ZipEntry("valami.txt")); zip.write("x".toByteArray()); zip.closeEntry() }
        assertEquals("", DocParse.extractDocx(bos.toByteArray()))
    }

    @Test fun htmlToText() {
        val h = "<html><head><style>p{color:red}</style><script>var x=1;</script></head><body><p>Első bekezdés</p><p>Második <b>félkövér</b></p></body></html>"
        val t = DocParse.htmlToText(h)
        assertEquals("Első bekezdés Második félkövér", t)
        assertFalse(t.contains("var x"))
        assertFalse(t.contains("color:red"))
        assertTrue(DocParse.htmlToText("<p>A &amp; B</p>").contains("A & B"))
    }

    @Test fun extractTextDispatch() {
        assertEquals("Helló világ", DocParse.extractText("jegyzet.txt", "\uFEFFHelló világ\n".toByteArray()))
        assertEquals("Első bekezdés\nMásodik\tfül", DocParse.extractText("dok.docx", docx(xml)))
        assertTrue(DocParse.extractText("oldal.html", "<p>Html szöveg</p>".toByteArray()).contains("Html szöveg"))
        // nem támogatott (a PDF-et és a képet az OCR kezeli)
        assertEquals("", DocParse.extractText("dokumentum.pdf", "%PDF-1.4".toByteArray()))
        assertEquals("", DocParse.extractText("kep.png", byteArrayOf(1, 2, 3)))
        // csonkolás
        val long = "a".repeat(DocParse.MAX_CHARS + 100)
        val cut = DocParse.extractText("hosszu.txt", long.toByteArray())
        assertTrue(cut.endsWith("… (csonkolva)"))
        assertTrue(cut.length < long.length)
    }

    @Test fun extensionHelpers() {
        assertTrue(DocParse.isDocx("Jelentes.DOCX"))
        assertTrue(DocParse.isText("README.md"))
        assertTrue(DocParse.isText("adat.json"))
        assertTrue(DocParse.isHtml("index.htm"))
        assertFalse(DocParse.isText("kep.jpg"))
        assertFalse(DocParse.isSupported("szamla.pdf"))
        assertTrue(DocParse.isSupported("dok.docx"))
        assertEquals("docx", DocParse.ext("a.b.docx"))
        assertEquals("", DocParse.ext("nincs_kiterjesztes"))
    }
}
