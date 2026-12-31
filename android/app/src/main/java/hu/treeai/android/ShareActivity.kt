package hu.treeai.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.agent.Engine
import hu.treeai.android.core.newId
import hu.treeai.android.ui.toast
import hu.treeai.android.data.Db
import hu.treeai.android.model.Attachment
import hu.treeai.android.remote.RemoteClient
import hu.treeai.android.ui.AppScope
import hu.treeai.android.ui.DividerLine
import hu.treeai.android.ui.IconBtn
import hu.treeai.android.ui.Pal
import hu.treeai.android.ui.TreeAITheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Megosztás más appokból a TreeAI-ba: a kiválasztott címzett (Bit, Byte, saját TreeByte,
 * vagy egy párosított laptop) megkapja a szöveget és a képeket/fájlokat, és egyből válaszol.
 * A megosztott fájlok a TreeAI saját melléklet-mappájába másolódnak.
 */
class ShareActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val (text, uris) = parseShare(intent)
        setContent {
            TreeAITheme {
                ShareScreen(text = text, uris = uris, onClose = { finish() })
            }
        }
    }

    private fun parseShare(intent: Intent?): Pair<String, List<Uri>> {
        if (intent == null) return "" to emptyList()
        var text = ""
        val uris = mutableListOf<Uri>()
        when (intent.action) {
            Intent.ACTION_SEND -> {
                text = intent.getStringExtra(Intent.EXTRA_TEXT)
                    ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: ""
                val u = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
                if (u != null) uris.add(u)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: ""
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.addAll(it) }
            }
        }
        if (text.isBlank() && uris.isEmpty()) {
            val clip = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
            if (!clip.isNullOrBlank()) text = clip
        }
        return text.trim() to uris
    }
}

private data class SharedFile(val name: String, val path: String, val size: Long, val mime: String)

private fun copyShared(ctx: Context, uris: List<Uri>): List<SharedFile> {
    val out = mutableListOf<SharedFile>()
    val resolver = ctx.contentResolver
    for (uri in uris) {
        runCatching {
            var name = "megosztott"
            val mime = resolver.getType(uri) ?: "application/octet-stream"
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (i >= 0 && !c.isNull(i)) name = c.getString(i) ?: name
                }
            }
            val safe = name.replace(Regex("[\\\\/:*?\"<>|\\n\\r]"), "_").trim().ifBlank { "megosztott" }.take(120)
            val dest = File(Db.attachmentsDir(), newId("s") + "_" + safe)
            val ok = resolver.openInputStream(uri)?.use { inp -> dest.outputStream().use { o -> inp.copyTo(o) } } != null && dest.length() > 0
            if (ok) out.add(SharedFile(safe, dest.absolutePath, dest.length(), mime))
        }
    }
    return out
}

@Composable
private fun ShareScreen(text: String, uris: List<Uri>, onClose: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }

    fun sendToAgent(agentId: String) {
        if (busy.isNotEmpty()) return
        if (text.isBlank() && uris.isEmpty()) { msg = "Nincs megosztható tartalom."; return }
        val agent = Db.agent(agentId) ?: return
        busy = agentId
        scope.launch {
            val files = withContext(Dispatchers.IO) { copyShared(ctx, uris) }
            val atts = files.map { f ->
                Attachment(name = f.name, path = f.path, kind = if (f.mime.startsWith("image/")) "image" else "file", size = f.size, mime = f.mime)
            }
            val chatId = (Db.chatsOf(agentId).maxByOrNull { it.updatedAt } ?: Db.newChat(agentId)).id
            val body = text.ifBlank { if (atts.isNotEmpty()) "Megosztott fájl(ok): " + atts.joinToString(", ") { it.name } else "" }
            Engine.send(AppScope, chatId, body, atts, "share")
            toast(ctx, "Elküldve: ${agent.emoji} ${agent.name}")
            busy = ""
            onClose()
        }
    }

    fun sendToHost(hostId: String) {
        if (busy.isNotEmpty()) return
        val h = Db.host(hostId) ?: return
        if (text.isBlank()) { msg = "A laptopra csak szöveget lehet most küldeni."; return }
        busy = hostId
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { RemoteClient(h).share(text, "", listOf("agent" to Db.BIT_ID)) } }
            busy = ""
            r.onSuccess {
                toast(ctx, "Elküldve a laptopnak: ${h.name}")
                onClose()
            }.onFailure { msg = "A laptop nem érhető el: ${it.message}" }
        }
    }

    Surface(Modifier.fillMaxSize(), color = Pal.bg) {
        Column(Modifier.fillMaxSize().systemBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 10.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Megosztás a TreeAI-ba", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
                IconBtn(Icons.Rounded.Close, "Bezárás", onClose)
            }
            DividerLine()
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (text.isNotBlank()) {
                    Surface(color = Pal.surface, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                        Text(text, fontSize = 14.sp, color = Pal.text, lineHeight = 20.sp, modifier = Modifier.padding(12.dp), maxLines = 6, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (uris.isNotEmpty()) {
                    Surface(color = Pal.surface, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                        Text("📎 ${uris.size} melléklet (kép vagy fájl)", fontSize = 13.5.sp, color = Pal.textSoft, modifier = Modifier.padding(12.dp))
                    }
                }
                if (msg.isNotBlank()) Text(msg, fontSize = 13.sp, color = Pal.danger, lineHeight = 18.sp)
                Text("Kinek küldöd?", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))

                val agents = Db.agents.sortedBy { if (it.builtIn) 0 else 1 }
                agents.forEach { a ->
                    Surface(color = Pal.surface, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable { sendToAgent(a.id) }) {
                        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(38.dp).clip(RoundedCornerShape(19.dp)).background(Pal.accentSoft), contentAlignment = Alignment.Center) {
                                Text(a.emoji.ifBlank { if (a.kind == "bit") "⚡" else "🤖" }, fontSize = 18.sp)
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(a.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(if (a.kind == "bit") "TreeBit · azonnal válaszol" else "TreeByte · ügynök, elvégzi a munkát", fontSize = 12.sp, color = Pal.muted)
                            }
                            if (busy == a.id) CircularProgressIndicator(Modifier.size(16.dp), color = Pal.accent, strokeWidth = 1.8.dp)
                        }
                    }
                }

                if (Db.hosts.isNotEmpty() && text.isNotBlank()) {
                    Text("Párosított laptopok", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
                    Db.hosts.forEach { h ->
                        Surface(color = Pal.surface, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable { sendToHost(h.id) }) {
                            Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("💻", fontSize = 18.sp)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(h.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text("A laptop TreeBitjének (Bit) küldi", fontSize = 12.sp, color = Pal.muted)
                                }
                                if (busy == h.id) CircularProgressIndicator(Modifier.size(16.dp), color = Pal.accent, strokeWidth = 1.8.dp)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(20.dp))
            }
        }
    }
}
