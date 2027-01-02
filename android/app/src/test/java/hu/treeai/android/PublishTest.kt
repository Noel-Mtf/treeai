package hu.treeai.android

import hu.treeai.android.games.Games
import hu.treeai.android.pages.FsSink
import hu.treeai.android.pages.Pages
import hu.treeai.android.pages.PhonePub
import hu.treeai.android.pages.PhonePubItem
import hu.treeai.android.pages.Publish
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

/**
 * Telefonos közzététel (1.0.15): a HTML darabolása UTF-8-ban (surrogate pár nem törik),
 * a treeaiPages dokumentum és darabok írása/törlése (memória-sinkkel, hálózat nélkül),
 * verziószám, publishedAt megőrzés, extra mezők, hibaüzenetek, PhonePub nyilvántartás.
 */
class PublishTest {
    private class FakeSink : FsSink {
        val sets = LinkedHashMap<String, LinkedHashMap<String, Map<String, Any?>>>()
        val deletes = ArrayList<Pair<String, String>>()
        override fun set(path: String, docId: String, fields: Map<String, Any?>) {
            sets.getOrPut(path) { LinkedHashMap() }[docId] = fields
        }
        override fun delete(path: String, docId: String) {
            deletes.add(path to docId)
            sets[path]?.remove(docId)
        }
        fun doc(path: String, id: String): Map<String, Any?>? = sets[path]?.get(id)
        fun ids(path: String): List<String> = sets[path]?.keys?.toList() ?: emptyList()
    }

    /* ------------------------------ darabolás ------------------------------ */

    @Test fun chunkTextSplitsByUtf8BytesAndKeepsSurrogatePairs() {
        val s = "a".repeat(10) + "é".repeat(5) + "😀".repeat(3) + "ő".repeat(4)
        val chunks = Publish.chunkText(s, 4)
        assertTrue(chunks.size > 1)
        assertEquals(s, Publish.joinChunks(chunks))
        for (c in chunks) {
            assertTrue("Túl nagy darab: ${Publish.byteSize(c)}", Publish.byteSize(c) <= 4)
            assertTrue("Üres darab", c.isNotEmpty())
            // Egy surrogate pár nem szakadhat el: nem végződhet magányos felső párral, és nem kezdődhet magányos alsóval.
            assertFalse(c.last().isHighSurrogate())
            assertFalse(c.first().isLowSurrogate())
        }
        // Minden darab érvényes UTF-8-ként visszaolvasható (nincs csonka karakter).
        for (c in chunks) assertEquals(c, String(c.toByteArray(Charsets.UTF_8), Charsets.UTF_8))
        // Üres szöveg: egy üres darab; a join ugyanaz.
        assertEquals(listOf(""), Publish.chunkText("", 100))
        assertEquals("", Publish.joinChunks(Publish.chunkText("", 100)))
        // Egyetlen, a limitnél nagyobb karakter is átmegy (nem ragad be).
        val big = Publish.chunkText("😀", 2)
        assertEquals(listOf("😀"), big)
        // Alapértelmezett darabméret: egy 650 000 karakternél hosszabb szöveg két darab.
        val long = "x".repeat(Publish.CHUNK_BYTES + 5)
        val two = Publish.chunkText(long)
        assertEquals(2, two.size)
        assertEquals(long, Publish.joinChunks(two))
    }

    /* ------------------------------ azonosítók, HTML ------------------------------ */

