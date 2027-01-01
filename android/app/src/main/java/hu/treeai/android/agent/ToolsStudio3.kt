package hu.treeai.android.agent

import hu.treeai.android.core.fmtBytes
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.llm.Llm
import hu.treeai.android.llm.LlmMessage
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.llm.Providers
import hu.treeai.android.pages.PhonePub
import hu.treeai.android.pages.PhonePubItem
import hu.treeai.android.pages.Publish
import hu.treeai.android.studio.Convert
import hu.treeai.android.studio.DocsExtra
import hu.treeai.android.studio.PdfEdit
import hu.treeai.android.studio.PdfPro
import hu.treeai.android.studio.SlideVideo
import hu.treeai.android.studio.Spell
import hu.treeai.android.studio.StudioDocs
import hu.treeai.android.sync.CloudCollab
import hu.treeai.android.treed.TreedPub
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import java.io.File
import java.util.concurrent.TimeUnit

private fun JsonObject.str(k: String, def: String = ""): String = (this[k] as? JsonPrimitive)?.content ?: def

/**
 * A 0.6.1 / 1.0.22 új Android-eszközei: a három szerkesztő teljessége (PDF szöveg-átírás,
 * jelszó és jogosultságok, köteg, TreeDocs helyesírás és elemek, TreeSlides videó export és
 * AI, közös szerkesztés) és a korábban hiányzó eszközök (TreeD közzététel, hangátirat).
 */
object StudioTools3 {
    private const val MAX_OUT = 20000

    private fun result(status: String, id: String, extra: String = "") = buildJsonObject {
        put("status", status); put("id", id); if (extra.isNotBlank()) put("info", extra)
    }.toString()

    fun definitions(): List<LlmTool> = listOf(
        LlmTool("tree_docs_get", "TreeDocs dokumentum teljes tartalma: cím, nyers HTML és a szövege.", schema(mapOf("id" to tStr("Dokumentumazonosító")), listOf("id"))),
        LlmTool("tree_docs_edit", "TreeDocs dokumentum szerkesztése: HTML vagy Markdown cseréje, hozzáfűzése, előre illesztése, keresés-csere, átnevezés.", schema(mapOf("id" to tStr("Dokumentumazonosító"), "html" to tStr("Új HTML"), "markdown" to tStr("Új Markdown"), "mode" to tStr("replace, append vagy prepend"), "find" to tStr("Keresett szöveg"), "replace" to tStr("Csere szövege"), "all" to tBool("Minden előfordulás cseréje"), "title" to tStr("Új cím")), listOf("id"))),
        LlmTool("tree_docs_ai", "TreeDocs AI: írás, folytatás, átfogalmazás, rövidítés, fordítás, táblázat vagy vázlat készítése a beállított modellel.", schema(mapOf("id" to tStr("Dokumentumazonosító (írásnál üres)"), "task" to tStr("write, continue, rewrite, shorten, translate, table vagy outline"), "instruction" to tStr("Utasítás vagy téma"), "lang" to tStr("Cél nyelv fordításhoz (hu/en)"), "mode" to tStr("append, prepend vagy replace"), "title" to tStr("Cím új dokumentumnál")), listOf("task"))),
        LlmTool("tree_docs_spell", "TreeDocs helyesírás-ellenőrzés és elválasztás (magyar és angol szótár, javaslatok, javítás, szótagolás).", schema(mapOf("id" to tStr("Dokumentumazonosító"), "action" to tStr("check, fix vagy hyphenate"), "lang" to tStr("hu vagy en")), listOf("id"))),
        LlmTool("tree_docs_insert", "Elem beszúrása a TreeDocs dokumentumba: szövegdoboz, alakzat, diagram, SmartArt-szerű folyamat, egyenlet vagy összehasonlítás egy másik dokumentummal.", schema(mapOf("id" to tStr("Dokumentumazonosító"), "type" to tStr("textbox, shape, chart, smartart, equation vagy compare"), "text" to tStr("Szöveg"), "kind" to tStr("Fajta (alakzatnál rect/round/ellipse/arrow, diagramnál bar/line/pie, SmartArtnál steps/process/cycle)"), "color" to tStr("Szín"), "background" to tStr("Háttérszín"), "border" to tBool("Keret a szövegdobozon"), "width" to tInt("Szélesség"), "title" to tStr("Diagram címe"), "labels" to tArr("Diagram feliratai"), "values" to tArr("Diagram értékei", tNum("érték")), "steps" to tArr("SmartArt lépései"), "source" to tStr("Egyenlet LaTeX-szerű forrása"), "otherId" to tStr("Összehasonlítás: a másik dokumentum azonosítója")), listOf("id", "type"))),
        LlmTool("tree_slides_get", "TreeSlides diasor tartalma: cím, téma és a diák (cím, alcím, felsorolás, jegyzet, elemek).", schema(mapOf("id" to tStr("Diasorazonosító")), listOf("id"))),
        LlmTool("tree_slides_edit", "TreeSlides szerkesztése: dia szövegének írása, dia hozzáadása, törlése, mozgatása, átnevezés.", schema(mapOf("id" to tStr("Diasorazonosító"), "action" to tStr("set, add, delete, move, rename vagy notes"), "index" to tInt("Dia indexe, 0-tól"), "from" to tInt("Mozgatás: honnan"), "to" to tInt("Mozgatás: hová"), "title" to tStr("Dia vagy diasor címe"), "subtitle" to tStr("Alcím"), "bullets" to tArr("Felsorolás pontjai"), "notes" to tStr("Előadói jegyzet")), listOf("id", "action"))),
        LlmTool("tree_slides_ai", "TreeSlides AI: diasor készítése leírásból, egy dia átírása vagy jegyzet írása a beállított modellel.", schema(mapOf("id" to tStr("Diasorazonosító (új diasornál üres)"), "task" to tStr("deck, slide vagy notes"), "prompt" to tStr("Leírás vagy utasítás"), "index" to tInt("Dia indexe, 0-tól"), "count" to tInt("Diák száma"), "title" to tStr("Cím új diasornál")), listOf("task"))),
        LlmTool("tree_slides_video_export", "TreeSlides videó export MP4-be (a telefonon, MediaCodec-kel).", schema(mapOf("id" to tStr("Diasorazonosító"), "fps" to tInt("Képkocka másodpercenként"), "seconds" to tInt("Másodperc diánként"), "width" to tInt("Szélesség"), "height" to tInt("Magasság")), listOf("id"))),
        LlmTool("pdf_rewrite_text", "Meglévő PDF-szöveg átírása a helyén: a régi szöveg letakarása és az új szöveg ugyanazzal a mérettel a helyére írása (PDFBox).", schema(mapOf("path" to tStr("PDF útvonala vagy megnyitott PDF neve"), "find" to tStr("A régi szöveg (vagy egy részlete)"), "replace" to tStr("Az új szöveg"), "page" to tInt("Oldal indexe, 0-tól (opcionális)"), "password" to tStr("Jelszó, ha védett"), "out" to tStr("Kimeneti fájl neve (opcionális)")), listOf("find", "replace"))),
        LlmTool("pdf_protect", "PDF jelszavas védelme és jogosultsági zászlók (nyomtatás, másolás, szerkesztés, megjegyzés, űrlap, átrendezés) beállítása.", schema(mapOf("path" to tStr("PDF útvonala"), "userPassword" to tStr("Nyitási jelszó"), "ownerPassword" to tStr("Tulajdonosi jelszó"), "allowPrint" to tBool("Nyomtatás engedélyezve"), "allowCopy" to tBool("Másolás engedélyezve"), "allowEdit" to tBool("Szerkesztés engedélyezve"), "allowAnnot" to tBool("Megjegyzés engedélyezve"), "allowForm" to tBool("Űrlap kitöltése engedélyezve"), "allowAssemble" to tBool("Oldalak átrendezése engedélyezve"), "out" to tStr("Kimeneti fájl neve")), listOf())),
        LlmTool("pdf_unprotect", "PDF védelmének feloldása tulajdonosi jelszóval.", schema(mapOf("path" to tStr("PDF útvonala"), "password" to tStr("Tulajdonosi jelszó"), "out" to tStr("Kimeneti fájl neve")), listOf("path", "password"))),
        LlmTool("pdf_permissions", "Egy PDF jelszavas állapotának és jogosultságainak listázása.", schema(mapOf("path" to tStr("PDF útvonala"), "password" to tStr("Jelszó, ha kell")), listOf("path"))),
        LlmTool("pdf_batch", "Kötegelt PDF-feldolgozás: több PDF-en vízjel, oldalszámozás, metaadat-törlés, forgatás, jelszavas védelem vagy konvertálás.", schema(mapOf("folder" to tStr("Mappa a telefonon (opcionális)"), "paths" to tArr("Fájlútvonalak (opcionális)"), "op" to tStr("watermark, pagenumbers, metadata, rotate, protect vagy convert"), "watermark" to tStr("Vízjel szövege"), "degrees" to tInt("Forgatás foka (90, 180, 270)"), "format" to tStr("Konvertálás célformátuma (docx, xlsx, pptx, png)"), "password" to tStr("Nyitási jelszó"), "ownerPassword" to tStr("Tulajdonosi jelszó (védelemnél)"), "outDir" to tStr("Kimeneti mappa")), listOf("op"))),
        LlmTool("publish_3d", "TreeD modell közzététele a telefonról (scene.js → Three.js néző HTML → treeai-app.web.app/pages/<id>).", schema(mapOf("model" to tStr("Az azonosító vagy a mappa neve"), "title" to tStr("Cím (opcionális)"), "type" to tStr("web, model vagy print"), "emoji" to tStr("Emoji")), listOf("model"))),
        LlmTool("unpublish_3d", "Egy telefonról közzétett TreeD modell közzétételének visszavonása.", schema(mapOf("model" to tStr("Az azonosító")), listOf("model"))),
        LlmTool("media_transcribe", "Hang- vagy videófájl átirata szöveggé (OpenAI-kompatibilis /audio/transcriptions végpont, whisper-1, a beállított API-kulccsal).", schema(mapOf("path" to tStr("A hang- vagy videófájl útvonala"), "lang" to tStr("Nyelv kódja (opcionális, pl. hu)"), "prompt" to tStr("Kontextus a felismeréshez (opcionális)")), listOf("path"))),
        LlmTool("collab_create", "Közös szerkesztés szoba létrehozása (treeaiCollab); a kódot megkapja, ezzel lehet csatlakozni.", schema(mapOf("kind" to tStr("docs, slides vagy pdf"), "title" to tStr("Szoba címe"), "author" to tStr("A saját neved")), listOf("title"))),
        LlmTool("collab_join", "Csatlakozás egy közös szerkesztés szobához a kóddal.", schema(mapOf("code" to tStr("Szobakód")), listOf("code"))),
        LlmTool("collab_push", "Tartalom feltöltése a közös szerkesztés szobába (TreeDocs HTML, TreeSlides JSON vagy megadott szöveg).", schema(mapOf("code" to tStr("Szobakód"), "kind" to tStr("docs, slides vagy text"), "id" to tStr("TreeDocs/TreeSlides azonosító (opcionális)"), "content" to tStr("Közvetlen tartalom (opcionális)"), "author" to tStr("A saját neved")), listOf("code"))),
        LlmTool("collab_pull", "A közös szerkesztés szoba legfrissebb tartalmának letöltése.", schema(mapOf("code" to tStr("Szobakód")), listOf("code"))),
        LlmTool("collab_comment", "Megjegyzés a közös szerkesztés szobához (vagy a megjegyzések listázása, ha a text üres).", schema(mapOf("code" to tStr("Szobakód"), "text" to tStr("Megjegyzés szövege (üresen: lista)"), "anchor" to tStr("Hova vonatkozik (opcionális)"), "author" to tStr("A saját neved")), listOf("code")))
    )

