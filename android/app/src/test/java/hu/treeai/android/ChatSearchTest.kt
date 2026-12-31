package hu.treeai.android

import hu.treeai.android.core.ChatSearch
import hu.treeai.android.model.Message
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatSearchTest {
    private fun msg(id: String, role: String, content: String, sender: String = "") =
        Message(id = id, role = role, content = content, senderName = sender)

    private val messages = listOf(
        msg("m1", "user", "Szia, megnéznéd az aktuális időjárást?"),
        msg("m2", "assistant", "Persze! Budapesten most 12 fok van, enyhe széllel."),
        msg("m3", "plan", "Terv: időjárás lekérdezése"),
        msg("m4", "system", "rendszer üzenet"),
        msg("m5", "info", "Modell váltva"),
        msg("m6", "assistant", "Holnap esős lesz, vigyél esernyőt!", sender = "Meteorológus Byte"),
        msg("m7", "user", "Köszönöm szépen!"),
        msg("m8", "assistant", "   ")
    )

    @Test fun foldIgnoresCaseAndAccents() {
        assertEquals("kerdes", ChatSearch.fold("Kérdés"))
        assertEquals("arvizturo", ChatSearch.fold("Árvíztűrő"))
        assertEquals("", ChatSearch.fold(""))
    }

    @Test fun searchFindsAccentInsensitiveMatchesInOrder() {
        val hits = ChatSearch.search(messages, "időjárás")
        // a terv üzenet nem találat, csak a felhasználói kérdés
        assertEquals(listOf("m1"), hits.map { it.msgId })
        assertTrue(hits[0].byText)
        assertEquals(0, hits[0].msgIndex)
        assertEquals("user", hits[0].role)
        // ékezet nélkül is megtalálja
        val hits2 = ChatSearch.search(messages, "IDOJARAS")
        assertEquals(listOf("m1"), hits2.map { it.msgId })
        // kisbetűvel, töredékkel
        assertEquals(listOf("m2"), ChatSearch.search(messages, "fok").map { it.msgId })
        assertEquals(listOf("m6", "m7"), ChatSearch.search(messages, "holnap").map { it.msgId }.let { a -> a + ChatSearch.search(messages, "koszonom").map { it.msgId } })
        assertEquals(listOf("m7"), ChatSearch.search(messages, "KÖSZÖNÖM").map { it.msgId })
    }

    @Test fun searchFindsSenderNameInGroupChat() {
        val hits = ChatSearch.search(messages, "meteorológus")
        assertEquals(listOf("m6"), hits.map { it.msgId })
        assertFalse(hits[0].byText)
        assertEquals("Meteorológus Byte", hits[0].sender)
        assertTrue(hits[0].snippet.contains("Meteorológus Byte"))
    }

    @Test fun planSystemAndInfoAreSkipped() {
        assertTrue(ChatSearch.search(messages, "Terv").isEmpty())
        assertTrue(ChatSearch.search(messages, "rendszer").isEmpty())
        assertTrue(ChatSearch.search(messages, "Modell").isEmpty())
        // üres és csak szóköz kifejezés → nincs találat
        assertTrue(ChatSearch.search(messages, "").isEmpty())
        assertTrue(ChatSearch.search(messages, "   ").isEmpty())
        assertTrue(ChatSearch.search(emptyList(), "bármi").isEmpty())
    }

    @Test fun snippetShowsContextAroundHit() {
        val long = "a".repeat(200) + " KULCSSZÓ " + "b".repeat(200)
        val m = listOf(msg("x", "assistant", long))
        val hit = ChatSearch.search(m, "kulcsszó").single()
        assertTrue(hit.snippet.startsWith("…"))
        assertTrue(hit.snippet.endsWith("…"))
        assertTrue(hit.snippet.contains("KULCSSZÓ"))
        assertTrue(hit.snippet.length < 140)
        // rövid szöveg: nincs levágás
        val short = ChatSearch.search(listOf(msg("s", "user", "rövid szöveg")), "rövid").single()
        assertEquals("rövid szöveg", short.snippet)
    }

    @Test fun stepWrapsAroundAndHandlesEmpty() {
        assertEquals(-1, ChatSearch.step(0, 0, 1))
        assertEquals(-1, ChatSearch.step(0, -1, -1))
        assertEquals(1, ChatSearch.step(3, 0, 1))
        assertEquals(0, ChatSearch.step(3, 2, 1))
        assertEquals(2, ChatSearch.step(3, 0, -1))
        assertEquals(0, ChatSearch.step(3, 1, -1))
        assertEquals(0, ChatSearch.step(1, 0, 1))
        // első keresésnél -1-ről indulunk → a legelső találat
        assertEquals(0, ChatSearch.step(4, -1, 1))
    }
}
