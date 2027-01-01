package hu.treeai.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.core.content.ContextCompat
import hu.treeai.android.agent.Engine
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.IntentFactory
import hu.treeai.android.ui.toast
import hu.treeai.android.data.Db
import hu.treeai.android.ui.AppScope
import hu.treeai.android.ui.MarkdownText
import hu.treeai.android.ui.Pal
import hu.treeai.android.ui.TreeAITheme
import hu.treeai.android.ui.Voice
import hu.treeai.android.ui.openUrl
import hu.treeai.android.ui.LinkChooserHost
import kotlinx.coroutines.launch

/**
 * Az Android eszköz-asszisztense: ha a TreeAI-t választják alapértelmezett asszisztensnek,
 * a Home gomb hosszú nyomására (vagy a rendszer asszisztens-gombjára) ez az Activity nyílik meg.
 * Hangbemenettel vagy írással kérdezhetsz; a Bit válaszol, felolvassa, és a motor eszközeivel
 * appot nyit, naptárat és Gmailt olvas, hívást indít, helyet kérdez, MCP-t hív.
 */
class AssistantActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            TreeAITheme {
                AssistantScreen(
                    onClose = { finish() },
                    onExpand = { chatId ->
                        startActivity(
                            Intent(this, MainActivity::class.java).apply {
                                putExtra(IntentFactory.EXTRA_CHAT_ID, chatId)
                                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                            }
                        )
                        finish()
                    }
                )
                LinkChooserHost()
            }
        }
    }
}

