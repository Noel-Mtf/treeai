package hu.treeai.android

import hu.treeai.android.core.Cards
import hu.treeai.android.core.SearchHit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 1.0.18 – a keresőtalálat-kártya (ugyanaz az alak, mint a laptopos 0.4.9 kártyája). */
class SearchCardTest {
    @Test fun cardRoundTripKeepsHitsAndHosts() {
        val hits = listOf(
            SearchHit(title = "  Időjárás\n Budapest  ", url = "https://www.idokep.hu/budapest", snippet = "Ma napos\nidő várható", source = "DuckDuckGo"),
            SearchHit(title = "", url = "https://example.com/oldal", snippet = "")
        )
        val json = Cards.searchCard("időjárás budapest", hits, provider = "DuckDuckGo")
        assertEquals("search", Cards.typeOf(json))
        val c = Cards.parseSearch(json)
        assertNotNull(c)
        assertEquals("időjárás budapest", c!!.query)
        assertEquals("DuckDuckGo", c.provider)
        assertEquals(2, c.hits.size)
        assertEquals("Időjárás Budapest", c.hits[0].title)
        assertEquals("idokep.hu", c.hits[0].host)
        assertEquals("Ma napos idő várható", c.hits[0].snippet)
        assertEquals("DuckDuckGo", c.hits[0].source)
        // cím nélkül az URL a cím
        assertEquals("https://example.com/oldal", c.hits[1].title)
        assertEquals("example.com", c.hits[1].host)
    }

    @Test fun cardLimitsToEightHits() {
        val hits = (1..12).map { SearchHit(title = "T$it", url = "https://e$it.hu") }
        val c = Cards.parseSearch(Cards.searchCard("sok", hits, provider = "DuckDuckGo"))
        assertNotNull(c)
        assertEquals(8, c!!.hits.size)
        assertEquals("T8", c.hits[7].title)
    }

    @Test fun hostExtraction() {
        assertEquals("treeai-app.web.app", Cards.searchHost("https://www.TreeAI-app.web.app/pages/x"))
        assertEquals("idokep.hu", Cards.searchHost("https://idokep.hu"))
        assertEquals("", Cards.searchHost("nem-url"))
        assertEquals("example.com", Cards.searchHost("http://example.com:8080/a"))
    }

    @Test fun invalidSearchJsonIsRejected() {
        assertNull(Cards.parseSearch("nem json"))
        assertNull(Cards.parseSearch("{\"type\":\"search\"}"))
        assertNull(Cards.parseSearch("{\"type\":\"search\",\"results\":[]}"))
        assertEquals("", Cards.typeOf("nem json"))
        assertEquals("search", Cards.typeOf("{\"type\":\"search\",\"query\":\"a\",\"results\":[{\"title\":\"x\",\"url\":\"https://x.hu\"}]}"))
        assertTrue(Cards.searchCard("q", emptyList()).contains("\"results\":[]"))
    }
}
