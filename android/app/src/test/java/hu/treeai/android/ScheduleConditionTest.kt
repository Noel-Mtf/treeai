package hu.treeai.android
import hu.treeai.android.model.ScheduleItem
import hu.treeai.android.schedule.ScheduleCondition
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
class ScheduleConditionTest {
    private fun item(condition: String, text: String = "", lastHash: String = "") =
        ScheduleItem(id = "s1", title = "T", prompt = "P", condition = condition, conditionText = text, lastHash = lastHash)
    @Test fun normalizeAliases() {
        assertEquals("always", ScheduleCondition.normalize("always"))
        assertEquals("always", ScheduleCondition.normalize("valami ismeretlen"))
        assertEquals("changed", ScheduleCondition.normalize("changed"))
        assertEquals("changed", ScheduleCondition.normalize("változott"))
        assertEquals("changed", ScheduleCondition.normalize("diff"))
        assertEquals("contains", ScheduleCondition.normalize("contains", "eső"))
        assertEquals("contains", ScheduleCondition.normalize("tartalmazza", "eső"))
        assertEquals("not_contains", ScheduleCondition.normalize("not_contains", "eső"))
        assertEquals("not_contains", ScheduleCondition.normalize("nem tartalmazza", "eső"))
        assertEquals("not_contains", ScheduleCondition.normalize("not-contains", "eső"))
        // szöveg nélkül a contains visszaesik mindig-re
        assertEquals("always", ScheduleCondition.normalize("contains"))
        assertEquals("always", ScheduleCondition.normalize("contains", "  "))
    }
    @Test fun cleanTextKeepsOnlyForTextConditions() {
        assertEquals("eső", ScheduleCondition.cleanText("contains", "  eső "))
        assertEquals("", ScheduleCondition.cleanText("changed", "eső"))
        assertEquals("", ScheduleCondition.cleanText("always", "eső"))
    }
    @Test fun describeReadable() {
        assertEquals("Mindig", ScheduleCondition.describe(item("always")))
        assertEquals("Ha az eredmény változott", ScheduleCondition.describe(item("changed")))
        assertEquals("Ha tartalmazza: „eső”", ScheduleCondition.describe(item("contains", "eső")))
        assertEquals("Ha nem tartalmazza: „számla”", ScheduleCondition.describe(item("not_contains", "számla")))
    }
    @Test fun hashIsStableAndTrimInsensitive() {
        val a = ScheduleCondition.hashText("Ma esni fog.")
        val b = ScheduleCondition.hashText("  Ma esni fog.  ")
        assertEquals(a, b)
        assertEquals(16, a.length)
        assertTrue(a.matches(Regex("[0-9a-f]{16}")))
        assertFalse(a == ScheduleCondition.hashText("Ma nem esik."))
    }
    @Test fun evaluateAlways() {
        val (met, hash) = ScheduleCondition.evaluate(item("always"), "bármi")
        assertTrue(met)
        assertEquals(ScheduleCondition.hashText("bármi"), hash)
    }
    @Test fun evaluateChanged() {
        val first = ScheduleCondition.evaluate(item("changed"), "Napos")
        assertTrue("első futásnál nincs mihez hasonlítani", first.first)
        val same = ScheduleCondition.evaluate(item("changed", lastHash = first.second), "Napos")
        assertFalse("változatlan eredmény nem értesít", same.first)
        val diff = ScheduleCondition.evaluate(item("changed", lastHash = first.second), "Esős")
        assertTrue("változott eredmény értesít", diff.first)
    }
    @Test fun evaluateContainsAndNotContains() {
        assertTrue(ScheduleCondition.evaluate(item("contains", "eső"), "Holnap ESŐ lesz.").first)
        assertFalse(ScheduleCondition.evaluate(item("contains", "eső"), "Napos idő.").first)
        assertTrue(ScheduleCondition.evaluate(item("not_contains", "számla"), "Csak hírlevelek.").first)
        assertFalse(ScheduleCondition.evaluate(item("not_contains", "számla"), "Új számla érkezett.").first)
    }
}
