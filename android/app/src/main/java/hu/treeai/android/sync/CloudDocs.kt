package hu.treeai.android.sync

import hu.treeai.android.data.Db
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.studio.StudioDocs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.util.Base64

/**
 * TreeAI 0.4.2 / Android 1.0.11 – TreeDocs / TreeSlides titkosított felhőszinkron.
 *
 * Ugyanaz az útvonal és formátum, mint a laptopon (src/main/docs-sync.js):
 *   treeaiNotes/{syncId}/docs/{dokumentum-id}
 * A tartalom a teljes natív csomag (a .treedocs / .treeslides ZIP base64-ben), a szinkronkódból
 * származtatott kulccsal titkosítva (ugyanaz a kulcs és boríték, mint a jegyzeteknél):
 *   plaintext = { kind, title, updatedAt, zip }
 * A Firestore dokumentum csak boríték: { id, updatedAt, rev, deleted, device, encVersion, kind, ct }.
 * A Firestore egy dokumentuma legfeljebb 1 MiB; a titkosított tartalom ezért legfeljebb
 * MAX_CT_CHARS karakter lehet – az ennél nagyobb (sok képes) dokumentumot a szinkron kihagyja.
 */
object CloudDocs {
    const val ENC_VERSION = 1L
    const val MAX_CT_CHARS = 780000
    // 0.4.2: a képet is tartalmazó nagy dokumentumok nem férnek el egyetlen Firestore dokumentumban (1 MiB),
    // ezért a titkosított tartalmat darabokra bontjuk (ugyanaz a formátum, mint a laptopon, docs-sync.js):
    //   treeaiNotes/{syncId}/docs/{id}            – boríték: { …, chunked: true, chunks: N, size, ct: "" }
    //   treeaiNotes/{syncId}/docchunks/{id}~c{i}  – i. darab: { id, parent, seq, encVersion, updatedAt, ct }
    // A kicsi dokumentumok és a törlés-jelölők változatlanul egyetlen dokumentumban mennek fel.
    const val CHUNK_CHARS = 700000
    const val MAX_TOTAL_CHARS = CHUNK_CHARS * 14
    const val DEVICE = "android"

    data class Result(val pushed: Int = 0, val pulled: Int = 0, val removed: Int = 0, val skipped: Int = 0, val error: String = "", val conflicts: Int = 0)

    data class RemoteDoc(
        val id: String, val kind: String, val title: String, val updatedAt: Long,
        val deleted: Boolean, val device: String, val zipBase64: String, val chunkCount: Int = 0
    )

    fun path(syncCode: String): String = "treeaiNotes/${CloudNotes.syncId(syncCode)}/docs"
    fun chunkPath(syncCode: String): String = "treeaiNotes/${CloudNotes.syncId(syncCode)}/docchunks"
    fun chunkDocId(id: String, index: Int): String = "$id~c$index"

    /** A titkosított tartalom feldarabolása a Firestore darab-méretére (tiszta függvény, tesztelhető). */
    fun splitChunks(ct: String, size: Int = CHUNK_CHARS): List<String> {
        if (ct.isEmpty()) return emptyList()
        val out = ArrayList<String>()
        var i = 0
        while (i < ct.length) { out.add(ct.substring(i, minOf(ct.length, i + size))); i += size }
        return out
    }

    /** A darabok összefűzése sorrendben; hiányos vagy hibás sorszámú daraboknál kivétel. */
    fun joinChunks(count: Int, parts: List<Pair<Int, String>>): String {
        val sorted = parts.sortedBy { it.first }
        if (sorted.size != count || sorted.withIndex().any { (i, p) -> p.first != i || p.second.isEmpty() })
            throw IllegalArgumentException("a darabok hiányosak (${sorted.size}/$count)")
        return sorted.joinToString("") { it.second }
    }

    fun encrypt(syncCode: String, kind: String, title: String, updatedAt: Long, zipBase64: String): String =
        StudioDocs.sealEnvelope(syncCode, kind, title, updatedAt, zipBase64)

    fun decrypt(syncCode: String, ct: String): Triple<String, String, String> = StudioDocs.openEnvelope(syncCode, ct)

    /**
     * Helyi és távoli állapot összevetése (tiszta függvény, tesztelhető).
     * Szabályok (ugyanazok, mint a laptopon):
     *   - a frissebb updatedAt nyer; azonos időnél a törlés nyer;
     *   - azonos időnél, élő/élő esetben a laptop (desktop) tartalma nyer, ha eltér;
     *   - a törlés-jelölő a távoli törlést írja felül, ha frissebb, különben eldobjuk.
     */
    /** 0.6.1: a szinkron alapvonala – az utolsó szinkronizált változat ideje és a csomag sha1-je (id → Base). */
    data class Base(val at: Long, val h: String)

