package hu.treeai.android

import hu.treeai.android.studio.Convert
import hu.treeai.android.studio.PdfEdit
import hu.treeai.android.studio.StudioDocs
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files

/**
 * TreeAI 0.6.0 / Android 1.0.21 – a három szerkesztő (PDF, TreeDocs, TreeSlides) új lehetőségei és az
 * univerzális formátumkonvertáló (Convert) telefonos része, hálózat és Android-futtatókörnyezet nélkül.
 */
class StudioToolsTest {
    private lateinit var dir: File
    private lateinit var outDir: File

    @Before fun setUp() {
        dir = Files.createTempDirectory("treeai-studio-tools-test").toFile()
        outDir = File(dir, "out").apply { mkdirs() }
        StudioDocs.rootOverride = File(dir, "studios")
    }
    @After fun tearDown() { StudioDocs.rootOverride = null; dir.deleteRecursively() }

    /* ------------------------------ Convert: célformátumok ------------------------------ */
    @Test fun targetsForCoversEveryBranch() {
        assertEquals(listOf("txt", "html", "md"), Convert.targetsFor("jegyzet.docx"))
        assertEquals(listOf("txt", "html", "md"), Convert.targetsFor("regi.doc"))
        assertEquals(listOf("txt", "html", "md"), Convert.targetsFor("szoveg.rtf"))
        assertEquals(listOf("txt", "html", "md"), Convert.targetsFor("iras.odt"))
        assertEquals(listOf("txt", "html", "md"), Convert.targetsFor("naplo.treedocs"))
        assertEquals(listOf("html", "txt", "md"), Convert.targetsFor("eloadas.treeslides"))
        assertEquals(listOf("txt", "html", "md"), Convert.targetsFor("ppt.pptx"))
        assertEquals(listOf("csv", "txt", "html", "json"), Convert.targetsFor("adat.xlsx"))
        assertEquals(listOf("csv", "txt", "html", "json"), Convert.targetsFor("adat.csv"))
        assertEquals(listOf("txt", "html", "png", "docx", "xlsx", "pptx"), Convert.targetsFor("dok.pdf"))
        for (e in listOf("png", "jpg", "jpeg", "webp", "bmp", "gif", "ico")) assertEquals("kép .$e", listOf("png", "jpg", "webp"), Convert.targetsFor("kep.$e"))
        assertEquals(listOf("html", "txt", "docx"), Convert.targetsFor("leiras.md"))
        assertEquals(listOf("html", "txt", "docx"), Convert.targetsFor("leiras.markdown"))
        assertEquals(listOf("txt", "md"), Convert.targetsFor("oldal.html"))
        assertEquals(listOf("txt", "md"), Convert.targetsFor("oldal.htm"))
        assertEquals(listOf("html", "txt", "docx"), Convert.targetsFor("sima.txt"))
        assertEquals(listOf("html", "txt", "docx"), Convert.targetsFor("adat.json"))
        assertEquals(listOf("html", "txt", "docx"), Convert.targetsFor("adat.yaml"))
        assertEquals(listOf("html", "txt", "docx"), Convert.targetsFor("adat.yml"))
        assertTrue(Convert.targetsFor("program.exe").isEmpty())
        assertTrue(Convert.targetsFor("valami.ismetlen").isEmpty())
        assertEquals("jpg", Convert.ext("FOTO.JPEG"))
        assertEquals("md", Convert.ext("a.markdown"))
        assertEquals("html", Convert.ext("a.htm"))
    }

    /* ------------------------------ Convert: tiszta szöveg-segédek ------------------------------ */
    @Test fun markdownToHtmlAndBack() {
        val md = "# Cím\n\nEgy **félkövér** és *dőlt* szó, meg `kód`.\n\n- első\n- második\n\n1. egy\n2. kettő\n\n> idézet\n\n[TreeAI](https://example.com)\n\n```\nval x = 1 < 2\n```"
        val html = Convert.mdToHtml(md)
        assertTrue(html.contains("<h1>Cím</h1>"))
        assertTrue(html.contains("<b>félkövér</b>"))
        assertTrue(html.contains("<i>dőlt</i>"))
        assertTrue(html.contains("<code>kód</code>"))
        assertTrue(html.contains("<ul>\n<li>első</li>"))
        assertTrue(html.contains("<ol>\n<li>egy</li>"))
        assertTrue(html.contains("<blockquote>idézet</blockquote>"))
        assertTrue(html.contains("<a href=\"https://example.com\">TreeAI</a>"))
        assertTrue("a kódblokk nyers < jele escapelve", html.contains("val x = 1 &lt; 2"))
        val plain = Convert.mdToText(md)
        assertTrue(plain.contains("Cím"))
        assertFalse("a markdown jelölések eltűnnek", plain.contains("# ") || plain.contains("**") || plain.contains("`"))
        assertTrue(plain.contains("• első"))
        assertTrue(plain.contains("1. egy"))
        assertTrue(plain.contains("TreeAI (https://example.com)"))
    }

