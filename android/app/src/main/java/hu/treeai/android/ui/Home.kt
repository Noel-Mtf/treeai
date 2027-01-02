package hu.treeai.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.CallSplit
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Group
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.InsertDriveFile
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PictureAsPdf
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.SaveAlt
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.Undo
import androidx.compose.ui.layout.ContentScale
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.agent.Engine
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.ChatSearch
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.core.fmtUsdFine
import hu.treeai.android.data.Db
import hu.treeai.android.export.ChatImage
import hu.treeai.android.export.ChatPdf
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.llm.Providers
import hu.treeai.android.model.Agent
import hu.treeai.android.model.Attachment
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import hu.treeai.android.model.Plan
import hu.treeai.android.model.ToolTrace
import hu.treeai.android.sync.GroupHub
import hu.treeai.android.undo.UndoActions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Cím megnyitása. 1.0.18: nem rögtön a rendszer böngészője – a [LinkChooser] dönt a böngésző
 * beállítása szerint (beépített / külső / kérdezzen), a `treeai://` címek pedig a beépített
 * böngésző saját oldalára visznek.
 */
fun openUrl(ctx: Context, url: String) {
    val raw = url.trim()
    if (raw.isBlank()) return
    val u = if (raw.startsWith("http://") || raw.startsWith("https://") || raw.startsWith("mailto:") || raw.startsWith("tel:") || raw.startsWith("sms:") || raw.startsWith("treeai://")) raw else "https://$raw"
    LinkChooser.open(u)
}

fun copyText(ctx: Context, label: String, text: String) {
    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    cm.setPrimaryClip(ClipData.newPlainText(label, text))
    toast(ctx, "Vágólapra másolva")
}

/* --------------------------------- főképernyő -------------------------------- */

@Composable
fun HomeScreen() {
    val agent = Db.agent(UiState.agentId) ?: Db.bit()
    val chat = UiState.currentChatId?.let { Db.chat(it) }
    // 1.0.9: keresés a megnyitott beszélgetés üzenetei között (találat + ugrás + kiemelés)
    var searchOpen by remember(chat?.id) { mutableStateOf(false) }
    var searchQuery by remember(chat?.id) { mutableStateOf("") }
    var searchIdx by remember(chat?.id) { mutableStateOf(0) }
    val hits = remember(chat?.id, chat?.messages, searchQuery) {
        if (searchQuery.isBlank()) emptyList() else ChatSearch.search(chat?.messages ?: emptyList(), searchQuery)
    }
    val hit = if (hits.isEmpty()) null else hits[searchIdx.coerceIn(0, hits.size - 1)]
    Column(Modifier.fillMaxSize().background(Pal.bg).systemBarsPadding().imePadding()) {
        TopBar()
        TabSwitch()
        AgentStrip()
        ChatBar(chat, searchOpen, onToggleSearch = {
            searchOpen = !searchOpen
            if (!searchOpen) { searchQuery = ""; searchIdx = 0 }
        })
        if (searchOpen && chat != null) {
            ChatSearchBar(
                query = searchQuery, onQuery = { searchQuery = it; searchIdx = 0 },
                count = hits.size, index = if (hit == null) -1 else searchIdx.coerceIn(0, hits.size - 1),
                onPrev = { if (hits.isNotEmpty()) searchIdx = ChatSearch.step(hits.size, searchIdx.coerceIn(0, hits.size - 1), -1) },
                onNext = { if (hits.isNotEmpty()) searchIdx = ChatSearch.step(hits.size, searchIdx.coerceIn(0, hits.size - 1), 1) },
                onClose = { searchOpen = false; searchQuery = ""; searchIdx = 0 }
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (chat == null || chat.messages.isEmpty()) {
                if (chat != null && chat.kind == "group") GroupWelcome(chat) else WelcomeBlock(agent)
            } else MessageList(chat, hit?.msgId ?: "", hit?.msgIndex ?: -1)
        }
        Composer(agent, chat)
    }
}

@Composable
private fun TopBar() {
    val ctx = LocalContext.current
    Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        IconBtn(Icons.Rounded.Menu, "Menü", { UiState.openPanel("hub") })
        Text("TreeAI", fontSize = 21.sp, fontWeight = FontWeight.Bold, color = Pal.text, letterSpacing = 0.4.sp)
        Spacer(Modifier.weight(1f))
        IconBtn(Icons.Rounded.ChatBubbleOutline, "Gyors chat", {
            runCatching { ctx.startActivity(Intent(ctx, hu.treeai.android.QuickChatActivity::class.java)) }
        })
        IconBtn(Icons.Rounded.Search, "Keresés", { UiState.openPanel("search") })
        IconBtn(Icons.Rounded.Add, "Új beszélgetés", { UiState.newChat() })
    }
}

