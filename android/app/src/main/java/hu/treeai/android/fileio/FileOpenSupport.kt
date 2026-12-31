package hu.treeai.android.fileio

import com.github.junrar.Archive as RarArchive
import org.apache.commons.compress.archivers.sevenz.SevenZFile
import org.w3c.dom.Document
import org.w3c.dom.Element
import org.w3c.dom.Node
import java.io.ByteArrayInputStream
import java.io.File
import java.io.OutputStream
import java.nio.charset.Charset
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
import javax.xml.parsers.DocumentBuilderFactory

/**
 * TreeAI Android – fájlmegnyitó támogatás (1.0.3).
 *
 * Tiszta (Android-mentes) segédfüggvények: fájltípus-felismerés, szövegkódolás, ZIP/RAR/7z
 * archívumok listázása és kibontása, Office (docx/odt/pptx/xlsx) és RTF szöveg kinyerése és
 * visszaírása. A felület (OpenedFiles, PanelsOpener) és az AI eszközök ezekre épülnek.
 */
object FileOpenSupport {
    enum class Kind { TEXT, IMAGE, PDF, DOCUMENT, SPREADSHEET, PRESENTATION, AUDIO, VIDEO, ARCHIVE, OTHER }
    data class ArcEntry(val name: String, val dir: Boolean, val size: Long)
    data class Sheet(val name: String, val rows: List<List<String>>)
    data class Slide(val index: Int, val paragraphs: List<String>)

    private val textExt = setOf(
        "txt", "md", "markdown", "html", "htm", "json", "jsonc", "xml", "yaml", "yml", "js", "mjs", "cjs", "jsx", "ts", "tsx",
        "css", "scss", "less", "kt", "kts", "kotlin", "java", "py", "c", "cc", "cpp", "h", "hpp", "cs", "go", "rs", "php", "rb", "swift",
        "sh", "bash", "zsh", "bat", "cmd", "ps1", "sql", "ini", "cfg", "conf", "toml", "log", "env", "srt", "vtt", "tex", "vue", "svelte", "svg",
        "cxx", "hh", "hxx", "m", "mm", "lua", "pl", "pm", "r", "scala", "sbt", "dart", "vbs", "asm", "s", "f", "f90", "f95", "for", "cob", "pas", "dpr",
        "groovy", "gradle", "cmake", "properties", "proto", "graphql", "gql", "hs", "lhs", "ml", "mli", "fs", "fsx", "ex", "exs", "erl", "hrl",
        "clj", "cljs", "cljc", "edn", "zig", "nim", "v", "sol", "hx", "cr", "jl", "tcl", "awk", "rkt", "rktl", "scm", "ss", "lisp", "cl", "el",
        "rst", "adoc", "org", "patch", "diff", "lock", "ipynb", "rmd", "dockerfile", "gitattributes", "editorconfig"
    )
    private val textNames = setOf("dockerfile", "makefile", "cmakelists.txt", "rakefile", "gemfile", "procfile", "vagrantfile", "justfile", "brewfile", "jenkinsfile", ".gitignore", ".env", ".bashrc")
    private val fontExt = setOf("woff2", "woff", "ttf", "otf", "eot")
    private val rawExt = setOf("dng", "cr2", "cr3", "nef", "arw", "orf", "rw2", "raf", "pef", "srw", "raw", "3fr", "iiq")
    private val designExt = setOf("psd", "psb", "ai", "eps", "xcf", "sketch", "fig", "afdesign", "afphoto", "indd", "cdr")
    /** Egyértelmű magyarázat a nem megjeleníthető típusokhoz. */
    fun unsupportedHint(name: String): String {
        val e = extension(name)
        val lower = name.lowercase()
        return when {
            e in fontExt -> "Betűtípusfájl ($e): a TreeAI nem rajzolja ki előnézetben, de a fájl elérhető a fájlműveletekhez és az AI-eszközökhöz."
            e in rawExt -> "RAW fénykép ($e): a telefon nem tudja közvetlenül megjeleníteni; a laptopos TreeAI a beágyazott JPEG előnézetet mutatja. Küldd át a laptopra a Távoli eléréssel."
            e in designExt -> "Tervezőfájl ($e): a TreeAI nem tudja megjeleníteni, de az AI-eszközök és a fájlműveletek elérik."
            lower in textNames -> "Név szerinti szövegfájl: a TreeAI nem ismerte fel szövegként."
            else -> "Ezt a fájltípusot a TreeAI nem tudja megjeleníteni, de az AI-eszközök és a fájlműveletek elérik ($e)."
        }
    }
    private val imageExt = setOf("png", "jpeg", "jpg", "gif", "webp", "heic", "heif", "bmp", "ico", "avif", "tif", "tiff")
    private val docExt = setOf("docx", "doc", "rtf", "odt")
    private val sheetExt = setOf("xlsx", "xls", "csv", "tsv")
    private val presExt = setOf("pptx")
    private val audioExt = setOf("mp3", "wav", "ogg", "m4a", "flac", "aac", "opus", "wma")
    private val videoExt = setOf("mp4", "mov", "avi", "mkv", "webm", "3gp", "m4v", "wmv")
    private val archiveExt = setOf("zip", "rar", "7z")

