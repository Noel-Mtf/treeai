package hu.treeai.android.agent

import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

/**
 * 1.0.8: közbeszólás (steering). Ha a felhasználó a válasz közben ír, az új üzenet azonnal bekerül a
 * beszélgetésbe (a felületen látszik), és itt sorban áll, amíg a futó modellhívás leáll. A motor a
 * következő körben a friss üzenettel együtt dolgozik tovább – a régi kérdésre adott félkész választ
 * lezárja, és az új szemponttal folytatja. Több üzenet sorrendben kerül be. Nincs külön jelző szöveg.
 */
object Steer {
    data class Item(val text: String, val images: List<String> = emptyList())

    private val queues = ConcurrentHashMap<String, MutableList<Item>>()
    private val interrupted = ConcurrentHashMap<String, Boolean>()

    fun enqueue(chatId: String, text: String, images: List<String> = emptyList()) {
        queues.getOrPut(chatId) { Collections.synchronizedList(ArrayList()) }.add(Item(text, images))
    }

    fun has(chatId: String): Boolean = queues[chatId]?.isNotEmpty() == true
    fun size(chatId: String): Int = queues[chatId]?.size ?: 0

    /** A várakozó üzenetek kivétele sorrendben (a sor kiürül). */
    fun drain(chatId: String): List<Item> {
        val q = queues.remove(chatId) ?: return emptyList()
        synchronized(q) {
            val out = q.toList()
            q.clear()
            return out
        }
    }

    fun clear(chatId: String) {
        queues.remove(chatId)
        interrupted.remove(chatId)
    }

    /** Jelezzük, hogy a futó LLM-hívás megszakítása közbeszólás miatt történt. */
    fun markInterrupted(chatId: String) { interrupted[chatId] = true }
    fun takeInterrupted(chatId: String): Boolean = interrupted.remove(chatId) == true
}