    @Test fun textToHtmlEscapesAndKeepsParagraphs() {
        val html = Convert.textToHtml("Első <sor> & társa\nmásodik sor\n\nMásodik bekezdés", "Cím")
        assertTrue(html.contains("<p>Első &lt;sor&gt; &amp; társa<br>második sor</p>"))
        assertTrue(html.contains("<p>Második bekezdés</p>"))
        assertTrue(html.contains("<title>Cím</title>"))
        assertTrue(html.contains("charset=\"utf-8\""))
    }

    @Test fun csvParsingAndRendering() {
        val rows = Convert.parseCsv("Név;Város;Megjegyzés\nÁdám;Győr;\"első; sor\"\nÉva;Szeged;\"\"\"idézet\"\"\"\n", ';')
        assertEquals(3, rows.size)
        assertEquals(listOf("Név", "Város", "Megjegyzés"), rows[0])
        assertEquals(listOf("Ádám", "Győr", "első; sor"), rows[1])
        assertEquals(listOf("Éva", "Szeged", "\"idézet\""), rows[2])
        val csv = Convert.rowsToCsv(rows, ',')
        assertTrue("vesszős CSV-ben a pontosvessző nem igényel idézőjelet", csv.contains("Ádám,Győr,első; sor"))
        assertTrue(csv.contains("\"\"\"idézet\"\"\""))
        val back = Convert.parseCsv(csv, ',')
        assertEquals(rows, back)
        val semi = Convert.rowsToCsv(rows, ';')
        assertTrue("pontosvesszős CSV-ben a pontosvesszős mező idézőjelbe kerül", semi.contains("\"első; sor\""))
        assertEquals(rows, Convert.parseCsv(semi, ';'))
        val commaRows = listOf(listOf("a", "b,c"), listOf("d\"e", "f\ng"))
        val commaCsv = Convert.rowsToCsv(commaRows, ',')
        assertTrue(commaCsv.contains("\"b,c\""))
        assertTrue(commaCsv.contains("\"d\"\"e\""))
        assertEquals(commaRows, Convert.parseCsv(commaCsv, ','))
        val json = Convert.rowsToJson(rows)
        assertTrue(json.contains("\"Név\":\"Ádám\""))
        assertTrue(json.contains("\"Megjegyzés\":\"első; sor\""))
        assertEquals("[]", Convert.rowsToJson(emptyList()))
        val html = Convert.rowsToHtml(rows, "Tábla")
        assertTrue(html.contains("<th>Név</th>"))
        assertTrue(html.contains("<td>Ádám</td>"))
        assertTrue(html.contains("charset=\"utf-8\""))
    }

