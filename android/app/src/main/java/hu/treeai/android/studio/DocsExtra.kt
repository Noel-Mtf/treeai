package hu.treeai.android.studio

/**
 * A TreeDocs telefonos kiegészítő HTML-blokkjai.
 * Minden kimenet önálló, WebView-ban és .treedocs körúton is megmaradó HTML.
 */
object DocsExtra {
    private fun esc(value: String): String = StudioDocs.escHtml(value)
    private fun cssColor(value: String, fallback: String): String =
        if (Regex("^#[0-9a-fA-F]{3,8}$").matches(value)) value else fallback
    private fun fmt(value: Double): String =
        "%.2f".format(java.util.Locale.US, value).trimEnd('0').trimEnd('.').replace('.', ',')

    /** A szövegdobozok, alakzatok, diagramok, SmartArtok és egyenletek alapstílusai. */
    fun css(): String = """
        .doc-txbox { display:inline-block; min-width:120px; max-width:100%; padding:12px 14px; margin:8px 0 14px; border:1px solid #9aa79f; border-radius:6px; background:#fff; vertical-align:top; }
        .doc-txbox.doc-txbox-noborder { border-color:transparent; }
        .doc-shape { display:block; max-width:100%; height:auto; margin:8px 0 14px; }
        .doc-chart { display:block; max-width:100%; margin:12px auto 16px; text-align:center; overflow:hidden; }
        .doc-chart-title { font-weight:700; margin-bottom:5px; }
        .doc-chart-svg svg { max-width:100%; height:auto; }
        .doc-smart { display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:6px; margin:14px 0; }
        .doc-smart-step { display:flex; align-items:center; gap:6px; padding:9px 12px; border:1px solid #b8cabe; border-radius:8px; background:#eef5ef; }
        .doc-smart-num { display:inline-flex; width:22px; height:22px; align-items:center; justify-content:center; border-radius:50%; background:#2f6b4f; color:#fff; font-size:12px; font-weight:700; }
        .doc-smart-arrow { color:#2f6b4f; font-weight:700; font-size:18px; }
        .doc-eq-block { display:block; margin:12px 0 16px; text-align:center; font-size:1.15em; }
        .doc-eq-frac { display:inline-flex; flex-direction:column; vertical-align:middle; text-align:center; line-height:1.1; margin:0 .12em; }
        .doc-eq-frac > span:first-child { border-bottom:1px solid currentColor; padding:0 .18em .08em; }
        .doc-eq-frac > span:last-child { padding:.08em .18em 0; }
        .doc-eq-root { display:inline-flex; align-items:flex-start; vertical-align:middle; }
        .doc-eq-root-mark { font-size:1.35em; line-height:.9; }
        .doc-eq-root-body { border-top:1px solid currentColor; padding:0 .1em; }
        .doc-eq-unknown { color:#9b2226; }
        .doc-compare { margin:12px 0; padding:12px; border:1px solid #d8cdbf; border-radius:8px; background:#fffaf3; }
        .doc-compare-summary { margin-bottom:8px; font-weight:700; }
        .doc-compare del { color:#9b2226; background:#fce8e6; text-decoration:line-through; }
        .doc-compare ins { color:#176b3a; background:#e3f5e8; text-decoration:none; }
    """.trimIndent()

    fun textboxHtml(text: String, border: Boolean, background: String, widthPx: Int): String {
        val width = widthPx.coerceIn(80, 1600)
        val bg = cssColor(background, "#ffffff")
        val cls = if (border) "doc-txbox" else "doc-txbox doc-txbox-noborder"
        return "<div class=\"$cls\" style=\"width:${width}px;background:$bg;\" contenteditable=\"true\"><p>${esc(text).replace("\n", "<br>")}</p></div>"
    }

