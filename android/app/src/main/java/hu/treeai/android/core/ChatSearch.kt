package hu.treeai.android.core

import hu.treeai.android.model.Message
import java.text.Normalizer

/**
 * TreeAI – keresés a megnyitott beszélgetés üzenetei között (Android 1.0.9).
 *
 * Ugyanaz a viselkedés, mint a laptopos TreeAI chat-keresőjében: az üzenet szövegében vagy
 * (csoportos chatben) a küldő nevében keres, az ékezeteket és a kis-/nagybetűt nem különbözteti meg.
 * Tiszta (Android-mentes) rész, egységteszttel ellenőrizve.
 */
object ChatSearch {
    data class Hit(val msgIndex: Int, val msgId: String, val role: String, val sender: String, val byText: Boolean, val snippet: String)

    /** Kisbetű + ékezetleépítés (a magyar és a többi latin betűs szövegre is). */
    fun fold(s: String): String = Normalizer.normalize(s ?: "", Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase()

    fun snippet(text: String, at: Int, len: Int): String {
        val start = maxOf(0, at - 30)
        val end = minOf(text.length, at + len + 60)
        return (if (start > 0) "…" else "") + text.substring(start, end).replace(Regex("\\s+"), " ").trim() + (if (end < text.length) "…" else "")
    }

    /** Találatok sorrendben: [Message] lista indexe, azonosító, küldő, rövid részlet. */
    fun search(messages: List<Message>, query: String): List<Hit> {
        val raw = query.trim()
        if (raw.isEmpty()) return emptyList()
        val q = fold(raw)
        val out = ArrayList<Hit>()
        messages.forEachIndexed { i, m ->
            // a terv és a rendszer-üzenet nem kereshető (mint a laptopon)
            if (m.role == "plan" || m.role == "system" || m.role == "info") return@forEachIndexed
            val text = m.content
            if (text.isBlank()) return@forEachIndexed
            val at = fold(text).indexOf(q)
            val byText = at >= 0
            val sender = m.senderName
            val bySender = !byText && sender.isNotBlank() && fold(sender).contains(q)
            if (!byText && !bySender) return@forEachIndexed
            out.add(Hit(i, m.id, m.role, sender, byText, if (byText) snippet(text, at, q.length) else "$sender üzenete"))
        }
        return out
    }

    /** Következő találat indexe (körbefordulva), üres lista esetén -1. */
    fun step(count: Int, index: Int, dir: Int): Int = if (count <= 0) -1 else ((index + dir) % count + count) % count
}