    suspend fun run(name: String, a: JsonObject, agent: String, tc: ToolCtx): String? = withContext(Dispatchers.IO) {
        when (name) {
            "tree_docs_get" -> docsGet(a)
            "tree_docs_edit" -> docsEdit(a)
            "tree_docs_ai" -> docsAi(a)
            "tree_docs_spell" -> docsSpell(a)
            "tree_docs_insert" -> docsInsert(a)
            "tree_slides_get" -> slidesGet(a)
            "tree_slides_edit" -> slidesEdit(a)
            "tree_slides_ai" -> slidesAi(a)
            "tree_slides_video_export" -> slidesVideoExport(a)
            "pdf_rewrite_text" -> pdfRewrite(a, agent)
            "pdf_protect" -> pdfProtect(a, agent)
            "pdf_unprotect" -> pdfUnprotect(a, agent)
            "pdf_permissions" -> pdfPermissions(a, agent)
            "pdf_batch" -> pdfBatch(a, agent)
            "publish_3d" -> publish3d(a, agent)
            "unpublish_3d" -> unpublish3d(a)
            "media_transcribe" -> mediaTranscribe(a, agent)
            "collab_create" -> collabCreate(a)
            "collab_join" -> collabJoin(a)
            "collab_push" -> collabPush(a)
            "collab_pull" -> collabPull(a)
            "collab_comment" -> collabComment(a)
            else -> null
        }
    }

    /* ------------------------------ TreeDocs ------------------------------ */
    private fun docsGet(a: JsonObject): String {
        val id = a.s("id").trim()
        val doc = StudioDocs.loadDoc(id) ?: return "Nincs ilyen TreeDocs dokumentum: $id. Listázd: tree_docs_list."
        val text = StudioDocs.stripHtml(doc.html)
        return buildString {
            appendLine("Dokumentum: ${doc.title} ($id)")
            appendLine("Szöveg (${text.length} karakter):")
            appendLine(text.take(MAX_OUT / 2).ifBlank { "(üres)" })
            appendLine()
            appendLine("Nyers HTML (${doc.html.length} karakter):")
            append(doc.html.take(MAX_OUT))
            if (doc.comments.isNotEmpty()) appendLine("\n\nMegjegyzések: ${doc.comments.size} db")
            if (doc.footnotes.isNotEmpty()) appendLine("Lábjegyzetek: ${doc.footnotes.size} db")
        }
    }