    /* ------------------------------ Convert: tényleges fájlok ------------------------------ */
    @Test fun convertsTextMarkdownHtmlAndCsvFiles() = runBlocking {
        val md = File(dir, "leiras.md").apply { writeText("# Napló\n\nMa **jó** nap volt.\n\n- eső\n- nap") }
        val r1 = Convert.convert(md, "html", outDir)
        assertTrue(r1.error, r1.ok)
        assertEquals(File(outDir, "leiras.html").absolutePath, r1.path)
        assertTrue(File(r1.path).readText().contains("<h1>Napló</h1>"))
        assertTrue("az eredeti megmarad", md.exists())

        val r2 = Convert.convert(md, "txt", outDir)
        assertTrue(r2.ok)
        assertTrue(File(r2.path).readText().contains("Ma jó nap volt."))

        val html = File(dir, "oldal.html").apply { writeText("<html><body><h1>Cím</h1><p>Bekezdés &amp; szöveg</p></body></html>") }
        val r3 = Convert.convert(html, "txt", outDir)
        assertTrue(r3.ok)
        assertTrue(File(r3.path).readText().contains("Bekezdés"))

        val csv = File(dir, "tabla.csv").apply { writeText("Név,Érték\nÁdám,12\nÉva,7\n") }
        val r4 = Convert.convert(csv, "json", outDir)
        assertTrue(r4.ok)
        assertTrue(File(r4.path).readText().contains("\"Név\":\"Ádám\""))
        val r5 = Convert.convert(csv, "html", outDir)
        assertTrue(r5.ok)
        assertTrue(File(r5.path).readText().contains("<td>Éva</td>"))

        // ütközésnél új név keletkezik, az első nem íródik felül
        val r6 = Convert.convert(csv, "html", outDir)
        assertTrue(r6.ok)
        assertTrue(r6.path != r5.path)
        assertTrue(File(r6.path).name.startsWith("tabla-"))

        // hibás cél és hiányzó forrás érthető magyar üzenettel
        val bad = Convert.convert(csv, "pdf", outDir)
        assertFalse(bad.ok)
        assertTrue(bad.error.contains("nem alakítható"))
        val missing = Convert.convert(File(dir, "nincs.txt"), "html", outDir)
        assertFalse(missing.ok)
        assertTrue(missing.error.contains("nem található"))
        val exe = File(dir, "program.exe").apply { writeText("x") }
        val badSrc = Convert.convert(exe, "txt", outDir)
        assertFalse(badSrc.ok)
        assertTrue(badSrc.error.contains("nem alakítható"))
    }

    /* ------------------------------ PdfEdit: oldalak terve ------------------------------ */
    @Test fun buildPagesRotateDeleteMoveDuplicate() {
        val none = PdfEdit.buildPages(4, emptyList())
        assertEquals(listOf(0, 1, 2, 3), none.map { it.src })
        assertTrue(none.all { it.rotate == 0 })

        val rot = PdfEdit.buildPages(3, listOf(PdfEdit.Op("rotate", page = 1, degrees = 90)))
        assertEquals(listOf(0, 90, 0), rot.map { it.rotate })
        val rot2 = PdfEdit.buildPages(3, listOf(PdfEdit.Op("rotate", page = 1, degrees = 90), PdfEdit.Op("rotate", page = 1, degrees = 180)))
        assertEquals("a forgatások összeadódnak", 270, rot2[1].rotate)
        val rot3 = PdfEdit.buildPages(1, listOf(PdfEdit.Op("rotate", page = 0, degrees = -90)))
        assertEquals(270, rot3[0].rotate)
        val rotBad = PdfEdit.buildPages(1, listOf(PdfEdit.Op("rotate", page = 0, degrees = 45)))
        assertEquals("csak 90 fokos lépések engedélyezettek", 90, rotBad[0].rotate)

        val del = PdfEdit.buildPages(3, listOf(PdfEdit.Op("delete", page = 1)))
        assertEquals(listOf(0, 2), del.map { it.src })
        val delAll = PdfEdit.buildPages(2, listOf(PdfEdit.Op("delete", page = 0), PdfEdit.Op("delete", page = 0), PdfEdit.Op("delete", page = 0)))
        assertEquals("az utolsó oldal nem törölhető", 1, delAll.size)
        val delInvalid = PdfEdit.buildPages(2, listOf(PdfEdit.Op("delete", page = 9)))
        assertEquals(listOf(0, 1), delInvalid.map { it.src })

        val mv = PdfEdit.buildPages(4, listOf(PdfEdit.Op("move", from = 0, to = 2)))
        assertEquals(listOf(1, 2, 0, 3), mv.map { it.src })
        val mvBack = PdfEdit.buildPages(4, listOf(PdfEdit.Op("move", from = 3, to = 1)))
        assertEquals(listOf(0, 3, 1, 2), mvBack.map { it.src })

        val dup = PdfEdit.buildPages(2, listOf(PdfEdit.Op("duplicate", page = 0)))
        assertEquals(listOf(0, 0, 1), dup.map { it.src })

        val combo = PdfEdit.buildPages(3, listOf(
            PdfEdit.Op("rotate", page = 0, degrees = 180), PdfEdit.Op("duplicate", page = 0),
            PdfEdit.Op("move", from = 0, to = 2), PdfEdit.Op("delete", page = 0)
        ))
        // [0(r180),1,2] → duplikálás: [0,0,1,2] → move 0→2: [0,1,0,2] → delete 0: [1,0,2]
        assertEquals(listOf(1, 0, 2), combo.map { it.src })
        assertEquals(listOf(0, 180, 0), combo.map { it.rotate })
        assertTrue(PdfEdit.buildPages(0, emptyList()).isEmpty())
    }