    fun shapeHtml(kind: String, color: String, sizePx: Int): String {
        val c = cssColor(color, "#3b82f6")
        val size = sizePx.coerceIn(24, 1200)
        val inner = when (kind.lowercase()) {
            "round" -> "<rect x=\"4\" y=\"4\" width=\"112\" height=\"112\" rx=\"22\" fill=\"#e8f2ec\" stroke=\"$c\" stroke-width=\"4\"/>"
            "ellipse" -> "<ellipse cx=\"60\" cy=\"60\" rx=\"54\" ry=\"40\" fill=\"#e8f2ec\" stroke=\"$c\" stroke-width=\"4\"/>"
            "arrow" -> "<polygon points=\"4,42 76,42 76,12 116,60 76,108 76,78 4,78\" fill=\"#e8f2ec\" stroke=\"$c\" stroke-width=\"4\"/>"
            "line" -> "<line x1=\"6\" y1=\"60\" x2=\"114\" y2=\"60\" stroke=\"$c\" stroke-width=\"6\" stroke-linecap=\"round\"/>"
            "star" -> "<polygon points=\"60,4 73,43 114,43 81,67 93,108 60,84 27,108 39,67 6,43 47,43\" fill=\"#fff3c4\" stroke=\"$c\" stroke-width=\"4\"/>"
            else -> "<rect x=\"4\" y=\"4\" width=\"112\" height=\"112\" fill=\"#e8f2ec\" stroke=\"$c\" stroke-width=\"4\"/>"
        }
        return "<svg class=\"doc-shape\" xmlns=\"http://www.w3.org/2000/svg\" width=\"$size\" height=\"$size\" viewBox=\"0 0 120 120\" contenteditable=\"false\">$inner</svg>"
    }

    fun chartHtml(title: String, labels: List<String>, values: List<Double>, kind: String, width: Int = 560, height: Int = 340): String {
        val w = width.coerceIn(160, 1600); val h = height.coerceIn(120, 1000)
        val n = minOf(labels.size, values.size); if (n == 0) return "<div class=\"doc-chart\"><div class=\"doc-chart-title\">${esc(title)}</div></div>"
        val ls = labels.take(n); val vs = values.take(n); val max = maxOf(1.0, vs.maxOrNull() ?: 1.0); val pad = 36.0; val bottom = h - 34.0; val plotH = h - 62.0; val plotW = w - pad * 2
        val sb = StringBuilder("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 $w $h\" width=\"$w\" height=\"$h\" role=\"img\">")
        if (kind.lowercase() == "pie") {
            val total = maxOf(1.0, vs.sum()); val cx = w / 2.0; val cy = h / 2.0; val r = minOf(w, h) * .32; var a0 = -Math.PI / 2
            val colors = listOf("#3b82f6", "#2f6b4f", "#f2c14e", "#e879f9", "#f97316", "#14b8a6")
            vs.forEachIndexed { i, v -> val a1 = a0 + 2 * Math.PI * (v / total); val x0 = cx + r * Math.cos(a0); val y0 = cy + r * Math.sin(a0); val x1 = cx + r * Math.cos(a1); val y1 = cy + r * Math.sin(a1); val large = if (a1 - a0 > Math.PI) 1 else 0; sb.append("<path d=\"M%.1f %.1f L%.1f %.1f A%.1f %.1f 0 %d 1 %.1f %.1f Z\" fill=\"%s\"/><text x=\"%.1f\" y=\"%.1f\" font-size=\"12\" text-anchor=\"middle\">%s</text>".format(java.util.Locale.US, cx, cy, x0, y0, r, r, large, x1, y1, colors[i % colors.size], cx + r * .55 * Math.cos((a0 + a1) / 2), cy + r * .55 * Math.sin((a0 + a1) / 2), esc(fmt(v)))); a0 = a1 }
        } else {
            sb.append("<line x1=\"$pad\" y1=\"$bottom\" x2=\"${w - pad}\" y2=\"$bottom\" stroke=\"#65756b\"/><line x1=\"$pad\" y1=\"${bottom - plotH}\" x2=\"$pad\" y2=\"$bottom\" stroke=\"#65756b\"/>")
            val step = plotW / n
            if (kind.lowercase() == "line") { val points = vs.mapIndexed { i, v -> "%.1f,%.1f".format(java.util.Locale.US, pad + step * (i + .5), bottom - plotH * v / max) }; sb.append("<polyline fill=\"none\" stroke=\"#3b82f6\" stroke-width=\"4\" points=\"${points.joinToString(" ")}\"/>"); vs.forEachIndexed { i, v -> sb.append("<circle cx=\"%.1f\" cy=\"%.1f\" r=\"5\" fill=\"#3b82f6\"/><text x=\"%.1f\" y=\"%.1f\" font-size=\"12\" text-anchor=\"middle\">%s</text>".format(java.util.Locale.US, pad + step * (i + .5), bottom - plotH * v / max, pad + step * (i + .5), bottom - plotH * v / max - 8, esc(fmt(v)))) } }
            else { val bw = step * .58; vs.forEachIndexed { i, v -> val bh = plotH * v / max; val x = pad + step * i + (step - bw) / 2; sb.append("<rect x=\"%.1f\" y=\"%.1f\" width=\"%.1f\" height=\"%.1f\" fill=\"#3b82f6\" rx=\"4\"/><text x=\"%.1f\" y=\"%.1f\" font-size=\"12\" text-anchor=\"middle\">%s</text>".format(java.util.Locale.US, x, bottom - bh, bw, bh, x + bw / 2, bottom - bh - 5, esc(fmt(v)))) } }
            ls.forEachIndexed { i, l -> sb.append("<text x=\"%.1f\" y=\"%.1f\" font-size=\"12\" text-anchor=\"middle\">%s</text>".format(java.util.Locale.US, pad + step * (i + .5), h - 10.0, esc(l))) }
        }
        sb.append("</svg>")
        return "<div class=\"doc-chart\" contenteditable=\"false\"><div class=\"doc-chart-title\">${esc(title)}</div><div class=\"doc-chart-svg\">$sb</div></div>"
    }

