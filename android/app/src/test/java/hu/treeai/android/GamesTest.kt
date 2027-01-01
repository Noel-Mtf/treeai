package hu.treeai.android
import hu.treeai.android.games.Games
import hu.treeai.android.pages.Pages
import hu.treeai.android.remote.FsDoc
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
/**
 * Játékok stúdió (0.4.3 / 1.0.12): a közzétett játékok felismerése (kind = "game") ugyanabban
 * a treeaiPages gyűjteményben, a WebPages listából való kiszűrésük, a sorrend, a keresés és a
 * kártya szövegei – hálózat nélkül.
 */
class GamesTest {
    private fun doc(id: String, map: Map<String, Any?>) = FsDoc(id, map)
    private fun gameDoc(id: String, title: String, extra: Map<String, Any?> = emptyMap()) =
        doc(id, mapOf("title" to title, "published" to true, "kind" to "game", "version" to 2L) + extra)

    @Test fun publishedGameDocBecomesGameWithAllFields() {
        val g = Games.fromDoc(
            gameDoc("urlovok-a3f9", "Űrlövők", mapOf(
                "description" to "Űrhajós lövöldözős játék", "genre" to "Akció · Űr", "mode" to "2d",
                "emoji" to "🚀", "accent" to "#0b1d4d", "accent2" to "#38d6ff", "gameId" to "urlovok",
                "size" to 80_000L, "publishedAt" to 1000L, "updatedAt" to 2000L
            )), ""
        )
        assertNotNull(g)
        val x = g!!
        assertEquals("urlovok-a3f9", x.id)
        assertEquals("Űrlövők", x.title)
        assertEquals("Akció · Űr", x.genre)
        assertEquals("2d", x.mode)
        assertFalse(x.is3d)
        assertEquals("🚀", x.emoji)
        assertEquals("#0b1d4d", x.accent)
        assertEquals("#38d6ff", x.accent2)
        assertEquals("https://treeai-app.web.app/pages/urlovok-a3f9", x.url)
        assertEquals("https://treeai-app.web.app/pages/urlovok-a3f9", Games.playUrl("urlovok-a3f9"))
        assertEquals(2, x.version)
        assertTrue(x.mine)
        assertEquals("2D · HTML5", Games.modeBadge(x))
        assertTrue(Games.metaLine(x), Games.metaLine(x).startsWith("v2 · 78.1 KB · közzétéve"))
        assertEquals("Űrlövők (Akció · Űr)\nŰrhajós lövöldözős játék\nhttps://treeai-app.web.app/pages/urlovok-a3f9", Games.shareText(x))
    }

    @Test fun threeDGameGetsThreeJsBadgeAndDefaults() {
        // Hiányzó mezők: a műfaj „Játék”, az emoji a mód szerinti alap, a színek az alap színek.
        val g = Games.fromDoc(doc("kristaly-3d", mapOf("published" to true, "kind" to "game", "mode" to "3d", "title" to "Kristályvadász")), "")!!
        assertTrue(g.is3d)
        assertEquals("3D · Three.js", Games.modeBadge(g))
        assertEquals("Játék", g.genre)
        assertEquals("🧊", g.emoji)
        assertEquals(Games.DEFAULT_ACCENT, g.accent)
        assertEquals(Games.DEFAULT_ACCENT2, g.accent2)
        // Hibás színérték nem kerül a felületre.
        val bad = Games.fromDoc(doc("x", mapOf("published" to true, "kind" to "game", "accent" to "red; drop table", "accent2" to "#12")), "")!!
        assertEquals(Games.DEFAULT_ACCENT, bad.accent)
        assertEquals(Games.DEFAULT_ACCENT2, bad.accent2)
        assertEquals("🎮", Games.fromDoc(doc("y", mapOf("published" to true, "kind" to "game")), "")!!.emoji)
    }

    @Test fun webPagesAndDraftsAreNotGames() {
        assertNull(Games.fromDoc(doc("kertinaplo", mapOf("title" to "Kerti napló", "published" to true)), ""))
        assertNull(Games.fromDoc(doc("piszkozat", mapOf("published" to false, "kind" to "game")), ""))
        assertNull(Games.fromDoc(doc("", mapOf("published" to true, "kind" to "game")), ""))
    }

