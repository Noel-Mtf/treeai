package hu.treeai.android

import hu.treeai.android.studio.StudioDocs
import hu.treeai.android.sync.CloudDocs
import hu.treeai.android.sync.CloudNotes
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.Base64

/**
 * TreeDocs / TreeSlides (Android 1.0.11): a natív .treedocs / .treeslides tár és formátum,
 * a WYSIWYG mentés, a diasor szerkesztése, az import és a felhőszinkron tervezése – hálózat nélkül.
 */
class DocsTest {
    private lateinit var dir: File
    @Before fun setUp() { dir = Files.createTempDirectory("treeai-studios-test").toFile(); StudioDocs.rootOverride = dir }
    @After fun tearDown() { StudioDocs.rootOverride = null; dir.deleteRecursively() }

    /* ------------------------------ formátum ------------------------------ */
    @Test fun zipRoundTripKeepsJsonAndAssets() {
        val assets = mapOf("kep-1.png" to byteArrayOf(1, 2, 3, 4, 5))
        val json = """{"format":"treedocs","version":1,"title":"Teszt"}"""
        val bytes = StudioDocs.writeZip(StudioDocs.DOCS, json, assets)
        val (back, backAssets) = StudioDocs.readZip(bytes)
        assertEquals(json, back)
        assertTrue(assets.keys.first() in backAssets.keys)
        assertTrue(assets.values.first().contentEquals(backAssets.values.first()))
    }

    @Test fun dataUrisArePackedIntoAssetsAndUnpackedBack() {
        val tiny = Base64.getEncoder().encodeToString(byteArrayOf(9, 8, 7, 6))
        val html = """<p>Kép: <img src="data:image/png;base64,$tiny"></p>"""
        val (packed, assets) = StudioDocs.packDataUris(html)
        assertFalse(packed.contains("data:image"))
        assertTrue(packed.contains("asset:"))
        assertEquals(1, assets.size)
        val name = assets.keys.first()
        assertTrue(name.startsWith("img-"))
        val back = StudioDocs.unpackDataUris(packed, assets)
        assertTrue(back.contains("data:image/png;base64,$tiny"))
    }

    @Test fun extForMimeAndMimeForExtAgree() {
        assertEquals("png", StudioDocs.extForMime("image/png"))
        assertEquals("jpg", StudioDocs.extForMime("image/jpeg"))
        assertEquals("webp", StudioDocs.extForMime("image/webp"))
        assertEquals("gif", StudioDocs.extForMime("image/gif"))
        assertEquals("png", StudioDocs.extForMime("valami/ismeretlen"))
        assertEquals("image/png", StudioDocs.mimeForExt("kep.png"))
        assertEquals("image/jpeg", StudioDocs.mimeForExt("foto.JPG"))
        assertEquals(6, StudioDocs.THEMES.size)
        assertEquals("forest", StudioDocs.themeOf("nincs-ilyen").id)
    }

    /* ------------------------------ TreeDocs ------------------------------ */
    @Test fun docCreateSaveLoadAndList() {
        val id = StudioDocs.createDoc("Tavaszi kert")
        assertTrue(id.startsWith("doc-"))
        val d0 = StudioDocs.loadDoc(id)
        assertNotNull(d0)
        assertEquals("Tavaszi kert", d0!!.title)
        assertTrue(d0.html.contains("<h1>Tavaszi kert</h1>"))
        val t0 = d0.updatedAt
        Thread.sleep(5)
        val tiny = Base64.getEncoder().encodeToString(byteArrayOf(1, 1, 2, 3, 5, 8))
        val html = """<h2>Célok</h2><p><b>Fontos</b> lépés</p><img src="data:image/png;base64,$tiny">"""
        assertTrue(StudioDocs.saveDoc(id, "Tavaszi kert – 2026", html))
        val d1 = StudioDocs.loadDoc(id)!!
        assertEquals("Tavaszi kert – 2026", d1.title)
        assertTrue(d1.html.contains("<h2>Célok</h2>"))
        assertTrue("a kép adat-URI-ként jön vissza", d1.html.contains("data:image/png;base64,$tiny"))
        assertTrue(d1.updatedAt >= t0)
        val list = StudioDocs.list(StudioDocs.DOCS)
        assertEquals(1, list.size)
        assertEquals(id, list[0].id)
        assertEquals("Tavaszi kert – 2026", list[0].title)
        assertTrue(list[0].excerpt.contains("Célok"))
        assertFalse("rossz azonosító nem menthető", StudioDocs.saveDoc("../etc", "x", "<p>x</p>"))
        assertNull(StudioDocs.loadDoc("nincs-ilyen"))
    }

