package hu.treeai.android.sync

import hu.treeai.android.data.Db
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.*
import java.io.File
import java.security.MessageDigest
import java.util.Base64

/**
 * Titkosított, darabonkénti PDF-szinkron a treeaiNotes/{syncId}/files útvonalon.
 * A formátum szándékosan a desktop pdf-sync.js protokollját követi.
 */
object CloudPdf {
    const val ENC_VERSION = 1L
    const val CHUNK_BYTES = 360000
    const val MAX_CHUNKS = 200
    const val MAX_CT_CHARS = 780000
    const val DEVICE = "android"
    private const val PAGE_SIZE = 100
    private const val MAX_PAGES = 10

    data class PdfFile(
        val id: String,
        val file: File,
        val name: String = file.name,
        val updatedAt: Long = file.lastModified(),
        val remote: Boolean = false
    )

    data class Result(
        val pushed: Int = 0, val pulled: Int = 0, val removed: Int = 0,
        val uploaded: Int = 0, val error: String = ""
    )

    data class Chunk(val seq: Int, val ct: String, val h: String)
    data class Envelope(val kind: String, val name: String, val size: Long, val updatedAt: Long)
    data class RemotePdf(
        val id: String, val name: String, val size: Long, val updatedAt: Long,
        val rev: Long, val deleted: Boolean, val device: String, val chunks: Int,
        val updateTime: String?, val ct: String?
    )

    sealed class Op {
        data class Push(val id: String, val fields: Map<String, Any?>, val chunks: List<Chunk>, val staleFrom: Int, val staleTo: Int) : Op()
        data class Pull(val id: String, val name: String, val updatedAt: Long, val chunks: Int) : Op()
        data class RemoveLocal(val id: String) : Op()
    }

    fun syncId(code: String): String = CloudNotes.syncId(code)
    fun path(code: String): String = "treeaiNotes/${syncId(code)}/files"
    fun chunkPath(code: String): String = "treeaiNotes/${syncId(code)}/filechunks"
    fun chunkDocId(id: String, index: Int): String = "$id~c$index"

    /** A desktop idFor megfelelője: a fájl abszolút útvonalának SHA-1 hash-e. */
    fun idFor(file: File): String = "pdf_" + hex(MessageDigest.getInstance("SHA-1").digest(file.absoluteFile.path.toByteArray())).take(16)

    /** A nyers fájlt pontosan 360000 bájtos darabokra bontja, base64 kódolással. */
    fun splitBytes(bytes: ByteArray, size: Int = CHUNK_BYTES): List<String> {
        require(size > 0) { "A darabméret pozitív legyen." }
        if (bytes.isEmpty()) return listOf("")
        val out = ArrayList<String>()
        var at = 0
        while (at < bytes.size) {
            out += Base64.getEncoder().encodeToString(bytes.copyOfRange(at, minOf(at + size, bytes.size)))
            at += size
        }
        return out
    }

    fun joinBytes(parts: List<Pair<Int, String>>, count: Int): ByteArray {
        val sorted = parts.sortedBy { it.first }
        require(sorted.size == count && sorted.withIndex().all { it.value.first == it.index }) { "A PDF darabjai hiányosak." }
        return sorted.flatMap { Base64.getDecoder().decode(it.second).asIterable() }.toByteArray()
    }

    fun hashCt(ct: String): String = hex(MessageDigest.getInstance("SHA-256").digest(ct.toByteArray())).take(24)

    /** A desktop által használt determinisztikus darab-IV. */
    fun chunkIv(syncId: String, seq: Int, b64: String): ByteArray =
        MessageDigest.getInstance("SHA-256").digest("$syncId|c|$seq|$b64".toByteArray()).copyOf(12)

    fun key(code: String): ByteArray = CloudNotes.key(code)

    fun encryptMeta(code: String, syncId: String, name: String, size: Long, updatedAt: Long): String {
        val plain = buildJsonObject {
            put("kind", "pdf"); put("name", name); put("size", size); put("updatedAt", updatedAt)
        }.toString()
        return RelayCrypto.seal(plain, keyFor(code, syncId))
    }

    fun decryptMeta(code: String, syncId: String, ct: String): Envelope {
        val o = hu.treeai.android.core.AppJson.parseToJsonElement(RelayCrypto.open(ct, keyFor(code, syncId))).jsonObject
        return Envelope(o["kind"]?.jsonPrimitive?.contentOrNull ?: "", o["name"]?.jsonPrimitive?.contentOrNull ?: "dokumentum.pdf", o["size"]?.jsonPrimitive?.longOrNull ?: 0L, o["updatedAt"]?.jsonPrimitive?.longOrNull ?: 0L)
    }

