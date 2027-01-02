package hu.treeai.android.agent

import androidx.compose.runtime.mutableStateMapOf
import hu.treeai.android.core.*
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.data.Kv
import hu.treeai.android.llm.*
import hu.treeai.android.mcp.Mcp
import hu.treeai.android.model.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * A beszélgetés motorja: felépíti a promptot, hívja a modellt (streamelve), lefuttatja az
 * eszközhívásokat, kezeli a terv módot, a tokenhasználatot és a költségkeretet.
 */
object Engine {
    private const val MAX_TOOL_ROUNDS = 8
    private val jobs = ConcurrentHashMap<String, Job>()

    /** Éppen fut-e a beszélgetés. */
    val running = mutableStateMapOf<String, Boolean>()

    /** A streamelt, még nem mentett válasz szövege beszélgetésenként. */
    val streamingText = mutableStateMapOf<String, String>()

    /** Éppen futó eszköz emberi címkéje beszélgetésenként (pl. "🔎 web_search…"). */
    val activeTool = mutableStateMapOf<String, String>()

    /** 1.0.8: a streamelt gondolatmenet (reasoning) beszélgetésenként. */
    val streamingReasoning = mutableStateMapOf<String, String>()

    fun isRunning(chatId: String): Boolean = running[chatId] == true

    /* --------------------------------- küldés --------------------------------- */

    fun send(scope: CoroutineScope, chatId: String, text: String, attachments: List<Attachment> = emptyList(), kind: String = "chat") {
        // 1.0.8: ha épp válaszol, az új üzenet közbeszólás (steering) – nem külön válasz lesz belőle.
        if (isRunning(chatId)) { steer(chatId, text, attachments, kind); return }
        val chat = Db.chat(chatId) ?: return
        val now = System.currentTimeMillis()
        val userMsg = Message(id = newId("m"), role = "user", content = text, createdAt = now, attachments = attachments, via = if (kind == "live") "live" else "")
        var c = chat.copy(messages = chat.messages + userMsg, updatedAt = now)
        if (c.title == "Új beszélgetés" && text.isNotBlank()) c = c.copy(title = autoTitle(text))
        Db.saveChat(c)
        start(scope, chatId, kind)
    }

    /**
     * 1.0.8: közbeszólás futó válasz közben. Az üzenet azonnal bekerül a beszélgetésbe (látszik a
     * chatben), a futó modellhívás leáll, és a motor a következő körben már az új üzenettel dolgozik.
     * Nincs külön jelző szöveg a chatben.
     */
    fun steer(chatId: String, text: String, attachments: List<Attachment> = emptyList(), kind: String = "chat") {
        if (text.isBlank() && attachments.isEmpty()) return
        val chat = Db.chat(chatId) ?: return
        val now = System.currentTimeMillis()
        val userMsg = Message(id = newId("m"), role = "user", content = text, createdAt = now, attachments = attachments, via = if (kind == "live") "live" else "")
        var c = chat.copy(messages = chat.messages + userMsg, updatedAt = now)
        if (c.title == "Új beszélgetés" && text.isNotBlank()) c = c.copy(title = autoTitle(text))
        Db.saveChat(c)
        val imgs = attachments.filter { it.kind == "image" && it.path.isNotEmpty() }.mapNotNull { fileToDataUrl(it.path) }
        var t = text
        val files = attachments.filter { it.kind != "image" }
        if (files.isNotEmpty()) t += (if (t.isBlank()) "" else "\n\n") + "[Mellékletek: " + files.joinToString(", ") { it.name } + "]"
        Steer.enqueue(chatId, t.trim(), imgs)
        if (Llm.cancel(chatId)) Steer.markInterrupted(chatId)
    }

    fun start(scope: CoroutineScope, chatId: String, kind: String = "chat") {
        if (isRunning(chatId)) return
        running[chatId] = true
        val job = scope.launch(Dispatchers.IO) {
            try {
                runConversation(chatId, kind)
            } catch (e: CancellationException) {
                finalizeStopped(chatId)
            } catch (e: Exception) {
                Db.log("Engine hiba: ${e.message}", "error")
            } finally {
                running.remove(chatId)
                streamingText.remove(chatId)
                streamingReasoning.remove(chatId)
                activeTool.remove(chatId)
                jobs.remove(chatId)
                Db.save("chats")
            }
        }
        jobs[chatId] = job
    }

    fun stop(chatId: String) {
        Steer.clear(chatId)
        Llm.cancel(chatId)
        jobs[chatId]?.cancel()
    }

    /** Terv jóváhagyása vagy elutasítása. */
    fun decidePlan(scope: CoroutineScope, chatId: String, planMsgId: String, approved: Boolean) {
        val chat = Db.chat(chatId) ?: return
        val idx = chat.messages.indexOfFirst { it.id == planMsgId }
        if (idx < 0) return
        val pm = chat.messages[idx]
        val plan = pm.plan ?: return
        if (plan.status != "pending") return
        val msgs = chat.messages.toMutableList()
        msgs[idx] = pm.copy(plan = plan.copy(status = if (approved) "approved" else "rejected"))
        msgs.add(Message(id = newId("m"), role = "info", content = if (approved) "Terv jóváhagyva – kezdem." else "Terv elutasítva.", createdAt = System.currentTimeMillis()))
        Db.saveChat(chat.copy(messages = msgs, updatedAt = System.currentTimeMillis()))
        if (approved) start(scope, chatId, "chat")
    }