    @Test fun visibleGamesAreSortedOwnFirstThenNewest() {
        val code = "Kert-2026"
        val mine = Pages.ownerHash(code)
        val docs = listOf(
            doc("oldal-1", mapOf("title" to "Oldal", "published" to true, "updatedAt" to 9000L)),
            gameDoc("mas-1", "Idegen játék", mapOf("owner" to "bbbbbbbbbbbbbbbbbbbbbbbb", "updatedAt" to 8000L)),
            gameDoc("sajat-regi", "Régi saját", mapOf("owner" to mine, "updatedAt" to 1000L)),
            gameDoc("sajat-uj", "Új saját", mapOf("owner" to mine, "updatedAt" to 5000L)),
            gameDoc("jeloles-nelkul", "Régi játék", mapOf("updatedAt" to 2000L))
        )
        val vis = Games.visible(docs, code)
        assertEquals(listOf("sajat-uj", "sajat-regi", "jeloles-nelkul", "mas-1"), vis.map { it.id })
        assertTrue(vis[0].mine && vis[1].mine)
        assertFalse(vis[2].mine)
        assertFalse(vis[3].mine)
    }

    @Test fun webPagesListDoesNotShowGamesButGamesListShowsThem() {
        val docs = listOf(
            doc("kertinaplo-a3f9", mapOf("title" to "Kerti napló", "published" to true, "updatedAt" to 1000L)),
            gameDoc("urlovok-a3f9", "Űrlövők", mapOf("updatedAt" to 2000L)),
            gameDoc("neon-golyo", "Neon golyó", mapOf("mode" to "3d", "updatedAt" to 3000L))
        )
        // A WebPages panel csak az oldalakat látja, a Játékok panel csak a játékokat.
        assertEquals(listOf("kertinaplo-a3f9"), Pages.visible(docs, "").map { it.id })
        assertEquals(listOf("neon-golyo", "urlovok-a3f9"), Games.visible(docs, "").map { it.id })
        // Ugyanaz a dokumentum a Pages.fromDoc-ban is felismerhető játékként.
        assertTrue(Pages.fromDoc(docs[1], "")!!.isGame)
        assertFalse(Pages.fromDoc(docs[0], "")!!.isGame)
    }

    @Test fun searchIsCaseInsensitiveAcrossTitleGenreAndDescription() {
        val games = listOf(
            gameDoc("a", "Neon kígyó", mapOf("genre" to "Kígyó · Neon", "description" to "Növekvő kígyó fényhatásokkal")),
            gameDoc("b", "Kristályvadász 3D", mapOf("genre" to "3D gyűjtögető · Three.js", "mode" to "3d", "description" to "Kristályok gyűjtése")),
            gameDoc("c", "Végtelen futós", mapOf("genre" to "Futós · Végtelen", "description" to "Városi száguldás"))
        ).map { Games.fromDoc(it, "")!! }
        assertEquals(games.map { it.id }, Games.search(games, "").map { it.id })
        assertEquals(games.map { it.id }, Games.search(games, "   ").map { it.id })
        assertEquals(listOf("a"), Games.search(games, "KÍGYÓ").map { it.id })
        assertEquals(listOf("b"), Games.search(games, "three.js").map { it.id })
        assertEquals(listOf("c"), Games.search(games, "száguld").map { it.id })
        assertTrue(Games.search(games, "koboldfa").isEmpty())
    }

    @Test fun countLineSummarisesTheLibrary() {
        val mine = Pages.ownerHash("Kert-2026")
        val games = listOf(
            Games.fromDoc(gameDoc("a", "A", mapOf("mode" to "3d")), "Kert-2026")!!,
            Games.fromDoc(gameDoc("b", "B", mapOf("mode" to "2d", "owner" to "x")), "Kert-2026")!!,
            Games.fromDoc(gameDoc("c", "C", mapOf("mode" to "3d", "owner" to mine)), "Kert-2026")!!
        )
        assertEquals("0 játék", Games.countLine(emptyList(), "Kert-2026"))
        assertEquals("3 játék · 1 saját · 2 3D", Games.countLine(games, "Kert-2026"))
        // Szinkronkód nélkül nincs „saját” megkülönböztetés.
        assertEquals("2 játék · 1 3D", Games.countLine(games.drop(1), ""))
    }

    @Test fun argbParsesHexColors() {
        assertEquals(0xFF0B1D4DL, Games.argb("#0b1d4d"))
        assertEquals(0xFF38D6FFL, Games.argb("#38D6FF"))
        assertEquals(0xFFFFFFFFL, Games.argb("#fff"))
        assertEquals(0xFF112233L, Games.argb("#11223344"))
        assertEquals(0xFF0B1D4DL, Games.argb("nincs"))
        assertEquals(0xFF123456L, Games.argb("", 0xFF123456L))
    }
}