@Composable
private fun TabSwitch() {
    Surface(color = Pal.surface2, shape = RoundedCornerShape(22.dp), border = BorderStroke(1.dp, Pal.border), modifier = Modifier.padding(horizontal = 12.dp, vertical = 2.dp).fillMaxWidth()) {
        Row(Modifier.padding(3.dp)) {
            listOf("bit" to "TreeBit", "byte" to "TreeByte").forEach { (kind, label) ->
                val sel = UiState.tab == kind
                Box(
                    Modifier.weight(1f).clip(RoundedCornerShape(19.dp)).background(if (sel) Pal.accent else Color.Transparent)
                        .clickable { UiState.selectTab(kind) }.padding(vertical = 7.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(label, color = if (sel) Color.White else Pal.textSoft, fontWeight = if (sel) FontWeight.SemiBold else FontWeight.Medium, fontSize = 13.5.sp)
                }
            }
        }
    }
}

@Composable
private fun AgentStrip() {
    val list = Db.agents.filter { it.kind == UiState.tab }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        list.forEach { a ->
            val sel = a.id == UiState.agentId
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = if (sel) Pal.accentSoft else Pal.surface,
                border = BorderStroke(1.dp, if (sel) Pal.accent else Pal.border),
                modifier = Modifier.clickable { UiState.selectAgent(a.id) }
            ) {
                Row(Modifier.padding(start = 11.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(a.emoji, fontSize = 15.sp)
                    Spacer(Modifier.width(6.dp))
                    Text(a.name, fontSize = 13.5.sp, color = if (sel) Pal.accentStrong else Pal.textSoft, fontWeight = if (sel) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1)
                }
            }
        }
        Surface(shape = RoundedCornerShape(18.dp), color = Pal.surface, border = BorderStroke(1.dp, Pal.border), modifier = Modifier.clickable { UiState.openPanel("agents") }) {
            Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Tune, contentDescription = "Ügynökök kezelése", tint = Pal.muted, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
private fun ChatBar(chat: Conversation?, searchOpen: Boolean = false, onToggleSearch: () -> Unit = {}) {
    val running = chat != null && Engine.isRunning(chat.id)
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var exporting by remember { mutableStateOf(false) }
    var exportingPdf by remember { mutableStateOf(false) }
    var modelOpen by remember { mutableStateOf(false) }
    var reasoningOpen by remember { mutableStateOf(false) }
    var groupInfoOpen by remember { mutableStateOf(false) }
    var customModel by remember(chat?.id) { mutableStateOf(chat?.model.orEmpty()) }
    val agent = chat?.let { Db.agent(it.agentId) }
    val effectiveModel = chat?.let { Engine.selectedModel(it, agent ?: Db.bit(), Db.settings.value) }.orEmpty()
    Column {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).clickable { UiState.openPanel("history") }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.History, contentDescription = null, tint = Pal.muted, modifier = Modifier.size(15.dp))
                Spacer(Modifier.width(6.dp))
                Text(chat?.title ?: "Új beszélgetés", fontSize = 13.sp, color = Pal.textSoft, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (chat != null && chat.kind == "group") {
                    Spacer(Modifier.width(6.dp))
                    Tag("Csoport")
                }
                Icon(Icons.Rounded.ExpandMore, contentDescription = "Előzmények", tint = Pal.muted, modifier = Modifier.size(16.dp))
            }
            if (chat != null && chat.kind == "group") {
                IconBtn(Icons.Rounded.Group, "Csoport adatai (kód, tagok)", { groupInfoOpen = true }, tint = Pal.accent, size = 34.dp)
            }
            if (chat != null && chat.kind != "group") {
                IconBtn(Icons.Rounded.Call, "Hívás – TreeAI Live", { UiState.openPanel("live") }, tint = Pal.accent, size = 34.dp)
            }
            if (chat != null) {
                Surface(color = if (chat.model.isBlank()) Color.Transparent else Pal.accentSoft, shape = RoundedCornerShape(12.dp), border = BorderStroke(1.dp, Pal.border), modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable { customModel = chat.model; modelOpen = true }) {
                    Text(Providers.labelFor(chat.model.ifBlank { effectiveModel }, Db.settings.value), fontSize = 11.sp, color = if (chat.model.isBlank()) Pal.muted else Pal.accentStrong, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 7.dp, vertical = 5.dp))
                }
                // 1.0.8: chatenkénti gondolkodási szint (a kék szín azt jelzi, hogy nem „Alap”)
                IconBtn(Icons.Rounded.Psychology, "Gondolkodási szint", { reasoningOpen = true }, tint = if (chat.reasoning.isNotBlank()) Pal.accent else Pal.muted, size = 32.dp)
                // 1.0.9: keresés a beszélgetés üzenetei között
                IconBtn(Icons.Rounded.Search, "Keresés a beszélgetésben", onToggleSearch, tint = if (searchOpen) Pal.accent else Pal.muted, size = 34.dp)
            }
            if (chat != null && chat.messages.isNotEmpty()) IconBtn(Icons.Rounded.SaveAlt, "Beszélgetés mentése képként", {
                if (exporting) return@IconBtn
                exporting = true
                val c = Db.chat(chat.id) ?: run { exporting = false; return@IconBtn }
                val agentName = Db.agent(c.agentId)?.name.orEmpty()
                scope.launch {
                    val msg = runCatching {
                        val bmp = withContext(Dispatchers.Default) { ChatImage.renderConversation(c, agentName) }
                        withContext(Dispatchers.IO) { ChatImage.saveToGallery(ctx, bmp, "treeai-beszelgetes") }
                    }.getOrElse { "A kép mentése nem sikerült: ${it.message}" }
                    exporting = false
                    toast(ctx, msg)
                }
            }, tint = Pal.muted, size = 34.dp)
            if (chat != null && chat.messages.isNotEmpty()) IconBtn(Icons.Rounded.PictureAsPdf, "Beszélgetés mentése PDF-ként", {
                if (exportingPdf) return@IconBtn
                exportingPdf = true
                val c = Db.chat(chat.id) ?: run { exportingPdf = false; return@IconBtn }
                val agentName = Db.agent(c.agentId)?.name.orEmpty()
                scope.launch {
                    val msg = runCatching {
                        val doc = withContext(Dispatchers.Default) { ChatPdf.build(c, agentName) }
                        withContext(Dispatchers.IO) { ChatPdf.save(ctx, doc, "treeai-beszelgetes") }
                    }.getOrElse { "A PDF mentése nem sikerült: ${it.message}" }
                    exportingPdf = false
                    toast(ctx, msg)
                }
            }, tint = Pal.muted, size = 34.dp)
            if (running) TextButton(onClick = { chat?.let { Engine.stop(it.id) } }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)) {
                Text("Leállítás", color = Pal.danger, fontSize = 13.sp, fontWeight = FontWeight.Medium)
            }
        }
        DividerLine()
    }
    if (modelOpen && chat != null) ChatModelPickerDialog(chat, onDismiss = { modelOpen = false })
    if (reasoningOpen && chat != null) ChatReasoningDialog(chat, onDismiss = { reasoningOpen = false })
    if (groupInfoOpen && chat != null) GroupInfoDialog(chat, onDismiss = { groupInfoOpen = false })
}

