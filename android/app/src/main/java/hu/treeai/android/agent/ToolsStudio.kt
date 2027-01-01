package hu.treeai.android.agent

import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.ocr.Ocr
import hu.treeai.android.studio.Convert
import hu.treeai.android.studio.PdfEdit
import hu.treeai.android.studio.StudioDocs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.File

/**
 * TreeAI 0.6.0 / Android 1.0.21 – a három szerkesztő (PDF, TreeDocs, TreeSlides) és az univerzális
 * formátumkonvertáló AI-eszközei a telefonon, a laptopos tools.js megfelelőivel azonos néven és
 * logikával, hogy a megszokott kérések („alakítsd át PDF-be”, „tegyél vízjelet a dokumentumra”,
 * „forgasd el a 2. oldalt”) a telefonon is működjenek.
 */
object PdfSessions {
    private val map = LinkedHashMap<String, File>()
    @Synchronized fun put(f: File): String {
        val existing = map.entries.firstOrNull { it.value.absolutePath == f.absolutePath }?.key
        if (existing != null) return existing
        while (map.size >= 6) map.remove(map.keys.first())
        val id = "pdf_" + Integer.toHexString((Math.random() * 0xffffff).toInt()).padStart(6, '0')
        map[id] = f
        return id
    }
    @Synchronized fun get(id: String): File? = map[id.trim()]
    @Synchronized fun clear() { map.clear() }
}

