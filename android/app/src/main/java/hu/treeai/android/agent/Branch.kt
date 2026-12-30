package hu.treeai.android.agent

import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message

/**
 * Üzenet-elágazás tiszta logikája (Android-függőség nélkül, így egységteszttel ellenőrizhető).
 * A forrásbeszélgetés első üzenetétől a kijelölt üzenetig minden üzenet átkerül egy új
 * beszélgetésbe, új azonosítókkal; az eredeti beszélgetés érintetlen marad.
 */
object Branch {

    fun copyUpTo(
        conv: Conversation,
        messageId: String,
        now: Long = System.currentTimeMillis(),
        idGen: (String) -> String
    ): Conversation? {
        val idx = conv.messages.indexOfFirst { it.id == messageId }
        if (idx < 0) return null
        val picked = conv.messages.subList(0, idx + 1)
        if (picked.isEmpty()) return null
        val copied: List<Message> = picked.map { m ->
            val plan = m.plan?.let { p -> p.copy(id = idGen("p")) }
            m.copy(id = idGen("m"), plan = plan, streaming = false, createdAt = m.createdAt)
        }
        val baseTitle = conv.title.ifBlank { "Új beszélgetés" }
        val title = if (baseTitle.endsWith(" – ág")) baseTitle else "$baseTitle – ág"
        return Conversation(
            id = idGen("c"),
            agentId = conv.agentId,
            title = title,
            createdAt = now,
            updatedAt = now,
            messages = copied,
            planMode = conv.planMode,
            pinned = false,
            basket = conv.basket,
            branchedFrom = conv.id
        )
    }

    /** Az ág címéhez: hányadik ág ez (a felületen tájékoztatásul). */
    fun isBranch(conv: Conversation): Boolean = conv.branchedFrom.isNotBlank()
}