    @Test fun slugNewIdLooksLikeHtml() {
        assertEquals("kerti-naplo", Publish.slug("Kerti napló"))
        assertEquals("arvizturo-tukorfurogep", Publish.slug("Árvíztűrő tükörfúrógép"))
        assertEquals("oldal", Publish.slug("   "))
        assertEquals("jatek", Publish.slug("!!!", "jatek"))
        assertTrue(Publish.slug("a".repeat(100)).length <= 40)
        val id = Publish.newId("Kerti napló", Random(3))
        assertTrue(id, Regex("^kerti-naplo-[0-9a-f]{4}$").matches(id))
        assertEquals(id, Publish.newId("Kerti napló", Random(3)))
        assertTrue(id != Publish.newId("Kerti napló", Random(4)))
        assertTrue(Publish.newId("   ", Random(1)).startsWith("oldal-"))

        assertTrue(Publish.looksLikeHtml("<!doctype html><html><body>Hello</body></html>"))
        assertTrue(Publish.looksLikeHtml("  <div id='app'>x</div>"))
        assertTrue(Publish.looksLikeHtml("<canvas id=c></canvas>"))
        assertTrue(Publish.looksLikeHtml("...<script>alert(1)</script>"))
        assertFalse(Publish.looksLikeHtml("Ez csak egy sima szöveg."))
        assertFalse(Publish.looksLikeHtml(""))
        assertFalse(Publish.looksLikeHtml("print('hello')"))
        // Csak az első 6000 karaktert nézi: a végén lévő tag nem számít.
        assertFalse(Publish.looksLikeHtml("x".repeat(7000) + "<html>"))
    }

    @Test fun sha24AndByteSize() {
        assertEquals(24, Publish.sha24("<html></html>").length)
        assertTrue(Publish.sha24("<html></html>").all { it in "0123456789abcdef" })
        assertEquals(Publish.sha24("<html></html>"), Publish.sha24("<html></html>"))
        assertTrue(Publish.sha24("<html></html>") != Publish.sha24("<html> </html>"))
        assertEquals(1L, Publish.byteSize("a"))
        assertEquals(2L, Publish.byteSize("é"))
        assertEquals(4L, Publish.byteSize("😀"))
        assertEquals(0L, Publish.byteSize(""))
    }

    /* ------------------------------ dokumentum mezők ------------------------------ */

    @Test fun remoteFieldsExtraFirstThenCoreOverrides() {
        val f = Publish.remoteFields(
            id = "kertinaplo-a3f9", title = "Kerti napló", description = "Leírás", published = true,
            version = 3, chunks = 2, size = 1234L, sha = "abc", uid = "uid1", owner = "owner1",
            updatedAt = 2000L, publishedAt = 1500L,
            extra = mapOf("kind" to "app", "appId" to "kertinaplo", "title" to "rossz cím", "url" to "https://rossz", "nincs" to null)
        )
        assertEquals("app", f["kind"])
        assertEquals("kertinaplo", f["appId"])
        assertEquals("Kerti napló", f["title"])
        assertEquals("https://treeai-app.web.app/pages/kertinaplo-a3f9", f["url"])
        assertEquals("kertinaplo-a3f9", f["id"])
        assertEquals("Leírás", f["description"])
        assertEquals(true, f["published"])
        assertEquals(3, f["version"])
        assertEquals(2, f["chunks"])
        assertEquals(1234L, f["size"])
        assertEquals("abc", f["sha"])
        assertEquals("uid1", f["uid"])
        assertEquals("owner1", f["owner"])
        assertEquals(2000L, f["updatedAt"])
        assertEquals(1500L, f["publishedAt"])
        assertFalse(f.containsKey("nincs"))
    }

    /* ------------------------------ publish / unpublish / remove ------------------------------ */

