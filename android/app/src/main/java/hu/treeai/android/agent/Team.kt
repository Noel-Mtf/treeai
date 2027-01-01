package hu.treeai.android.agent

import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.model.Agent
import hu.treeai.android.model.TaskItem
import hu.treeai.android.model.TeamTask
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.ConcurrentHashMap

/**
 * 1.0.16 – Byte-csapat: több TreeByte közös feladattáblán dolgozik (a laptopos src/main/team.js párja).
 *
 * A tábla a Db.team listában él (perzisztens). Egy feladat: cím, leírás, felelős TreeByte,
 * állapot (todo | doing | done | error), eredmény. A TreeBit is adhat munkát a táblára, a csapat
 * a saját beszélgetésében („Csapat: <cím>”) dolgozik, és az eredmény a csapattáblán és a chatben is látszik.
 */
object Team {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val active = ConcurrentHashMap.newKeySet<String>()

    fun board(): List<TeamTask> = Db.team.toList()

    data class Stats(val todo: Int, val doing: Int, val done: Int, val error: Int, val total: Int)

    fun stats(): Stats {
        val b = board()
        return Stats(b.count { it.status == "todo" }, b.count { it.status == "doing" }, b.count { it.status == "done" }, b.count { it.status == "error" }, b.size)
    }

    /** Csak TreeByte lehet felelős (a TreeBit mindenes asszisztens, nem kap csapatmunkát). */
    fun bytes(): List<Agent> = Db.agents.filter { it.kind == "byte" }

    fun byteById(id: String): Agent? = Db.agents.firstOrNull { it.id == id && it.kind == "byte" }

    fun findByte(ref: String): Agent? {
        val r = ref.trim()
        if (r.isEmpty()) return null
        val all = Db.agents
        return all.firstOrNull { it.id == r && it.kind == "byte" }
            ?: all.firstOrNull { it.kind == "byte" && it.name.equals(r, ignoreCase = true) }
            ?: all.firstOrNull { it.kind == "byte" && it.name.startsWith(r, ignoreCase = true) }
    }

    /** A legkevésbé terhelt TreeByte (a nyitott feladatok száma alapján). */
    fun pickAssignee(): String {
        val bs = bytes()
        if (bs.isEmpty()) return ""
        val load = board().filter { it.status == "todo" || it.status == "doing" }.groupingBy { it.assignee }.eachCount()
        return bs.minByOrNull { load[it.id] ?: 0 }?.id ?: ""
    }

    fun addTask(title: String, brief: String = "", assignee: String = "", createdBy: String = "user"): TeamTask? {
        val t = title.trim().ifBlank { brief.lineSequence().firstOrNull()?.trim().orEmpty().take(80) }
        if (t.isEmpty()) return null
        val now = System.currentTimeMillis()
        val who = if (assignee.isNotBlank()) (findByte(assignee)?.id ?: pickAssignee()) else pickAssignee()
        val task = TeamTask(id = newId("tt"), title = t.take(160), brief = brief.trim().take(4000), assignee = who, status = "todo", createdBy = createdBy, createdAt = now, updatedAt = now)
        Db.saveTeam(task)
        return task
    }

    /** Feladat kiosztása egy TreeByte-nak (név, névrészlet vagy azonosító). Visszaad: emberi üzenet. */
    fun assignTask(id: String, ref: String): String {
        val t = Db.teamTask(id) ?: return "Nincs ilyen csapatfeladat."
        val target = if (ref.isBlank()) byteById(pickAssignee()) else findByte(ref)
        if (target == null) {
            val named = Db.agents.firstOrNull { it.name.equals(ref.trim(), ignoreCase = true) }
            return if (named != null && named.kind != "byte") "Csak TreeByte kaphat munkát a csapattáblán." else "Nincs ilyen ügynök."
        }
        if (t.status == "doing") return "A(z) „${t.title}” feladat most épp fut, előbb várd meg vagy szakítsd meg."
        Db.saveTeam(t.copy(assignee = target.id, updatedAt = System.currentTimeMillis()))
        return "A(z) „${t.title}” feladat mostantól ${target.name}é."
    }