    /* ------------------------------ TreeSlides ------------------------------ */
    @Test fun deckCreateEditReorderAndDelete() {
        val id = StudioDocs.createDeck("Bemutató")
        val d0 = StudioDocs.loadDeck(id)!!
        assertEquals(2, d0.slides.size)
        assertEquals("title", d0.slides[0].layout)
        assertEquals("forest", d0.themeId)

        assertTrue(StudioDocs.saveSlideText(id, 1, "Miről lesz szó?", "Alcím", listOf("Egy", "Kettő"), "Előadói jegyzet"))
        val d1 = StudioDocs.loadDeck(id)!!
        assertEquals("Miről lesz szó?", d1.slides[1].title)
        assertEquals("Alcím", d1.slides[1].subtitle)
        assertEquals(listOf("Egy", "Kettő"), d1.slides[1].bullets)
        assertEquals("Előadói jegyzet", d1.slides[1].notes)

        val newIndex = StudioDocs.addSlide(id)
        assertEquals(2, newIndex)
        val d2 = StudioDocs.loadDeck(id)!!
        assertEquals(3, d2.slides.size)
        assertEquals("bullets", d2.slides[2].layout)

        assertTrue(StudioDocs.moveSlide(id, 2, 1))
        val d3 = StudioDocs.loadDeck(id)!!
        assertEquals(3, d3.slides.size)
        assertFalse("a mozgatott dia a régi helyére nem kerülhet", d3.slides[1].title == "Miről lesz szó?" && d3.slides[2].title == "")
        assertEquals("Miről lesz szó?", d3.slides[2].title)

        assertTrue(StudioDocs.deleteSlide(id, 2))
        assertEquals(2, StudioDocs.loadDeck(id)!!.slides.size)

        assertTrue(StudioDocs.renameDeck(id, "Új cím"))
        assertEquals("Új cím", StudioDocs.loadDeck(id)!!.title)
        val items = StudioDocs.list(StudioDocs.SLIDES)
        assertEquals(1, items.size)
        assertEquals(2, items[0].slideCount)
    }

    /* ------------------------------ import / remote / törlés ------------------------------ */
    @Test fun importZipCreatesNewItemAndApplyRemoteRestoresIt() {
        val src = StudioDocs.createDoc("Forrás")
        StudioDocs.saveDoc(src, "Forrás", "<p>Ez a <i>tartalom</i>.</p>")
        val bytes = StudioDocs.rawZip(StudioDocs.DOCS, src)!!
        val imp = StudioDocs.importZip(StudioDocs.DOCS, bytes)
        assertNotNull(imp)
        val (kind, id) = imp!!
        assertEquals(StudioDocs.DOCS, kind)
        assertNotEquals(src, id)
        val d = StudioDocs.loadDoc(id)!!
        assertEquals("Forrás", d.title)
        assertTrue(d.html.contains("Ez a <i>tartalom</i>."))
        assertNull("nem ZIP tartalom nem importálható", StudioDocs.importZip(StudioDocs.DOCS, "nem zip".toByteArray()))

        // távoli példány érkezik egy új azonosítóval
        val remoteId = "doc-tavoli-1234"
        val zip64 = Base64.getEncoder().encodeToString(bytes)
        assertTrue(StudioDocs.applyRemote(StudioDocs.DOCS, remoteId, zip64, 1_700_000_000_000L))
        val rd = StudioDocs.loadDoc(remoteId)!!
        assertEquals(remoteId, rd.id)
        assertEquals(1_700_000_000_000L, rd.updatedAt)
        assertTrue(rd.html.contains("Ez a <i>tartalom</i>."))
        assertFalse(StudioDocs.applyRemote(StudioDocs.DOCS, remoteId, "!!!", 1L))
    }

    @Test fun removeWritesTombstoneAndImportClearsIt() {
        val id = StudioDocs.createDoc("Törlendő")
        val bytes = StudioDocs.rawZip(StudioDocs.DOCS, id)!!
        StudioDocs.remove(StudioDocs.DOCS, id)
        assertNull(StudioDocs.loadDoc(id))
        val (items, tombs) = StudioDocs.syncItems()
        assertTrue(items.none { it.id == id })
        assertTrue(tombs.containsKey(id))
        assertEquals(StudioDocs.DOCS, tombs[id]!!.first)
        // ugyanaz a csomag újra importálva nem hagy törlés-jelölőt
        val (_, newId) = StudioDocs.importZip(StudioDocs.DOCS, bytes)!!
        assertFalse(StudioDocs.tombstones().containsKey(newId))
    }