    /* ------------------------------ TreeDocs: oldalbeállítás, vízjel, megjegyzés ------------------------------ */
    @Test fun docMetaWatermarkPageSetupAndComments() {
        val id = StudioDocs.createDoc("Kerti napló")
        val d0 = StudioDocs.loadDoc(id)!!
        assertEquals("", d0.watermark)
        assertEquals("A4", d0.pageSetup.size)
        assertEquals("portrait", d0.pageSetup.orientation)
        assertEquals(18, d0.pageSetup.margin)
        assertTrue(d0.comments.isEmpty())

        assertTrue(StudioDocs.setDocMeta(id, header = "Fejléc", footer = "1. oldal", watermark = "PISKOZAT", pageSetup = StudioDocs.PageSetup("A5", "landscape", 12)))
        val d1 = StudioDocs.loadDoc(id)!!
        assertEquals("Fejléc", d1.header); assertEquals("1. oldal", d1.footer); assertEquals("PISKOZAT", d1.watermark)
        assertEquals("A5", d1.pageSetup.size); assertEquals("landscape", d1.pageSetup.orientation); assertEquals(12, d1.pageSetup.margin)

        // null mezők változatlanok maradnak; a margó a tartományba kerül; rossz méret/tájolás alapértékre esik
        assertTrue(StudioDocs.setDocMeta(id, watermark = "Másik", pageSetup = StudioDocs.PageSetup("nincs-ilyen", "oldalra", 999)))
        val d2 = StudioDocs.loadDoc(id)!!
        assertEquals("Másik", d2.watermark); assertEquals("Fejléc", d2.header); assertEquals("1. oldal", d2.footer)
        assertEquals("A4", d2.pageSetup.size); assertEquals("portrait", d2.pageSetup.orientation); assertEquals(45, d2.pageSetup.margin)
        assertTrue(StudioDocs.setDocMeta(id, watermark = ""))
        assertEquals("", StudioDocs.loadDoc(id)!!.watermark)

        // megjegyzések
        assertEquals(1, StudioDocs.addDocComment(id, "első bekezdés", "Jó lett!", "Noel"))
        assertEquals(2, StudioDocs.addDocComment(id, "", "Még egy gondolat"))
        val d3 = StudioDocs.loadDoc(id)!!
        assertEquals(2, d3.comments.size)
        assertEquals("Jó lett!", d3.comments[0].text); assertEquals("Noel", d3.comments[0].author); assertEquals("első bekezdés", d3.comments[0].quote)
        assertTrue(d3.comments[0].id.isNotBlank()); assertTrue(d3.comments[0].at > 0); assertFalse(d3.comments[0].resolved)
        assertTrue(StudioDocs.setDocComments(id, listOf(d3.comments[0].copy(resolved = true))))
        assertTrue(StudioDocs.loadDoc(id)!!.comments[0].resolved)
        assertEquals(-1, StudioDocs.addDocComment("nincs-ilyen-dok", "", "x"))
        assertFalse(StudioDocs.setDocMeta("nincs-ilyen-dok", header = "x"))

        // a nyomtatási HTML tartalmazza a vízjelet, az oldalbeállítást és a fejlécet
        StudioDocs.setDocMeta(id, watermark = "PISKOZAT", pageSetup = StudioDocs.PageSetup("Letter", "landscape", 20))
        val html = StudioDocs.renderDocHtml(StudioDocs.loadDoc(id)!!)
        assertTrue(html.contains("<div class=\"doc-wm\">PISKOZAT</div>"))
        assertTrue(html.contains("@page { size: Letter landscape; margin: 20mm; }"))
        assertTrue(html.contains(".doc { max-width: 279mm; }"))
        assertTrue(html.contains("@media print { .doc { max-width: none; padding: 0; } }"))
        val plain = StudioDocs.renderDocHtml(StudioDocs.loadDoc(StudioDocs.createDoc("Vízjel nélkül"))!!)
        assertFalse(plain.contains("doc-wm\">"))
    }