    const val MAX_TEXT = 24L * 1024 * 1024
    const val MAX_ARC_ENTRIES = 4000

    fun extension(name: String): String = name.substringAfterLast('.', "").lowercase()
    fun kind(name: String): Kind = when (if (extension(name).isBlank() && name.lowercase() in textNames) "txt" else extension(name)) {
        in textExt -> Kind.TEXT
        in imageExt -> Kind.IMAGE
        "pdf" -> Kind.PDF
        in docExt -> Kind.DOCUMENT
        in sheetExt -> Kind.SPREADSHEET
        in presExt -> Kind.PRESENTATION
        in audioExt -> Kind.AUDIO
        in videoExt -> Kind.VIDEO
        in archiveExt -> Kind.ARCHIVE
        else -> Kind.OTHER
    }
    fun isText(name: String) = kind(name) == Kind.TEXT
    fun isSvg(name: String) = extension(name) == "svg"
    fun mime(name: String): String = when (extension(name)) {
        "txt", "md", "csv", "tsv", "log", "srt", "vtt" -> "text/plain"
        "html", "htm" -> "text/html"
        "json" -> "application/json"
        "xml", "svg" -> "application/xml"
        "pdf" -> "application/pdf"
        "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        "doc" -> "application/msword"
        "rtf" -> "application/rtf"
        "odt" -> "application/vnd.oasis.opendocument.text"
        "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        "xls" -> "application/vnd.ms-excel"
        "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        "zip" -> "application/zip"
        "rar" -> "application/vnd.rar"
        "7z" -> "application/x-7z-compressed"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "gif" -> "image/gif"
        "webp" -> "image/webp"
        "heic", "heif" -> "image/heic"
        "ico" -> "image/x-icon"
        "mp3" -> "audio/mpeg"
        "wav" -> "audio/wav"
        "mp4" -> "video/mp4"
        "mov" -> "video/quicktime"
        "avi" -> "video/x-msvideo"
        "mkv" -> "video/x-matroska"
        "webm" -> "video/webm"
        else -> "application/octet-stream"
    }
    fun kindLabel(k: Kind): String = when (k) {
        Kind.TEXT -> "szöveg"
        Kind.IMAGE -> "kép"
        Kind.PDF -> "PDF"
        Kind.DOCUMENT -> "dokumentum"
        Kind.SPREADSHEET -> "táblázat"
        Kind.PRESENTATION -> "bemutató"
        Kind.AUDIO -> "hang"
        Kind.VIDEO -> "videó"
        Kind.ARCHIVE -> "archívum"
        Kind.OTHER -> "egyéb"
    }
    fun humanSize(bytes: Long): String = when {
        bytes < 0 -> "?"
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> String.format("%.1f KB", bytes / 1024.0)
        bytes < 1024L * 1024 * 1024 -> String.format("%.1f MB", bytes / (1024.0 * 1024))
        else -> String.format("%.2f GB", bytes / (1024.0 * 1024 * 1024))
    }