    private fun docsEdit(a: JsonObject): String {
        val id = a.s("id").trim()
        val doc = StudioDocs.loadDoc(id) ?: return "Nincs ilyen TreeDocs dokumentum: $id."
        val md = a.s("markdown")
        val given = a.s("html").ifBlank { if (md.isNotBlank()) Convert.mdToHtml(md) else "" }
        val find = a.s("find")
        val repl = a.s("replace")
        var html = doc.html
        var changed = 0
        if (find.isNotBlank()) {
            if (!html.contains(find)) return "A keresett szöveg nincs a dokumentumban: „$find”."
            val all = a["all"]?.jsonPrimitive?.booleanOrNull == true
            changed = if (all) Regex(Regex.escape(find)).findAll(html).count() else 1
            html = if (all) html.replace(find, repl) else html.replaceFirst(find, repl)
        } else if (given.isNotBlank()) {
            html = when (a.s("mode", "append").lowercase()) {
                "replace" -> given
                "prepend" -> given + doc.html
                else -> doc.html + given
            }
        } else if (a.s("title").isBlank()) {
            return "Adj meg valamit: html, markdown, find+replace vagy title."
        }
        val title = a.s("title").trim().ifBlank { doc.title }
        val ok = StudioDocs.saveDoc(id, title, html)
        return if (ok) result("updated", id, if (find.isNotBlank()) "Keresés-csere: $changed előfordulás, ${html.length} karakter" else "${html.length} karakter") else "A mentés nem sikerült."
    }

    /** Egy egyszerű LLM-hívás a beállított chat-modellel (nem indít eszközöket). */
    private fun ask(system: String, user: String, maxChars: Int = 12000): String {
        val s = Db.settings.value
        val model = s.model.ifBlank { Providers.presetOf(s).models.firstOrNull() ?: Llm.defaultModel(s.provider) }
        val res = Llm.complete(s, model, system, listOf(LlmMessage("user", user)), emptyList()) {}
        return res.text.trim().take(maxChars)
    }

    private fun docsAi(a: JsonObject): String {
        val task = a.s("task").lowercase().ifBlank { "write" }
        val id = a.s("id").trim()
        val doc = if (id.isNotBlank()) StudioDocs.loadDoc(id) else null
        if (id.isNotBlank() && doc == null) return "Nincs ilyen TreeDocs dokumentum: $id."
        val instr = a.s("instruction").trim()
        val lang = if (a.s("lang").lowercase().startsWith("en")) "English" else "magyar"
        val plain = doc?.let { StudioDocs.stripHtml(it.html) } ?: ""
        if (task != "write" && task != "table" && task != "outline" && plain.isBlank()) return "Ehhez a feladathoz nem üres dokumentum kell (id)."
        if (instr.isBlank() && task in setOf("write", "rewrite", "translate", "table", "outline")) return "Adj meg utasítást vagy témát (instruction)."
        val (sys, usr) = when (task) {
            "continue" -> "Te egy dokumentumszerkesztő asszisztens vagy. Folytasd a szöveget ugyanabban a stílusban és nyelven, csak a folytatást írd, HTML nélkül." to ("Szöveg eddig:\n$plain\n\n" + if (instr.isNotBlank()) "Kérés: $instr" else "Folytasd.")
            "rewrite" -> "Te egy dokumentumszerkesztő asszisztens vagy. Fogalmazd át a szöveget, csak a kész szöveget írd, HTML nélkül." to "Szöveg:\n$plain\n\nKérés: ${instr.ifBlank { "fogalmazd át világosabban" }}"
            "shorten" -> "Te egy dokumentumszerkesztő asszisztens vagy. Rövidítsd a szöveget, csak a kész szöveget írd, HTML nélkül." to "Szöveg:\n$plain\n\nKérés: ${instr.ifBlank { "rövidítsd a lényegre" }}"
            "translate" -> "Te egy fordító. Csak a fordítást írd, HTML nélkül." to "Fordítsd $lang nyelvre:\n$plain\n\n${instr}"
            "table" -> "Te egy dokumentumszerkesztő asszisztens vagy. Csak egy HTML táblázatot adj vissza (<table>…</table>, th/td cellákkal), más szöveg nélkül." to ("Téma: $instr" + if (plain.isNotBlank()) "\n\nA dokumentum szövege:\n${plain.take(6000)}" else "")
            "outline" -> "Te egy dokumentumszerkesztő asszisztens vagy. Vázlatot írsz. Csak HTML-t adj vissza (h2 és ul/li elemek), más szöveg nélkül." to "Téma: $instr"
            else -> "Te egy dokumentumszerkesztő asszisztens vagy. Csak HTML-t adj vissza (h2, p, ul/li, strong, em), más szöveg nélkül." to ("Írj egy részt erről: $instr" + if (plain.isNotBlank()) "\n\nAz eddigi dokumentum:\n${plain.take(6000)}" else "")
        }
        val raw = runCatching { ask(sys, usr) }.getOrElse { return "Az AI-hívás nem sikerült: ${it.message}" }
        if (raw.isBlank()) return "Az AI nem adott vissza szöveget."
        var snippet = raw
        if (snippet.contains("```")) snippet = snippet.replace(Regex("```[a-zA-Z]*\\n?"), "").trim()
        val isHtmlTask = task in setOf("write", "table", "outline")
        if (isHtmlTask && !snippet.contains("<")) snippet = snippet.split(Regex("\\n\\s*\\n")).joinToString("") { "<p>${StudioDocs.escHtml(it.trim())}</p>" }
        if (task == "table" && !snippet.contains("<table")) return "Az AI nem táblázatot adott vissza:\n${snippet.take(1500)}"
        val mode = a.s("mode").lowercase().ifBlank { if (task in setOf("rewrite", "shorten", "translate")) "replace" else "append" }
        val targetId: String; val title: String; val newHtml: String
        if (doc == null) {
            title = a.s("title").trim().ifBlank { instr.take(60).ifBlank { "AI dokumentum" } }
            targetId = StudioDocs.createDoc(title)
            newHtml = if (snippet.contains("<")) snippet else "<p>${StudioDocs.escHtml(snippet)}</p>"
        } else {
            targetId = doc.id; title = doc.title
            newHtml = when (mode) {
                "prepend" -> snippet + doc.html
                "append" -> doc.html + snippet
                else -> if (snippet.contains("<")) snippet else "<p>${StudioDocs.escHtml(snippet)}</p>"
            }
        }
        val ok = StudioDocs.saveDoc(targetId, title, newHtml)
        return if (ok) "Kész: $task → $targetId (${newHtml.length} karakter). ${if (doc == null) "Új dokumentum." else "A mód: $mode."}\n\n${StudioDocs.stripHtml(snippet).take(1200)}"
        else "A mentés nem sikerült."
    }

