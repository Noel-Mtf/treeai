package hu.treeai.android.agent
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.FileProjects
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.model.Macro
import hu.treeai.android.model.TaskItem
import hu.treeai.android.studio.StudioDocs
import hu.treeai.android.ui.UiState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
/**
 * Háttérfeladatok (job_*), makró-felvétel (macro_record_*), projektek és fájl-előnézet,
 * valamint a TreeDocs / TreeSlides tartalmának olvasása és egyszerű szerkesztése (1.0.16).
 * A laptopos TreeAI ugyanezeket az eszközöket kínálja, így a megszokott kérések a telefonon is működnek.
 */
object MacroRecorder {
    @Volatile var recording: Boolean = false; private set
    @Volatile var name: String = ""; private set
    private val steps = ArrayList<String>()
    fun start(n: String) {
        name = n.trim().ifBlank { "Makró" }
        steps.clear()
        recording = true
    }
    /** Minden eszközhívás naplózása, amíg a felvétel tart. */
    fun record(tool: String, args: JsonObject) {
        if (!recording) return
        if (tool.startsWith("macro_record") || tool == "macro_list" || tool == "macro_run") return
        val a = args.toString().take(400)
        steps.add("$tool($a)")
    }
    fun stop(agentId: String): Macro? {
        if (!recording) return null
        recording = false
        val m = Macro(id = newId("mc"), name = name, agentId = agentId, steps = steps.toList(), createdAt = System.currentTimeMillis())
        if (m.steps.isEmpty()) return m.copy(steps = emptyList())
        Db.saveMacro(m)
        return m
    }
    fun count(): Int = steps.size
}
object JobTools {
    fun definitions(): List<LlmTool> = listOf(
        LlmTool("job_start", "Háttérfeladat indítása egy ügynöknek (a TreeByte párhuzamosan dolgozik, amíg te mást csinálsz).", schema(mapOf(
            "agent" to tStr("Az ügynök neve vagy azonosítója (alapértelmezés: Byte)"),
            "prompt" to tStr("Mit kell elvégeznie"),
            "title" to tStr("Rövid cím a feladathoz")
        ), listOf("prompt"))),
        LlmTool("job_list", "A háttérfeladatok listája állapottal (várakozik, fut, kész, hiba, megszakítva).", schema(mapOf(
            "limit" to tInt("Hány feladat (alapértelmezés 10)")
        ))),
        LlmTool("job_status", "Egy háttérfeladat állapota és eredménye.", schema(mapOf("id" to tStr("A feladat azonosítója vagy címe")), listOf("id"))),
        LlmTool("job_cancel", "Egy futó vagy várakozó háttérfeladat megszakítása.", schema(mapOf("id" to tStr("A feladat azonosítója")), listOf("id"))),
        LlmTool("job_resume", "Egy megszakadt vagy hibás háttérfeladat újraindítása.", schema(mapOf("id" to tStr("A feladat azonosítója")), listOf("id"))),
        LlmTool("macro_record_start", "Makró felvételének indítása: a következő eszközhívások lépésekként rögzülnek, és később egy szóra újrajátszhatók.", schema(mapOf("name" to tStr("A makró neve")), listOf("name"))),
        LlmTool("macro_record_stop", "A makró felvételének befejezése és mentése. A makró a macro_run eszközzel játszható le újra.", schema(emptyMap())),
        LlmTool("list_projects", "A fájlprojektek listája: a munkaterület és a telefonról hozzáadott mappák.", schema(emptyMap())),
        LlmTool("list_project_files", "Egy projekt fájljai és mappái (mappafa).", schema(mapOf(
            "project" to tStr("A projekt azonosítója vagy neve (ha elmarad, a munkaterület)")
        ))),
        LlmTool("open_project", "Megnyitja a Fájlok panelt a megadott projekten.", schema(mapOf(
            "project" to tStr("A projekt azonosítója vagy neve (ha elmarad, a munkaterület)")
        ))),
        LlmTool("import_file", "Fájl behozatala a munkaterületre: megnyitott fájlból másol, vagy fájlválasztót nyit a felhasználónak.", schema(mapOf(
            "source" to tStr("Megnyitott fájl azonosítója vagy neve (ha elmarad, a fájlválasztó nyílik meg)"),
            "name" to tStr("Az új fájl neve a munkaterületen (ha elmarad, az eredeti név)")
        ))),
        LlmTool("preview_file", "Egy munkaterületi fájl megnyitása a TreeAI beépített megnyitójában (előnézet/szerkesztés).", schema(mapOf(
            "path" to tStr("A fájl útvonala a munkaterületen")
        ), listOf("path"))),
        LlmTool("preview_project", "A munkaterület (vagy egy projekt) fájljainak megnyitása a Fájlok panelen.", schema(mapOf(
            "project" to tStr("A projekt azonosítója vagy neve")
        ))),
        LlmTool("tree_docs_list", "A TreeDocs dokumentumok listája.", schema(emptyMap())),
        LlmTool("tree_docs_read", "Egy TreeDocs dokumentum szövegének kiolvasása.", schema(mapOf("id" to tStr("A dokumentum azonosítója")), listOf("id"))),
        LlmTool("tree_docs_write", "TreeDocs dokumentum írása vagy új dokumentum készítése a megadott szövegből (bekezdések soronként).", schema(mapOf(
            "id" to tStr("A dokumentum azonosítója (ha elmarad, új dokumentum készül)"),
            "title" to tStr("A dokumentum címe"),
            "text" to tStr("A teljes szöveg; soronként új bekezdés")
        ), listOf("text"))),
        LlmTool("tree_slides_list", "A TreeSlides diasorok listája.", schema(emptyMap())),
        LlmTool("tree_slides_read", "Egy TreeSlides diasor diái (cím, felsorolás, jegyzet).", schema(mapOf("id" to tStr("A diasor azonosítója")), listOf("id"))),
        LlmTool("tree_slides_write", "Egy dia szövegének módosítása (cím, alcím, felsorolás, jegyzet).", schema(mapOf(
            "id" to tStr("A diasor azonosítója"),
            "index" to tInt("A dia sorszáma (0-tól)"),
            "title" to tStr("A dia címe"),
            "subtitle" to tStr("Alcím"),
            "bullets" to tArr("Felsorolás pontjai"),
            "notes" to tStr("Előadói jegyzet")
        ), listOf("id", "index")))
    )
    private fun findTask(ref: String): TaskItem? {
        val r = ref.trim()
        return Db.tasks.firstOrNull { it.id == r } ?: Db.tasks.firstOrNull { it.title.equals(r, true) } ?: Db.tasks.firstOrNull { it.title.contains(r, true) }
    }
    private fun statusLabel(s: String) = when (s) {
        "queued" -> "Várakozik"; "running" -> "Fut"; "done" -> "Kész"; "failed" -> "Hiba"; "cancelled" -> "Megszakítva"; else -> s
    }
    private fun htmlFromText(text: String): String = text.split(Regex("\\r?\\n")).joinToString("") { line ->
        val t = line.trim()
        when {
            t.isEmpty() -> ""
            t.startsWith("### ") -> "<h3>${StudioDocs.escHtml(t.removePrefix("### "))}</h3>"
            t.startsWith("## ") -> "<h2>${StudioDocs.escHtml(t.removePrefix("## "))}</h2>"
            t.startsWith("# ") -> "<h1>${StudioDocs.escHtml(t.removePrefix("# "))}</h1>"
            t.startsWith("- ") || t.startsWith("• ") -> "<ul><li>${StudioDocs.escHtml(t.drop(2))}</li></ul>"
            else -> "<p>${StudioDocs.escHtml(t)}</p>"
        }
    }
    private fun findProject(ref: String) = FileProjects.list.firstOrNull { it.id == ref.trim() } ?: FileProjects.list.firstOrNull { it.name.equals(ref.trim(), true) }
    private fun treeLines(nodes: List<hu.treeai.android.fileio.TreeNode>, depth: Int = 0, out: MutableList<String> = ArrayList()): List<String> {
        for (n in nodes) {
            out.add("  ".repeat(depth) + (if (n.dir) "📁 " else "📄 ") + n.name + (if (!n.dir && n.size > 0) " (${n.size} bájt)" else ""))
            if (n.children.isNotEmpty() && depth < 4) treeLines(n.children, depth + 1, out)
        }
        return out
    }
    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "job_start" -> withContext(Dispatchers.IO) {
            val want = args.s("agent", "Byte")
            val ag = Db.agents.firstOrNull { it.name.equals(want, true) || it.id == want } ?: Db.byte()
            val t = Engine.launchTask(ag.id, args.s("prompt"), args.s("title"))
            "A háttérfeladat elindult ${ag.name} ügynöknek: „${t.title}” (${t.id}). Ha kész, értesítést küldök, és az eredmény a feladat beszélgetésében lesz."
        }
        "job_list" -> withContext(Dispatchers.IO) {
            val lim = args.i("limit", 10).coerceIn(1, 50)
            val list = Db.tasks.sortedByDescending { it.createdAt }.take(lim)
            if (list.isEmpty()) "Nincs háttérfeladat."
            else buildString {
                append("Háttérfeladatok (").append(list.size).append("):\n")
                for (t in list) append("- ").append(t.id).append(" · ").append(statusLabel(t.status)).append(" · ").append(t.title.ifBlank { hu.treeai.android.core.autoTitle(t.prompt) }).append('\n')
            }.trim()
        }
        "job_status" -> withContext(Dispatchers.IO) {
            val t = findTask(args.s("id")) ?: return@withContext "Nincs ilyen háttérfeladat: ${args.s("id")}"
            buildString {
                append("Feladat: ").append(t.title).append(" (").append(t.id).append(")\nÁllapot: ").append(statusLabel(t.status))
                if (t.result.isNotBlank()) append("\nEredmény: ").append(t.result.take(3000))
                if (t.error.isNotBlank()) append("\nHiba: ").append(t.error.take(600))
            }
        }
        "job_cancel" -> withContext(Dispatchers.IO) {
            val t = findTask(args.s("id")) ?: return@withContext "Nincs ilyen háttérfeladat: ${args.s("id")}"
            if (t.status != "queued" && t.status != "running") return@withContext "A(z) „${t.title}” feladat nem fut (állapot: ${statusLabel(t.status)}), nincs mit megszakítani."
            TaskRunner.cancel(t.id)
            "Megszakítva: „${t.title}”."
        }
        "job_resume" -> withContext(Dispatchers.IO) {
            val t = findTask(args.s("id")) ?: return@withContext "Nincs ilyen háttérfeladat: ${args.s("id")}"
            if (t.status == "running" || t.status == "queued") return@withContext "A(z) „${t.title}” feladat már fut vagy várakozik."
            val again = t.copy(status = "queued", error = "", result = "", startedAt = 0L, finishedAt = 0L)
            Db.saveTask(again)
            TaskRunner.enqueue(again.id)
            "Újraindítva: „${t.title}” (${t.id})."
        }
        "macro_record_start" -> {
            MacroRecorder.start(args.s("name"))
            "Makró felvétele elindult: „${MacroRecorder.name}”. Mostantól minden eszközhívás lépésként rögzül; a macro_record_stop zárja le és menti."
        }
        "macro_record_stop" -> {
            if (!MacroRecorder.recording) "Most nem fut makró-felvétel."
            else {
                val m = MacroRecorder.stop(agentId)
                if (m == null || m.steps.isEmpty()) "A felvétel lezárult, de nem volt rögzíthető lépés – nem mentettem makrót."
                else "Makró mentve: „${m.name}” (${m.steps.size} lépés). A macro_run eszközzel (vagy a makró nevével) bármikor újrajátszható."
            }
        }
        "list_projects" -> withContext(Dispatchers.IO) {
            FileProjects.ensureLoaded()
            val ws = Db.listWorkspace(agentId)
            buildString {
                append("Projektek:\n- munkaterület (workspace): ").append(ws.size).append(" fájl\n")
                for (p in FileProjects.list) append("- ").append(p.id).append(" · ").append(p.name).append(" (telefon-mappa)\n")
                if (FileProjects.list.isEmpty()) append("(Telefon-mappa még nincs hozzáadva – a Fájlok panelen a „Mappa hozzáadása” gombbal adhatsz hozzá.)\n")
            }.trim()
        }
        "list_project_files" -> withContext(Dispatchers.IO) {
            val ref = args.s("project")
            if (ref.isBlank() || ref.equals("workspace", true) || ref.equals("munkaterület", true)) {
                val ws = Db.listWorkspace(agentId)
                if (ws.isEmpty()) "A munkaterület üres." else "Munkaterület (" + ws.size + " fájl):\n" + ws.take(200).joinToString("\n") { "- ${it.rel}" }
            } else {
                FileProjects.ensureLoaded()
                val p = findProject(ref) ?: return@withContext "Nincs ilyen projekt: $ref"
                val nodes = runCatching { FileProjects.tree(AppHost.ctx(), p) }.getOrElse { return@withContext "A projekt mappája nem olvasható: ${it.message}" }
                val lines = treeLines(nodes)
                if (lines.isEmpty()) "A(z) „${p.name}” projekt üres." else "A(z) „${p.name}” projekt fájljai:\n" + lines.take(300).joinToString("\n")
            }
        }
        "open_project" -> {
            val ref = args.s("project")
            val p = if (ref.isBlank()) null else findProject(ref)
            UiState.openPanel("files", p?.id ?: "")
            "Megnyitottam a Fájlok panelt" + (if (p != null) ": „${p.name}”." else ": a munkaterület.")
        }
        "import_file" -> withContext(Dispatchers.IO) {
            OpenedFiles.ensureLoaded()
            val src = args.s("source").trim()
            val doc = if (src.isBlank()) null else (OpenedFiles.find(src) ?: OpenedFiles.docs.firstOrNull { it.name.equals(src, true) } ?: OpenedFiles.docs.firstOrNull { it.name.contains(src, true) })
            if (doc == null) {
                AppHost.pickFile?.invoke("open")
                "Megnyitottam a fájlválasztót – a felhasználó válassza ki a fájlt, az megnyílik a TreeAI megnyitójában (utána az open_file/read_opened_file eszközzel olvasható, vagy megkérhet, hogy másoljam a munkaterületre)."
            } else {
                val srcFile = OpenedFiles.workFile(doc)
                if (!srcFile.exists()) "A megnyitott fájl munkapéldánya nem található: ${doc.name}"
                else {
                    val targetName = args.s("name").ifBlank { doc.name }.replace(Regex("[\\\\/:*?\"<>|]"), "_").take(120)
                    val dest = Db.resolveInWorkspace(agentId, targetName) ?: return@withContext "Érvénytelen célútvonal a munkaterületen: $targetName"
                    dest.parentFile?.mkdirs()
                    runCatching { srcFile.inputStream().use { i -> dest.outputStream().use { o -> i.copyTo(o) } } }
                        .getOrElse { return@withContext "A másolás nem sikerült: ${it.message}" }
                    "Bemásolva a munkaterületre: ${targetName} (${dest.length()} bájt)."
                }
            }
        }
        "preview_file" -> withContext(Dispatchers.IO) {
            val rel = args.s("path")
            val f = Db.resolveInWorkspace(agentId, rel) ?: return@withContext "Érvénytelen útvonal: $rel"
            if (!f.exists() || f.isDirectory) return@withContext "Nincs ilyen fájl a munkaterületen: $rel"
            val doc = OpenedFiles.openWorkspace(AppHost.ctx(), agentId, rel, f, "workspace")
            if (doc == null) "A(z) $rel fájlt nem sikerült megnyitni a megnyitóban."
            else "Megnyitva a TreeAI megnyitójában: $rel (${hu.treeai.android.fileio.FileOpenSupport.kindLabel(doc.k)}). A szerkesztett példány mentése a munkaterületi fájlba ír vissza."
        }
        "preview_project" -> {
            val ref = args.s("project")
            val p = if (ref.isBlank()) null else findProject(ref)
            UiState.openPanel("files", p?.id ?: "")
            "A Fájlok panel megnyitva" + (if (p != null) " a(z) „${p.name}” projekten." else " a munkaterülettel.")
        }
        "tree_docs_list" -> withContext(Dispatchers.IO) {
            val list = StudioDocs.list(StudioDocs.DOCS)
            if (list.isEmpty()) "Még nincs TreeDocs dokumentum."
            else "TreeDocs dokumentumok:\n" + list.joinToString("\n") { "- ${it.id} · ${it.title} (${it.excerpt.take(60)})" }
        }
        "tree_docs_read" -> withContext(Dispatchers.IO) {
            val d = StudioDocs.loadDoc(args.s("id")) ?: return@withContext "Nincs ilyen TreeDocs dokumentum: ${args.s("id")}"
            "Dokumentum: ${d.title}\n\n" + StudioDocs.stripHtml(d.html).take(12000)
        }
        "tree_docs_write" -> withContext(Dispatchers.IO) {
            val text = args.s("text")
            if (text.isBlank()) return@withContext "Üres szöveget nem írok be."
            val html = htmlFromText(text)
            val id = args.s("id")
            if (id.isBlank()) {
                val newId = StudioDocs.createDoc(args.s("title").ifBlank { hu.treeai.android.core.autoTitle(text) })
                if (StudioDocs.saveDoc(newId, args.s("title").ifBlank { hu.treeai.android.core.autoTitle(text) }, html)) "Új TreeDocs dokumentum készült: $newId" else "Nem sikerült létrehozni a dokumentumot."
            } else {
                val cur = StudioDocs.loadDoc(id) ?: return@withContext "Nincs ilyen TreeDocs dokumentum: $id"
                val title = args.s("title").ifBlank { cur.title }
                if (StudioDocs.saveDoc(id, title, html)) "A(z) „$title” dokumentum frissítve (${text.length} karakter)." else "Nem sikerült menteni a dokumentumot."
            }
        }
        "tree_slides_list" -> withContext(Dispatchers.IO) {
            val list = StudioDocs.list(StudioDocs.SLIDES)
            if (list.isEmpty()) "Még nincs TreeSlides diasor."
            else "TreeSlides diasorok:\n" + list.joinToString("\n") { "- ${it.id} · ${it.title} (${it.slideCount} dia)" }
        }
        "tree_slides_read" -> withContext(Dispatchers.IO) {
            val d = StudioDocs.loadDeck(args.s("id")) ?: return@withContext "Nincs ilyen TreeSlides diasor: ${args.s("id")}"
            buildString {
                append("Diasor: ").append(d.title).append(" (").append(d.slides.size).append(" dia)\n")
                d.slides.forEachIndexed { i, s ->
                    append("\n[").append(i).append("] (").append(s.layout).append(") ").append(s.title)
                    if (s.subtitle.isNotBlank()) append(" – ").append(s.subtitle)
                    for (b in s.bullets) append("\n   • ").append(b)
                    if (s.notes.isNotBlank()) append("\n   jegyzet: ").append(s.notes.take(200))
                }
            }
        }
        "tree_slides_write" -> withContext(Dispatchers.IO) {
            val id = args.s("id")
            val deck = StudioDocs.loadDeck(id) ?: return@withContext "Nincs ilyen TreeSlides diasor: $id"
            val idx = args.i("index", -1)
            if (idx < 0 || idx >= deck.slides.size) return@withContext "A dia sorszáma hibás (0–${deck.slides.size - 1})."
            val s = deck.slides[idx]
            val bullets = (args["bullets"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.let { p -> if (p.isString) p.content else p.toString() } } ?: s.bullets
            val ok = StudioDocs.saveSlideText(id, idx, args.s("title").ifBlank { s.title }, args.s("subtitle").ifBlank { s.subtitle }, bullets, args.s("notes").ifBlank { s.notes })
            if (ok) "A(z) ${idx + 1}. dia frissítve a(z) „${deck.title}” diasorban." else "Nem sikerült módosítani a diát."
        }
        else -> null
    }
}
