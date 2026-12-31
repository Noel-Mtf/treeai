package hu.treeai.android.agent
import hu.treeai.android.data.Db
import hu.treeai.android.llm.LlmTool
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.JsonPrimitive
/**
 * A Byte-csapat közös feladattáblájának eszközei (1.0.16). Minden TreeBit és TreeByte
 * ugyanazt a táblát látja: a TreeBit munkát adhat a TreeByte-oknak, a csapatvezető
 * szétosztja a feladatokat, a TreeByte-ok párhuzamosan dolgoznak, az eredmény a táblán van.
 */
object TeamTools {
    fun definitions(): List<LlmTool> = listOf(
        LlmTool("team_board", "A Byte-csapat közös feladattáblája: ki min dolgozik, milyen állapotban van, mi az eredmény.", schema(emptyMap())),
        LlmTool("team_add_task", "Új feladat felvétele a Byte-csapat közös táblájára. A TreeByte-ok ezt követően párhuzamosan dolgozhatnak rajta.", schema(mapOf(
            "title" to tStr("A feladat rövid címe"),
            "brief" to tStr("A részletes leírás: mit kell megoldani, milyen eredménnyel"),
            "assignee" to tStr("A felelős TreeByte neve vagy azonosítója (ha elmarad, a csapatvezető osztja ki)")
        ), listOf("title"))),
        LlmTool("team_assign", "Egy csapattábla-feladat hozzárendelése egy TreeByte-hoz.", schema(mapOf(
            "id" to tStr("A feladat azonosítója (a team_board adja) vagy a címe"),
            "agent" to tStr("A TreeByte neve vagy azonosítója")
        ), listOf("id", "agent"))),
        LlmTool("team_run", "Egy csapattábla-feladat futtatása: a felelős TreeByte saját beszélgetésben dolgozik rajta, és az eredmény a táblára kerül.", schema(mapOf(
            "id" to tStr("A feladat azonosítója vagy címe"),
            "wait" to tBool("Ha igaz, megvárom az eredményt (alapértelmezés: igaz)")
        ), listOf("id"))),
        LlmTool("team_remove_task", "Egy feladat törlése a Byte-csapat táblájáról.", schema(mapOf(
            "id" to tStr("A feladat azonosítója vagy címe")
        ), listOf("id")))
    )
    private fun findTask(ref: String) = Db.team.firstOrNull { it.id == ref }
        ?: Db.team.firstOrNull { it.title.equals(ref.trim(), true) }
        ?: Db.team.firstOrNull { it.title.contains(ref.trim(), true) }
    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "team_board" -> withContext(Dispatchers.IO) {
            val rows = Team.board()
            if (rows.isEmpty()) "A csapattábla üres. A team_add_task eszközzel vehetsz fel munkát a TreeByte-oknak."
            else buildString {
                append(Team.boardText()).append('\n')
                for (t in rows) {
                    append("- [").append(Team.statusLabel(t.status)).append("] ").append(t.id).append(" · ").append(t.title)
                    if (t.assignee.isNotBlank()) append(" → ").append(Team.assigneeName(t))
                    if (t.result.isNotBlank()) append(" · Eredmény: ").append(t.result.replace(Regex("\\s+"), " ").take(180))
                    if (t.error.isNotBlank()) append(" · Hiba: ").append(t.error.replace(Regex("\\s+"), " ").take(120))
                    append('\n')
                }
            }
        }
        "team_add_task" -> withContext(Dispatchers.IO) {
            val title = args.s("title").trim()
            if (title.isBlank()) return@withContext "Adj nevet a feladatnak."
            val by = if (agentId == Db.bit().id) "bit" else "byte:$agentId"
            val t = Team.addTask(title, args.s("brief"), args.s("assignee"), by)
                ?: return@withContext "Nem sikerült felvenni a feladatot a táblára."
            "Felvéve a csapattáblára: „${t.title}” (${t.id})." +
                (if (t.assignee.isNotBlank()) " Felelős: ${Team.assigneeName(t)}." else " A csapatvezető osztja ki, amikor fut.")
        }
        "team_assign" -> withContext(Dispatchers.IO) {
            val t = findTask(args.s("id")) ?: return@withContext "Nincs ilyen csapatfeladat: ${args.s("id")}"
            Team.assignTask(t.id, args.s("agent"))
        }
        "team_run" -> withContext(Dispatchers.IO) {
            val t = findTask(args.s("id")) ?: return@withContext "Nincs ilyen csapatfeladat: ${args.s("id")}"
            val wait = args["wait"]?.let { (it as? JsonPrimitive)?.booleanOrNull } ?: true
            if (!wait) {
                val started = Team.runTask(t.id)
                return@withContext if (started == null) "Nem sikerült elindítani a(z) „${t.title}” feladatot." else "Elindítva: „${t.title}” (${Team.assigneeName(started)}). Az eredmény a táblára kerül."
            }
            val done = Team.runAndWait(t.id, 120_000L)
                ?: return@withContext "A(z) „${t.title}” feladat elindult, de 120 másodpercen belül nem fejeződött be. Az eredmény később a táblán lesz."
            when (done.status) {
                "done" -> "Kész: „${done.title}” (${Team.assigneeName(done)}).\n\n" + done.result.take(4000)
                "error" -> "Hiba a(z) „${done.title}” feladatban (${Team.assigneeName(done)}): ${done.error.take(600)}"
                else -> "A(z) „${done.title}” feladat állapota: ${Team.statusLabel(done.status)}."
            }
        }
        "team_remove_task" -> withContext(Dispatchers.IO) {
            val t = findTask(args.s("id")) ?: return@withContext "Nincs ilyen csapatfeladat: ${args.s("id")}"
            if (Team.removeTask(t.id)) "Törölve a csapattábláról: „${t.title}”." else "Nem sikerült törölni: „${t.title}”."
        }
        else -> null
    }
}
