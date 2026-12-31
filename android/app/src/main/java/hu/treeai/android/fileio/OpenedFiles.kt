package hu.treeai.android.fileio

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.documentfile.provider.DocumentFile
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.ui.UiState
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File

/**
 * TreeAI Android – a megnyitott fájlok nyilvántartása (1.0.3).
 *
 * Minden megnyitott fájlnak saját munkapéldánya van az app tárolójában (filesDir/opened/<id>/),
 * és ha Storage Access Frameworkkel vagy „Megnyitás ezzel” szándékkal nyílt meg, megjegyzi az
 * eredeti URI-t is: a mentés oda ír vissza. A lista a Kv-ben marad meg az app újraindítása után is.
 */
@Serializable
data class OpenedDoc(
    val id: String,
    val name: String,
    val kind: String,
    val ext: String,
    val workPath: String,
    val uri: String? = null,
    val size: Long = 0,
    val addedAt: Long = 0,
    val source: String = "saf",
    val treeUri: String? = null,
    val folderName: String? = null,
    /** Ha a munkaterületről nyílt meg (Fájlok panel), a mentés oda ír vissza (1.0.8). */
    val wsAgentId: String? = null,
    val wsRel: String? = null
) {
    val k: FileOpenSupport.Kind get() = runCatching { FileOpenSupport.Kind.valueOf(kind) }.getOrDefault(FileOpenSupport.Kind.OTHER)
    @kotlinx.serialization.Transient var dirty: Boolean = false
}

object OpenedFiles {
    private const val KEY = "openedDocs.v1"
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    val docs = mutableStateListOf<OpenedDoc>()
    var rev by mutableStateOf(0)
    var activeId by mutableStateOf<String?>(null)
    private var loaded = false
    private val extra = HashMap<String, Boolean>() // dirty jelzők (nem perzisztált)

    fun ensureLoaded() {
        if (loaded) return
        loaded = true
        runCatching {
            val raw = Kv.get(KEY, "[]")
            val list = json.decodeFromString(ListSerializer(OpenedDoc.serializer()), raw)
            docs.clear()
            docs.addAll(list.filter { File(it.workPath).exists() })
        }
    }
    private fun persist() {
        runCatching { Kv.put(KEY, json.encodeToString(ListSerializer(OpenedDoc.serializer()), docs.toList())) }
    }
    fun baseDir(ctx: Context = Db.appContext): File = File(ctx.filesDir, "opened").apply { mkdirs() }
    fun find(id: String?): OpenedDoc? = docs.firstOrNull { it.id == id }
    fun active(): OpenedDoc? = find(activeId) ?: docs.firstOrNull()
    fun isDirty(doc: OpenedDoc): Boolean = extra[doc.id] == true
    fun markDirty(doc: OpenedDoc, dirty: Boolean = true) { if (dirty) extra[doc.id] = true else extra.remove(doc.id); rev++ }
    fun workFile(doc: OpenedDoc): File = File(doc.workPath)

    private fun sanitize(name: String): String {
        val ext = FileOpenSupport.extension(name)
        val base = name.replace(Regex("[\\\\/:*?\"<>|\\n\\r]"), "_").trim().ifBlank { "fajl" }
        val maxBase = (120 - (if (ext.isNotEmpty()) ext.length + 1 else 0)).coerceAtLeast(20)
        val stem = if (ext.isNotEmpty() && base.endsWith(".$ext", true)) base.dropLast(ext.length + 1) else base
        val s = stem.take(maxBase).ifBlank { "fajl" }
        return if (ext.isNotEmpty()) "$s.$ext" else s
    }
    private fun extFromMime(mime: String?): String = when (mime?.lowercase()) {
        "text/plain" -> "txt"; "text/html" -> "html"; "application/json" -> "json"; "application/xml", "text/xml" -> "xml"
        "application/pdf" -> "pdf"
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> "docx"
        "application/msword" -> "doc"
        "application/vnd.oasis.opendocument.text" -> "odt"
        "application/rtf", "text/rtf" -> "rtf"
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" -> "xlsx"
        "application/vnd.ms-excel" -> "xls"
        "text/csv" -> "csv"
        "application/vnd.openxmlformats-officedocument.presentationml.presentation" -> "pptx"
        "application/zip", "application/x-zip-compressed" -> "zip"
        "application/vnd.rar", "application/x-rar-compressed" -> "rar"
        "application/x-7z-compressed" -> "7z"
        "image/png" -> "png"; "image/jpeg" -> "jpg"; "image/gif" -> "gif"; "image/webp" -> "webp"; "image/heic", "image/heif" -> "heic"; "image/svg+xml" -> "svg"; "image/x-icon" -> "ico"
        "audio/mpeg" -> "mp3"; "audio/wav", "audio/x-wav" -> "wav"; "video/mp4" -> "mp4"; "video/quicktime" -> "mov"; "video/x-msvideo" -> "avi"; "video/x-matroska" -> "mkv"; "video/webm" -> "webm"
        else -> ""
    }

