package hu.treeai.android

import hu.treeai.android.games.Games
import hu.treeai.android.pages.Pages
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.treed.Treed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * TreeD 3D stúdió (0.4.4 / 1.0.13): a közzétett 3D modellek felismerése (kind = "treed")
 * ugyanabban a treeaiPages gyűjteményben, a WebPages és a Játékok listából való kiszűrésük,
 * a típusok (3D Web / 3D modell / 3D nyomtatás), a sorrend, a keresés és a kártya szövegei –
 * hálózat nélkül.
 */
class TreedTest {
    private fun doc(id: String, map: Map<String, Any?>) = FsDoc(id, map)
    private fun treedDoc(id: String, title: String, extra: Map<String, Any?> = emptyMap()) =
        doc(id, mapOf("title" to title, "published" to true, "kind" to "treed", "tdType" to "model", "version" to 2L) + extra)

    @Test fun publishedTreedDocBecomesModelWithAllFields() {
        val m = Treed.fromDoc(
            treedDoc("keramia-vaza-7c1d", "Kerámia váza", mapOf(
                "description" to "3D Modell – forgatható tárgy – TreeAI TreeD", "tdType" to "print",
                "treedId" to "keramia-vaza-7c1d", "triangles" to 12_345L, "emoji" to "🏺",
                "accent" to "#0e3a2c", "accent2" to "#5cffb0", "size" to 240_000L,
                "publishedAt" to 1000L, "updatedAt" to 2000L
            )), ""
        )
        assertNotNull(m)
        val x = m!!
        assertEquals("keramia-vaza-7c1d", x.id)
        assertEquals("Kerámia váza", x.title)
        assertEquals("print", x.tdType)
        assertTrue(x.isPrint)
        assertFalse(x.isWeb)
        assertEquals("🏺", x.emoji)
        assertEquals("#0e3a2c", x.accent)
        assertEquals("#5cffb0", x.accent2)
        assertEquals(12_345, x.triangles)
        assertEquals("https://treeai-app.web.app/pages/keramia-vaza-7c1d", x.url)
        assertEquals("https://treeai-app.web.app/pages/keramia-vaza-7c1d", Treed.viewUrl("keramia-vaza-7c1d"))
        assertEquals(2, x.version)
        assertTrue(x.mine)
        assertEquals("3D nyomtatás", Treed.typeLabel(x.tdType))
        assertEquals("3D Nyomtatás – STL / 3MF", Treed.typeLine(x.tdType))
        assertEquals("12 345", Treed.fmtInt(x.triangles))
        assertTrue(Treed.metaLine(x), Treed.metaLine(x).startsWith("v2 · 234.4 KB · 12 345 háromszög · közzétéve"))
        assertEquals(
            "Kerámia váza (3D nyomtatás)\n3D Modell – forgatható tárgy – TreeAI TreeD\nhttps://treeai-app.web.app/pages/keramia-vaza-7c1d",
            Treed.shareText(x)
        )
    }

    @Test fun allThreeTypesAndDefaultsAreHandled() {
        val web = Treed.fromDoc(treedDoc("naprendszer-1", "Naprendszer", mapOf("tdType" to "web")), "")!!
        assertEquals("web", web.tdType)
        assertTrue(web.isWeb)
        assertFalse(web.isPrint)
        assertEquals("3D Web", Treed.typeLabel(web.tdType))
        assertEquals("3D Web – interaktív oldal", Treed.typeLine(web.tdType))
        assertEquals("🌐", web.emoji)
        assertEquals("#0b2a4d", web.accent)
        assertEquals("#5cd6ff", web.accent2)

        // Ismeretlen vagy hiányzó típus: 3D modell, a modell alapértékeivel.
        val model = Treed.fromDoc(doc("x", mapOf("published" to true, "kind" to "treed", "tdType" to "valami")), "")!!
        assertEquals("model", model.tdType)
        assertEquals("3D modell", Treed.typeLabel(model.tdType))
        assertEquals("3D Modell – forgatható tárgy", Treed.typeLine(model.tdType))
        assertEquals("🧊", model.emoji)
        assertEquals("#1a1050", model.accent)
        assertEquals("#b28bff", model.accent2)
        // Hibás színérték nem kerül a felületre.
        val bad = Treed.fromDoc(doc("y", mapOf("published" to true, "kind" to "treed", "accent" to "red; drop table", "accent2" to "#12")), "")!!
        assertEquals("#1a1050", bad.accent)
        assertEquals("#b28bff", bad.accent2)
        // A 3D nyomtatás alapértékei.
        val pr = Treed.fromDoc(doc("z", mapOf("published" to true, "kind" to "treed", "tdType" to "print")), "")!!
        assertEquals("🖨️", pr.emoji)
        assertEquals("#0e3a2c", pr.accent)
        assertEquals("#5cffb0", pr.accent2)
        assertEquals(0, pr.triangles)
        assertTrue(Treed.metaLine(pr).isEmpty() || !Treed.metaLine(pr).contains("háromszög"))
    }

    @Test fun webPagesGamesAndDraftsAreNotTreedModels() {
        assertNull(Treed.fromDoc(doc("kertinaplo", mapOf("title" to "Kerti napló", "published" to true)), ""))
        assertNull(Treed.fromDoc(doc("urlovok", mapOf("title" to "Űrlövők", "published" to true, "kind" to "game")), ""))
        assertNull(Treed.fromDoc(doc("piszkozat", mapOf("published" to false, "kind" to "treed")), ""))
        assertNull(Treed.fromDoc(doc("", mapOf("published" to true, "kind" to "treed")), ""))
    }