    @Test fun publishWritesChunksThenMetaDoc() {
        val sink = FakeSink()
        val html = "<!doctype html><html><body>" + "x".repeat(Publish.CHUNK_BYTES + 10) + "</body></html>"
        val r = Publish.publish(
            sink = sink, id = "kertinaplo-a3f9", title = "  Kerti napló  ", description = "Leírás",
            html = html, extra = mapOf("kind" to "app", "appId" to "kertinaplo", "screens" to 3),
            owner = "owner1", uid = "uid1", now = 5000L
        )
        assertEquals("kertinaplo-a3f9", r.id)
        assertEquals("https://treeai-app.web.app/pages/kertinaplo-a3f9", r.url)
        assertEquals(1, r.version)
        assertEquals(2, r.chunks)
        assertEquals(Publish.byteSize(html), r.size)
        assertEquals(Publish.sha24(html), r.sha)

        val chunkPath = "treeaiPages/kertinaplo-a3f9/chunks"
        assertEquals(listOf("0", "1"), sink.ids(chunkPath))
        val c0 = sink.doc(chunkPath, "0")!!
        val c1 = sink.doc(chunkPath, "1")!!
        assertEquals(0, c0["i"]); assertEquals("kertinaplo-a3f9", c0["page"])
        assertEquals(1, c1["i"]); assertEquals("kertinaplo-a3f9", c1["page"])
        assertEquals(html, (c0["data"] as String) + (c1["data"] as String))
        assertTrue(Publish.byteSize(c0["data"] as String) <= Publish.CHUNK_BYTES)
        assertTrue(Publish.byteSize(c1["data"] as String) <= Publish.CHUNK_BYTES)

        val meta = sink.doc("treeaiPages", "kertinaplo-a3f9")!!
        assertEquals("Kerti napló", meta["title"])
        assertEquals("Leírás", meta["description"])
        assertEquals(true, meta["published"])
        assertEquals(1, meta["version"])
        assertEquals(2, meta["chunks"])
        assertEquals(Publish.sha24(html), meta["sha"])
        assertEquals("https://treeai-app.web.app/pages/kertinaplo-a3f9", meta["url"])
        assertEquals("app", meta["kind"])
        assertEquals("kertinaplo", meta["appId"])
        assertEquals(3, meta["screens"])
        assertEquals(5000L, meta["updatedAt"])
        assertEquals(5000L, meta["publishedAt"])
        assertEquals("owner1", meta["owner"])
        assertEquals("uid1", meta["uid"])
        // A leíró dokumentum a darabok UTÁN íródik (így nem látszik félkész oldal).
        assertEquals(listOf(chunkPath, "treeaiPages"), sink.sets.keys.toList())
    }

    @Test fun republishIncrementsVersionKeepsPublishedAtAndDeletesExtraChunks() {
        val sink = FakeSink()
        val html = "<!doctype html><html><body>új, rövid változat</body></html>"
        val r = Publish.publish(
            sink = sink, id = "oldal-1", title = "Oldal", description = "", html = html,
            prevVersion = 2, prevChunks = 4, prevPublishedAt = 4000L, owner = "o", uid = "u", now = 9000L
        )
        assertEquals(3, r.version)
        assertEquals(1, r.chunks)
        val meta = sink.doc("treeaiPages", "oldal-1")!!
        assertEquals(3, meta["version"])
        assertEquals(1, meta["chunks"])
        assertEquals(4000L, meta["publishedAt"])
        assertEquals(9000L, meta["updatedAt"])
        // A már nem kellő régi darabok törlődtek (1, 2, 3), a 0 az új tartalommal maradt.
        val chunkPath = "treeaiPages/oldal-1/chunks"
        assertEquals(listOf("0"), sink.ids(chunkPath))
        assertEquals(setOf("1" to chunkPath, "2" to chunkPath, "3" to chunkPath).map { it.second to it.first }.toSet(), sink.deletes.toSet())
        assertEquals(html, sink.doc(chunkPath, "0")!!["data"])
    }

    @Test fun publishWithoutPreviousPublishedAtSetsItAndValidatesInput() {
        val sink = FakeSink()
        val r = Publish.publish(sink, "x-1", "X", "", "<html><body>x</body></html>", now = 777L)
        assertEquals(777L, sink.doc("treeaiPages", "x-1")!!["publishedAt"])
        assertEquals(1, r.version)
        // Üres azonosító / üres tartalom: kivétel, és semmi sem íródik ki.
        val before = sink.sets.keys.toList()
        var threw = false
        try { Publish.publish(sink, "  ", "X", "", "<html></html>") } catch (e: IllegalArgumentException) { threw = true }
        assertTrue(threw)
        threw = false
        try { Publish.publish(sink, "y-1", "Y", "", "   ") } catch (e: IllegalArgumentException) { threw = true }
        assertTrue(threw)
        assertEquals(before, sink.sets.keys.toList())
        assertNull(sink.doc("treeaiPages", "y-1"))
    }