    fun encryptChunk(code: String, syncId: String, seq: Int, b64: String): String {
        val plain = buildJsonObject { put("seq", seq); put("data", b64) }.toString()
        return RelayCrypto.seal(plain, keyFor(code, syncId), chunkIv(syncId, seq, b64))
    }

    fun decryptChunk(code: String, syncId: String, ct: String): Pair<Int, String> {
        val o = hu.treeai.android.core.AppJson.parseToJsonElement(RelayCrypto.open(ct, keyFor(code, syncId))).jsonObject
        return (o["seq"]?.jsonPrimitive?.intOrNull ?: 0) to (o["data"]?.jsonPrimitive?.contentOrNull ?: throw IllegalArgumentException("Érvénytelen PDF-darab."))
    }

    fun chunks(code: String, syncId: String, bytes: ByteArray): List<Chunk> = splitBytes(bytes).mapIndexed { i, b64 ->
        val ct = encryptChunk(code, syncId, i, b64); Chunk(i, ct, hashCt(ct))
    }

    /** Tiszta műveletterv: csak a hash-ben vagy ct-ben eltérő darab kerül feltöltésre. */
    fun plan(file: PdfFile, code: String, remote: RemotePdf? = null, remoteChunks: Map<Int, Chunk> = emptyMap()): Op {
        val sync = syncId(code)
        val local = chunks(code, sync, file.file.readBytes())
        require(local.size <= MAX_CHUNKS) { "A PDF túl nagy a felhőszinkronhoz." }
        val upload = local.filter { old -> remoteChunks[old.seq]?.let { it.h == old.h && it.ct == old.ct } != true }
        val at = maxOf(file.updatedAt, file.file.lastModified())
        val fields = mapOf(
            "id" to file.id, "updatedAt" to at, "rev" to ((remote?.rev ?: 0L) + 1L), "deleted" to false,
            "device" to DEVICE, "encVersion" to ENC_VERSION, "kind" to "pdf", "chunked" to true,
            "chunks" to local.size.toLong(), "size" to file.file.length(),
            "ct" to encryptMeta(code, sync, file.name, file.file.length(), at)
        )
        return Op.Push(file.id, fields, upload, local.size, remote?.chunks ?: 0)
    }

    /** Törölt PDF Firestore-borítéke; a darabok törlése külön művelet. */
    fun tombstoneFields(code: String, id: String, updatedAt: Long, rev: Long): Map<String, Any?> = mapOf(
        "id" to id, "updatedAt" to updatedAt, "rev" to rev, "deleted" to true, "device" to DEVICE,
        "encVersion" to ENC_VERSION, "kind" to "pdf", "chunked" to false, "chunks" to 0L, "size" to 0L,
        "ct" to encryptMeta(code, syncId(code), "", 0L, updatedAt)
    )

    /** Közvetlen feltöltés; hibát Result.error szövegként ad vissza. */
    fun pushPdf(file: PdfFile, fs: FirestoreClient = FirestoreClient()): Result = runCatching {
        val code = Db.settings.value.syncCode.trim(); require(code.isNotBlank()) { "Nincs megadva szinkronkód." }
        val p = path(code); val cp = chunkPath(code); val remote = fs.listPath(p, pageSize = PAGE_SIZE, maxPages = MAX_PAGES).firstOrNull { (it.str("id") ?: it.id) == file.id }?.toRemote(code)
        val oldChunks = if (remote?.chunks ?: 0 > 0) fs.listPath(cp, pageSize = PAGE_SIZE, maxPages = MAX_PAGES).filter { it.str("parent") == file.id }.associate { (it.long("seq") ?: 0L).toInt() to Chunk((it.long("seq") ?: 0L).toInt(), it.str("ct") ?: "", it.str("h") ?: "") } else emptyMap()
        val op = plan(file, code, remote, oldChunks) as Op.Push
        for (c in op.chunks) fs.setPath(cp, chunkDocId(file.id, c.seq), mapOf("id" to chunkDocId(file.id, c.seq), "parent" to file.id, "seq" to c.seq.toLong(), "encVersion" to ENC_VERSION, "updatedAt" to op.fields["updatedAt"], "h" to c.h, "ct" to c.ct))
        for (i in op.staleFrom until op.staleTo) runCatching { fs.deletePath(cp, chunkDocId(file.id, i)) }
        fs.setPath(p, file.id, op.fields, remote?.updateTime?.let { mapOf("updateTime" to it) })
        Result(pushed = 1, uploaded = op.chunks.size)
    }.getOrElse { Result(error = it.message ?: "A PDF feltöltése nem sikerült.") }

    fun pushPdf(file: File, fs: FirestoreClient = FirestoreClient()): Result =
        pushPdf(PdfFile(idFor(file), file), fs)

