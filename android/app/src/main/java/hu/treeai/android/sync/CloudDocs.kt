package hu.treeai.android.sync

import hu.treeai.android.data.Db
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.studio.StudioDocs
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

    data class Result(val pushed: Int = 0, val pulled: Int = 0, val removed: Int = 0, val skipped: Int = 0, val error: String = "")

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
    sealed class Op {
        data class Push(val id: String, val kind: String, val title: String, val updatedAt: Long, val deleted: Boolean, val zipBase64: String) : Op()
        data class DropTombstone(val id: String) : Op()
        data class RemoveLocal(val id: String, val kind: String) : Op()
        data class ApplyRemote(val id: String, val kind: String, val zipBase64: String, val updatedAt: Long) : Op()
    }

    fun plan(
        locals: List<StudioDocs.StudioItem>, tombstones: Map<String, Pair<String, Long>>, remote: Map<String, RemoteDoc>,
        localZip: (String, String) -> ByteArray?
    ): List<Op> {
        val ops = ArrayList<Op>()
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
                if (r.deleted) {
                    if (l.updatedAt > r.updatedAt) {
                        val zip = localZip(l.kind, l.id)
                        if (zip != null) ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, Base64.getEncoder().encodeToString(zip)))
                    } else ops.add(Op.RemoveLocal(l.id, l.kind))
                    continue
                }
                if (l.updatedAt > r.updatedAt) {
                    val zip = localZip(l.kind, l.id)
                    if (zip != null) ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, Base64.getEncoder().encodeToString(zip)))
                    continue
                }
                if (r.updatedAt > l.updatedAt) { ops.add(Op.ApplyRemote(l.id, r.kind, r.zipBase64, r.updatedAt)); continue }
                // azonos idő: ha a tartalom eltér, a laptop nyer; ha a távoli is androidé, nincs teendő
                val mine = localZip(l.kind, l.id)
                val theirs = runCatching { Base64.getDecoder().decode(r.zipBase64) }.getOrNull()
                if (mine != null && theirs != null && !mine.contentEquals(theirs) && r.device != DEVICE) {
                    ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, Base64.getEncoder().encodeToString(mine)))
                }
                continue
            }
            val zip = localZip(l.kind, l.id)
            if (zip != null) ops.add(Op.Push(l.id, l.kind, l.title, l.updatedAt, false, Base64.getEncoder().encodeToString(zip)))
        }
        // 3) csak távoli elemek
        val localIds = locals.map { it.id }.toSet()
        for ((id, r) in remote) {
            if (id in localIds || r.deleted) continue
            ops.add(Op.ApplyRemote(id, r.kind, r.zipBase64, r.updatedAt))
        }
        return ops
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
            val ops = plan(locals, tombs, remote) { kind, id -> StudioDocs.rawZip(kind, id) }
            var pushed = 0; var pulled = 0; var removed = 0; var skipped = 0
            for (op in ops) {
                when (op) {
                    is Op.Push -> {
                        val ct = encrypt(code, op.kind, op.title, op.updatedAt, op.zipBase64)
                        val oldN = remote[op.id]?.chunkCount ?: 0
                        if (!op.deleted && ct.length > MAX_CT_CHARS) {
                            if (ct.length > MAX_TOTAL_CHARS) { skipped++; continue }
                            val parts = splitChunks(ct)
                            fs.setPath(p, op.id, mapOf(
                                "id" to op.id, "updatedAt" to op.updatedAt, "rev" to 1L, "deleted" to op.deleted, "device" to device,
                                "encVersion" to ENC_VERSION, "kind" to op.kind, "ct" to "", "chunked" to true,
                                "chunks" to parts.size.toLong(), "size" to ct.length.toLong()
                            ))
                            for ((i, part) in parts.withIndex()) {
                                fs.setPath(cp, chunkDocId(op.id, i), mapOf(
                                    "id" to chunkDocId(op.id, i), "parent" to op.id, "seq" to i.toLong(),
                                    "encVersion" to ENC_VERSION, "updatedAt" to op.updatedAt, "ct" to part
                                ))
                            }
                            for (i in parts.size until oldN) runCatching { fs.deletePath(cp, chunkDocId(op.id, i)) }
                        } else {
                            fs.setPath(p, op.id, mapOf(
                                "id" to op.id, "updatedAt" to op.updatedAt, "rev" to 1L, "deleted" to op.deleted, "device" to device,
                                "encVersion" to ENC_VERSION, "kind" to op.kind, "ct" to ct
                            ))
                            // ha korábban darabolt volt, a felesleges darabok törlése
                            for (i in 0 until oldN) runCatching { fs.deletePath(cp, chunkDocId(op.id, i)) }
                        }
                        pushed++
                    }
                    is Op.DropTombstone -> StudioDocs.dropTombstone(op.id)
                    is Op.RemoveLocal -> { StudioDocs.remove(op.kind, op.id, tombstone = false); removed++ }
                    is Op.ApplyRemote -> {
                        if (StudioDocs.applyRemote(op.kind, op.id, op.zipBase64, op.updatedAt)) pulled++
                    }
                }
            }
            Result(pushed, pulled, removed, skipped)
        } catch (e: Exception) {
            Result(error = e.message ?: e.javaClass.simpleName)
        }
    }
}
