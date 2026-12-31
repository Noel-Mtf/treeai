package hu.treeai.android

import hu.treeai.android.agent.Branch
import hu.treeai.android.model.BasketItem
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import hu.treeai.android.model.Plan
import hu.treeai.android.model.PlanStep
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BranchTest {
    private fun sampleConv(): Conversation {
        val plan = Plan(id = "p1", title = "Terv", steps = listOf(PlanStep("Első lépés", "részlet", true)), status = "approved")
        return Conversation(
            id = "c0", agentId = "byte", title = "Bevásárlás", createdAt = 1L, updatedAt = 2L, planMode = true,
            basket = listOf(BasketItem(id = "b1", url = "https://example.com/1", name = "Tej", price = 429.0, storeId = "tesco")),
            messages = listOf(
                Message("m1", "user", "Kérdés 1", createdAt = 11L),
                Message("m2", "assistant", "Válasz 1", createdAt = 12L, plan = plan),
                Message("m3", "user", "Kérdés 2", createdAt = 13L),
                Message("m4", "assistant", "még íródik", createdAt = 14L, streaming = true)
            )
        )
    }

    private fun gen(): (String) -> String {
        var n = 0
        return { prefix -> "$prefix-new-${++n}" }
    }

    @Test fun copyUpToCopiesPrefixWithNewIds() {
        val conv = sampleConv()
        val b = Branch.copyUpTo(conv, "m3", now = 999L, idGen = gen())
        assertNotNull(b)
        b!!
        // az üzenetek és a terv kapják előbb az új azonosítókat (m-new-1, p-new-2, m-new-3, m-new-4),
        // a beszélgetésé a végén jön (c-new-5)
        assertEquals("c-new-5", b.id)
        assertEquals(listOf("m-new-1", "m-new-3", "m-new-4"), b.messages.map { it.id })
        assertEquals("p-new-2", b.messages[1].plan?.id)
        assertEquals("byte", b.agentId)
        assertEquals("Bevásárlás – ág", b.title)
        assertEquals(999L, b.createdAt); assertEquals(999L, b.updatedAt)
        assertEquals(3, b.messages.size)
        assertEquals(listOf("Kérdés 1", "Válasz 1", "Kérdés 2"), b.messages.map { it.content })
        // minden üzenet új azonosítót kapott, a régiekhez semmi sem kötődik
        val oldIds = conv.messages.map { it.id }.toSet()
        assertTrue(b.messages.none { it.id in oldIds })
        assertEquals(3, b.messages.map { it.id }.distinct().size)
        assertFalse(b.messages.any { it.streaming })
        // az elágazás jelölése és a beállítások átvétele
        assertEquals("c0", b.branchedFrom)
        assertTrue(Branch.isBranch(b))
        assertEquals(true, b.planMode)
        assertEquals(listOf("b1"), b.basket.map { it.id })
        assertFalse(b.pinned)
    }

    @Test fun planGetsNewIdAndOriginalIsUntouched() {
        val conv = sampleConv()
        val before = conv.copy()
        val b = Branch.copyUpTo(conv, "m4", now = 5L, idGen = gen())!!
        assertEquals(4, b.messages.size)
        // az eredeti beszélgetés változatlan marad
        assertEquals(before, conv)
        assertEquals(listOf("m1", "m2", "m3", "m4"), conv.messages.map { it.id })
        // a streamelő üzenet az ágban már nem streamel
        assertFalse(b.messages.last().streaming)
        // a terv új azonosítót kap, a lépések és az állapot megmaradnak
        val plan = b.messages[1].plan!!
        assertTrue(plan.id != "p1" && plan.id.startsWith("p-new-"))
        assertEquals(listOf("Első lépés"), plan.steps.map { it.title })
        assertEquals("részlet", plan.steps[0].detail)
        assertTrue(plan.steps[0].done)
        assertEquals("approved", plan.status)
        assertEquals("Terv", plan.title)
        // ágból ág: a cím nem duplázódik
        val b2 = Branch.copyUpTo(b, b.messages[0].id, now = 6L, idGen = gen())!!
        assertEquals("Bevásárlás – ág", b2.title)
        assertEquals(b.id, b2.branchedFrom)
        assertTrue(Branch.isBranch(b2))
        assertEquals(1, b2.messages.size)
    }

    @Test fun unknownMessageOrEmptyConversation() {
        val conv = sampleConv()
        assertNull(Branch.copyUpTo(conv, "nincs-ilyen", idGen = gen()))
        assertNull(Branch.copyUpTo(conv.copy(messages = emptyList()), "m1", idGen = gen()))
        // cím nélküli beszélgetés
        val untitled = Conversation(id = "c9", agentId = "bit", title = "", messages = listOf(Message("x1", "user", "Szia")))
        val b = Branch.copyUpTo(untitled, "x1", idGen = gen())!!
        assertEquals("Új beszélgetés – ág", b.title)
        assertEquals("c9", b.branchedFrom)
        assertFalse(Branch.isBranch(untitled))
        assertEquals("", untitled.branchedFrom)
    }
}