    @Test fun unpublishDeletesChunksAndKeepsExtraFields() {
        val sink = FakeSink()
        val html = "<!doctype html><html><body>játék</body></html>"
        Publish.publish(
            sink, "kigyó-1", "Neon kígyó", "Leírás", html,
            extra = mapOf("kind" to "game", "genre" to "Ügyességi", "mode" to "2d", "emoji" to "🐍", "accent" to "#0b1d4d", "accent2" to "#7ff0ff", "gameId" to "kigyó-1"),
            prevVersion = 0, owner = "o", uid = "u", now = 1000L
        )
        Publish.unpublish(
            sink = sink, id = "kigyó-1", title = "Neon kígyó", description = "Leírás", prevVersion = 1, prevSize = Publish.byteSize(html),
            prevSha = Publish.sha24(html), prevChunks = 1, prevPublishedAt = 1000L,
            extra = mapOf("kind" to "game", "genre" to "Ügyességi", "mode" to "2d", "emoji" to "🐍", "accent" to "#0b1d4d", "accent2" to "#7ff0ff", "gameId" to "kigyó-1"),
            owner = "o", uid = "u", now = 3000L
        )
        assertTrue(sink.ids("treeaiPages/kigyó-1/chunks").isEmpty())
        assertTrue(sink.deletes.contains("treeaiPages/kigyó-1/chunks" to "0"))
        val meta = sink.doc("treeaiPages", "kigyó-1")!!
        assertEquals(false, meta["published"])
        assertEquals(0, meta["chunks"])
        assertEquals("game", meta["kind"])
        assertEquals("Ügyességi", meta["genre"])
        assertEquals("🐍", meta["emoji"])
        assertEquals("https://treeai-app.web.app/pages/kigyó-1", meta["url"])
        assertEquals(3000L, meta["updatedAt"])
        assertEquals(1000L, meta["publishedAt"])
    }

    @Test fun removeDeletesChunksAndDocument() {
        val sink = FakeSink()
        Publish.publish(sink, "oldal-2", "Oldal", "", "<html><body>x</body></html>", prevChunks = 2)
        Publish.remove(sink, "oldal-2", prevChunks = 3)
        assertNull(sink.doc("treeaiPages", "oldal-2"))
        assertTrue(sink.ids("treeaiPages/oldal-2/chunks").isEmpty())
        for (i in 0..2) assertTrue(sink.deletes.contains("treeaiPages/oldal-2/chunks" to i.toString()))
    }

    @Test fun friendlyErrorTranslatesCommonFailures() {
        assertTrue(Publish.friendlyError(RuntimeException("HTTP 403 PERMISSION_DENIED")).contains("Firestore-szabályok"))
        assertTrue(Publish.friendlyError(RuntimeException("permission denied")).contains("Firestore-szabályok"))
        assertTrue(Publish.friendlyError(RuntimeException("Unable to resolve host \"firestore.googleapis.com\"")).contains("internetkapcsolat"))
        assertTrue(Publish.friendlyError(RuntimeException("Failed to connect to /10.0.2.2")).contains("internetkapcsolat"))
        assertTrue(Publish.friendlyError(RuntimeException("Anonim bejelentkezés sikertelen")).contains("névtelen Firebase-bejelentkezés"))
        assertEquals("valami más hiba", Publish.friendlyError(RuntimeException("valami más hiba")))
        assertEquals("IllegalStateException", Publish.friendlyError(IllegalStateException()))
    }

    /* ------------------------------ PhonePub nyilvántartás ------------------------------ */

    private fun appItem(id: String, title: String, updatedAt: Long, published: Boolean = false) = PhonePubItem(
        id = id, kind = "app", title = title, description = "Leírás", emoji = "💧", accent = "#0891b2",
        screens = 3, published = published, version = if (published) 2 else 0, chunks = if (published) 1 else 0,
        size = 1200L, url = if (published) Pages.publicUrl(id) else "", publishedAt = if (published) 1000L else 0L, updatedAt = updatedAt
    )