    private fun docsSpell(a: JsonObject): String {
        val id = a.s("id").trim()
        val doc = StudioDocs.loadDoc(id) ?: return "Nincs ilyen TreeDocs dokumentum: $id."
        val lang = a.s("lang").lowercase().ifBlank { doc.spellLang }.let { if (it.startsWith("en")) "en" else "hu" }
        val action = a.s("action").lowercase().ifBlank { "check" }
        val text = StudioDocs.stripHtml(doc.html)
        return when (action) {
            "check" -> {
                val issues = Spell.spellCheckText(text, lang)
                StudioDocs.setDocFeatures(id, spellLang = lang, spellCheck = true)
                if (issues.isEmpty()) "Nincs helyesírási hiba ($lang szótár, ${text.length} karakter)."
                else "Helyesírás ($lang): ${issues.size} szó. " + issues.take(60).joinToString("; ") { i -> "${i.word} → ${i.suggestions.take(3).joinToString(", ").ifBlank { "nincs javaslat" }}" }
            }
            "fix" -> {
                val issues = Spell.spellCheckText(text, lang)
                var html = doc.html; var fixed = 0
                for (w in issues.map { it.word }.distinct()) {
                    val sug = Spell.suggest(w, lang, 1).firstOrNull() ?: continue
                    val rx = Regex("(?<![\\p{L}])" + Regex.escape(w) + "(?![\\p{L}])")
                    val n = rx.findAll(html).count()
                    if (n > 0) { html = rx.replace(html, sug); fixed += n }
                }
                if (fixed == 0) return "Nem volt javítható hiba ($lang)."
                val ok = StudioDocs.saveDoc(id, doc.title, html)
                if (ok) "Kijavítva: $fixed szó ($lang)." else "A mentés nem sikerült."
            }
            "hyphenate" -> {
                val out = Spell.hyphenateHtml(doc.html, lang)
                val n = out.count { it == '\u00AD' }
                val ok = StudioDocs.saveDoc(id, doc.title, out)
                if (ok) "Elválasztás kész: $n szótaghatár ($lang)." else "A mentés nem sikerült."
            }
            else -> "Az action értéke check, fix vagy hyphenate."
        }
    }