    fun pullPdf(id: String, target: File, fs: FirestoreClient = FirestoreClient()): Result = runCatching {
        val code = Db.settings.value.syncCode.trim(); require(code.isNotBlank()) { "Nincs megadva szinkronkód." }
        val doc = fs.listPath(path(code), pageSize = PAGE_SIZE, maxPages = MAX_PAGES).firstOrNull { (it.str("id") ?: it.id) == id } ?: return Result(error = "Nincs ilyen távoli PDF.")
        val r = doc.toRemote(code); require(!r.deleted && r.chunks > 0) { "A távoli PDF törölve van vagy hiányos." }
        val parts = fs.listPath(chunkPath(code), pageSize = PAGE_SIZE, maxPages = MAX_PAGES).filter { it.str("parent") == id }.map { (it.long("seq") ?: 0L).toInt() to (it.str("ct") ?: "") }
        val bytes = joinBytes(parts, r.chunks)
        val tmp = File(target.parentFile ?: File("."), target.name + ".part"); tmp.writeBytes(bytes); check(tmp.renameTo(target) || target.writeBytes(bytes).let { true })
        Result(pulled = 1)
    }.getOrElse { Result(error = it.message ?: "A PDF letöltése nem sikerült.") }

    /** Azonnali törlésjelző (a desktop protokoll szerint tombstone dokumentum). */
    fun deletePdf(id: String, fs: FirestoreClient = FirestoreClient()): Result = runCatching {
        val code = Db.settings.value.syncCode.trim(); require(code.isNotBlank()) { "Nincs megadva szinkronkód." }
        val p = path(code); val old = fs.listPath(p, pageSize = PAGE_SIZE, maxPages = MAX_PAGES).firstOrNull { (it.str("id") ?: it.id) == id }
        val at = System.currentTimeMillis(); val rev = (old?.long("rev") ?: 0L) + 1L
        fs.setPath(p, id, tombstoneFields(code, id, at, rev), old?.updateTime?.let { mapOf("updateTime" to it) })
        for (i in 0 until (old?.long("chunks") ?: 0L).toInt()) runCatching { fs.deletePath(chunkPath(code), chunkDocId(id, i)) }
        Result(pushed = 1)
    }.getOrElse { Result(error = it.message ?: "A PDF törlése nem sikerült.") }

    /** Több helyi PDF feltöltése; a hívó adja át az Android által kezelt PDF-listát. */
    fun syncPdfs(files: List<PdfFile>, fs: FirestoreClient = FirestoreClient()): Result {
        var out = Result(); for (f in files) { val r = pushPdf(f, fs); out = out.copy(pushed = out.pushed + r.pushed, uploaded = out.uploaded + r.uploaded, error = out.error.ifBlank { r.error }) }
        return out
    }

    fun syncPdfs(fs: FirestoreClient = FirestoreClient()): Result = syncPdfs(emptyList(), fs)

    /* ------------------- 1.0.22: a laptop PDF-jeinek letöltése a telefonra ------------------- */
    /** A felhőből letöltött PDF-ek helye – külön mappa, hogy az app saját feltöltője (opened/pdf) ne töltse fel újra új azonosítóval. */
    data class Pulled(val id: String, val name: String, val path: String, val updatedAt: Long, val size: Long, val rev: Long = 1L)

    fun pulledDir(): File = File(Db.appContext.filesDir, "pdf-sync").apply { if (!exists()) mkdirs() }
    fun pulledIndexFile(): File = File(pulledDir(), "index.json")

