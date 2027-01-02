package hu.treeai.android.agent

import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.data.SecretStore
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.pages.PhonePub
import hu.treeai.android.studio.Convert
import hu.treeai.android.studio.StudioDocs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.io.File

/** Helyi creator-eszközök és a telefonos, értéket nem visszaadó titokbekérő flow. */
object StudioTools2 {
    private fun slug(s: String): String = s.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').ifBlank { "projekt" }.take(40)
    private fun ws(agent: String, folder: String): File = File(Db.workspaceDir(agent), folder).apply { mkdirs() }
    private fun rel(agent: String, f: File): String = runCatching { f.relativeTo(Db.workspaceDir(agent)).invariantSeparatorsPath }.getOrElse { f.name }
    private fun result(status: String, id: String, path: String = "") = buildJsonObject { put("status", status); put("id", id); if (path.isNotBlank()) put("path", path) }.toString()

    fun definitions(): List<LlmTool> = listOf(
        LlmTool("create_page", "Helyi WebPages-projektet készít index.html-lel.", schema(mapOf("title" to tStr("Oldalcím"), "description" to tStr("Rövid leírás"), "html" to tStr("Teljes HTML (opcionális)")), listOf("title"))),
        LlmTool("update_page", "Helyi WebPages index.html módosítása.", schema(mapOf("page" to tStr("Azonosító vagy mappa"), "html" to tStr("Új HTML"), "title" to tStr("Új cím"), "description" to tStr("Új leírás")), listOf("page"))),
        LlmTool("create_game", "Helyi HTML5 canvas játékprojektet készít.", schema(mapOf("title" to tStr("Játék címe"), "prompt" to tStr("Játékötlet"), "description" to tStr("Leírás"), "html" to tStr("Kész HTML (opcionális)")), listOf("title"))),
        LlmTool("update_game", "Helyi játék HTML-jének frissítése.", schema(mapOf("game" to tStr("Azonosító vagy mappa"), "html" to tStr("Új HTML"), "title" to tStr("Új cím")), listOf("game"))),
        LlmTool("list_games", "Helyi játékprojektek listázása.", schema(emptyMap())),
        LlmTool("rebuild_game", "Játék index.html-jének újraépítése a megadott HTML-ből vagy alapból.", schema(mapOf("game" to tStr("Azonosító vagy mappa"), "html" to tStr("Új HTML")), listOf("game"))),
        LlmTool("create_3d", "Helyi TreeD scene.js projektet készít.", schema(mapOf("title" to tStr("Modell címe"), "prompt" to tStr("Modellötlet"), "type" to tStr("web, model vagy print"), "code" to tStr("scene.js kód"), "description" to tStr("Leírás")), listOf("title"))),
        LlmTool("update_3d", "Helyi TreeD scene.js módosítása.", schema(mapOf("model" to tStr("Azonosító vagy mappa"), "code" to tStr("Új scene.js"), "title" to tStr("Új cím")), listOf("model"))),
        LlmTool("list_3d", "Helyi TreeD-projektek listázása.", schema(emptyMap())),
        LlmTool("delete_page", "Töröl egy helyi WebPages-projektet; ha a telefonról közzé volt téve, a közzétételét is visszavonja.", schema(mapOf("page" to tStr("Az azonosító vagy a mappa neve")), listOf("page"))),
        LlmTool("delete_game", "Töröl egy helyi játékprojektet; ha a telefonról közzé volt téve, a közzétételét is visszavonja.", schema(mapOf("game" to tStr("Az azonosító vagy a mappa neve")), listOf("game"))),
        LlmTool("delete_3d", "Töröl egy helyi TreeD-projektet.", schema(mapOf("model" to tStr("Az azonosító vagy a mappa neve")), listOf("model"))),
        LlmTool("preview_game", "Egy helyi játék előnézete: megnyitja a játék index.html-jét a TreeAI beépített megnyitójában (WebView), ott játszható.", schema(mapOf("game" to tStr("Az azonosító vagy a mappa neve")), listOf("game"))),
        LlmTool("preview_3d", "Egy helyi TreeD-projekt előnézete: megnyitja a projekt fájlját (index.html, ha van, különben a scene.js-t) a beépített megnyitóban.", schema(mapOf("model" to tStr("Az azonosító vagy a mappa neve")), listOf("model"))),
        LlmTool("export_3d", "TreeD-projekt forráscsomagjának exportálása .treed ZIP-ként; GLB/STL/OBJ motor nincs a telefonon.", schema(mapOf("model" to tStr("Azonosító vagy mappa"), "format" to tStr("treed vagy más formátum")), listOf("model"))),
        LlmTool("tree_docs_create", "TreeDocs dokumentum létrehozása HTML vagy Markdown tartalomból.", schema(mapOf("title" to tStr("Cím"), "html" to tStr("HTML-tartalom"), "markdown" to tStr("Markdown-tartalom"), "template" to tStr("Sablon neve")), listOf("title"))),
        LlmTool("tree_docs_export", "TreeDocs exportálása a telefonon támogatott txt/html/md formátumba.", schema(mapOf("id" to tStr("Dokumentumazonosító"), "format" to tStr("txt, html vagy md")), listOf("id"))),
        LlmTool("tree_docs_template", "TreeDocs dokumentumból sablonfájlt ment.", schema(mapOf("name" to tStr("Sablon neve"), "fromId" to tStr("Forrás dokumentumazonosító"), "html" to tStr("HTML-tartalom")), listOf("name"))),
        LlmTool("tree_docs_footnote", "Lábjegyzetet ad a TreeDocs dokumentumhoz.", schema(mapOf("id" to tStr("Dokumentumazonosító"), "text" to tStr("Lábjegyzet szövege")), listOf("id", "text"))),
        LlmTool("tree_docs_change", "Változáskövetési beszúrást fogad el vagy utasít el.", schema(mapOf("id" to tStr("Dokumentumazonosító"), "text" to tStr("Új szöveg"), "changeId" to tStr("Változásazonosító"), "action" to tStr("add, accept vagy reject"), "author" to tStr("Szerző")), listOf("id", "action"))),
        LlmTool("tree_slides_create", "TreeSlides diasor létrehozása.", schema(mapOf("title" to tStr("Cím"), "prompt" to tStr("Téma"), "count" to tInt("Diák száma"), "template" to tStr("Sablon")), listOf("title"))),
        LlmTool("tree_slides_export", "TreeSlides exportálása a telefonon támogatott txt/html formátumba.", schema(mapOf("id" to tStr("Diasorazonosító"), "format" to tStr("txt vagy html")), listOf("id"))),
        LlmTool("tree_slides_template", "TreeSlides diasorból sablonfájlt ment.", schema(mapOf("name" to tStr("Sablon neve"), "fromId" to tStr("Forrás diasorazonosító")), listOf("name"))),
        LlmTool("tree_slides_video", "Videó URL-t állít be egy dián.", schema(mapOf("id" to tStr("Diasorazonosító"), "slide" to tInt("Dia indexe, 0-tól"), "src" to tStr("Videó URL-je"), "caption" to tStr("Felirat")), listOf("id", "slide", "src"))),
        LlmTool("tree_slides_element", "Szöveget vagy alakzatot ad, mozgat vagy töröl egy dián.", schema(mapOf("id" to tStr("Diasorazonosító"), "slide" to tInt("Dia indexe, 0-tól"), "action" to tStr("add, move vagy delete"), "elementId" to tStr("Elemazonosító"), "type" to tStr("text vagy shape"), "text" to tStr("Szöveg"), "x" to tStr("X"), "y" to tStr("Y"), "shape" to tStr("Alakzat")), listOf("id", "slide", "action"))),
        LlmTool("pdf_edit", "PDF műveletek futtatása meglévő pdf_edit_file motorral.", schema(mapOf("path" to tStr("PDF útvonala"), "session" to tStr("PDF session"), "ops" to tArr("Műveletek"), "out" to tStr("Kimeneti fájl")), listOf("ops"))),
        LlmTool("request_secret", "Titkos érték bekérését jelzi; az érték soha nem kerül az ügynökhöz.", schema(mapOf("name" to tStr("Stabil titoknév"), "label" to tStr("Felhasználói címke"), "kind" to tStr("password, card vagy text"), "reason" to tStr("Indoklás")), listOf("name", "label", "kind"))),
        LlmTool("fill_secret", "Korábban bekért titok kitöltöttségét ellenőrzi, értéket nem ad vissza.", schema(mapOf("name" to tStr("Titok neve"), "secretId" to tStr("Titokazonosító")), listOf("name")))
    )