    @Test fun encodeDecodeRoundTripAndListHelpers() {
        val list = listOf(
            appItem("a-1", "Első", 1000L, true),
            PhonePubItem(id = "g-1", kind = "game", title = "Neon kígyó", genre = "Ügyességi", mode = "2d", updatedAt = 2000L),
            PhonePubItem(id = "p-1", kind = "page", title = "Kertinapló", description = "Napló", updatedAt = 3000L, published = true, version = 4, url = Pages.publicUrl("p-1"))
        )
        val text = PhonePub.encode(list)
        val back = PhonePub.decode(text)
        assertEquals(3, back.size)
        assertEquals(list, back)
        assertEquals(back, PhonePub.decode(text))
        assertEquals(emptyList<PhonePubItem>(), PhonePub.decode(""))
        assertEquals(emptyList<PhonePubItem>(), PhonePub.decode("nem json"))

        // upsert: ugyanaz az id felülírja, nem duplikál.
        val updated = PhonePub.upsertList(back, appItem("a-1", "Első (új)", 5000L, true))
        assertEquals(3, updated.size)
        assertEquals("Első (új)", updated.first { it.id == "a-1" }.title)
        assertEquals(2, PhonePub.removeList(updated, "a-1").size)
        assertEquals(3, PhonePub.removeList(updated, "nincs").size)

        // byKind: csak az adott fajta, legutóbb frissített elöl.
        assertEquals(listOf("a-1"), PhonePub.byKind(updated, "app").map { it.id })
        assertEquals(listOf("g-1"), PhonePub.byKind(updated, "game").map { it.id })
        assertEquals(listOf("p-1"), PhonePub.byKind(updated, "page").map { it.id })
        val apps = listOf(appItem("regi", "Régi", 1000L), appItem("uj", "Új", 9000L), appItem("kozep", "Közép", 5000L))
        assertEquals(listOf("uj", "kozep", "regi"), PhonePub.byKind(apps, "app").map { it.id })
        assertEquals(emptyList<PhonePubItem>(), PhonePub.byKind(apps, "game"))

        // find: pontos id, pontos cím, majd részlet, kis/nagybetűtől függetlenül.
        assertEquals("a-1", PhonePub.find(updated, "a-1")!!.id)
        assertEquals("a-1", PhonePub.find(updated, "ELSŐ (ÚJ)")!!.id)
        assertEquals("p-1", PhonePub.find(updated, "kertinapló")!!.id)
        assertEquals("p-1", PhonePub.find(updated, "Kertinapló oldal")!!.id)
        assertNull(PhonePub.find(updated, "nincs ilyen"))
        assertNull(PhonePub.find(updated, "   "))
        assertNull(PhonePub.find(emptyList(), "a-1"))
    }

    @Test fun extraFieldsPerKind() {
        val game = PhonePubItem(id = "kigyó-1", kind = "game", title = "Neon kígyó", genre = "", mode = "3d", emoji = "", accent = "", accent2 = "").extraFields()
        assertEquals("game", game["kind"])
        assertEquals("Játék", game["genre"])
        assertEquals("3d", game["mode"])
        assertEquals("🧊", game["emoji"])
        assertEquals(Games.DEFAULT_ACCENT, game["accent"])
        assertEquals(Games.DEFAULT_ACCENT2, game["accent2"])
        assertEquals("kigyó-1", game["gameId"])
        val game2d = PhonePubItem(id = "k-2", kind = "game", title = "K", genre = "Akció", mode = "valami", emoji = "🐍", accent = "#111111", accent2 = "#222222").extraFields()
        assertEquals("2d", game2d["mode"])
        assertEquals("Akció", game2d["genre"])
        assertEquals("🐍", game2d["emoji"])
        assertEquals("#111111", game2d["accent"])
        assertEquals("#222222", game2d["accent2"])

        val app = PhonePubItem(id = "szokas-1", kind = "app", title = "", emoji = "", accent = "", screens = 3).extraFields()
        assertEquals("app", app["kind"])
        assertEquals("szokas-1", app["appId"])
        assertEquals("szokas-1", app["appName"])
        assertEquals("📱", app["emoji"])
        assertEquals("#2563eb", app["accent"])
        assertEquals(3, app["screens"])
        val app2 = PhonePubItem(id = "a-2", kind = "app", title = "Víznapló", emoji = "💧", accent = "#0891b2", screens = 2).extraFields()
        assertEquals("Víznapló", app2["appName"])
        assertEquals("💧", app2["emoji"])
        assertEquals("#0891b2", app2["accent"])

        assertTrue(PhonePubItem(id = "p-1", kind = "page", title = "Oldal").extraFields().isEmpty())
        assertEquals("Weboldal", PhonePubItem(id = "p", kind = "page").kindLabel())
        assertEquals("Játék", PhonePubItem(id = "g", kind = "game").kindLabel())
        assertEquals("TreeApp", PhonePubItem(id = "a", kind = "app").kindLabel())
        assertEquals("Weboldal", PhonePubItem(id = "x", kind = "más").kindLabel())
    }

