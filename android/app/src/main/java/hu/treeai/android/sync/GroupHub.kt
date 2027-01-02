package hu.treeai.android.sync

import hu.treeai.android.agent.GroupAi
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.IntentFactory
import hu.treeai.android.core.Notify
import hu.treeai.android.data.Db
import hu.treeai.android.model.Conversation
import hu.treeai.android.ui.AppScope
import hu.treeai.android.ui.UiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Collections

/**
 * A csoportos chat „hálózati” rétege az Android appban (1.0.10): a [GroupRooms] titkosított
 * Firestore-műveleteit futtatja háttérszálon, a beszélgetést a helyi tárba menti, az új üzenetekről
 * értesítést ad, és a laptopos `groupchat.js` szabályai szerint (@Bit / @Byte / @ai / /ai) az AI-t is
 * megszólaltatja.
 *
 * A szinkron ütemezése: az éppen nyitott csoport 3 másodpercenként, a háttérben lévő csoportok
 * 20 másodpercenként frissülnek (ugyanaz, mint a laptopon: VISIBLE_MS / HIDDEN_MS).
 */
object GroupHub {
    private val rooms: GroupRooms by lazy { GroupRooms(GroupChat.FirestoreStore()) }
    private val busy: MutableSet<String> = Collections.synchronizedSet(HashSet<String>())

    private fun notify(chat: Conversation, body: String) {
        val ctx = AppHost.ctx()
        runCatching {
            Notify.post(
                ctx, chat.title.ifBlank { "Csoportos chat" }, body.take(300),
                id = 6000 + (chat.id.hashCode() and 0x3ff),
                channel = Notify.CHANNEL_GENERAL,
                intent = IntentFactory.openChat(ctx, chat.id)
            )
        }
    }

    private fun lastLine(chat: Conversation): String {
        val m = chat.messages.lastOrNull { it.role == "user" || it.role == "assistant" } ?: return "Új üzenet"
        val who = m.senderName.ifBlank { if (m.role == "assistant") "TreeAI" else "Valaki" }
        return "$who: ${m.content.replace(Regex("\\s+"), " ").trim()}"
    }

    /* ------------------------------ létrehozás / csatlakozás ------------------------------ */

    /** Új csoport létrehozása (hálózat: [Dispatchers.IO] – a hívó coroutine-ból). Hibánál [GroupRooms.GroupError]. */
    suspend fun create(name: String, myName: String, agentId: String): Conversation {
        val conv = withContext(Dispatchers.IO) { rooms.create(name, myName, agentId) }
        Db.saveChat(conv)
        return conv
    }

    /** Csatlakozás meghívókóddal (a kötőjel és a kis-nagybetű nem számít). Rossz kódnál [GroupRooms.GroupError]. */
    suspend fun join(rawCode: String, myName: String, agentId: String): Conversation {
        val conv = withContext(Dispatchers.IO) { rooms.join(rawCode, myName, agentId) }
        Db.saveChat(conv)
        return conv
    }

    /* ------------------------------ üzenetküldés ------------------------------ */