    suspend fun run(name: String, a: JsonObject, agent: String, tc: ToolCtx): String? = withContext(Dispatchers.IO) {
        when (name) {
            "create_page" -> createProject(a, agent, "pages", "index.html", pageHtml(a.s("title"), a.s("description"), a.s("html")))
            "update_page" -> updateProject(a, agent, "pages", "index.html")
            "create_game" -> createProject(a, agent, "games", "index.html", gameHtml(a.s("title"), a.s("prompt"), a.s("html")))
            "update_game", "rebuild_game" -> updateProject(a, agent, "games", "index.html")
            "list_games" -> listProjects(agent, "games", "játék")
            "create_3d" -> createProject(a, agent, "treed", "scene.js", a.s("code").ifBlank { "// TreeD modell: ${a.s("title")}\n// Ötlet: ${a.s("prompt")}\n" })
            "update_3d" -> updateProject(a, agent, "treed", "scene.js", "model")
            "list_3d" -> listProjects(agent, "treed", "TreeD")
            "delete_page" -> deleteProject(a, agent, "pages", "page", "WebPages oldal")
            "delete_game" -> deleteProject(a, agent, "games", "game", "játék")
            "delete_3d" -> deleteProject(a, agent, "treed", "model", "TreeD modell")
            "preview_game" -> previewProject(a, agent, "games", "game")
            "preview_3d" -> previewProject(a, agent, "treed", "model")
            "export_3d" -> export3d(a, agent)
            "tree_docs_create" -> docsCreate(a)
            "tree_docs_export" -> studioExport(a, agent, StudioDocs.DOCS)
            "tree_docs_template" -> studioTemplate(a, StudioDocs.DOCS)
            "tree_docs_footnote" -> { val n = StudioDocs.insertFootnote(a.s("id"), a.s("text")); result(if (n > 0) "updated" else "error", a.s("id")) }
            "tree_docs_change" -> docsChange(a)
            "tree_slides_create" -> slidesCreate(a)
            "tree_slides_export" -> studioExport(a, agent, StudioDocs.SLIDES)
            "tree_slides_template" -> studioTemplate(a, StudioDocs.SLIDES)
            "tree_slides_video" -> result(if (StudioDocs.setSlideVideo(a.s("id"), a.s("slide").toIntOrNull() ?: -1, StudioDocs.SlideVideo(src = a.s("src"), caption = a.s("caption")))) "updated" else "error", a.s("id"))
            "tree_slides_element" -> slidesElement(a)
            "pdf_edit" -> "Használd a pdf_edit_file eszközt: ez a telefon teljes PDF-szerkesztője (session, ops, out mezőkkel)."
            "request_secret" -> requestSecret(a)
            "fill_secret" -> fillSecret(a)
            else -> null
        }
    }