object StudioTools {
    fun definitions(): List<LlmTool> = listOf(
        LlmTool("convert_file", "Fájl átalakítása másik formátumba (az eredeti megmarad, új fájl készül). A telefonon támogatott célok: dokumentumokból (docx, doc, rtf, odt, treedocs) txt, html, md; TreeSlides/pptx-ből html, txt, md; táblázatokból (xlsx, csv, tsv) csv, txt, html, json; PDF-ből txt, html (OCR-rel) és png; képekből png, jpg, webp; szövegből (txt, md, html, json, xml, yaml) html, txt. A célformátumok listáját a convert_targets adja.", schema(mapOf(
            "path" to tStr("A fájl útvonala a munkaterületen (pl. jegyzet.md), vagy egy megnyitott fájl neve"),
            "target" to tStr("A célformátum kiterjesztése: txt, html, md, csv, json, png, jpg, webp"),
            "out" to tStr("A kimeneti fájl neve vagy útvonala a munkaterületen (opcionális)")
        ), listOf("path", "target"))),
        LlmTool("convert_targets", "Kilistázza, milyen formátumokba alakítható át egy fájl a telefonon.", schema(mapOf(
            "path" to tStr("A fájl útvonala a munkaterületen vagy egy megnyitott fájl neve")
        ), listOf("path"))),
        LlmTool("pdf_open", "Megnyit egy PDF-et szerkesztésre a telefonon: oldalszám, méret és egy munkamenet-azonosító (session). A további PDF-eszközöknél a path vagy a session adható meg.", schema(mapOf(
            "path" to tStr("A PDF útvonala a munkaterületen, vagy egy megnyitott PDF neve (ha elmarad, az aktív megnyitott PDF)")
        ), emptyList())),
        LlmTool("pdf_edit_file", "PDF szerkesztése a telefonon: oldalak forgatása, törlése, átrendezése, duplikálása, valamint szöveg, vízjel, oldalszám és kitakarás. Az eredeti megmarad, új PDF készül. A koordináták és a betűméret pontban értendők (A4 oldal: 595×842), a bal felső saroktól.", schema(mapOf(
            "path" to tStr("A PDF útvonala vagy megnyitott PDF neve"),
            "session" to tStr("A pdf_open által adott munkamenet-azonosító (a path helyett)"),
            "ops" to tArr("A műveletek sorban, 1-től számozott oldalakkal: {type:\"rotate\", page, degrees}, {type:\"delete\", page}, {type:\"move\", from, to}, {type:\"duplicate\", page}, {type:\"text\", page, x, y, text, size}, {type:\"watermark\", text}, {type:\"pagenumbers\"}, {type:\"redact\", page, x, y, w, h}", buildJsonObject { put("type", "object") }),
            "out" to tStr("A kimeneti fájl neve a munkaterületen (opcionális; alapértelmezés: <név>-szerkesztett.pdf)")
        ), listOf("ops"))),
        LlmTool("pdf_search", "Keresés egy PDF szövegében (OCR-rel, legfeljebb az első 8 oldalon). Visszaadja a találatokat oldalszámmal.", schema(mapOf(
            "path" to tStr("A PDF útvonala vagy megnyitott PDF neve"),
            "session" to tStr("A pdf_open munkamenet-azonosítója (opcionális)"),
            "query" to tStr("A keresett szó vagy kifejezés")
        ), listOf("query"))),
        LlmTool("pdf_convert", "PDF átalakítása a telefonon: txt vagy html (OCR-rel, legfeljebb 8 oldal) vagy png (az első oldal képe).", schema(mapOf(
            "path" to tStr("A PDF útvonala vagy megnyitott PDF neve"),
            "session" to tStr("A pdf_open munkamenet-azonosítója (opcionális)"),
            "target" to tStr("Célformátum: txt, html vagy png")
        ), listOf("target"))),
        LlmTool("tree_docs_style", "TreeDocs dokumentum beállításai: fejléc, lábléc, vízjel és oldalbeállítás (A4/Letter/A5/A3, portrait/landscape, margó 5–45 mm).", schema(mapOf(
            "id" to tStr("A dokumentum azonosítója (a tree_docs_list adja)"),
            "header" to tStr("Fejléc szövege (opcionális)"),
            "footer" to tStr("Lábléc szövege (opcionális)"),
            "watermark" to tStr("Vízjel szövege (opcionális; üres szöveg törli)"),
            "page_size" to tStr("Oldalméret: A4, Letter, A5 vagy A3"),
            "orientation" to tStr("Tájolás: portrait vagy landscape"),
            "margin" to tInt("Margó milliméterben (5–45)")
        ), listOf("id"))),
        LlmTool("tree_docs_comment", "Megjegyzést fűz egy TreeDocs dokumentumhoz (opcionális idézett szövegrészlettel).", schema(mapOf(
            "id" to tStr("A dokumentum azonosítója"),
            "text" to tStr("A megjegyzés szövege"),
            "quote" to tStr("Az idézett szövegrészlet (opcionális)"),
            "author" to tStr("Szerző neve (opcionális)")
        ), listOf("id", "text"))),
        LlmTool("tree_slides_fx", "TreeSlides dia effektjei: áttűnés (none, fade, slide, zoom, flip, push), belépő animáció (none, fade, up, left, zoom), a dia saját háttere (#szín) és a diaszámok ki/be kapcsolása.", schema(mapOf(
            "id" to tStr("A diasor azonosítója"),
            "index" to tInt("A dia sorszáma 0-tól (a diaszámok kapcsolásához nem kell)"),
            "transition" to tStr("Áttűnés: none, fade, slide, zoom, flip, push"),
            "anim" to tStr("Belépő animáció: none, fade, up, left, zoom"),
            "bg" to tStr("A dia saját háttere, pl. #102030 (üres szöveg törli)"),
            "show_numbers" to tBool("Diaszámok megjelenítése (true/false)")
        ), listOf("id")))
    )

    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "convert_file" -> withContext(Dispatchers.IO) { convertFile(args, agentId) }
        "convert_targets" -> withContext(Dispatchers.IO) { convertTargets(args, agentId) }
        "pdf_open" -> withContext(Dispatchers.IO) { pdfOpen(args, agentId) }
        "pdf_edit_file" -> withContext(Dispatchers.IO) { pdfEdit(args, agentId) }
        "pdf_search" -> withContext(Dispatchers.IO) { pdfSearch(args, agentId) }
        "pdf_convert" -> withContext(Dispatchers.IO) { pdfConvert(args, agentId) }
        "tree_docs_style" -> withContext(Dispatchers.IO) { docStyle(args) }
        "tree_docs_comment" -> withContext(Dispatchers.IO) { docComment(args) }
        "tree_slides_fx" -> withContext(Dispatchers.IO) { slidesFx(args) }
        else -> null
    }

    /* ------------------------------ fájl feloldás ------------------------------ */
    private class Resolved(val file: File, val docName: String)

    private fun resolveFile(args: JsonObject, agentId: String, exts: Set<String>, what: String): Pair<Resolved?, String?> {
        OpenedFiles.ensureLoaded()
        val p = args.s("path").trim()
        val sid = args.s("session").trim()
        if (p.isBlank() && sid.isNotBlank()) {
            val f = PdfSessions.get(sid) ?: return null to "Nincs ilyen PDF munkamenet: $sid. Nyisd meg újra a pdf_open eszközzel."
            if (!f.exists()) return null to "A munkamenet fájlja már nincs meg: ${f.name}"
            return Resolved(f, f.name) to null
        }
        if (p.isNotBlank()) {
            val doc = OpenedFiles.docs.firstOrNull { it.name.equals(p, true) || it.id == p }
            if (doc != null && FileOpenSupport.extension(doc.name) in exts) return Resolved(OpenedFiles.workFile(doc), doc.name) to null
            val f = Db.resolveInWorkspace(agentId, p) ?: return null to "Érvénytelen útvonal: $p"
            if (!f.exists() || !f.isFile) return null to "Nincs ilyen fájl: $p"
            if (FileOpenSupport.extension(f.name) !in exts) return null to "A(z) ${f.name} nem $what."
            return Resolved(f, f.name) to null
        }
        val doc = OpenedFiles.docs.firstOrNull { it.id == OpenedFiles.activeId && FileOpenSupport.extension(it.name) in exts }
            ?: OpenedFiles.docs.firstOrNull { FileOpenSupport.extension(it.name) in exts }
            ?: return null to "Nincs megadva fájl (path), és nincs megnyitott $what a Fájlok panelen."
        return Resolved(OpenedFiles.workFile(doc), doc.name) to null
    }

    private fun resolvePdf(args: JsonObject, agentId: String): Pair<Resolved?, String?> = resolveFile(args, agentId, setOf("pdf"), "PDF")

    /* ------------------------------ convert_file ------------------------------ */
    private fun convertTargets(args: JsonObject, agentId: String): String {
        OpenedFiles.ensureLoaded()
        val p = args.s("path").trim()
        val name = if (p.isBlank()) OpenedFiles.active()?.name ?: "" else {
            OpenedFiles.docs.firstOrNull { it.name.equals(p, true) || it.id == p }?.name ?: File(p).name
        }
        if (name.isBlank()) return "Nincs megadva fájl."
        val t = Convert.targetsFor(name)
        return if (t.isEmpty()) "A(z) $name fájl nem alakítható át a telefonon." else "A(z) $name lehetséges célformátumai: ${t.joinToString(", ")}."
    }

    private suspend fun convertFile(args: JsonObject, agentId: String): String {
        OpenedFiles.ensureLoaded()
        val p = args.s("path").trim()
        val target = args.s("target").trim()
        if (target.isBlank()) return "Add meg a célformátumot (target), pl. pdf, txt, html, md, png."
        val doc = OpenedFiles.docs.firstOrNull { it.name.equals(p, true) || it.id == p }
        val src: File? = if (doc != null) OpenedFiles.workFile(doc) else Db.resolveInWorkspace(agentId, p)
        if (src == null) return "Érvénytelen útvonal: $p"
        if (!src.exists() || !src.isFile) return "Nincs ilyen fájl: $p"
        val ws = Db.workspaceDir(agentId)
        val outArg = args.s("out").trim()
        val (outDir, outName) = if (outArg.isBlank()) ws to "${src.nameWithoutExtension}-$target"
        else {
            val outFile = Db.resolveInWorkspace(agentId, outArg) ?: return "Érvénytelen kimeneti útvonal: $outArg"
            outFile.parentFile?.mkdirs()
            (outFile.parentFile ?: ws) to outFile.nameWithoutExtension
        }
        val r = Convert.convert(src, target, outDir, outName)
        if (!r.ok) return r.error
        val rel = runCatching { File(r.path).relativeTo(ws).invariantSeparatorsPath }.getOrElse { File(r.path).name }
        return "Átalakítva: ${src.name} → $rel" + (if (r.note.isNotBlank()) " (${r.note})" else "") + "."
    }

    /* ------------------------------ PDF eszközök ------------------------------ */
    private fun pdfOpen(args: JsonObject, agentId: String): String {
        val (r, err) = resolvePdf(args, agentId)
        if (r == null) return err ?: "Hiba."
        val n = PdfEdit.pageCount(r.file)
        if (n <= 0) return "A(z) ${r.docName} nem nyitható meg PDF-ként (sérült vagy jelszóval védett fájl)."
        val sid = PdfSessions.put(r.file)
        return "PDF megnyitva: ${r.docName} ($n oldal, ${FileOpenSupport.humanSize(r.file.length())}). Session: $sid."
    }

    private fun parseOps(args: JsonObject): Pair<List<PdfEdit.Op>, List<PdfEdit.Redact>>? {
        val raw = args["ops"] ?: return null
        val arr: JsonArray = when (raw) {
            is JsonArray -> raw
            is JsonPrimitive -> runCatching { Json.parseToJsonElement(raw.content).let { it as? JsonArray } }.getOrNull() ?: return null
            else -> return null
        }
        val ops = ArrayList<PdfEdit.Op>(); val reds = ArrayList<PdfEdit.Redact>()
        for (el in arr) {
            val o = el as? JsonObject ?: continue
            val type = o.s("type").lowercase()
            val page = o.i("page", 0) - 1
            when (type) {
                "rotate" -> ops.add(PdfEdit.Op("rotate", page = page, degrees = o.i("degrees", 90)))
                "delete" -> ops.add(PdfEdit.Op("delete", page = page))
                "move" -> ops.add(PdfEdit.Op("move", from = o.i("from", 0) - 1, to = o.i("to", 0) - 1))
                "duplicate" -> ops.add(PdfEdit.Op("duplicate", page = page))
                "text" -> ops.add(PdfEdit.Op("text", page = page, x = o.d("x").toFloat(), y = o.d("y").toFloat(), text = o.s("text"), size = o.d("size", 12.0).toFloat().coerceIn(4f, 200f)))
                "watermark" -> ops.add(PdfEdit.Op("watermark", text = o.s("text")))
                "pagenumbers" -> ops.add(PdfEdit.Op("pagenumbers"))
                "redact" -> reds.add(PdfEdit.Redact(page, o.d("x").toFloat(), o.d("y").toFloat(), o.d("w").toFloat(), o.d("h").toFloat()))
            }
        }
        return ops to reds
    }

    private fun pdfEdit(args: JsonObject, agentId: String): String {
        val (r, err) = resolvePdf(args, agentId)
        if (r == null) return err ?: "Hiba."
        val parsed = parseOps(args) ?: return "Adj meg legalább egy műveletet az ops listában (pl. [{\"type\":\"rotate\",\"page\":1,\"degrees\":90}])."
        val (ops, reds) = parsed
        val wm = ops.firstOrNull { it.type == "watermark" }?.text ?: args.s("watermark")
        val pn = ops.any { it.type == "pagenumbers" } || args.s("pagenumbers") == "true"
        if (ops.isEmpty() && reds.isEmpty()) return "Nem volt értelmezhető művelet."
        val ws = Db.workspaceDir(agentId)
        val outArg = args.s("out").trim()
        val out = if (outArg.isBlank()) {
            var f = File(ws, "${r.file.nameWithoutExtension}-szerkesztett.pdf"); var n = 2
            while (f.exists()) { f = File(ws, "${r.file.nameWithoutExtension}-szerkesztett-$n.pdf"); n++ }
            f
        } else Db.resolveInWorkspace(agentId, outArg) ?: return "Érvénytelen kimeneti útvonal: $outArg"
        return try {
            val pages = PdfEdit.apply(r.file, out, ops, reds, wm, pn)
            val rel = runCatching { out.relativeTo(ws).invariantSeparatorsPath }.getOrElse { out.name }
            "A PDF elkészült: $rel ($pages oldal). A telefonon a szöveg a kép része lesz, ezért nem kereshető benne – a keresés OCR-rel működik."
        } catch (e: Exception) {
            "A PDF szerkesztése nem sikerült: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    private suspend fun pdfSearch(args: JsonObject, agentId: String): String {
        val (r, err) = resolvePdf(args, agentId)
        if (r == null) return err ?: "Hiba."
        val q = args.s("query").trim()
        if (q.isBlank()) return "Add meg a keresett szót (query)."
        val res = Ocr.recognizePdf(r.file)
        if (res.error.isNotBlank() && res.text.isBlank()) return res.error
        if (res.text.isBlank()) return "A PDF-ben nem sikerült szöveget felismerni."
        val lines = res.text.split('\n')
        val hits = lines.filter { it.contains(q, true) }
        return if (hits.isEmpty()) "Nincs találat a(z) „$q” szóra (az első ${res.pages} oldalon, OCR-rel)."
        else "Találatok a(z) „$q” szóra (${hits.size} sor, OCR, ${res.pages} oldal):\n" + hits.take(20).joinToString("\n") { "• ${it.take(160)}" }
    }

    private suspend fun pdfConvert(args: JsonObject, agentId: String): String {
        val (r, err) = resolvePdf(args, agentId)
        if (r == null) return err ?: "Hiba."
        val target = args.s("target").trim().ifBlank { "txt" }.lowercase()
        if (target !in setOf("txt", "html", "png")) return "A telefonon a PDF-ből txt, html vagy png készíthető."
        val ws = Db.workspaceDir(agentId)
        val res = Convert.convert(r.file, target, ws, "${r.file.nameWithoutExtension}-$target")
        if (!res.ok) return res.error
        val rel = runCatching { File(res.path).relativeTo(ws).invariantSeparatorsPath }.getOrElse { File(res.path).name }
        return "A PDF átalakítva: $rel" + (if (res.note.isNotBlank()) " (${res.note})" else "") + "."
    }

    /* ------------------------------ TreeDocs / TreeSlides ------------------------------ */
    private fun docStyle(args: JsonObject): String {
        val id = args.s("id").trim()
        val d = StudioDocs.loadDoc(id) ?: return "Nincs ilyen TreeDocs dokumentum: $id"
        val hasHeader = args.containsKey("header"); val hasFooter = args.containsKey("footer")
        val hasWm = args.containsKey("watermark")
        val hasSize = args.containsKey("page_size"); val hasOrient = args.containsKey("orientation"); val hasMargin = args.containsKey("margin")
        if (!hasHeader && !hasFooter && !hasWm && !hasSize && !hasOrient && !hasMargin) return "Adj meg legalább egy beállítást (header, footer, watermark, page_size, orientation, margin)."
        val ps = if (hasSize || hasOrient || hasMargin) StudioDocs.normPageSetup(
            if (hasSize) args.s("page_size").trim() else d.pageSetup.size,
            if (hasOrient) args.s("orientation").trim().lowercase() else d.pageSetup.orientation,
            if (hasMargin) args.i("margin", d.pageSetup.margin) else d.pageSetup.margin
        ) else null
        if (hasSize && args.s("page_size").trim() !in StudioDocs.PAGE_SIZES) return "Ismeretlen oldalméret: ${args.s("page_size")} (A4, Letter, A5, A3)."
        val ok = StudioDocs.setDocMeta(
            id,
            header = if (hasHeader) args.s("header") else null,
            footer = if (hasFooter) args.s("footer") else null,
            watermark = if (hasWm) args.s("watermark") else null,
            pageSetup = ps
        )
        if (!ok) return "Nem sikerült menteni a(z) „${d.title}” beállításait."
        val cur = StudioDocs.loadDoc(id)!!
        return "A(z) „${cur.title}” beállításai mentve: oldal ${cur.pageSetup.size} ${if (cur.pageSetup.orientation == "landscape") "fekvő" else "álló"}, margó ${cur.pageSetup.margin} mm" +
            (if (cur.watermark.isNotBlank()) ", vízjel: „${cur.watermark}”" else "") +
            (if (cur.header.isNotBlank()) ", fejléc: „${cur.header}”" else "") + (if (cur.footer.isNotBlank()) ", lábléc: „${cur.footer}”" else "") + "."
    }

    private fun docComment(args: JsonObject): String {
        val id = args.s("id").trim()
        val text = args.s("text").trim()
        val d = StudioDocs.loadDoc(id) ?: return "Nincs ilyen TreeDocs dokumentum: $id"
        if (text.isBlank()) return "A megjegyzés szövege (text) nem lehet üres."
        val n = StudioDocs.addDocComment(id, args.s("quote"), text, args.s("author"))
        if (n < 0) return "Nem sikerült hozzáadni a megjegyzést (legfeljebb 200 lehet)."
        return "Megjegyzés hozzáadva a(z) „${d.title}” dokumentumhoz (összesen $n megjegyzés)."
    }

    private fun slidesFx(args: JsonObject): String {
        val id = args.s("id").trim()
        val deck = StudioDocs.loadDeck(id) ?: return "Nincs ilyen TreeSlides diasor: $id"
        val out = ArrayList<String>()
        if (args.containsKey("show_numbers")) {
            val show = args.s("show_numbers").lowercase() != "false"
            if (!StudioDocs.setDeckShowNumbers(id, show)) return "Nem sikerült menteni a diaszámok beállítását."
            out.add(if (show) "diaszámok bekapcsolva" else "diaszámok kikapcsolva")
        }
        val hasFx = args.containsKey("transition") || args.containsKey("anim") || args.containsKey("bg")
        if (hasFx) {
            val idx = args.i("index", -1)
            if (idx !in deck.slides.indices) return "Add meg a dia sorszámát (index, 0–${deck.slides.size - 1})."
            val tr = if (args.containsKey("transition")) args.s("transition").trim().lowercase() else null
            val an = if (args.containsKey("anim")) args.s("anim").trim().lowercase() else null
            val bg = if (args.containsKey("bg")) args.s("bg").trim() else null
            if (tr != null && tr !in StudioDocs.TRANSITIONS) return "Ismeretlen áttűnés: $tr (${StudioDocs.TRANSITIONS.joinToString(", ")})."
            if (an != null && an !in StudioDocs.ANIMS) return "Ismeretlen animáció: $an (${StudioDocs.ANIMS.joinToString(", ")})."
            if (bg != null && bg.isNotEmpty() && !Regex("^#[0-9a-fA-F]{3,8}$").matches(bg)) return "A háttérszín # kezdetű színkód legyen (pl. #102030)."
            if (!StudioDocs.setSlideFx(id, idx, tr, an, bg)) return "Nem sikerült menteni a(z) ${idx + 1}. dia effektjeit."
            out.add("${idx + 1}. dia: " + listOfNotNull(tr?.let { "áttűnés $it" }, an?.let { "animáció $it" }, bg?.let { if (it.isEmpty()) "háttér törölve" else "háttér $it" }).joinToString(", "))
        }
        if (out.isEmpty()) return "Adj meg legalább egy beállítást (transition, anim, bg vagy show_numbers)."
        return "A(z) „${deck.title}” frissítve – ${out.joinToString("; ")}."
    }
}
