package hu.treeai.android

import hu.treeai.android.agent.Prompt
import hu.treeai.android.model.KnowledgeFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PromptTest {
    private fun kf(id: String, name: String, text: String, enabled: Boolean = true) =
        KnowledgeFile(id = id, name = name, text = text, size = text.length.toLong(), addedAt = 0L, enabled = enabled)

    @Test fun parsePlanPlainJson() {
        val r = Prompt.parsePlanJson(
            """{"title":"Bevásárlás","steps":[{"title":"Lista","detail":"Összeírom"},{"title":"Kosár","detail":"Kifizetem"}]}"""
        )
        assertNotNull(r)
        assertEquals("Bevásárlás", r!!.first)
        assertEquals(2, r.second.size)
        assertEquals("Lista" to "Összeírom", r.second[0])
        assertEquals("Kosár" to "Kifizetem", r.second[1])
    }

    @Test fun parsePlanFencedAndSurrounded() {
        val r = Prompt.parsePlanJson(
            "Persze, itt a terv:\n```json\n{\"title\":\"Fordítás\",\"steps\":[{\"title\":\"Olvasás\"},{\"title\":\"Fordítás\",\"detail\":\"magyarra\"}]}\n```\nKezdhetem?"
        )
        assertNotNull(r)
        assertEquals("Fordítás", r!!.first)
        assertEquals(2, r.second.size)
        assertEquals("Olvasás" to "", r.second[0])
        assertEquals("Fordítás" to "magyarra", r.second[1])
    }

    @Test fun parsePlanStringSteps() {
        val r = Prompt.parsePlanJson("""{"steps":["Első lépés","Második lépés"]}""")
        assertNotNull(r)
        assertEquals("Terv", r!!.first)   // cím nélkül alapértelmezett
        assertEquals(listOf("Első lépés" to "", "Második lépés" to ""), r.second)
    }

    @Test fun parsePlanInvalid() {
        assertNull(Prompt.parsePlanJson(""))
        assertNull(Prompt.parsePlanJson("nincs itt json"))
        assertNull(Prompt.parsePlanJson("{rossz json"))
        assertNull(Prompt.parsePlanJson("""{"title":"Üres","steps":[]}"""))
        assertNull(Prompt.parsePlanJson("""{"title":"Nincs lépés"}"""))
        assertNull(Prompt.parsePlanJson("""[1,2,3]"""))
    }

    @Test fun selectKnowledgeEmptyQueryReturnsFirstTruncated() {
        val files = listOf(
            kf("1", "a.txt", "A".repeat(1000)),
            kf("2", "b.txt", "B".repeat(1000)),
            kf("3", "kikapcsolt.txt", "A".repeat(1000), enabled = false)
        )
        // csak rövid szavak (3 karakternél rövidebbek) → nincs kulcsszó → az első fájl, levágva
        val out = Prompt.selectKnowledge("mi?", files, 500)
        assertEquals(1, out.size)
        assertEquals("1", out[0].id)
        // a kiválasztott fájl levágva a keretbe
        assertTrue(out[0].text.length <= 500)
    }

    @Test fun selectKnowledgeScoresAndFilters() {
        val files = listOf(
            kf("1", "alma.txt", "Az alma piros. Az alma édes. Alma alma alma."),
            kf("2", "korte.txt", "A körte sárga és lédús."),
            kf("3", "kikapcsolt.txt", "alma alma alma alma", enabled = false),
            kf("4", "ures.txt", "   ")
        )
        val out = Prompt.selectKnowledge("alma", files, 10_000)
        assertEquals(1, out.size)
        assertEquals("1", out[0].id)
        // ha egyetlen szó sem található a fájlokban, nem adunk felesleges kontextust
        assertTrue(Prompt.selectKnowledge("traktor", files, 10_000).isEmpty())
    }

    @Test fun selectKnowledgeRespectsBudget() {
        val files = listOf(
            kf("1", "a.txt", "alma ".repeat(200)),
            kf("2", "b.txt", "alma ".repeat(200)),
            kf("3", "c.txt", "alma ".repeat(200))
        )
        val out = Prompt.selectKnowledge("alma", files, 1500)
        assertTrue("legalább egy fájl kell", out.isNotEmpty())
        assertTrue("a keret ne legyen túllépve", out.sumOf { it.text.length } <= 1500)
        assertTrue("nem fér bele mind a három", out.size < 3)
    }

    @Test fun selectKnowledgeShortWordsIgnored() {
        val files = listOf(kf("1", "a.txt", "kis szavak: az és a"), kf("2", "b.txt", "nagy szavak: banán"))
        // rövid (3 karakternél rövidebb) szavakra nem pontoz, üres találatlista → első fájl
        val out = Prompt.selectKnowledge("az és a", files, 10_000)
        assertEquals(1, out.size)
    }
}
