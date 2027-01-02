package hu.treeai.android.studio

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import hu.treeai.android.docparse.DocParse
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.ocr.Ocr
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64

/**
 * TreeAI 0.6.0 / Android 1.0.21 – formátumkonvertáló a telefonon.
 *
 * Ugyanaz az ötlet, mint a laptopos src/main/convert.js: egy fájlból kiindulva a támogatott
 * célformátumok listáját adja (targetsFor), és a convert() új fájlt készít (az eredeti megmarad).
 * Amit a telefon natívan tud: képek (Bitmap), szöveg/Markdown/HTML/JSON, CSV/táblázatok (xlsx/csv/tsv),
 * docx/doc/rtf/odt szövegkinyerés, TreeDocs/TreeSlides (HTML, szöveg), PDF → szöveg/HTML (OCR-rel)
 * és PDF → kép. Amit nem tud (pl. .xls, .doc bináris írás, PDF → Word), azt érthető hibaüzenettel jelzi.
 */
object Convert {
    data class Result(val ok: Boolean, val path: String = "", val error: String = "", val note: String = "")

    private val IMAGE = setOf("png", "jpg", "webp", "bmp", "gif", "ico")
    private val DOC = setOf("docx", "doc", "rtf", "odt", "treedocs")
    private val SLIDES = setOf("treeslides", "pptx")
    private val SHEET = setOf("xlsx", "csv", "tsv")

    fun ext(name: String): String = when (val e = name.substringAfterLast('.', "").lowercase()) {
        "jpeg" -> "jpg"; "htm" -> "html"; "yml" -> "yaml"; "markdown" -> "md"; "tab" -> "tsv"; else -> e
    }

    /** Milyen célformátumok érhetők el ehhez a fájlhoz (üres lista = nem konvertálható). */
    fun targetsFor(name: String): List<String> = when (ext(name)) {
        "docx", "doc", "rtf", "odt", "treedocs" -> listOf("txt", "html", "md")
        "treeslides" -> listOf("html", "txt", "md")
        "pptx" -> listOf("txt", "html", "md")
        "xlsx", "csv", "tsv" -> listOf("csv", "txt", "html", "json")
        "pdf" -> listOf("txt", "html", "png", "docx", "xlsx", "pptx")
        in IMAGE -> listOf("png", "jpg", "webp")
        "md" -> listOf("html", "txt", "docx")
        "html" -> listOf("txt", "md")
        "txt", "json", "xml", "yaml" -> listOf("html", "txt", "docx")
        else -> emptyList()
    }

    fun kindLabel(e: String): String = when (e) {
        "pdf" -> "PDF"; "docx", "doc", "rtf", "odt", "treedocs" -> "dokumentum"; "pptx", "treeslides" -> "diasor"
        "xlsx", "csv", "tsv" -> "táblázat"; "png", "jpg", "webp", "bmp", "gif", "ico" -> "kép"; else -> "szöveg"
    }

