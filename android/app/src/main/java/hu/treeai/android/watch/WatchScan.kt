package hu.treeai.android.watch

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import hu.treeai.android.agent.Engine
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.model.FolderWatcher
import hu.treeai.android.model.WatchRun
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * TreeAI – mappafigyelő Androidon (Storage Access Framework + WorkManager).
 *
 * A felhasználó az „Új figyelő” gombbal választ egy mappát (rendszer-mappaválasztó); a hozzáférést
 * tartósan megkapja az app. A WorkManager 15 percenként (az Android legkisebb periódusa) ellenőrzi
 * a mappát; az új fájlokról a kiválasztott TreeByte/TreeBit háttérfeladatot kap, amely a
 * beszélgetéslistában és értesítésben is megjelenik. Kézi „Most ellenőrzés” gombbal azonnal fut.
 */
object WatchScan {
    private const val PERIOD_MIN = 15L

    /** Egy SAF fa-URI közvetlen gyermekeinek listázása. */
    fun listFolder(ctx: Context, treeUri: Uri): List<FsEntry> {
        val out = ArrayList<FsEntry>()
        val resolver = ctx.contentResolver
        val docId = DocumentsContract.getTreeDocumentId(treeUri)
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
        val cols = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        resolver.query(childrenUri, cols, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0) ?: continue
                val name = c.getString(1) ?: continue
                val size = if (c.isNull(2)) 0L else c.getLong(2)
                val mod = if (c.isNull(3)) 0L else c.getLong(3)
                val mime = c.getString(4) ?: ""
                out.add(FsEntry(id, name, size, mod, isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR))
            }
        }
        return out
    }

    /** Egy figyelő ellenőrzése. Visszaadja az emberi összefoglalót. */
    suspend fun scan(ctx: Context, watcherId: String): String = withContext(Dispatchers.IO) {
        val w = Db.watcher(watcherId) ?: return@withContext "Nincs ilyen figyelő."
        if (!w.enabled) return@withContext "A figyelő szünetel: ${w.folderName}"
        val now = System.currentTimeMillis()
        val entries = try {
            listFolder(ctx, Uri.parse(w.folderUri))
        } catch (e: SecurityException) {
            Db.saveWatcher(w.copy(lastScanAt = now, lastError = "A mappa hozzáférése megszűnt – válaszd ki újra a mappát."))
            return@withContext "A mappa hozzáférése megszűnt: ${w.folderName}. Töröld és vedd fel újra a figyelőt."
        } catch (e: Exception) {
            Db.saveWatcher(w.copy(lastScanAt = now, lastError = e.message ?: "hiba"))
            return@withContext "A mappa olvasása nem sikerült: ${e.message}"
        }
        val (updated0, fresh) = Watchers.apply(w, entries, now)
        var updated = updated0
        var launched = 0
        for (f in fresh) {
            try {
                val folder = w.folderName.ifEmpty { Watchers.folderNameFromUri(w.folderUri) }
                val prompt = Watchers.renderInstruction(w.instruction, f, folder) +
                    "\n\n(A fájl a figyelt mappában van: $folder · fájlnév: ${f.name} · méret: ${f.size} bájt. " +
                    "Ha kell a tartalma, előbb keresd meg és olvasd be az import_file / read_file eszközzel, " +
                    "szükség esetén ocr_file-lal.)"
                val agentId = if (Db.agent(w.agentId) != null) w.agentId else Db.BYTE_ID
                val t = Engine.launchTask(agentId, prompt, "Új fájl: ${f.name}")
                updated = Watchers.addRun(updated, WatchRun(at = now, name = f.name, taskId = t.id))
                launched++
            } catch (e: Exception) {
                updated = Watchers.addRun(updated, WatchRun(at = now, name = f.name, error = e.message ?: "hiba"))
            }
        }
        Db.saveWatcher(updated)
        if (launched == 0) "Nincs új fájl a figyelt mappában (${entries.size} elem)." else "$launched új fájl találva – a feladat elindult."
    }

    /* ----------------------------- WorkManager ------------------------------ */

    fun schedule(ctx: Context, watcherId: String) {
        val req = PeriodicWorkRequestBuilder<WatchWorker>(PERIOD_MIN, TimeUnit.MINUTES)
            .setInputData(workDataOf("watcherId" to watcherId))
            .addTag("watch_$watcherId")
            .build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("watch_$watcherId", ExistingPeriodicWorkPolicy.UPDATE, req)
    }

    fun cancel(ctx: Context, watcherId: String) {
        WorkManager.getInstance(ctx).cancelUniqueWork("watch_$watcherId")
    }

    fun rescheduleAll(ctx: Context) {
        for (w in Db.watchers.toList()) {
            if (w.enabled) schedule(ctx, w.id) else cancel(ctx, w.id)
        }
    }

    /** Új figyelő felvétele a kiválasztott mappával: alapvonal + ütemezés. */
    fun add(ctx: Context, treeUri: Uri, agentId: String, instruction: String, patterns: List<String>): FolderWatcher {
        val base = try { Watchers.baseline(listFolder(ctx, treeUri)) } catch (_: Exception) { emptyMap() }
        val w = FolderWatcher(
            id = newId("w"), folderUri = treeUri.toString(), folderName = Watchers.folderNameFromUri(treeUri.toString()),
            agentId = agentId, instruction = instruction, patterns = patterns, enabled = true,
            createdAt = System.currentTimeMillis(), seen = base
        )
        Db.saveWatcher(w)
        schedule(ctx, w.id)
        return w
    }

    fun remove(ctx: Context, watcherId: String) {
        cancel(ctx, watcherId)
        Db.deleteWatcher(watcherId)
    }
}

/** A WorkManager munkás: egy figyelő ellenőrzése a háttérben. */
class WatchWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val id = inputData.getString("watcherId") ?: return Result.success()
        return try {
            // A TreeApp.onCreate() a folyamat indulásakor már betöltötte az adatbázist.
            WatchScan.scan(applicationContext, id)
            Result.success()
        } catch (e: Exception) {
            Result.retry()
        }
    }
}