    /* ------------------------------ szinkron ------------------------------ */
    @Test fun largeEnvelopeIsSplitIntoChunksAndJoinedBack() {
        // 0.4.2: a Firestore 1 MiB-os korlátja miatt a nagy (képes) dokumentum titkosított tartalma darabokban megy fel.
        val ct = "A".repeat(CloudDocs.CHUNK_CHARS * 2 + 123)
        val parts = CloudDocs.splitChunks(ct)
        assertEquals(3, parts.size)
        assertEquals(CloudDocs.CHUNK_CHARS, parts[0].length)
        assertEquals(123, parts[2].length)
        assertEquals(ct, CloudDocs.joinChunks(parts.size, parts.mapIndexed { i, p -> i to p }))
        // hibás sorrend / hiányzó darab
        assertEquals(ct, CloudDocs.joinChunks(3, listOf(2 to parts[2], 0 to parts[0], 1 to parts[1])))
        var failed = false
        try { CloudDocs.joinChunks(3, listOf(0 to parts[0], 2 to parts[2])) } catch (e: IllegalArgumentException) { failed = true }
        assertEquals(true, failed)
        assertEquals("treeaiNotes/" + CloudNotes.syncId("teszt-kod-123") + "/docchunks", CloudDocs.chunkPath("teszt-kod-123"))
        assertEquals("doc-x~c2", CloudDocs.chunkDocId("doc-x", 2))
    }

    @Test fun syncPathUsesTheNotesRoomAndDocsSubcollection() {
        val code = "teszt-kod-123"
        val sid = CloudNotes.syncId(code)
        assertEquals(32, sid.length)
        assertEquals("treeaiNotes/$sid/docs", CloudDocs.path(code))
        assertEquals(CloudNotes.path(code).removeSuffix("/notes") + "/docs", CloudDocs.path("  $code  "))
        assertNotEquals(CloudDocs.path("masik-kod"), CloudDocs.path(code))
    }

    @Test fun envelopeRoundTripAndWrongCodeFails() {
        val code = "teszt-kod-123"
        val zip64 = Base64.getEncoder().encodeToString(byteArrayOf(4, 5, 6))
        val ct = CloudDocs.encrypt(code, StudioDocs.SLIDES, "Diasor", 123456789L, zip64)
        assertFalse("a tartalom nem olvasható nyíltan", ct.contains("Diasor"))
        val (kind, title, back) = CloudDocs.decrypt(code, ct)
        assertEquals(StudioDocs.SLIDES, kind)
        assertEquals("Diasor", title)
        assertEquals(zip64, back)
        var failed = false
        try { CloudDocs.decrypt("masik-kod", ct) } catch (_: Exception) { failed = true }
        assertTrue("idegen kóddal nem fejthető vissza", failed)
    }

    private fun item(id: String, kind: String = StudioDocs.DOCS, at: Long, title: String = id) =
        StudioDocs.StudioItem(id, kind, title, at, 10)
    private fun remote(id: String, kind: String = StudioDocs.DOCS, at: Long, deleted: Boolean = false, device: String = "desktop", zip: ByteArray = byteArrayOf(1)) =
        CloudDocs.RemoteDoc(id, kind, id, at, deleted, device, Base64.getEncoder().encodeToString(zip))