    /**
     * 1.0.16: a még jóvá nem hagyott terv átírása a felhasználó megjegyzése szerint („a 2. lépés legyen más”).
     * A modell a teljes beszélgetés ismeretében új tervet készít, ami ugyanabban a kártyában jelenik meg.
     */
    fun revisePlan(scope: CoroutineScope, chatId: String, planMsgId: String, note: String) {
        val chat = Db.chat(chatId) ?: return
        if (isRunning(chatId)) return
        val pm = chat.messages.firstOrNull { it.id == planMsgId } ?: return
        if (pm.plan == null || pm.plan.status != "pending") return
        val text = note.trim()
        if (text.isEmpty()) return
        running[chatId] = true
        val job = scope.launch(Dispatchers.IO) {
            try {
                val agent = Db.agent(chat.agentId) ?: Db.bit()
                val settings = Db.settings.value
                val model = selectedModel(chat, agent, settings)
                val s = settings.copy(temperature = agent.temperature ?: settings.temperature)
                val system = Prompt.build(agent, settings, Db.memory.toList(), Db.knowledge.toList(), lastUserText(chat), Db.listWorkspace(agent.id), emptyList(), planMode = true)
                val history = buildLlmMessages(chat).toMutableList()
                history.add(LlmMessage("user", "Írd át a tervet a következő kérés szerint: $text\nA válaszod KIZÁRÓLAG a teljes, módosított terv JSON legyen (ugyanabban a formában, tools mezőkkel)."))
                val res = Llm.complete(s, model, system, history, emptyList(), reasoning = Llm.normReasoning(chat.reasoning), cancelKey = chatId) { }
                val parsed = Prompt.parsePlanJsonFull(res.text)
                val cost = Llm.costOf(s, res.tokensIn, res.tokensOut, hu.treeai.android.llm.Providers.displayModel(model))
                if (res.tokensIn > 0) Db.addUsage(UsageRecord(System.currentTimeMillis(), model, agent.id, res.tokensIn, res.tokensOut, cost, "chat"))
                val cur = Db.chat(chatId)
                val i = cur?.messages?.indexOfFirst { it.id == planMsgId } ?: -1
                if (cur != null && i >= 0 && parsed != null) {
                    val msgs = cur.messages.toMutableList()
                    msgs[i] = cur.messages[i].copy(plan = parsed.copy(id = newId("p"), status = "pending", progress = 0), createdAt = System.currentTimeMillis())
                    Db.saveChat(cur.copy(messages = msgs, updatedAt = System.currentTimeMillis()))
                } else if (cur != null) {
                    appendMessage(chatId, Message(id = newId("m"), role = "info", content = "⚠️ Nem sikerült átírni a tervet. Próbáld újra, kicsit pontosabban megfogalmazva.", createdAt = System.currentTimeMillis()))
                }
            } catch (e: CancellationException) {
                Db.log("revisePlan megszakítva", "info")
            } catch (e: Exception) {
                Db.log("revisePlan hiba: ${e.message}", "error")
            } finally {
                running.remove(chatId)
                jobs.remove(chatId)
                Db.save("chats")
            }
        }
        jobs[chatId] = job
    }

    /** A jóváhagyott terv következő kész lépésének bepipálása. */
    private fun tickPlan(chatId: String, planMsgId: String) {
        val c = Db.chat(chatId) ?: return
        val i = c.messages.indexOfFirst { it.id == planMsgId }
        if (i < 0) return
        val pm = c.messages[i]
        val plan = pm.plan ?: return
        if (plan.status != "approved") return
        val steps = plan.steps.toMutableList()
        val nxt = steps.indexOfFirst { !it.done }
        if (nxt < 0) return
        steps[nxt] = steps[nxt].copy(done = true)
        val msgs = c.messages.toMutableList()
        msgs[i] = pm.copy(plan = plan.copy(steps = steps, progress = steps.count { it.done }))
        Db.saveChat(c.copy(messages = msgs))
    }

    /** A végrehajtás végén minden lépés kész. */
    private fun completePlan(chatId: String, planMsgId: String) {
        val c = Db.chat(chatId) ?: return
        val i = c.messages.indexOfFirst { it.id == planMsgId }
        if (i < 0) return
        val pm = c.messages[i]
        val plan = pm.plan ?: return
        if (plan.status != "approved") return
        val steps = plan.steps.map { it.copy(done = true) }
        if (steps == plan.steps && plan.progress == steps.size) return
        val msgs = c.messages.toMutableList()
        msgs[i] = pm.copy(plan = plan.copy(steps = steps, progress = steps.size))
        Db.saveChat(c.copy(messages = msgs))
    }

    /** Az utolsó asszisztens-válasz törlése és újragenerálása. */
    fun regenerate(scope: CoroutineScope, chatId: String) {
        if (isRunning(chatId)) return
        val chat = Db.chat(chatId) ?: return
        val msgs = chat.messages.toMutableList()
        while (msgs.isNotEmpty() && msgs.last().role != "user") msgs.removeAt(msgs.size - 1)
        if (msgs.isEmpty()) return
        Db.saveChat(chat.copy(messages = msgs, updatedAt = System.currentTimeMillis()))
        start(scope, chatId, "chat")
    }