    fun pulledList(): List<Pulled> = runCatching {
        val f = pulledIndexFile(); if (!f.exists()) return emptyList()
        val arr = hu.treeai.android.core.AppJson.parseToJsonElement(f.readText()).jsonArray
        arr.mapNotNull { e ->
            val o = e.jsonObject
            val id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val path = o["path"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            if (!File(path).exists()) return@mapNotNull null
            Pulled(id, o["name"]?.jsonPrimitive?.contentOrNull ?: File(path).name, path, o["updatedAt"]?.jsonPrimitive?.longOrNull ?: 0L, o["size"]?.jsonPrimitive?.longOrNull ?: 0L, o["rev"]?.jsonPrimitive?.longOrNull ?: 1L)
        }
    }.getOrDefault(emptyList())

    private fun savePulled(list: List<Pulled>) {
        val arr = buildJsonArray { for (p in list) add(buildJsonObject {
            put("id", p.id); put("name", p.name); put("path", p.path); put("updatedAt", p.updatedAt); put("size", p.size); put("rev", p.rev)
        }) }
        val f = pulledIndexFile(); val tmp = File(f.parentFile, f.name + ".tmp"); tmp.writeText(arr.toString())
        if (!tmp.renameTo(f)) { f.writeText(arr.toString()); tmp.delete() }
    }

    /** Biztonságos fájlnév a letöltött PDF-nek (a mappából nem lehet kiszökni, az azonosító rövid előtagja biztosítja az egyediséget). */
    fun pulledFileName(id: String, name: String): String {
        val base = (name.ifBlank { "dokumentum.pdf" }).substringAfterLast('/').substringAfterLast('\\')
        val clean = base.map { c -> if (c.isLetterOrDigit() || c == '.' || c == '-' || c == '_' || c == ' ') c else '_' }.joinToString("").trim().trim('.')
        val safe = if (clean.isEmpty()) "dokumentum.pdf" else clean
        val ext = if (safe.endsWith(".pdf", true)) "" else ".pdf"
        val tag = id.removePrefix("pdf_").take(6)
        return "${tag}-$safe$ext".take(120)
    }

    fun deletePulled(id: String): Boolean {
        val list = pulledList().toMutableList()
        val p = list.firstOrNull { it.id == id } ?: return false
        runCatching { File(p.path).delete() }
        list.removeAll { it.id == id }
        runCatching { savePulled(list) }
        return true
    }

    /**
     * A felhőben lévő, a telefonon még nem szereplő (vagy frissebb) PDF-ek letöltése a pdf-sync mappába.
     * Egyszerre legfeljebb [max] fájl (alapból 8), egyenként legfeljebb 40 MB; darabonként, titkosítva.
     */
    fun pullNew(fs: FirestoreClient = FirestoreClient(), max: Int = 8, localIds: Set<String> = emptySet()): Result {
        var pulled = 0; var err = ""
        runCatching {
            val code = Db.settings.value.syncCode.trim(); if (code.isBlank()) return Result()
            val docs = fs.listPath(path(code), pageSize = PAGE_SIZE, maxPages = MAX_PAGES)
            val index = pulledList().toMutableList()
            val chunkDocs = fs.listPath(chunkPath(code), pageSize = PAGE_SIZE, maxPages = MAX_PAGES)
            for (d in docs) {
                if (pulled >= max) break
                val r = runCatching { d.toRemote(code) }.getOrNull() ?: continue
                if (r.deleted || r.chunks <= 0 || r.chunks > MAX_CHUNKS) continue
                if (r.size > 40L * 1024 * 1024) continue
                if (r.id in localIds) continue
                val old = index.firstOrNull { it.id == r.id }
                if (old != null && old.updatedAt >= r.updatedAt) continue
                val parts = chunkDocs.filter { it.str("parent") == r.id }.map { (it.long("seq") ?: 0L).toInt() to (it.str("ct") ?: "") }
                val bytes = runCatching { joinBytes(parts, r.chunks) }.getOrNull() ?: continue
                if (bytes.size < 8 || !String(bytes, 0, 5, Charsets.ISO_8859_1).startsWith("%PDF")) continue
                val target = File(pulledDir(), pulledFileName(r.id, r.name))
                val tmp = File(target.parentFile, target.name + ".part")
                tmp.writeBytes(bytes)
                if (!tmp.renameTo(target)) { target.writeBytes(bytes); tmp.delete() }
                index.removeAll { it.id == r.id }
                index.add(Pulled(r.id, r.name, target.absolutePath, r.updatedAt, bytes.size.toLong(), r.rev))
                savePulled(index)
                pulled++
            }
        }.onFailure { err = it.message ?: "A PDF-ek letöltése nem sikerült." }
        return Result(pulled = pulled, error = err)
    }

    /** Egy lépésben: a helyi PDF-ek feltöltése (csak a változott darabok) és az új távoli PDF-ek letöltése. */
    fun syncAll(files: List<PdfFile>, fs: FirestoreClient = FirestoreClient()): Result {
        val a = syncPdfs(files, fs)
        val b = pullNew(fs, localIds = files.map { it.id }.toSet())
        return Result(pushed = a.pushed, pulled = b.pulled, uploaded = a.uploaded, error = a.error.ifBlank { b.error })
    }

    private fun keyFor(code: String, syncId: String): ByteArray = CloudNotes.key(code)
    private fun FsDoc.toRemote(code: String): RemotePdf {
        val id = str("id") ?: this.id; val ct = str("ct")
        val meta = if (!ct.isNullOrBlank()) decryptMeta(code, syncId(code), ct) else Envelope("pdf", "dokumentum.pdf", long("size") ?: 0L, long("updatedAt") ?: 0L)
        return RemotePdf(id, meta.name, meta.size, long("updatedAt") ?: meta.updatedAt, long("rev") ?: 1L, bool("deleted") == true, str("device") ?: "", (long("chunks") ?: 0L).toInt(), updateTime, ct)
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }
}
