package hu.treeai.android

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.Minimize
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.agent.Engine
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.IntentFactory
import hu.treeai.android.ui.toast
import hu.treeai.android.ui.ChatModelPickerDialog
import hu.treeai.android.ui.ChatReasoningDialog
import hu.treeai.android.ui.ReasoningBlock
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
 * Lebegő Quick Chat – a telefonos „Gemini-ovális”: a képernyő alján egy lapos, lekerekített
 * kártya, ami fölötte mutatja a beszélgetést. A TreeAI beállításaiban kiválasztott TreeBit
 * (alapból Bit) válaszol, ugyanazzal a motorral, mint a főapp: internetes keresés, eszközök,
 * több üzenet egymás után, fájlok a válaszban. Kinagyítva a főapp nyílik meg ugyanabban a chatben.
 */
class QuickChatActivity : ComponentActivity() {
    override fun onResume() {
        super.onResume()
        FloatingBubbleService.setQuickVisible(true)
    }
    override fun onPause() {
        FloatingBubbleService.setQuickVisible(false)
        super.onPause()
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            TreeAITheme {
                QuickChatScreen(
                    onClose = { finish() },
                    onMinimize = {
                        /* 1.0.18: „–” – a Quick Chat bezárul, és kerek buborékként a képernyőn marad. */
                        if (FloatingBubbleService.collapse(this)) finish()
                        else {
                            toast(this, "Engedélyezd, hogy a TreeAI más appok fölött is megjelenhessen – utána a buborék megjelenik.")
                            FloatingBubbleService.requestPermission(this)
                        }
                    },
                    onExpand = { chatId ->
                        val i = Intent(this, MainActivity::class.java).apply {
                            putExtra(IntentFactory.EXTRA_CHAT_ID, chatId)
                            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                        }
                        startActivity(i)
                        finish()
                    }
                )
                LinkChooserHost()
            }
        }
    }
}