    private fun finalizeStopped(chatId: String) {
        val chat = Db.chat(chatId) ?: return
        val partial = streamingText[chatId].orEmpty()
        val msgs = chat.messages.toMutableList()
        val last = msgs.lastOrNull()
        if (last != null && last.role == "assistant" && last.streaming) {
            msgs[msgs.size - 1] = last.copy(content = partial.ifBlank { last.content }, streaming = false, error = if (partial.isBlank() && last.content.isBlank()) "Leállítva." else "")
            Db.saveChat(chat.copy(messages = msgs))
        } else if (partial.isNotBlank()) {
            msgs.add(Message(id = newId("m"), role = "assistant", content = partial, createdAt = System.currentTimeMillis(), error = "Leállítva."))
            Db.saveChat(chat.copy(messages = msgs))
        }
    }

    /* ------------------------------ a fő ciklus ------------------------------- */

    /** Lefuttatja a beszélgetés következő körét; a végleges asszisztens-szöveggel tér vissza. */
    suspend fun runConversation(chatId: String, kind: String = "chat"): String {
        var chat = Db.chat(chatId) ?: return ""
        val agent = Db.agent(chat.agentId) ?: Db.bit()
        val settings = Db.settings.value
        val model = selectedModel(chat, agent, settings)
        val s = settings.copy(temperature = agent.temperature ?: settings.temperature)

        val planNeeded = kind != "live" && needsPlan(chat, settings)
        val history = buildLlmMessages(chat)
        val mcpTools = Mcp.toolDefs()
        val tools: List<LlmTool> = when {
            planNeeded -> emptyList()
            !agent.toolsEnabled -> emptyList()
            else -> Tools.definitions() + mcpTools
        }
        var system = Prompt.build(
            agent = agent, settings = settings, memory = Db.memory.toList(), knowledge = Db.knowledge.toList(),
            knowledgeQuery = lastUserText(chat), workspace = Db.listWorkspace(agent.id),
            toolNames = tools.map { it.name }, planMode = planNeeded,
            openedFile = OpenedFiles.active()?.let { d ->
                "A felhasználó által megnyitott aktív fájl: ${d.name} (${FileOpenSupport.kindLabel(d.k)}, ${d.ext.uppercase()}, ${FileOpenSupport.humanSize(d.size)})" +
                    (if (OpenedFiles.isDirty(d)) ", mentetlen változás" else "") +
                    (if (FileOpenSupport.canWriteText(d.name) || d.ext == "xlsx") ", írható" else ", csak olvasható")
            } ?: ""
        )
        // 1.0.16: a Byte-csapat közös feladattáblája a promptban (ha van rajta feladat)
        val board = Team.boardText()
        if (board.isNotBlank()) system += "\n\n" + board

        if (planNeeded) {
            return generatePlan(chatId, agent, s, model, system, history)
        }

        // 1.0.16: ha az utolsó felhasználói üzenet után jóváhagyott terv van, annak lépéseit pipáljuk
        val lastUserIdx = chat.messages.indexOfLast { it.role == "user" }
        val trackedPlanMsg = chat.messages.lastOrNull { it.plan?.status == "approved" }?.takeIf { pm -> chat.messages.indexOf(pm) > lastUserIdx }

        var asstId = newId("m")
        val placeholder = Message(id = asstId, role = "assistant", content = "", createdAt = System.currentTimeMillis(), streaming = true, model = model, via = if (kind == "live") "live" else "")
        appendMessage(chatId, placeholder)

        val accum = StringBuilder()
        val reasoningAcc = StringBuilder()
        val traces = ArrayList<ToolTrace>()
        val extraAtt = ArrayList<hu.treeai.android.model.Attachment>()
        val work = history.toMutableList()
        var totalIn = 0
        var totalOut = 0
        var finalText = ""
        var errorText = ""
        var rounds = 0
        val reasoning = Llm.normReasoning(chat.reasoning)
        val attempts = HashMap<String, Int>()          // 1.0.16: önellenőrzés – eszközönkénti próbaszám
        val verifyWarn = ArrayList<String>()           // 1.0.16: tartósan sikertelen lépések

        try {
            while (rounds < MAX_TOOL_ROUNDS) {
                rounds++
                currentCoroutineContext().ensureActive()
                // 1.0.8: a közbeszólás üzenetei (ha az eszközfutás alatt érkeztek) a következő kör bemenetébe
                for (it in Steer.drain(chatId)) work.add(LlmMessage("user", it.text, images = it.images))
                val turn = StringBuilder()
                var res: LlmResult? = null
                try {
                    res = Llm.complete(s, model, system, work, tools, reasoning = reasoning, cancelKey = chatId, onReasoning = { piece ->
                        reasoningAcc.append(piece)
                        streamingReasoning[chatId] = reasoningAcc.toString()
                    }) { delta ->
                        turn.append(delta)
                        streamingText[chatId] = accum.toString() + turn.toString()
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (!currentCoroutineContext().isActive) throw CancellationException("Leállítva")
                    if (!Steer.takeInterrupted(chatId)) throw e
                    res = null
                }
                if (res == null) {
                    // 1.0.8: közbeszólás – a félkész választ lezárjuk, és az új üzenettel folytatjuk
                    val partial = accum.toString().trimEnd()
                    updateMessage(chatId, asstId) {
                        it.copy(content = partial, streaming = false, tools = traces.toList(), attachments = extraAtt.toList(), reasoning = reasoningAcc.toString())
                    }
                    asstId = newId("m")
                    appendMessage(chatId, Message(id = asstId, role = "assistant", content = "", createdAt = System.currentTimeMillis(), streaming = true, model = model, via = if (kind == "live") "live" else ""))
                    accum.clear(); reasoningAcc.clear(); traces.clear(); extraAtt.clear()
                    streamingText[chatId] = ""
                    streamingReasoning.remove(chatId)
                    for (it in Steer.drain(chatId)) work.add(LlmMessage("user", it.text, images = it.images))
                    rounds--  // a közbeszólás nem számít eszközkörnek
                    continue
                }
                totalIn += res.tokensIn
                totalOut += res.tokensOut
                if (res.text.isNotBlank()) {
                    accum.append(res.text)
                    if (res.toolCalls.isNotEmpty()) accum.append("\n\n")
                }
                streamingText[chatId] = accum.toString().trimEnd()
                if (res.toolCalls.isEmpty()) {
                    finalText = accum.toString().trimEnd()
                    break
                }
                // Az asszisztens szövege + eszközhívások a következő kör bemenetébe
                work.add(LlmMessage("assistant", res.text, toolCalls = res.toolCalls))
                for (tc in res.toolCalls) {
                    currentCoroutineContext().ensureActive()
                    activeTool[chatId] = toolLabel(tc.name)
                    val t0 = System.currentTimeMillis()
                    val out = execTool(tc, agent.id, chatId)
                    val result = out.text
                    val ms = System.currentTimeMillis() - t0
                    traces.add(ToolTrace(tc.name, tc.arguments.take(4000), result.take(4000), ms, undoId = out.undoId, card = out.card))
                    out.attachment?.let { if (extraAtt.none { a -> a.path == it.path }) extraAtt.add(it) }
                    updateMessage(chatId, asstId) { it.copy(content = accum.toString().trimEnd(), tools = traces.toList(), attachments = extraAtt.toList(), reasoning = reasoningAcc.toString()) }
                    // 1.0.16: önjavító végrehajtás – minden lépés után ellenőrzés, hibánál újrapróbálás
                    var toolMsg = result
                    if (s.selfVerify) {
                        val vargs: JsonObject = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(tc.arguments.ifBlank { "{}" }) as? JsonObject }.getOrNull() ?: JsonObject(emptyMap())
                        val verdict = Verify.check(tc.name, vargs, result) { pth -> Db.resolveInWorkspace(agent.id, pth)?.exists() == true }
                        if (!verdict.ok) {
                            val n = (attempts[tc.name] ?: 0) + 1
                            attempts[tc.name] = n
                            if (n <= s.verifyRetries) {
                                toolMsg = result + "\n\n⚠️ Ellenőrzés: a művelet nem tűnik sikeresnek (${verdict.reason}). Javítsd a hibát, vagy próbáld újra más úton, mielőtt továbblépsz. (Újrapróbálkozás $n/${s.verifyRetries})"
                            } else {
                                toolMsg = result + "\n\n⚠️ Ellenőrzés: a művelet ismételten nem sikerült (${verdict.reason}). Ne próbáld tovább ugyanígy; írd le a felhasználónak, mi akadt el."
                                if (verifyWarn.size < 4) verifyWarn.add("${tc.name}: ${verdict.reason}")
                            }
                        }
                    }
                    work.add(LlmMessage("tool", toolMsg.take(24000), toolCallId = tc.id, toolName = tc.name))
                }
                activeTool.remove(chatId)
                if (trackedPlanMsg != null) tickPlan(chatId, trackedPlanMsg.id)
            }
            if (rounds >= MAX_TOOL_ROUNDS) {
                finalText = accum.toString().trimEnd()
                if (finalText.isEmpty()) finalText = "A feladat túl sok lépést igényelt, ezért itt megálltam. Pontosítsd a kérést, vagy folytassam?"
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            errorText = e.message ?: e.javaClass.simpleName
            finalText = accum.toString().trimEnd()
        }

        val cost = Llm.costOf(s, totalIn, totalOut, hu.treeai.android.llm.Providers.displayModel(model))
        updateMessage(chatId, asstId) {
            it.copy(content = finalText, streaming = false, tokensIn = totalIn, tokensOut = totalOut, costUsd = cost, error = errorText, tools = traces.toList(), attachments = extraAtt.toList(), reasoning = reasoningAcc.toString())
        }
        if (trackedPlanMsg != null && errorText.isEmpty()) completePlan(chatId, trackedPlanMsg.id)
        if (verifyWarn.isNotEmpty() && errorText.isEmpty()) {
            appendMessage(chatId, Message(id = newId("m"), role = "info", content = "⚠️ Ellenőrzés: néhány lépés nem sikerült – " + verifyWarn.joinToString("; ").take(300), createdAt = System.currentTimeMillis()))
        }
        if (totalIn > 0 || totalOut > 0) {
            Db.addUsage(UsageRecord(ts = System.currentTimeMillis(), model = hu.treeai.android.llm.Providers.displayModel(model), agentId = agent.id, tokensIn = totalIn, tokensOut = totalOut, costUsd = cost, kind = kind))
            BudgetChecker.check(s, chatId = chatId)
        }
        // 1.0.16: automatikus memória – a felhasználó üzeneteiből kiemelt tartós tények
        if (settings.memoryAuto) {
            val cur = Db.chat(chatId)
            if (cur != null) {
                val added = Memory.autoExtract(chatId, agent.id, cur.messages.filter { it.role == "user" }.map { it.id to it.content }, settings)
                if (added.isNotEmpty()) {
                    appendMessage(chatId, Message(id = newId("m"), role = "info", content = "🧠 Megjegyeztem a memóriába: " + added.joinToString("; ") { "„$it”" }.take(400), createdAt = System.currentTimeMillis()))
                }
            }
        }
        val ch = Db.chat(chatId)
        if (ch != null && settings.autoTitle && ch.title == "Új beszélgetés") {
            val firstUser = ch.messages.firstOrNull { it.role == "user" }?.content.orEmpty()
            if (firstUser.isNotBlank()) Db.saveChat(ch.copy(title = autoTitle(firstUser)))
        }
        return finalText
    }

    /* -------------------------------- terv mód -------------------------------- */

    private fun needsPlan(chat: Conversation, s: Settings): Boolean {
        val lastUser = chat.messages.lastOrNull { it.role == "user" } ?: return false
        val lastPlanMsg = chat.messages.lastOrNull { it.plan != null }
        // Ha az utolsó jóváhagyott terv után még nincs asszisztens-válasz, akkor a végrehajtás következik.
        if (lastPlanMsg != null && lastPlanMsg.plan?.status == "approved" && chat.messages.indexOf(lastPlanMsg) > chat.messages.indexOf(lastUser)) return false
        if (chat.messages.lastOrNull()?.role == "plan") return false
        // 1.0.16: a kifejezett beállítás (terv mód be/ki a chatben) az első; utána a „ne kérdezz, csak csináld”
        if (chat.planMode != null) return chat.planMode
        if (s.justDo) return false
        return s.planAuto && lastUser.content.length > 140
    }

    private suspend fun generatePlan(chatId: String, agent: Agent, s: Settings, model: String, system: String, history: List<LlmMessage>): String {
        val chat = Db.chat(chatId)
        val res = Llm.complete(s, model, system, history, emptyList(), reasoning = Llm.normReasoning(chat?.reasoning), cancelKey = chatId) { }
        val parsed = Prompt.parsePlanJsonFull(res.text)
        val cost = Llm.costOf(s, res.tokensIn, res.tokensOut, hu.treeai.android.llm.Providers.displayModel(model))
        if (parsed == null) {
            // Nem sikerült tervet készíteni: sima válaszként jelenítjük meg.
            val msg = Message(id = newId("m"), role = "assistant", content = res.text.trim(), createdAt = System.currentTimeMillis(), model = model, tokensIn = res.tokensIn, tokensOut = res.tokensOut, costUsd = cost)
            appendMessage(chatId, msg)
            if (res.tokensIn > 0) { Db.addUsage(UsageRecord(System.currentTimeMillis(), model, agent.id, res.tokensIn, res.tokensOut, cost, "chat")); BudgetChecker.check(s, chatId = chatId) }
            return msg.content
        }
        val plan = parsed.copy(id = newId("p"), status = "pending", progress = 0)
        val msg = Message(id = newId("m"), role = "plan", content = "", createdAt = System.currentTimeMillis(), plan = plan, model = model, tokensIn = res.tokensIn, tokensOut = res.tokensOut, costUsd = cost)
        appendMessage(chatId, msg)
        if (res.tokensIn > 0) { Db.addUsage(UsageRecord(System.currentTimeMillis(), model, agent.id, res.tokensIn, res.tokensOut, cost, "chat")); BudgetChecker.check(s, chatId = chatId) }
        return ""
    }

    /* ------------------------------ eszközhívások ----------------------------- */

    suspend fun execTool(tc: ToolCall, agentId: String, conversationId: String = ""): ToolOutcome {
        val args: JsonObject = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(tc.arguments.ifBlank { "{}" }) as? JsonObject }.getOrNull() ?: JsonObject(emptyMap())
        val mcpRef = Mcp.parseToolName(tc.name)
        if (mcpRef != null) return ToolOutcome(Mcp.call(mcpRef.first, mcpRef.second, args))
        return Tools.runTool(tc.name, args, agentId, conversationId)
    }