    @Test fun statusLineShowsPublishedOrDraft() {
        val pub = PhonePubItem(id = "a", kind = "app", published = true, version = 2, size = 1200L, publishedAt = System.currentTimeMillis() - 120_000L)
        val line = pub.statusLine()
        assertTrue(line, line.startsWith("v2 · 1.2 KB · közzétéve"))
        val draft = PhonePubItem(id = "b", kind = "app", published = false, size = 500L)
        assertEquals("piszkozat – még nincs közzétéve · 500 B", draft.statusLine())
        val empty = PhonePubItem(id = "c", kind = "page", published = false)
        assertEquals("piszkozat – még nincs közzétéve", empty.statusLine())
    }

    @Test fun publishWithAndUnpublishWithThroughFakeSink() {
        val sink = FakeSink()
        val html = "<!doctype html><html><body>" + "y".repeat(2000) + "</body></html>"
        val item = PhonePubItem(
            id = "szokas-9f9f", kind = "app", title = "Szokáskövető", description = "Napi szokások", emoji = "💧",
            accent = "#0891b2", screens = 3, size = Publish.byteSize(html), updatedAt = 100L
        )
        val out = PhonePub.publishWith(sink, item, html, syncCode = "Kert-2026", uid = "uid-1", now = 2000L)
        assertTrue(out.published)
        assertEquals(1, out.version)
        assertEquals(1, out.chunks)
        assertEquals(Pages.publicUrl("szokas-9f9f"), out.url)
        assertEquals(2000L, out.updatedAt)
        assertEquals(2000L, out.publishedAt)
        assertEquals(Publish.sha24(html), out.sha)
        val meta = sink.doc("treeaiPages", "szokas-9f9f")!!
        assertEquals("app", meta["kind"])
        assertEquals("szokas-9f9f", meta["appId"])
        assertEquals("Szokáskövető", meta["appName"])
        assertEquals(3, meta["screens"])
        assertEquals("💧", meta["emoji"])
        assertEquals("#0891b2", meta["accent"])
        assertEquals("uid-1", meta["uid"])
        assertEquals(Pages.ownerHash("Kert-2026"), meta["owner"])
        assertEquals(true, meta["published"])
        assertEquals(html, sink.doc("treeaiPages/szokas-9f9f/chunks", "0")!!["data"])

        // Újraközzététel: 2. verzió, a publishedAt megmarad.
        val again = PhonePub.publishWith(sink, out, html + " ", syncCode = "Kert-2026", uid = "uid-1", now = 5000L)
        assertEquals(2, again.version)
        assertEquals(2000L, again.publishedAt)
        assertEquals(5000L, again.updatedAt)
        assertEquals(2, sink.doc("treeaiPages", "szokas-9f9f")!!["version"])

        // Visszavonás: a darabok törlődnek, a jelölések megmaradnak, a helyi elem published = false.
        val off = PhonePub.unpublishWith(sink, again, syncCode = "Kert-2026", uid = "uid-1", now = 7000L)
        assertFalse(off.published)
        assertEquals(0, off.chunks)
        assertEquals(7000L, off.updatedAt)
        assertEquals(2, off.version)
        val meta2 = sink.doc("treeaiPages", "szokas-9f9f")!!
        assertEquals(false, meta2["published"])
        assertEquals(0, meta2["chunks"])
        assertEquals("app", meta2["kind"])
        assertEquals("Szokáskövető", meta2["appName"])
        assertTrue(sink.ids("treeaiPages/szokas-9f9f/chunks").isEmpty())

        // Törlés: a dokumentum és a darabok is mennek.
        PhonePub.deleteWith(sink, off)
        assertNull(sink.doc("treeaiPages", "szokas-9f9f"))
        assertNotNull(sink)
    }
}