@Composable
private fun QuickChatScreen(onClose: () -> Unit, onMinimize: () -> Unit, onExpand: (String) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val s = Db.settings.value
    val agent = remember { Db.agent(s.quickChatAgentId) ?: Db.bit() }
    val chatId = remember {
        val latest = Db.chatsOf(agent.id).maxByOrNull { it.updatedAt }
        if (latest != null && System.currentTimeMillis() - latest.updatedAt < 15 * 60_000L) latest.id else Db.newChat(agent.id).id
    }
    val chat = Db.chat(chatId)
    val messages = chat?.messages ?: emptyList()
    val running = Engine.isRunning(chatId)
    val stream = Engine.streamingText[chatId].orEmpty()
    val liveReasoning = Engine.streamingReasoning[chatId].orEmpty()
    val tool = Engine.activeTool[chatId]
    var input by remember { mutableStateOf("") }
    var listening by remember { mutableStateOf(false) }
    var voiceBase by remember { mutableStateOf("") }
    var modelOpen by remember { mutableStateOf(false) }
    var reasoningOpen by remember { mutableStateOf(false) }
    var customModel by remember(chat?.id) { mutableStateOf(chat?.model.orEmpty()) }
    val effectiveModel = chat?.let { Engine.selectedModel(it, agent, s) }.orEmpty()
    val listState = rememberLazyListState()

    LaunchedEffect(messages.size, stream.length, running) {
        val n = messages.size + (if (stream.isNotEmpty() || running) 1 else 0)
        if (n > 0) runCatching { listState.animateScrollToItem((n - 1).coerceAtLeast(0)) }
    }

    fun send() {
        val text = input.trim()
        if (text.isEmpty()) return
        // 1.0.8: futó válasz közben a küldés közbeszólás (steering) – az új üzenettel folytatja.
        input = ""
        Engine.send(AppScope, chatId, text, emptyList(), "quick")
    }

    Box(Modifier.fillMaxSize().background(Color(0x4D1E1C17)).clickable(remember { MutableInteractionSource() }, indication = null) { onClose() }) {
        Surface(
            color = Pal.surface,
            shape = RoundedCornerShape(28.dp),
            shadowElevation = 12.dp,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding().imePadding().statusBarsPadding()
                .padding(horizontal = 10.dp, vertical = 10.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(28.dp))
                .clickable(remember { MutableInteractionSource() }, indication = null) { }
        ) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                // Fejléc
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(30.dp).clip(RoundedCornerShape(15.dp)).background(Pal.accentSoft), contentAlignment = Alignment.Center) {
                        Text(agent.emoji.ifBlank { "⚡" }, fontSize = 15.sp)
                    }
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f)) {
                        Text("Quick Chat", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                        Text("${agent.emoji} ${agent.name} · ${chat?.model.orEmpty().ifBlank { effectiveModel }} · internetes keresés és eszközök bekapcsolva".trim(), fontSize = 11.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.clickable { customModel = chat?.model.orEmpty(); modelOpen = true })
                    }
                    IconButton(onClick = { reasoningOpen = true }, modifier = Modifier.size(34.dp)) {
                        Icon(Icons.Rounded.Psychology, "Gondolkodási szint", tint = if (chat?.reasoning.isNullOrBlank()) Pal.muted else Pal.accent, modifier = Modifier.size(19.dp))
                    }
                    IconButton(onClick = { onExpand(chatId) }, modifier = Modifier.size(34.dp)) {
                        Icon(Icons.Rounded.OpenInFull, "Kinagyítás", tint = Pal.textSoft, modifier = Modifier.size(19.dp))
                    }
                    IconButton(onClick = onMinimize, modifier = Modifier.size(34.dp)) {
                        Icon(Icons.Rounded.Minimize, "Összecsukás buborékká", tint = Pal.textSoft, modifier = Modifier.size(19.dp))
                    }
                    IconButton(onClick = onClose, modifier = Modifier.size(34.dp)) {
                        Icon(Icons.Rounded.Close, "Bezárás", tint = Pal.textSoft, modifier = Modifier.size(21.dp))
                    }
                }

                // Beszélgetés
                if (messages.isEmpty() && !running) {
                    Text(
                        "Kérdezz bármit – kereshetek a neten, számolhatok, jegyzetet írhatok, fájlt készíthetek. A válasz több üzenetben is jöhet, ahogy egy munkatárs írna.",
                        fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp, modifier = Modifier.padding(horizontal = 4.dp, vertical = 12.dp)
                    )
                } else {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp).padding(top = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        contentPadding = PaddingValues(vertical = 4.dp)
                    ) {
                        itemsIndexed(messages) { _, m ->
                            when (m.role) {
                                "user" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                    Surface(color = Pal.accentSoft, shape = RoundedCornerShape(18.dp, 18.dp, 5.dp, 18.dp)) {
                                        Text(m.content, fontSize = 14.sp, color = Pal.text, lineHeight = 20.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp))
                                    }
                                }
                                "assistant" -> if (m.content.isNotBlank() || m.reasoning.isNotBlank()) {
                                    Column(Modifier.fillMaxWidth()) {
                                        if (m.reasoning.isNotBlank()) ReasoningBlock(m.reasoning, modifier = Modifier.padding(bottom = 3.dp))
                                        MarkdownText(m.content, fontSize = 14.sp, onLink = { openUrl(ctx, it) })
                                        if (m.error.isNotBlank()) Text("⚠ ${m.error}", fontSize = 12.sp, color = Pal.danger)
                                    }
                                }
                                "info" -> if (m.content.isNotBlank()) Text(m.content, fontSize = 12.sp, color = Pal.muted)
                                else -> {}
                            }
                        }
                        if (running || stream.isNotEmpty()) {
                            item {
                                Column(Modifier.fillMaxWidth()) {
                                    if (liveReasoning.isNotBlank()) ReasoningBlock(liveReasoning, live = true, modifier = Modifier.padding(bottom = 3.dp))
                                    tool?.let {
                                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 4.dp)) {
                                            CircularProgressIndicator(Modifier.size(11.dp), color = Pal.accent, strokeWidth = 1.4.dp)
                                            Spacer(Modifier.width(6.dp))
                                            Text(it, fontSize = 12.sp, color = Pal.accentStrong)
                                        }
                                    }
                                    if (stream.isNotBlank()) MarkdownText(stream, fontSize = 14.sp, onLink = { openUrl(ctx, it) })
                                    else if (tool == null && liveReasoning.isBlank()) Row(verticalAlignment = Alignment.CenterVertically) {
                                        CircularProgressIndicator(Modifier.size(12.dp), color = Pal.accent, strokeWidth = 1.4.dp)
                                        Spacer(Modifier.width(6.dp))
                                        Text("Gondolkodom…", fontSize = 12.5.sp, color = Pal.muted)
                                    }
                                }
                            }
                        }
                    }
                }

                // Beíró – lapos ovális
                Spacer(Modifier.height(8.dp))
                Surface(color = Pal.surface2, shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = 6.dp, end = 4.dp)) {
                        TextField(
                            value = input, onValueChange = { input = it },
                            placeholder = { Text(if (running) "Közbeszólás…" else "Kérdezz bármit…", fontSize = 14.5.sp, color = Pal.muted.copy(alpha = 0.8f)) },
                            maxLines = 4,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                            keyboardActions = KeyboardActions(onSend = { send() }),
                            colors = TextFieldDefaults.colors(
                                focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                                cursorColor = Pal.accent, focusedTextColor = Pal.text, unfocusedTextColor = Pal.text
                            ),
                            textStyle = TextStyle(fontSize = 15.sp),
                            modifier = Modifier.weight(1f)
                        )
                        IconButton(onClick = {
                            if (listening) { Voice.stop(); listening = false; return@IconButton }
                            scope.launch {
                                val ok = runCatching { AppHost.requestMicPermission?.invoke() }.getOrNull() ?: true
                                if (!ok) { toast(ctx, "Beszédleíráshez mikrofonengedély kell."); return@launch }
                                listening = true
                                voiceBase = input
                                Voice.listen(ctx,
                                    onPartial = { p -> input = listOf(voiceBase, p).filter { it.isNotBlank() }.joinToString(" ") },
                                    onResult = { r -> input = listOf(voiceBase, r).filter { it.isNotBlank() }.joinToString(" ") },
                                    onError = { e -> if (e.isNotBlank()) toast(ctx, e) },
                                    onEnd = { listening = false }
                                )
                            }
                        }, modifier = Modifier.size(38.dp)) {
                            Icon(Icons.Rounded.Mic, "Beszéd", tint = if (listening) Pal.danger else Pal.textSoft, modifier = Modifier.size(20.dp))
                        }
                        // 1.0.8: futás közben is küldhető közbeszólás; a Leállítás külön gomb.
                        if (running) {
                            IconButton(onClick = { Engine.stop(chatId) }, modifier = Modifier.size(38.dp)) {
                                Icon(Icons.Rounded.Stop, "Leállítás", tint = Pal.danger, modifier = Modifier.size(21.dp))
                            }
                        }
                        Box(
                            Modifier.size(40.dp).clip(RoundedCornerShape(20.dp)).background(if (input.isNotBlank()) Pal.accent else Pal.border)
                                .clickable(enabled = input.isNotBlank()) { send() },
                            contentAlignment = Alignment.Center
                        ) { Icon(Icons.Rounded.Send, if (running) "Közbeszólás" else "Küldés", tint = Color.White, modifier = Modifier.size(19.dp)) }
                    }
                }
            }
        }
    }
    if (modelOpen && chat != null) ChatModelPickerDialog(chat, title = "Gyors chat modellje", onDismiss = { modelOpen = false })
    if (reasoningOpen && chat != null) ChatReasoningDialog(chat, onDismiss = { reasoningOpen = false })
}
