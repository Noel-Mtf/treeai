package hu.treeai.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.IntentFactory
import hu.treeai.android.core.Notify
import hu.treeai.android.core.newId
import hu.treeai.android.ui.toast
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.model.Attachment
import hu.treeai.android.ui.AppScope
import hu.treeai.android.ui.FolderPicker
import hu.treeai.android.ui.Picker
import hu.treeai.android.ui.TreeAIApp
import hu.treeai.android.ui.UiState
import hu.treeai.android.update.UpdateInstallReceiver
import hu.treeai.android.update.Updater
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.ui.SavePicker
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

/**
 * A TreeAI főképernyője: a Compose felület és a rendszer közötti híd.
 * Itt regisztrálódnak az engedélykérők, a fájlválasztó, a megosztásból/értesítésből érkező
 * szándékok (chat, ügynök, panel, előtöltött szöveg), a böngészőből jövő „Megnyitás TreeAI-val”,
 * valamint az automatikus frissítés.
 */
class MainActivity : ComponentActivity() {
    private var pendingPerm: CompletableDeferred<Boolean>? = null
    private var pickPurpose: String = ""
    private var folderPurpose: String = ""
    private var createPurpose: String = ""

    private val permLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        pendingPerm?.complete(granted)
        pendingPerm = null
    }

    private val pickLauncher = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        // 1.0.3: a fájlmegnyitó saját nézetben nyitja meg a kiválasztott fájlokat (nem mellékletként).
        if (pickPurpose == "open") {
            val opened = OpenedFiles.openUris(this, uris, "saf")
            if (opened.isEmpty()) toast(this, "A fájl megnyitása nem sikerült.")
            return@registerForActivityResult
        }
        uris.forEach { runCatching { handlePicked(it) }.onFailure { e -> toast(this, "A fájl feldolgozása nem sikerült: ${e.message}") } }
    }

    /** Mappaválasztó a mappafigyelőhöz és a csomag-kibontáshoz (Storage Access Framework): tartós olvasási/írási engedéllyel. */
    private val folderLauncher = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri == null) return@registerForActivityResult
        runCatching {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }.onFailure {
            runCatching { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        }
        // 1.0.8: a Fájlok panel „＋ Projekt” gombja mappát ad a projektek közé.
        if (folderPurpose == "filesproj") {
            val p = hu.treeai.android.fileio.FileProjects.add(this, uri)
            toast(this, if (p != null) "Projekt hozzáadva: ${p.name}" else "A mappa nem olvasható")
            return@registerForActivityResult
        }
        FolderPicker.onAny?.invoke(folderPurpose, uri)
        val cb = FolderPicker.onPicked
        if (cb != null) cb(folderPurpose, uri)
    }
    /** „Mentés másként” a fájlmegnyitóból (Storage Access Framework, ACTION_CREATE_DOCUMENT). */
    private val createLauncher = registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        SavePicker.onSaved?.invoke(createPurpose, uri)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        installHostCallbacks()
        registerShortcuts()
        runCatching { OpenedFiles.ensureLoaded() }
        setContent { TreeAIApp() }
        if (savedInstanceState == null) handleIntent(intent)
        maybeAutoUpdate()
    }

    override fun onResume() {
        super.onResume()
        /* 1.0.18: ha a Quick Chat buborék be van kapcsolva (és van rá engedély), visszatéréskor frissül. */
        runCatching { if (Db.settings.value.quickBubble) FloatingBubbleService.refresh(this) }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onDestroy() {
        runCatching { Db.flush() }
        super.onDestroy()
    }

    /** A launcher ikonjának hosszú nyomására megjelenő parancsikonok: Gyors chat és + Note. */
    private fun registerShortcuts() {
        runCatching {
            val icon = androidx.core.graphics.drawable.IconCompat.createWithResource(this, R.mipmap.ic_launcher)
            val list = listOf(
                androidx.core.content.pm.ShortcutInfoCompat.Builder(this, "treeai_quick_chat")
                    .setShortLabel("Gyors chat").setLongLabel("TreeAI Gyors chat")
                    .setIcon(icon)
                    .setIntent(Intent(this, QuickChatActivity::class.java).setAction(Intent.ACTION_MAIN))
                    .build(),
                androidx.core.content.pm.ShortcutInfoCompat.Builder(this, "treeai_quick_note")
                    .setShortLabel("+ Note").setLongLabel("Új jegyzet")
                    .setIcon(icon)
                    .setIntent(Intent(this, NoteQuickActivity::class.java).setAction(Intent.ACTION_MAIN))
                    .build()
            )
            androidx.core.content.pm.ShortcutManagerCompat.setDynamicShortcuts(this, list)
        }
    }

    /* ------------------------------ hidak ---------------------------------- */

    private fun installHostCallbacks() {
        AppHost.requestLocationPermission = { ensurePermission(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION) }
        AppHost.requestMicPermission = { ensurePermission(Manifest.permission.RECORD_AUDIO) }
        AppHost.requestNotificationPermission = { ensurePermission(Manifest.permission.POST_NOTIFICATIONS) }
        AppHost.requestPermission = { perm -> ensurePermission(perm) }
        AppHost.openPanel = { id -> runOnUiThread { UiState.openPanel(id) } }
        AppHost.openChat = { id -> runOnUiThread { UiState.openChat(id) } }
        AppHost.openAgent = { id -> runOnUiThread { UiState.selectAgent(id); UiState.closePanel() } }
        AppHost.installApk = { path -> runOnUiThread {
            val ok = runCatching { Updater.install(this, File(path)) }.getOrDefault(false)
            if (!ok) toast(this, "A telepítés nem indult el. Engedélyezd a TreeAI-nak az ismeretlen alkalmazások telepítését.")
        } }
        AppHost.pickFile = { purpose -> runOnUiThread { startPick(purpose) } }
        AppHost.pickFolder = { purpose -> runOnUiThread { startFolderPick(purpose) } }
        AppHost.createDoc = { purpose, name -> runOnUiThread {
            createPurpose = purpose
            runCatching { createLauncher.launch(name) }.onFailure { toast(this, "A mentés-választó nem nyílt meg: ${it.message}") }
        } }
    }

    private fun startPick(purpose: String) {
        pickPurpose = purpose
        runCatching { pickLauncher.launch(arrayOf("*/*")) }.onFailure { toast(this, "A fájlválasztó nem nyílt meg: ${it.message}") }
    }

    private fun startFolderPick(purpose: String) {
        folderPurpose = purpose
        runCatching { folderLauncher.launch(null) }.onFailure { toast(this, "A mappaválasztó nem nyílt meg: ${it.message}") }
    }

    private fun handlePicked(uri: Uri) {
        val resolver = contentResolver
        var name = "fajl"
        var size = 0L
        val mime = resolver.getType(uri) ?: "application/octet-stream"
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (ni >= 0 && !c.isNull(ni)) name = c.getString(ni) ?: name
                    val si = c.getColumnIndex(OpenableColumns.SIZE)
                    if (si >= 0 && !c.isNull(si)) size = c.getLong(si)
                }
            }
        }
        val safe = name.replace(Regex("[\\\\/:*?\"<>|\\n\\r]"), "_").trim().ifBlank { "fajl" }.take(120)
        val dest = File(Db.attachmentsDir(), newId("a") + "_" + safe)
        val copied = runCatching {
            resolver.openInputStream(uri)?.use { inp -> dest.outputStream().use { out -> inp.copyTo(out) } }
        }.isSuccess && dest.length() > 0
        if (!copied) { toast(this, "A fájl beolvasása nem sikerült."); return }
        if (size <= 0L) size = dest.length()
        val purpose = pickPurpose
        if (purpose.isBlank() || purpose == "attach") {
            val kind = if (mime.startsWith("image/")) "image" else "file"
            UiState.pending.add(Attachment(name = safe, path = dest.absolutePath, kind = kind, size = dest.length(), mime = mime))
            toast(this, "Csatolva: $safe")
        } else {
            val cb = Picker.onPicked
            if (cb != null) cb(purpose, dest) else toast(this, "Kiválasztva: $safe")
        }
    }

    /* --------------------------- engedélyek -------------------------------- */

    private suspend fun ensurePermission(perm: String, fallback: String? = null): Boolean {
        if (ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED) return true
        if (perm == Manifest.permission.POST_NOTIFICATIONS && Build.VERSION.SDK_INT < 33) return true
        if (requestOne(perm)) return true
        if (fallback != null && ContextCompat.checkSelfPermission(this, fallback) != PackageManager.PERMISSION_GRANTED) {
            return requestOne(fallback)
        }
        return fallback != null && ContextCompat.checkSelfPermission(this, fallback) == PackageManager.PERMISSION_GRANTED
    }

    private suspend fun requestOne(perm: String): Boolean {
        val d = CompletableDeferred<Boolean>()
        pendingPerm?.complete(false)
        pendingPerm = d
        runCatching { permLauncher.launch(perm) }.onFailure { d.complete(false) }
        return withTimeoutOrNull(180_000) { d.await() } ?: false
    }

    /* ----------------------------- szándékok ------------------------------- */

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val incoming = when (intent.action) {
            Intent.ACTION_VIEW, Intent.ACTION_SEND -> listOfNotNull(intent.data ?: intent.getParcelableExtra(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.toList().orEmpty()
            else -> emptyList()
        }
        if (incoming.isNotEmpty()) {
            // 1.0.3: „Megnyitás ezzel: TreeAI” / megosztás más appból → a fájl a saját nézetében nyílik meg.
            val opened = runCatching { OpenedFiles.openUris(this, incoming, "intent") }.getOrDefault(emptyList())
            if (opened.isEmpty()) toast(this, "A fájl megnyitása nem sikerült.")
            return
        }
        val panel = intent.getStringExtra(IntentFactory.EXTRA_PANEL)
        val chatId = intent.getStringExtra(IntentFactory.EXTRA_CHAT_ID)
        val agentId = intent.getStringExtra(IntentFactory.EXTRA_AGENT_ID)
        val text = intent.getStringExtra(IntentFactory.EXTRA_TEXT)
        if (!chatId.isNullOrBlank()) UiState.openChat(chatId)
        if (!agentId.isNullOrBlank()) { UiState.selectAgent(agentId); UiState.closePanel() }
        if (!panel.isNullOrBlank()) UiState.openPanel(panel)
        if (!text.isNullOrBlank()) { UiState.composer = text; UiState.closePanel() }
    }


    /* ------------------------ automatikus frissítés ------------------------ */

    private fun maybeAutoUpdate() {
        if (!Db.settings.value.autoUpdate) return
        AppScope.launch {
            val info = withContext(Dispatchers.IO) { runCatching { Updater.check() }.getOrNull() } ?: return@launch
            if (Kv.get("autoUpdateTried") == info.version) return@launch
            Kv.put("autoUpdateTried", info.version)
            withContext(Dispatchers.IO) {
                runCatching {
                    Updater.download(this@MainActivity, info)
                    var waited = 0
                    while (waited < 900_000) {
                        delay(2500); waited += 2500
                        val f = Updater.apkFile(this@MainActivity, info.version)
                        if (f.exists() && f.length() > 0 && f.length() >= info.size * 0.999) break
                    }
                }
            }
            val f = Updater.apkFile(this@MainActivity, info.version)
            if (f.exists() && f.length() > 0 && f.length() >= info.size * 0.999) {
                val i = Intent(this@MainActivity, UpdateInstallReceiver::class.java).putExtra(UpdateInstallReceiver.EXTRA_VERSION, info.version)
                val flags = android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE
                val pi = android.app.PendingIntent.getBroadcast(this@MainActivity, 8801, i, flags)
                Notify.postWithPending(this@MainActivity, "Új TreeAI letöltve: ${info.version}", "Koppints a telepítéshez.", id = 8801, channel = Notify.CHANNEL_GENERAL, pending = pi)
            }
        }
    }
}