/** Keresősáv a beszélgetés fölött: kifejezés, találat-számláló, előző/következő, bezárás. */
@Composable
private fun ChatSearchBar(query: String, onQuery: (String) -> Unit, count: Int, index: Int, onPrev: () -> Unit, onNext: () -> Unit, onClose: () -> Unit) {
    Surface(color = Pal.surface2, modifier = Modifier.fillMaxWidth()) {
        Column {
            Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 2.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = query, onValueChange = onQuery,
                    placeholder = { Text("Keresés az üzenetek között…", color = Pal.muted.copy(alpha = 0.75f), fontSize = 13.5.sp) },
                    singleLine = true, shape = RoundedCornerShape(18.dp),
                    textStyle = TextStyle(fontSize = 14.sp, color = Pal.text),
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.bg, unfocusedContainerColor = Pal.bg, cursorColor = Pal.accent),
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(4.dp))
                Text(if (query.isBlank()) "" else if (count == 0) "0 / 0" else "${index + 1} / $count", fontSize = 12.sp, color = if (query.isNotBlank() && count == 0) Pal.danger else Pal.muted, maxLines = 1, modifier = Modifier.widthIn(min = 34.dp))
                IconBtn(Icons.Rounded.KeyboardArrowUp, "Előző találat", onPrev, tint = if (count > 0) Pal.textSoft else Pal.muted.copy(alpha = 0.4f), size = 34.dp)
                IconBtn(Icons.Rounded.KeyboardArrowDown, "Következő találat", onNext, tint = if (count > 0) Pal.textSoft else Pal.muted.copy(alpha = 0.4f), size = 34.dp)
                IconBtn(Icons.Rounded.Close, "Keresés bezárása", onClose, tint = Pal.muted, size = 34.dp)
            }
            DividerLine()
        }
    }
}

/* ------------------------------ üdvözlő képernyő ----------------------------- */

