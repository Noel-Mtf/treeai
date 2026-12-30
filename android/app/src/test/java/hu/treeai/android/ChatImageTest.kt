package hu.treeai.android

import hu.treeai.android.export.ChatImage
import hu.treeai.android.export.ChatLine
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatImageTest {
    @Test fun wrapTextWordsAndEmptyLines() {
        assertEquals(listOf("aaa bbb", "ccc"), ChatImage.wrapText("aaa bbb ccc", 8))
        assertEquals(listOf("a", "", "b"), ChatImage.wrapText("a\n\nb", 10))
        // hosszú szó darabolása
        assertEquals(listOf("abcdefgh", "ijkl"), ChatImage.wrapText("abcdefghijkl", 8))
        // CRLF és üres szöveg
        assertEquals(listOf("egy", "kettő"), ChatImage.wrapText("egy\r\nkettő", 20))
        assertEquals(listOf(""), ChatImage.wrapText("", 20))
        // minden sor legfeljebb a korlátnyi (kivéve, ha a korlát túl kicsi)
        val text = "Ez egy hosszabb bekezdés, amelynek szavai szépen tördelődnek több sorba is. " + "x".repeat(50)
        val lines = ChatImage.wrapText(text, 24)
        assertTrue(lines.size > 2)
        assertTrue(lines.all { it.length <= 24 })
        // a szavak nem vesznek el
        assertEquals(text.replace(Regex("\\s+"), ""), lines.joinToString("").replace(Regex("\\s+"), ""))
        // túl kicsi korlát: változatlanul egyben marad
        assertEquals(listOf("szöveg"), ChatImage.wrapText("szöveg", 4))
    }

    @Test fun conversationLinesSkipsStreamingAndSystem() {
        val conv = Conversation(
            id = "c1", agentId = "bit", title = "Teszt",
            messages = listOf(
                Message("m1", "user", "  Kérdés  "),
                Message("m2", "assistant", "Kész válasz"),
                Message("m3", "assistant", "még íródik", streaming = true),
                Message("m4", "system", "rendszerüzenet"),
                Message("m5", "assistant", "   ")
            )
        )
        val lines = ChatImage.conversationLines(conv)
        assertEquals(listOf(ChatLine("user", "Kérdés"), ChatLine("assistant", "Kész válasz")), lines)
        assertEquals(listOf(ChatLine("assistant", "Egy üzenet")), ChatImage.messageLines(Message("m", "assistant", " Egy üzenet ")))
        assertTrue(ChatImage.conversationLines(Conversation(id = "c2", agentId = "bit")).isEmpty())
    }
}