    fun toolLabel(name: String): String {
        val mcp = Mcp.parseToolName(name)
        if (mcp != null) return "🔌 ${mcp.second}…"
        return when (name) {
            "open_app" -> "📱 App megnyitása…"
            "open_url" -> "🌐 Weboldal megnyitása…"
            "open_panel" -> "🪟 Panel megnyitása…"
            "web_search" -> "🔎 Internetes keresés…"
            "fetch_url" -> "📄 Weboldal olvasása…"
            "get_location" -> "📍 Helymeghatározás…"
            "get_weather" -> "🌤️ Időjárás lekérése…"
            "add_calendar_event" -> "📅 Naptáresemény…"
            "list_calendar_events" -> "📅 Naptár olvasása…"
            "send_email" -> "✉️ E-mail…"
            "call" -> "📞 Hívás…"
            "set_alarm" -> "⏰ Ébresztő…"
            "notify" -> "🔔 Értesítés…"
            "speak" -> "🔊 Felolvasás…"
            "share_text" -> "📤 Megosztás…"
            "take_note" -> "📝 Jegyzet mentése…"
            "search_notes" -> "📝 Jegyzet keresése…"
            "list_files" -> "📁 Fájlok listázása…"
            "read_file" -> "📄 Fájl olvasása…"
            "write_file" -> "✏️ Fájl írása…"
            "remember" -> "🧠 Memória…"
            "run_background_task" -> "⚙️ Háttérfeladat indítása…"
            "add_schedule" -> "⏰ Ütemezés…"
            "create_knowledge" -> "📚 Fájltudás…"
            "shop_search" -> "🛒 Áruházak keresése…"
            "shop_product" -> "🏷️ Termékoldal olvasása…"
            "basket_add" -> "🧺 Termék a kosárba…"
            "basket_update" -> "🧺 Kosár módosítása…"
            "basket_remove" -> "🧺 Tétel törlése a kosárból…"
            "basket_show" -> "🧺 Kosár összegzése…"
            "basket_clear" -> "🧺 Kosár ürítése…"
            "shop_profile" -> "💳 Fizetési adatok ellenőrzése…"
            "shop_setup" -> "💳 Titkos adatlap megnyitása…"
            "basket_checkout" -> "🧾 Bevásárlás előkészítése…"
            "ocr_file" -> "🔍 Szövegfelismerés (OCR)…"
            "delete_file" -> "🗑️ Fájl törlése…"
            "search_files" -> "🔎 Keresés a fájlokban…"
            "note_read" -> "📝 Jegyzet olvasása…"
            "note_update" -> "📝 Jegyzet módosítása…"
            "fk_list" -> "📚 Fájltudás listázása…"
            "fk_read" -> "📚 Fájltudás olvasása…"
            "fk_write" -> "📚 Fájltudás írása…"
            "memory_list" -> "🧠 Memória listázása…"
            "memory_remove" -> "🧠 Memória törlése…"
            "task_list" -> "⚙️ Feladatok listázása…"
            "task_status" -> "⚙️ Feladat állapota…"
            "task_cancel" -> "⏹️ Feladat megszakítása…"
            "macro_list" -> "🔁 Makrók listázása…"
            "macro_run" -> "▶️ Makró futtatása…"
            "undo_last" -> "↩️ Visszavonás…"
            "undo_list" -> "↩️ Visszavonható műveletek…"
            "watch_add" -> "👀 Mappafigyelő beállítása…"
            "watch_list" -> "👀 Mappafigyelők listázása…"
            "watch_remove" -> "👀 Mappafigyelő törlése…"
            "watch_toggle" -> "👀 Mappafigyelő ki/be…"
            "watch_scan" -> "👀 Mappák ellenőrzése…"
            "fx_rates" -> "💱 Árfolyamok lekérése…"
            "route_plan" -> "🗺️ Útvonaltervezés…"
            "generate_image" -> "🎨 Kép készítése…"
            "regenerate_image" -> "🎨 Kép átgenerálása…"
            "make_chart" -> "📊 Diagram készítése…"
            "list_archive" -> "🗜️ Csomag tartalmának olvasása…"
            "extract_archive" -> "🗜️ Csomag kibontása…"
            "edit_in_archive" -> "🗜️ Csomag szerkesztése…"
            "add_to_archive" -> "🗜️ Fájl hozzáadása a csomaghoz…"
            "delete_from_archive" -> "🗜️ Törlés a csomagból…"
            "image_edit" -> "🖼️ Kép szerkesztése…"
            "create_app" -> "📱 TreeApp készítése…"
            "build_app" -> "📱 TreeApp fordítása…"
            "install_app" -> "📱 TreeApp telepítése…"
            "list_apps" -> "📱 TreeAppok listázása…"
            "publish_app" -> "📱 TreeApp közzététele…"
            "unpublish_app" -> "📱 TreeApp visszavonása…"
            "publish_page" -> "🧩 Oldal közzététele…"
            "unpublish_page" -> "🧩 Oldal visszavonása…"
            "list_pages" -> "🧩 Oldalak listázása…"
            "publish_game" -> "🎮 Játék közzététele…"
            "team_add_task" -> "🧑‍🤝‍🧑 Csapatfeladat felvétele…"
            "team_board" -> "🧑‍🤝‍🧑 Csapattábla…"
            "team_assign" -> "🧑‍🤝‍🧑 Feladat kiosztása…"
            "team_run" -> "🧑‍🤝‍🧑 Csapatfutás…"
            "team_remove_task" -> "🧑‍🤝‍🧑 Csapatfeladat törlése…"
            "job_start" -> "⚙️ Háttérfeladat indítása…"
            "job_list" -> "⚙️ Háttérfeladatok listázása…"
            "job_status" -> "⚙️ Háttérfeladat állapota…"
            "job_cancel" -> "⏹️ Háttérfeladat megszakítása…"
            "job_resume" -> "▶️ Háttérfeladat újraindítása…"
            "macro_record_start" -> "🔴 Makró felvétele…"
            "macro_record_stop" -> "⏹️ Makró felvételének leállítása…"
            "list_projects" -> "📁 Projektek listázása…"
            "list_project_files" -> "📁 Projektfájlok listázása…"
            "open_project" -> "📁 Projekt megnyitása…"
            "preview_file" -> "👁️ Fájl előnézete…"
            "battery_status" -> "🔋 Akkumulátor állapota…"
            "device_info" -> "📱 Eszköz adatai…"
            "read_notifications" -> "🔔 Értesítések olvasása…"
            "send_sms" -> "💬 SMS küldése…"
            "calendar_update_event" -> "📅 Naptáresemény módosítása…"
            "calendar_delete_event" -> "📅 Naptáresemény törlése…"
            "tree_docs_list" -> "📄 TreeDocs listázása…"
            "tree_docs_read" -> "📄 TreeDocs olvasása…"
            "tree_slides_list" -> "📑 TreeSlides listázása…"
            "tree_slides_read" -> "📑 TreeSlides olvasása…"
            "unpublish_game" -> "🎮 Játék visszavonása…"
            else -> "⚙️ $name…"
        }
    }