@Composable
private fun WelcomeBlock(agent: Agent) {
    val ctx = LocalContext.current
    val s = Db.settings.value
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(18.dp))
        Box(Modifier.size(76.dp).clip(CircleShape).background(Pal.accentSoft), contentAlignment = Alignment.Center) {
            Text(agent.emoji, fontSize = 36.sp)
        }
        Spacer(Modifier.height(12.dp))
        Text(agent.name, fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
        if (agent.tagline.isNotBlank()) Text(agent.tagline, fontSize = 14.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
        Spacer(Modifier.height(18.dp))

        if (!Providers.hasKey(s)) {
            SectionCard(color = Pal.accentSoft) {
                Text("Először add meg a modell API-kulcsát", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
                Text("A Beállításokban válaszd ki a szolgáltatót (OpenAI, Anthropic, Google Gemini, DeepSeek, Groq, OpenRouter, Mistral, xAI, NVIDIA NIM, Together, Fireworks, Cerebras, Perplexity…), és csak a kulcsot kell beírnod – a végpontot és a modelllistát a TreeAI hozza. Helyi modellnél (Ollama, LM Studio) nem kell kulcs.", fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp, modifier = Modifier.padding(top = 4.dp, bottom = 8.dp))
                PrimaryButton("Beállítások megnyitása", { UiState.openPanel("settings") })
            }
            Spacer(Modifier.height(14.dp))
        }

        Text("Miben segíthetek?", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(bottom = 8.dp))
        val ideas = if (agent.kind == "bit") listOf(
            "Mi történt ma a világban?",
            "Időjárás most az én helyemen",
            "Írj egy jegyzetet a mai teendőimről",
            "Számold ki: 17% borravaló 12 400 Ft-ra"
        ) else listOf(
            "Nyisd meg az example.com oldalt és foglald össze",
            "Készíts jegyzetet a projekt ötleteimből",
            "Keress rá: Android 15 újdonságok",
            "Mentsd el ezt a tudásbázisba: …"
        )
        ideas.forEach { idea ->
            Surface(
                shape = RoundedCornerShape(14.dp), color = Pal.surface, border = BorderStroke(1.dp, Pal.border),
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp).clickable { UiState.composer = idea }
            ) {
                Text(idea, fontSize = 14.sp, color = Pal.textSoft, modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp))
            }
        }
        if (Providers.hasKey(s)) {
            Spacer(Modifier.height(10.dp))
            Text("Modell: ${Providers.labelFor("", s)}", fontSize = 12.sp, color = Pal.muted)
        }
    }
}

/* --------------------------------- üzenetlista ------------------------------- */

@Composable
private fun MessageList(chat: Conversation, hitId: String = "", hitIndex: Int = -1) {
    val st = rememberLazyListState()
    val running = Engine.isRunning(chat.id)
    val stream = Engine.streamingText[chat.id].orEmpty()
    val liveReasoning = Engine.streamingReasoning[chat.id].orEmpty()
    val tool = Engine.activeTool[chat.id]
    val count = chat.messages.size
    LaunchedEffect(count, running) {
        val n = st.layoutInfo.totalItemsCount
        if (n > 0) runCatching { st.animateScrollToItem(n - 1) }
    }
    // 1.0.9: keresésnél a találat üzenetére ugrunk
    LaunchedEffect(hitId, hitIndex) {
        if (hitId.isNotBlank() && hitIndex >= 0) runCatching { st.animateScrollToItem(hitIndex.coerceAtLeast(0)) }
    }
    LazyColumn(
        state = st, modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        items(chat.messages, key = { it.id }) { m -> MessageItem(m, chat, running, highlighted = hitId.isNotBlank() && m.id == hitId) }
        if (running) item(key = "streaming") { StreamingItem(stream, tool, liveReasoning) }
        item(key = "tail") { Spacer(Modifier.height(2.dp)) }
    }
}

@Composable
private fun AttachmentChip(a: Attachment, onRemove: (() -> Unit)? = null) {
    Surface(color = Pal.surface2, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, Pal.border)) {
        Row(Modifier.padding(start = 8.dp, end = if (onRemove != null) 2.dp else 8.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (a.kind == "image") Icons.Rounded.Image else Icons.Rounded.InsertDriveFile, contentDescription = null, tint = Pal.muted, modifier = Modifier.size(14.dp))
            Spacer(Modifier.width(5.dp))
            Text(a.name, fontSize = 12.sp, color = Pal.textSoft, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 170.dp))
            if (onRemove != null) IconButton(onClick = onRemove, modifier = Modifier.size(26.dp)) {
                Icon(Icons.Rounded.Stop, contentDescription = "Eltávolítás", tint = Pal.muted, modifier = Modifier.size(13.dp))
            }
        }
    }
}