    /* ------------------------------ tiszta szöveg-segédek ------------------------------ */
    fun esc(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    /** Egyszerű Markdown → HTML (címsorok, félkövér, dőlt, kód, link, listák, idézet, vonal, bekezdés). */
    fun mdToHtml(md: String): String {
        val out = StringBuilder()
        var inList = false; var inOl = false; var inCode = false
        fun closeList() { if (inList) { out.append("</ul>\n"); inList = false }; if (inOl) { out.append("</ol>\n"); inOl = false } }
        fun inline(t: String): String {
            var s = esc(t)
            s = Regex("`([^`]+)`").replace(s) { "<code>${it.groupValues[1]}</code>" }
            s = Regex("\\*\\*([^*]+)\\*\\*").replace(s) { "<b>${it.groupValues[1]}</b>" }
            s = Regex("__([^_]+)__").replace(s) { "<b>${it.groupValues[1]}</b>" }
            s = Regex("(?<!\\*)\\*([^*]+)\\*").replace(s) { "<i>${it.groupValues[1]}</i>" }
            s = Regex("\\[([^\\]]+)\\]\\(([^)\\s]+)\\)").replace(s) { "<a href=\"${it.groupValues[2]}\">${it.groupValues[1]}</a>" }
            return s
        }
        for (raw in md.replace("\r\n", "\n").replace('\r', '\n').split('\n')) {
            val line = raw.trimEnd()
            if (line.trim().startsWith("```")) { if (inCode) { out.append("</code></pre>\n"); inCode = false } else { closeList(); out.append("<pre><code>"); inCode = true }; continue }
            if (inCode) { out.append(esc(line)).append('\n'); continue }
            val t = line.trim()
            when {
                t.isEmpty() -> closeList()
                Regex("^#{1,6}\\s+").containsMatchIn(t) -> {
                    closeList(); val lvl = t.takeWhile { it == '#' }.length.coerceIn(1, 6)
                    out.append("<h$lvl>").append(inline(t.drop(lvl).trim())).append("</h$lvl>\n")
                }
                t == "---" || t == "***" || t == "___" -> { closeList(); out.append("<hr>\n") }
                t.startsWith("- ") || t.startsWith("* ") || t.startsWith("• ") -> {
                    if (inOl) { out.append("</ol>\n"); inOl = false }
                    if (!inList) { out.append("<ul>\n"); inList = true }
                    out.append("<li>").append(inline(t.drop(2).trim())).append("</li>\n")
                }
                Regex("^\\d+[.)]\\s+").containsMatchIn(t) -> {
                    if (inList) { out.append("</ul>\n"); inList = false }
                    if (!inOl) { out.append("<ol>\n"); inOl = true }
                    out.append("<li>").append(inline(t.replace(Regex("^\\d+[.)]\\s+"), ""))).append("</li>\n")
                }
                t.startsWith("> ") -> { closeList(); out.append("<blockquote>").append(inline(t.drop(2))).append("</blockquote>\n") }
                else -> { closeList(); out.append("<p>").append(inline(t)).append("</p>\n") }
            }
        }
        if (inCode) out.append("</code></pre>\n")
        closeList()
        return out.toString()
    }

    /** Markdown jelölések eltávolítása sima szöveghez. */
    fun mdToText(md: String): String {
        val sb = StringBuilder()
        var inCode = false
        for (raw in md.replace("\r\n", "\n").replace('\r', '\n').split('\n')) {
            val t = raw.trim()
            if (t.startsWith("```")) { inCode = !inCode; continue }
            if (inCode) { sb.append(raw).append('\n'); continue }
            var s = t.replace(Regex("^#{1,6}\\s+"), "").replace(Regex("^>\\s?"), "")
                .replace(Regex("^[-*•]\\s+"), "• ").replace(Regex("^(\\d+)[.)]\\s+"), "$1. ")
            s = Regex("\\[([^\\]]+)\\]\\(([^)\\s]+)\\)").replace(s) { "${it.groupValues[1]} (${it.groupValues[2]})" }
            s = s.replace("**", "").replace("__", "").replace("`", "")
            sb.append(s).append('\n')
        }
        return sb.toString().replace(Regex("\\n{3,}"), "\n\n").trim()
    }

    fun textToHtml(text: String, title: String = ""): String {
        val body = text.replace("\r\n", "\n").replace('\r', '\n').split(Regex("\\n\\s*\\n")).joinToString("\n") { p ->
            "<p>" + esc(p).replace("\n", "<br>") + "</p>\n"
        }
        val t = title.ifBlank { "Szöveg" }
        return "<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>${esc(t)}</title>" +
            "<style>body{font-family:-apple-system,Roboto,sans-serif;max-width:820px;margin:0 auto;padding:24px 18px;line-height:1.6;color:#1f231f;background:#fffdf9}h1,h2,h3{line-height:1.25}</style></head>" +
            "<body>$body</body></html>"
    }

    /** Egyszerű CSV/TSV beolvasás (idézőjelekkel, soron belüli elválasztóval). */
    fun parseCsv(text: String, sep: Char = ','): List<List<String>> {
        val rows = ArrayList<List<String>>()
        var row = ArrayList<String>(); val cell = StringBuilder(); var inQ = false; var i = 0
        val s = text.replace("\r\n", "\n").replace('\r', '\n')
        while (i < s.length) {
            val c = s[i]
            when {
                inQ && c == '"' && i + 1 < s.length && s[i + 1] == '"' -> { cell.append('"'); i++ }
                c == '"' -> inQ = !inQ
                !inQ && c == sep -> { row.add(cell.toString()); cell.setLength(0) }
                !inQ && c == '\n' -> { row.add(cell.toString()); cell.setLength(0); rows.add(row); row = ArrayList() }
                else -> cell.append(c)
            }
            i++
        }
        if (cell.isNotEmpty() || row.isNotEmpty()) { row.add(cell.toString()); rows.add(row) }
        return rows.filter { r -> r.any { it.isNotBlank() } }
    }

    fun rowsToCsv(rows: List<List<String>>, sep: Char = ','): String = rows.joinToString("\n") { r ->
        r.joinToString(sep.toString()) { c ->
            val needs = c.contains(sep) || c.contains('"') || c.contains('\n')
            if (needs) "\"" + c.replace("\"", "\"\"") + "\"" else c
        }
    }

    fun rowsToHtml(rows: List<List<String>>, title: String = ""): String {
        val sb = StringBuilder()
        rows.forEachIndexed { i, r ->
            sb.append("<tr>")
            for (c in r) sb.append(if (i == 0) "<th>${esc(c)}</th>" else "<td>${esc(c)}</td>")
            sb.append("</tr>\n")
        }
        val t = title.ifBlank { "Táblázat" }
        return "<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>${esc(t)}</title>" +
            "<style>body{font-family:-apple-system,Roboto,sans-serif;padding:16px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{border:1px solid #cfd6cf;padding:6px 8px;text-align:left}th{background:#eef3ef}</style></head>" +
            "<body><table>${sb}</table></body></html>"
    }

    fun rowsToJson(rows: List<List<String>>): String {
        if (rows.isEmpty()) return "[]"
        val head = rows[0]
        val arr = rows.drop(1).map { r ->
            JsonObject(head.mapIndexed { i, h -> (h.ifBlank { "col${i + 1}" }) to JsonPrimitive(r.getOrElse(i) { "" }) }.toMap())
        }
        return JsonArray(arr).toString()
    }

    private fun rowsToText(rows: List<List<String>>): String = rows.joinToString("\n") { it.joinToString("\t") }

    /* ------------------------------ konvertálás ------------------------------ */
    private fun uniqueOut(dir: File, base: String, ext: String): File {
        dir.mkdirs()
        var f = File(dir, "$base.$ext")
        var n = 2
        while (f.exists()) { f = File(dir, "$base-$n.$ext"); n++ }
        return f
    }

    /**
     * Konvertálás: az eredeti érintetlen marad, az új fájl a megadott helyre (vagy a forrás mellé,
     * „-<cél>” utótaggal) készül.
     */
    suspend fun convert(src: File, target: String, outDir: File = src.parentFile ?: File("."), outName: String = ""): Result {
        val from = ext(src.name); val to = target.lowercase().trim().removePrefix(".")
        if (!src.exists()) return Result(false, error = "A forrásfájl nem található.")
        val allowed = targetsFor(src.name)
        if (to !in allowed) {
            return Result(false, error = if (allowed.isEmpty()) "A(z) .$from fájl nem alakítható át a telefonon." else "A(z) .$from nem alakítható .$to formátumba. Elérhető: ${allowed.joinToString(", ")}.")
        }
        val base = outName.ifBlank { src.nameWithoutExtension }
        val out = uniqueOut(outDir, base, to)
        return try {
            val note = when {
                from in IMAGE -> image(src, to, out)
                from == "pdf" -> pdf(src, to, out)
                from in DOC -> doc(src, from, to, out)
                from in SLIDES -> slides(src, from, to, out)
                from in SHEET -> sheet(src, from, to, out)
                else -> text(src, from, to, out)
            }
            Result(true, out.absolutePath, note = note)
        } catch (e: Exception) {
            runCatching { out.delete() }
            Result(false, error = "Az átalakítás nem sikerült: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    private fun image(src: File, to: String, out: File): String {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(src.absolutePath, opts)
        var sample = 1
        while (opts.outWidth / sample > 5000 || opts.outHeight / sample > 5000) sample *= 2
        val bmp = BitmapFactory.decodeFile(src.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IllegalArgumentException("A képet nem sikerült megnyitni (svg esetén használj másik formátumot).")
        val fmt = when (to) { "jpg" -> Bitmap.CompressFormat.JPEG; "webp" -> Bitmap.CompressFormat.WEBP; else -> Bitmap.CompressFormat.PNG }
        val outBmp = if (to == "jpg") {
            val flat = Bitmap.createBitmap(bmp.width, bmp.height, Bitmap.Config.ARGB_8888)
            val c = android.graphics.Canvas(flat); c.drawColor(Color.WHITE); c.drawBitmap(bmp, 0f, 0f, null); flat
        } else bmp
        out.outputStream().use { outBmp.compress(fmt, if (to == "jpg") 90 else 100, it) }
        if (outBmp !== bmp) outBmp.recycle()
        bmp.recycle()
        return if (sample > 1) "A nagy képet kicsinyítve alakította át." else ""
    }

    private suspend fun pdf(src: File, to: String, out: File): String {
        if (to == "png") {
            if (!PdfEdit.renderPagePng(src, 0, out)) throw IllegalArgumentException("A PDF oldalát nem sikerült kirajzolni.")
            return "Csak az első oldal készült el képként."
        }
        val r = Ocr.recognizePdf(src)
        if (r.error.isNotBlank() && r.text.isBlank()) throw IllegalArgumentException(r.error)
        if (r.text.isBlank()) throw IllegalArgumentException("A PDF-ből nem sikerült szöveget kiolvasni (üres vagy csak képi tartalom).")
        if (to == "docx" || to == "xlsx" || to == "pptx") {
            val pages = pdfPages(r.text)
            val ok = when (to) {
                "docx" -> OfficeWrite.docx(pages, out, src.nameWithoutExtension)
                "xlsx" -> OfficeWrite.xlsx(pages.flatMapIndexed { i, p -> p.lines().filter { it.isNotBlank() }.map { listOf((i + 1).toString(), it) } }, out, "PDF")
                else -> OfficeWrite.pptx(pages.mapIndexed { i, p ->
                    val lines = p.lines().filter { it.isNotBlank() }
                    (lines.firstOrNull() ?: "${i + 1}. oldal") to lines.drop(1)
                }, out, src.nameWithoutExtension)
            }
            if (!ok) throw IllegalArgumentException("A(z) .$to fájlt nem sikerült létrehozni.")
            return ""
        }
        if (to == "html") out.writeText(textToHtml(r.text, src.nameWithoutExtension)) else out.writeText(r.text)
        val n = PdfEdit.pageCount(src)
        return if (n > Ocr.MAX_PAGES) "Szövegfelismerés az első ${Ocr.MAX_PAGES} oldalról (összesen $n oldal)." else ""
    }

    private fun pdfPages(text: String): List<String> {
        val marked = Regex("(?m)^--- Oldal \\d+ ---\\s*$").split(text)
            .map { it.trim() }.filter { it.isNotBlank() && !it.startsWith("(A PDF ") }
        return if (marked.isEmpty()) listOf(text.trim()) else marked
    }

    private fun doc(src: File, from: String, to: String, out: File): String {
        val text = when (from) {
            "treedocs" -> {
                val (jsonText, assets) = StudioDocs.readZip(src.readBytes())
                val html = runCatching { StudioDocs.unpackDataUris(Json.parseToJsonElement(jsonText).jsonObject["html"]?.let { (it as? JsonPrimitive)?.contentOrNull } ?: "", assets) }.getOrDefault("")
                DocParse.htmlToText(html)
            }
            "docx" -> FileOpenSupport.docxText(src)
            "doc" -> FileOpenSupport.docText(src)
            "rtf" -> FileOpenSupport.rtfText(src)
            "odt" -> FileOpenSupport.odtText(src)
            else -> throw IllegalArgumentException("Nem támogatott dokumentum: .$from")
        }
        if (text.isBlank()) throw IllegalArgumentException("A dokumentumból nem sikerült szöveget kinyerni.")
        when (to) {
            "html" -> out.writeText(textToHtml(text, src.nameWithoutExtension))
            "md" -> out.writeText(text.split(Regex("\\n\\s*\\n")).joinToString("\n\n") { it.replace("\n", "  \n").trim() })
            else -> out.writeText(text)
        }
        return ""
    }

    private fun slides(src: File, from: String, to: String, out: File): String {
        val sb = StringBuilder(); val title: String
        if (from == "treeslides") {
            val (jsonText, _) = StudioDocs.readZip(src.readBytes())
            val o = Json.parseToJsonElement(jsonText).jsonObject
            title = (o["title"] as? JsonPrimitive)?.contentOrNull ?: src.nameWithoutExtension
            val arr = o["slides"] as? JsonArray ?: JsonArray(emptyList())
            arr.forEachIndexed { i, el ->
                val s = el as? JsonObject ?: return@forEachIndexed
                val t = (s["title"] as? JsonPrimitive)?.contentOrNull ?: ""
                val sub = (s["subtitle"] as? JsonPrimitive)?.contentOrNull ?: ""
                val bullets = (s["bullets"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
                val notes = (s["notes"] as? JsonPrimitive)?.contentOrNull ?: ""
                sb.append("<section class=\"slide\"><h2>${esc(t.ifBlank { "${i + 1}. dia" })}</h2>")
                if (sub.isNotBlank()) sb.append("<p class=\"sub\">${esc(sub)}</p>")
                if (bullets.any { it.isNotBlank() }) sb.append("<ul>").append(bullets.filter { it.isNotBlank() }.joinToString("") { "<li>${esc(it)}</li>" }).append("</ul>")
                if (notes.isNotBlank()) sb.append("<p class=\"notes\">Jegyzet: ${esc(notes)}</p>")
                sb.append("</section>\n")
            }
            if (to == "html") {
                out.writeText("<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>${esc(title)}</title>" +
                    "<style>body{font-family:-apple-system,Roboto,sans-serif;background:#f3f1ea;margin:0;padding:14px}.slide{background:#fff;border-radius:12px;padding:20px 18px;margin:0 0 14px;box-shadow:0 1px 6px rgba(0,0,0,.08)}h2{margin:0 0 6px;font-size:22px}.sub{color:#555;margin:0 0 8px}ul{margin:6px 0;padding-left:22px;line-height:1.5}.notes{color:#666;font-size:13px;margin-top:10px}</style></head><body>$sb</body></html>")
            } else {
                val plain = DocParse.htmlToText(sb.toString())
                out.writeText(if (to == "md") plain.split(Regex("\\n{2,}")).joinToString("\n\n") { "## $it" } else plain)
            }
            return ""
        }
        // pptx: csak a szöveg
        val t = FileOpenSupport.pptxText(src)
        if (t.isBlank()) throw IllegalArgumentException("A prezentációból nem sikerült szöveget kinyerni.")
        when (to) {
            "html" -> out.writeText(textToHtml(t, src.nameWithoutExtension))
            "md" -> out.writeText(t)
            else -> out.writeText(t)
        }
        return "A .pptx-ből csak a diák szövege kerül át."
    }

    private fun sheet(src: File, from: String, to: String, out: File): String {
        val rows: List<List<String>> = when (from) {
            "xlsx" -> FileOpenSupport.xlsxSheets(src).flatMap { sh -> listOf(listOf(sh.name)) + sh.rows + listOf(emptyList()) }.dropLast(1)
            "csv" -> parseCsv(src.readText(Charsets.UTF_8), ',')
            "tsv" -> parseCsv(src.readText(Charsets.UTF_8), '\t')
            else -> throw IllegalArgumentException("Nem támogatott táblázat: .$from")
        }
        if (rows.isEmpty()) throw IllegalArgumentException("A táblázat üres.")
        when (to) {
            "csv" -> out.writeText("\uFEFF" + rowsToCsv(rows, if (from == "tsv") '\t' else ','))
            "txt" -> out.writeText(rowsToText(rows))
            "html" -> out.writeText(rowsToHtml(rows, src.nameWithoutExtension))
            "json" -> out.writeText(rowsToJson(rows))
        }
        return if (from == "xlsx") "Az xlsx első lapja (vagy a lapok sorban) kerül át." else ""
    }

    private fun text(src: File, from: String, to: String, out: File): String {
        val raw = src.readText(Charsets.UTF_8).removePrefix("\uFEFF")
        when {
            to == "docx" -> {
                val plain = if (from == "md") mdToText(raw) else if (from == "html") DocParse.htmlToText(raw) else raw
                if (!OfficeWrite.docx(listOf(plain), out, src.nameWithoutExtension)) throw IllegalArgumentException("A DOCX fájlt nem sikerült létrehozni.")
            }
            from == "md" && to == "html" -> out.writeText("<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>${esc(src.nameWithoutExtension)}</title>" +
                "<style>body{font-family:-apple-system,Roboto,sans-serif;max-width:820px;margin:0 auto;padding:24px 18px;line-height:1.6;color:#1f231f;background:#fffdf9}pre{background:#1d2420;color:#eaf5ee;padding:12px;border-radius:10px;overflow-x:auto}code{font-family:monospace}blockquote{border-left:4px solid #2f6b4f;margin:10px 0;padding:4px 12px;background:#f1f5f1}</style></head><body>${mdToHtml(raw)}</body></html>")
            from == "md" -> out.writeText(mdToText(raw))
            from == "html" && to == "txt" -> out.writeText(DocParse.htmlToText(raw))
            from == "html" -> out.writeText(DocParse.htmlToText(raw))
            from == "json" && to == "html" -> out.writeText(textToHtml(raw, src.nameWithoutExtension))
            to == "html" -> out.writeText(textToHtml(raw, src.nameWithoutExtension))
            else -> out.writeText(raw)
        }
        return ""
    }
}