    fun smartArtHtml(steps: List<String>, kind: String): String {
        val ss = steps.filter { it.isNotBlank() }.take(12); val body = ss.mapIndexed { i, s -> "<div class=\"doc-smart-step\"><span class=\"doc-smart-num\">${i + 1}</span><span class=\"doc-smart-t\">${esc(s)}</span></div>" + if (i < ss.lastIndex) "<span class=\"doc-smart-arrow\">→</span>" else "" }.joinToString("")
        return "<div class=\"doc-smart doc-smart-${esc(kind.lowercase())}\" contenteditable=\"false\">$body</div>"
    }

    /** Támogatott: \frac{a}{b}, \sqrt{x}, ^ és _, görög betűk, gyakori operátorok és \text{...}. Az ismeretlen parancs szó szerint látszik. */
    fun equationHtml(source: String): String {
        val greek = mapOf("alpha" to "α", "beta" to "β", "gamma" to "γ", "delta" to "δ", "epsilon" to "ε", "theta" to "θ", "lambda" to "λ", "mu" to "μ", "pi" to "π", "sigma" to "σ", "phi" to "φ", "omega" to "ω")
        val ops = mapOf("times" to "×", "cdot" to "·", "pm" to "±", "leq" to "≤", "geq" to "≥", "neq" to "≠", "to" to "→", "infty" to "∞", "sum" to "∑", "prod" to "∏")
        fun groupAt(s: String, start: Int): Pair<String, Int> { if (start >= s.length) return "" to start; if (s[start] != '{') return s[start].toString() to start + 1; var depth = 0; for (i in start until s.length) { if (s[i] == '{') depth++; if (s[i] == '}') { depth--; if (depth == 0) return s.substring(start + 1, i) to i + 1 } }; return s.substring(start + 1) to s.length }
        fun render(raw: String): String { val out = StringBuilder(); var i = 0; while (i < raw.length) { when { raw.startsWith("\\frac", i) -> { val (a, p) = groupAt(raw, i + 5); val (b, q) = groupAt(raw, p); out.append("<span class=\"doc-eq-frac\"><span>${render(a)}</span><span>${render(b)}</span></span>"); i = q }
                raw.startsWith("\\sqrt", i) -> { val (a, p) = groupAt(raw, i + 5); out.append("<span class=\"doc-eq-root\"><span class=\"doc-eq-root-mark\">√</span><span class=\"doc-eq-root-body\">${render(a)}</span></span>"); i = p }
                raw[i] == '\\' -> { val m = Regex("\\\\([A-Za-z]+)").find(raw, i); if (m == null) { out.append("\\"); i++ } else { val name = m.groupValues[1]; val v = greek[name] ?: ops[name]; if (v != null) out.append(v) else if (name == "text") { val (a, p) = groupAt(raw, m.range.last + 1); out.append("<span>${esc(a)}</span>"); i = p; continue } else out.append("<span class=\"doc-eq-unknown\">\\${esc(name)}</span>"); i = m.range.last + 1 } }
                raw[i] == '^' || raw[i] == '_' -> { val tag = if (raw[i] == '^') "sup" else "sub"; val (a, p) = groupAt(raw, i + 1); out.append("<$tag>${render(a)}</$tag>"); i = p }
                raw[i] == '<' || raw[i] == '>' || raw[i] == '&' -> { out.append(esc(raw[i].toString())); i++ }
                else -> { out.append(raw[i]); i++ }
            } }; return out.toString() }
        return "<div class=\"doc-eq-block\" contenteditable=\"false\" data-tex=\"${esc(source)}\"><span class=\"doc-eq\">${render(source)}</span></div>"
    }