@Composable
private fun MessageItem(m: Message, chat: Conversation, running: Boolean, highlighted: Boolean = false) {
    val ctx = LocalContext.current
    // 1.0.9: a keresés találata kiemelve (a buborék mögött halvány akcentus-sáv)
    val wrap = if (highlighted) Modifier.fillMaxWidth().background(Pal.accentSoft, RoundedCornerShape(16.dp)).padding(6.dp) else Modifier.fillMaxWidth()
    Box(wrap) {
    when (m.role) {
        "user" -> {
            // 1.0.10: csoportos chatben az idegen üzenet balra, a küldő nevével jelenik meg; a saját jobbra.
            val inGroup = chat.kind == "group"
            val mine = !inGroup || m.senderId.isBlank() || m.senderId == chat.memberId
            Column(Modifier.fillMaxWidth(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
                if (inGroup) {
                    Text(
                        if (mine) "Te" else m.senderName.ifBlank { "Tag" },
                        fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold,
                        color = if (mine) Pal.muted else Pal.accentStrong,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                    )
                }
                Surface(
                    color = if (mine) Pal.accentSoft else Pal.surface,
                    shape = if (mine) RoundedCornerShape(18.dp, 18.dp, 5.dp, 18.dp) else RoundedCornerShape(18.dp, 18.dp, 18.dp, 5.dp),
                    border = if (mine) null else BorderStroke(1.dp, Pal.border),
                    modifier = Modifier.widthIn(max = 330.dp)
                ) {
                    Column(Modifier.padding(horizontal = 13.dp, vertical = 9.dp)) {
                        if (m.attachments.isNotEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(bottom = if (m.content.isNotBlank()) 6.dp else 0.dp)) {
                                m.attachments.forEach { a -> AttachmentChip(a) }
                            }
                        }
                        if (m.content.isNotBlank()) Text(m.content, fontSize = 15.sp, color = Pal.text, lineHeight = 21.sp)
                    }
                }
                if (m.via == "live") Tag("TreeAI Live", color = Pal.accentSoft, textColor = Pal.accentStrong)
                if (!inGroup) {
                        if (m.content.isNotBlank() || m.attachments.isNotEmpty()) IconBtn(Icons.Rounded.CallSplit, "Elágazás innen", { branchFrom(ctx, chat.id, m.id) }, tint = Pal.muted, size = 30.dp)
                    }
                }
            }
        "info" -> Text(m.content, fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp))
        "system" -> Unit
        else -> {
            val isLast = chat.messages.lastOrNull { it.role == "assistant" }?.id == m.id
            val scope = rememberCoroutineScope()
            val agentName = Db.agent(chat.agentId)?.name.orEmpty()
            val inGroup = chat.kind == "group"
            Column(Modifier.fillMaxWidth()) {
                if (m.via == "live") Tag("TreeAI Live", color = Pal.accentSoft, textColor = Pal.accentStrong)
                if (inGroup) {
                    Text(
                        "🤖 " + m.senderName.ifBlank { agentName.ifBlank { "TreeAI" } },
                        fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong,
                        modifier = Modifier.padding(horizontal = 2.dp, vertical = 2.dp)
                    )
                }
                if (m.tools.isNotEmpty()) ToolChips(m.tools, chat.id, m.id)
                if (m.plan != null) PlanCard(m.plan, m.id, chat.id)
                if (m.reasoning.isNotBlank()) ReasoningBlock(m.reasoning, modifier = Modifier.padding(bottom = 4.dp))
                if (m.content.isNotBlank()) MarkdownText(m.content, onLink = { openUrl(ctx, it) })
                m.attachments.filter { it.kind == "image" && it.path.isNotBlank() }.forEach { a ->
                    // 1.0.5: a generált (vagy feltöltött) kép kártyaként jelenik meg, „Megnyitás a festőben” gombbal.
                    Surface(shape = RoundedCornerShape(16.dp), color = Pal.surface, border = BorderStroke(1.dp, Pal.border), modifier = Modifier.fillMaxWidth().padding(top = 6.dp)) {
                        Column(Modifier.padding(8.dp)) {
                            coil.compose.AsyncImage(
                                model = java.io.File(a.path), contentDescription = a.name,
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.fillMaxWidth().heightIn(max = 340.dp).clip(RoundedCornerShape(12.dp)).background(Pal.bg)
                            )
                            Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(a.name, fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                PillButton("🎨 Megnyitás a festőben", { UiState.openPanel("paint", a.path) })
                            }
                        }
                    }
                }
                val cardJson = m.tools.lastOrNull { it.card.isNotBlank() }?.card
                if (!cardJson.isNullOrBlank()) ChatCard(cardJson)
                if (m.error.isNotBlank()) Text("⚠ ${m.error}", fontSize = 13.sp, color = Pal.danger, modifier = Modifier.padding(top = 6.dp))
                val meta = buildList {
                    if (m.model.isNotBlank()) add(Providers.displayModel(m.model))
                    if (m.tokensIn + m.tokensOut > 0) add("${m.tokensIn}↑ ${m.tokensOut}↓")
                    if (m.costUsd > 0.0) add(fmtUsdFine(m.costUsd))
                    if (m.createdAt > 0) add(fmtDateTime(m.createdAt).substringAfter(" "))
                }
                Row(Modifier.fillMaxWidth().padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(meta.joinToString(" · "), fontSize = 11.sp, color = Pal.muted, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (m.content.isNotBlank()) IconBtn(Icons.Rounded.ContentCopy, "Másolás", { copyText(ctx, "TreeAI válasz", m.content) }, tint = Pal.muted, size = 32.dp)
                    if (m.content.isNotBlank() && !inGroup) IconBtn(Icons.Rounded.CallSplit, "Elágazás innen", { branchFrom(ctx, chat.id, m.id) }, tint = Pal.muted, size = 32.dp)
                    if (m.content.isNotBlank()) IconBtn(Icons.Rounded.SaveAlt, "Üzenet mentése képként", {
                        scope.launch {
                            val msg = runCatching {
                                val bmp = withContext(Dispatchers.Default) { ChatImage.renderMessage(m, agentName) }
                                withContext(Dispatchers.IO) { ChatImage.saveToGallery(ctx, bmp, "treeai-uzenet") }
                            }.getOrElse { "A kép mentése nem sikerült: ${it.message}" }
                            toast(ctx, msg)
                        }
                    }, tint = Pal.muted, size = 32.dp)
                    if (isLast && !running && !inGroup) IconBtn(Icons.Rounded.Refresh, "Újragenerálás", { Engine.regenerate(AppScope, chat.id) }, tint = Pal.muted, size = 32.dp)
                }
            }
        }
    }
    }
}

