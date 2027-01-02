package hu.treeai.android.agent

import hu.treeai.android.model.*
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * A rendszerprompt összeállítása: személyiség, memória, fájltudás, munkaterület, eszközök.
 * Tiszta Kotlin, így egységteszttel ellenőrizhető.
 */
object Prompt {

    fun build(
        agent: Agent,
        settings: Settings,
        memory: List<MemoryItem>,
        knowledge: List<KnowledgeFile>,
        knowledgeQuery: String = "",
        workspace: List<WorkspaceFile> = emptyList(),
        toolNames: List<String> = emptyList(),
        planMode: Boolean = false,
        openedFile: String = "",
        now: Long = System.currentTimeMillis()
    ): String {
        val sb = StringBuilder()
        val date = SimpleDateFormat("yyyy. MMMM d., EEEE HH:mm", Locale("hu", "HU")).format(Date(now))

        sb.append("Te ").append(agent.name).append(" vagy, a TreeAI ")
            .append(if (agent.kind == "bit") "mindenes asszisztense" else "önálló ügynöke")
            .append(".\n")
        if (agent.tagline.isNotBlank()) sb.append("Rövid jellemzés: ").append(agent.tagline).append('\n')
        if (agent.systemPrompt.isNotBlank()) sb.append(agent.systemPrompt.trim()).append("\n\n")

        sb.append("## Környezet\n")
        sb.append("Mostani idő: ").append(date).append(".\n")
        sb.append("A felhasználó az Android-os TreeAI appot használja a telefonján.\n")
        sb.append("Válaszolj magyarul, hacsak a felhasználó más nyelvet nem kér. Markdown használható (félkövér, listák, kódtömb, táblázat).\n")
        sb.append("Legyél tömör és gyakorlatias; hosszú lépéseknél haladj lépésről lépésre.\n\n")

        // Memória (1.0.16): a hosszú távú memória minden beszélgetés promptjában ott van
        sb.append("## Memória\n")
        sb.append(Memory.promptTextFor(agent.id, memory)).append("\n\n")
        if (agent.memory.isNotEmpty()) {
            sb.append("## Az ügynök saját jegyzetei\n")
            for (m in agent.memory) sb.append("- ").append(m).append('\n')
            sb.append('\n')
        }

        // Fájltudás
        if (settings.useKnowledge && knowledge.isNotEmpty()) {
            val picked = selectKnowledge(knowledgeQuery, knowledge, 6000)
            if (picked.isNotEmpty()) {
                sb.append("## Fájltudás (feltöltött dokumentumok részletei)\n")
                for (k in picked) sb.append("### ").append(k.name).append('\n').append(k.text).append("\n\n")
            }
            val names = knowledge.filter { it.enabled }.map { it.name }
            if (names.isNotEmpty()) {
                sb.append("## Elérhető tudásfájlok\n")
                sb.append(names.joinToString(", ")).append("\n\n")
            }
        }

        // Munkaterület
        if (workspace.isNotEmpty()) {
            sb.append("## Munkaterület fájljai\n")
            sb.append(workspace.take(60).joinToString(", ") { it.rel }).append("\n\n")
        }

        // Megnyitott fájl (1.0.3)
        if (openedFile.isNotBlank()) {
            sb.append("## Megnyitott fájl\n")
            sb.append(openedFile).append("\n")
            sb.append("Ha a felhasználó a megnyitott fájl módosítását kéri, előbb read_opened_file-lel olvasd el, majd write_opened_file-lel írd vissza a teljes új tartalmat. A fájl a telefonon a TreeAI saját nézetében van megnyitva, a mentés azonnal látszik a felületen. Ha más fájlról van szó, a munkaterület fájljait használd (list_files, read_file, write_file).\n\n")
        }

        // Eszközök
        if (toolNames.isNotEmpty()) {
            sb.append("## Eszközök\n")
            sb.append("Eszközöket (függvényhívásokat) használhatsz, amikor a felhasználó kérése műveletet igényel: ")
            sb.append(toolNames.joinToString(", ")).append(".\n")
            sb.append("- Egy eszköz meghívása előtt egy rövid mondatban írd le, éppen mit fogsz tenni.\n")
            sb.append("- Csak akkor hívj eszközt, ha tényleg szükséges; ha a válasz a tudásodból megadható, ne hívj.\n")
            sb.append("- Ha egy eszköz hibát ad vissza, olvasd el a hibaüzenetet, és próbáld másképp, vagy mondd el a felhasználónak.\n")
            sb.append("- Több eszközt egy körben is hívhatsz, ha függetlenek egymástól.\n\n")
        }

        if (settings.systemExtra.isNotBlank()) {
            sb.append("## Kiegészítő utasítások\n").append(settings.systemExtra.trim()).append("\n\n")
        }

        if (planMode) {
            sb.append("## Terv mód\n")
            sb.append("A felhasználó jóváhagyását kérted a munka megkezdése előtt. Előbb tervet készítesz, eszközt még nem hívsz. ")
            sb.append("A válaszod KIZÁRÓLAG egy JSON objektum legyen, magyarul, ilyen formában: ")
            sb.append("{\"title\": \"a terv címe\", \"steps\": [{\"title\": \"lépés\", \"detail\": \"mit fogsz tenni\", \"tools\": [\"a lépéshez becsült eszközök nevei\"]}]}. ")
            sb.append("Legyen 3–7 lépés, röviden, konkrétan; a tools mezőbe a fenti eszközlistából válassz 0–3 eszközt, ami a lépéshez kell (ha egy sem kell, üres lista). ")
            sb.append("Semmi más szöveg ne legyen a JSON előtt vagy után.\n\n")
        }
        if (settings.justDo) {
            sb.append("## „Ne kérdezz, csak csináld” mód\n")
            sb.append("A felhasználó bekapcsolta a „ne kérdezz, csak csináld” módot: ne kérj külön megerősítést és ne készíts tervet jóváhagyásra, hanem rögtön, magadtól hajtsd végre a feladatot a lehető legjobb tudásod szerint, és a végén foglald össze, mit tettél.\n\n")
        }
        return sb.toString().trim()
    }

