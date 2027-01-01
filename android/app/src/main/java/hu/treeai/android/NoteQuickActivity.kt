package hu.treeai.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.newId
import hu.treeai.android.ui.toast
import hu.treeai.android.data.Db
import hu.treeai.android.model.Note
import hu.treeai.android.sync.CloudNotes
import hu.treeai.android.ui.AppScope
import hu.treeai.android.ui.Pal
import hu.treeai.android.ui.PrimaryButton
import hu.treeai.android.ui.TreeAITheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * A kezdőképernyős „+ Note” widget által megnyitott gyorsjegyzet: cím és szöveg, egy gombbal mentve.
 * A jegyzet a telefon TreeAI-jegyzetei közé kerül; ha a szinkron be van kapcsolva, azonnal a
 * Firestore-ba is felmegy, így a laptopon is látszik.
 */
class NoteQuickActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { TreeAITheme { NoteQuickScreen(onClose = { finish() }) } }
    }
}

@Composable
private fun NoteQuickScreen(onClose: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }

    fun save() {
        if (saving) return
        if (title.isBlank() && body.isBlank()) { toast(ctx, "Üres jegyzet – írj valamit."); return }
        saving = true
        val now = System.currentTimeMillis()
        val firstLine = body.lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty().take(60)
        val n = Note(
            id = newId("n"),
            title = title.trim().ifBlank { firstLine.ifBlank { "Gyorsjegyzet" } },
            body = body.trim(),
            createdAt = now,
            updatedAt = now,
            rev = 1,
            dirty = Db.settings.value.syncEnabled
        )
        Db.saveNote(n)
        toast(ctx, "Jegyzet mentve")
        if (Db.settings.value.syncEnabled && Db.settings.value.syncCode.isNotBlank()) {
            scope.launch { withContext(Dispatchers.IO) { runCatching { CloudNotes.sync() } } }
        }
        onClose()
    }

    Box(Modifier.fillMaxSize().background(Color(0x661E1C17)).clickable(remember { MutableInteractionSource() }, indication = null) { onClose() }) {
        Surface(
            color = Pal.surface, shape = RoundedCornerShape(24.dp), shadowElevation = 12.dp,
            modifier = Modifier.align(Alignment.Center).padding(16.dp).fillMaxWidth().imePadding()
                .clip(RoundedCornerShape(24.dp)).clickable(remember { MutableInteractionSource() }, indication = null) { }
        ) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("📝 Új jegyzet", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
                    Text("TreeAI", fontSize = 12.sp, color = Pal.muted)
                }
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = title, onValueChange = { title = it },
                    placeholder = { Text("Cím", color = Pal.muted.copy(alpha = 0.7f)) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    textStyle = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Medium, color = Pal.text),
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.bg, unfocusedContainerColor = Pal.bg, cursorColor = Pal.accent),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = body, onValueChange = { body = it },
                    placeholder = { Text("Írd ide a jegyzetet… (Markdown is lehet)", color = Pal.muted.copy(alpha = 0.7f)) },
                    minLines = 5, maxLines = 10,
                    shape = RoundedCornerShape(12.dp),
                    textStyle = TextStyle(fontSize = 15.sp, color = Pal.text, lineHeight = 21.sp),
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.bg, unfocusedContainerColor = Pal.bg, cursorColor = Pal.accent),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    PrimaryButton(if (saving) "Mentés…" else "Mentés", { save() }, enabled = !saving, modifier = Modifier.weight(1f))
                    PrimaryButton("Mégse", onClose, color = Pal.surface2)
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    if (Db.settings.value.syncEnabled && Db.settings.value.syncCode.isNotBlank()) "A jegyzet a Firestore-ba is felmegy – a laptopon is látni fogod." else "A jegyzet a telefonra kerül. A Beállításokban megadott szinkronkóddal a laptopra is átmegy.",
                    fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp)
                )
            }
        }
    }
}