    /** Helyi projekt törlése; a telefonról közzétett példány (ha van) visszavonása. */
    private suspend fun deleteProject(a: JsonObject, agent: String, folder: String, key: String, label: String): String {
        val d = projectDir(a, agent, folder, key) ?: return "Nincs ilyen helyi $label-projekt: ${a.s(key)}"
        val id = d.name
        var note = ""
        val pub = runCatching { PhonePub.byId(id) }.getOrNull()
        if (pub != null) {
            note = if (pub.published) runCatching { PhonePub.unpublishNow(pub, Db.settings.value.syncCode) }.fold({ " A telefonról közzétett példány visszavonva." }, { " A közzétett példányt nem sikerült visszavonni: ${it.message}" })
            else runCatching { PhonePub.deleteNow(pub); " A közzétételi bejegyzés törölve." }.getOrElse { "" }
        }
        val ok = d.deleteRecursively()
        return if (ok) "Törölve: $label „$id”.$note" else "A(z) $id mappa törlése nem sikerült."
    }
    /** Helyi projekt megnyitása előnézetre a beépített megnyitóban. */
    private suspend fun previewProject(a: JsonObject, agent: String, folder: String, key: String): String {
        val d = projectDir(a, agent, folder, key) ?: return "Nincs ilyen helyi projekt: ${a.s(key)}"
        val f = listOf("index.html", "scene.js").map { File(d, it) }.firstOrNull { it.exists() }
            ?: return "A(z) ${d.name} projektben nincs megnyitható fájl (index.html vagy scene.js)."
        return Tools.execute("preview_file", buildJsonObject { put("path", JsonPrimitive(rel(agent, f))) }, agent, ToolCtx(""))
    }
    private fun createProject(a: JsonObject, agent: String, folder: String, fileName: String, content: String): String {
        val title = a.s("title", "Projekt"); val id = slug(title) + "-" + Integer.toHexString((Math.random() * 0xffff).toInt())
        val d = ws(agent, "$folder/$id"); File(d, fileName).writeText(content)
        File(d, "project.json").writeText(buildJsonObject { put("id", id); put("title", title); put("description", a.s("description")); put("updatedAt", System.currentTimeMillis()) }.toString())
        return result("created", id, rel(agent, d))
    }
    private fun projectDir(a: JsonObject, agent: String, folder: String, key: String): File? {
        val q = a.s(key).trim(); val base = ws(agent, folder); val direct = File(base, q)
        if (direct.isDirectory) return direct
        return base.listFiles { f -> f.isDirectory && (f.name == q || f.name.startsWith(q)) }?.firstOrNull()
    }
    private fun updateProject(a: JsonObject, agent: String, folder: String, fileName: String, key: String = "page"): String {
        val d = projectDir(a, agent, folder, key) ?: return "Nincs ilyen helyi projekt: ${a.s(key)}"
        val html = a.s("html"); val code = a.s("code"); val text = if (fileName == "scene.js") code else html
        if (text.isNotBlank()) File(d, fileName).writeText(text)
        if (a.s("title").isNotBlank()) File(d, "project.json").writeText(buildJsonObject { put("id", d.name); put("title", a.s("title")); put("updatedAt", System.currentTimeMillis()) }.toString())
        return result("updated", d.name, rel(agent, d))
    }
    private fun listProjects(agent: String, folder: String, label: String): String = ws(agent, folder).listFiles { f -> f.isDirectory }?.sortedByDescending { it.lastModified() }?.joinToString("\n") { d -> "- ${d.name}: ${File(d, "project.json").takeIf { it.exists() }?.readText()?.let { runCatching { Json.parseToJsonElement(it).jsonObject.s("title") }.getOrNull() ?: d.name } ?: d.name} (${rel(agent, d)})" } ?: "Nincs helyi $label-projekt."
    private fun pageHtml(title: String, description: String, supplied: String): String = supplied.ifBlank { "<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>${StudioDocs.escHtml(title)}</title></head><body><main><h1>${StudioDocs.escHtml(title)}</h1><p>${StudioDocs.escHtml(description)}</p></main></body></html>" }
    private fun gameHtml(title: String, prompt: String, supplied: String): String = supplied.ifBlank { "<!doctype html><html lang=\"hu\"><meta charset=\"utf-8\"><title>${StudioDocs.escHtml(title)}</title><canvas id=\"game\" width=\"800\" height=\"500\"></canvas><script>const c=document.getElementById('game'),x=c.getContext('2d');x.fillStyle='#102030';x.fillRect(0,0,c.width,c.height);x.fillStyle='#fff';x.font='28px sans-serif';x.fillText(${JsonPrimitive(title)},30,55);x.font='16px sans-serif';x.fillText(${JsonPrimitive(prompt)},30,90);</script></html>" }
    private fun docsCreate(a: JsonObject): String { val id = StudioDocs.createDoc(a.s("title")); val html = a.s("html").ifBlank { a.s("markdown").takeIf { it.isNotBlank() }?.let { Convert.mdToHtml(it) } ?: "" }; if (html.isNotBlank()) StudioDocs.saveDoc(id, a.s("title"), html); return result("created", id, StudioDocs.fileFor(StudioDocs.DOCS, id).absolutePath) }
    private fun docsChange(a: JsonObject): String {
        val id = a.s("id"); val action = a.s("action").lowercase(); val cid = a.s("changeId").ifBlank { null }
        val ok = when (action) { "add" -> StudioDocs.addTrackedInsertion(id, a.s("text"), a.s("author")); "accept" -> StudioDocs.resolveTrackedChanges(id, true, cid); "reject" -> StudioDocs.resolveTrackedChanges(id, false, cid); else -> false }
        return if (ok) result("updated", id) else "Az action értéke add, accept vagy reject, és a megadott elemnek léteznie kell."
    }
    private fun slidesElement(a: JsonObject): String {
        val id = a.s("id"); val i = a.s("slide").toIntOrNull() ?: -1; val eid = a.s("elementId")
        val ok = when (a.s("action").lowercase()) {
            "add" -> StudioDocs.addSlideElement(id, i, StudioDocs.SlideElement(eid.ifBlank { "e-" + System.currentTimeMillis().toString(16) }, type = if (a.s("type") == "shape") "shape" else "text", x = a.s("x").toFloatOrNull() ?: 120f, y = a.s("y").toFloatOrNull() ?: 120f, text = a.s("text"), shape = a.s("shape").ifBlank { "rect" }))
            "move" -> StudioDocs.moveSlideElement(id, i, eid, a.s("x").toFloatOrNull() ?: 120f, a.s("y").toFloatOrNull() ?: 120f)
            "delete" -> StudioDocs.deleteSlideElement(id, i, eid)
            else -> false
        }
        return result(if (ok) "updated" else "error", id)
    }
    private fun slidesCreate(a: JsonObject): String { val id = StudioDocs.createDeck(a.s("title")); return result("created", id, StudioDocs.fileFor(StudioDocs.SLIDES, id).absolutePath) }
    private fun listStudio(kind: String): String = StudioDocs.list(kind).joinToString("\n") { "- ${it.id}: ${it.title} (${it.size} bájt)" }.ifBlank { "Nincs ilyen elem." }
    private suspend fun studioExport(a: JsonObject, agent: String, kind: String): String { val id = a.s("id"); val f = StudioDocs.fileFor(kind, id); if (!f.exists()) return "Nincs ilyen elem: $id"; val target = a.s("format", "html").lowercase(); if (target !in Convert.targetsFor(f.name)) return "A telefonon a(z) $target export nem támogatott ehhez a formátumhoz. Támogatott: ${Convert.targetsFor(f.name).joinToString(", ")}"; val r = Convert.convert(f, target, Db.workspaceDir(agent), "${id}-$target"); return if (r.ok) "Exportálva: ${rel(agent, File(r.path))}" else r.error }
    private fun studioTemplate(a: JsonObject, kind: String): String { val id = a.s("fromId"); val src = if (id.isNotBlank()) StudioDocs.fileFor(kind, id) else null; val dir = File(StudioDocs.root(), "templates").apply { mkdirs() }; val out = File(dir, slug(a.s("name")) + if (kind == StudioDocs.SLIDES) ".treeslides" else ".treedocs"); if (src == null || !src.exists()) return "Sablon mentéséhez létező fromId szükséges."; out.writeBytes(src.readBytes()); return "Sablon elmentve: ${out.absolutePath}" }
    private fun export3d(a: JsonObject, agent: String): String { val d = projectDir(a, agent, "treed", "model") ?: return "Nincs ilyen TreeD-projekt."; if (a.s("format", "treed").lowercase() != "treed") return "A telefonon a TreeD forráscsomag (.treed ZIP) export támogatott; GLB/STL/3MF/OBJ exporthoz laptopos TreeD szükséges."; val out = File(d.parentFile, d.name + ".treed"); java.util.zip.ZipOutputStream(out.outputStream()).use { z -> d.walkTopDown().filter { it.isFile }.forEach { f -> z.putNextEntry(java.util.zip.ZipEntry(f.relativeTo(d).invariantSeparatorsPath)); z.write(f.readBytes()); z.closeEntry() } }; return "TreeD csomag exportálva: ${rel(agent, out)}" }
    private val pending = LinkedHashMap<String, String>()
    @Synchronized private fun requestSecret(a: JsonObject): String { val name = a.s("name").trim(); if (name.isBlank()) return "A name kötelező."; if (SecretStore.has("agent-secret:$name")) return buildJsonObject { put("status", "filled"); put("name", name) }.toString(); val id = "sec_" + newId("secret"); pending[name] = id; return buildJsonObject { put("status", "pending"); put("requestId", id); put("name", name); put("message", "A titokbekérő UI még nincs a chatbe kötve; a felhasználó biztonságos űrlapon töltheti ki.") }.toString() }
    @Synchronized private fun fillSecret(a: JsonObject): String { val name = a.s("name").trim(); return if (SecretStore.has("agent-secret:$name")) buildJsonObject { put("status", "filled"); put("name", name) }.toString() else buildJsonObject { put("status", if (pending.containsKey(name)) "pending" else "missing"); put("name", name) }.toString() }
}