    /* ----------------------------- üzenetépítés ------------------------------ */

    fun buildLlmMessages(chat: Conversation): List<LlmMessage> {
        val out = ArrayList<LlmMessage>()
        for (m in chat.messages) {
            when (m.role) {
                "user" -> {
                    val imgs = m.attachments.filter { it.kind == "image" && it.path.isNotEmpty() }.mapNotNull { fileToDataUrl(it.path) }
                    var text = m.content
                    val files = m.attachments.filter { it.kind != "image" }
                    if (files.isNotEmpty()) text += (if (text.isBlank()) "" else "\n\n") + "[Mellékletek: " + files.joinToString(", ") { it.name } + "]"
                    out.add(LlmMessage("user", text.trim(), images = imgs))
                }
                "assistant" -> {
                    if (m.content.isBlank() && m.tools.isEmpty()) continue
                    val calls = m.tools.mapIndexed { i, t -> ToolCall("${m.id}_$i", t.name, t.args.ifBlank { "{}" }) }
                    out.add(LlmMessage("assistant", m.content, toolCalls = calls))
                    m.tools.forEachIndexed { i, t -> out.add(LlmMessage("tool", t.result, toolCallId = "${m.id}_$i", toolName = t.name)) }
                }
                else -> {}
            }
        }
        if (out.size > 60) {
            var start = out.size - 60
            while (start < out.size && out[start].role != "user") start++
            return if (start < out.size) out.subList(start, out.size).toList() else out.takeLast(60)
        }
        return out
    }

