package hu.treeai.android.docparse

import hu.treeai.android.shop.Shop
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.ZipInputStream

/**
 * TreeAI – dokumentum-szövegkinyerés (Android 1.0.1).
 *
 * A laptopos docparse.js mintájára: Word .docx (zip → word/document.xml), sima szövegfájlok és HTML.
 * A PDF-et és a képeket az Ocr.kt kezeli (ML Kit + PdfRenderer). Minden függvény tiszta, hálózat nélkül tesztelhető.
 */
object DocParse {
    const val MAX_CHARS = 40000

    private val TEXT_EXT = setOf(
        "txt", "md", "markdown", "csv", "tsv", "json", "xml", "log", "kt", "kts", "java", "js", "ts", "py",
        "css", "yml", "yaml", "ini", "cfg", "srt", "vtt", "sql", "sh", "gradle", "properties"
    )

    fun ext(name: String): String = name.substringAfterLast('.', "").lowercase()

    fun isDocx(name: String): Boolean = ext(name) == "docx"

    fun isText(name: String): Boolean = ext(name) in TEXT_EXT

    fun isHtml(name: String): Boolean = ext(name) in setOf("html", "htm")

    fun isSupported(name: String): Boolean = isDocx(name) || isText(name) || isHtml(name)

    /** Word XML → olvasható szöveg: bekezdések, tabulátorok, sortörések, entitások. */
    fun docxXmlToText(xml: String): String {
        var t = xml
        t = Regex("<w:tab\\s*/>").replace(t, "\t")
        t = Regex("<w:br\\s*/>").replace(t, "\n")
        t = Regex("</w:p>").replace(t, "\n")
        t = Regex("<[^>]+>").replace(t, "")
        t = Shop.decodeEntities(t)
        t = t.replace('\u00a0', ' ')
        t = t.lines().joinToString("\n") { l -> l.trimEnd() }
        t = Regex("\\n{3,}").replace(t, "\n\n")
        return t.trim()
    }

    /** .docx bájtokból a szöveg (word/document.xml). */
    fun extractDocx(bytes: ByteArray): String {
        try {
            ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
                var entry = zip.nextEntry
                while (entry != null) {
                    if (entry.name == "word/document.xml") {
                        val out = ByteArrayOutputStream()
                        val buf = ByteArray(8192)
                        while (true) {
                            val n = zip.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            if (out.size() > 8 * 1024 * 1024) break
                        }
                        return docxXmlToText(out.toString("UTF-8"))
                    }
                    entry = zip.nextEntry
                }
            }
        } catch (_: Exception) { }
        return ""
    }

    fun htmlToText(html: String): String {
        val t = Regex("<(script|style)[^>]*>[\\s\\S]*?</\\1>", RegexOption.IGNORE_CASE).replace(html, " ")
            .let { Regex("<br\\s*/?>", RegexOption.IGNORE_CASE).replace(it, "\n") }
            .let { Regex("</(p|div|li|h[1-6]|tr)>", RegexOption.IGNORE_CASE).replace(it, "\n") }
        return Shop.cleanText(t).let { Regex("\\n{3,}").replace(it, "\n\n") }.trim()
    }

    /** Fájlnév és bájtok alapján szöveg: docx, html, sima szöveg. Üres string, ha nem támogatott. */
    fun extractText(name: String, bytes: ByteArray): String {
        val text = when {
            isDocx(name) -> extractDocx(bytes)
            isHtml(name) -> htmlToText(String(bytes, Charsets.UTF_8))
            isText(name) -> String(bytes, Charsets.UTF_8).replace("\uFEFF", "").trim()
            else -> ""
        }
        return if (text.length > MAX_CHARS) text.take(MAX_CHARS) + "\n… (csonkolva)" else text
    }
}
