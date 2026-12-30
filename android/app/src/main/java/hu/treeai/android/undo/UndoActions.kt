package hu.treeai.android.undo

import hu.treeai.android.core.AppJson
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.model.KnowledgeFile
import hu.treeai.android.model.Note
import kotlinx.serialization.Serializable
import java.io.File

@Serializable
private data class NoteSnap(val title: String = "", val body: String = "")

@Serializable
private data class FkSnap(val name: String = "", val text: String = "", val enabled: Boolean = true)

/**
 * A visszavonás alkalmazása a valódi tárakra: munkaterületi fájl, jegyzet, fájltudás.
 * Minden művelet előtt a hívó (Tools / Engine / szerkesztő) pillanatképet készít ide.
 */
object UndoActions {
    fun dir(): File = File(Db.appContext.filesDir, "undo")

    fun list(): List<UndoEntry> = Undo.load(dir())

    /** Fájl pillanatképe írás/törlés ELŐTT. Visszaadja a napló-azonosítót (vagy ""-t hiba esetén). */
    fun recordFile(file: File, tool: String, agentId: String, conversationId: String, label: String = ""): String {
        return runCatching {
            val existed = file.exists()
            val bytes = if (existed) file.readBytes() else null
            val e = Undo.record(
                dir(),
                UndoEntry(
                    id = newId("u"), at = System.currentTimeMillis(), kind = "file", tool = tool,
                    agentId = agentId, conversationId = conversationId, path = file.absolutePath,
                    label = label.ifEmpty { file.name }, existed = existed
                ),
                bytes
            )
            e.id
        }.getOrElse { "" }
    }

    fun recordNote(note: Note, tool: String, agentId: String, conversationId: String, label: String = ""): String {
        return runCatching {
            val snap = AppJson.encodeToString(NoteSnap.serializer(), NoteSnap(note.title, note.body)).toByteArray()
            val e = Undo.record(
                dir(),
                UndoEntry(
                    id = newId("u"), at = System.currentTimeMillis(), kind = "note", tool = tool,
                    agentId = agentId, conversationId = conversationId, path = note.id,
                    label = label.ifEmpty { "Jegyzet: ${note.title.ifEmpty { note.id }}" }, existed = true
                ),
                snap
            )
            e.id
        }.getOrElse { "" }
    }

    fun recordFk(k: KnowledgeFile, tool: String, agentId: String, conversationId: String, label: String = ""): String {
        return runCatching {
            val snap = AppJson.encodeToString(FkSnap.serializer(), FkSnap(k.name, k.text, k.enabled)).toByteArray()
            val e = Undo.record(
                dir(),
                UndoEntry(
                    id = newId("u"), at = System.currentTimeMillis(), kind = "fk", tool = tool,
                    agentId = agentId, conversationId = conversationId, path = k.id,
                    label = label.ifEmpty { "Fájltudás: ${k.name}" }, existed = true
                ),
                snap
            )
            e.id
        }.getOrElse { "" }
    }

    /** Egy naplóbejegyzés visszavonása. Visszaadja az emberi összefoglalót. */
    fun revert(id: String): String {
        val dir = dir()
        val e = Undo.load(dir).firstOrNull { it.id == id } ?: return "Nincs ilyen visszavonható művelet: $id"
        if (e.reverted) return "Ez a művelet már vissza volt vonva: ${e.label}"
        if (e.tooBig) return "Ez a művelet nem vonható vissza (a fájl 3 MB-nál nagyobb volt): ${e.label}"
        val bytes = Undo.snapshot(dir, e) ?: return "A pillanatkép hiányzik ehhez: ${e.label}"
        return when (e.kind) {
            "file" -> revertFile(e, bytes)
            "note" -> revertNote(e, bytes)
            "fk" -> revertFk(e, bytes)
            else -> "Ismeretlen művelettípus: ${e.kind}"
        }
    }

    private fun revertFile(e: UndoEntry, bytes: ByteArray): String {
        val root = Db.appContext.filesDir.canonicalPath
        val f = File(e.path)
        val canon = runCatching { f.canonicalPath }.getOrNull() ?: return "Érvénytelen fájlút: ${e.path}"
        if (!canon.startsWith(root)) return "A fájl az app saját mappáján kívül van, nem nyúlok hozzá: ${e.path}"
        return runCatching {
            if (e.existed) {
                f.parentFile?.mkdirs()
                f.writeBytes(bytes)
                Undo.markReverted(dir(), e.id)
                "Visszavonva: ${e.label} – a fájl visszakapta a korábbi tartalmát (${bytes.size} bájt)."
            } else {
                val ok = !f.exists() || f.delete()
                Undo.markReverted(dir(), e.id)
                if (ok) "Visszavonva: ${e.label} – a fájl törölve (nem létezett a művelet előtt)." else "A fájlt nem sikerült törölni: ${e.path}"
            }
        }.getOrElse { "A visszavonás nem sikerült: ${it.message}" }
    }

    private fun revertNote(e: UndoEntry, bytes: ByteArray): String {
        val snap = runCatching { AppJson.decodeFromString(NoteSnap.serializer(), String(bytes)) }.getOrNull() ?: return "A jegyzet-pillanatkép sérült."
        val n = Db.note(e.path) ?: return "A jegyzet már nem létezik: ${e.path}"
        Db.saveNote(n.copy(title = snap.title, body = snap.body, updatedAt = System.currentTimeMillis(), rev = n.rev + 1, dirty = true))
        Undo.markReverted(dir(), e.id)
        return "Visszavonva: ${e.label} – a jegyzet visszakapta a korábbi szövegét."
    }

    private fun revertFk(e: UndoEntry, bytes: ByteArray): String {
        val snap = runCatching { AppJson.decodeFromString(FkSnap.serializer(), String(bytes)) }.getOrNull() ?: return "A fájltudás-pillanatkép sérült."
        val k = Db.knowledge.firstOrNull { it.id == e.path } ?: return "A fájltudás-bejegyzés már nem létezik: ${e.path}"
        Db.saveKnowledge(k.copy(name = snap.name, text = snap.text, enabled = snap.enabled, size = snap.text.length.toLong()))
        Undo.markReverted(dir(), e.id)
        return "Visszavonva: ${e.label} – a fájltudás visszakapta a korábbi tartalmát."
    }

    /** A legutóbbi még visszavonható művelet visszavonása (opcionálisan beszélgetéshez/ügynökhöz kötve). */
    fun revertLast(conversationId: String? = null, agentId: String? = null): String {
        val e = Undo.lastRevertible(dir(), conversationId, agentId) ?: return "Nincs visszavonható művelet."
        return revert(e.id)
    }

    fun discard(id: String) {
        Undo.discard(dir(), id)
    }

    fun listText(): String = Undo.format(list())
}
