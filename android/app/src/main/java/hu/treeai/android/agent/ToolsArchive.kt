package hu.treeai.android.agent

import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.OpenedDoc
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.undo.UndoActions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.io.File

/**
 * Archívum-eszközök (1.0.14): zip, rar, 7z tartalmának listázása, kibontása és szerkesztése
 * közvetlenül az archívumban – a laptopos TreeAI archive.js eszközeinek mintájára.
 * A zip helyben íródik vissza (visszavonható); a rar/7z módosítása ZIP-ként készül el, mert
 * ezekbe a formátumokba a telefonon nem lehet visszaírni.
 */
object ArchiveTools {
    private val EXTS = setOf("zip", "rar", "7z")

    fun definitions(): List<LlmTool> = listOf(
        LlmTool("list_archive", "Kilistázza egy archívum (zip, rar, 7z) tartalmát mappákkal és fájlméretekkel. Ha a path elmarad, a Fájlok panelen megnyitott archívumot listázza.", schema(mapOf(
            "path" to tStr("Az archívum útvonala a munkaterületen (pl. dokumentumok.zip), vagy egy megnyitott archívum neve")
        ), emptyList())),
        LlmTool("extract_archive", "Kibontja az archívumot a munkaterület egy mappájába. Egy kijelölt fájl vagy mappa is kibontható az entry megadásával.", schema(mapOf(
            "path" to tStr("Az archívum útvonala (ha elmarad, a megnyitott archívum)"),
            "dest" to tStr("Célmappa a munkaterületen (alapértelmezés: az archívum neve kiterjesztés nélkül)"),
            "entry" to tStr("Csak ennek a fájlnak vagy mappának a kibontása (opcionális)")
        ), emptyList())),
        LlmTool("edit_in_archive", "Egy szöveges fájl tartalmának lecserélése az archívumon belül. Zip: az archívum helyben frissül; rar/7z: a módosított tartalom új zip fájlként készül el.", schema(mapOf(
            "path" to tStr("Az archívum útvonala (ha elmarad, a megnyitott archívum)"),
            "entry" to tStr("A fájl neve az archívumon belül, pl. README.md vagy web/index.html"),
            "content" to tStr("A fájl új, teljes tartalma")
        ), listOf("entry", "content"))),
        LlmTool("add_to_archive", "Új szöveges fájl hozzáadása az archívumhoz (ha már létezik, felülírja).", schema(mapOf(
            "path" to tStr("Az archívum útvonala (ha elmarad, a megnyitott archívum)"),
            "entry" to tStr("Az új fájl neve az archívumon belül, pl. jegyzetek/lista.txt"),
            "content" to tStr("A fájl tartalma")
        ), listOf("entry", "content"))),
        LlmTool("delete_from_archive", "Fájl vagy mappa törlése az archívumból.", schema(mapOf(
            "path" to tStr("Az archívum útvonala (ha elmarad, a megnyitott archívum)"),
            "entry" to tStr("A törlendő fájl vagy mappa neve az archívumon belül")
        ), listOf("entry")))
    )

    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "list_archive" -> withContext(Dispatchers.IO) { listArchive(args, agentId) }
        "extract_archive" -> withContext(Dispatchers.IO) { extractArchive(args, agentId) }
        "edit_in_archive" -> withContext(Dispatchers.IO) { editEntry(args, agentId, tc, replace = true) }
        "add_to_archive" -> withContext(Dispatchers.IO) { editEntry(args, agentId, tc, replace = false) }
        "delete_from_archive" -> withContext(Dispatchers.IO) { deleteEntry(args, agentId, tc) }
        else -> null
    }

    private class Target(val file: File, val doc: OpenedDoc?, val label: String)

    /** Az archívum megkeresése: path a munkaterületen, megnyitott archívum neve, vagy az aktív megnyitott archívum. */
    private fun resolveTarget(args: JsonObject, agentId: String): Pair<Target?, String?> {
        OpenedFiles.ensureLoaded()
        val p = args.s("path").trim()
        if (p.isNotBlank()) {
            val doc = OpenedFiles.docs.firstOrNull { it.name.equals(p, true) || it.id == p }
            if (doc != null && doc.k == FileOpenSupport.Kind.ARCHIVE) return Target(OpenedFiles.workFile(doc), doc, doc.name) to null
            val f = Db.resolveInWorkspace(agentId, p) ?: return null to "Érvénytelen útvonal: $p"
            if (!f.exists() || !f.isFile) return null to "Nincs ilyen fájl: $p"
            if (f.extension.lowercase() !in EXTS) return null to "A(z) ${f.name} nem archívum (zip, rar, 7z támogatott)."
            return Target(f, null, f.name) to null
        }
        val doc = OpenedFiles.active()?.takeIf { it.k == FileOpenSupport.Kind.ARCHIVE }
            ?: OpenedFiles.docs.firstOrNull { it.k == FileOpenSupport.Kind.ARCHIVE }
            ?: return null to "Nincs megadva archívum (path), és nincs megnyitott archívum a Fájlok panelen."
        return Target(OpenedFiles.workFile(doc), doc, doc.name) to null
    }

    private fun listArchive(args: JsonObject, agentId: String): String {
        val (t, err) = resolveTarget(args, agentId)
        if (t == null) return err ?: "Hiba."
        val entries = runCatching { FileOpenSupport.listArchive(t.file) }.getOrElse { return "Az archívum olvasása nem sikerült: ${it.message}" }
        if (entries.isEmpty()) return "A(z) ${t.label} archívum üres."
        val lines = entries.joinToString("\n") { e -> if (e.dir) "📁 ${e.name}" else "📄 ${e.name} (${FileOpenSupport.humanSize(e.size)})" }
        val files = entries.count { !it.dir }
        val dirs = entries.count { it.dir }
        return "A(z) ${t.label} tartalma ($files fájl, $dirs mappa):\n$lines"
    }

    private fun extractArchive(args: JsonObject, agentId: String): String {
        val (t, err) = resolveTarget(args, agentId)
        if (t == null) return err ?: "Hiba."
        val base = t.label.substringBeforeLast('.', t.label).ifBlank { "kibontva" }
        val destRel = args.s("dest").trim().ifBlank { base }
        val dest = Db.resolveInWorkspace(agentId, destRel) ?: return "Érvénytelen célmappa: $destRel"
        val entry = FileOpenSupport.safeEntryName(args.s("entry").trim()).trim('/')
        val tmp = File(Db.workspaceDir(agentId), ".arc_${newId("t")}").apply { deleteRecursively(); mkdirs() }
        try {
            runCatching { FileOpenSupport.extractArchive(t.file, tmp, null) }.getOrElse { return "A kibontás nem sikerült: ${it.message}" }
            val sources: List<File> = if (entry.isBlank()) listOf(tmp)
            else {
                val exact = File(tmp, entry)
                when {
                    exact.isFile -> listOf(exact)
                    exact.isDirectory -> listOf(exact)
                    else -> tmp.walkTopDown().filter { it.isFile && it.relativeTo(tmp).invariantSeparatorsPath.startsWith("$entry/") }.toList().ifEmpty { return "Nincs ilyen bejegyzés az archívumban: $entry" }
                }
            }
            dest.mkdirs()
            for (s in sources) {
                if (s.isDirectory) {
                    // a mappa tartalma a célmappába kerül (a mappa saját nevével)
                    val target = File(dest, s.name)
                    s.copyRecursively(target, overwrite = true)
                } else {
                    val rel = if (entry.isBlank()) s.relativeTo(tmp).invariantSeparatorsPath else s.name
                    val target = File(dest, rel)
                    target.parentFile?.mkdirs()
                    s.copyTo(target, overwrite = true)
                }
            }
            val files = dest.walkTopDown().filter { it.isFile }.toList()
            val list = files.take(40).joinToString("\n") { "- ${it.relativeTo(dest).invariantSeparatorsPath} (${FileOpenSupport.humanSize(it.length())})" }
            return "Kibontva: ${t.label} → munkaterület/$destRel (${files.size} fájl).\n$list" + if (files.size > 40) "\n… és még ${files.size - 40} fájl." else ""
        } finally {
            runCatching { tmp.deleteRecursively() }
        }
    }

    private fun editEntry(args: JsonObject, agentId: String, tc: ToolCtx, replace: Boolean): String {
        val (t, err) = resolveTarget(args, agentId)
        if (t == null) return err ?: "Hiba."
        val entry = FileOpenSupport.safeEntryName(args.s("entry")).trim('/')
        if (entry.isBlank()) return "Hiányzik a fájl neve (entry)."
        val content = args.s("content")
        val ext = t.file.extension.lowercase()
        val tmp = File(Db.workspaceDir(agentId), ".arc_${newId("t")}").apply { deleteRecursively(); mkdirs() }
        try {
            runCatching { FileOpenSupport.extractArchive(t.file, tmp, null) }.getOrElse { return "Az archívum kibontása nem sikerült: ${it.message}" }
            val f = File(tmp, entry)
            if (replace && (!f.exists() || !f.isFile)) return "Nincs ilyen fájl az archívumban: $entry. Új fájlhoz az add_to_archive eszközt használd."
            if (f.isDirectory) return "A(z) $entry mappa, nem fájl – fájlnevet adj meg."
            val existed = f.exists()
            f.parentFile?.mkdirs()
            f.writeText(content)
            return finishArchive(t, tmp, ext, agentId, tc, "$entry ${if (existed) "felülírva" else "hozzáadva"} (${content.length} karakter)")
        } finally {
            runCatching { tmp.deleteRecursively() }
        }
    }

    private fun deleteEntry(args: JsonObject, agentId: String, tc: ToolCtx): String {
        val (t, err) = resolveTarget(args, agentId)
        if (t == null) return err ?: "Hiba."
        val entry = FileOpenSupport.safeEntryName(args.s("entry")).trim('/')
        if (entry.isBlank()) return "Hiányzik a törlendő fájl vagy mappa neve (entry)."
        val ext = t.file.extension.lowercase()
        val tmp = File(Db.workspaceDir(agentId), ".arc_${newId("t")}").apply { deleteRecursively(); mkdirs() }
        try {
            runCatching { FileOpenSupport.extractArchive(t.file, tmp, null) }.getOrElse { return "Az archívum kibontása nem sikerült: ${it.message}" }
            val f = File(tmp, entry)
            if (!f.exists()) return "Nincs ilyen bejegyzés az archívumban: $entry"
            val wasDir = f.isDirectory
            f.deleteRecursively()
            // üresen maradt szülőmappák eltakarítása
            var p = f.parentFile
            while (p != null && p.path.length > tmp.path.length) {
                val kids = p.listFiles() ?: break
                if (kids.isNotEmpty()) break
                val parent = p.parentFile
                p.delete()
                p = parent
            }
            return finishArchive(t, tmp, ext, agentId, tc, "$entry ${if (wasDir) "mappa" else "fájl"} törölve")
        } finally {
            runCatching { tmp.deleteRecursively() }
        }
    }

    /** Az új archívum összeállítása a munkapéldányból és visszaírása a megfelelő helyre. */
    private fun finishArchive(t: Target, tmp: File, ext: String, agentId: String, tc: ToolCtx, what: String): String {
        val out = File(tmp.parentFile, tmp.name + ".zip")
        try {
            runCatching { FileOpenSupport.createZip(tmp, out) }.getOrElse { return "Az új archívum elkészítése nem sikerült: ${it.message}" }
            if (ext == "zip") {
                if (t.doc != null) {
                    runCatching { out.copyTo(OpenedFiles.workFile(t.doc), overwrite = true) }.getOrElse { return "A mentés nem sikerült: ${it.message}" }
                    val msg = OpenedFiles.saveWork(t.doc)
                    return "Archívum frissítve: ${t.label} – $what. $msg"
                }
                tc.undoId = runCatching { UndoActions.recordFile(t.file, "archive", agentId, tc.conversationId, t.file.name) }.getOrDefault("")
                runCatching { out.copyTo(t.file, overwrite = true) }.getOrElse { return "A mentés nem sikerült: ${it.message}" }
                return "Archívum frissítve: ${t.label} – $what." + if (tc.undoId.isNotBlank()) " A módosítás visszavonható (undo_last)." else ""
            }
            // rar/7z: a módosított tartalom ZIP-ként készül el a munkaterületen
            val base = t.label.substringBeforeLast('.', t.label).ifBlank { "archivum" }
            val dest = Db.resolveInWorkspace(agentId, "$base.zip") ?: return "Érvénytelen célútvonal."
            runCatching { out.copyTo(dest, overwrite = true) }.getOrElse { return "A mentés nem sikerült: ${it.message}" }
            return "A(z) $ext archívum tartalma nem írható vissza közvetlenül, ezért a módosított változat ZIP-ként készült el: $base.zip a munkaterületen – $what. Az eredeti ${t.label} változatlan."
        } finally {
            runCatching { out.delete() }
        }
    }
}