    private fun strList(a: JsonObject, key: String): List<String> {
        val el = a[key] ?: return emptyList()
        if (el is JsonArray) return el.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }.filter { it.isNotEmpty() }
        return (el as? JsonPrimitive)?.contentOrNull?.split('\n')?.map { it.trim().trimStart('-', '•', '*').trim() }?.filter { it.isNotEmpty() } ?: emptyList()
    }

    private fun docsInsert(a: JsonObject): String {
        val id = a.s("id").trim()
        val doc = StudioDocs.loadDoc(id) ?: return "Nincs ilyen TreeDocs dokumentum: $id."
        val type = a.s("type").lowercase().ifBlank { "textbox" }
        val kind = a.s("kind").trim()
        return when (type) {
            "textbox" -> { val s = DocsExtra.textboxHtml(a.s("text"), a["border"]?.jsonPrimitive?.booleanOrNull ?: true, a.s("background", "#f4f7fb"), a.s("width").toIntOrNull() ?: 520); done(id, DocsExtra.insert(id, s), type) }
            "shape" -> { val s = DocsExtra.shapeHtml(kind.ifBlank { "rect" }, a.s("color", "#2f6b4f"), a.s("width").toIntOrNull() ?: 120); done(id, DocsExtra.insert(id, s), type) }
            "chart" -> {
                val labels = strList(a, "labels"); val values = strList(a, "values").mapNotNull { it.replace(',', '.').toDoubleOrNull() }
                if (labels.isEmpty() || labels.size != values.size) return "A diagramhoz ugyanannyi felirat (labels) és számérték (values) kell."
                val s = DocsExtra.chartHtml(a.s("title"), labels, values, kind.ifBlank { "bar" }, a.s("width").toIntOrNull() ?: 560, 340)
                done(id, DocsExtra.insert(id, s), type)
            }
            "smartart", "smart-art" -> {
                val steps = strList(a, "steps"); if (steps.isEmpty()) return "A SmartArt-elemhez legalább egy lépés kell (steps)."
                done(id, DocsExtra.insert(id, DocsExtra.smartArtHtml(steps, kind.ifBlank { "steps" })), type)
            }
            "equation" -> {
                val src = a.s("source").ifBlank { a.s("text") }; if (src.isBlank()) return "Adj meg egy egyenletet (source)."
                done(id, DocsExtra.insert(id, DocsExtra.equationHtml(src)), type)
            }
            "compare" -> {
                val other = StudioDocs.loadDoc(a.s("otherId").trim()) ?: return "Az összehasonlításhoz létező otherId kell."
                val cmp = DocsExtra.compareHtml(doc.html, other.html)
                val ok = StudioDocs.saveDoc(id, doc.title + " – összehasonlítás", cmp)
                if (ok) "Összehasonlítás kész: $id a(z) ${other.id} dokumentummal." else "A mentés nem sikerült."
            }
            else -> "Ismeretlen elem: $type. Használd: textbox, shape, chart, smartart, equation vagy compare."
        }
    }
    private fun done(id: String, ok: Boolean, type: String): String = if (ok) "Beszúrva: $type → $id" else "Nem sikerült a(z) $type beszúrása (nincs ilyen dokumentum: $id)."

    /* ------------------------------ TreeSlides ------------------------------ */
    private fun slidesGet(a: JsonObject): String {
        val id = a.s("id").trim()
        val deck = StudioDocs.loadDeck(id) ?: return "Nincs ilyen TreeSlides diasor: $id. Listázd: tree_slides_list."
        return buildString {
            appendLine("Diasor: ${deck.title} ($id), téma: ${deck.themeId}, ${deck.slides.size} dia")
            deck.slides.forEachIndexed { i, s ->
                appendLine("${i + 1}. [${s.layout}] ${s.title.ifBlank { "(cím nélkül)" }}" + (if (s.subtitle.isNotBlank()) " – ${s.subtitle}" else ""))
                s.bullets.forEach { appendLine("   • $it") }
                if (s.notes.isNotBlank()) appendLine("   jegyzet: ${s.notes.take(300)}")
                if (s.elements.isNotEmpty()) appendLine("   elemek: " + s.elements.joinToString(", ") { "${it.type}:${it.text.ifBlank { it.shape }}" })
                if (s.video.src.isNotBlank()) appendLine("   videó: ${s.video.src.take(120)}")
                if (s.chartValues.isNotEmpty()) appendLine("   diagram (${s.chartType}): ${s.chartLabels.zip(s.chartValues).joinToString(", ") { "${it.first}=${it.second}" }}")
            }
        }.take(MAX_OUT)
    }

    private fun slidesEdit(a: JsonObject): String {
        val id = a.s("id").trim()
        val deck = StudioDocs.loadDeck(id) ?: return "Nincs ilyen TreeSlides diasor: $id."
        val action = a.s("action").lowercase()
        val idx = a.s("index").toIntOrNull() ?: -1
        return when (action) {
            "add" -> { val n = StudioDocs.addSlide(id); if (n < 0) "Nem sikerült dia hozzáadása." else "Új dia: $id → ${n + 1}. dia (index $n)." }
            "delete" -> if (StudioDocs.deleteSlide(id, idx)) "Törölve: $id → $idx. dia. Most ${deck.slides.size - 1} dia." else "Nincs ilyen dia: $idx."
            "move" -> if (StudioDocs.moveSlide(id, a.s("from").toIntOrNull() ?: -1, a.s("to").toIntOrNull() ?: -1)) "Áthelyezve: ${a.s("from")} → ${a.s("to")}." else "Érvénytelen from/to."
            "rename" -> if (StudioDocs.renameDeck(id, a.s("title"))) "A diasor címe: ${a.s("title")}" else "A mentés nem sikerült."
            "set", "notes" -> {
                val cur = deck.slides.getOrNull(idx) ?: return "Nincs ilyen dia: $idx (0–${deck.slides.size - 1})."
                val bullets = if (a.containsKey("bullets")) strList(a, "bullets") else cur.bullets
                val title = if (a.containsKey("title")) a.s("title") else cur.title
                val sub = if (a.containsKey("subtitle")) a.s("subtitle") else cur.subtitle
                val notes = if (a.containsKey("notes")) a.s("notes") else cur.notes
                if (StudioDocs.saveSlideText(id, idx, title, sub, bullets, notes)) "Frissítve: $id → $idx. dia." else "A mentés nem sikerült."
            }
            else -> "Az action értéke set, add, delete, move, rename vagy notes."
        }
    }

    private fun extractJson(text: String): String? {
        val a = text.indexOf('['); val o = text.indexOf('{')
        val start = listOf(a, o).filter { it >= 0 }.minOrNull() ?: return null
        val open = text[start]; val close = if (open == '[') ']' else '}'
        val end = text.lastIndexOf(close)
        if (end <= start) return null
        return text.substring(start, end + 1)
    }

    private fun slidesAi(a: JsonObject): String {
        val task = a.s("task").lowercase().ifBlank { "deck" }
        val prompt = a.s("prompt").trim()
        if (prompt.isBlank() && task != "notes") return "Adj meg leírást (prompt)."
        return when (task) {
            "deck" -> {
                val count = (a.s("count").toIntOrNull() ?: 6).coerceIn(1, 20)
                val sys = "Te egy diasor-készítő vagy. Csak egy JSON tömböt adj vissza, más szöveg nélkül: [{\"title\":\"…\",\"subtitle\":\"…\",\"bullets\":[\"…\",\"…\"],\"notes\":\"…\"}]. A szöveg magyar (vagy a kérés nyelve), tömör, diára való."
                val usr = "Készíts pontosan $count diából álló diasort erről: $prompt"
                val raw = runCatching { ask(sys, usr, 16000) }.getOrElse { return "Az AI-hívás nem sikerült: ${it.message}" }
                val js = extractJson(raw) ?: return "Az AI nem JSON-t adott vissza:\n${raw.take(1200)}"
                val arr = runCatching { Json.parseToJsonElement(js).jsonArray }.getOrNull() ?: return "Az AI JSON-je nem olvasható: ${js.take(800)}"
                val title = a.s("title").trim().ifBlank { prompt.take(60) }
                val id = StudioDocs.createDeck(title)
                var n = 0
                for (el in arr.take(count)) {
                    val o = el as? JsonObject ?: continue
                    val first = StudioDocs.loadDeck(id)?.slides?.size ?: 0
                    val ix = if (first == 0) 0 else StudioDocs.addSlide(id)
                    if (ix < 0) continue
                    StudioDocs.saveSlideText(id, ix, o.str("title"), o.str("subtitle"), (o["bullets"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList(), o.str("notes"))
                    n++
                }
                if (n == 0) return "Nem sikerült diát készíteni a válaszból."
                "Diasor elkészült: $id – $n dia. Cím: $title. Nézd meg a TreeSlides panelen (tree_slides_get $id)."
            }
            "slide" -> {
                val id = a.s("id").trim(); val deck = StudioDocs.loadDeck(id) ?: return "Nincs ilyen TreeSlides diasor: $id."
                val idx = a.s("index").toIntOrNull() ?: -1; val cur = deck.slides.getOrNull(idx) ?: return "Nincs ilyen dia: $idx."
                val sys = "Te egy diasor-szerkesztő vagy. Csak egy JSON objektumot adj vissza: {\"title\":\"…\",\"subtitle\":\"…\",\"bullets\":[\"…\"],\"notes\":\"…\"}, más szöveg nélkül."
                val usr = "A dia most: cím=«${cur.title}», alcím=«${cur.subtitle}», felsorolás=«${cur.bullets.joinToString("; ")}».\nUtasítás: $prompt"
                val raw = runCatching { ask(sys, usr, 8000) }.getOrElse { return "Az AI-hívás nem sikerült: ${it.message}" }
                val js = extractJson(raw) ?: return "Az AI nem JSON-t adott vissza:\n${raw.take(1200)}"
                val o = runCatching { Json.parseToJsonElement(js).jsonObject }.getOrNull() ?: return "Az AI JSON-je nem olvasható."
                val bullets = (o["bullets"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: cur.bullets
                val ok = StudioDocs.saveSlideText(id, idx, o.str("title").ifBlank { cur.title }, o.str("subtitle").ifBlank { cur.subtitle }, bullets, o.str("notes").ifBlank { cur.notes })
                if (ok) "Dia frissítve: $id → $idx. dia." else "A mentés nem sikerült."
            }
            "notes" -> {
                val id = a.s("id").trim(); val deck = StudioDocs.loadDeck(id) ?: return "Nincs ilyen TreeSlides diasor: $id."
                val idx = a.s("index").toIntOrNull() ?: -1; val cur = deck.slides.getOrNull(idx) ?: return "Nincs ilyen dia: $idx."
                val raw = runCatching { ask("Te előadói jegyzeteket írsz egy diához. Csak a jegyzet szövegét írd, magyarul, 2–4 mondat.", "Dia: «${cur.title}» – ${cur.subtitle}; felsorolás: ${cur.bullets.joinToString("; ")}. ${prompt.takeIf { it.isNotBlank() }?.let { "Kérés: $it" } ?: ""}", 3000) }.getOrElse { return "Az AI-hívás nem sikerült: ${it.message}" }
                if (raw.isBlank()) return "Az AI nem adott vissza jegyzetet."
                val ok = StudioDocs.saveSlideText(id, idx, cur.title, cur.subtitle, cur.bullets, raw)
                if (ok) "Jegyzet kész: $id → $idx. dia.\n$raw" else "A mentés nem sikerült."
            }
            else -> "A task értéke deck, slide vagy notes."
        }
    }

    private fun slidesVideoExport(a: JsonObject): String {
        val id = a.s("id").trim()
        val deck = StudioDocs.loadDeck(id) ?: return "Nincs ilyen TreeSlides diasor: $id."
        if (!SlideVideo.canExport()) return "A telefonon a videó export nem támogatott (MediaCodec/MediaMuxer nem elérhető ezen az eszközön)."
        val dir = File(Db.appContext.filesDir, "exports").apply { mkdirs() }
        val out = File(dir, "$id.mp4")
        val fps = (a.s("fps").toIntOrNull() ?: 12).coerceIn(1, 30)
        val sec = (a.s("seconds").toIntOrNull() ?: 2).coerceIn(1, 10)
        val w = (a.s("width").toIntOrNull() ?: 1280).coerceIn(320, 1920).let { it / 2 * 2 }
        val h = (a.s("height").toIntOrNull() ?: 720).coerceIn(180, 1080).let { it / 2 * 2 }
        val ok = runCatching { SlideVideo.exportMp4(deck, out, fps, sec, w, h) }.getOrElse { return "A videó export nem sikerült: ${it.message}" }
        if (!ok || !out.exists() || out.length() < 1024) return "A videó export nem sikerült (a fájl nem jött létre)."
        return "Videó elkészült: ${out.absolutePath} (${fmtBytes(out.length())}, ${deck.slides.size} dia, ${w}×$h, $fps képkocka/mp, $sec mp/dia)."
    }

    /* ------------------------------ PDF ------------------------------ */
    private fun resolvePdfFile(a: JsonObject, agent: String, key: String = "path"): File? {
        val p = a.s(key).trim()
        if (p.isBlank()) return null
        runCatching { OpenedFiles.ensureLoaded() }
        runCatching { OpenedFiles.docs.firstOrNull { it.name.equals(p, true) || it.id == p }?.let { OpenedFiles.workFile(it) } }.getOrNull()?.let { if (it.exists() && it.isFile) return it }
        val direct = File(p); if (direct.isAbsolute && direct.exists() && direct.isFile) return direct
        return runCatching { Db.resolveInWorkspace(agent, p) }.getOrNull()?.takeIf { it.exists() && it.isFile }
    }
    private fun outPdf(a: JsonObject, src: File, suffix: String, key: String = "out"): File {
        val o = a.s(key).trim()
        if (o.isNotBlank()) {
            val f = if (File(o).isAbsolute) File(o) else Db.resolveInWorkspace("", o) ?: File(src.parentFile, o)
            f.parentFile?.mkdirs(); return f
        }
        val base = src.nameWithoutExtension
        var f = File(src.parentFile, "$base-$suffix.pdf"); var n = 2
        while (f.exists() && f.absolutePath != src.absolutePath) { f = File(src.parentFile, "$base-$suffix-$n.pdf"); n++ }
        return f
    }

    private fun pdfRewrite(a: JsonObject, agent: String): String {
        val src = resolvePdfFile(a, agent) ?: return "Nincs ilyen PDF. Adj meg érvényes path-ot (vagy nyiss meg egy PDF-et a Fájlok panelen)."
        val find = a.s("find"); val repl = a.s("replace")
        if (find.isBlank()) return "Adj meg egy keresett szöveget (find)."
        val password = a.s("password")
        val onlyPage = a.s("page").toIntOrNull() ?: -1
        if (PdfPro.isEncrypted(src) && password.isBlank()) return "A PDF jelszóval védett. Add meg a jelszót (password)."
        val total = PdfPro.pageCount(src, password)
        if (total <= 0) return "A PDF nem olvasható (sérült vagy hibás jelszó)."
        val out = outPdf(a, src, "atirt")
        var work = File(src.parentFile, src.nameWithoutExtension + ".rewrite-tmp.pdf")
        work.writeBytes(src.readBytes())
        var changed = 0; var lastItem: PdfPro.TextItem? = null
        try {
            for (round in 0 until 30) {
                var target: PdfPro.TextItem? = null; var newText = ""
                val pages = if (onlyPage >= 0) listOf(onlyPage) else (0 until total).toList()
                outer@ for (pg in pages) {
                    for (it in PdfPro.textItems(work, pg, password, 800)) {
                        if (it.text.contains(find)) { target = it; newText = it.text.replace(find, repl); break@outer }
                    }
                }
                val t = target ?: break
                if (!PdfPro.rewriteText(work, out, t, newText, password)) return "A szöveg átírása nem sikerült (a PDFBox nem tudta újrarajzolni: „${t.text.take(60)}”)."
                work.delete(); work = File(src.parentFile, src.nameWithoutExtension + ".rewrite-tmp.pdf"); work.writeBytes(out.readBytes())
                changed++; lastItem = t
            }
        } finally { work.delete() }
        if (changed == 0) { out.delete(); return "A keresett szöveg („$find”) nem található a PDF szövegrétegében. Lehet, hogy beszkennelt (OCR kell): próbáld a PDF olvasása/OCR eszközt." }
        val t = lastItem!!
        return "Kész: $changed előfordulás átírva ($total oldal).\nKimenet: ${out.absolutePath} (${fmtBytes(out.length())})\nAz utolsó elem: „${t.text}” → betűméret ${"%.1f".format(t.size)} pt, betűtípus: ${t.font}."
    }

    private fun pdfProtect(a: JsonObject, agent: String): String {
        val src = resolvePdfFile(a, agent) ?: return "Nincs ilyen PDF."
        val user = a.s("userPassword"); val owner = a.s("ownerPassword")
        if (user.isBlank() && owner.isBlank()) return "Adj meg legalább egy jelszót (userPassword vagy ownerPassword)."
        fun b(k: String) = a[k]?.jsonPrimitive?.booleanOrNull ?: true
        val o = PdfPro.ProtectOpts(user, owner, b("allowPrint"), b("allowCopy"), b("allowEdit"), b("allowAnnot"), b("allowForm"), b("allowAssemble"))
        val out = outPdf(a, src, "vedett")
        if (!PdfPro.protect(src, out, o)) return "A jelszavas védelem nem sikerült (PDFBox hiba)."
        return "A PDF védve: ${out.absolutePath} (${fmtBytes(out.length())}).\nJogosultságok: " + PdfPro.permissions(out, user).joinToString(", ").ifBlank { "csak a jelszóval nyitható" }
    }

    private fun pdfUnprotect(a: JsonObject, agent: String): String {
        val src = resolvePdfFile(a, agent) ?: return "Nincs ilyen PDF."
        val pw = a.s("password"); if (pw.isBlank()) return "Add meg a tulajdonosi jelszót (password)."
        val out = outPdf(a, src, "feloldott")
        if (!PdfPro.unlock(src, out, pw)) { out.delete(); return "A feloldás nem sikerült: rossz a jelszó, vagy a PDF nem védett." }
        return "A védelem feloldva: ${out.absolutePath} (${fmtBytes(out.length())})."
    }

    private fun pdfPermissions(a: JsonObject, agent: String): String {
        val src = resolvePdfFile(a, agent) ?: return "Nincs ilyen PDF."
        val pw = a.s("password")
        if (!PdfPro.isEncrypted(src)) return "A PDF nincs jelszóval védve (${PdfPro.pageCount(src, pw)} oldal)."
        val list = PdfPro.permissions(src, pw)
        if (list.isEmpty()) return "A PDF védett, de a megadott jelszóval nem olvasható."
        return "Védett PDF, jogosultságok:\n- " + list.joinToString("\n- ")
    }

    private suspend fun pdfBatch(a: JsonObject, agent: String): String {
        val op = a.s("op").lowercase()
        val files = ArrayList<File>()
        val paths = strList(a, "paths")
        if (paths.isNotEmpty()) for (p in paths) { resolvePdfFile(buildJsonObject { put("path", p) }, agent)?.let { files.add(it) } }
        if (files.isEmpty()) {
            val folder = a.s("folder").trim()
            val dir = if (folder.isNotBlank()) (Db.resolveInWorkspace(agent, folder) ?: File(folder)) else File(Db.appContext.filesDir, "pdf")
            if (dir.isDirectory) dir.listFiles { f -> f.isFile && f.name.lowercase().endsWith(".pdf") }?.sortedBy { it.name }?.let { files.addAll(it) }
        }
        if (files.isEmpty()) return "Nem találtam PDF-et. Adj meg mappát (folder) vagy fájlokat (paths), vagy nyiss meg PDF-eket."
        val outDir = a.s("outDir").trim().let { if (it.isNotBlank()) (Db.resolveInWorkspace(agent, it) ?: File(it)) else File(Db.appContext.filesDir, "pdf-batch") }.apply { mkdirs() }
        val password = a.s("password")
        var ok = 0; val errors = ArrayList<String>()
        for (f in files) {
            val base = f.nameWithoutExtension
            try {
                when (op) {
                    "watermark" -> { val out = File(outDir, "$base-vizjel.pdf"); val n = PdfEdit.apply(f, out, emptyList(), watermark = a.s("watermark").ifBlank { "TreeAI" }); if (n > 0) ok++ else errors.add("${f.name}: vízjel") }
                    "pagenumbers" -> { val out = File(outDir, "$base-oldszam.pdf"); val n = PdfEdit.apply(f, out, emptyList(), pageNumbers = true); if (n > 0) ok++ else errors.add("${f.name}: oldalszám") }
                    "rotate" -> { val deg = a.s("degrees").toIntOrNull() ?: 90; val out = File(outDir, "$base-forgatott.pdf"); val cnt = PdfEdit.pageCount(f); val n = PdfEdit.apply(f, out, (0 until cnt).map { PdfEdit.Op("rotate", page = it, degrees = deg) }); if (n > 0) ok++ else errors.add("${f.name}: forgatás") }
                    "metadata" -> { val out = File(outDir, "$base-meta.pdf"); if (PdfPro.removeMetadata(f, out, password)) ok++ else errors.add("${f.name}: metaadat") }
                    "protect" -> { val out = File(outDir, "$base-vedett.pdf"); val o = PdfPro.ProtectOpts(a.s("userPassword"), a.s("ownerPassword").ifBlank { "treeai" }); if (PdfPro.protect(f, out, o, password)) ok++ else errors.add("${f.name}: védelem") }
                    "convert" -> {
                        val fmt = a.s("format").trim().lowercase().ifBlank { "docx" }
                        val r = Convert.convert(f, fmt, outDir, "$base-$fmt")
                        if (r.ok) ok++ else errors.add("${f.name}: ${r.error.take(100)}")
                    }
                    else -> return "Az op értéke: watermark, pagenumbers, metadata, rotate, protect vagy convert."
                }
            } catch (e: Throwable) { errors.add("${f.name}: ${e.message}") }
        }
        return "Köteg kész ($op): $ok / ${files.size} fájl.\nKimenet: ${outDir.absolutePath}" + (if (errors.isNotEmpty()) "\nHibák:\n- " + errors.take(10).joinToString("\n- ") else "")
    }

    /* ------------------------------ TreeD közzététel ------------------------------ */
    private fun projectDir(agent: String, folder: String, key: String, q: String): File? {
        val base = File(Db.workspaceDir(agent), folder).apply { mkdirs() }
        val direct = File(base, q); if (q.isNotBlank() && direct.isDirectory) return direct
        return base.listFiles { f -> f.isDirectory && (f.name == q || f.name.startsWith(q)) }?.firstOrNull()
    }
    private suspend fun publish3d(a: JsonObject, agent: String): String {
        val d = projectDir(agent, "treed", "model", a.s("model").trim()) ?: return "Nincs ilyen helyi TreeD-projekt: ${a.s("model")}. Listázd: list_3d."
        val sceneFile = File(d, "scene.js"); if (!sceneFile.exists()) return "A(z) ${d.name} projektben nincs scene.js."
        val meta = runCatching { Json.parseToJsonElement(File(d, "project.json").readText()).jsonObject }.getOrNull()
        val title = a.s("title").trim().ifBlank { meta?.str("title").orEmpty().ifBlank { d.name } }
        val type = a.s("type").trim().lowercase().let { if (it in setOf("web", "model", "print")) it else "model" }
        val emoji = a.s("emoji").trim().ifBlank { if (type == "web") "🕹️" else if (type == "print") "🖨️" else "🧊" }
        val html = runCatching { TreedPub.html(sceneFile.readText(), title, type, emoji) }.getOrElse { return "A néző HTML összeállítása nem sikerült: ${it.message}" }
        if (Publish.byteSize(html) > Publish.MAX_BYTES) return "A közzétehető HTML túl nagy (${fmtBytes(Publish.byteSize(html))}). Legfeljebb 9 MB tölthető fel a telefonról."
        val id = Publish.slug(d.name, "treed")
        val now = System.currentTimeMillis()
        val item = PhonePubItem(id = id, kind = "treed", title = title.take(Publish.MAX_TITLE), description = meta?.str("description").orEmpty().take(Publish.MAX_DESC), emoji = emoji, accent = "#1a1050", accent2 = "#b28bff", size = Publish.byteSize(html), updatedAt = now)
        val saved = runCatching { val path = PhonePub.saveHtml(id, html); val full = item.copy(sourcePath = path); PhonePub.save(full); full }.getOrElse { return "A helyi mentés nem sikerült: ${it.message}" }
        val out = runCatching { PhonePub.publishNow(saved, html, Db.settings.value.syncCode) }.getOrElse { return "Közzététel nem sikerült: ${Publish.friendlyError(it)}" }
        return "TreeD modell közzétéve: „${out.title}” – v${out.version}, ${out.chunks} darab, ${fmtBytes(out.size)}\n${out.url}\nA link telefonon és gépen is működik; a laptop TreeAI TreeD-listájában is megjelenik."
    }
    private suspend fun unpublish3d(a: JsonObject): String {
        val ref = a.s("model").trim()
        val all = PhonePub.ofKind("treed")
        val item = all.firstOrNull { it.id == ref } ?: PhonePub.find(all, ref) ?: return "Nincs telefonról közzétett TreeD modell: $ref."
        if (!item.published) { runCatching { PhonePub.deleteNow(item) }; return "A(z) „${item.title}” nincs közzétéve; a helyi közzétételi bejegyzés törölve." }
        val r = runCatching { PhonePub.unpublishNow(item, Db.settings.value.syncCode) }.getOrElse { return "A visszavonás nem sikerült: ${Publish.friendlyError(it)}" }
        return "A közzététel visszavonva: „${r.title}”. A helyi TreeD projekt megmaradt."
    }

    /* ------------------------------ Hangátirat ------------------------------ */
    private fun mediaTranscribe(a: JsonObject, agent: String): String {
        val f = resolveAnyFile(a, agent) ?: return "Nincs ilyen fájl: ${a.s("path")}"
        val ext = f.extension.lowercase()
        if (ext !in setOf("mp3", "mp4", "m4a", "wav", "webm", "ogg", "oga", "flac", "aac", "3gp", "mov", "mkv", "opus")) return "Ez a fájltípus nem alakítható átirattá (.$ext)."
        if (f.length() > 25L * 1024 * 1024) return "A fájl túl nagy az átirathoz (${fmtBytes(f.length())}); a Whisper végpont legfeljebb 25 MB-ot fogad."
        val s = Db.settings.value
        val t = Providers.resolveChat(s, s.model.ifBlank { Providers.presetOf(s).models.firstOrNull() ?: Llm.defaultModel(s.provider) })
        if (t.type != "openai") return "A hangátirat OpenAI-kompatibilis végpontot igényel (OpenAI, Groq, NVIDIA vagy egyéni). A mostani szolgáltató (${t.preset.name}) nem ilyen: válassz OpenAI-kompatibilis chat-modellt a beállításokban."
        if (t.apiKey.isBlank()) return "Nincs API-kulcs a(z) ${t.preset.name} szolgáltatóhoz. Nyisd meg: ☰ → AI beállítások → Szolgáltató."
        val base = t.baseUrl.trimEnd('/')
        val client = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(180, TimeUnit.SECONDS).writeTimeout(120, TimeUnit.SECONDS).build()
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", f.name, f.asRequestBody("application/octet-stream".toMediaType()))
            .addFormDataPart("model", "whisper-1")
            .apply { if (a.s("lang").isNotBlank()) addFormDataPart("language", a.s("lang").trim().lowercase()) }
            .apply { if (a.s("prompt").isNotBlank()) addFormDataPart("prompt", a.s("prompt").trim().take(800)) }
            .build()
        val req = Request.Builder().url("$base/audio/transcriptions").header("Authorization", "Bearer ${t.apiKey}").post(body).build()
        return try {
            client.newCall(req).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (!r.isSuccessful) return "Az átirat kérése nem sikerült (HTTP ${r.code}): ${text.take(300)}"
                val j = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull()
                val out = j?.str("text")?.trim().orEmpty()
                if (out.isBlank()) "A válaszban nem volt szöveg: ${text.take(300)}" else "Átirat (${f.name}, ${fmtBytes(f.length())}):\n\n" + out.take(MAX_OUT)
            }
        } catch (e: Throwable) {
            "Az átirat nem sikerült: ${e.message ?: e.javaClass.simpleName}"
        }
    }
    private fun resolveAnyFile(a: JsonObject, agent: String): File? {
        val p = a.s("path").trim(); if (p.isBlank()) return null
        runCatching { OpenedFiles.ensureLoaded() }
        runCatching { OpenedFiles.docs.firstOrNull { it.name.equals(p, true) || it.id == p }?.let { OpenedFiles.workFile(it) } }.getOrNull()?.let { if (it.exists() && it.isFile) return it }
        val direct = File(p); if (direct.isAbsolute && direct.exists() && direct.isFile) return direct
        runCatching { Db.resolveInWorkspace(agent, p) }.getOrNull()?.let { if (it.exists() && it.isFile) return it }
        // keresés a telefon app-tárhelyén (pl. filesDir/audio, filesDir/exports)
        val name = p.substringAfterLast('/').substringAfterLast('\\')
        return listOf(File(Db.appContext.filesDir, "audio"), File(Db.appContext.filesDir, "exports"), File(Db.appContext.filesDir, "publish"), Db.appContext.filesDir).firstNotNullOfOrNull { dir -> dir.listFiles { f -> f.isFile && (f.name == name || f.name == p) }?.firstOrNull() }
    }

    /* ------------------------------ Közös szerkesztés ------------------------------ */
    private fun collabCreate(a: JsonObject): String {
        val kind = a.s("kind").trim().lowercase().let { if (it in setOf("docs", "slides", "pdf")) it else "docs" }
        val title = a.s("title").trim(); if (title.isBlank()) return "Adj címet a szobának (title)."
        val author = a.s("author").trim().ifBlank { "Android" }
        return runCatching { val (room, code) = CloudCollab.create(kind, title, author); "Szoba létrehozva: „${room.title}” ($kind)\nKód: $code\nEzzel a kóddal lehet csatlakozni laptopról vagy másik telefonról (collab_join, vagy a Közös szerkesztés panel)." }.getOrElse { "A szoba létrehozása nem sikerült: ${it.message}" }
    }
    private fun collabJoin(a: JsonObject): String {
        val code = a.s("code").trim(); if (code.isBlank()) return "Add meg a szobakódot (code)."
        val room = runCatching { CloudCollab.join(code) }.getOrNull() ?: return "Nincs ilyen szoba ezzel a kóddal: $code (vagy nincs net)."
        val p = runCatching { CloudCollab.pull(room) }.getOrNull()
        return "Csatlakozva: „${room.title}” (${room.kind}), kód: ${room.code}." + (if (p != null) " Legfrissebb verzió: rev ${p.rev}, ${p.payload.length} karakter." else "")
    }
    private fun collabPush(a: JsonObject): String {
        val code = a.s("code").trim(); if (code.isBlank()) return "Add meg a szobakódot (code)."
        val room = runCatching { CloudCollab.join(code) }.getOrNull() ?: return "Nincs ilyen szoba ezzel a kóddal: $code."
        val kind = a.s("kind").trim().lowercase().ifBlank { room.kind }
        val payload = when {
            a.s("content").isNotBlank() -> a.s("content")
            kind == "docs" || kind == "doc" -> StudioDocs.loadDoc(a.s("id").trim())?.html ?: return "Add meg a TreeDocs dokumentum id-jét (id) vagy közvetlen tartalmat (content)."
            kind == "slides" -> StudioDocs.loadDeck(a.s("id").trim())?.let { d -> buildJsonObject { put("id", d.id); put("title", d.title); put("theme", d.themeId); putJsonArray("slides") { d.slides.forEach { sl -> addJsonObject { put("layout", sl.layout); put("title", sl.title); put("subtitle", sl.subtitle); putJsonArray("bullets") { sl.bullets.forEach { b -> add(b) } }; put("notes", sl.notes); put("imageSrc", sl.imageSrc); put("chartType", sl.chartType); put("chartTitle", sl.chartTitle) } } } }.toString() } ?: return "Add meg a TreeSlides diasor id-jét (id) vagy közvetlen tartalmat (content)."
            else -> a.s("id").ifBlank { return "Adj meg tartalmat (content vagy id)." }
        }
        val r = CloudCollab.push(room, a.s("author").trim().ifBlank { "Android" }, if (kind == "doc") "docs" else kind, payload)
        return when {
            r.ok -> "Feltöltve a szobába: „${room.title}”, rev ${r.rev}, ${payload.length} karakter."
            r.conflict -> "Ütközés: közben más is módosította a szobát (a szerveren rev ${r.remote?.rev ?: "?"}). Töltsd le előbb (collab_pull), vond össze a változásokat, aztán töltsd fel újra."
            else -> "A feltöltés nem sikerült: ${r.error}"
        }
    }
    private fun collabPull(a: JsonObject): String {
        val code = a.s("code").trim(); if (code.isBlank()) return "Add meg a szobakódot (code)."
        val room = runCatching { CloudCollab.join(code) }.getOrNull() ?: return "Nincs ilyen szoba ezzel a kóddal: $code."
        val p = runCatching { CloudCollab.pull(room) }.getOrElse { return "A letöltés nem sikerült: ${it.message}" }
        if (p.rev <= 0 || p.payload.isBlank()) return "A szoba még üres („${room.title}”). Tölts fel tartalmat: collab_push."
        return "Szoba: „${room.title}” (${room.kind}), rev ${p.rev}, szerző: ${p.author}, ${p.payload.length} karakter.\n\n" + p.payload.take(MAX_OUT)
    }
    private fun collabComment(a: JsonObject): String {
        val code = a.s("code").trim(); if (code.isBlank()) return "Add meg a szobakódot (code)."
        val room = runCatching { CloudCollab.join(code) }.getOrNull() ?: return "Nincs ilyen szoba ezzel a kóddal: $code."
        val text = a.s("text")
        if (text.isBlank()) {
            val list = runCatching { CloudCollab.comments(room) }.getOrElse { return "A megjegyzések lekérése nem sikerült: ${it.message}" }
            return if (list.isEmpty()) "A szobában még nincs megjegyzés." else list.joinToString("\n") { "- ${it.author}: ${it.text}" + (if (it.anchor.isNotBlank()) " (${it.anchor})" else "") }
        }
        val ok = runCatching { CloudCollab.comment(room, a.s("author").trim().ifBlank { "Android" }, text, a.s("anchor")) }.getOrElse { return "A megjegyzés nem sikerült: ${it.message}" }
        return if (ok) "Megjegyzés elmentve a szobába („${room.title}”)." else "A megjegyzés mentése nem sikerült."
    }
}