    /** Modellprecedencia: beszélgetés, ügynök, globális beállítás, szolgáltatói alapérték. */
    fun selectedModel(conversation: Conversation, agent: Agent, settings: Settings): String =
        conversation.model.ifBlank { agent.model.ifBlank { settings.model.ifBlank {
            hu.treeai.android.llm.Providers.presetOf(settings).models.firstOrNull() ?: Llm.defaultModel(settings.provider)
        } } }

    private fun fileToDataUrl(path: String): String? {
        return runCatching {
            val f = File(path)
            if (!f.exists() || f.length() > 6_000_000) return null
            val ext = f.extension.lowercase()
            val mime = when (ext) {
                "png" -> "image/png"; "webp" -> "image/webp"; "gif" -> "image/gif"; else -> "image/jpeg"
            }
            "data:$mime;base64," + b64(f.readBytes())
        }.getOrNull()
    }

    private fun lastUserText(chat: Conversation): String = chat.messages.lastOrNull { it.role == "user" }?.content.orEmpty()

    /* ------------------------------- segédek --------------------------------- */

    private fun appendMessage(chatId: String, msg: Message) {
        val c = Db.chat(chatId) ?: return
        Db.saveChat(c.copy(messages = c.messages + msg, updatedAt = System.currentTimeMillis()))
    }

