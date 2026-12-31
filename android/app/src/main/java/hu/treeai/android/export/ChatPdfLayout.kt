package hu.treeai.android.export

/**
 * TreeAI – beszélgetés PDF-be rendezésének tiszta (Android-mentes) része (Android 1.0.9).
 *
 * A [ChatPdf] rajzolója ezt használja: itt történik a szövegtördelés (a mért szélességet a hívó adja),
 * az üzenetek sorokká alakítása és az oldalakra bontás. Így a tördelés és a lapozás egységteszttel
 * ellenőrizhető, a PDF rajzolása pedig a telefon PdfDocument osztályával történik.
 */
data class PdfLine(val kind: String, val text: String) // role | text | gap

object ChatPdfLayout {
    /** A4 pontban (72 dpi): 210 × 297 mm. */
    const val PAGE_W = 595f
    const val PAGE_H = 842f
    const val PAD = 36f
    const val BODY_SIZE = 10.5f
    const val ROLE_SIZE = 9f
    const val LINE_H = 15f
    const val GAP_H = 8f
    const val HEAD_FIRST = 104f
    const val HEAD_MORE = 66f
    const val FOOT = 38f
    const val MAX_PAGES = 60

    /** Egy oldalra férő sorok száma (az első oldalon nagyobb a fejléc). */
    fun linesPerPage(first: Boolean): Int {
        val avail = PAGE_H - (if (first) HEAD_FIRST else HEAD_MORE) - FOOT - 8f
        return maxOf(1, (avail / LINE_H).toInt())
    }

    /**
     * Szöveg tördelése szélesség szerint, a szavak megtartásával. A [measure] adja egy szöveg szélességét
     * (a rajzolónál a Paint mérése, tesztben egyszerű számítás). A túl hosszú szavak karakterenként törnek.
     */
    fun wrap(text: String, maxWidth: Float, measure: (String) -> Float): List<String> {
        val out = ArrayList<String>()
        val src = text.replace("\r\n", "\n").replace('\r', '\n')
        for (para in src.split('\n')) {
            if (para.isEmpty()) { out.add(""); continue }
            var line = StringBuilder()
            for (word in para.split(' ')) {
                var w = word
                // a szó önmagában is szélesebb a sornál: karakterenként daraboljuk
                while (w.isNotEmpty() && measure(w) > maxWidth && maxWidth > 0f) {
                    if (line.isNotEmpty()) { out.add(line.toString()); line = StringBuilder() }
                    var n = 1
                    while (n < w.length && measure(w.substring(0, n + 1)) <= maxWidth) n++
                    out.add(w.substring(0, n)); w = w.substring(n)
                }
                if (w.isEmpty()) continue
                if (line.isEmpty()) line.append(w)
                else if (measure(line.toString() + " " + w) <= maxWidth) line.append(' ').append(w)
                else { out.add(line.toString()); line = StringBuilder(w) }
            }
            if (line.isNotEmpty()) out.add(line.toString())
        }
        return if (out.isEmpty()) listOf("") else out
    }

    /** Az üzenetekből kirajzolandó sorok: küldő neve, tördelt szöveg, utána kis hézag. */
    fun flow(lines: List<ChatLine>, agentName: String, maxWidth: Float, measure: (String) -> Float): List<PdfLine> {
        val out = ArrayList<PdfLine>()
        for (l in lines) {
            val user = l.role == "user"
            val role = if (l.sender.isNotBlank()) l.sender else if (user) "Te" else agentName.ifBlank { "TreeAI" }
            out.add(PdfLine("role", role))
            val txt = if (l.text.length > 20000) l.text.take(20000) + "…" else l.text
            for (w in wrap(txt, maxWidth, measure)) out.add(PdfLine("text", w))
            out.add(PdfLine("gap", ""))
        }
        return out
    }

    /**
     * Oldalakra bontás. Egy üzenet nem szakad ketté, ha a következő üzenethatárig (gap) elfér;
     * ha egyetlen üzenet sem fér ki egy oldalra, akkor a lap szélén vágunk. Legfeljebb [maxPages] oldal.
     */
    fun paginate(flow: List<PdfLine>, firstCap: Int = linesPerPage(true), otherCap: Int = linesPerPage(false), maxPages: Int = MAX_PAGES): List<List<PdfLine>> {
        if (flow.isEmpty()) return emptyList()
        val pages = ArrayList<List<PdfLine>>()
        var i = 0
        while (i < flow.size && pages.size < maxPages) {
            val cap = if (pages.isEmpty()) firstCap else otherCap
            val limit = minOf(flow.size, i + maxOf(1, cap))
            var end = limit
            // üzenethatár (gap) utolsó előfordulása a lapon belül
            for (j in limit downTo i + 1) {
                if (flow[j - 1].kind == "gap") { end = j; break }
            }
            if (end <= i) end = limit
            pages.add(flow.subList(i, end).toList())
            i = end
        }
        return pages
    }

    /** Minden sor kiment-e a PDF-be (ha nem, az utolsó oldal jelzi, hogy a végére nem fért minden). */
    fun fitsAll(pages: List<List<PdfLine>>, total: Int): Boolean = pages.sumOf { it.size } >= total

    fun footerText(at: String, page: Int, total: Int): String = "TreeAI · $at · $page / $total oldal"
}