    sealed class Op {
        data class Push(val id: String, val kind: String, val title: String, val updatedAt: Long, val deleted: Boolean, val zipBase64: String) : Op()
        data class DropTombstone(val id: String) : Op()
        data class RemoveLocal(val id: String, val kind: String) : Op()
        data class ApplyRemote(val id: String, val kind: String, val zipBase64: String, val updatedAt: Long) : Op()
        /** 0.6.1: TreeDocs ütközés – a helyi változat „(ütközés – másik eszköz)” néven új dokumentumként megmarad. */
        data class ConflictCopy(val id: String, val kind: String, val title: String) : Op()
    }

    fun sha1(bytes: ByteArray?): String = MessageDigest.getInstance("SHA-1").digest(bytes ?: ByteArray(0)).joinToString("") { "%02x".format(it) }

    /**
     * Helyi és távoli állapot összevetése (tiszta függvény, tesztelhető).
     * Szabályok (ugyanazok, mint a laptopon):
     *   - a frissebb updatedAt nyer; azonos időnél a törlés nyer;
     *   - azonos időnél, élő/élő esetben a laptop (desktop) tartalma nyer, ha eltér;
     *   - a törlés-jelölő a távoli törlést írja felül, ha frissebb, különben eldobjuk;
     *   - 0.6.1: a TreeDocs (kind "docs") háromutas összevetést használ az alapvonallal (base). Ha mindkét eszköz
     *     módosított ugyanazon a dokumentumon, MINDKÉT változat megmarad: a távoli lesz az eredeti (ApplyRemote),
     *     a helyi „(ütközés – másik eszköz)” néven új dokumentumként kerül fel (ConflictCopy). A TreeSlides-nál és
     *     alapvonal nélkül (pl. az első szinkronnál) marad a „legfrissebb nyer” szabály.
     */
    fun plan(
        locals: List<StudioDocs.StudioItem>, tombstones: Map<String, Pair<String, Long>>, remote: Map<String, RemoteDoc>,
        localZip: (String, String) -> ByteArray?, base: Map<String, Base> = emptyMap()
    ): List<Op> {
        val ops = ArrayList<Op>()
        fun hashOf(b: ByteArray?): String = sha1(b)
        fun remoteHash(r: RemoteDoc): String = hashOf(runCatching { Base64.getDecoder().decode(r.zipBase64) }.getOrNull())
        fun b64(b: ByteArray): String = Base64.getEncoder().encodeToString(b)
        // 1) törlés-jelölők
        for ((id, t) in tombstones) {
            val kind = t.first; val at = t.second; val r = remote[id]
            if (r == null || r.updatedAt > at || (r.deleted && r.updatedAt >= at)) { ops.add(Op.DropTombstone(id)); continue }
            ops.add(Op.Push(id, kind, "", at, true, "")); ops.add(Op.DropTombstone(id))
        }
        // 2) helyi elemek
        for (l in locals) {
            val r = remote[l.id]
            if (r != null) {
                val b = base[l.id]?.takeIf { it.h.isNotEmpty() }
                if (r.deleted) {
                    if (b != null) {
                        val zip = localZip(l.kind, l.id)
                        if (hashOf(zip) == b.h) { ops.add(Op.RemoveLocal(l.id, l.kind)); continue }   // a helyi változat nem módosult: a törlés érvényes
                        // a helyi változat módosult, miután a másik eszköz törölte: az eredeti törlődik, a helyi változat ütközési másolatként megmarad
                        ops.add(Op.ConflictCopy(l.id, l.kind, l.title)); ops.add(Op.RemoveLocal(l.id, l.kind)); continue
                    }
                    if (l.updatedAt > r.updatedAt) {
                        val zip = localZip(l.kind, l.id)
                        if (zip != null) ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, b64(zip)))
                    } else ops.add(Op.RemoveLocal(l.id, l.kind))
                    continue
                }
                val rh = remoteHash(r)
                val lz = localZip(l.kind, l.id)
                val lh = hashOf(lz)
                if (lh == rh) continue                                                             // mindkét oldalon ugyanaz a tartalom
                if (b != null && l.kind != StudioDocs.SLIDES) {
                    val localChanged = lh != b.h; val remoteChanged = rh != b.h
                    if (!localChanged && remoteChanged) { ops.add(Op.ApplyRemote(l.id, r.kind, r.zipBase64, r.updatedAt)); continue }
                    if (localChanged && !remoteChanged) { if (lz != null) ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, b64(lz))); continue }
                    if (localChanged && remoteChanged) {
                        // valódi ütközés: a távoli változat lesz az eredeti, a helyi ütközési másolatként marad meg
                        ops.add(Op.ConflictCopy(l.id, l.kind, l.title)); ops.add(Op.ApplyRemote(l.id, r.kind, r.zipBase64, r.updatedAt)); continue
                    }
                }
                if (l.updatedAt > r.updatedAt) { if (lz != null) ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, b64(lz))); continue }
                if (r.updatedAt > l.updatedAt) { ops.add(Op.ApplyRemote(l.id, r.kind, r.zipBase64, r.updatedAt)); continue }
                // azonos idő: ha a tartalom eltér, a laptop nyer; ha a távoli is androidé, nincs teendő
                val theirs = runCatching { Base64.getDecoder().decode(r.zipBase64) }.getOrNull()
                if (lz != null && theirs != null && !lz.contentEquals(theirs) && r.device != DEVICE) {
                    ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, b64(lz)))
                }
                continue
            }
            val zip = localZip(l.kind, l.id)
            if (zip != null) ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, b64(zip)))
        }
        // 3) csak távoli elemek
        val localIds = locals.map { it.id }.toSet()
        for ((id, r) in remote) {
            if (id in localIds || r.deleted) continue
            ops.add(Op.ApplyRemote(id, r.kind, r.zipBase64, r.updatedAt))
        }
        return ops
    }

    /* ------------------------- az alapvonal tárolása (0.6.1) ------------------------- */
    fun baseFile(): java.io.File = java.io.File(StudioDocs.root(), "docs-sync-base.json")
    fun loadBase(): MutableMap<String, Base> {
        val out = HashMap<String, Base>()
        val f = baseFile(); if (!f.exists()) return out
        val o = runCatching { Json.parseToJsonElement(f.readText()).jsonObject }.getOrNull() ?: return out
        for ((k, v) in o) {
            val vo = v as? JsonObject ?: continue
            out[k] = Base(vo["at"]?.jsonPrimitive?.longOrNull ?: 0L, vo["h"]?.jsonPrimitive?.contentOrNull ?: "")
        }
        return out
    }
    fun saveBase(b: Map<String, Base>) {
        runCatching {
            val o = buildJsonObject { for ((k, v) in b) put(k, buildJsonObject { put("at", v.at); put("h", v.h) }) }
            val f = baseFile(); val tmp = java.io.File(f.parentFile, f.name + ".tmp")
            tmp.writeText(o.toString())
            if (!tmp.renameTo(f)) { f.writeText(o.toString()); tmp.delete() }
        }
    }

    private enum class PushResult { OK, SKIPPED }

    /** Egy boríték feltöltése a darabjaival együtt, és a felesleges régi darabok törlése. */
    private fun pushEnvelope(
        fs: FirestoreClient, p: String, cp: String, code: String, device: String,
        id: String, kind: String, title: String, updatedAt: Long, deleted: Boolean, zipBase64: String, oldN: Int
    ): PushResult {
        val ct = encrypt(code, kind, title, updatedAt, zipBase64)
        if (!deleted && ct.length > MAX_CT_CHARS) {
            if (ct.length > MAX_TOTAL_CHARS) return PushResult.SKIPPED
            val parts = splitChunks(ct)
            fs.setPath(p, id, mapOf(
                "id" to id, "updatedAt" to updatedAt, "rev" to 1L, "deleted" to deleted, "device" to device,
                "encVersion" to ENC_VERSION, "kind" to kind, "ct" to "", "chunked" to true,
                "chunks" to parts.size.toLong(), "size" to ct.length.toLong()
            ))
            for ((i, part) in parts.withIndex()) {
                fs.setPath(cp, chunkDocId(id, i), mapOf(
                    "id" to chunkDocId(id, i), "parent" to id, "seq" to i.toLong(),
                    "encVersion" to ENC_VERSION, "updatedAt" to updatedAt, "ct" to part
                ))
            }
            for (i in parts.size until oldN) runCatching { fs.deletePath(cp, chunkDocId(id, i)) }
        } else {
            fs.setPath(p, id, mapOf(
                "id" to id, "updatedAt" to updatedAt, "rev" to 1L, "deleted" to deleted, "device" to device,
                "encVersion" to ENC_VERSION, "kind" to kind, "ct" to ct
            ))
            // ha korábban darabolt volt, a felesleges darabok törlése
            for (i in 0 until oldN) runCatching { fs.deletePath(cp, chunkDocId(id, i)) }
        }
        return PushResult.OK
    }

    fun sync(fs: FirestoreClient = FirestoreClient(), device: String = DEVICE): Result {
        val s = Db.settings.value
        if (!s.syncEnabled) return Result(error = "A felhőszinkron nincs bekapcsolva.")
        val code = s.syncCode.trim()
        if (code.isBlank()) return Result(error = "Nincs megadva szinkronkód.")
        return try {
            val p = path(code)
            val cp = chunkPath(code)
            val remote = HashMap<String, RemoteDoc>()
            val docs = fs.listPath(p, pageSize = 100, maxPages = 10)
            // 0.4.2: ha van darabolt (nagy) távoli dokumentum, a darabjait is letöltjük.
            val chunkMap = HashMap<String, ArrayList<Pair<Int, String>>>()
            if (docs.any { it.bool("chunked") == true }) {
                for (c in fs.listPath(cp, pageSize = 100, maxPages = 10)) {
                    val parent = c.str("parent") ?: continue
                    chunkMap.getOrPut(parent) { ArrayList() }.add(((c.long("seq") ?: 0L).toInt()) to (c.str("ct") ?: ""))
                }
            }
            // Minden távoli tartalmat előbb dekódolunk; hiba esetén nincs helyi változás.
            for (d in docs) {
                val id = d.str("id") ?: d.id
                if (d.long("encVersion") != ENC_VERSION) throw IllegalArgumentException("Ismeretlen dokumentum-titkosítási verzió ($id).")
                val chunkCount = if (d.bool("chunked") == true) (d.long("chunks") ?: 0L).toInt() else 0
                val ct = if (chunkCount > 0) {
                    try { joinChunks(chunkCount, chunkMap[id] ?: emptyList()) }
                    catch (e: Exception) { throw IllegalArgumentException("A(z) $id dokumentum darabjai hiányosak.") }
                } else (d.str("ct") ?: "").ifEmpty { throw IllegalArgumentException("Hiányzó titkosított dokumentum: $id") }
                val (kind, title, zip) = try { decrypt(code, ct) } catch (e: Exception) { throw IllegalArgumentException("A(z) $id dokumentum nem fejthető vissza ezzel a szinkronkóddal.") }
                remote[id] = RemoteDoc(id, kind, title, d.long("updatedAt") ?: 0L, d.bool("deleted") == true, d.str("device") ?: "", zip, chunkCount)
            }
            val (locals, tombs) = StudioDocs.syncItems()
            val base = loadBase()
            val ops = plan(locals, tombs, remote, { kind, id -> StudioDocs.rawZip(kind, id) }, base)
            var pushed = 0; var pulled = 0; var removed = 0; var skipped = 0; var conflicts = 0
            val nextBase = base.toMutableMap()
            for (op in ops) {
                when (op) {
                    is Op.Push -> {
                        val oldN = remote[op.id]?.chunkCount ?: 0
                        val r = pushEnvelope(fs, p, cp, code, device, op.id, op.kind, op.title, op.updatedAt, op.deleted, op.zipBase64, oldN)
                        if (r == PushResult.SKIPPED) { skipped++; continue }
                        pushed++
                        if (op.deleted) nextBase.remove(op.id)
                        else nextBase[op.id] = Base(op.updatedAt, sha1(runCatching { Base64.getDecoder().decode(op.zipBase64) }.getOrNull()))
                    }
                    is Op.DropTombstone -> StudioDocs.dropTombstone(op.id)
                    is Op.RemoveLocal -> { StudioDocs.remove(op.kind, op.id, tombstone = false); removed++; nextBase.remove(op.id) }
                    is Op.ConflictCopy -> {
                        // 0.6.1: a helyi változat megőrzése új dokumentumként, majd feltöltése a felhőbe
                        val copy = StudioDocs.saveConflictCopy(op.kind, op.id)
                        if (copy != null) {
                            val zip = StudioDocs.rawZip(op.kind, copy.id)
                            val zip64 = Base64.getEncoder().encodeToString(zip ?: ByteArray(0))
                            val r = pushEnvelope(fs, p, cp, code, device, copy.id, op.kind, copy.title, copy.updatedAt, false, zip64, 0)
                            if (r == PushResult.SKIPPED) skipped++
                            else { pushed++; conflicts++; nextBase[copy.id] = Base(copy.updatedAt, sha1(zip)) }
                        }
                    }
                    is Op.ApplyRemote -> {
                        if (StudioDocs.applyRemote(op.kind, op.id, op.zipBase64, op.updatedAt)) {
                            pulled++
                            nextBase[op.id] = Base(op.updatedAt, sha1(runCatching { Base64.getDecoder().decode(op.zipBase64) }.getOrNull()))
                        }
                    }
                }
            }
            saveBase(nextBase)
            Result(pushed, pulled, removed, skipped, conflicts = conflicts)
        } catch (e: Exception) {
            Result(error = e.message ?: e.javaClass.simpleName)
        }
    }
}
