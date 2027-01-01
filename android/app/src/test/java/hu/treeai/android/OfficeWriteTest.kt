package hu.treeai.android

import hu.treeai.android.studio.OfficeWrite
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Document
import java.io.File
import java.nio.file.Files
import java.util.zip.ZipInputStream
import javax.xml.parsers.DocumentBuilderFactory

class OfficeWriteTest {
    private val text = "Árvíztűrő tükörfúrógép – őű"
    private fun entries(file: File): Map<String, String> {
        val result = linkedMapOf<String, String>()
        ZipInputStream(file.inputStream()).use { zip ->
            var e = zip.nextEntry
            while (e != null) {
                result[e.name] = zip.readBytes().toString(Charsets.UTF_8)
                e = zip.nextEntry
            }
        }
        return result
    }
    private fun xml(value: String): Document {
        val f = DocumentBuilderFactory.newInstance()
        f.isNamespaceAware = true
        return f.newDocumentBuilder().parse(value.byteInputStream())
    }
    private fun assertXml(map: Map<String, String>, name: String) {
        assertTrue("hiányzó ZIP-bejegyzés: $name", map.containsKey(name))
        xml(map.getValue(name))
    }
    private fun assertXmlAndText(map: Map<String, String>, name: String) {
        assertXml(map, name)
        assertTrue("hiányzó magyar szöveg: $name", map.getValue(name).contains(text))
    }

    @Test fun docxIsValidZipAndXmlWithPageBreak() {
        val file = Files.createTempDirectory("treeai-docx").resolve("a.docx").toFile()
        try {
            assertTrue(OfficeWrite.docx(listOf(text, "Második oldal"), file, "Cím"))
            val map = entries(file)
            assertXml(map, "[Content_Types].xml")
            assertXml(map, "_rels/.rels")
            assertXml(map, "word/_rels/document.xml.rels")
            assertXmlAndText(map, "word/document.xml")
            assertTrue(map.getValue("word/document.xml").contains("w:type=\"page\""))
        } finally { file.parentFile.deleteRecursively() }
    }

    @Test fun xlsxIsValidZipAndXmlWithInlineTextAndNumber() {
        val file = Files.createTempDirectory("treeai-xlsx").resolve("a.xlsx").toFile()
        try {
            assertTrue(OfficeWrite.xlsx(listOf(listOf("Név", text), listOf("Érték", "12.5")), file))
            val map = entries(file)
            assertXml(map, "[Content_Types].xml")
            assertXml(map, "_rels/.rels")
            assertXml(map, "xl/workbook.xml")
            assertXml(map, "xl/_rels/workbook.xml.rels")
            assertXmlAndText(map, "xl/worksheets/sheet1.xml")
            assertXml(map, "xl/styles.xml")
            assertTrue(map.getValue("xl/worksheets/sheet1.xml").contains("<v>12.5</v>"))
        } finally { file.parentFile.deleteRecursively() }
    }

    @Test fun pptxIsValidZipAndXmlWithMultipleSlides() {
        val file = Files.createTempDirectory("treeai-pptx").resolve("a.pptx").toFile()
        try {
            assertTrue(OfficeWrite.pptx(listOf(text to listOf("Első pont"), "Második" to listOf("Második pont")), file, "Bemutató"))
            val map = entries(file)
            listOf("[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels",
                "ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/slideMasters/slideMaster1.xml",
                "ppt/slideLayouts/slideLayout1.xml", "ppt/theme/theme1.xml").forEach { name -> xml(map.getValue(name)) }
            assertTrue(map.getValue("ppt/slides/slide1.xml").contains("Bemutató"))
            assertTrue(map.getValue("ppt/slides/slide2.xml").contains(text))
            assertTrue(map.getValue("ppt/presentation.xml").contains("rId3"))
            assertTrue(!map.getValue("ppt/_rels/presentation.xml.rels").contains("Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slideMasters"))
        } finally { file.parentFile.deleteRecursively() }
    }
}