    /** Egy feladat lefuttatása a kiosztott TreeByte-kal, a saját csapat-beszélgetésében. */
    fun runTask(id: String): TeamTask? {
        val t0 = Db.teamTask(id) ?: return null
        if (t0.status == "doing" || active.contains(id)) return t0
        val agent = byteById(t0.assignee) ?: byteById(pickAssignee()) ?: return null
        val now = System.currentTimeMillis()
        val t = t0.copy(assignee = agent.id, status = "doing", startedAt = now, finishedAt = 0L, error = "", updatedAt = now)
        Db.saveTeam(t)
        if (!active.add(id)) return t
        scope.launch {
            try {
                val task = TaskItem(id = newId("t"), agentId = agent.id, prompt = promptFor(t), title = "Csapat: ${t.title}", createdAt = System.currentTimeMillis())
                Db.saveTask(task)
                val done = Engine.runTask(task.id, notify = false)
                val cur = Db.teamTask(id) ?: return@launch
                val ok = done != null && done.status == "done"
                Db.saveTeam(cur.copy(
                    status = if (ok) "done" else "error",
                    result = (done?.result ?: "").take(4000),
                    error = if (ok) "" else (done?.error?.ifBlank { "A feladat nem fejeződött be." } ?: "A feladat nem indult el."),
                    conversationId = done?.conversationId ?: cur.conversationId,
                    finishedAt = System.currentTimeMillis(), updatedAt = System.currentTimeMillis()
                ))
            } catch (e: CancellationException) {
                Db.log("Team runTask megszakítva: ${t.title}", "info")
            } catch (e: Exception) {
                val cur = Db.teamTask(id)
                if (cur != null) Db.saveTeam(cur.copy(status = "error", error = e.message ?: e.javaClass.simpleName, finishedAt = System.currentTimeMillis(), updatedAt = System.currentTimeMillis()))
            } finally {
                active.remove(id)
            }
        }
        return t
    }

    private fun promptFor(t: TeamTask): String {
        val sb = StringBuilder()
        sb.append("Csapatfeladat a közös feladattábláról: „").append(t.title).append("”.\n")
        if (t.brief.isNotBlank()) sb.append("Leírás: ").append(t.brief).append("\n")
        sb.append("Dolgozz önállóan, a rendelkezésre álló eszközökkel. A végén adj egy tömör, önálló összefoglalót az eredményről, mert ez a csapattáblára és a megbízó elé kerül.")
        return sb.toString()
    }

    /** A táblán lévő nyitott (todo vagy hibás) feladatok futtatása, legfeljebb `parallel` egyszerre. */
    fun runBoard(parallel: Int = 3): Int {
        val open = board().filter { (it.status == "todo" || it.status == "error") && !active.contains(it.id) }
        if (open.isEmpty()) return 0
        val sem = Semaphore(parallel.coerceAtLeast(1))
        scope.launch {
            coroutineScope {
                open.map { t ->
                    async {
                        sem.withPermit {
                            val started = runTask(t.id)
                            if (started != null) awaitTask(t.id, 10 * 60_000L)
                        }
                    }
                }.awaitAll()
            }
        }
        return open.size
    }

    private suspend fun awaitTask(id: String, timeoutMs: Long) {
        withTimeoutOrNull(timeoutMs) {
            while (active.contains(id)) kotlinx.coroutines.delay(250)
        }
    }

    /** Egy feladat futtatása és megvárása (max timeoutMs); visszaadja a frissült feladatot. */
    suspend fun runAndWait(id: String, timeoutMs: Long = 90_000L): TeamTask? {
        val started = runTask(id) ?: return null
        if (started.status == "doing") awaitTask(id, timeoutMs)
        return Db.teamTask(id)
    }

    fun removeTask(id: String): Boolean {
        if (Db.teamTask(id) == null) return false
        Db.deleteTeam(id)
        return true
    }

    fun clearDone(): Int {
        val done = board().filter { it.status == "done" || it.status == "error" }
        for (t in done) Db.deleteTeam(t.id)
        return done.size
    }

    fun assigneeName(t: TeamTask): String = byteById(t.assignee)?.name ?: "Nincs kiosztva"

    fun statusLabel(status: String): String = when (status) {
        "todo" -> "Várakozik"
        "doing" -> "Folyamatban"
        "done" -> "Kész"
        "error" -> "Hiba"
        else -> status
    }

    /** A csapattábla szöveges összefoglalója a rendszerprompthoz (üres táblánál üres szöveg). */
    fun boardText(): String {
        val b = board()
        if (b.isEmpty()) return ""
        val st = stats()
        val sb = StringBuilder()
        sb.append("## Byte-csapat feladattábla\n")
        sb.append("A csapat közös feladatlistája (összesen ${st.total}: ${st.todo} várakozik, ${st.doing} folyamatban, ${st.done} kész, ${st.error} hibás). ")
        sb.append("Eszközök: team_board (tábla), team_add_task (új feladat felvétele), team_assign (kiosztás TreeByte-nak), team_run (futtatás), team_remove_task (törlés). ")
        sb.append("Ha a felhasználó olyan munkát ad, amit egy TreeByte el tud végezni, tedd fel a táblára és oszd ki neki; te (TreeBit) is dolgozhatsz a tábláról, de felelős csak TreeByte lehet.\n")
        for (t in b.take(30)) {
            sb.append("- [").append(statusLabel(t.status)).append("] „").append(t.title).append("” – felelős: ").append(assigneeName(t))
            if (t.brief.isNotBlank()) sb.append(" – ").append(t.brief.replace(Regex("\\s+"), " ").take(200))
            if (t.status == "done" && t.result.isNotBlank()) sb.append(" – eredmény: ").append(t.result.replace(Regex("\\s+"), " ").take(200))
            if (t.status == "error" && t.error.isNotBlank()) sb.append(" – hiba: ").append(t.error.replace(Regex("\\s+"), " ").take(160))
            sb.append('\n')
        }
        return sb.toString().trim()
    }
}