    private fun updateMessage(chatId: String, msgId: String, transform: (Message) -> Message) {
        val c = Db.chat(chatId) ?: return
        val i = c.messages.indexOfFirst { it.id == msgId }
        if (i < 0) return
        val msgs = c.messages.toMutableList()
        msgs[i] = transform(msgs[i])
        Db.saveChat(c.copy(messages = msgs, updatedAt = System.currentTimeMillis()))
    }

    /* ----------------------------- költségkeret ------------------------------- */

    object BudgetChecker {
        fun monthSpend(now: Long = System.currentTimeMillis()): Double {
            val cal = java.util.Calendar.getInstance().apply { timeInMillis = now; set(java.util.Calendar.DAY_OF_MONTH, 1); set(java.util.Calendar.HOUR_OF_DAY, 0); set(java.util.Calendar.MINUTE, 0); set(java.util.Calendar.SECOND, 0); set(java.util.Calendar.MILLISECOND, 0) }
            val start = cal.timeInMillis
            return Db.usage.filter { it.ts >= start }.sumOf { it.costUsd }
        }

        /**
         * 1.0.16: a keret átlépésekor (80% / 100%) értesítés ÉS chat-üzenet is megy (ha van chatId).
         * Visszaad: a figyelmeztető szöveg (vagy null, ha nincs új jelzés).
         */
        fun check(s: Settings, now: Long = System.currentTimeMillis(), chatId: String = ""): String? {
            if (s.budgetLimitUsd <= 0.0) return null
            val spend = monthSpend(now)
            val ratio = spend / s.budgetLimitUsd
            val cal = java.util.Calendar.getInstance().apply { timeInMillis = now }
            val key = String.format("%04d-%02d", cal.get(java.util.Calendar.YEAR), cal.get(java.util.Calendar.MONTH) + 1)
            var warn: String? = null
            if (ratio >= 1.0 && Kv.get("budget_$key") != "100") {
                Kv.put("budget_$key", "100")
                notifyBudget("Elérted a havi költségkeretet", "A becsült költség ebben a hónapban ${fmtUsd(spend)}, a keret ${fmtUsd(s.budgetLimitUsd)}.")
                warn = "⚠️ Elérted a havi költségkeretet: a becsült költség ebben a hónapban ${fmtUsd(spend)}, a keret ${fmtUsd(s.budgetLimitUsd)}. A további hívások díjkötelesek lehetnek – érdemes lehet megemelni a keretet a Beállításokban."
            } else if (ratio >= 0.8 && Kv.get("budget_$key").isNullOrEmpty()) {
                Kv.put("budget_$key", "80")
                notifyBudget("Havi költségkeret 80%-a", "A becsült költség ebben a hónapban ${fmtUsd(spend)} a ${fmtUsd(s.budgetLimitUsd)} keretből.")
                warn = "⚠️ A havi költségkeret 80%-ánál jársz: eddig ${fmtUsd(spend)} a ${fmtUsd(s.budgetLimitUsd)} keretből."
            }
            if (warn != null && chatId.isNotBlank()) appendMessage(chatId, Message(id = newId("m"), role = "info", content = warn, createdAt = now))
            return warn
        }