    /* ------------------------------ TreeSlides: áttűnés, animáció, háttér, diaszám ------------------------------ */
    @Test fun deckSlideFxBackgroundAndNumbers() {
        val id = StudioDocs.createDeck("Bemutató")
        val k0 = StudioDocs.loadDeck(id)!!
        assertTrue(k0.showNumbers)
        assertTrue(k0.slides.all { it.transition == "none" && it.anim == "none" && it.bg == "" })

        assertTrue(StudioDocs.setSlideFx(id, 0, transition = "fade", anim = "up", bg = "#102030"))
        assertTrue(StudioDocs.setSlideFx(id, 1, transition = "zoom"))
        val k1 = StudioDocs.loadDeck(id)!!
        assertEquals("fade", k1.slides[0].transition); assertEquals("up", k1.slides[0].anim); assertEquals("#102030", k1.slides[0].bg)
        assertEquals("zoom", k1.slides[1].transition); assertEquals("none", k1.slides[1].anim); assertEquals("", k1.slides[1].bg)

        // csak a megadott mezők változnak
        assertTrue(StudioDocs.setSlideFx(id, 0, anim = "zoom"))
        val k2 = StudioDocs.loadDeck(id)!!
        assertEquals("fade", k2.slides[0].transition); assertEquals("zoom", k2.slides[0].anim); assertEquals("#102030", k2.slides[0].bg)
        assertTrue(StudioDocs.setSlideFx(id, 0, bg = ""))
        assertEquals("", StudioDocs.loadDeck(id)!!.slides[0].bg)

        // érvénytelen értékek: nincs mentés
        assertFalse(StudioDocs.setSlideFx(id, 0, transition = "pörgés"))
        assertFalse(StudioDocs.setSlideFx(id, 0, anim = "repülés"))
        assertFalse(StudioDocs.setSlideFx(id, 0, bg = "piros"))
        assertFalse(StudioDocs.setSlideFx(id, 99, transition = "fade"))
        assertFalse(StudioDocs.setSlideFx(id, -1, transition = "fade"))
        assertFalse(StudioDocs.setSlideFx("nincs-ilyen-diasor", 0, transition = "fade"))
        assertEquals("fade", StudioDocs.loadDeck(id)!!.slides[0].transition)

        // nyomtatási HTML: diaszám és a dia saját háttere
        StudioDocs.setSlideFx(id, 0, bg = "#102030")
        val html = StudioDocs.renderDeckPrintHtml(StudioDocs.loadDeck(id)!!)
        assertTrue(html.contains("1 / 2"))
        assertTrue(html.contains("2 / 2"))
        assertTrue(html.contains("background:#102030"))
        assertTrue(html.contains("class=\"s-num\""))

        assertTrue(StudioDocs.setDeckShowNumbers(id, false))
        assertFalse(StudioDocs.loadDeck(id)!!.showNumbers)
        val noNum = StudioDocs.renderDeckPrintHtml(StudioDocs.loadDeck(id)!!)
        assertFalse(noNum.contains("class=\"s-num\""))
        assertFalse(StudioDocs.setDeckShowNumbers("nincs-ilyen-diasor", false))
        assertTrue(StudioDocs.setDeckShowNumbers(id, true))
        assertTrue(StudioDocs.loadDeck(id)!!.showNumbers)
    }

    /* ------------------------------ hibás azonosító ------------------------------ */
    @Test fun unknownIdsAreHandled() {
        assertNull(StudioDocs.loadDoc("nincs-ilyen-dok"))
        assertNull(StudioDocs.loadDeck("nincs-ilyen-diasor"))
        assertFalse(StudioDocs.setDeckShowNumbers("nincs-ilyen-diasor", true))
        assertFalse(StudioDocs.setDocComments("nincs-ilyen-dok", emptyList()))
        assertNotNull(StudioDocs.loadDoc(StudioDocs.createDoc("Van ilyen")))
    }
}
