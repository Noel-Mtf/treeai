package hu.treeai.android.agent

import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.model.Note
import hu.treeai.android.undo.UndoActions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.io.File

/**
 * A laptopos TreeAI eszközeinek megfelelő telefonos változatok (1.0.14): ugyanazokkal a nevekkel
 * és paraméterekkel, hogy a laptopon megszokott kérések a telefonon is működjenek
 * (jegyzet, Fájltudás-keresés, memória, + File szerkesztő, web, időjárás, kosár-fizetés).
 */
object AliasTools {
    fun definitions(): List<LlmTool> = listOf(
        LlmTool("note_create", "Új jegyzet készítése a Jegyzet panelen. Ugyanaz, mint a take_note.", schema(mapOf(
            "title" to tStr("A jegyzet címe"),
            "body" to tStr("A jegyzet tartalma (markdown)")
        ), listOf("body"))),
        LlmTool("note_search", "Keresés a jegyzetek címe és tartalma között. Ugyanaz, mint a search_notes.", schema(mapOf("query" to tStr("Keresett szöveg")), listOf("query"))),
        LlmTool("kb_search", "Keresés a Fájltudásban (a feltöltött dokumentumok szövegében és nevében).", schema(mapOf("query" to tStr("Keresett kifejezés")), listOf("query"))),
        LlmTool("memory_add", "Új bejegyzés a hosszú távú memóriába. Ugyanaz, mint a remember.", schema(mapOf(
            "text" to tStr("A megjegyzendő adat"),
            "scope" to tStr("agent (az ügynöké, alapértelmezés) vagy global (minden ügynöké)")
        ), listOf("text"))),
        LlmTool("memory_update", "Egy meglévő memória-bejegyzés szövegének módosítása.", schema(mapOf(
            "id" to tStr("A bejegyzés azonosítója (a memory_list adja)"),
            "text" to tStr("Az új szöveg")
        ), listOf("id", "text"))),
        LlmTool("editor_list", "Kilistázza a + File szerkesztőben megnyitott dokumentumokat.", schema(emptyMap())),
        LlmTool("editor_read", "Egy szerkesztőben megnyitott dokumentum teljes tartalmának olvasása.", schema(mapOf(
            "id" to tStr("A dokumentum azonosítója vagy neve (ha elmarad, az aktív dokumentum)")
        ))),
        LlmTool("editor_write", "Egy szerkesztőben megnyitott dokumentum TELJES újraírása, vagy új dokumentum készítése a name alapján.", schema(mapOf(
            "id" to tStr("A dokumentum azonosítója vagy neve (opcionális; ha elmarad és van name, új dokumentum jön létre)"),
            "name" to tStr("Új dokumentum neve, pl. jegyzet.md (opcionális)"),
            "content" to tStr("A dokumentum teljes új tartalma")
        ), listOf("content"))),
        LlmTool("editor_edit", "Egy szerkesztőben megnyitott dokumentum szövegének módosítása: a find szöveg összes előfordulása replace-re cserélődik.", schema(mapOf(
            "id" to tStr("A dokumentum azonosítója vagy neve (ha elmarad, az aktív dokumentum)"),
            "find" to tStr("A cserélendő szöveg (pontosan, ahogy a dokumentumban van)"),
            "replace" to tStr("Az új szöveg")
        ), listOf("find", "replace"))),
        LlmTool("editor_save", "A szerkesztőben megnyitott dokumentum mentése az eredeti fájlba. Ugyanaz, mint a write_opened_file, csak változatlan tartalommal.", schema(mapOf(
            "id" to tStr("A dokumentum azonosítója vagy neve (ha elmarad, az aktív dokumentum)")
        ))),
        LlmTool("web_fetch", "Letölt egy weboldalt és a szövegét adja vissza. Ugyanaz, mint a fetch_url.", schema(mapOf("url" to tStr("A weboldal címe")), listOf("url"))),
        LlmTool("weather_forecast", "Időjárás a telefon aktuális helyén. Ugyanaz, mint a get_weather.", schema(emptyMap())),
        LlmTool("shop_checkout", "A bevásárlókosár összegzése és fizetés-előkészítés (a fizetés előtt mindig megáll a jóváhagyásodra). Ugyanaz, mint a basket_checkout.", schema(emptyMap())),
        LlmTool("delegate_task", "Háttérfeladat indítása egy másik ügynöknek (pl. Byte). Ugyanaz, mint a run_background_task.", schema(mapOf(
            "agent" to tStr("Az ügynök neve vagy azonosítója, pl. Byte"),
            "prompt" to tStr("A feladat leírása")
        ), listOf("prompt")))
    )

    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "note_create" -> Tools.execute("take_note", args, agentId, tc)
        "note_search" -> Tools.execute("search_notes", args, agentId, tc)
        "web_fetch" -> Tools.execute("fetch_url", args, agentId, tc)
        "weather_forecast" -> Tools.execute("get_weather", args, agentId, tc)
        "shop_checkout" -> Tools.execute("basket_checkout", args, agentId, tc)
        "delegate_task" -> Tools.execute("run_background_task", args, agentId, tc)
        "kb_search" -> withContext(Dispatchers.IO) { kbSearch(args) }
        "memory_add" -> Tools.execute("remember", args, agentId, tc)
        "memory_update" -> withContext(Dispatchers.IO) { memoryUpdate(args) }
        "editor_list" -> withContext(Dispatchers.IO) { editorList() }
        "editor_read" -> withContext(Dispatchers.IO) { editorRead(args) }
        "editor_write" -> withContext(Dispatchers.IO) { editorWrite(args, agentId, tc) }
        "editor_edit" -> withContext(Dispatchers.IO) { editorEdit(args, agentId, tc) }
        "editor_save" -> withContext(Dispatchers.IO) { editorSave(args) }
        else -> null
    }

    private fun kbSearch(args: JsonObject): String {
        val q = args.s("query").trim().lowercase()
        if (q.isEmpty()) return "Add meg, mit keressek a Fájltudásban."
        val words = q.split(Regex("\\s+")).filter { it.length >= 2 }.ifEmpty { listOf(q) }
        val scored = Db.knowledge.mapNotNull { k ->
            val hay = (k.name + "\n" + k.text).lowercase()
            val score = words.count { hay.contains(it) }
            if (score > 0) Triple(k, score, hay.indexOf(words.first())) else null
        }.sortedByDescending { it.second }
        if (scored.isEmpty()) return "Nincs találat a Fájltudásban: ${args.s("query")}"
        return scored.take(6).joinToString("\n\n") { (k, score, pos) ->
            val at = if (pos >= 0) pos else 0
            val from = (at - 80).coerceAtLeast(0)
            val excerpt = k.text.replace(Regex("\\s+"), " ").substring(from.coerceAtMost(k.text.length)).take(240)
            "- ${k.name} [${k.id}] ($score találat): …$excerpt…"
        }
    }

    private fun memoryUpdate(args: JsonObject): String {
        val id = args.s("id").trim()
        val text = args.s("text").trim()
        if (id.isEmpty() || text.isEmpty()) return "Add meg a bejegyzés id-jét és az új szöveget."
        val hit = Db.memory.firstOrNull { it.id == id } ?: return "Nincs ilyen memória-bejegyzés: $id. A listát a memory_list adja."
        val scope = hit.agentId
        Db.deleteMemory(hit.id)
        Db.addMemory(text, scope)
        return "Memória frissítve (${if (scope.isBlank()) "minden ügynök" else "saját"}): ${text.take(120)}"
    }

    private fun findDoc(args: JsonObject): hu.treeai.android.fileio.OpenedDoc? {
        OpenedFiles.ensureLoaded()
        val id = args.s("id").trim()
        if (id.isBlank()) return OpenedFiles.active()
        return OpenedFiles.docs.firstOrNull { it.id == id || it.name.equals(id, true) }
    }

    private fun editorList(): String {
        OpenedFiles.ensureLoaded()
        if (OpenedFiles.docs.isEmpty()) return "A szerkesztőben nincs megnyitott dokumentum."
        return OpenedFiles.docs.joinToString("\n") { d ->
            "- ${d.name} [${d.id}] (${FileOpenSupport.kindLabel(d.k)}" + (if (OpenedFiles.isDirty(d)) ", mentetlen" else "") + ")" + (if (d.id == OpenedFiles.activeId) " ← aktív" else "")
        }
    }

    private fun editorRead(args: JsonObject): String {
        val d = findDoc(args) ?: return "Nincs ilyen megnyitott dokumentum."
        val text = runCatching { OpenedFiles.readText(d) }.getOrDefault("")
        if (text.isBlank()) return "A(z) ${d.name} dokumentum nem tartalmaz kiolvasható szöveget (${FileOpenSupport.kindLabel(d.k)})."
        return "A(z) ${d.name} [${d.id}] tartalma:\n" + text.take(24000)
    }

    private fun editorWrite(args: JsonObject, agentId: String, tc: ToolCtx): String {
        val content = args.s("content")
        val id = args.s("id").trim()
        val name = args.s("name").trim()
        OpenedFiles.ensureLoaded()
        val doc = if (id.isNotBlank()) findDoc(args) else null
        if (doc != null) {
            if (!FileOpenSupport.canWriteText(doc.name)) return "A(z) ${doc.name} nem írható szövegként (${FileOpenSupport.kindLabel(doc.k)})."
            tc.undoId = runCatching { UndoActions.recordFile(OpenedFiles.workFile(doc), "editor_write", agentId, tc.conversationId, doc.name) }.getOrDefault("")
            val msg = OpenedFiles.saveText(doc, content)
            return "$msg (${content.length} karakter)."
        }
        if (id.isNotBlank()) return "Nincs ilyen megnyitott dokumentum: $id. Az editor_list kilistázza őket."
        if (name.isBlank()) return "Add meg a dokumentum nevét (name), pl. jegyzet.md."
        val rel = FileOpenSupport.safeEntryName(name).trim('/').ifBlank { "dokumentum.md" }
        val f = Db.resolveInWorkspace(agentId, rel) ?: return "Érvénytelen fájlnév: $name"
        f.parentFile?.mkdirs()
        f.writeText(content)
        val opened = OpenedFiles.openWorkspace(Db.appContext, agentId, rel, f, "workspace")
        return if (opened != null) "Új dokumentum a szerkesztőben: ${opened.name} [${opened.id}] (${content.length} karakter), mentve a munkaterületre: $rel."
        else "A fájl elkészült (munkaterület/$rel), de a szerkesztőben nem sikerült megnyitni."
    }

    private fun editorEdit(args: JsonObject, agentId: String, tc: ToolCtx): String {
        val find = args.s("find")
        val replace = args.s("replace")
        if (find.isEmpty()) return "Add meg a cserélendő szöveget (find)."
        val d = findDoc(args) ?: return "Nincs ilyen megnyitott dokumentum."
        if (!FileOpenSupport.canWriteText(d.name)) return "A(z) ${d.name} nem írható szövegként (${FileOpenSupport.kindLabel(d.k)}); a teljes tartalmat az editor_write tudja lecserélni, ha a formátum támogatja."
        val text = runCatching { OpenedFiles.readText(d) }.getOrDefault("")
        val count = Regex(Regex.escape(find)).findAll(text).count()
        if (count == 0) return "A(z) ${d.name} dokumentumban nincs ilyen szöveg: ${find.take(80)}"
        tc.undoId = runCatching { UndoActions.recordFile(OpenedFiles.workFile(d), "editor_edit", agentId, tc.conversationId, d.name) }.getOrDefault("")
        val msg = OpenedFiles.saveText(d, text.replace(find, replace))
        return "$msg ($count helyen módosítva)." + if (tc.undoId.isNotBlank()) " A módosítás visszavonható (undo_last)." else ""
    }

    private fun editorSave(args: JsonObject): String {
        val d = findDoc(args) ?: return "Nincs ilyen megnyitott dokumentum."
        return OpenedFiles.saveWork(d)
    }
}
