package hu.treeai.android

import hu.treeai.android.export.ChatLine
import hu.treeai.android.export.ChatPdfLayout
import hu.treeai.android.export.PdfLine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatPdfLayoutTest {
    private val measure: (String) -> Float = { it.length * 6f } // 6 pont / karakter

    @Test fun a4PageCapacities() {
        assertEquals(595f, ChatPdfLayout.PAGE_W, 0.01f)
        assertEquals(842f, ChatPdfLayout.PAGE_H, 0.01f)
        val first = ChatPdfLayout.linesPerPage(true)
        val more = ChatPdfLayout.linesPerPage(false)
        assertTrue("az első oldalra kevesebb sor fér: $first / $more", first < more)
        assertTrue(first in 35..55)
        assertTrue(more in 40..60)
    }

    @Test fun wrapKeepsWordsAndSplitsLongWords() {
        // 60 pont szélesség, 6 pont / karakter → 10 karakter
        assertEquals(listOf("aaa bbb", "ccc ddd"), ChatPdfLayout.wrap("aaa bbb ccc ddd", 60f, measure))
        assertEquals(listOf("a", "", "b"), ChatPdfLayout.wrap("a\n\nb", 60f, measure))
        // a sornál hosszabb szó karakterenként törik
        assertEquals(listOf("abcdefghij", "klmnopqrst", "uv"), ChatPdfLayout.wrap("abcdefghijklmnopqrstuv", 60f, measure))
        // CRLF és üres szöveg
        assertEquals(listOf("egy", "kettő"), ChatPdfLayout.wrap("egy\r\nkettő", 120f, measure))
        assertEquals(listOf(""), ChatPdfLayout.wrap("", 60f, measure))
        // a szavak nem vesznek el, és egy sor sem lóg ki
        val text = "Ez egy hosszabb bekezdés, amelynek szavai szépen tördelődnek több sorba is. " + "x".repeat(35)
        val lines = ChatPdfLayout.wrap(text, 90f, measure)
        assertTrue(lines.size > 3)
        assertTrue(lines.all { measure(it) <= 90f })
        assertEquals(text.replace(Regex("\\s+"), ""), lines.joinToString("").replace(Regex("\\s+"), ""))
    }

    @Test fun flowHasRoleLabelTextAndGapForEachMessage() {
        val flow = ChatPdfLayout.flow(listOf(ChatLine("user", "Kérdés"), ChatLine("assistant", "Válasz")), "Byte", 200f, measure)
        assertEquals(PdfLine("role", "Te"), flow[0])
        assertEquals(PdfLine("text", "Kérdés"), flow[1])
        assertEquals("gap", flow[2].kind)
        assertEquals(PdfLine("role", "Byte"), flow[3])
        assertEquals(PdfLine("text", "Válasz"), flow[4])
        assertEquals("gap", flow[5].kind)
        // ügynöknév nélkül TreeAI, üres lista üres
        val flow2 = ChatPdfLayout.flow(listOf(ChatLine("assistant", "Szia")), "", 200f, measure)
        assertEquals("TreeAI", flow2[0].text)
        assertTrue(ChatPdfLayout.flow(emptyList(), "Byte", 200f, measure).isEmpty())
        // nagyon hosszú üzenet rövidítve
        val long = ChatPdfLayout.flow(listOf(ChatLine("user", "y".repeat(25000))), "Byte", 600f, measure)
        assertTrue(long.last { it.kind == "text" }.text.endsWith("…"))
    }

    @Test fun paginateKeepsMessagesTogetherWhenPossible() {
        val flow = ChatPdfLayout.flow(listOf(ChatLine("user", "Első üzenet"), ChatLine("assistant", "Második üzenet")), "Byte", 200f, measure)
        // 3 soros üzenetek (role, text, gap) – 3 soros oldalra pont egy üzenet fér
        val pages = ChatPdfLayout.paginate(flow, firstCap = 3, otherCap = 3)
        assertEquals(2, pages.size)
        assertEquals(listOf("role", "text", "gap"), pages[0].map { it.kind })
        assertEquals("Te", pages[0][0].text)
        assertEquals("Byte", pages[1][0].text)
        assertTrue(ChatPdfLayout.fitsAll(pages, flow.size))
        // egyetlen üzenet sem fér ki egy oldalra: a lap szélén vágunk, de minden sor kimegy
        val big = ChatPdfLayout.flow(listOf(ChatLine("user", "a ".repeat(200))), "Byte", 120f, measure)
        val p2 = ChatPdfLayout.paginate(big, firstCap = 4, otherCap = 4)
        assertTrue(p2.size > 3)
        assertTrue(p2.all { it.size <= 4 })
        assertTrue(ChatPdfLayout.fitsAll(p2, big.size))
        // lapkorlát: a végére nem fér minden
        val capped = ChatPdfLayout.paginate(big, firstCap = 4, otherCap = 4, maxPages = 2)
        assertEquals(2, capped.size)
        assertFalse(ChatPdfLayout.fitsAll(capped, big.size))
        // üres bemenet
        assertTrue(ChatPdfLayout.paginate(emptyList()).isEmpty())
    }

    @Test fun footerAndDefaults() {
        assertEquals("TreeAI · 2026. 01. 02. 10:00 · 2 / 5 oldal", ChatPdfLayout.footerText("2026. 01. 02. 10:00", 2, 5))
        assertEquals(60, ChatPdfLayout.MAX_PAGES)
        // alap kapacitással minden sor kimegy egy hosszú beszélgetésből is
        val lines = (1..40).map { ChatLine(if (it % 2 == 0) "assistant" else "user", "Üzenet száma $it, néhány szóval.") }
        val flow = ChatPdfLayout.flow(lines, "Byte", ChatPdfLayout.PAGE_W - 2 * ChatPdfLayout.PAD) { it.length * 5.6f }
        val pages = ChatPdfLayout.paginate(flow)
        assertTrue(pages.size in 2..10)
        assertTrue(ChatPdfLayout.fitsAll(pages, flow.size))
        // egy oldalra legfeljebb a kapacitásnyi sor kerül
        assertTrue(pages.first().size <= ChatPdfLayout.linesPerPage(true))
        assertTrue(pages.drop(1).all { it.size <= ChatPdfLayout.linesPerPage(false) })
    }
}