    /* ------------------------------- szöveg ------------------------------- */
    /** BOM-aware UTF-8/UTF-16/UTF-32 dekódolás, hibás bájtoknál UTF-8 pótlással. */
    fun decodeText(bytes: ByteArray): String {
        if (bytes.startsWith(byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()))) return String(bytes, 3, bytes.size - 3, Charsets.UTF_8)
        if (bytes.startsWith(byteArrayOf(0xFF.toByte(), 0xFE.toByte(), 0x00, 0x00))) return String(bytes, 4, bytes.size - 4, Charsets.UTF_32LE)
        if (bytes.startsWith(byteArrayOf(0x00, 0x00, 0xFE.toByte(), 0xFF.toByte()))) return String(bytes, 4, bytes.size - 4, Charsets.UTF_32BE)
        if (bytes.startsWith(byteArrayOf(0xFF.toByte(), 0xFE.toByte()))) return String(bytes, 2, bytes.size - 2, Charsets.UTF_16LE)
        if (bytes.startsWith(byteArrayOf(0xFE.toByte(), 0xFF.toByte()))) return String(bytes, 2, bytes.size - 2, Charsets.UTF_16BE)
        return String(bytes, Charsets.UTF_8)
    }
    fun encodeText(text: String, charset: Charset = Charsets.UTF_8): ByteArray = text.toByteArray(charset)
    fun readTextFile(file: File): String {
        val bytes = if (file.length() > MAX_TEXT) file.inputStream().use { it.readNBytes(MAX_TEXT.toInt()) } else file.readBytes()
        return decodeText(bytes)
    }
    private fun ByteArray.startsWith(prefix: ByteArray): Boolean = size >= prefix.size && prefix.indices.all { this[it] == prefix[it] }

    /* ------------------------------- ZIP ------------------------------- */
    fun safeEntryName(name: String): String {
        val parts = name.replace('\\', '/').split('/').filter { it.isNotBlank() && it != "." }
        val out = ArrayList<String>()
        for (p in parts) {
            if (p == "..") { if (out.isNotEmpty()) out.removeAt(out.size - 1); continue }
            out.add(p)
        }
        return if (name.endsWith("/")) out.joinToString("/") + "/" else out.joinToString("/")
    }
    fun safeJoin(dest: File, name: String): File {
        val clean = safeEntryName(name).trimEnd('/')
        require(clean.isNotEmpty()) { "Üres fájlnév az archívumban" }
        val base = dest.canonicalFile
        val out = File(base, clean).canonicalFile
        require(out.path == base.path || out.path.startsWith(base.path + File.separator)) { "Biztonságtalan útvonal az archívumban: $name" }
        return out
    }
    fun listZip(file: File): List<ArcEntry> = ZipFile(file).use { z ->
        z.entries().asSequence().take(MAX_ARC_ENTRIES).map { ArcEntry(safeEntryName(it.name), it.isDirectory, if (it.size < 0) 0 else it.size) }.toList()
    }
    fun extractZip(file: File, dest: File, only: Set<String>? = null) {
        dest.mkdirs()
        ZipFile(file).use { zip ->
            var count = 0
            for (e in zip.entries()) {
                if (++count > MAX_ARC_ENTRIES) break
                val name = safeEntryName(e.name)
                if (name.isBlank()) continue
                val out = safeJoin(dest, name)
                if (e.isDirectory) { out.mkdirs(); continue }
                if (only != null && name.trimEnd('/') !in only) continue
                out.parentFile?.mkdirs()
                zip.getInputStream(e).use { inp -> out.outputStream().use { o -> inp.copyTo(o) } }
            }
        }
    }
    fun readZipEntry(file: File, name: String): ByteArray? = ZipFile(file).use { zip ->
        val e = zip.entries().asSequence().firstOrNull { safeEntryName(it.name).trimEnd('/') == name.trimEnd('/') } ?: return null
        zip.getInputStream(e).use { it.readBytes() }
    }
    fun createZip(source: File, outFile: File) {
        outFile.parentFile?.mkdirs()
        ZipOutputStream(outFile.outputStream().buffered()).use { zos ->
            val base = source.canonicalFile
            if (base.isFile) {
                zos.putNextEntry(ZipEntry(base.name)); base.inputStream().use { it.copyTo(zos) }; zos.closeEntry()
            } else {
                base.walkTopDown().filter { it.isFile }.forEach { f ->
                    val rel = f.relativeTo(base).invariantSeparatorsPath
                    zos.putNextEntry(ZipEntry(rel)); f.inputStream().use { it.copyTo(zos) }; zos.closeEntry()
                }
            }
        }
    }
    /** Egy ZIP-bejegyzés cseréje: minden más bejegyzés változatlanul átmásolódik. */
    fun replaceZipEntry(input: File, output: File, entryName: String, replacement: ByteArray) {
        var replaced = false
        ZipOutputStream(output.outputStream().buffered()).use { zos ->
            ZipFile(input).use { zip ->
                for (e in zip.entries()) {
                    val name = safeEntryName(e.name)
                    if (name.trimEnd('/') == entryName.trimEnd('/')) {
                        zos.putNextEntry(ZipEntry(entryName)); zos.write(replacement); zos.closeEntry(); replaced = true
                    } else {
                        zos.putNextEntry(ZipEntry(e.name))
                        if (!e.isDirectory) zip.getInputStream(e).use { it.copyTo(zos) }
                        zos.closeEntry()
                    }
                }
            }
            if (!replaced) { zos.putNextEntry(ZipEntry(entryName)); zos.write(replacement); zos.closeEntry() }
        }
    }

    /* ------------------------------- RAR ------------------------------- */
    fun listRar(file: File): List<ArcEntry> = RarArchive(file).use { a ->
        a.fileHeaders.take(MAX_ARC_ENTRIES).map { h ->
            ArcEntry(safeEntryName(h.fileName), h.isDirectory, if (h.fullUnpackSize < 0) 0 else h.fullUnpackSize)
        }
    }
    fun extractRar(file: File, dest: File, only: Set<String>? = null) {
        dest.mkdirs()
        RarArchive(file).use { a ->
            for (h in a.fileHeaders) {
                val name = safeEntryName(h.fileName)
                if (name.isBlank()) continue
                val out = safeJoin(dest, name)
                if (h.isDirectory) { out.mkdirs(); continue }
                if (only != null && name.trimEnd('/') !in only) continue
                out.parentFile?.mkdirs()
                out.outputStream().use { o -> a.extractFile(h, o) }
            }
        }
    }

    /* ------------------------------- 7z ------------------------------- */
    private fun sevenZ(file: File): SevenZFile = SevenZFile.builder().setFile(file).get()
    fun list7z(file: File): List<ArcEntry> = sevenZ(file).use { a ->
        a.entries.asSequence().take(MAX_ARC_ENTRIES).map { ArcEntry(safeEntryName(it.name), it.isDirectory, if (it.size < 0) 0 else it.size) }.toList()
    }
    fun extract7z(file: File, dest: File, only: Set<String>? = null) {
        dest.mkdirs()
        sevenZ(file).use { a ->
            // A szilárd 7z-tömörítés miatt a bejegyzéseket sorrendben kell olvasni.
            for (e in a.entries) {
                val name = safeEntryName(e.name)
                if (name.isBlank()) continue
                val out = safeJoin(dest, name)
                if (e.isDirectory) { out.mkdirs(); continue }
                val want = only == null || name.trimEnd('/') in only
                if (!want) {
                    // a szilárd blokk miatt végig kell olvasni a streamet, hogy a következő bejegyzés elérhető legyen
                    runCatching { a.getInputStream(e).use { it.copyTo(OutputStream.nullOutputStream()) } }
                    continue
                }
                out.parentFile?.mkdirs()
                a.getInputStream(e).use { inp -> out.outputStream().use { o -> inp.copyTo(o) } }
            }
        }
    }

    /* --------------------------- archívum közös --------------------------- */
    fun listArchive(file: File): List<ArcEntry> = when (extension(file.name)) {
        "zip" -> listZip(file)
        "rar" -> listRar(file)
        "7z" -> list7z(file)
        else -> throw IllegalArgumentException("Nem támogatott archívum: ${file.name}")
    }
    fun extractArchive(file: File, dest: File, only: Set<String>? = null) {
        when (extension(file.name)) {
            "zip" -> extractZip(file, dest, only)
            "rar" -> extractRar(file, dest, only)
            "7z" -> extract7z(file, dest, only)
            else -> throw IllegalArgumentException("Nem támogatott archívum: ${file.name}")
        }
    }

    /* ------------------------------- XML ------------------------------- */
    private fun parseXml(bytes: ByteArray): Document {
        val f = DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = true
            isExpandEntityReferences = false
            runCatching { setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }
            runCatching { setFeature("http://xml.org/sax/features/external-general-entities", false) }
            runCatching { setFeature("http://xml.org/sax/features/external-parameter-entities", false) }
        }
        val b = f.newDocumentBuilder()
        return b.parse(ByteArrayInputStream(bytes))
    }
    private fun Node.local(): String = (localName ?: nodeName).substringAfterLast(':')
    private fun all(el: Element, local: String): List<Element> {
        val list = el.getElementsByTagNameNS("*", local)
        val out = ArrayList<Element>(list.length)
        for (i in 0 until list.length) (list.item(i) as? Element)?.let { out.add(it) }
        return out
    }
    private fun allAny(root: Element, local: String): List<Element> {
        val out = ArrayList<Element>()
        fun walk(n: Node) {
            if (n is Element && n.local() == local) out.add(n)
            var c = n.firstChild
            while (c != null) { walk(c); c = c.nextSibling }
        }
        walk(root)
        return out
    }
    private fun escXml(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    /* ------------------------------- DOCX ------------------------------- */
    private fun runText(p: Element): String {
        val sb = StringBuilder()
        fun walk(n: Node) {
            if (n is Element) {
                when (n.local()) {
                    "t" -> sb.append(n.textContent ?: "")
                    "tab" -> sb.append('\t')
                    "br", "cr" -> sb.append('\n')
                    "delText" -> return
                }
            }
            var c = n.firstChild
            while (c != null) { walk(c); c = c.nextSibling }
        }
        walk(p)
        return sb.toString()
    }
    fun docxParagraphs(file: File): List<String> {
        val xml = readZipEntry(file, "word/document.xml") ?: throw IllegalArgumentException("A docx fájlból hiányzik a word/document.xml")
        val doc = parseXml(xml)
        return all(doc.documentElement, "p").map { runText(it) }.filter { it.isNotBlank() }
    }
    fun docxText(file: File): String = docxParagraphs(file).joinToString("\n")
    fun docxWrite(file: File, text: String) {
        val xml = readZipEntry(file, "word/document.xml") ?: throw IllegalArgumentException("A docx fájlból hiányzik a word/document.xml")
        val src = decodeText(xml)
        val bodyStart = src.indexOf("<w:body")
        require(bodyStart >= 0) { "Érvénytelen docx dokumentumtörzs" }
        val bodyOpenEnd = src.indexOf('>', bodyStart) + 1
        val sectIdx = src.lastIndexOf("<w:sectPr")
        val closeIdx = src.indexOf("</w:body>")
        val sect = if (sectIdx > bodyOpenEnd) src.substring(sectIdx, if (closeIdx > sectIdx) closeIdx else src.length) else ""
        val body = StringBuilder()
        for (line in text.replace("\r\n", "\n").replace('\r', '\n').split('\n')) {
            if (line.isEmpty()) body.append("<w:p/>")
            else body.append("<w:p><w:r><w:t xml:space=\"preserve\">").append(escXml(line)).append("</w:t></w:r></w:p>")
        }
        val out = src.substring(0, bodyOpenEnd) + body + sect + "</w:body></w:document>"
        val tmp = File(file.parentFile, file.name + ".tmp")
        replaceZipEntry(file, tmp, "word/document.xml", encodeText(out))
        if (!tmp.renameTo(file)) { tmp.copyTo(file, overwrite = true); tmp.delete() }
    }

    /* ------------------------------- ODT ------------------------------- */
    fun odtParagraphs(file: File): List<String> {
        val xml = readZipEntry(file, "content.xml") ?: throw IllegalArgumentException("Az odt fájlból hiányzik a content.xml")
        val doc = parseXml(xml)
        val body = all(doc.documentElement, "text").firstOrNull() ?: doc.documentElement
        return allAny(body, "p").map { it.textContent ?: "" }.filter { it.isNotBlank() }
    }
    fun odtText(file: File): String = odtParagraphs(file).joinToString("\n")
    fun odtWrite(file: File, text: String) {
        val xml = readZipEntry(file, "content.xml") ?: throw IllegalArgumentException("Az odt fájlból hiányzik a content.xml")
        val src = decodeText(xml)
        val startTag = Regex("<office:text(?:\\s[^>]*)?>").find(src) ?: throw IllegalArgumentException("Érvénytelen ODT tartalom")
        val end = src.indexOf("</office:text>")
        require(end > startTag.range.last) { "Érvénytelen ODT tartalom" }
        val sb = StringBuilder()
        for (line in text.replace("\r\n", "\n").replace('\r', '\n').split('\n')) {
            if (line.isEmpty()) sb.append("<text:p text:style-name=\"Standard\"/>")
            else sb.append("<text:p text:style-name=\"Standard\">").append(escXml(line)).append("</text:p>")
        }
        val out = src.substring(0, startTag.range.last + 1) + sb + src.substring(end)
        val tmp = File(file.parentFile, file.name + ".tmp")
        replaceZipEntry(file, tmp, "content.xml", encodeText(out))
        if (!tmp.renameTo(file)) { tmp.copyTo(file, overwrite = true); tmp.delete() }
    }

    /* ------------------------------- RTF ------------------------------- */
    private fun rtfCharset(): Charset = runCatching { Charset.forName("windows-1250") }.getOrElse { Charsets.ISO_8859_1 }
    fun rtfToText(bytes: ByteArray): String {
        val s = String(bytes, Charsets.ISO_8859_1)
        val out = StringBuilder()
        val skipDests = setOf("fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "listtable", "listoverridetable", "rsidtbl", "generator", "xmlnstbl", "themedata", "colorschememapping", "latentstyles", "datastore", "fldinst")
        var i = 0
        val stack = ArrayDeque<Pair<Boolean, Int>>() // (skip, ucSkip)
        var skip = false
        var ucSkip = 1
        var pendingSkip = 0
        val cs = rtfCharset()
        fun append(ch: Char) { if (!skip) out.append(ch) }
        while (i < s.length) {
            val c = s[i]
            when {
                c == '{' -> { stack.addLast(Pair(skip, ucSkip)); skip = false; i++ }
                c == '}' -> { val prev = stack.removeLastOrNull(); if (prev != null) { skip = prev.first; ucSkip = prev.second }; i++ }
                c == '\\' -> {
                    i++
                    if (i >= s.length) break
                    val n = s[i]
                    when {
                        n == '\'' && i + 2 < s.length -> {
                            val hex = s.substring(i + 1, i + 3)
                            val b = hex.toIntOrNull(16)
                            if (b != null) {
                                if (pendingSkip > 0) pendingSkip-- else append(String(byteArrayOf(b.toByte()), cs)[0])
                            }
                            i += 3
                        }
                        n == '\\' || n == '{' || n == '}' -> { if (pendingSkip > 0) pendingSkip-- else append(n); i++ }
                        n == '~' -> { append('\u00A0'); i++ }
                        n == '-' -> { i++ }
                        n == '_' -> { append('\u2011'); i++ }
                        n == '*' -> { skip = true; i++ }
                        n == '\n' || n == '\r' -> { append('\n'); i++ }
                        n.isLetter() -> {
                            var j = i
                            while (j < s.length && s[j].isLetter()) j++
                            val word = s.substring(i, j)
                            var k = j
                            var sign = 1
                            if (k < s.length && s[k] == '-') { sign = -1; k++ }
                            val numStart = k
                            while (k < s.length && s[k].isDigit()) k++
                            val num = if (k > numStart) s.substring(numStart, k).toIntOrNull()?.times(sign) else null
                            if (k < s.length && s[k] == ' ') k++
                            i = k
                            when (word) {
                                "par", "line" -> append('\n')
                                "tab" -> append('\t')
                                "uc" -> if (num != null) ucSkip = num
                                "u" -> if (num != null) { val v = if (num < 0) num + 65536 else num; if (pendingSkip > 0) pendingSkip-- else append(v.toChar()); pendingSkip = ucSkip }
                                "emdash" -> append('\u2014')
                                "endash" -> append('\u2013')
                                "bullet" -> append('\u2022')
                                "lquote" -> append('\u2018')
                                "rquote" -> append('\u2019')
                                "ldblquote" -> append('\u201C')
                                "rdblquote" -> append('\u201D')
                                else -> if (word in skipDests) skip = true
                            }
                        }
                        else -> { i++ }
                    }
                }
                c == '\r' || c == '\n' -> { i++ }
                else -> { if (pendingSkip > 0) pendingSkip-- else append(c); i++ }
            }
        }
        return out.toString().replace(Regex("\n{3,}"), "\n\n").trim()
    }
    fun rtfText(file: File): String = rtfToText(file.readBytes())
    fun textToRtf(text: String): String {
        val sb = StringBuilder("{\\rtf1\\ansi\\ansicpg1250\\deff0{\\fonttbl{\\f0 Calibri;}}\\viewkind4\\uc1\\pard\\f0\\fs22 ")
        for (ch in text.replace("\r\n", "\n").replace('\r', '\n')) {
            when {
                ch == '\\' || ch == '{' || ch == '}' -> sb.append('\\').append(ch)
                ch == '\n' -> sb.append("\\par\n")
                ch == '\t' -> sb.append("\\tab ")
                ch.code < 128 -> sb.append(ch)
                else -> { val v = if (ch.code > 32767) ch.code - 65536 else ch.code; sb.append("\\u").append(v).append("?") }
            }
        }
        sb.append("}")
        return sb.toString()
    }
    fun rtfWrite(file: File, text: String) { file.writeText(textToRtf(text), Charsets.ISO_8859_1) }

    /* ------------------------------- DOC (régi Word) ------------------------------- */
    fun docText(file: File): String {
        val bytes = file.inputStream().use { it.readNBytes(4 * 1024 * 1024) }
        val sb = StringBuilder()
        var run = StringBuilder()
        fun flush() {
            if (run.length >= 6 && run.any { it.isLetter() }) sb.append(run.toString().trim()).append('\n')
            run = StringBuilder()
        }
        for (b in bytes) {
            val v = b.toInt() and 0xFF
            if (v == 13 || v == 10 || v == 7) run.append('\n')
            else if (v in 32..126 || v in 0xA0..0xFF) run.append(v.toChar())
            else flush()
            if (run.length > 400) flush()
        }
        flush()
        return sb.toString().replace(Regex("\n{3,}"), "\n\n").trim()
    }

    /* ------------------------------- PPTX ------------------------------- */
    fun pptxSlides(file: File): List<Slide> {
        val slides = ZipFile(file).use { z -> z.entries().asSequence().map { it.name }.filter { Regex("^ppt/slides/slide\\d+\\.xml$").matches(it) }.toList() }
            .sortedBy { Regex("(\\d+)").find(it)?.groupValues?.get(1)?.toIntOrNull() ?: 0 }
        return slides.mapIndexed { idx, entry ->
            val bytes = readZipEntry(file, entry) ?: ByteArray(0)
            val doc = parseXml(bytes)
            val paras = all(doc.documentElement, "p").map { p -> allAny(p, "t").joinToString("") { it.textContent ?: "" } }.filter { it.isNotBlank() }
            Slide(idx + 1, paras)
        }
    }
    fun pptxText(file: File): String = pptxSlides(file).joinToString("\n\n") { s -> "— ${s.index}. dia —\n" + s.paragraphs.joinToString("\n") }

    /* ------------------------------- XLSX ------------------------------- */
    private fun colIndex(ref: String): Int {
        var n = 0
        for (ch in ref) { if (ch in 'A'..'Z') n = n * 26 + (ch - 'A' + 1) else break }
        return (n - 1).coerceAtLeast(0)
    }
    fun xlsxSheets(file: File, maxRows: Int = 200, maxCols: Int = 30): List<Sheet> {
        val shared = runCatching {
            val b = readZipEntry(file, "xl/sharedStrings.xml") ?: return@runCatching emptyList<String>()
            val d = parseXml(b)
            all(d.documentElement, "si").map { si -> allAny(si, "t").joinToString("") { it.textContent ?: "" } }
        }.getOrDefault(emptyList())
        val wbBytes = readZipEntry(file, "xl/workbook.xml") ?: throw IllegalArgumentException("Az xlsx fájlból hiányzik a xl/workbook.xml")
        val wb = parseXml(wbBytes)
        val relBytes = readZipEntry(file, "xl/_rels/workbook.xml.rels")
        val rels = HashMap<String, String>()
        if (relBytes != null) {
            val rd = parseXml(relBytes)
            val nodes = rd.getElementsByTagNameNS("*", "Relationship")
            for (i in 0 until nodes.length) {
                val e = nodes.item(i) as? Element ?: continue
                rels[e.getAttribute("Id")] = e.getAttribute("Target")
            }
        }
        val relNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        val out = ArrayList<Sheet>()
        for (se in all(wb.documentElement, "sheet")) {
            val name = se.getAttribute("name")
            val rid = se.getAttributeNS(relNs, "id").ifBlank { se.getAttribute("r:id") }
            var target = rels[rid] ?: continue
            target = target.removePrefix("/")
            val path = if (target.startsWith("xl/")) target else "xl/" + target
            val sb = readZipEntry(file, path) ?: continue
            val d = parseXml(sb)
            val rows = ArrayList<List<String>>()
            for (row in all(d.documentElement, "row")) {
                if (rows.size >= maxRows) break
                val cells = ArrayList<String>()
                for (c in all(row, "c")) {
                    val ref = c.getAttribute("r")
                    val idx = if (ref.isNotBlank()) colIndex(ref) else cells.size
                    if (idx >= maxCols) continue
                    while (cells.size <= idx) cells.add("")
                    val t = c.getAttribute("t")
                    val raw = all(c, "v").firstOrNull()?.textContent ?: ""
                    val valStr = when (t) {
                        "s" -> raw.toIntOrNull()?.let { shared.getOrNull(it) } ?: ""
                        "inlineStr" -> allAny(c, "t").joinToString("") { it.textContent ?: "" }
                        "b" -> if (raw == "1") "IGAZ" else "HAMIS"
                        else -> raw
                    }
                    cells[idx] = valStr
                }
                rows.add(cells)
            }
            out.add(Sheet(name, rows))
        }
        return out
    }
    fun xlsxText(file: File): String = xlsxSheets(file).joinToString("\n\n") { sh -> "— ${sh.name} —\n" + sh.rows.joinToString("\n") { r -> r.joinToString("\t") } }
    /** A munkalapok neve és a hozzájuk tartozó zip-en belüli útvonal. */
    private fun xlsxSheetPaths(file: File): List<Pair<String, String>> {
        val wbBytes = readZipEntry(file, "xl/workbook.xml") ?: throw IllegalArgumentException("Az xlsx fájlból hiányzik a xl/workbook.xml")
        val wb = parseXml(wbBytes)
        val relBytes = readZipEntry(file, "xl/_rels/workbook.xml.rels")
        val rels = HashMap<String, String>()
        if (relBytes != null) {
            val rd = parseXml(relBytes)
            val nodes = rd.getElementsByTagNameNS("*", "Relationship")
            for (i in 0 until nodes.length) {
                val e = nodes.item(i) as? Element ?: continue
                rels[e.getAttribute("Id")] = e.getAttribute("Target")
            }
        }
        val relNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        val out = ArrayList<Pair<String, String>>()
        for (se in all(wb.documentElement, "sheet")) {
            val name = se.getAttribute("name")
            val rid = se.getAttributeNS(relNs, "id").ifBlank { se.getAttribute("r:id") }
            var target = rels[rid] ?: continue
            target = target.removePrefix("/")
            val path = if (target.startsWith("xl/")) target else "xl/" + target
            out.add(name to path)
        }
        return out
    }
    private fun colName(idx: Int): String {
        var n = idx + 1
        val sb = StringBuilder()
        while (n > 0) { val r = (n - 1) % 26; sb.insert(0, ('A' + r)); n = (n - 1) / 26 }
        return sb.toString()
    }
    private fun serializeXml(doc: Document): ByteArray {
        val t = javax.xml.transform.TransformerFactory.newInstance().newTransformer()
        t.setOutputProperty(javax.xml.transform.OutputKeys.ENCODING, "UTF-8")
        t.setOutputProperty(javax.xml.transform.OutputKeys.OMIT_XML_DECLARATION, "no")
        val bos = java.io.ByteArrayOutputStream()
        t.transform(javax.xml.transform.dom.DOMSource(doc), javax.xml.transform.stream.StreamResult(bos))
        return bos.toByteArray()
    }
    private val NUM_CELL = Regex("^-?(0|[1-9]\\d*)(\\.\\d+)?$")
    private fun setCellValue(doc: Document, ns: String?, cell: Element, value: String) {
        while (cell.firstChild != null) cell.removeChild(cell.firstChild)
        if (value.isEmpty()) { cell.removeAttribute("t"); return }
        if (NUM_CELL.matches(value) && value.length <= 15) {
            cell.removeAttribute("t")
            val v = if (ns != null) doc.createElementNS(ns, "v") else doc.createElement("v")
            v.textContent = value
            cell.appendChild(v)
        } else {
            cell.setAttribute("t", "inlineStr")
            val isEl = if (ns != null) doc.createElementNS(ns, "is") else doc.createElement("is")
            val t = if (ns != null) doc.createElementNS(ns, "t") else doc.createElement("t")
            t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve")
            t.textContent = value
            isEl.appendChild(t)
            cell.appendChild(isEl)
        }
    }
    /**
     * Az xlsx egy munkalapjának módosított cellái. Csak a megváltozott cellákat írja át a lap XML-jében
     * (a stílusok, a képletek és a többi lap érintetlen marad); a többi bejegyzést a zip másolja.
     */
    fun xlsxWrite(file: File, sheetIndex: Int, rows: List<List<String>>) {
        val paths = xlsxSheetPaths(file)
        if (sheetIndex !in paths.indices) throw IllegalArgumentException("Nincs ilyen munkalap: $sheetIndex")
        val path = paths[sheetIndex].second
        val old = xlsxSheets(file, 200, 30).getOrNull(sheetIndex)?.rows ?: emptyList()
        val origBytes = readZipEntry(file, path) ?: throw IllegalArgumentException("A munkalap nem olvasható: $path")
        val doc = parseXml(origBytes)
        val root = doc.documentElement
        val ns = root.namespaceURI
        val sheetData = all(root, "sheetData").firstOrNull() ?: throw IllegalArgumentException("A munkalapból hiányzik a sheetData")
        val rowEls = all(sheetData, "row")
        val rowMap = HashMap<Int, Element>()
        rowEls.forEachIndexed { i, r -> rowMap[r.getAttribute("r").toIntOrNull() ?: (i + 1)] = r }
        fun rowNumber(el: Element): Int = el.getAttribute("r").toIntOrNull() ?: 0
        fun cellCol(el: Element): Int {
            val ref = el.getAttribute("r")
            return if (ref.isNotBlank()) colIndex(ref) else -1
        }
        val maxR = maxOf(old.size, rows.size)
        for (ri in 0 until maxR) {
            val newRow = rows.getOrNull(ri) ?: emptyList()
            val oldRow = old.getOrNull(ri) ?: emptyList()
            val maxC = maxOf(newRow.size, oldRow.size)
            for (ci in 0 until maxC) {
                val nv = newRow.getOrNull(ci) ?: ""
                val ov = oldRow.getOrNull(ci) ?: ""
                if (nv == ov) continue
                val rn = ri + 1
                var rowEl = rowMap[rn]
                if (rowEl == null) {
                    if (nv.isEmpty()) continue
                    rowEl = if (ns != null) doc.createElementNS(ns, "row") else doc.createElement("row")
                    rowEl.setAttribute("r", rn.toString())
                    var before: Element? = null
                    for (ch in 0 until sheetData.childNodes.length) {
                        val n = sheetData.childNodes.item(ch)
                        if (n is Element && n.local() == "row" && rowNumber(n) > rn) { before = n as Element; break }
                    }
                    if (before != null) sheetData.insertBefore(rowEl, before) else sheetData.appendChild(rowEl)
                    rowMap[rn] = rowEl
                }
                var cellEl: Element? = null
                var seq = 0
                val kids = ArrayList<Element>()
                for (ch in 0 until rowEl.childNodes.length) (rowEl.childNodes.item(ch) as? Element)?.let { if (it.local() == "c") kids.add(it) }
                for (c in kids) {
                    val ci2 = cellCol(c).let { if (it < 0) seq else it }
                    seq = ci2 + 1
                    if (ci2 == ci) { cellEl = c; break }
                }
                if (nv.isEmpty()) {
                    if (cellEl != null) rowEl.removeChild(cellEl)
                    continue
                }
                if (cellEl == null) {
                    cellEl = if (ns != null) doc.createElementNS(ns, "c") else doc.createElement("c")
                    cellEl.setAttribute("r", colName(ci) + rn)
                    var before: Element? = null
                    var seq2 = 0
                    for (ch in 0 until rowEl.childNodes.length) {
                        val n = rowEl.childNodes.item(ch) as? Element ?: continue
                        if (n.local() != "c") continue
                        val cc = cellCol(n).let { if (it < 0) seq2 else it }
                        seq2 = cc + 1
                        if (cc > ci) { before = n; break }
                    }
                    if (before != null) rowEl.insertBefore(cellEl, before) else rowEl.appendChild(cellEl)
                }
                setCellValue(doc, ns, cellEl, nv)
            }
        }
        val newBytes = serializeXml(doc)
        val tmp = File(file.parentFile, file.name + ".tmp")
        replaceZipEntry(file, tmp, path, newBytes)
        if (!tmp.renameTo(file)) { tmp.copyTo(file, overwrite = true); tmp.delete() }
    }

    /* ------------------------------- CSV/TSV ------------------------------- */
    fun parseCsv(text: String, sep: Char = ','): List<List<String>> {
        val rows = ArrayList<List<String>>()
        var row = ArrayList<String>(); val cur = StringBuilder(); var q = false; var i = 0
        while (i < text.length) {
            val ch = text[i]
            when {
                q && ch == '"' && i + 1 < text.length && text[i + 1] == '"' -> { cur.append('"'); i++ }
                ch == '"' -> q = !q
                !q && ch == sep -> { row.add(cur.toString()); cur.setLength(0) }
                !q && (ch == '\n' || ch == '\r') -> {
                    if (ch == '\r' && i + 1 < text.length && text[i + 1] == '\n') i++
                    row.add(cur.toString()); cur.setLength(0); rows.add(row); row = ArrayList()
                }
                else -> cur.append(ch)
            }
            i++
        }
        if (cur.isNotEmpty() || row.isNotEmpty()) { row.add(cur.toString()); rows.add(row) }
        return rows
    }
    fun csvText(file: File): String = readTextFile(file)

    /* --------------------------- egységes szövegkinyerés --------------------------- */
    /** Az AI olvasásához szöveget ad vissza a támogatott formátumokból (PDF/kép: OCR a hívóban). */
    fun extractText(file: File, name: String = file.name): String = when (kind(name)) {
        Kind.TEXT -> readTextFile(file)
        Kind.DOCUMENT -> when (extension(name)) {
            "docx" -> docxText(file)
            "odt" -> odtText(file)
            "rtf" -> rtfText(file)
            "doc" -> docText(file)
            else -> ""
        }
        Kind.SPREADSHEET -> when (extension(name)) {
            "xlsx" -> xlsxText(file)
            "csv", "tsv" -> readTextFile(file)
            else -> ""
        }
        Kind.PRESENTATION -> pptxText(file)
        Kind.ARCHIVE -> listArchive(file).joinToString("\n") { (if (it.dir) "📁 " else "📄 ") + it.name + (if (it.dir) "" else "  (${humanSize(it.size)})") }
        else -> ""
    }
    /** Írható-e a formátum szövegként (a szerkesztő mentése és az AI write_opened_file ehhez nyúl). */
    fun canWriteText(name: String): Boolean = kind(name) == Kind.TEXT || extension(name) in setOf("docx", "odt", "rtf", "csv", "tsv")
    /** Szöveg beírása a fájlba a formátum szabályai szerint. */
    fun writeText(file: File, name: String, text: String) {
        when (extension(name)) {
            "docx" -> docxWrite(file, text)
            "odt" -> odtWrite(file, text)
            "rtf" -> rtfWrite(file, text)
            else -> file.writeBytes(encodeText(text))
        }
    }
}