    private fun plain(html: String): String = StudioDocs.stripHtml(html).replace("&nbsp;", " ")
    private fun words(text: String): List<String> = Regex("[\\p{L}\\p{N}]+(?:[-'][\\p{L}\\p{N}]+)*").findAll(text).map { it.value }.toList()

    fun compareHtml(aHtml: String, bHtml: String): String {
        val a = words(plain(aHtml)); val b = words(plain(bHtml)); val dp = Array(a.size + 1) { IntArray(b.size + 1) }
        for (i in a.size - 1 downTo 0) for (j in b.size - 1 downTo 0) dp[i][j] = if (a[i] == b[j]) dp[i + 1][j + 1] + 1 else maxOf(dp[i + 1][j], dp[i][j + 1])
        val out = StringBuilder(); var i = 0; var j = 0; var changed = 0
        val del = ArrayList<String>(); val ins = ArrayList<String>()
        fun flush() {
            if (del.isNotEmpty()) { out.append("<del>").append(esc(del.joinToString(" "))).append("</del> "); changed += del.size; del.clear() }
            if (ins.isNotEmpty()) { out.append("<ins>").append(esc(ins.joinToString(" "))).append("</ins> "); changed += ins.size; ins.clear() }
        }
        while (i < a.size || j < b.size) {
            if (i < a.size && j < b.size && a[i] == b[j]) { flush(); out.append(esc(a[i])).append(' '); i++; j++ }
            else if (i < a.size && (j == b.size || dp[i + 1][j] >= dp[i][j + 1])) { del.add(a[i]); i++ }
            else { ins.add(b[j]); j++ }
        }
        flush()
        return "<div class=\"doc-compare\"><div class=\"doc-compare-summary\">$changed szó változott</div><div class=\"doc-compare-body\">${out.toString().trim()}</div></div>"
    }
    fun insert(docId: String, snippet: String): Boolean { val doc = StudioDocs.loadDoc(docId) ?: return false; return StudioDocs.saveDoc(docId, doc.title, doc.html + snippet) }
    fun replaceHtml(docId: String, old: String, new: String): Boolean { val doc = StudioDocs.loadDoc(docId) ?: return false; if (!doc.html.contains(old)) return false; return StudioDocs.saveDoc(docId, doc.title, doc.html.replaceFirst(old, new)) }
}