    /**
     * Üzenet a csoportba. Azonnal a helyi beszélgetésbe tesszük (a felület rögtön mutatja), majd
     * háttérszálon felmegy a titkosított Firestore-ba. Ha a szöveg megszólítja az AI-t, az AI válaszol.
     * Hiba esetén az `onError` hívást kap (a felület továbbítja); a sikeres feladás után `onSent`.
     */
    fun send(scope: CoroutineScope, chatId: String, text: String, onError: (String) -> Unit = {}, onSent: () -> Unit = {}) {
        val conv = Db.chat(chatId) ?: return
        val g = conv.group ?: return
        val body = text.trim().take(GroupChat.MAX_TEXT)
        if (body.isBlank()) return
        if (g.left || g.removed) { onError(if (g.removed) "Eltávolítottak a csoportból." else "Kiléptél a csoportból."); return }
        val now = System.currentTimeMillis()
        val tmp = hu.treeai.android.model.Message(
            id = hu.treeai.android.core.newId("m"), role = "user", content = body, createdAt = now,
            senderName = g.myName.ifBlank { "Én" }, senderId = g.memberId
        )
        Db.saveChat(conv.copy(messages = (conv.messages + tmp).sortedBy { it.createdAt }, updatedAt = now))
        scope.launch {
            val fresh = Db.chat(chatId) ?: return@launch
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    // a helyi, még fel nem küldött (streaming) jelölőt levesszük a feladás előtt
                    rooms.post(fresh.copy(messages = fresh.messages.filter { it.id != tmp.id }), body)
                }
            }
            res.onSuccess { (updated, msg) ->
                val cur = Db.chat(chatId) ?: updated
                val replaced = cur.messages.filter { it.id != tmp.id && it.id != msg.id } + msg
                Db.saveChat(updated.copy(messages = replaced.sortedBy { it.createdAt }, updatedAt = System.currentTimeMillis()))
                onSent()
                if (GroupChat.aiTrigger(body)) GroupAi.answer(scope, chatId)
            }.onFailure { err ->
                val cur = Db.chat(chatId)
                if (cur != null) Db.saveChat(cur.copy(messages = cur.messages.filter { it.id != tmp.id }))
                onError(GroupRooms.errorText(err))
            }
        }
    }

    /** Az AI válaszának felküldése a csoportba (háttérszálon). */
    suspend fun postAi(chatId: String, text: String, agentName: String): Boolean {
        val conv = Db.chat(chatId) ?: return false
        if (conv.group == null) return false
        val updated = withContext(Dispatchers.IO) { runCatching { rooms.postAi(conv, text, agentName) } }.getOrNull() ?: return false
        Db.saveChat(updated)
        return true
    }

    /* ------------------------------ tagság ------------------------------ */

    private fun act(scope: CoroutineScope, chatId: String, onDone: (String?) -> Unit, block: (GroupRooms, Conversation) -> Conversation) {
        scope.launch {
            val conv = Db.chat(chatId)
            if (conv == null) { onDone("A beszélgetés nem található."); return@launch }
            val res = withContext(Dispatchers.IO) { runCatching { block(rooms, conv) } }
            res.onSuccess { Db.saveChat(it); onDone(null) }
                .onFailure { onDone(GroupRooms.errorText(it)) }
        }
    }

    /** Kilépés a csoportból. */
    fun leave(scope: CoroutineScope, chatId: String, onDone: (String?) -> Unit = {}) =
        act(scope, chatId, onDone) { r, c -> r.leave(c) }

    /** Tag eltávolítása (csak a tulajdonos). */
    fun removeMember(scope: CoroutineScope, chatId: String, memberId: String, onDone: (String?) -> Unit = {}) =
        act(scope, chatId, onDone) { r, c -> r.removeMember(c, memberId) }

    /** Új meghívókód (csak a tulajdonos). */
    fun rotate(scope: CoroutineScope, chatId: String, onDone: (String?) -> Unit = {}) =
        act(scope, chatId, onDone) { r, c -> r.rotate(c) }

    /** Azonnali szinkron (a „Frissítés most” gomb). */
    fun refresh(scope: CoroutineScope, chatId: String, onDone: (String?) -> Unit = {}) =
        act(scope, chatId, onDone) { r, c -> r.sync(c) }

    /* ------------------------------ háttérszinkron ------------------------------ */

    /** Egyszeri szinkronkör minden csoportos beszélgetésre (a [tick] hívja másodpercenként). */
    fun tick() {
        val now = System.currentTimeMillis()
        val list = Db.chats.filter { it.kind == "group" && it.group != null && !it.group.left && !it.group.removed }
        if (list.isEmpty()) return
        val visible = UiState.currentChatId
        for (chat in list) {
            val g = chat.group ?: continue
            val every = if (chat.id == visible) GroupChat.VISIBLE_MS else GroupChat.HIDDEN_MS
            if (now - g.lastSyncAt < every) continue
            if (!busy.add(chat.id)) continue
            AppScope.launch {
                try {
                    val cur = Db.chat(chat.id) ?: chat
                    val res = withContext(Dispatchers.IO) { runCatching { rooms.sync(cur) } }
                    res.onSuccess { updated ->
                        val fresh = updated.messages.filter { it.id.startsWith(GroupRooms.PREFIX) }.map { it.id }.toSet()
                        val before = cur.messages.filter { it.id.startsWith(GroupRooms.PREFIX) }.map { it.id }.toSet()
                        val newOnes = fresh - before
                        val wasRemoved = cur.group?.removed == true
                        Db.saveChat(updated)
                        val ng = updated.group
                        if (newOnes.isNotEmpty() && UiState.currentChatId != chat.id && Db.settings.value.notifications) {
                            notify(updated, lastLine(updated))
                        } else if (ng?.removed == true && !wasRemoved) {
                            notify(updated, "Eltávolítottak a csoportból.")
                        }
                    }
                } finally {
                    busy.remove(chat.id)
                }
            }
        }
    }
}