@Composable
private fun AssistantScreen(onClose: () -> Unit, onExpand: (String) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val agent = remember { Db.bit() }
    val chatId = remember { Db.newChat(agent.id).id }
    var input by remember { mutableStateOf("") }
    var partial by remember { mutableStateOf("") }
    var listening by remember { mutableStateOf(false) }
    var asked by remember { mutableStateOf(false) }
    var spoken by remember { mutableStateOf(false) }
    val chat = Db.chat(chatId)
    val messages = chat?.messages ?: emptyList()
    val running = Engine.isRunning(chatId)
    val stream = Engine.streamingText[chatId].orEmpty()
    val tool = Engine.activeTool[chatId]
    val lastAssistant = messages.lastOrNull { it.role == "assistant" && it.content.isNotBlank() }
    val lastUser = messages.lastOrNull { it.role == "user" }

    fun startListening() {
        if (listening || running) return
        scope.launch {
            val granted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED ||
                (runCatching { AppHost.requestMicPermission?.invoke() }.getOrNull() ?: false)
            if (!granted) { toast(ctx, "A beszédhez mikrofonengedély kell – írhatsz is a mezőbe."); return@launch }
            if (!Voice.isAvailable(ctx)) { toast(ctx, "A beszédleírás nem érhető el ezen az eszközön – írj a mezőbe."); return@launch }
            listening = true; partial = ""
            Voice.listen(ctx,
                onPartial = { p -> partial = p },
                onResult = { r ->
                    listening = false; partial = ""
                    if (r.isNotBlank()) { input = ""; asked = true; spoken = false; Engine.send(AppScope, chatId, r, emptyList(), "assistant") }
                },
                onError = { e -> listening = false; partial = ""; if (e.isNotBlank() && e != "Nem értettem – próbáld újra.") toast(ctx, e) },
                onEnd = { listening = false }
            )
        }
    }

    fun ask(text: String) {
        val t = text.trim()
        if (t.isEmpty() || running) return
        input = ""; asked = true; spoken = false
        Engine.send(AppScope, chatId, t, emptyList(), "assistant")
    }

    // Indításkor rögtön figyelünk (ha van mikrofonengedély), mint egy igazi asszisztens
    LaunchedEffect(chatId) {
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startListening()
    }

    // Ha kész a válasz: felolvasás
    LaunchedEffect(running, messages.size, lastAssistant?.id) {
        if (asked && !running && lastAssistant != null && lastAssistant.content.isNotBlank() && !spoken) {
            spoken = true
            AppHost.speak?.invoke(lastAssistant.content)
        }
    }

    Box(Modifier.fillMaxSize().background(Color(0x661E1C17)).clickable(remember { MutableInteractionSource() }, indication = null) { onClose() }) {
        Surface(
            color = Pal.surface, shape = RoundedCornerShape(28.dp), shadowElevation = 12.dp,
            modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().imePadding()
                .padding(horizontal = 10.dp, vertical = 12.dp).fillMaxWidth()
                .clip(RoundedCornerShape(28.dp)).clickable(remember { MutableInteractionSource() }, indication = null) { }
        ) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(32.dp).clip(CircleShape).background(Pal.accentSoft), contentAlignment = Alignment.Center) {
                        Text(agent.emoji.ifBlank { "⚡" }, fontSize = 16.sp)
                    }
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f)) {
                        Text("TreeAI asszisztens", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                        Text("${agent.name} · hang és írás", fontSize = 11.5.sp, color = Pal.muted)
                    }
                    IconButton(onClick = { onExpand(chatId) }, modifier = Modifier.size(34.dp)) {
                        Icon(Icons.Rounded.OpenInFull, "Megnyitás az appban", tint = Pal.textSoft, modifier = Modifier.size(19.dp))
                    }
                    IconButton(onClick = onClose, modifier = Modifier.size(34.dp)) {
                        Icon(Icons.Rounded.Close, "Bezárás", tint = Pal.textSoft, modifier = Modifier.size(21.dp))
                    }
                }

                // Beszélgetés
                Column(Modifier.fillMaxWidth().heightIn(max = 340.dp).verticalScroll(rememberScrollState()).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!asked && !listening) {
                        Text("Mit segíthetek?", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.padding(top = 6.dp))
                        Text("Kérdezz az időjárásról, nyiss meg egy appot, nézd meg a naptáradat, olvasd fel a leveleidet, indíts hívást – vagy bármi mást, amit a TreeAI tud.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp, modifier = Modifier.padding(top = 2.dp))
                    }
                    lastUser?.let { u ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            Surface(color = Pal.accentSoft, shape = RoundedCornerShape(18.dp, 18.dp, 5.dp, 18.dp)) {
                                Text(u.content, fontSize = 14.5.sp, color = Pal.text, lineHeight = 20.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
                            }
                        }
                    }
                    if (listening) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp)
                            Spacer(Modifier.width(8.dp))
                            Text(partial.ifBlank { "Hallgatom…" }, fontSize = 15.sp, color = if (partial.isBlank()) Pal.muted else Pal.text)
                        }
                    }
                    if (running) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp)
                            Spacer(Modifier.width(8.dp))
                            Text(tool ?: "Gondolkodom…", fontSize = 13.5.sp, color = Pal.accentStrong)
                        }
                    }
                    if (stream.isNotBlank()) MarkdownText(stream, fontSize = 15.sp, onLink = { openUrl(ctx, it) })
                    else lastAssistant?.let { m ->
                        Column {
                            MarkdownText(m.content, fontSize = 15.sp, onLink = { openUrl(ctx, it) })
                            if (m.error.isNotBlank()) Text("⚠ ${m.error}", fontSize = 12.5.sp, color = Pal.danger, modifier = Modifier.padding(top = 4.dp))
                            Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Surface(color = Pal.surface2, shape = RoundedCornerShape(16.dp), modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { AppHost.speak?.invoke(m.content) }) {
                                    Text("🔊 Felolvasás", fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp))
                                }
                                Surface(color = Pal.surface2, shape = RoundedCornerShape(16.dp), modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { onExpand(chatId) }) {
                                    Text("Megnyitás az appban", fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp))
                                }
                            }
                        }
                    }
                }

                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    // Nagy mikrofon gomb
                    Box(
                        Modifier.size(52.dp).clip(CircleShape).background(if (listening) Pal.danger else Pal.accent).clickable {
                            if (listening) { Voice.stop(); listening = false } else startListening()
                        },
                        contentAlignment = Alignment.Center
                    ) { Icon(Icons.Rounded.Mic, "Beszéd", tint = Color.White, modifier = Modifier.size(25.dp)) }

                    Spacer(Modifier.width(10.dp))
                    Surface(color = Pal.surface2, shape = RoundedCornerShape(26.dp), modifier = Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = 6.dp, end = 4.dp)) {
                            TextField(
                                value = input, onValueChange = { input = it },
                                placeholder = { Text("Vagy írd be…", fontSize = 14.5.sp, color = Pal.muted.copy(alpha = 0.8f)) },
                                maxLines = 3,
                                colors = TextFieldDefaults.colors(
                                    focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                                    cursorColor = Pal.accent, focusedTextColor = Pal.text, unfocusedTextColor = Pal.text
                                ),
                                textStyle = TextStyle(fontSize = 15.sp),
                                modifier = Modifier.weight(1f)
                            )
                            Box(
                                Modifier.size(38.dp).clip(CircleShape).background(if (input.isNotBlank() && !running) Pal.accent else Pal.border)
                                    .clickable(enabled = input.isNotBlank() && !running) { ask(input) },
                                contentAlignment = Alignment.Center
                            ) { Icon(Icons.Rounded.Send, "Küldés", tint = Color.White, modifier = Modifier.size(18.dp)) }
                        }
                    }
                }
            }
        }
    }
}