    /** SAF vagy szándék URI megnyitása: helyi munkapéldány készül, az eredeti URI megjegyződik. */
    fun openUri(ctx: Context, uri: Uri, source: String = "saf"): OpenedDoc? {
        ensureLoaded()
        val existing = docs.firstOrNull { it.uri == uri.toString() && File(it.workPath).exists() }
        if (existing != null) { open(existing); return existing }
        var name = ""
        var size = 0L
        runCatching {
            ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (ni >= 0 && !c.isNull(ni)) name = c.getString(ni) ?: ""
                    val si = c.getColumnIndex(OpenableColumns.SIZE)
                    if (si >= 0 && !c.isNull(si)) size = c.getLong(si)
                }
            }
        }
        if (name.isBlank()) name = uri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':').orEmpty()
        val mime = runCatching { ctx.contentResolver.getType(uri) }.getOrNull()
        if (FileOpenSupport.extension(name).isEmpty()) { val e = extFromMime(mime); if (e.isNotEmpty()) name = "$name.$e" }
        if (name.isBlank()) name = "megnyitott-fajl"
        val safe = sanitize(name)
        val id = newId("o")
        val dir = File(baseDir(ctx), id).apply { mkdirs() }
        val work = File(dir, safe)
        val copied = runCatching {
            ctx.contentResolver.openInputStream(uri)?.use { inp -> work.outputStream().use { o -> inp.copyTo(o) } }
        }.isSuccess && work.length() >= 0 && work.exists()
        if (!copied) { runCatching { dir.deleteRecursively() }; return null }
        // tartós engedély, hogy később is vissza tudjunk írni
        runCatching { ctx.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION) }
            .onFailure { runCatching { ctx.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) } }
        if (size <= 0) size = work.length()
        val doc = OpenedDoc(id, safe, FileOpenSupport.kind(safe).name, FileOpenSupport.extension(safe), work.absolutePath, uri.toString(), size, System.currentTimeMillis(), source)
        docs.add(0, doc); persist(); rev++
        return doc
    }

    fun openUris(ctx: Context, uris: List<Uri>, source: String = "saf"): List<OpenedDoc> {
        val out = ArrayList<OpenedDoc>()
        for (u in uris) runCatching { openUri(ctx, u, source) }.getOrNull()?.let { out.add(it) }
        if (out.isNotEmpty()) open(out.first())
        return out
    }

    /** Helyi fájl (pl. archívumból kibontott bejegyzés) megnyitása saját munkapéldánnyal. */
    fun openLocal(ctx: Context, file: File, displayName: String? = null, source: String = "local"): OpenedDoc? {
        ensureLoaded()
        if (!file.exists() || !file.isFile) return null
        val safe = sanitize(displayName ?: file.name)
        val id = newId("o")
        val dir = File(baseDir(ctx), id).apply { mkdirs() }
        val work = File(dir, safe)
        runCatching { file.copyTo(work, overwrite = true) }.onFailure { return null }
        val doc = OpenedDoc(id, safe, FileOpenSupport.kind(safe).name, FileOpenSupport.extension(safe), work.absolutePath, null, work.length(), System.currentTimeMillis(), source)
        docs.add(0, doc); persist(); rev++
        return doc
    }

    /** Munkaterületi fájl megnyitása saját nézetében; a mentés a munkaterületi fájlba ír vissza. */
    fun openWorkspace(ctx: Context, agentId: String, rel: String, file: File, source: String = "workspace"): OpenedDoc? {
        ensureLoaded()
        if (!file.exists() || !file.isFile) return null
        docs.firstOrNull { it.wsAgentId == agentId && it.wsRel == rel && File(it.workPath).exists() }?.let { open(it); return it }
        val safe = sanitize(file.name)
        val id = newId("o")
        val dir = File(baseDir(ctx), id).apply { mkdirs() }
        val work = File(dir, safe)
        runCatching { file.copyTo(work, overwrite = true) }.onFailure { return null }
        val doc = OpenedDoc(id, safe, FileOpenSupport.kind(safe).name, FileOpenSupport.extension(safe), work.absolutePath, null, work.length(), System.currentTimeMillis(), source, wsAgentId = agentId, wsRel = rel)
        docs.add(0, doc); persist(); rev++
        open(doc)
        return doc
    }

    /** A munkapéldány visszaírása a munkaterületi fájlba (ha onnan nyílt meg). */
    private fun pushWorkspace(doc: OpenedDoc): Boolean {
        val agentId = doc.wsAgentId ?: return false
        val rel = doc.wsRel ?: return false
        val target = Db.resolveInWorkspace(agentId, rel) ?: return false
        return runCatching { target.parentFile?.mkdirs(); workFile(doc).copyTo(target, overwrite = true); true }.getOrDefault(false)
    }

    fun open(doc: OpenedDoc) { activeId = doc.id; UiState.openPanel("opener", doc.id) }

    fun close(doc: OpenedDoc) {
        docs.removeAll { it.id == doc.id }
        extra.remove(doc.id)
        runCatching { File(doc.workPath).parentFile?.deleteRecursively() }
        if (activeId == doc.id) activeId = null
        persist(); rev++
        if (UiState.panel == "opener" && UiState.panelArg == doc.id) UiState.openPanel("opened")
    }

    /** A munkapéldány szöveges tartalma (docx/odt/rtf: kinyert bekezdések). */
    fun readText(doc: OpenedDoc): String = runCatching {
        val f = workFile(doc)
        if (FileOpenSupport.canWriteText(doc.name)) {
            if (doc.ext in setOf("docx", "odt", "rtf")) FileOpenSupport.extractText(f, doc.name) else FileOpenSupport.readTextFile(f)
        } else FileOpenSupport.extractText(f, doc.name)
    }.getOrDefault("")

    /** Szöveg beírása a munkapéldányba (a formátum szabályai szerint), mentés nélkül. */
    fun writeTextToWork(doc: OpenedDoc, text: String): Boolean = runCatching {
        FileOpenSupport.writeText(workFile(doc), doc.name, text); true
    }.getOrDefault(false)

    private fun pushUri(doc: OpenedDoc): Boolean {
        val uri = doc.uri?.let { Uri.parse(it) } ?: return false
        val bytes = workFile(doc).readBytes()
        val ctx = Db.appContext
        val ok = runCatching {
            ctx.contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes) } ?: error("nincs kimenet")
        }.isSuccess || runCatching {
            ctx.contentResolver.openOutputStream(uri, "w")?.use { it.write(bytes) } ?: error("nincs kimenet")
        }.isSuccess
        return ok
    }

    /** Szöveg mentése: a munkapéldányba és (ha van eredeti URI) vissza az eredeti fájlba. */
    fun saveText(doc: OpenedDoc, text: String): String {
        val ok = writeTextToWork(doc, text)
        if (!ok) return "A mentés nem sikerült: ${doc.name}"
        markDirty(doc, false)
        if (doc.uri == null && doc.wsRel != null) return if (pushWorkspace(doc)) "Mentve a munkaterületre: ${doc.wsRel}" else "A munkapéldány mentve, de a munkaterületi fájlba nem sikerült visszaírni."
        if (doc.uri == null) return "Mentve a TreeAI munkapéldányába: ${doc.name} (eredeti hely: nincs)"
        return if (pushUri(doc)) "Mentve: ${doc.name}" else "A munkapéldány mentve, de az eredeti fájlba nem sikerült visszaírni (csak olvasható)."
    }

    /** Bináris tartalom írása a munkapéldányba (pl. módosított docx/xlsx). */
    fun saveWork(doc: OpenedDoc): String {
        markDirty(doc, false)
        if (doc.uri == null && doc.wsRel != null) return if (pushWorkspace(doc)) "Mentve a munkaterületre: ${doc.wsRel}" else "A munkapéldány mentve, de a munkaterületi fájlba nem sikerült visszaírni."
        if (doc.uri == null) return "Mentve a TreeAI munkapéldányába: ${doc.name}"
        return if (pushUri(doc)) "Mentve: ${doc.name}" else "A munkapéldány mentve, de az eredeti fájlba nem sikerült visszaírni (csak olvasható)."
    }

    /** Egy xlsx munkalap módosított celláinak mentése a munkapéldányba és az eredeti fájlba. */
    fun saveXlsx(doc: OpenedDoc, sheetIndex: Int, rows: List<List<String>>): String {
        val ok = runCatching { FileOpenSupport.xlsxWrite(workFile(doc), sheetIndex, rows); true }.getOrElse { return "A táblázat mentése nem sikerült: ${it.message}" }
        if (!ok) return "A táblázat mentése nem sikerült."
        return saveWork(doc)
    }

    /** Az AI által írt tabulátorral tagolt sorok beírása az xlsx első munkalapjába. */
    fun writeXlsxText(doc: OpenedDoc, text: String): String {
        val rows = text.lines().map { line -> line.split('\t') }
        return saveXlsx(doc, 0, rows)
    }

    /** „Mentés másként": a munkapéldány kiírása a választott SAF cél-URI-ba; onnantól oda ment vissza. */
    fun saveAsToUri(doc: OpenedDoc, target: Uri): String {
        val ctx = Db.appContext
        val bytes = workFile(doc).readBytes()
        val ok = runCatching { ctx.contentResolver.openOutputStream(target, "wt")?.use { it.write(bytes) } }.isSuccess
        if (!ok) return "A mentés másként nem sikerült."
        runCatching { ctx.contentResolver.takePersistableUriPermission(target, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION) }
        val idx = docs.indexOfFirst { it.id == doc.id }
        if (idx >= 0) {
            var name = doc.name
            runCatching {
                ctx.contentResolver.query(target, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) { val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME); if (ni >= 0 && !c.isNull(ni)) c.getString(ni)?.let { name = it } }
                }
            }
            docs[idx] = doc.copy(uri = target.toString(), source = "saf")
            persist(); rev++
        }
        return "Mentve: $target"
    }

    /** Kibontás Storage Access Framework mappába (DocumentFile fa). Visszaadja a kibontott fájlok számát. */
    fun extractToTree(ctx: Context, doc: OpenedDoc, treeUri: Uri, only: Set<String>? = null): Int {
        val temp = File(ctx.cacheDir, "extract_${doc.id}").apply { deleteRecursively(); mkdirs() }
        FileOpenSupport.extractArchive(workFile(doc), temp, only)
        val root = DocumentFile.fromTreeUri(ctx, treeUri) ?: error("A mappa nem érhető el")
        val base = doc.name.substringBeforeLast('.', doc.name).ifBlank { "kibontva" }
        val folder = root.findFile(base)?.takeIf { it.isDirectory } ?: root.createDirectory(base) ?: root
        var count = 0
        fun copy(dir: File, parent: DocumentFile) {
            for (f in dir.listFiles() ?: emptyArray()) {
                if (f.isDirectory) {
                    val sub = parent.findFile(f.name)?.takeIf { it.isDirectory } ?: parent.createDirectory(f.name) ?: continue
                    copy(f, sub)
                } else {
                    val mime = FileOpenSupport.mime(f.name).let { if (it == "application/octet-stream") "*/*" else it }
                    val target = parent.findFile(f.name) ?: parent.createFile(mime, f.name)
                    if (target != null) {
                        runCatching { ctx.contentResolver.openOutputStream(target.uri, "wt")?.use { o -> f.inputStream().use { it.copyTo(o) } } }
                        count++
                    }
                }
            }
        }
        copy(temp, folder)
        runCatching { temp.deleteRecursively() }
        val idx = docs.indexOfFirst { it.id == doc.id }
        if (idx >= 0) { docs[idx] = docs[idx].copy(treeUri = treeUri.toString(), folderName = folder.name); persist(); rev++ }
        return count
    }

    /** Egy archívum-bejegyzés kibontása és megnyitása saját nézetében. */
    fun openEntry(ctx: Context, doc: OpenedDoc, entryName: String): OpenedDoc? {
        val temp = File(ctx.cacheDir, "entry_${doc.id}").apply { deleteRecursively(); mkdirs() }
        FileOpenSupport.extractArchive(workFile(doc), temp, setOf(entryName))
        val f = File(temp, entryName.trimEnd('/'))
        if (!f.exists() || !f.isFile) return null
        val opened = openLocal(ctx, f, f.name, "archive")
        runCatching { temp.deleteRecursively() }
        if (opened != null) open(opened)
        return opened
    }

    /** Az archívum tartalmából készült zip a gyorsítótárban (mentés máskénthez). */
    fun zipOfArchive(ctx: Context, doc: OpenedDoc): File {
        val temp = File(ctx.cacheDir, "zip_${doc.id}").apply { deleteRecursively(); mkdirs() }
        FileOpenSupport.extractArchive(workFile(doc), temp, null)
        val base = doc.name.substringBeforeLast('.', doc.name)
        val out = File(ctx.cacheDir, "$base.zip")
        FileOpenSupport.createZip(temp, out)
        runCatching { temp.deleteRecursively() }
        return out
    }

    /** SAF mappában lévő fájlok listája (az utolsó kibontási mappa). */
    fun treeFiles(ctx: Context, doc: OpenedDoc): List<DocumentFile> {
        val u = doc.treeUri?.let { Uri.parse(it) } ?: return emptyList()
        val root = DocumentFile.fromTreeUri(ctx, u) ?: return emptyList()
        val folder = doc.folderName?.let { n -> root.findFile(n)?.takeIf { it.isDirectory } } ?: root
        return folder.listFiles().toList()
    }
}
