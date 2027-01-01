package hu.treeai.android
import hu.treeai.android.agent.Memory
import hu.treeai.android.model.MemoryItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
class MemoryExtractTest {
    @Test fun nameIsExtracted() {
        val f = Memory.extractFacts("Szia! A nevem Noel.")
        assertTrue(f.toString(), f.any { it.contains("A felhasználó neve: Noel") })
    }
    @Test fun explicitRememberCommandIsExtracted() {
        val f = Memory.extractFacts("Jegyezd meg, hogy a kedvenc színem a zöld.")
        assertTrue(f.toString(), f.isNotEmpty())
        assertTrue(f.toString(), f.any { it.contains("kedvenc színem a zöld", true) })
    }
    @Test fun likesAndDislikes() {
        val f = Memory.extractFacts("Szeretem a teát. Nem szeretem a répát.")
        assertTrue(f.toString(), f.any { it.contains("szereti", true) && it.contains("teá") })
        assertTrue(f.toString(), f.any { it.contains("nem szereti", true) && it.contains("répá") })
    }
    @Test fun emailIsExtracted() {
        val f = Memory.extractFacts("Az e-mail címem: noel@example.com")
        assertTrue(f.toString(), f.any { it.contains("noel@example.com") })
    }
    @Test fun plainSmallTalkYieldsNothing() {
        assertTrue(Memory.extractFacts("Szia, hogy vagy?").isEmpty())
        assertTrue(Memory.extractFacts("").isEmpty())
    }
    @Test fun duplicatesAreRemovedAndLimitIsEight() {
        val f = Memory.extractFacts("Szeretem a teát. Szeretem a teát!")
        assertEquals(1, f.count { it.contains("szereti", true) })
        val many = (1..12).joinToString(" ") { "Jegyezd meg, hogy tény szám $it." }
        assertTrue(Memory.extractFacts(many).size <= 8)
    }
    @Test fun promptTextContainsGlobalAndOwnWithAutoTag() {
        val items = listOf(
            MemoryItem(id = "m1", text = "A nevem Noel", agentId = "", source = "auto"),
            MemoryItem(id = "m2", text = "Szeretem a teát", agentId = "bit"),
            MemoryItem(id = "m3", text = "Törölt tény", agentId = "", deleted = true),
            MemoryItem(id = "m4", text = "Csak a Byte-nak", agentId = "byte")
        )
        val p = Memory.promptTextFor("bit", items)
        assertTrue(p, p.contains("[m1] A nevem Noel (automatikusan feljegyezve)"))
        assertTrue(p, p.contains("[m2] Szeretem a teát"))
        assertFalse(p, p.contains("m3"))
        assertFalse(p, p.contains("m4"))
    }
    @Test fun promptTextEmptyWhenNoMemory() {
        val p = Memory.promptTextFor("bit", emptyList())
        assertTrue(p, p.startsWith("A memóriád még üres"))
    }
}