/** Elágazás a megadott üzenettől: új beszélgetés nyílik, az eredeti megmarad. */
private fun branchFrom(ctx: Context, chatId: String, msgId: String) {
    val id = Engine.branchChat(chatId, msgId)
    if (id == null) toast(ctx, "Az elágazás nem sikerült.") else {
        UiState.openChat(id)
        toast(ctx, "Új ág nyílt meg – az eredeti beszélgetés megmarad")
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ToolChips(traces: List<ToolTrace>, chatId: String = "", msgId: String = "") {
    val ctx = LocalContext.current
    var open by remember(traces.size) { mutableStateOf(false) }
    fun undoAt(idx: Int, t: ToolTrace) {
        val res = UndoActions.revert(t.undoId)
        val c = Db.chat(chatId)
        if (c != null) {
            val msgs = c.messages.map { mm ->
                if (mm.id == msgId) mm.copy(tools = mm.tools.mapIndexed { i, x -> if (i == idx) x.copy(reverted = true) else x }) else mm
            }
            Db.saveChat(c.copy(messages = msgs))
        }
        toast(ctx, res)
    }
    Column(Modifier.fillMaxWidth().padding(bottom = 4.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            traces.forEach { t ->
                val label = Engine.toolLabel(t.name).removeSuffix("…")
                Surface(color = Pal.surface2, shape = RoundedCornerShape(12.dp), border = BorderStroke(1.dp, Pal.border), modifier = Modifier.clickable { open = !open }) {
                    Row(Modifier.padding(horizontal = 9.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(label, fontSize = 12.sp, color = Pal.textSoft)
                        if (t.ms > 0) Text(" · ${t.ms} ms", fontSize = 11.sp, color = Pal.muted)
                        if (t.reverted) Text(" · visszavonva", fontSize = 11.sp, color = Pal.muted)
                    }
                }
            }
        }
        if (open) {
            SectionCard(modifier = Modifier.padding(top = 6.dp), color = Pal.surface) {
                traces.forEachIndexed { i, t ->
                    if (i > 0) Spacer(Modifier.height(8.dp))
                    Text(Engine.toolLabel(t.name).removeSuffix("…"), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    if (t.args.isNotBlank()) Text(t.args, fontSize = 11.5.sp, color = Pal.textSoft, fontFamily = FontFamily.Monospace, lineHeight = 16.sp, modifier = Modifier.padding(top = 2.dp))
                    if (t.result.isNotBlank()) Text(t.result, fontSize = 11.5.sp, color = Pal.muted, fontFamily = FontFamily.Monospace, lineHeight = 16.sp, modifier = Modifier.padding(top = 2.dp))
                    if (t.undoId.isNotBlank()) {
                        if (t.reverted) Text("↩ Visszavonva", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
                        else Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            IconBtn(Icons.Rounded.Undo, "Visszavonás", { undoAt(i, t) }, tint = Pal.accent, size = 30.dp)
                            Text("Visszavonás", fontSize = 12.sp, color = Pal.accentStrong, modifier = Modifier.clickable { undoAt(i, t) })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PlanCard(plan: Plan, msgId: String, chatId: String) {
    var revising by remember { mutableStateOf(false) }
    SectionCard(color = Pal.surface, modifier = Modifier.padding(bottom = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("📋", fontSize = 16.sp)
            Spacer(Modifier.width(6.dp))
            Text(plan.title.ifBlank { "Terv" }, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
            if (plan.status == "approved" && plan.steps.isNotEmpty()) {
                val doneCount = plan.steps.count { it.done }
                Tag("$doneCount / ${plan.steps.size} lépés", color = Pal.accentSoft, textColor = Pal.accentStrong)
            }
        }
        if (plan.status == "approved" && plan.steps.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            val frac = plan.steps.count { it.done }.toFloat() / plan.steps.size
            Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(Pal.surface2)) {
                Box(Modifier.fillMaxWidth(frac.coerceIn(0f, 1f)).height(4.dp).clip(RoundedCornerShape(2.dp)).background(Pal.accent))
            }
        }
        Spacer(Modifier.height(8.dp))
        plan.steps.forEachIndexed { i, s ->
            Row(Modifier.padding(vertical = 3.dp)) {
                Box(Modifier.size(22.dp).clip(CircleShape).background(if (s.done) Pal.accent else Pal.accentSoft), contentAlignment = Alignment.Center) {
                    Text(if (s.done) "✓" else "${i + 1}", fontSize = 11.5.sp, color = if (s.done) Color.White else Pal.accentStrong, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    Text(s.title, fontSize = 14.sp, color = if (s.done) Pal.muted else Pal.text, fontWeight = FontWeight.Medium)
                    if (s.detail.isNotBlank()) Text(s.detail, fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
                    if (s.tools.isNotEmpty()) {
                        Spacer(Modifier.height(3.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                            s.tools.forEach { t -> Tag(t, color = Pal.surface2, textColor = Pal.textSoft) }
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        when (plan.status) {
            "pending" -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                PrimaryButton("Terv jóváhagyása", { Engine.decidePlan(AppScope, chatId, msgId, true) })
                GhostButton("Átírás", { revising = true })
                GhostButton("Elutasítom", { Engine.decidePlan(AppScope, chatId, msgId, false) }, color = Pal.danger)
            }
            "approved" -> Tag(if (plan.steps.isNotEmpty() && plan.steps.all { it.done }) "Kész" else "Jóváhagyva")
            else -> Tag("Elutasítva", color = Pal.surface2, textColor = Pal.muted)
        }
    }
    if (revising) {
        InputDialog("Terv átírása", "Mit változtasson a terven?", "", "Átírás", multiline = true, onOk = { v ->
            if (v.isNotBlank()) Engine.revisePlan(AppScope, chatId, msgId, v.trim())
        }, onDismiss = { revising = false })
    }
}
@Composable
private fun StreamingItem(stream: String, tool: String?, reasoning: String = "") {
    Column(Modifier.fillMaxWidth()) {
        if (reasoning.isNotBlank()) ReasoningBlock(reasoning, live = true, modifier = Modifier.padding(bottom = 4.dp))
        if (!tool.isNullOrBlank()) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 6.dp)) {
                CircularProgressIndicator(Modifier.size(13.dp), color = Pal.accent, strokeWidth = 1.6.dp)
                Spacer(Modifier.width(8.dp))
                Text(tool, fontSize = 13.sp, color = Pal.accentStrong, fontWeight = FontWeight.Medium)
            }
        }
        if (stream.isNotBlank()) {
            MarkdownText(stream)
        } else if (tool.isNullOrBlank() && reasoning.isBlank()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(Modifier.size(13.dp), color = Pal.accent, strokeWidth = 1.6.dp)
                Spacer(Modifier.width(8.dp))
                Text("Gondolkodom…", fontSize = 13.sp, color = Pal.muted)
            }
        }
    }
}

/* --------------------------------- beírómező -------------------------------- */

@Composable
private fun Composer(agent: Agent, chat: Conversation?) {
    val ctx = LocalContext.current
    val running = chat != null && Engine.isRunning(chat.id)
    val settings = Db.settings.value
    val planOn = chat?.planMode ?: UiState.pendingPlanMode ?: settings.planAuto
    var listening by remember { mutableStateOf(false) }
    var voiceBase by remember { mutableStateOf("") }
    val canSend = UiState.composer.isNotBlank() || UiState.pending.isNotEmpty()

    fun togglePlan() {
        val next = !planOn
        val c = chat
        if (c != null) Db.saveChat(c.copy(planMode = next)) else UiState.pendingPlanMode = next
    }

    fun doSend() {
        val text = UiState.composer.trim()
        val atts = UiState.pending.toList()
        if (text.isEmpty() && atts.isEmpty()) return
        val c = UiState.ensureChat()
        UiState.composer = ""
        UiState.pending.clear()
        // 1.0.10: csoportos chat – titkosított Firestore-küldés; az AI a megszólításra válaszol (@Bit/@Byte/@ai).
        if (c.kind == "group") {
            val body = if (text.isNotEmpty()) text else "📎 " + atts.joinToString(", ") { it.name }
            GroupHub.send(AppScope, c.id, body, onError = { err -> toast(ctx, err) })
            return
        }
        // 1.0.8: futó válasz közben a küldés közbeszólás (steering) – az új üzenettel folytatja.
        Engine.send(AppScope, c.id, text, atts, "chat")
    }

    Surface(color = Pal.surface, shadowElevation = 0.dp, border = BorderStroke(1.dp, Pal.border)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp)) {
            if (UiState.pending.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp, vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    UiState.pending.forEach { a -> AttachmentChip(a, onRemove = { UiState.pending.remove(a) }) }
                }
            }
            // 1.0.3: az éppen megnyitott fájl a chat beírómezője fölött látszik, koppintva újra megnyílik.
            val openedNow = OpenedFiles.active()
            if (openedNow != null) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(
                        modifier = Modifier.clip(RoundedCornerShape(14.dp)).clickable { OpenedFiles.open(openedNow) },
                        color = Pal.accentSoft, shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, Pal.border)
                    ) {
                        Row(Modifier.padding(horizontal = 10.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("📂 Megnyitva: ${openedNow.name}", fontSize = 12.sp, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Spacer(Modifier.width(6.dp))
                    Text("Az AI a chatben ezt a fájlt látja és szerkeszti.", fontSize = 11.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Row(verticalAlignment = Alignment.Bottom) {
                IconBtn(Icons.Rounded.AttachFile, "Melléklet csatolása", { AppHost.pickFile?.invoke("") }, tint = Pal.textSoft)
                OutlinedTextField(
                    value = UiState.composer, onValueChange = { UiState.composer = it },
                    placeholder = { Text(
                        if (listening) "Hallgatom…"
                        else if (chat?.kind == "group" && running) "Az AI válaszol… (@Bit, @Byte vagy @ai szólítja meg)"
                        else if (chat?.kind == "group") "Írj a csoportnak… (@Bit / @Byte / @ai – az AI válaszol)"
                        else if (running) "Közbeszólás – az új üzenettel folytatja…"
                        else "Írj üzenetet…", color = Pal.muted.copy(alpha = 0.75f), fontSize = 14.5.sp) },
                    maxLines = 5, shape = RoundedCornerShape(22.dp),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    textStyle = TextStyle(fontSize = 15.sp, color = Pal.text),
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.bg, unfocusedContainerColor = Pal.bg, cursorColor = Pal.accent),
                    modifier = Modifier.weight(1f)
                )
                IconBtn(
                    Icons.Rounded.Mic, "Beszédleírás",
                    {
                        if (listening) { Voice.stop(); listening = false; return@IconBtn }
                        val base = UiState.composer
                        voiceBase = base
                        listening = true
                        AppScope.launch {
                            val ok = runCatching { AppHost.requestMicPermission?.invoke() }.getOrNull() ?: true
                            if (!ok) { listening = false; toast(ctx, "Mikrofonengedély nélkül nem lehet beszélni."); return@launch }
                            Voice.listen(
                                ctx,
                                onPartial = { p -> UiState.composer = listOf(voiceBase, p).filter { it.isNotBlank() }.joinToString(" ") },
                                onResult = { r -> UiState.composer = listOf(voiceBase, r).filter { it.isNotBlank() }.joinToString(" ") },
                                onError = { e -> toast(ctx, e) },
                                onEnd = { listening = false }
                            )
                        }
                    },
                    tint = if (listening) Pal.danger else Pal.textSoft
                )
                // 1.0.8: futás közben is küldhető közbeszólás; a Leállítás külön gomb.
                if (running) {
                    IconBtn(Icons.Rounded.Stop, "Leállítás", { chat?.let { Engine.stop(it.id) } }, tint = Pal.danger)
                }
                Surface(
                    color = if (canSend) Pal.accent else Pal.surface2, shape = CircleShape,
                    modifier = Modifier.padding(2.dp).size(40.dp).clip(CircleShape).clickable(enabled = canSend) { doSend() }
                ) {
                    Box(contentAlignment = Alignment.Center) { Icon(Icons.Rounded.Send, contentDescription = if (running) "Közbeszólás" else "Küldés", tint = if (canSend) Color.White else Pal.muted, modifier = Modifier.size(19.dp)) }
                }
            }
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 6.dp, top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Surface(
                    shape = RoundedCornerShape(14.dp), color = if (planOn) Pal.accentSoft else Color.Transparent,
                    border = BorderStroke(1.dp, if (planOn) Pal.accent else Pal.border), modifier = Modifier.clickable { togglePlan() }
                ) {
                    Row(Modifier.padding(horizontal = 9.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (planOn) {
                            Icon(Icons.Rounded.Check, contentDescription = null, tint = Pal.accentStrong, modifier = Modifier.size(13.dp))
                            Spacer(Modifier.width(3.dp))
                        }
                        Text("Terv mód", fontSize = 12.sp, color = if (planOn) Pal.accentStrong else Pal.muted, fontWeight = if (planOn) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
                Spacer(Modifier.width(6.dp))
                // 1.0.16: „ne kérdezz, csak csináld” mód – tervkártya nélkül, azonnal dolgozik
                val justDo = settings.justDo
                Surface(
                    shape = RoundedCornerShape(14.dp), color = if (justDo) Pal.accentSoft else Color.Transparent,
                    border = BorderStroke(1.dp, if (justDo) Pal.accent else Pal.border),
                    modifier = Modifier.clickable {
                        val next = !justDo
                        Db.updateSettings { it.copy(justDo = next) }
                        toast(ctx, if (next) "Ne kérdezz, csak csináld – azonnal nekilát" else "Újra tervet kér jóváhagyásra")
                    }
                ) {
                    Row(Modifier.padding(horizontal = 9.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (justDo) {
                            Icon(Icons.Rounded.Check, contentDescription = null, tint = Pal.accentStrong, modifier = Modifier.size(13.dp))
                            Spacer(Modifier.width(3.dp))
                        }
                        Text("Csak csináld", fontSize = 12.sp, color = if (justDo) Pal.accentStrong else Pal.muted, fontWeight = if (justDo) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
                Spacer(Modifier.weight(1f))
                Text(
                    if (listening) "Hallgatom… koppints a mikrofonra a befejezéshez" else "${agent.emoji} ${agent.name} · ${if (agent.model.isNotBlank()) agent.model else settings.model}",
                    fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}
