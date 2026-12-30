package hu.treeai.android

import hu.treeai.android.pricing.Pricing
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PricingTest {
    @Test fun lookupExactAndDated() {
        val mini = Pricing.lookup("gpt-4o-mini")
        assertNotNull(mini); assertEquals(0.15, mini!!.inPerM, 1e-9); assertEquals(0.60, mini.outPerM, 1e-9)
        // dátumozott változat ugyanazt az árat kapja
        assertEquals(mini, Pricing.lookup("gpt-4o-mini-2024-07-18"))
        // a hosszabb név nem eshet a rövidebbre (gpt-4o-mini nem gpt-4o)
        assertEquals(0.15, Pricing.lookup("gpt-4o-mini")!!.inPerM, 1e-9)
        assertEquals(2.50, Pricing.lookup("gpt-4o")!!.inPerM, 1e-9)
        // szolgáltatói előtag levágása
        assertEquals(mini, Pricing.lookup("openai/gpt-4o-mini"))
        assertEquals("gpt-4o-mini", Pricing.normalize("  OpenAI/GPT-4o-mini "))
        assertNull(Pricing.lookup("saját-modell-xyz"))
        assertNull(Pricing.lookup(""))
    }

    @Test fun costFromTableAndCustomPrice() {
        // 1M be + 1M ki gpt-4o-mini-n = 0.15 + 0.60
        assertEquals(0.75, Pricing.cost("gpt-4o-mini", 1_000_000, 1_000_000), 1e-9)
        // csak kimenet
        assertEquals(0.0006, Pricing.cost("gpt-4o-mini", 0, 1000), 1e-9)
        // egyéni ár felülírja a táblát
        assertEquals(3.0, Pricing.cost("gpt-4o-mini", 1_000_000, 1_000_000, customIn = 1.0, customOut = 2.0), 1e-9)
        // ismeretlen modell, egyéni ár nélkül: 0
        assertEquals(0.0, Pricing.cost("ismeretlen-modell", 5000, 5000), 1e-9)
        // ismeretlen modell egyéni árral
        assertEquals(0.015, Pricing.cost("ismeretlen-modell", 1000, 500, customIn = 10.0, customOut = 10.0), 1e-9)
        // a táblában lévő modellnél az egyik egyéni ár is érvényesül
        assertEquals(0.15 + 2.0, Pricing.cost("gpt-4o-mini", 1_000_000, 1_000_000, customOut = 2.0), 1e-9)
    }

    @Test fun fmtUsd() {
        assertEquals("\$0.0000", Pricing.fmtUsd(0.0))
        assertEquals("\$0.0000", Pricing.fmtUsd(-1.0))
        assertEquals("\$0.0123", Pricing.fmtUsd(0.01234))
        assertTrue(Pricing.fmtUsd(0.00012).startsWith("\$0.0001"))
        assertEquals(30, Pricing.TABLE.size)
        // nincs kétszer ugyanaz a kulcs
        assertEquals(Pricing.TABLE.size, Pricing.TABLE.map { it.first }.distinct().size)
    }
}
