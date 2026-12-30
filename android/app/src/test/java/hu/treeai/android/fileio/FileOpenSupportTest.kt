package hu.treeai.android.fileio

import org.apache.commons.compress.archivers.sevenz.SevenZArchiveEntry
import org.apache.commons.compress.archivers.sevenz.SevenZOutputFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class FileOpenSupportTest {

    private fun tmp(prefix: String): File = Files.createTempDirectory(prefix).toFile()

    private fun zipOf(root: File, vararg entries: Pair<String, String>): File {
        val src = File(root, "src").apply { mkdirs() }
        for ((name, content) in entries) {
            val f = File(src, name)
            f.parentFile?.mkdirs()
            f.writeText(content)
        }
        val zip = File(root, "fixture.zip")
        FileOpenSupport.createZip(src, zip)
        return zip
    }

    @Test fun recognizesRequestedFormats() {
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("main.kt"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("main.kotlin"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("jegyzet.txt"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("oldal.html"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("adat.json"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("adat.xml"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("adat.yaml"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("app.js"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("stilus.css"))
        assertEquals(FileOpenSupport.Kind.TEXT, FileOpenSupport.kind("vector.svg"))
        assertEquals(FileOpenSupport.Kind.IMAGE, FileOpenSupport.kind("photo.heic"))
        assertEquals(FileOpenSupport.Kind.IMAGE, FileOpenSupport.kind("photo.jpeg"))
        assertEquals(FileOpenSupport.Kind.IMAGE, FileOpenSupport.kind("photo.jpg"))
        assertEquals(FileOpenSupport.Kind.IMAGE, FileOpenSupport.kind("anim.gif"))
        assertEquals(FileOpenSupport.Kind.IMAGE, FileOpenSupport.kind("kep.webp"))
        assertEquals(FileOpenSupport.Kind.IMAGE, FileOpenSupport.kind("ikon.ico"))
        assertEquals(FileOpenSupport.Kind.PDF, FileOpenSupport.kind("doksi.pdf"))
        assertEquals(FileOpenSupport.Kind.DOCUMENT, FileOpenSupport.kind("a.docx"))
        assertEquals(FileOpenSupport.Kind.DOCUMENT, FileOpenSupport.kind("a.doc"))
        assertEquals(FileOpenSupport.Kind.DOCUMENT, FileOpenSupport.kind("a.rtf"))
        assertEquals(FileOpenSupport.Kind.DOCUMENT, FileOpenSupport.kind("a.odt"))
        assertEquals(FileOpenSupport.Kind.SPREADSHEET, FileOpenSupport.kind("a.xlsx"))
        assertEquals(FileOpenSupport.Kind.SPREADSHEET, FileOpenSupport.kind("a.xls"))
        assertEquals(FileOpenSupport.Kind.SPREADSHEET, FileOpenSupport.kind("a.csv"))
        assertEquals(FileOpenSupport.Kind.PRESENTATION, FileOpenSupport.kind("a.pptx"))
        assertEquals(FileOpenSupport.Kind.AUDIO, FileOpenSupport.kind("hang.mp3"))
        assertEquals(FileOpenSupport.Kind.AUDIO, FileOpenSupport.kind("hang.wav"))
        assertEquals(FileOpenSupport.Kind.VIDEO, FileOpenSupport.kind("film.mp4"))
        assertEquals(FileOpenSupport.Kind.VIDEO, FileOpenSupport.kind("film.mov"))
        assertEquals(FileOpenSupport.Kind.VIDEO, FileOpenSupport.kind("film.avi"))
        assertEquals(FileOpenSupport.Kind.VIDEO, FileOpenSupport.kind("film.mkv"))
        assertEquals(FileOpenSupport.Kind.ARCHIVE, FileOpenSupport.kind("a.zip"))
        assertEquals(FileOpenSupport.Kind.ARCHIVE, FileOpenSupport.kind("a.rar"))
        assertEquals(FileOpenSupport.Kind.ARCHIVE, FileOpenSupport.kind("a.7z"))
        assertEquals(FileOpenSupport.Kind.OTHER, FileOpenSupport.kind("valami.bin"))
        assertEquals("szöveg", FileOpenSupport.kindLabel(FileOpenSupport.Kind.TEXT))
        assertEquals("archívum", FileOpenSupport.kindLabel(FileOpenSupport.Kind.ARCHIVE))
    }

    @Test fun writableFormats() {
        assertTrue(FileOpenSupport.canWriteText("a.txt"))
        assertTrue(FileOpenSupport.canWriteText("a.svg"))
        assertTrue(FileOpenSupport.canWriteText("a.json"))
        assertTrue(FileOpenSupport.canWriteText("a.docx"))
        assertTrue(FileOpenSupport.canWriteText("a.odt"))
        assertTrue(FileOpenSupport.canWriteText("a.rtf"))
        assertTrue(FileOpenSupport.canWriteText("a.csv"))
        assertFalse(FileOpenSupport.canWriteText("a.pdf"))
        assertFalse(FileOpenSupport.canWriteText("a.png"))
        assertFalse(FileOpenSupport.canWriteText("a.pdf"))
        assertFalse(FileOpenSupport.canWriteText("a.xlsx"))
    }

    @Test fun decodesBomAndUtf8() {
        assertEquals("árvíz", FileOpenSupport.decodeText(byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + "árvíz".toByteArray()))
        assertEquals("abc", FileOpenSupport.decodeText("abc".toByteArray()))
        val utf16 = byteArrayOf(0xFF.toByte(), 0xFE.toByte()) + "Ár".toByteArray(Charsets.UTF_16LE)
        assertEquals("Ár", FileOpenSupport.decodeText(utf16))
    }

    @Test fun zipRoundTripPreservesDirectories() {
        val root = tmp("treeai")
        val src = File(root, "src/sub").apply { mkdirs() }
        File(src, "hello.txt").writeText("hello")
        File(File(root, "src"), "gyoker.md").writeText("# Cím")
        val zip = File(root, "a.zip")
        FileOpenSupport.createZip(File(root, "src"), zip)
        val list = FileOpenSupport.listZip(zip)
        assertTrue(list.any { it.name == "sub/hello.txt" && !it.dir && it.size == 5L })
        assertTrue(list.any { it.name == "gyoker.md" })
        val out = File(root, "out")
        FileOpenSupport.extractZip(zip, out)
        assertEquals("hello", File(out, "sub/hello.txt").readText())
        assertEquals("# Cím", File(out, "gyoker.md").readText())
        // csak egy bejegyzés kibontása
        val one = File(root, "one")
        FileOpenSupport.extractZip(zip, one, setOf("sub/hello.txt"))
        assertTrue(File(one, "sub/hello.txt").exists())
        assertFalse(File(one, "gyoker.md").exists())
    }

    @Test fun replacesOoxmlEntry() {
        val root = tmp("treeai-xml")
        val zip = zipOf(root, "word/document.xml" to "old")
        val out = File(root, "out.zip")
        FileOpenSupport.replaceZipEntry(zip, out, "word/document.xml", "new".toByteArray())
        assertEquals("new", String(FileOpenSupport.readZipEntry(out, "word/document.xml")!!))
    }

    @Test fun safeEntryNamesAndJoin() {
        assertEquals("evil.txt", FileOpenSupport.safeEntryName("../../evil.txt"))
        assertEquals("sub/a.txt", FileOpenSupport.safeEntryName("sub/./a.txt"))
        assertEquals("dir/", FileOpenSupport.safeEntryName("/dir/"))
        val dest = tmp("treeai-safe")
        val joined = FileOpenSupport.safeJoin(dest, "../../evil.txt")
        assertTrue(joined.canonicalPath.startsWith(dest.canonicalPath + File.separator))
        assertEquals("evil.txt", joined.name)
    }

    @Test fun textWriteReadRoundTrip() {
        val root = tmp("treeai-txt")
        val f = File(root, "jegyzet.txt")
        FileOpenSupport.writeText(f, "jegyzet.txt", "első sor\nmásodik sor")
        assertEquals("első sor\nmásodik sor", FileOpenSupport.extractText(f))
        assertEquals("első sor\nmásodik sor", FileOpenSupport.readTextFile(f))
    }

    @Test fun docxRoundTrip() {
        val root = tmp("treeai-docx")
        val zip = zipOf(root, "word/document.xml" to """<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Első bekezdés</w:t></w:r></w:p><w:p><w:r><w:t>Második</w:t></w:r></w:p><w:sectPr/></w:body></w:document>""")
        val docx = File(root, "a.docx")
        zip.copyTo(docx)
        assertEquals("Első bekezdés\nMásodik", FileOpenSupport.docxText(docx))
        FileOpenSupport.writeText(docx, "a.docx", "Új szöveg\nÁrvíz & tűz")
        assertEquals("Új szöveg\nÁrvíz & tűz", FileOpenSupport.docxText(docx))
        assertEquals("Új szöveg\nÁrvíz & tűz", FileOpenSupport.extractText(docx))
    }

    @Test fun odtRoundTrip() {
        val root = tmp("treeai-odt")
        val zip = zipOf(root, "content.xml" to """<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>Régi szöveg</text:p></office:text></office:body></office:document-content>""")
        val odt = File(root, "a.odt")
        zip.copyTo(odt)
        assertEquals("Régi szöveg", FileOpenSupport.odtText(odt))
        FileOpenSupport.writeText(odt, "a.odt", "Új bekezdés\nMásodik")
        assertEquals("Új bekezdés\nMásodik", FileOpenSupport.odtText(odt))
    }

    @Test fun rtfRoundTrip() {
        val root = tmp("treeai-rtf")
        val rtf = File(root, "a.rtf")
        FileOpenSupport.writeText(rtf, "a.rtf", "Szia világ\nÁrvíz")
        val text = FileOpenSupport.rtfText(rtf)
        assertTrue(text.contains("Szia világ"))
        assertTrue(text.contains("Árvíz"))
        assertEquals("szöveg", FileOpenSupport.extractText(rtf).let { if (it.contains("Szia")) "szöveg" else "hiba" })
    }

    @Test fun pptxSlides() {
        val root = tmp("treeai-pptx")
        val zip = zipOf(
            root,
            "ppt/slides/slide1.xml" to """<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Cím dia</a:t></a:r></a:p><a:p><a:r><a:t>Első pont</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>""",
            "ppt/slides/slide2.xml" to """<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Második dia</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"""
        )
        val pptx = File(root, "a.pptx")
        zip.copyTo(pptx)
        val slides = FileOpenSupport.pptxSlides(pptx)
        assertEquals(2, slides.size)
        assertEquals(1, slides[0].index)
        assertEquals(listOf("Cím dia", "Első pont"), slides[0].paragraphs)
        assertEquals(listOf("Második dia"), slides[1].paragraphs)
        val txt = FileOpenSupport.extractText(pptx)
        assertTrue(txt.contains("1. dia"))
        assertTrue(txt.contains("Második dia"))
    }

    private fun xlsxFixture(root: File): File {
        val zip = zipOf(
            root,
            "xl/workbook.xml" to """<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Adat" sheetId="1" r:id="rId1"/></sheets></workbook>""",
            "xl/_rels/workbook.xml.rels" to """<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>""",
            "xl/sharedStrings.xml" to """<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Név</t></si></sst>""",
            "xl/worksheets/sheet1.xml" to """<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>10</v></c></row><row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>3</v></c></row></sheetData></worksheet>"""
        )
        val xlsx = File(root, "a.xlsx")
        zip.copyTo(xlsx)
        return xlsx
    }

    @Test fun xlsxReadsAndWritesCells() {
        val root = tmp("treeai-xlsx")
        val xlsx = xlsxFixture(root)
        val sheets = FileOpenSupport.xlsxSheets(xlsx)
        assertEquals(1, sheets.size)
        assertEquals("Adat", sheets[0].name)
        assertEquals(listOf(listOf("Név", "10"), listOf("2", "3")), sheets[0].rows)

        // B1: 10 -> 20 (szám), A2: 2 -> Alma (szöveg), új sor: Új / 5
        FileOpenSupport.xlsxWrite(xlsx, 0, listOf(listOf("Név", "20"), listOf("Alma", "3"), listOf("Új", "5")))
        val after = FileOpenSupport.xlsxSheets(xlsx)[0].rows
        assertEquals(listOf(listOf("Név", "20"), listOf("Alma", "3"), listOf("Új", "5")), after)
        // a munkafüzet és a megosztott szövegek bejegyzései megmaradtak
        assertTrue(FileOpenSupport.readZipEntry(xlsx, "xl/workbook.xml") != null)
        assertTrue(FileOpenSupport.readZipEntry(xlsx, "xl/sharedStrings.xml") != null)

        // cella törlése (üres érték)
        FileOpenSupport.xlsxWrite(xlsx, 0, listOf(listOf("Név", "20"), listOf("", "3"), listOf("Új", "5")))
        assertEquals(listOf(listOf("Név", "20"), listOf("", "3"), listOf("Új", "5")), FileOpenSupport.xlsxSheets(xlsx)[0].rows)
        assertTrue(FileOpenSupport.xlsxText(xlsx).contains("Adat"))
    }

    @Test fun csvParseAndQuote() {
        val rows = FileOpenSupport.parseCsv("név,érték\n\"Árvíz, tűz\",\"12\"\"3\"\n\nx,y")
        assertEquals("név", rows[0][0])
        assertEquals("Árvíz, tűz", rows[1][0])
        assertEquals("12\"3", rows[1][1])
        assertEquals(listOf("x", "y"), rows[3])
        val tsv = FileOpenSupport.parseCsv("a\tb\nc\td", '\t')
        assertEquals(listOf("a", "b"), tsv[0])
    }

    @Test fun sevenZipListAndExtract() {
        val root = tmp("treeai-7z")
        val sz = File(root, "a.7z")
        SevenZOutputFile(sz).use { out ->
            val d = SevenZArchiveEntry().apply { name = "mappa/"; isDirectory = true }
            out.putArchiveEntry(d); out.closeArchiveEntry()
            val f1 = SevenZArchiveEntry().apply { name = "mappa/egy.txt"; size = 5 }
            out.putArchiveEntry(f1); out.write("hello".toByteArray()); out.closeArchiveEntry()
            val f2 = SevenZArchiveEntry().apply { name = "ketto.txt"; size = 4 }
            out.putArchiveEntry(f2); out.write("kett".toByteArray()); out.closeArchiveEntry()
        }
        val list = FileOpenSupport.list7z(sz)
        assertTrue(list.any { it.name == "mappa/egy.txt" })
        assertTrue(list.any { it.name == "ketto.txt" })
        val out = File(root, "out")
        FileOpenSupport.extract7z(sz, out)
        assertEquals("hello", File(out, "mappa/egy.txt").readText())
        assertEquals("kett", File(out, "ketto.txt").readText())
        val one = File(root, "one")
        FileOpenSupport.extract7z(sz, one, setOf("ketto.txt"))
        assertTrue(File(one, "ketto.txt").exists())
        assertFalse(File(one, "mappa/egy.txt").exists())
    }

    @Test fun archiveListViaGenericEntry() {
        val root = tmp("treeai-arc")
        val zip = zipOf(root, "a/b.txt" to "x", "c.txt" to "y")
        val names = FileOpenSupport.listArchive(zip).map { it.name }
        assertTrue(names.contains("a/b.txt"))
        assertTrue(names.contains("c.txt"))
        val text = FileOpenSupport.extractText(zip)
        assertTrue(text.contains("a/b.txt"))
    }
}