        private fun notifyBudget(title: String, body: String) {
            if (!Db.settings.value.notifications) return
            runCatching { Notify.post(AppHost.ctx(), title, body, 9001) }
        }
    }

    /** Egy háttérfeladat lefuttatása (a TaskRunner hívja). */
    suspend fun runTask(taskId: String, notify: Boolean = true): TaskItem? {
        val t0 = Db.task(taskId) ?: return null
        val agent = Db.agent(t0.agentId) ?: Db.byte()
        var t = t0.copy(status = "running", startedAt = System.currentTimeMillis())
        Db.saveTask(t)
        var chat = Db.chat(t.conversationId)
        if (chat == null) {
            chat = Db.newChat(agent.id, autoTitle(t.title.ifBlank { t.prompt }))
            chat = chat.copy(messages = listOf(Message(id = newId("m"), role = "user", content = t.prompt, createdAt = System.currentTimeMillis())))
            Db.saveChat(chat)
            t = t.copy(conversationId = chat.id)
            Db.saveTask(t)
        }
        running[chat.id] = true
        var result = ""
        var err = ""
        try {
            result = runConversation(chat.id, kind = "task")
        } catch (e: CancellationException) {
            err = "Megszakítva"
            throw e
        } catch (e: Exception) {
            err = e.message ?: e.javaClass.simpleName
        } finally {
            running.remove(chat.id)
            streamingText.remove(chat.id)
            activeTool.remove(chat.id)
        }
        val failed = err.isNotEmpty() && result.isBlank()
        val updated = (Db.task(taskId) ?: t).copy(
            status = if (failed) "failed" else "done", finishedAt = System.currentTimeMillis(),
            result = result.take(4000), error = err
        )
        Db.saveTask(updated)
        if (notify) notifyTaskDone(updated, agent.name)
        return updated
    }

    /** A háttérfeladat kész-értesítése (az ütemező is ezt hívja, ha a feltétel teljesült). */
    fun notifyTaskDone(t: TaskItem, agentName: String) {
        val s = Db.settings.value
        if (!s.notifications) return
        runCatching {
            val title = if (t.status == "done") "✅ $agentName kész: ${t.title.ifBlank { "háttérfeladat" }}" else "⚠️ $agentName: ${t.title.ifBlank { "háttérfeladat" }}"
            val body = (if (t.status == "done") t.result else t.error.ifBlank { t.result }).ifBlank { "A feladat befejeződött." }
            Notify.post(AppHost.ctx(), title, truncate(singleLine(body), 300), id = 7000 + (t.id.hashCode() and 0x3ff), channel = Notify.CHANNEL_TASKS, intent = IntentFactory.openChat(AppHost.ctx(), t.conversationId))
        }
    }

    /** Új feladat indítása és futtatása a háttérben. */
    fun launchTask(agentId: String, prompt: String, title: String = ""): TaskItem {
        val t = TaskItem(id = newId("t"), agentId = agentId, prompt = prompt, title = title.ifBlank { autoTitle(prompt) }, createdAt = System.currentTimeMillis())
        Db.saveTask(t)
        TaskRunner.enqueue(t.id)
        return t
    }

    /** Az ügynökhöz tartozó legutóbbi (vagy új) beszélgetés azonosítója. */
    fun conversationFor(agentId: String, createIfNone: Boolean = true): String? {
        val existing = Db.chatsOf(agentId).firstOrNull()
        if (existing != null) return existing.id
        return if (createIfNone) Db.newChat(agentId).id else null
    }

    /**
     * Elágazás: a megadott üzenetig (vele együtt) minden üzenetet átmásol egy új beszélgetésbe.
     * Az eredeti beszélgetés változatlan marad. Visszatérés: az új beszélgetés azonosítója (vagy null).
     */
    fun branchChat(chatId: String, messageId: String): String? {
        val src = Db.chat(chatId) ?: return null
        val branch = Branch.copyUpTo(src, messageId, System.currentTimeMillis()) { prefix -> newId(prefix) } ?: return null
        Db.saveChat(branch)
        return branch.id
    }
}

/** A háttérfeladatok futtatója. */
object TaskRunner {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val active = ConcurrentHashMap.newKeySet<String>()
    private val jobs = ConcurrentHashMap<String, Job>()
    private val queued = AtomicBoolean(false)

    fun enqueue(taskId: String) {
        if (active.contains(taskId)) return
        val job = scope.launch {
            if (!active.add(taskId)) return@launch
            try { Engine.runTask(taskId) } catch (e: CancellationException) { } catch (e: Exception) { Db.log("TaskRunner: ${e.message}", "error") }
            finally { active.remove(taskId); jobs.remove(taskId) }
        }
        jobs[taskId] = job
    }

    /** Egy futó vagy várakozó feladat megszakítása. */
    fun cancel(taskId: String) {
        val t = Db.task(taskId) ?: return
        if (t.status != "queued" && t.status != "running") return
        Db.saveTask(t.copy(status = "cancelled", finishedAt = System.currentTimeMillis(), error = "Megszakítva"))
        jobs[taskId]?.cancel()
        jobs.remove(taskId)
        active.remove(taskId)
        if (t.conversationId.isNotBlank()) Engine.stop(t.conversationId)
    }

    /** Az app indulásakor a félbeszakadt (futó/queued) feladatokat újraindítja. */
    fun resumePending() {
        scope.launch {
            for (t in Db.tasks.filter { it.status == "running" || it.status == "queued" }.sortedBy { it.createdAt }) {
                enqueue(t.id)
            }
        }
    }
}
