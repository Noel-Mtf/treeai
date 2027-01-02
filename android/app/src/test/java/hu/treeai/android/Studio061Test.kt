package hu.treeai.android

import hu.treeai.android.studio.StudioDocs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.nio.file.Files

class Studio061Test {
    private lateinit var dir: java.io.File
    @Before fun setUp() { dir = Files.createTempDirectory("treeai-061").toFile(); StudioDocs.rootOverride = dir }
    @After fun tearDown() { StudioDocs.rootOverride = null; dir.deleteRecursively() }

    @Test fun footnoteBookmarkAndTrackedChangeSurviveRoundTrip() {
        val id = StudioDocs.createDoc("Jegyzet")
        assertEquals(1, StudioDocs.insertFootnote(id, "Forrás szövege"))
        val d0 = StudioDocs.loadDoc(id)!!
        val bm = StudioDocs.Bookmark("bm-1", "Bevezetés")
        assertTrue(StudioDocs.setDocFeatures(id, bookmarks = listOf(bm), spellLang = "en", spellCheck = true, hyphenate = false, trackChanges = true))
        assertTrue(StudioDocs.addTrackedInsertion(id, "új mondat", "Anna"))
        val d1 = StudioDocs.loadDoc(id)!!
        assertEquals(1, d1.footnotes.size)
        assertEquals("Forrás szövege", d1.footnotes[0].text)
        assertEquals("Bevezetés", d1.bookmarks[0].name)
        assertEquals("en", d1.spellLang)
        assertTrue(d1.spellCheck); assertFalse(d1.hyphenate); assertTrue(d1.trackChanges)
        assertEquals(1, d1.tracked.size)
        assertTrue(StudioDocs.resolveTrackedChanges(id, false, d1.tracked[0].id))
        assertTrue(StudioDocs.loadDoc(id)!!.tracked.isEmpty())
        assertTrue(d0.html.isNotBlank())
    }

    @Test fun slideVideoElementMoveDeleteAndCommentsRoundTrip() {
        val id = StudioDocs.createDeck("Média")
        assertTrue(StudioDocs.setSlideVideo(id, 0, StudioDocs.SlideVideo("https://example.test/a.mp4", caption = "Bemutató", loop = true)))
        val e = StudioDocs.SlideElement("e-1", type = "text", x = 100f, y = 100f, text = "Üzenet")
        assertTrue(StudioDocs.addSlideElement(id, 0, e))
        assertTrue(StudioDocs.moveSlideElement(id, 0, "e-1", 900f, 600f))
        assertTrue(StudioDocs.addDeckComment(id, "Dia megjegyzés", "Béla", 0))
        val d = StudioDocs.loadDeck(id)!!
        assertEquals("https://example.test/a.mp4", d.slides[0].video.src)
        assertTrue(d.slides[0].video.loop)
        assertEquals(900f, d.slides[0].elements[0].x, 0.01f)
        assertEquals(1, d.comments.size)
        assertTrue(StudioDocs.deleteSlideElement(id, 0, "e-1"))
        assertTrue(StudioDocs.loadDeck(id)!!.slides[0].elements.isEmpty())
    }
}
