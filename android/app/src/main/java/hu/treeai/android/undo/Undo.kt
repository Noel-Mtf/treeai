package hu.treeai.android.undo

import hu.treeai.android.core.AppJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File

/**
 * TreeAI – visszavonás (undo) a fájl- és szerkesztési műveletekhez (Android 1.0.1).
 *
 * Minden módosító művelet ELŐTT pillanatképet készítünk arról, ami eddig volt:
 *  - file: a munkaterületi fájl teljes tartalma (vagy „nem létezett”),
 *  - fk:   egy fájltudás-bejegyzés (név + szöveg),
 *  - note: egy jegyzet (cím + szöveg).
 * A pillanatképek a filesDir/undo/snap mappában, a napló az undo.json fájlban van.
 * A napló legfeljebb MAX_ENTRIES bejegyzést tart; a 3 MB-nál nagyobb fájlokról csak jelzés készül
 * (ezek nem vonhatók vissza, de a naplóban látszik, hogy mi történt).
 */
@Serializable
data class UndoEntry(
    val id: String,
    val at: Long = 0L,
    val kind: String = "file",          // file | fk | note
    val tool: String = "",
    val agentId: String = "",
    val conversationId: String = "",
    val path: String = "",              // abszolút fájlút (file) vagy azonosító (fk/note)
    val label: String = "",
    val existed: Boolean = true,
    val size: Long = 0L,
    val tooBig: Boolean = false,
    val reverted: Boolean = false,
    val revertedAt: Long = 0L
)

object Undo {
    const val MAX_ENTRIES = 80
    const val MAX_SNAPSHOT = 3L * 1024 * 1024

    private fun logFile(dir: File): File = File(dir, "undo.json")
    private fun snapFile(dir: File, id: String): File = File(File(dir, "snap"), "$id.bin")

    fun load(dir: File): List<UndoEntry> {
        val f = logFile(dir)
        if (!f.exists()) return emptyList()
        return runCatching { AppJson.decodeFromString(ListSerializer(UndoEntry.serializer()), f.readText()) }.getOrElse { emptyList() }
    }

    fun save(dir: File, list: List<UndoEntry>) {
        runCatching {
            dir.mkdirs()
            val f = logFile(dir)
            val tmp = File(dir, "undo.json.tmp")
            tmp.writeText(AppJson.encodeToString(ListSerializer(UndoEntry.serializer()), list))
            if (!tmp.renameTo(f)) { f.writeText(tmp.readText()); tmp.delete() }
        }
    }

    /** Új bejegyzés felvétele pillanatképpel. A legrégebbiek (revertáltak elöl) kiesnek a keretből. */
    fun record(dir: File, entry: UndoEntry, snapshot: ByteArray?): UndoEntry {
        dir.mkdirs()
        var e = entry
        if (snapshot != null) {
            if (snapshot.size > MAX_SNAPSHOT) {
                e = e.copy(tooBig = true, size = snapshot.size.toLong())
            } else {
                runCatching {
                    File(dir, "snap").mkdirs()
                    snapFile(dir, e.id).writeBytes(snapshot)
                }
                e = e.copy(size = snapshot.size.toLong())
            }
        }
        val list = (listOf(e) + load(dir)).toMutableList()
        // a keret fölötti részből előbb a már visszavontakat, aztán a legrégebbieket dobjuk el
        while (list.size > MAX_ENTRIES) {
            val idx = list.indexOfLast { it.reverted }.let { if (it >= 0) it else list.size - 1 }
            val gone = list.removeAt(idx)
            runCatching { snapFile(dir, gone.id).delete() }
        }
        save(dir, list)
        return e
    }

    fun snapshot(dir: File, entry: UndoEntry): ByteArray? {
        if (entry.tooBig) return null
        val f = snapFile(dir, entry.id)
        if (!f.exists()) return null
        return runCatching { f.readBytes() }.getOrNull()
    }

    fun markReverted(dir: File, id: String, at: Long = System.currentTimeMillis()): UndoEntry? {
        val list = load(dir).map { if (it.id == id) it.copy(reverted = true, revertedAt = at) else it }
        save(dir, list)
        return list.firstOrNull { it.id == id }
    }

    fun discard(dir: File, id: String) {
        val list = load(dir).filter { it.id != id }
        save(dir, list)
        runCatching { snapFile(dir, id).delete() }
    }

    /** A legutóbbi még visszavonható bejegyzés (opcionálisan egy beszélgetéshez vagy ügynökhöz kötve). */
    fun lastRevertible(dir: File, conversationId: String? = null, agentId: String? = null): UndoEntry? =
        load(dir).firstOrNull {
            !it.reverted && !it.tooBig &&
                (conversationId.isNullOrEmpty() || it.conversationId == conversationId) &&
                (agentId.isNullOrEmpty() || it.agentId == agentId)
        }

    fun format(list: List<UndoEntry>): String {
        if (list.isEmpty()) return "Nincs visszavonható művelet."
        return list.joinToString("\n") { e ->
            val st = when { e.reverted -> "visszavonva"; e.tooBig -> "túl nagy, nem vonható vissza"; else -> "visszavonható" }
            "• [${e.id}] ${e.label.ifEmpty { e.tool }} (${e.kind}, ${e.tool}) – $st"
        }
    }
}
