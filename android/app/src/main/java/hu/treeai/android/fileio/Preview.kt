package hu.treeai.android.fileio

/**
 * TreeAI Android – fájl-előnézet (1.0.8).
 *
 * Tiszta Kotlin (Android-mentes) segédek a beépített WebView-s előnézethez:
 *  - HTML: az eredeti oldal (relatív css/js/kép a fájl mappájához képest töltődik),
 *  - Markdown: saját Markdown→HTML alakító (címsorok, kóddobozok, táblázatok, listák, idézetek,
 *    linkek, képek, félkövér/dőlt/áthúzott, sortörés), olvasható tipográfiával,
 *  - SVG: középre igazított, mérethez igazított kép.
 */
object Preview {
    enum class Kind { HTML, MARKDOWN, SVG }

    fun kind(name: String): Kind? = when (FileOpenSupport.extension(name)) {
        "html", "htm", "xhtml" -> Kind.HTML
        "md", "markdown" -> Kind.MARKDOWN
        "svg" -> Kind.SVG
        else -> null
    }
    fun isPreviewable(name: String): Boolean = kind(name) != null
    fun label(name: String): String = when (kind(name)) {
        Kind.HTML -> "HTML előnézet"
        Kind.MARKDOWN -> "Markdown előnézet"
        Kind.SVG -> "SVG előnézet"
        else -> ""
    }

    /** A teljes HTML, amit a WebView betölt (az alap-URL a fájl mappája). */
    fun page(source: String, name: String): String = when (kind(name)) {
        Kind.HTML -> source
        Kind.MARKDOWN -> markdownDocument(source, name)
        Kind.SVG -> svgDocument(source, name)
        else -> source
    }

    /* ------------------------------ dokumentumok ------------------------------ */

    private const val CSS = """
:root { color-scheme: light; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #ffffff; }
body { font-family: -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif; font-size: 15px; line-height: 1.6; color: #1f2328; padding: 16px 16px 40px; word-wrap: break-word; overflow-wrap: anywhere; }
.md { max-width: 860px; margin: 0 auto; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.2em 0 0.5em; font-weight: 650; }
h1 { font-size: 1.7em; border-bottom: 1px solid #e3e6ea; padding-bottom: 0.25em; }
h2 { font-size: 1.38em; border-bottom: 1px solid #e9ecef; padding-bottom: 0.2em; }
h3 { font-size: 1.17em; } h4 { font-size: 1.02em; } h5 { font-size: 0.95em; } h6 { font-size: 0.9em; color: #6b7280; }
p { margin: 0.65em 0; }
a { color: #2563eb; text-decoration: none; } a:hover { text-decoration: underline; }
code { font-family: ui-monospace, "SF Mono", Menlo, Consolas, "Roboto Mono", monospace; font-size: 0.88em; background: #f1f3f5; border: 1px solid #e5e8eb; border-radius: 5px; padding: 0.1em 0.35em; }
pre { background: #f6f8fa; border: 1px solid #e3e6ea; border-radius: 10px; padding: 12px 14px; overflow-x: auto; margin: 0.8em 0; }
pre code { background: none; border: none; padding: 0; font-size: 0.86em; line-height: 1.55; white-space: pre; }
blockquote { margin: 0.8em 0; padding: 0.3em 0.9em; border-left: 4px solid #10b981; background: #f4fbf8; color: #374151; border-radius: 0 8px 8px 0; }
blockquote p { margin: 0.3em 0; }
ul, ol { margin: 0.55em 0; padding-left: 1.5em; } li { margin: 0.22em 0; } li > p { margin: 0.2em 0; }
hr { border: none; border-top: 1px solid #dfe3e8; margin: 1.3em 0; }
table { border-collapse: collapse; margin: 0.9em 0; width: 100%; font-size: 0.93em; display: block; overflow-x: auto; }
th, td { border: 1px solid #d9dde2; padding: 6px 10px; text-align: left; vertical-align: top; }
th { background: #f3f5f7; font-weight: 650; }
tr:nth-child(even) td { background: #fafbfc; }
img { max-width: 100%; height: auto; border-radius: 8px; }
del { color: #6b7280; }
.task { list-style: none; margin-left: -1.25em; }
.badge { display: inline-block; font-size: 11px; color: #6b7280; border: 1px solid #e3e6ea; border-radius: 999px; padding: 1px 8px; margin-bottom: 10px; }
"""

    fun markdownDocument(md: String, title: String): String {
        val body = mdToHtml(md)
        return "<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\">" +
            "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
            "<title>${esc(title)}</title><style>$CSS</style></head><body><div class=\"md\">$body</div></body></html>"
    }

    fun svgDocument(svg: String, title: String): String {
        val css = ".wrap{min-height:96vh;display:flex;align-items:center;justify-content:center;padding:12px}" +
            ".wrap>svg{max-width:100%;height:auto;max-height:92vh;display:block}"
        return "<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\">" +
            "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
            "<title>${esc(title)}</title><style>html,body{margin:0;background:#ffffff}$css</style></head>" +
            "<body><div class=\"wrap\">$svg</div></body></html>"
    }

