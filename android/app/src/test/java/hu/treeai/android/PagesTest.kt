package hu.treeai.android

import hu.treeai.android.pages.Pages
import hu.treeai.android.remote.FsDoc
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * WebPages (1.0.10): a közzétett oldalak szűrése, a tulajdonosjelölő egyezése a laptopos
 * pages.js ownerTag()-jával, a sorrend és a kártya szövegei – hálózat nélkül.
 */
class PagesTest {
    private fun doc(id: String, map: Map<String, Any?>) = FsDoc(id, map)

    @Test fun ownerHashUsesFirst24HexOfSha256() {
        // Ugyanaz a számítás, mint a desktop src/main/pages.js ownerTag(): sha256("treeai-pages|" + kód), első 24 hex.
        val h = Pages.ownerHash("  Kert-2026 ")
        assertEquals(24, h.length)
        assertTrue(h.all { it in "0123456789abcdef" })
        assertEquals(h, Pages.ownerHash("Kert-2026"))
        assertEquals("", Pages.ownerHash(""))
        assertEquals("", Pages.ownerHash("   "))
        assertTrue(h != Pages.ownerHash("Kert-2027"))
    }

    @Test fun onlyPublishedPagesAreVisible() {
        val docs = listOf(
            doc("kertinaplo-a3f9", mapOf("title" to "Kerti napló", "published" to true, "version" to 3L, "size" to 151_000L, "chunks" to 1L, "updatedAt" to 2000L, "publishedAt" to 1900L)),
            doc("piszkozat-1", mapOf("title" to "Piszkozat", "published" to false, "version" to 0L))
        )
        val vis = Pages.visible(docs, "")
        assertEquals(1, vis.size)
        assertEquals("kertinaplo-a3f9", vis[0].id)
        assertEquals("Kerti napló", vis[0].title)
        assertEquals("https://treeai-app.web.app/pages/kertinaplo-a3f9", vis[0].url)
        assertEquals(3, vis[0].version)
        assertTrue(vis[0].mine)
        assertNull(Pages.fromDoc(doc("x", mapOf("published" to false)), ""))
        assertNull(Pages.fromDoc(doc("", mapOf("published" to true)), ""))
    }

    @Test fun missingTitleFallsBackToIdAndMetaLineIsReadable() {
        val p = Pages.fromDoc(doc("oldal-ab12", mapOf("published" to true, "version" to 2L, "size" to 2048L, "publishedAt" to 1000L)), "")!!
        assertEquals("oldal-ab12", p.title)
        val m = Pages.metaLine(p)
        assertTrue(m, m.startsWith("v2 · 2.0 KB · közzétéve"))
        assertEquals("oldal-ab12\nhttps://treeai-app.web.app/pages/oldal-ab12", Pages.shareText(p))
    }

    @Test fun withSyncCodeOwnPagesComeFirstOthersAreMarked() {
        val code = "Kert-2026"
        val mine = Pages.ownerHash(code)
        val docs = listOf(
            doc("mas-oldal", mapOf("title" to "Másé", "published" to true, "version" to 1L, "owner" to "aaaaaaaaaaaaaaaaaaaaaaaa", "updatedAt" to 9000L)),
            doc("sajat-1", mapOf("title" to "Saját", "published" to true, "version" to 2L, "owner" to mine, "updatedAt" to 1000L)),
            doc("sajat-2", mapOf("title" to "Újabb saját", "published" to true, "version" to 1L, "owner" to mine, "updatedAt" to 5000L)),
            doc("jeloles-nelkul", mapOf("title" to "Régi", "published" to true, "version" to 1L, "updatedAt" to 2000L))
        )
        val vis = Pages.visible(docs, code)
        assertEquals(4, vis.size)
        // a sajátok elöl, legutóbb frissített szerint; utána a jelölés nélküli, végül az idegen
        assertEquals(listOf("sajat-2", "sajat-1", "jeloles-nelkul", "mas-oldal"), vis.map { it.id })
        assertTrue(vis[0].mine && vis[1].mine)
        assertFalse(vis[2].mine)   // nincs tulajdonosjelölés -> látható, de nem számít sajátnak
        assertFalse(vis[3].mine)
    }

    @Test fun otherOwnersPagesAreShownButMarkedNotMine() {
        val code = "Kert-2026"
        val docs = listOf(doc("idegen", mapOf("title" to "Idegen", "published" to true, "owner" to "bbbbbbbbbbbbbbbbbbbbbbbb", "updatedAt" to 1L)))
        val vis = Pages.visible(docs, code)
        assertEquals(1, vis.size)
        assertFalse(vis[0].mine)
    }
}