    @Test fun visibleModelsAreSortedOwnFirstThenNewest() {
        val code = "Kert-2026"
        val mine = Pages.ownerHash(code)
        val docs = listOf(
            doc("oldal-1", mapOf("title" to "Oldal", "published" to true, "updatedAt" to 9000L)),
            treedDoc("mas-1", "Idegen modell", mapOf("owner" to "bbbbbbbbbbbbbbbbbbbbbbbb", "updatedAt" to 8000L)),
            treedDoc("sajat-regi", "Régi saját", mapOf("owner" to mine, "updatedAt" to 1000L)),
            treedDoc("sajat-uj", "Új saját", mapOf("owner" to mine, "updatedAt" to 5000L)),
            treedDoc("jeloles-nelkul", "Régi modell", mapOf("updatedAt" to 2000L))
        )
        val vis = Treed.visible(docs, code)
        assertEquals(listOf("sajat-uj", "sajat-regi", "jeloles-nelkul", "mas-1"), vis.map { it.id })
        assertTrue(vis[0].mine && vis[1].mine)
        assertFalse(vis[2].mine)
        assertFalse(vis[3].mine)
    }

    @Test fun eachListSeesOnlyItsOwnKind() {
        val docs = listOf(
            doc("kertinaplo-a3f9", mapOf("title" to "Kerti napló", "published" to true, "updatedAt" to 1000L)),
            doc("urlovok-a3f9", mapOf("title" to "Űrlövők", "published" to true, "kind" to "game", "updatedAt" to 2000L)),
            treedDoc("keramia-vaza", "Kerámia váza", mapOf("updatedAt" to 3000L)),
            treedDoc("kulcstarto", "Kulcstartó névvel", mapOf("tdType" to "print", "updatedAt" to 4000L))
        )
        // A WebPages panel csak az oldalakat látja, a Játékok a játékokat, a TreeD a 3D modelleket.
        assertEquals(listOf("kertinaplo-a3f9"), Pages.visible(docs, "").map { it.id })
        assertEquals(listOf("urlovok-a3f9"), Games.visible(docs, "").map { it.id })
        assertEquals(listOf("kulcstarto", "keramia-vaza"), Treed.visible(docs, "").map { it.id })
        // Ugyanaz a dokumentum a Pages.fromDoc-ban is felismerhető 3D modellként.
        assertTrue(Pages.fromDoc(docs[2], "")!!.isTreed)
        assertEquals(0, Pages.fromDoc(docs[2], "")!!.triangles)
        assertFalse(Pages.fromDoc(docs[0], "")!!.isTreed)
        assertFalse(Pages.fromDoc(docs[1], "")!!.isTreed)
    }

    @Test fun searchIsCaseInsensitiveAcrossTitleTypeAndDescription() {
        val models = listOf(
            treedDoc("a", "Kerámia váza", mapOf("tdType" to "model", "description" to "Finoman ívelt nyak, meleg fény")),
            treedDoc("b", "Kulcstartó névvel", mapOf("tdType" to "print", "description" to "Nyomtatható kulcstartó lyukkal")),
            treedDoc("c", "Naprendszer", mapOf("tdType" to "web", "description" to "A bolygók a Nap körül keringenek"))
        ).map { Treed.fromDoc(it, "")!! }
        assertEquals(models.map { it.id }, Treed.search(models, "").map { it.id })
        assertEquals(models.map { it.id }, Treed.search(models, "   ").map { it.id })
        assertEquals(listOf("a"), Treed.search(models, "VÁZA").map { it.id })
        assertEquals(listOf("b"), Treed.search(models, "nyomtat").map { it.id })
        assertEquals(listOf("c"), Treed.search(models, "3D web").map { it.id })
        assertEquals(listOf("c"), Treed.search(models, "bolygók").map { it.id })
        assertTrue(Treed.search(models, "repülő").isEmpty())
    }

    @Test fun countLineSummarisesTheLibrary() {
        val mine = Pages.ownerHash("Kert-2026")
        val models = listOf(
            Treed.fromDoc(treedDoc("a", "A", mapOf("tdType" to "print")), "Kert-2026")!!,
            Treed.fromDoc(treedDoc("b", "B", mapOf("tdType" to "web", "owner" to "x")), "Kert-2026")!!,
            Treed.fromDoc(treedDoc("c", "C", mapOf("tdType" to "print", "owner" to mine)), "Kert-2026")!!
        )
        assertEquals("0 modell", Treed.countLine(emptyList(), "Kert-2026"))
        assertEquals("3 modell · 1 saját · 2 nyomtatható", Treed.countLine(models, "Kert-2026"))
        // Szinkronkód nélkül nincs „saját” megkülönböztetés.
        assertEquals("2 modell · 1 nyomtatható", Treed.countLine(models.drop(1), ""))
    }

    @Test fun fmtIntGroupsThousands() {
        assertEquals("0", Treed.fmtInt(0))
        assertEquals("999", Treed.fmtInt(999))
        assertEquals("1 000", Treed.fmtInt(1000))
        assertEquals("12 345", Treed.fmtInt(12345))
        assertEquals("1 234 567", Treed.fmtInt(1234567))
        assertEquals("-4 200", Treed.fmtInt(-4200))
    }

    @Test fun argbParsesHexColors() {
        assertEquals(0xFF1A1050L, Treed.argb("#1a1050"))
        assertEquals(0xFF5CFFB0L, Treed.argb("#5CFFB0"))
        assertEquals(0xFFFFFFFFL, Treed.argb("#fff"))
        assertEquals(0xFF112233L, Treed.argb("#11223344"))
        assertEquals(0xFF1A1050L, Treed.argb("nincs"))
        assertEquals(0xFF123456L, Treed.argb("", 0xFF123456L))
    }
}
