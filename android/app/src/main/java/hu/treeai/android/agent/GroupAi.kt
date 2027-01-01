package hu.treeai.android.agent

import hu.treeai.android.data.Db
import hu.treeai.android.llm.Llm
import hu.treeai.android.llm.LlmMessage
import hu.treeai.android.llm.Providers
import hu.treeai.android.model.Message
import hu.treeai.android.model.UsageRecord
import hu.treeai.android.sync.GroupHub
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Az AI (Bit vagy Byte) válasza a csoportos chatben (Android 1.0.10).
 *
 * A laptopos `src/main/groupchat.js` logikája szerint a csoportban akkor szólal meg az AI, ha az
 * üzenet megszólítja: `@Bit`, `@Byte`, `@ai` vagy `/ai` (lásd [hu.treeai.android.sync.GroupChat.aiTrigger]),
 * és mindig az az app válaszol, amelyik a megszólító üzenetet küldte. A válasz a csoportba titkosítva
 * felmegy (`kind: "ai"`), így a többi tag (laptopos és androidos is) látja.
 *
 * A telefonon a csoportos AI-válasz egyszerű szöveges válasz: nincs eszközhívás, fájl- vagy
 * böngészőhasználat (azok a laptopos appban érhetők el).
 */
object GroupAi {
    private const val HISTORY = 40

    private fun isCancelMessage(m: String?): Boolean {
        val t = (m ?: "").lowercase()
        return t.contains("cancel") || t.contains("leállít") || t.contains("closed") || t.contains("socket closed")
    }

    fun answer(scope: CoroutineScope, chatId: String) {
        if (Engine.isRunning(chatId)) return
        val first = Db.chat(chatId) ?: return
        if (first.kind != "group" || first.group == null) return
        if (first.group.left || first.group.removed) return
        Engine.running[chatId] = true
        Engine.streamingText[chatId] = ""
        scope.launch {
            try {
                val conv = Db.chat(chatId) ?: return@launch
                val agent = Db.agent(conv.agentId) ?: Db.bit()
                val settings = Db.settings.value
                val model = Engine.selectedModel(conv, agent, settings)
                val s = settings.copy(temperature = agent.temperature ?: settings.temperature)
                val system = buildString {
                    append("Te ").append(agent.name).append(" vagy a TreeAI csoportos chatjében. ")
                    if (agent.systemPrompt.isNotBlank()) append(agent.systemPrompt.trim()).append(" ")
                    append("Csoport: ").append(conv.title).append(". ")
                    append("A tagok üzenetei előtt ott van a küldő neve („Név: üzenet”). ")
                    append("Röviden, a csoportnak válaszolj magyarul, a saját nevedben; ne írd az üzenet elé a saját nevedet, ")
                    append("és ne szólítsd meg külön a kérdezőt, hiszen az egész csoport olvassa.")
                }
                val history = conv.messages
                    .filter { (it.role == "user" || it.role == "assistant") && it.content.isNotBlank() && !it.streaming }
                    .takeLast(HISTORY)
                    .map {
                        if (it.role == "user") LlmMessage("user", (if (it.senderName.isNotBlank()) it.senderName + ": " else "") + it.content)
                        else LlmMessage("assistant", it.content)
                    }
                if (history.isEmpty()) return@launch
                val acc = StringBuilder()
                val res = withContext(Dispatchers.IO) {
                    Llm.complete(s, model, system, history, emptyList(), reasoning = Llm.normReasoning(conv.reasoning), cancelKey = chatId) { delta ->
                        acc.append(delta)
                        Engine.streamingText[chatId] = acc.toString()
                    }
                }
                val text = res.text.trim()
                val cost = Llm.costOf(s, res.tokensIn, res.tokensOut, Providers.displayModel(model))
                if (res.tokensIn > 0) {
                    Db.addUsage(UsageRecord(System.currentTimeMillis(), model, agent.id, res.tokensIn, res.tokensOut, cost, "chat"))
                }
                if (text.isNotBlank()) {
                    GroupHub.postAi(chatId, text, agent.name)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (!isCancelMessage(e.message)) {
                    val cur = Db.chat(chatId)
                    if (cur != null) {
                        val note = Message(
                            id = hu.treeai.android.core.newId("m"), role = "info",
                            content = "⚠ Az AI válasza nem sikerült: ${e.message ?: "ismeretlen hiba"}",
                            createdAt = System.currentTimeMillis()
                        )
                        Db.saveChat(cur.copy(messages = cur.messages + note))
                    }
                }
            } finally {
                Engine.running.remove(chatId)
                Engine.streamingText.remove(chatId)
            }
        }
    }
}