    @Test fun planPrefersNewerAndRespectsTombstones() {
        val localZip: (String, String) -> ByteArray? = { _, _ -> byteArrayOf(1, 2) }
        // csak helyi → feltöltés
        val p1 = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), emptyMap(), localZip)
        assertTrue(p1.any { it is CloudDocs.Op.Push && it.id == "a" && !it.deleted })
        // helyi frissebb → feltöltés
        val p2 = CloudDocs.plan(listOf(item("a", at = 200)), emptyMap(), mapOf("a" to remote("a", at = 100)), localZip)
        assertTrue(p2.any { it is CloudDocs.Op.Push && it.id == "a" })
        // távoli frissebb → letöltés
        val p3 = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), mapOf("a" to remote("a", at = 200)), localZip)
        assertTrue(p3.any { it is CloudDocs.Op.ApplyRemote && it.id == "a" })
        // távoli törlés (újabb) → helyi törlés
        val p4 = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), mapOf("a" to remote("a", at = 200, deleted = true)), localZip)
        assertTrue(p4.any { it is CloudDocs.Op.RemoveLocal && it.id == "a" })
        // a helyi módosítás frissebb, mint a távoli törlés → újra feltöltjük
        val p5 = CloudDocs.plan(listOf(item("a", at = 300)), emptyMap(), mapOf("a" to remote("a", at = 200, deleted = true)), localZip)
        assertTrue(p5.any { it is CloudDocs.Op.Push && it.id == "a" && !it.deleted })
        // csak távoli → letöltés
        val p6 = CloudDocs.plan(emptyList(), emptyMap(), mapOf("b" to remote("b", kind = StudioDocs.SLIDES, at = 50)), localZip)
        assertTrue(p6.any { it is CloudDocs.Op.ApplyRemote && it.id == "b" && it.kind == StudioDocs.SLIDES })
        // távoli törlés, helyi nincs → nincs teendő
        assertTrue(CloudDocs.plan(emptyList(), emptyMap(), mapOf("c" to remote("c", at = 50, deleted = true)), localZip).isEmpty())
    }

    @Test fun planTombstoneRulesAndTieBreak() {
        val localZip: (String, String) -> ByteArray? = { _, _ -> byteArrayOf(1, 2) }
        // törlés-jelölő frissebb, mint a távoli példány → törlést feltöltjük, majd eldobjuk a jelölőt
        val t1 = CloudDocs.plan(emptyList(), mapOf("a" to (StudioDocs.DOCS to 300L)), mapOf("a" to remote("a", at = 100)), localZip)
        assertTrue(t1.any { it is CloudDocs.Op.Push && it.id == "a" && it.deleted })
        assertTrue(t1.any { it is CloudDocs.Op.DropTombstone && it.id == "a" })
        // törlés-jelölő régebbi, mint a távoli példány → csak eldobjuk
        val t2 = CloudDocs.plan(emptyList(), mapOf("a" to (StudioDocs.DOCS to 100L)), mapOf("a" to remote("a", at = 300)), localZip)
        assertTrue(t2.none { it is CloudDocs.Op.Push })
        assertTrue(t2.any { it is CloudDocs.Op.DropTombstone && it.id == "a" })
        // törlés-jelölő, távoli példány nincs → eldobjuk
        val t3 = CloudDocs.plan(emptyList(), mapOf("a" to (StudioDocs.DOCS to 100L)), emptyMap(), localZip)
        assertEquals(1, t3.size)
        assertTrue(t3[0] is CloudDocs.Op.DropTombstone)
        // azonos idő, eltérő tartalom: a laptop nyer (ha nem android a távoli példány)
        val tieDesk = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), mapOf("a" to remote("a", at = 100, zip = byteArrayOf(9, 9))), localZip)
        assertTrue(tieDesk.any { it is CloudDocs.Op.Push && it.id == "a" })
        val tieAndroid = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), mapOf("a" to remote("a", at = 100, device = "android", zip = byteArrayOf(9, 9))), localZip)
        assertTrue(tieAndroid.isEmpty())
        val tieSame = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), mapOf("a" to remote("a", at = 100, zip = byteArrayOf(1, 2))), localZip)
        assertTrue(tieSame.isEmpty())
    }

    /* ------------------------- 0.6.1: TreeDocs ütközési másolat ------------------------- */
    @Test fun planConflictKeepsBothVersionsWithBase() {
        val baseZip = byteArrayOf(1, 2)
        val localNew = byteArrayOf(1, 2, 3)
        val remoteNew = byteArrayOf(1, 2, 9)
        val base = mapOf("a" to CloudDocs.Base(100L, CloudDocs.sha1(baseZip)))
        // csak a helyi módosult → feltöltés
        val onlyLocal = CloudDocs.plan(listOf(item("a", at = 200)), emptyMap(), mapOf("a" to remote("a", at = 100, zip = baseZip)), { _, _ -> localNew }, base)
        assertEquals(1, onlyLocal.size); assertTrue(onlyLocal[0] is CloudDocs.Op.Push)
        // csak a távoli módosult → letöltés
        val onlyRemote = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), mapOf("a" to remote("a", at = 200, zip = remoteNew)), { _, _ -> baseZip }, base)
        assertEquals(1, onlyRemote.size); assertTrue(onlyRemote[0] is CloudDocs.Op.ApplyRemote)
        // mindkettő módosult → ütközési másolat + a távoli változat lesz az eredeti
        val both = CloudDocs.plan(listOf(item("a", at = 200)), emptyMap(), mapOf("a" to remote("a", at = 200, zip = remoteNew)), { _, _ -> localNew }, base)
        assertTrue(both.any { it is CloudDocs.Op.ConflictCopy && it.id == "a" && it.kind == StudioDocs.DOCS })
        assertTrue(both.any { it is CloudDocs.Op.ApplyRemote && it.id == "a" })
        assertTrue(both.none { it is CloudDocs.Op.Push })
        // azonos tartalom → nincs teendő
        val same = CloudDocs.plan(listOf(item("a", at = 200)), emptyMap(), mapOf("a" to remote("a", at = 200, zip = localNew)), { _, _ -> localNew }, base)
        assertTrue(same.isEmpty())
        // távoli törlés, a helyi változat nem módosult → törlés
        val delClean = CloudDocs.plan(listOf(item("a", at = 100)), emptyMap(), mapOf("a" to remote("a", at = 200, deleted = true, zip = baseZip)), { _, _ -> baseZip }, base)
        assertEquals(1, delClean.size); assertTrue(delClean[0] is CloudDocs.Op.RemoveLocal)
        // távoli törlés, de a helyi változat módosult → ütközési másolat megmarad, az eredeti törlődik
        val delConflict = CloudDocs.plan(listOf(item("a", at = 250)), emptyMap(), mapOf("a" to remote("a", at = 200, deleted = true, zip = baseZip)), { _, _ -> localNew }, base)
        assertTrue(delConflict.any { it is CloudDocs.Op.ConflictCopy && it.id == "a" })
        assertTrue(delConflict.any { it is CloudDocs.Op.RemoveLocal && it.id == "a" })
        assertTrue(delConflict.none { it is CloudDocs.Op.ApplyRemote })
        // TreeSlides-nál marad a „legfrissebb nyer” (nincs ütközési másolat)
        val slides = CloudDocs.plan(listOf(item("s", kind = StudioDocs.SLIDES, at = 200)), emptyMap(), mapOf("s" to remote("s", kind = StudioDocs.SLIDES, at = 150, zip = remoteNew)), { _, _ -> localNew }, base)
        assertTrue(slides.none { it is CloudDocs.Op.ConflictCopy })
        assertTrue(slides.any { it is CloudDocs.Op.Push && it.id == "s" })
    }
    @Test fun conflictCopyIsSavedAsNewDocument() {
        val id = StudioDocs.createDoc("Kert")
        StudioDocs.saveDoc(id, "Kert", "<h1>Kert</h1><p>helyi változat</p>")
        val before = StudioDocs.list(StudioDocs.DOCS).size
        val copy = StudioDocs.saveConflictCopy(StudioDocs.DOCS, id)
        assertNotNull(copy)
        assertTrue(copy!!.title.contains("ütközés – másik eszköz"))
        assertNotEquals(id, copy.id)
        val all = StudioDocs.list(StudioDocs.DOCS)
        assertEquals(before + 1, all.size)
        val d = StudioDocs.loadDoc(copy.id)
        assertNotNull(d); assertTrue(d!!.html.contains("helyi változat"))
        // az eredeti érintetlen marad
        assertTrue(StudioDocs.loadDoc(id)!!.html.contains("helyi változat"))
        // a másolat a felhőbe küldhető (titkosított boríték, a kóddal visszafejthető)
        val z64 = Base64.getEncoder().encodeToString(StudioDocs.rawZip(StudioDocs.DOCS, copy.id)!!)
        val ct = CloudDocs.encrypt("kod-123", StudioDocs.DOCS, copy.title, copy.updatedAt, z64)
        val (k, t, back) = CloudDocs.decrypt("kod-123", ct)
        assertEquals(StudioDocs.DOCS, k); assertEquals(copy.title, t); assertEquals(z64, back)
        // alapvonal mentése és visszaolvasása
        CloudDocs.saveBase(mapOf("a" to CloudDocs.Base(123L, "abc")))
        val b = CloudDocs.loadBase()
        assertEquals(123L, b["a"]!!.at); assertEquals("abc", b["a"]!!.h)
        CloudDocs.saveBase(emptyMap())
        assertTrue(CloudDocs.loadBase().isEmpty())
    }
}