    /* ------------------------------ Markdown ------------------------------ */

    fun esc(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    private val RE_FENCE = Regex("^\\s{0,3}(`{3,}|~{3,})\\s*([\\w+#.\\-]*)\\s*$")
    private val RE_HEADING = Regex("^\\s{0,3}(#{1,6})\\s+(.*?)\\s*#*\\s*$")
    private val RE_HR = Regex("^\\s{0,3}([-*_])\\s*(\\1\\s*){2,}$")
    private val RE_UL = Regex("^(\\s*)[-*+]\\s+(.*)$")
    private val RE_OL = Regex("^(\\s*)(\\d{1,9})[.)]\\s+(.*)$")
    private val RE_TASK = Regex("^\\[([ xX])]\\s+(.*)$")
    private val RE_TABLE_SEP = Regex("^\\s*\\|?\\s*:?-+:?\\s*(\\|\\s*:?-+:?\\s*)*\\|?\\s*$")

    fun mdToHtml(md: String): String {
        val lines = md.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        val out = StringBuilder()
        var i = 0
        // nyitott listák vereme: Pair(típus "ul"/"ol", behúzás)
        val lists = ArrayDeque<Pair<String, Int>>()
        var itemOpen = false
        fun closeLists(toIndent: Int = -1, inclusive: Boolean = false) {
            while (lists.isNotEmpty() && (toIndent < 0 || lists.last().second > toIndent || (inclusive && lists.last().second == toIndent))) {
                if (itemOpen) { out.append("</li>"); itemOpen = false }
                out.append("</${lists.removeLast().first}>")
                // a külső lista előző eleme még nyitva van (a beágyazott lista annak a li-jében volt)
                itemOpen = lists.isNotEmpty()
            }
        }
        fun openList(type: String, indent: Int) {
            // kisebb behúzás: a mélyebb listák bezárulnak (a külső lista előző eleme nyitva marad)
            if (lists.isNotEmpty() && lists.last().second > indent) closeLists(indent)
            // ugyanakkora behúzásnál más típus váltása: új lista
            if (lists.isNotEmpty() && lists.last().second == indent && lists.last().first != type) closeLists(indent, inclusive = true)
            if (lists.isEmpty() || lists.last().second < indent) {
                out.append("<$type>")
                lists.addLast(Pair(type, indent))
                itemOpen = false
            }
        }
        fun addItem(text: String) {
            if (itemOpen) out.append("</li>")
            out.append("<li>").append(text)
            itemOpen = true
        }
        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()

            // kóddoboz
            val fence = RE_FENCE.matchEntire(line)
            if (fence != null) {
                closeLists()
                val marker = fence.groupValues[1]
                val lang = fence.groupValues[2]
                val code = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trim().startsWith(marker.take(3))) {
                    code.append(lines[i]).append('\n'); i++
                }
                i++ // záró jelölő
                val cls = if (lang.isNotBlank()) " class=\"lang-${esc(lang)}\"" else ""
                out.append("<pre><code$cls>").append(esc(code.toString().trimEnd('\n'))).append("</code></pre>\n")
                continue
            }

            if (trimmed.isEmpty()) { closeLists(); i++; continue }

            // vízszintes vonal
            if (RE_HR.matches(line)) { closeLists(); out.append("<hr>\n"); i++; continue }

            // címsor
            val h = RE_HEADING.matchEntire(line)
            if (h != null) {
                closeLists()
                val lvl = h.groupValues[1].length
                out.append("<h$lvl>").append(inline(h.groupValues[2])).append("</h$lvl>\n")
                i++; continue
            }

            // táblázat
            if (line.contains('|') && i + 1 < lines.size && RE_TABLE_SEP.matches(lines[i + 1]) && lines[i + 1].contains('-')) {
                closeLists()
                val head = splitRow(line)
                val aligns = splitRow(lines[i + 1]).map {
                    val l = it.startsWith(":"); val r = it.endsWith(":")
                    when { l && r -> "center"; r -> "right"; l -> "left"; else -> "" }
                }
                out.append("<table><thead><tr>")
                head.forEachIndexed { idx, c ->
                    val a = aligns.getOrNull(idx) ?: ""
                    out.append("<th").append(if (a.isNotEmpty()) " style=\"text-align:$a\"" else "").append(">").append(inline(c)).append("</th>")
                }
                out.append("</tr></thead><tbody>")
                i += 2
                while (i < lines.size && lines[i].trim().isNotEmpty() && lines[i].contains('|')) {
                    val cells = splitRow(lines[i])
                    out.append("<tr>")
                    for (idx in head.indices) {
                        val a = aligns.getOrNull(idx) ?: ""
                        out.append("<td").append(if (a.isNotEmpty()) " style=\"text-align:$a\"" else "").append(">")
                            .append(inline(cells.getOrNull(idx) ?: "")).append("</td>")
                    }
                    out.append("</tr>")
                    i++
                }
                out.append("</tbody></table>\n")
                continue
            }

            // idézet
            if (trimmed.startsWith(">")) {
                closeLists()
                val quote = ArrayList<String>()
                while (i < lines.size && lines[i].trim().startsWith(">")) {
                    quote.add(lines[i].trim().removePrefix(">").removePrefix(" ")); i++
                }
                out.append("<blockquote>").append(mdToHtml(quote.joinToString("\n"))).append("</blockquote>\n")
                continue
            }

            // lista elemek
            val ul = RE_UL.matchEntire(line)
            val ol = RE_OL.matchEntire(line)
            if (ul != null || ol != null) {
                val indent = (ul?.groupValues?.get(1) ?: ol!!.groupValues[1]).replace("\t", "    ").length
                val type = if (ul != null) "ul" else "ol"
                val rawText = if (ul != null) ul.groupValues[2] else ol!!.groupValues[3]
                openList(type, indent)
                val task = RE_TASK.matchEntire(rawText)
                val text = if (task != null) {
                    val mark = if (task.groupValues[1].equals("x", true)) "☑" else "☐"
                    addItem("<span class=\"task\">$mark</span> " + inline(task.groupValues[2]))
                    i++
                    continue
                } else inline(rawText)
                addItem(text)
                i++
                continue
            }

            // folytató sor (behúzott szöveg az előző lista elemhez) vagy bekezdés
            if (lists.isNotEmpty() && line.startsWith("  ") && trimmed.isNotEmpty()) {
                out.append("<br>").append(inline(trimmed)); i++; continue
            }

            // bekezdés
            closeLists()
            val para = ArrayList<String>()
            while (i < lines.size) {
                val l = lines[i]
                if (l.trim().isEmpty() || RE_HEADING.matches(l) || RE_FENCE.matches(l) || RE_HR.matches(l) || l.trim().startsWith(">") || RE_UL.matches(l) || RE_OL.matches(l)) break
                para.add(l); i++
            }
            out.append("<p>").append(para.joinToString("\n") { inline(it.trim()).let { t -> if (it.endsWith("  ")) "$t<br>" else t } }).append("</p>\n")
        }
        closeLists()
        return out.toString()
    }

    /** Táblázat egy sora: a vezető/záró | levágva, a cellák a nem escape-elt | mentén. */
    private fun splitRow(line: String): List<String> {
        var s = line.trim()
        if (s.startsWith("|")) s = s.substring(1)
        if (s.endsWith("|") && !s.endsWith("\\|")) s = s.substring(0, s.length - 1)
        val cells = ArrayList<String>()
        val cur = StringBuilder()
        var k = 0
        while (k < s.length) {
            val c = s[k]
            if (c == '\\' && k + 1 < s.length && s[k + 1] == '|') { cur.append('|'); k += 2; continue }
            if (c == '|') { cells.add(cur.toString().trim()); cur.setLength(0); k++; continue }
            cur.append(c); k++
        }
        cells.add(cur.toString().trim())
        return cells
    }

    fun inline(src: String): String {
        // 1. kód-részek kiemelése (a tartalmuk nem kap további formázást)
        val codes = ArrayList<String>()
        var s = Regex("`([^`]+)`").replace(src) { m -> codes.add("<code>${esc(m.groupValues[1])}</code>"); "\u0000${codes.size - 1}\u0000" }
        s = esc(s)
        // 2. képek és linkek
        s = Regex("!\\[([^\\]]*)\\]\\(\\s*([^\\s)]+)(?:\\s+&quot;[^)]*&quot;)?\\s*\\)").replace(s) { m ->
            "<img src=\"${m.groupValues[2]}\" alt=\"${m.groupValues[1]}\" loading=\"lazy\">"
        }
        s = Regex("\\[([^\\]]+)\\]\\(\\s*([^\\s)]+)(?:\\s+&quot;[^)]*&quot;)?\\s*\\)").replace(s) { m ->
            "<a href=\"${m.groupValues[2]}\" target=\"_blank\" rel=\"noopener\">${emph(m.groupValues[1])}</a>"
        }
        s = Regex("&lt;(https?://[^&\\s]+)&gt;").replace(s) { "<a href=\"${it.groupValues[1]}\" target=\"_blank\" rel=\"noopener\">${it.groupValues[1]}</a>" }
        // 3. kiemelés
        s = emph(s)
        // 4. kód-részek visszahelyezése
        s = Regex("\u0000(\\d+)\u0000").replace(s) { codes[it.groupValues[1].toInt()] }
        return s
    }

    private fun emph(src: String): String {
        var s = src
        s = Regex("\\*\\*(.+?)\\*\\*").replace(s) { "<strong>${it.groupValues[1]}</strong>" }
        s = Regex("__(.+?)__").replace(s) { "<strong>${it.groupValues[1]}</strong>" }
        s = Regex("~~(.+?)~~").replace(s) { "<del>${it.groupValues[1]}</del>" }
        s = Regex("(?<![\\w*])\\*(?!\\s)(.+?)(?<!\\s)\\*(?![\\w*])").replace(s) { "<em>${it.groupValues[1]}</em>" }
        s = Regex("(?<![\\w_])_(?!\\s)(.+?)(?<!\\s)_(?![\\w_])").replace(s) { "<em>${it.groupValues[1]}</em>" }
        return s
    }
}
