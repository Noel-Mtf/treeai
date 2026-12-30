package hu.treeai.android.watch

import hu.treeai.android.model.FolderWatcher
import hu.treeai.android.model.WatchRun
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Egy fájl a figyelt mappából (a SAF listázás eredménye). */
data class FsEntry(
    val id: String,             // dokumentum-azonosító (SAF documentId) vagy relatív útvonal
    val name: String,
    val size: Long = 0L,
    val modified: Long = 0L,    // utolsó módosítás (ms), 0 ha nem ismert
    val isDir: Boolean = false
)

/**
 * TreeAI – mappafigyelő tiszta logikája (Android 1.0.1).
 *
 * A laptopos watchers.js mintájára: egy kijelölt mappa (Androidon Storage Access Framework fa-URI)
 * új fájljait figyeli. Az első felvételkor a már meglévő fájlok „látottnak” számítanak (alapvonal),
 * így csak a később megjelenő fájlok indítanak feladatot. A tényleges listázást és az ütemezést a
 * WatchWorker / WatchScan végzi (WorkManager, 15 perces periódus – ez az Android alsó korlátja).
 */
object Watchers {
    const val MAX_TRIGGERS_PER_SCAN = 10
    const val MAX_RUNS = 30
    const val STABLE_MS = 4000L       // ennél frissebb fájlt még írás alatt lévőnek tekintünk
    const val DEFAULT_INSTRUCTION =
        "Nézd meg az új fájlt ({{file}}), és foglald össze, mi van benne. Ha számla, emeld ki az összeget és a határidőt."

    private val TEMP_SUFFIX = listOf(".tmp", ".part", ".crdownload", ".download", ".partial", ".lock")

    fun isTempFile(name: String): Boolean {
        val n = name.trim()
        if (n.isEmpty()) return true
        if (n.startsWith("~$") || n.startsWith(".")) return true
        val low = n.lowercase()
        return TEMP_SUFFIX.any { low.endsWith(it) }
    }

    /** Egyszerű wildcard (* és ?), kis- és nagybetűt nem különböztet. Üres minta → mindenre illeszkedik. */
    fun matchPattern(name: String, pattern: String): Boolean {
        val p = pattern.trim()
        if (p.isEmpty() || p == "*") return true
        val sb = StringBuilder("^")
        for (ch in p) {
            when (ch) {
                '*' -> sb.append(".*")
                '?' -> sb.append('.')
                else -> sb.append(Regex.escape(ch.toString()))
            }
        }
        sb.append("$")
        val re = Regex(sb.toString(), RegexOption.IGNORE_CASE)
        if (re.matches(name)) return true
        // wildcard nélküli minta: névrészlet is elég (pl. „szamla”)
        return if (!p.contains('*') && !p.contains('?')) name.contains(p, ignoreCase = true) else false
    }

    fun matchPatterns(name: String, patterns: List<String>): Boolean {
        val list = patterns.map { it.trim() }.filter { it.isNotEmpty() }
        if (list.isEmpty()) return true
        return list.any { matchPattern(name, it) }
    }

    fun parsePatterns(text: String): List<String> = text.split(',', ';', '\n').map { it.trim() }.filter { it.isNotEmpty() }

    private fun fmtSize(size: Long): String = when {
        size <= 0 -> "ismeretlen méret"
        size < 1024 -> "$size bájt"
        size < 1024 * 1024 -> String.format(Locale.US, "%.1f KB", size / 1024.0)
        else -> String.format(Locale.US, "%.1f MB", size / 1024.0 / 1024.0)
    }

    private fun fmtTime(ms: Long): String = if (ms <= 0) "ismeretlen idő" else SimpleDateFormat("yyyy. MM. dd. HH:mm", Locale("hu")).format(Date(ms))

    /** A sablon helyőrzőinek kitöltése: {{file}}, {{name}}, {{folder}}, {{size}}, {{mtime}}. */
    fun renderInstruction(template: String, file: FsEntry, folder: String): String {
        val t = template.ifBlank { DEFAULT_INSTRUCTION }
        return t
            .replace("{{file}}", "„${file.name}” (a figyelt mappában: $folder)")
            .replace("{{name}}", file.name)
            .replace("{{folder}}", folder)
            .replace("{{size}}", fmtSize(file.size))
            .replace("{{mtime}}", fmtTime(file.modified))
    }

    /**
     * Új, feldolgozandó fájlok kiválasztása és a látott-lista frissítése.
     * Új: olyan fájl, amelynek azonosítója még nem szerepelt, vagy a módosítás ideje frissebb.
     */
    fun apply(watcher: FolderWatcher, entries: List<FsEntry>, now: Long = System.currentTimeMillis()): Pair<FolderWatcher, List<FsEntry>> {
        val files = entries.filter { !it.isDir && !isTempFile(it.name) }
        val old = watcher.seen
        val fresh = files.filter { e ->
            val prev = old[e.id]
            (prev == null || e.modified > prev) && matchPatterns(e.name, watcher.patterns)
        }
        // csak a stabil (nem épp írás alatt lévő) fájlok indítanak feladatot
        val stable = fresh.filter { it.modified <= 0L || now - it.modified >= STABLE_MS }
        val seenNew = files.associate { it.id to it.modified }
        val updated = watcher.copy(seen = seenNew, lastScanAt = now, lastError = "")
        return updated to stable.take(MAX_TRIGGERS_PER_SCAN)
    }

    /** Felvételkor az alapvonal: a most meglévő fájlok látottnak számítanak. */
    fun baseline(entries: List<FsEntry>): Map<String, Long> =
        entries.filter { !it.isDir && !isTempFile(it.name) }.associate { it.id to it.modified }

    fun addRun(watcher: FolderWatcher, run: WatchRun): FolderWatcher {
        val runs = (listOf(run) + watcher.runs).take(MAX_RUNS)
        return watcher.copy(runs = runs, lastTriggerAt = if (run.error.isEmpty()) run.at else watcher.lastTriggerAt)
    }

    /** A SAF fa-URI utolsó névszegmense (a mappa megjelenített neve). */
    fun folderNameFromUri(uri: String): String {
        val raw = try { java.net.URLDecoder.decode(uri.replace("+", "%2B"), "UTF-8") } catch (_: Throwable) { uri }
        val tail = raw.trimEnd('/').substringAfterLast('/')
        return tail.ifEmpty { "Mappa" }
    }

    fun statusText(w: FolderWatcher): String {
        val sb = StringBuilder()
        sb.append(if (w.enabled) "Figyeli: ${w.folderName.ifEmpty { folderNameFromUri(w.folderUri) }}" else "Szüneteltetve: ${w.folderName}")
        sb.append(" · ${w.seen.size} látott fájl")
        if (w.patterns.isNotEmpty()) sb.append(" · minta: ${w.patterns.joinToString(", ")}")
        if (w.lastScanAt > 0) sb.append(" · utolsó ellenőrzés: ${fmtTime(w.lastScanAt)}")
        if (w.lastError.isNotEmpty()) sb.append(" · hiba: ${w.lastError}")
        return sb.toString()
    }
}