    /**
     * Egyszerű kulcsszó-alapú tudásválogatás: a kérdés szavaihoz legjobban illeszkedő
     * tudásfájlokból annyi részletet ad, amennyi a keretbe belefér.
     */
    fun selectKnowledge(query: String, files: List<KnowledgeFile>, maxChars: Int): List<KnowledgeFile> {
        val enabled = files.filter { it.enabled && it.text.isNotBlank() }
        if (enabled.isEmpty()) return emptyList()
        val words = query.lowercase().split(Regex("[^\\p{L}\\p{N}]+")).filter { it.length >= 3 }.distinct()
        if (words.isEmpty()) {
            return listOf(enabled.first().copy(text = enabled.first().text.take(maxChars)))
        }
        val scored = enabled.map { f ->
            val lower = (f.name + " " + f.text).lowercase()
            val score = words.sumOf { w -> Regex(Regex.escape(w)).findAll(lower).count().coerceAtMost(5) }
            f to score
        }.filter { it.second > 0 }.sortedByDescending { it.second }
        val out = ArrayList<KnowledgeFile>()
        var budget = maxChars
        for ((f, _) in scored) {
            if (budget <= 200) break
            val chunk = f.text.take(budget)
            out.add(f.copy(text = chunk))
            budget -= chunk.length
        }
        return out
    }

    /**
     * 1.0.16: a terv JSON-jából teljes Plan-t készít, a lépésekhez tartozó becsült eszközökkel.
     * A terv azonosítóját és állapotát a hívó (Engine) állítja be.
     */
    fun parsePlanJsonFull(raw: String): Plan? {
        val start = raw.indexOf('{')
        val end = raw.lastIndexOf('}')
        if (start < 0 || end <= start) return null
        val json = raw.substring(start, end + 1)
        return try {
            val el = kotlinx.serialization.json.Json.parseToJsonElement(json)
            val obj = el as? kotlinx.serialization.json.JsonObject ?: return null
            val title = obj["title"]?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content } ?: "Terv"
            val stepsEl = obj["steps"] as? kotlinx.serialization.json.JsonArray ?: return null
            val steps = stepsEl.mapNotNull { s ->
                when (s) {
                    is kotlinx.serialization.json.JsonObject -> {
                        val t = (s["title"] as? kotlinx.serialization.json.JsonPrimitive)?.content
                        val d = (s["detail"] as? kotlinx.serialization.json.JsonPrimitive)?.content ?: ""
                        val tools = (s["tools"] as? kotlinx.serialization.json.JsonArray)?.mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.content?.takeIf { n -> n.isNotBlank() } }?.take(4) ?: emptyList()
                        if (t != null) PlanStep(title = t, detail = d, tools = tools) else null
                    }
                    is kotlinx.serialization.json.JsonPrimitive -> PlanStep(title = s.content, detail = "")
                    else -> null
                }
            }
            if (steps.isEmpty()) null else Plan(id = "", title = title, steps = steps, status = "pending")
        } catch (e: Exception) {
            null
        }
    }

    /** A terv-válaszból kiolvassa a JSON-t (akár ```json blokkban van, akár nem). */
    fun parsePlanJson(raw: String): Pair<String, List<Pair<String, String>>>? {
        val start = raw.indexOf('{')
        val end = raw.lastIndexOf('}')
        if (start < 0 || end <= start) return null
        val json = raw.substring(start, end + 1)
        return try {
            val el = kotlinx.serialization.json.Json.parseToJsonElement(json)
            val obj = el as? kotlinx.serialization.json.JsonObject ?: return null
            val title = obj["title"]?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content } ?: "Terv"
            val stepsEl = obj["steps"] as? kotlinx.serialization.json.JsonArray ?: return null
            val steps = stepsEl.mapNotNull { s ->
                when (s) {
                    is kotlinx.serialization.json.JsonObject -> {
                        val t = (s["title"] as? kotlinx.serialization.json.JsonPrimitive)?.content
                        val d = (s["detail"] as? kotlinx.serialization.json.JsonPrimitive)?.content ?: ""
                        if (t != null) t to d else null
                    }
                    is kotlinx.serialization.json.JsonPrimitive -> s.content to ""
                    else -> null
                }
            }
            if (steps.isEmpty()) null else title to steps
        } catch (e: Exception) {
            null
        }
    }
}
