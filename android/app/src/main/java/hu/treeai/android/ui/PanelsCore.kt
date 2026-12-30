package hu.treeai.android.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.agent.Engine
import hu.treeai.android.agent.TaskRunner
import hu.treeai.android.core.AppJson
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.core.fmtNumber
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.core.fmtUsd
import hu.treeai.android.core.fmtUsdFine
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.mcp.Mcp
import hu.treeai.android.model.Agent
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.KnowledgeFile
import hu.treeai.android.model.Macro
import hu.treeai.android.model.McpServer
import hu.treeai.android.model.ScheduleItem
import hu.treeai.android.model.TaskItem
import hu.treeai.android.schedule.Scheduler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.Calendar

/* ------------------------------ közös keret --------------------------------- */

@Composable
fun PanelScaffold(title: String, scroll: Boolean = true, trailing: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().background(Pal.bg).systemBarsPadding().imePadding()) {
        TopClose(title, { UiState.closePanel() }, trailing)
        DividerLine()
        if (scroll) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
        } else {
            Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
        }
    }
}

@Composable
fun SubHeader(title: String) {
    Text(title, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
}

@Composable
fun RowCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, content: @Composable RowScope.() -> Unit) {
    Surface(
        modifier = (if (onClick != null) modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { onClick() } else modifier.fillMaxWidth()),
        color = Pal.surface, shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, Pal.border)
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, content = content)
    }
}

/* -------------------------------- vezérlőpult ------------------------------- */

private data class HubTile(val id: String, val icon: String, val label: String, val hint: String)

private val HUB_TILES = listOf(
    HubTile("ai", "💬", "AI", "Vissza a chathez"),
    HubTile("quick", "⚡", "Gyors chat", "Lebegő, ovális ablak"),
    HubTile("notes", "📝", "Jegyzet", "Jegyzetek, felhőszinkron"),
    HubTile("paint", "🎨", "Festés", "Rajzolás, kép a chatbe"),
    HubTile("fk", "📚", "Fájltudás", "Feltöltött tudásanyag"),
    HubTile("editor", "📄", "File", "Fájlok szerkesztése"),
    HubTile("browser", "🌐", "Böngésző", "Weboldalak, keresés"),
    HubTile("knowledge", "🧠", "Tudás", "Memória, megjegyzések"),
    HubTile("files", "📁", "Fájlok", "Az ügynök munkaterülete"),
    HubTile("opened", "📂", "Megnyitott fájlok", "Fájl megnyitása, nézetek"),
    HubTile("shop", "🛒", "Bevásárlás", "Több áruház, kosár, kártya"),
    HubTile("watchers", "👀", "Figyelők", "Mappafigyelő, új fájlok"),
    HubTile("tasks", "⚙️", "Feladatok", "Háttérfeladatok"),
    HubTile("schedule", "⏰", "Ütemezés", "Ismétlődő feladatok"),
    HubTile("channels", "📡", "Csatornák", "Megosztás, értesítés, asszisztens"),
    HubTile("stats", "📊", "Statisztika", "Tokenek, költség, keret"),
    HubTile("automation", "🔁", "Automatizálás", "Makrók, felvett műveletsorok"),
    HubTile("remote", "🔗", "Távoli", "A laptop elérése"),
    HubTile("mcp", "🔌", "MCP", "Külső eszközkiszolgálók"),
    HubTile("prompts", "✨", "Promptok", "Mentett utasítások"),
    HubTile("agents", "🤖", "Ügynökök", "TreeBit és TreeByte kezelése"),
    HubTile("search", "🔎", "Keresés", "Mindenhol egyszerre"),
    HubTile("history", "🕘", "Előzmények", "Beszélgetések"),
    HubTile("settings", "🛠️", "Beállítások", "Modell, kulcs, frissítés")
)

@Composable
fun HubPanel() {
    val ctx = LocalContext.current
    PanelScaffold("TreeAI") {
        Text("Minden funkció egy helyen. A csempére koppintva nyílik meg, a × visszavisz a chathez.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        HUB_TILES.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                pair.forEach { t ->
                    Surface(
                        modifier = Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).clickable {
                            if (t.id == "ai") UiState.closePanel()
                            else if (t.id == "quick") runCatching { ctx.startActivity(android.content.Intent(ctx, hu.treeai.android.QuickChatActivity::class.java)) }
                            else UiState.openPanel(t.id)
                        },
                        color = Pal.surface, shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, Pal.border)
                    ) {
                        Column(Modifier.padding(horizontal = 12.dp, vertical = 12.dp)) {
                            Text(t.icon, fontSize = 22.sp)
                            Spacer(Modifier.height(6.dp))
                            Text(t.label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1)
                            Text(t.hint, fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

/* -------------------------------- előzmények -------------------------------- */

@Composable
fun HistoryPanel() {
    val ctx = LocalContext.current
    val agent = Db.agent(UiState.agentId) ?: Db.bit()
    val list = Db.chatsOf(agent.id).sortedByDescending { it.updatedAt }
    var del by remember { mutableStateOf<Conversation?>(null) }
    PanelScaffold("Előzmények · ${agent.emoji} ${agent.name}", trailing = {
        IconBtn(Icons.Rounded.Add, "Új beszélgetés", {
            val c = Db.newChat(agent.id)
            UiState.openChat(c.id)
        })
    }) {
        if (list.isEmpty()) EmptyState("💬", "Még nincs beszélgetés", "Írj az első üzenetet a chatben, vagy koppints a jobb felső + gombra.")
        list.forEach { c ->
            RowCard(onClick = { UiState.openChat(c.id) }) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (c.pinned) { Icon(Icons.Rounded.PushPin, null, tint = Pal.accent, modifier = Modifier.size(13.dp)); Spacer(Modifier.width(4.dp)) }
                        Text(c.title, fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (c.kind == "group") { Spacer(Modifier.width(5.dp)); Tag("Csoport") }
                        if (c.model.isNotBlank()) { Spacer(Modifier.width(5.dp)); Tag(c.model) }
                    }
                    val last = c.messages.lastOrNull { it.content.isNotBlank() }?.content?.replace(Regex("\\s+"), " ").orEmpty()
                    if (last.isNotBlank()) Text(last, fontSize = 12.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                    Text("${c.messages.size} üzenet · ${fmtRelative(c.updatedAt)}", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                }
                IconBtn(Icons.Rounded.PushPin, if (c.pinned) "Kitűzés levétele" else "Kitűzés", {
                    Db.saveChat(c.copy(pinned = !c.pinned))
                    toast(ctx, if (!c.pinned) "Kitűzve" else "Kitűzés levéve")
                }, tint = if (c.pinned) Pal.accent else Pal.muted, size = 34.dp)
                IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { del = c }, tint = Pal.muted, size = 34.dp)
            }
        }
    }
    del?.let { c ->
        ConfirmDialog("Beszélgetés törlése", "Biztosan törlöd a(z) „${c.title}” beszélgetést? Ez nem visszavonható.", onConfirm = {
            Engine.stop(c.id)
            Db.deleteChat(c.id)
            UiState.afterDeleteChat(c.id)
            del = null
            toast(ctx, "Beszélgetés törölve")
        }, onDismiss = { del = null })
    }
}

/* --------------------------------- keresés --------------------------------- */

@Composable
fun SearchPanel() {
    val q = UiState.searchQuery
    val needle = q.trim().lowercase()
    val tab = UiState.tab
    val tabAgents = Db.agents.filter { it.kind == tab }
    val tabIds = tabAgents.map { it.id }.toSet()
    PanelScaffold("Keresés") {
        Field("Keresés (${if (tab == "bit") "TreeBit" else "TreeByte"} és minden más)", q, { UiState.searchQuery = it }, placeholder = "Szó vagy kifejezés…")
        if (needle.length < 2) {
            Text("Írj be legalább 2 betűt. A chat-kereső csak a mostani fül ügynökeinél (${if (tab == "bit") "TreeBit" else "TreeByte"}) keres; a jegyzetekben, a fájltudásban és a fájlokban mindig mindent átnéz.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        } else {
            val chatHits = Db.chats.filter { it.agentId in tabIds }.sortedByDescending { it.updatedAt }.mapNotNull { c ->
                val titleHit = c.title.lowercase().contains(needle)
                val msgHit = c.messages.lastOrNull { it.content.lowercase().contains(needle) }
                if (titleHit || msgHit != null) Triple(c, msgHit, titleHit) else null
            }.take(25)
            SubHeader("Beszélgetések (${chatHits.size})")
            if (chatHits.isEmpty()) Text("Nincs találat.", fontSize = 13.sp, color = Pal.muted)
            chatHits.forEach { (c, m, _) ->
                val a = Db.agent(c.agentId)
                RowCard(onClick = { UiState.openChat(c.id) }) {
                    Column(Modifier.weight(1f)) {
                        Text("${a?.emoji ?: ""} ${c.title}", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val snippet = m?.content?.replace(Regex("\\s+"), " ")?.let { snippetAround(it, needle) } ?: "a cím egyezik"
                        Text(snippet, fontSize = 12.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }

            val noteHits = Db.notes.filter { !it.deleted && (it.title.lowercase().contains(needle) || it.body.lowercase().contains(needle)) }.take(25)
            SubHeader("Jegyzetek (${noteHits.size})")
            if (noteHits.isEmpty()) Text("Nincs találat.", fontSize = 13.sp, color = Pal.muted)
            noteHits.forEach { n ->
                RowCard(onClick = { UiState.openPanel("noteEdit", n.id) }) {
                    Column(Modifier.weight(1f)) {
                        Text(n.title.ifBlank { "Cím nélkül" }, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(snippetAround(n.body.replace(Regex("\\s+"), " "), needle), fontSize = 12.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }

            val fkHits = Db.knowledge.filter { it.name.lowercase().contains(needle) || it.text.lowercase().contains(needle) }.take(25)
            SubHeader("Fájltudás (${fkHits.size})")
            if (fkHits.isEmpty()) Text("Nincs találat.", fontSize = 13.sp, color = Pal.muted)
            fkHits.forEach { k ->
                RowCard(onClick = { UiState.openPanel("fk") }) {
                    Column(Modifier.weight(1f)) {
                        Text(k.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(snippetAround(k.text.replace(Regex("\\s+"), " "), needle), fontSize = 12.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }

            val fileHits = Db.agents.flatMap { a -> Db.listWorkspace(a.id).map { a to it } }.filter { it.second.name.lowercase().contains(needle) }.take(25)
            SubHeader("Fájlok (${fileHits.size})")
            if (fileHits.isEmpty()) Text("Nincs találat.", fontSize = 13.sp, color = Pal.muted)
            fileHits.forEach { (a, f) ->
                RowCard(onClick = {
                    UiState.selectAgent(a.id)
                    UiState.openPanel("editor", f.rel)
                }) {
                    Column(Modifier.weight(1f)) {
                        Text(f.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${a.emoji} ${a.name} · ${fmtBytes(f.size)}", fontSize = 12.5.sp, color = Pal.muted)
                    }
                }
            }

            val memHits = Db.memory.filter { it.text.lowercase().contains(needle) }.take(25)
            if (memHits.isNotEmpty()) {
                SubHeader("Tudás / memória (${memHits.size})")
                memHits.forEach { m ->
                    RowCard(onClick = { UiState.openPanel("knowledge") }) {
                        Text(m.text, fontSize = 13.5.sp, color = Pal.textSoft, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

private fun snippetAround(text: String, needle: String): String {
    val i = text.lowercase().indexOf(needle)
    if (i < 0) return text.take(140)
    val start = (i - 40).coerceAtLeast(0)
    val end = (i + needle.length + 90).coerceAtMost(text.length)
    return (if (start > 0) "…" else "") + text.substring(start, end) + (if (end < text.length) "…" else "")
}

/* --------------------------------- ügynökök --------------------------------- */

private val EMOJIS = listOf("🐦", "🤖", "🦉", "🐜", "🪶", "🦊", "🐱", "🐶", "🦁", "🐼", "🐨", "🐸", "🦋", "🐝", "🐙", "🦄", "🌟", "⚡", "🔥", "🌿", "🍀", "📚", "✏️", "🎨", "🔧", "🧭", "🧠", "💡", "🚀", "🛰️", "🎯", "🕵️", "👩‍💻", "👨‍🍳", "🧑‍🏫", "🧑‍⚕️")

@Composable
fun AgentsPanel() {
    PanelScaffold("Ügynökök") {
        Text("A TreeBit mindenes asszisztens, a TreeByte személyre szabható ügynök. Mindegyiknek saját memóriája, modellje és fájljai vannak. A beépített Bit és Byte mellett sajátot is készíthetsz.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        listOf("bit" to "TreeBit", "byte" to "TreeByte").forEach { (kind, label) ->
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                SubHeader(label)
                Spacer(Modifier.weight(1f))
                PillButton("Új $label", {
                    UiState.editingAgentId = ""
                    UiState.openPanel("agentEdit", kind)
                })
            }
            Db.agents.filter { it.kind == kind }.forEach { a ->
                RowCard(onClick = {
                    UiState.editingAgentId = a.id
                    UiState.openPanel("agentEdit", a.id)
                }) {
                    Text(a.emoji, fontSize = 22.sp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(a.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                            if (a.builtIn) { Spacer(Modifier.width(6.dp)); Tag("beépített") }
                        }
                        Text(a.tagline.ifBlank { "Nincs leírás" }, fontSize = 12.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Text("${Db.chatsOf(a.id).size} chat", fontSize = 11.5.sp, color = Pal.muted)
                }
            }
        }
    }
}

@Composable
fun AgentEditPanel() {
    val ctx = LocalContext.current
    val editId = UiState.editingAgentId
    val isNew = editId.isNullOrEmpty()
    val existing = if (!isNew) Db.agent(editId!!) else null
    val kind = existing?.kind ?: UiState.panelArg.ifBlank { "byte" }
    var emoji by remember(editId) { mutableStateOf(existing?.emoji ?: if (kind == "bit") "🐦" else "🤖") }
    var name by remember(editId) { mutableStateOf(existing?.name ?: "") }
    var tagline by remember(editId) { mutableStateOf(existing?.tagline ?: "") }
    var prompt by remember(editId) { mutableStateOf(existing?.systemPrompt ?: "") }
    var model by remember(editId) { mutableStateOf(existing?.model ?: "") }
    var tempText by remember(editId) { mutableStateOf(existing?.temperature?.toString() ?: "") }
    var tools by remember(editId) { mutableStateOf(existing?.toolsEnabled ?: true) }
    var memText by remember(editId) { mutableStateOf("") }
    var confirmDel by remember { mutableStateOf(false) }
    val mem = existing?.memory ?: emptyList()

    fun persist(updated: Agent) {
        Db.upsertAgent(updated)
        toast(ctx, "Mentve")
    }

    fun build(): Agent {
        val base = existing ?: Agent(id = newId("ag"), kind = kind, name = name.trim(), emoji = emoji, builtIn = false, createdAt = System.currentTimeMillis())
        return base.copy(
            name = if (base.builtIn) base.name else name.trim(),
            emoji = emoji, tagline = tagline.trim(), systemPrompt = prompt,
            model = model.trim(), temperature = tempText.replace(',', '.').toDoubleOrNull()?.coerceIn(0.0, 2.0),
            toolsEnabled = tools
        )
    }

    PanelScaffold(if (isNew) "Új ${if (kind == "bit") "TreeBit" else "TreeByte"}" else "Ügynök szerkesztése", trailing = {
        if (!isNew && existing != null && !existing.builtIn) IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { confirmDel = true }, tint = Pal.danger)
    }) {
        SectionCard {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
                EMOJIS.forEach { e ->
                    Surface(
                        shape = RoundedCornerShape(10.dp), color = if (e == emoji) Pal.accentSoft else Color.Transparent,
                        border = BorderStroke(1.dp, if (e == emoji) Pal.accent else Color.Transparent),
                        modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable { emoji = e }
                    ) { Text(e, fontSize = 22.sp, modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp)) }
                }
            }
            Spacer(Modifier.height(8.dp))
            Field(if (existing?.builtIn == true) "Név (a beépített ügynök neve nem változik)" else "Név", name, { name = it }, placeholder = if (kind == "bit") "pl. Bit" else "pl. Kutató", singleLine = true)
            Spacer(Modifier.height(8.dp))
            Field("Rövid leírás", tagline, { tagline = it }, placeholder = "Mit tud ez az ügynök?")
            Spacer(Modifier.height(8.dp))
            MultiField("Rendszerutasítás (személyiség, feladat)", prompt, { prompt = it }, minLines = 4, placeholder = "Te … vagy. A feladatod …")
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Field("Modell (üres = alapértelmezett)", model, { model = it }, modifier = Modifier.weight(1.4f), placeholder = Db.settings.value.model)
                Field("Hőmérséklet", tempText, { tempText = it }, modifier = Modifier.weight(1f), placeholder = "0–2", numeric = true)
            }
            Spacer(Modifier.height(4.dp))
            SwitchRow("Eszközök használata", tools, { tools = it }, subtitle = "Web, fájlok, naptár, e-mail, jegyzetek, MCP… ha kikapcsolod, csak beszélget.")
            PrimaryButton("Mentés", {
                if (name.isBlank() && existing?.builtIn != true) { toast(ctx, "Adj nevet az ügynöknek."); return@PrimaryButton }
                persist(build())
                UiState.openPanel("agents")
            }, modifier = Modifier.fillMaxWidth())
        }

        if (!isNew && existing != null) {
            SectionCard {
                Text("Memória", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text("Amit ez az ügynök megjegyez (vagy itt hozzáadsz), minden beszélgetésében számít.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
                Spacer(Modifier.height(6.dp))
                if (mem.isEmpty()) Text("Még nincs megjegyzés.", fontSize = 13.sp, color = Pal.muted)
                mem.forEach { m ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("• $m", fontSize = 13.5.sp, color = Pal.textSoft, modifier = Modifier.weight(1f))
                        IconBtn(Icons.Rounded.DeleteOutline, "Törlés", {
                            val cur = Db.agent(existing.id) ?: return@IconBtn
                            Db.upsertAgent(cur.copy(memory = cur.memory - m))
                        }, tint = Pal.muted, size = 32.dp)
                    }
                }
                Spacer(Modifier.height(6.dp))
                Field("Új megjegyzés", memText, { memText = it }, placeholder = "pl. A kedvenc formátuma a rövid, táblázatos válasz")
                Spacer(Modifier.height(6.dp))
                PillButton("Hozzáadás a memóriához", {
                    val t = memText.trim()
                    if (t.isNotEmpty()) {
                        val cur = Db.agent(existing.id) ?: return@PillButton
                        Db.upsertAgent(cur.copy(memory = cur.memory + t))
                        memText = ""
                    }
                })
            }
        }
    }
    if (confirmDel && existing != null) {
        ConfirmDialog("Ügynök törlése", "Törlöd a(z) „${existing.name}” ügynököt és az összes beszélgetését? Ez nem visszavonható.", onConfirm = {
            for (c in Db.chatsOf(existing.id)) Db.deleteChat(c.id)
            Db.deleteAgent(existing.id)
            confirmDel = false
            if (UiState.agentId == existing.id) {
                UiState.agentId = if (kind == "bit") Db.BIT_ID else Db.BYTE_ID
                UiState.currentChatId = null
            }
            UiState.openPanel("agents")
        }, onDismiss = { confirmDel = false })
    }
}

/* ---------------------------------- tudás ---------------------------------- */

@Composable
fun KnowledgePanel() {
    val ctx = LocalContext.current
    val agent = Db.agent(UiState.agentId) ?: Db.bit()
    var globalText by remember { mutableStateOf("") }
    var ownText by remember { mutableStateOf("") }
    PanelScaffold("Tudás") {
        Text("A tudás nem azonos a fájltudással: ide rövid, tartós megjegyzések kerülnek (pl. „A kedvenc nyelvem a magyar”), amelyeket a TreeBit és a TreeByte minden válasznál figyelembe vesz. A globális tudás mindenkinek szól, a saját csak a kiválasztott ügynöknek.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)

        SectionCard {
            Text("Globális tudás", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            val globals = Db.memory.filter { it.agentId.isBlank() }
            if (globals.isEmpty()) Text("Még nincs.", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(vertical = 4.dp))
            globals.forEach { m ->
                Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("• ${m.text}", fontSize = 13.5.sp, color = Pal.textSoft, modifier = Modifier.weight(1f))
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { Db.deleteMemory(m.id) }, tint = Pal.muted, size = 32.dp)
                }
            }
            Spacer(Modifier.height(6.dp))
            Field("Új globális megjegyzés", globalText, { globalText = it }, placeholder = "Amit mindenkinek tudnia kell")
            Spacer(Modifier.height(6.dp))
            PillButton("Hozzáadás", {
                if (globalText.isNotBlank()) { Db.addMemory(globalText.trim(), ""); globalText = ""; toast(ctx, "Elmentve") }
            })
        }

        SectionCard {
            Text("${agent.emoji} ${agent.name} saját tudása", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            val own = Db.memory.filter { it.agentId == agent.id }
            if (own.isEmpty()) Text("Még nincs.", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(vertical = 4.dp))
            own.forEach { m ->
                Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("• ${m.text}", fontSize = 13.5.sp, color = Pal.textSoft, modifier = Modifier.weight(1f))
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { Db.deleteMemory(m.id) }, tint = Pal.muted, size = 32.dp)
                }
            }
            Spacer(Modifier.height(6.dp))
            Field("Új megjegyzés ${agent.name} részére", ownText, { ownText = it }, placeholder = "pl. Mindig magyarul és tömören válaszolj")
            Spacer(Modifier.height(6.dp))
            PillButton("Hozzáadás", {
                if (ownText.isNotBlank()) { Db.addMemory(ownText.trim(), agent.id); ownText = ""; toast(ctx, "Elmentve") }
            })
        }

        SectionCard {
            Text("Ügynök memóriája (${agent.name})", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("Az ügynök saját memóriája: a remember eszköz és a Beállítások → Ügynökök panel írja.", fontSize = 12.5.sp, color = Pal.muted)
            if (agent.memory.isEmpty()) Text("Még nincs.", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
            agent.memory.forEach { m -> Text("• $m", fontSize = 13.5.sp, color = Pal.textSoft, modifier = Modifier.padding(vertical = 2.dp)) }
        }
    }
}

/* -------------------------------- fájltudás -------------------------------- */

@Composable
fun FkPanel() {
    val ctx = LocalContext.current
    var name by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    PanelScaffold("Fájltudás") {
        Text("Ide olyan szövegek, dokumentumok kerülnek, amelyekből a TreeBit és a TreeByte válaszol (kereséssel a releváns részt emeli be). A bekapcsolt fájlok a chatben használhatók; a kapcsolóval bármikor kikapcsolhatók.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PillButton("📎 Fájl importálása", {
                Picker.onPicked = { _, file ->
                    scope.launch {
                        // PDF (szkennelt is, OCR-rel), DOCX, kép (OCR) és sima szöveg egyaránt bekerülhet.
                        val t = withContext(Dispatchers.IO) {
                            runCatching {
                                val lower = file.name.lowercase()
                                when {
                                    hu.treeai.android.ocr.Ocr.isPdf(file.name) || hu.treeai.android.ocr.Ocr.isImage(file.name) -> {
                                        val r = hu.treeai.android.ocr.Ocr.recognizeFile(file)
                                        r.text.ifBlank { null }
                                    }
                                    lower.endsWith(".docx") -> {
                                        val bytes = file.inputStream().use { it.readBytes() }
                                        hu.treeai.android.docparse.DocParse.extractDocx(bytes).ifBlank { null }
                                    }
                                    else -> file.readText().take(300_000)
                                }
                            }.getOrNull()
                        }
                        if (t == null) toast(ctx, "Ez a fájl nem olvasható szövegként (próbáld PDF, DOCX, kép vagy szöveg formátumban).") else {
                            Db.saveKnowledge(KnowledgeFile(id = newId("k"), name = file.name, text = t, size = file.length(), addedAt = System.currentTimeMillis(), enabled = true))
                            toast(ctx, "Hozzáadva: ${file.name}")
                        }
                    }
                }
                AppHost.pickFile?.invoke("fk") ?: toast(ctx, "A fájlválasztó most nem érhető el.")
            })
            PillButton("📋 Vágólapról", {
                val cm = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                val t = cm.primaryClip?.getItemAt(0)?.coerceToText(ctx)?.toString().orEmpty()
                if (t.isBlank()) toast(ctx, "A vágólap üres.") else {
                    Db.saveKnowledge(KnowledgeFile(id = newId("k"), name = "Vágólap ${fmtDateTime(System.currentTimeMillis())}", text = t, size = t.length.toLong(), addedAt = System.currentTimeMillis(), enabled = true))
                    toast(ctx, "Vágólapról hozzáadva")
                }
            })
        }

        SectionCard {
            Text("Szöveg kézzel", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Spacer(Modifier.height(6.dp))
            Field("Név", name, { name = it }, placeholder = "pl. Cégismertető")
            Spacer(Modifier.height(6.dp))
            MultiField("Tartalom", text, { text = it }, minLines = 4, placeholder = "Ide írd vagy illeszd be a tudásanyagot…")
            Spacer(Modifier.height(6.dp))
            PrimaryButton("Hozzáadás a fájltudáshoz", {
                if (text.isBlank()) { toast(ctx, "A tartalom üres."); return@PrimaryButton }
                Db.saveKnowledge(KnowledgeFile(id = newId("k"), name = name.ifBlank { "Névtelen ${fmtDateTime(System.currentTimeMillis())}" }, text = text, size = text.length.toLong(), addedAt = System.currentTimeMillis(), enabled = true))
                name = ""; text = ""
                toast(ctx, "Hozzáadva")
            })
        }

        SubHeader("Feltöltött anyagok (${Db.knowledge.size})")
        if (Db.knowledge.isEmpty()) EmptyState("📚", "Még nincs fájltudás", "Importálj szövegfájlt, vagy írj be egy anyagot.")
        Db.knowledge.sortedByDescending { it.addedAt }.forEach { k ->
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(k.name, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${fmtBytes(k.size)} · ${k.text.length} karakter · ${fmtDateTime(k.addedAt)}", fontSize = 11.5.sp, color = Pal.muted)
                    }
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { Db.deleteKnowledge(k.id) }, tint = Pal.muted, size = 34.dp)
                }
                Spacer(Modifier.height(4.dp))
                Text(k.text.take(220) + if (k.text.length > 220) "…" else "", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
                Spacer(Modifier.height(4.dp))
                SwitchRow("Használható a válaszokban", k.enabled, { on -> Db.saveKnowledge(k.copy(enabled = on)) })
            }
        }
    }
}

/* ---------------------------------- fájlok --------------------------------- */

@Composable
fun FilesPanel() {
    val ctx = LocalContext.current
    val agent = Db.agent(UiState.agentId) ?: Db.bit()
    var refresh by remember { mutableStateOf(0) }
    var del by remember { mutableStateOf<String?>(null) }
    val files = remember(refresh, agent.id, Db.chats.size) { Db.listWorkspace(agent.id) }
    val scope = rememberCoroutineScope()
    PanelScaffold("Fájlok · ${agent.emoji} ${agent.name}", trailing = {
        IconBtn(Icons.Rounded.Add, "Fájl importálása", {
            Picker.onPicked = { _, file ->
                scope.launch {
                    val ok = withContext(Dispatchers.IO) {
                        runCatching {
                            val dir = Db.workspaceDir(agent.id)
                            var dest = File(dir, file.name)
                            var i = 2
                            while (dest.exists()) { dest = File(dir, "${file.nameWithoutExtension} ($i).${file.name.substringAfterLast('.', "")}"); i++ }
                            file.copyTo(dest, overwrite = true)
                        }.isSuccess
                    }
                    toast(ctx, if (ok) "Fájl a munkaterületre mentve" else "Nem sikerült a mentés")
                    refresh++
                }
            }
            AppHost.pickFile?.invoke("files") ?: toast(ctx, "A fájlválasztó most nem érhető el.")
        })
    }) {
        Text("Az ügynök munkaterülete: amit a TreeBit/TreeByte készít (write_file), és amit ide feltöltesz, az itt és a chatben is megjelenik. A szöveges fájlok szerkeszthetők.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton("Fájl megnyitása a TreeAI-val", { AppHost.pickFile?.invoke("open") ?: toast(ctx, "A fájlválasztó most nem érhető el.") })
            PillButton("Megnyitott fájlok", { UiState.openPanel("opened") })
        }
        Text("Bármilyen fájl megnyitásához (dokumentum, kép, PDF, táblázat, bemutató, hang, videó, ZIP/RAR/7z) használd a fenti gombot: a fájl a saját nézetében nyílik meg, és az AI is eléri a chatben.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
        if (files.isEmpty()) EmptyState("📁", "A munkaterület üres", "Kérd meg az ügynököt, hogy készítsen fájlt, vagy importálj egyet a jobb felső + gombbal.")
        files.forEach { f ->
            RowCard(onClick = {
                UiState.editorRel = f.rel
                UiState.openPanel("editor", f.rel)
            }) {
                Text(when (f.kind) { "image" -> "🖼"; "media" -> "🎬"; "archive" -> "🗜"; "spreadsheet" -> "📊"; "presentation" -> "📽"; "document" -> "📑"; else -> "📄" }, fontSize = 18.sp)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(f.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${f.rel} · ${fmtBytes(f.size)} · ${fmtRelative(f.modified)}", fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { del = f.rel }, tint = Pal.muted, size = 34.dp)
            }
        }
    }
    del?.let { rel ->
        ConfirmDialog("Fájl törlése", "Törlöd a(z) „$rel” fájlt a munkaterületről?", onConfirm = {
            Db.resolveInWorkspace(agent.id, rel)?.delete()
            del = null
            refresh++
        }, onDismiss = { del = null })
    }
}

/* -------------------------------- feladatok -------------------------------- */

@Composable
fun TasksPanel() {
    val ctx = LocalContext.current
    var showNew by remember { mutableStateOf(false) }
    var prompt by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var agentId by remember { mutableStateOf(UiState.agentId) }
    PanelScaffold("Feladatok") {
        Text("A háttérfeladat a TreeBit vagy a TreeByte önálló munkája: akkor is fut, ha közben máson dolgozol vagy elhagyod a képernyőt. Ha kész (vagy elakad), értesítést kapsz, és a feladat beszélgetése megnyitható.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        PrimaryButton("＋ Új háttérfeladat", { showNew = true }, modifier = Modifier.fillMaxWidth())

        val list = Db.tasks.sortedByDescending { it.createdAt }
        if (list.isEmpty()) EmptyState("⚙️", "Még nincs feladat", "Indíts egyet: az ügynök végigviszi, te közben mást csinálhatsz.")
        list.forEach { t ->
            val a = Db.agent(t.agentId)
            val color = when (t.status) { "done" -> Pal.accent; "failed", "cancelled" -> Pal.danger; "running" -> Pal.amber; else -> Pal.muted }
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Dot(color)
                    Spacer(Modifier.width(8.dp))
                    Text(t.title.ifBlank { t.prompt.take(60) }, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Text("${a?.emoji ?: "🤖"} ${a?.name ?: t.agentId} · ${statusLabel(t.status)} · ${fmtRelative(t.createdAt)}", fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 3.dp))
                if (t.result.isNotBlank()) Text(t.result.take(400) + if (t.result.length > 400) "…" else "", fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp, modifier = Modifier.padding(top = 6.dp))
                if (t.error.isNotBlank()) Text("⚠ ${t.error}", fontSize = 12.5.sp, color = Pal.danger, modifier = Modifier.padding(top = 4.dp))
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (t.conversationId.isNotBlank() && Db.chat(t.conversationId) != null) PillButton("Beszélgetés megnyitása", { UiState.openChat(t.conversationId) })
                    if (t.status == "queued" || t.status == "running") PillButton("Mégse", {
                        TaskRunner.cancel(t.id)
                    })
                    if (t.status == "failed" || t.status == "cancelled") PillButton("Újrapróbálás", {
                        TaskRunner.enqueue(t.id)
                        toast(ctx, "Újraindítva")
                    })
                }
            }
        }
    }
    if (showNew) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { showNew = false },
            containerColor = Pal.surface,
            title = { Text("Új háttérfeladat", color = Pal.text, fontWeight = FontWeight.SemiBold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Field("Cím (opcionális)", title, { title = it }, placeholder = "pl. Heti jelentés")
                    MultiField("Mit csináljon az ügynök?", prompt, { prompt = it }, minLines = 4, placeholder = "pl. Nézd át a munkaterületem fájljait, és készíts belőlük egy összefoglaló jelentést…")
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        Db.agents.forEach { a ->
                            PillButton("${a.emoji} ${a.name}", { agentId = a.id }, selected = agentId == a.id)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (prompt.isBlank()) { toast(ctx, "Írd le, mit csináljon a feladat."); return@TextButton }
                    val t = Engine.launchTask(agentId, prompt.trim(), title.trim())
                    showNew = false; title = ""; prompt = ""
                    toast(ctx, "Feladat elindítva")
                }) { Text("Indítás", color = Pal.accent, fontWeight = FontWeight.SemiBold) }
            },
            dismissButton = { TextButton(onClick = { showNew = false }) { Text("Mégse", color = Pal.muted) } }
        )
    }
}

private fun statusLabel(s: String): String = when (s) {
    "queued" -> "várakozik"
    "running" -> "fut"
    "done" -> "kész"
    "failed" -> "hibás"
    "cancelled" -> "megszakítva"
    else -> s
}

/* -------------------------------- ütemezés --------------------------------- */

@Composable
fun SchedulePanel() {
    val ctx = LocalContext.current
    var edit by remember { mutableStateOf<ScheduleItem?>(null) }
    var creating by remember { mutableStateOf(false) }
    PanelScaffold("Ütemezés", trailing = {
        IconBtn(Icons.Rounded.Add, "Új ütemezés", { creating = true })
    }) {
        Text("Az ütemezett feladat a megadott napokon és időpontban automatikusan lefut: az ügynök elvégzi a feladatot, az eredményt elmenti, és értesítést kapsz. A telefon újraindítása után is működik.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        if (Db.schedules.isEmpty()) EmptyState("⏰", "Még nincs ütemezés", "Pl. minden reggel 7:30-kor: „Foglald össze a mai teendőimet”.")
        Db.schedules.sortedBy { it.hour * 60 + it.minute }.forEach { s ->
            val a = Db.agent(s.agentId)
            SectionCard(onClick = { edit = s }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).clickable { edit = s }) {
                        Text(s.title.ifBlank { s.prompt.take(50) }, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("${String.format("%02d:%02d", s.hour, s.minute)} · ${daysLabel(s.days)} · ${a?.emoji ?: ""} ${a?.name ?: s.agentId}", fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                    }
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { Db.deleteSchedule(s.id); Scheduler.reschedule(ctx) }, tint = Pal.muted, size = 34.dp)
                }
                Text(s.prompt, fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp, modifier = Modifier.padding(top = 4.dp))
                if (s.lastRunAt > 0) Text("Utolsó futás: ${fmtRelative(s.lastRunAt)}${if (s.lastResult.isNotBlank()) " – ${s.lastResult.take(120)}" else ""}", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
                Spacer(Modifier.height(4.dp))
                SwitchRow("Bekapcsolva", s.enabled, { on -> Db.saveSchedule(s.copy(enabled = on)); Scheduler.reschedule(ctx) })
            }
        }
    }
    if (creating || edit != null) {
        ScheduleDialog(edit, onDismiss = { creating = false; edit = null }, onSave = { item ->
            Db.saveSchedule(item)
            Scheduler.reschedule(ctx)
            creating = false; edit = null
            toast(ctx, "Ütemezés mentve")
        })
    }
}

private fun daysLabel(days: List<Int>): String {
    val d = days.toSet()
    return when {
        d.size == 7 -> "minden nap"
        d == setOf(1, 2, 3, 4, 5) -> "hétköznap"
        d == setOf(6, 7) -> "hétvége"
        else -> listOf("H", "K", "Sze", "Cs", "P", "Szo", "V").filterIndexed { i, _ -> (i + 1) in d }.joinToString(", ")
    }
}

@Composable
private fun ScheduleDialog(initial: ScheduleItem?, onDismiss: () -> Unit, onSave: (ScheduleItem) -> Unit) {
    var title by remember { mutableStateOf(initial?.title ?: "") }
    var prompt by remember { mutableStateOf(initial?.prompt ?: "") }
    var hour by remember { mutableStateOf(initial?.hour ?: 8) }
    var minute by remember { mutableStateOf(initial?.minute ?: 0) }
    var days by remember { mutableStateOf(initial?.days ?: listOf(1, 2, 3, 4, 5, 6, 7)) }
    var agentId by remember { mutableStateOf(initial?.agentId ?: "bit") }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss, containerColor = Pal.surface,
        title = { Text(if (initial == null) "Új ütemezés" else "Ütemezés szerkesztése", color = Pal.text, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.verticalScroll(rememberScrollState())) {
                Field("Cím", title, { title = it }, placeholder = "pl. Reggeli összefoglaló")
                MultiField("Feladat", prompt, { prompt = it }, minLines = 3, placeholder = "Mit tegyen az ügynök?")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Időpont", fontSize = 12.5.sp, color = Pal.muted)
                    PillButton("−", { hour = (hour + 23) % 24 })
                    Text(String.format("%02d:%02d", hour, minute), fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    PillButton("+", { hour = (hour + 1) % 24 })
                    PillButton("−5p", { minute = ((minute + 55) / 5 * 5) % 60 })
                    PillButton("+5p", { minute = ((minute + 5) / 5 * 5) % 60 })
                }
                Text("Napok", fontSize = 12.5.sp, color = Pal.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    listOf("H", "K", "Sze", "Cs", "P", "Szo", "V").forEachIndexed { i, label ->
                        val d = i + 1
                        PillButton(label, { days = if (d in days) days - d else (days + d).sorted() }, selected = d in days)
                    }
                }
                Text("Ügynök", fontSize = 12.5.sp, color = Pal.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    Db.agents.forEach { a -> PillButton("${a.emoji} ${a.name}", { agentId = a.id }, selected = agentId == a.id) }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                if (prompt.isBlank()) return@TextButton
                if (days.isEmpty()) return@TextButton
                val item = (initial ?: ScheduleItem(id = newId("sc"), title = "", prompt = "")).copy(
                    title = title.trim(), prompt = prompt.trim(), hour = hour, minute = minute, days = days, agentId = agentId
                )
                onSave(item)
            }) { Text("Mentés", color = Pal.accent, fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Mégse", color = Pal.muted) } }
    )
}

/* ------------------------------- automatizálás ------------------------------ */

@Composable
fun AutomationPanel() {
    val ctx = LocalContext.current
    var showNew by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var steps by remember { mutableStateOf("") }
    var agentId by remember { mutableStateOf("bit") }
    PanelScaffold("Automatizálás") {
        Text("A makró felvett műveletsor: leírod a lépéseket (soronként egy utasítás), az ügynök végrehajtja, és a makrót bármikor egy koppintással újra lejátszhatod – akár a TreeBit/TreeByte is, a makró nevére hivatkozva.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        PrimaryButton("＋ Új makró", { showNew = true }, modifier = Modifier.fillMaxWidth())
        if (Db.macros.isEmpty()) EmptyState("🔁", "Még nincs makró", "Pl. „Reggeli rutin”: nyisd meg az időjárást, foglald össze a naptáramat, írj jegyzetet.")
        Db.macros.forEach { m ->
            val a = Db.agent(m.agentId)
            SectionCard {
                Text(m.name, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text("${a?.emoji ?: ""} ${a?.name ?: m.agentId} · ${m.steps.size} lépés${if (m.lastRunAt > 0) " · utoljára ${fmtRelative(m.lastRunAt)}" else ""}", fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                m.steps.forEachIndexed { i, st -> Text("${i + 1}. $st", fontSize = 13.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 3.dp)) }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PillButton("▶ Futtatás", {
                        val t = Engine.launchTask(m.agentId, "Hajtsd végre a(z) „${m.name}” makrót lépésről lépésre, ebben a sorrendben:\n" + m.steps.mapIndexed { i, s -> "${i + 1}. $s" }.joinToString("\n") + "\nMinden lépésnél ellenőrizd, hogy sikerült-e, és a végén foglald össze, mi történt.", "Makró: ${m.name}")
                        Db.saveMacro(m.copy(lastRunAt = System.currentTimeMillis()))
                        toast(ctx, "Makró elindítva")
                        if (t.conversationId.isNotBlank()) UiState.openChat(t.conversationId)
                    })
                    PillButton("Törlés", { Db.deleteMacro(m.id) })
                }
            }
        }
    }
    if (showNew) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { showNew = false }, containerColor = Pal.surface,
            title = { Text("Új makró", color = Pal.text, fontWeight = FontWeight.SemiBold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Field("Név", name, { name = it }, placeholder = "pl. Reggeli rutin")
                    MultiField("Lépések (soronként egy)", steps, { steps = it }, minLines = 5, placeholder = "Nyisd meg az időjárás-jelentést\nFoglald össze a mai naptáramat\nÍrj jegyzetet a teendőkről")
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        Db.agents.forEach { a -> PillButton("${a.emoji} ${a.name}", { agentId = a.id }, selected = agentId == a.id) }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    val list = steps.lines().map { it.trim() }.filter { it.isNotEmpty() }
                    if (name.isBlank() || list.isEmpty()) { toast(ctx, "Adj nevet és legalább egy lépést."); return@TextButton }
                    Db.saveMacro(Macro(id = newId("mc"), name = name.trim(), agentId = agentId, steps = list, createdAt = System.currentTimeMillis()))
                    name = ""; steps = ""; showNew = false
                }) { Text("Mentés", color = Pal.accent, fontWeight = FontWeight.SemiBold) }
            },
            dismissButton = { TextButton(onClick = { showNew = false }) { Text("Mégse", color = Pal.muted) } }
        )
    }
}

/* -------------------------------- csatornák -------------------------------- */

@Composable
fun ChannelsPanel() {
    val ctx = LocalContext.current
    PanelScaffold("Csatornák") {
        Text("A csatornák kötik össze a TreeAI-t a telefon többi részével és a laptoppal. Mindegyik itt vagy a Beállításokban kapcsolható.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        val rows = listOf(
            Triple("📤", "Megosztás a TreeAI-ba", "Bármely appból (böngésző, Gmail, galéria) megosztott szöveg, link vagy fájl a TreeBit vagy egy TreeByte beszélgetésébe kerül."),
            Triple("🔔", "Értesítések", "Ha egy háttérfeladat kész, elakad vagy segítséget kér, értesítést kapsz; koppintásra megnyílik a feladat beszélgetése. A Beállításokban a hang is kikapcsolható."),
            Triple("🎙️", "Telefon asszisztens", "Ha a TreeAI a telefon alapértelmezett asszisztense (Beállítások → Alkalmazások → Alapértelmezett alkalmazások → Digitális asszisztens), a hosszú Home/power gombra megnyílik, és hanggal kérdezhetsz. Appok nyitása, naptár, e-mail, hívás, hely, MCP eszközök."),
            Triple("➕", "Widget: „+ Note”", "A főképernyőre kitett widgettel egy koppintással jegyzetet írhatsz; a jegyzetek a Firestore-on át a laptopon is megjelennek, ha mindkettőn be van kapcsolva a szinkron."),
            Triple("💬", "Gyors chat (lebegő)", "A Quick Chat lebegő, ovális ablakában gyorsan kérdezhetsz, interneten is kereshet, és a válasz több üzenetből is állhat. Használható a telefon bármely képernyője fölött."),
            Triple("🔗", "Távoli elérés (laptop)", "A laptop TreeAI 0.3.2-jének végpontjai: beszélgetések, fájlok, jegyzetek, műveletek. Helyi hálózaton, vagy ha nem vagytok egy Wi-Fi-n, a Firebase átjárón keresztül. A laptop csak gépen működő funkciói (asztali programok, képernyővezérlés, Pet) innen érhetők el."),
            Triple("📡", "Üzenetküldő csatornák", "A Messenger/Telegram típusú külső csatornák a laptop TreeAI 0.3.2-jében érhetők el; a telefon a Távoli elérésen keresztül használhatja őket.")
        )
        rows.forEach { (icon, title, text) ->
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(icon, fontSize = 20.sp)
                    Spacer(Modifier.width(10.dp))
                    Text(title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                }
                Text(text, fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp, modifier = Modifier.padding(top = 4.dp))
            }
        }
        Spacer(Modifier.height(4.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PillButton("🎙️ Asszisztens beállítása", {
                runCatching {
                    ctx.startActivity(android.content.Intent(android.provider.Settings.ACTION_VOICE_INPUT_SETTINGS).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
                }.onFailure { toast(ctx, "A beállítás nem nyitható meg ezen az eszközön.") }
            })
            PillButton("🔗 Távoli elérés", { UiState.openPanel("remote") })
        }
    }
}

/* ------------------------------- statisztika -------------------------------- */

@Composable
fun StatsPanel() {
    val now = System.currentTimeMillis()
    val cal = Calendar.getInstance()
    cal.timeInMillis = now
    val dayStart = (cal.clone() as Calendar).apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis
    val monthStart = (cal.clone() as Calendar).apply { set(Calendar.DAY_OF_MONTH, 1); set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis
    val today = Db.usage.filter { it.ts >= dayStart }
    val month = Db.usage.filter { it.ts >= monthStart }
    val tIn = today.sumOf { it.tokensIn }; val tOut = today.sumOf { it.tokensOut }; val tCost = today.sumOf { it.costUsd }
    val mIn = month.sumOf { it.tokensIn }; val mOut = month.sumOf { it.tokensOut }; val mCost = month.sumOf { it.costUsd }
    val limit = Db.settings.value.budgetLimitUsd
    PanelScaffold("Statisztika") {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SectionCard(modifier = Modifier.weight(1f)) {
                Text("Ma", fontSize = 12.5.sp, color = Pal.muted, fontWeight = FontWeight.SemiBold)
                Text(fmtUsdFine(tCost), fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Pal.text, modifier = Modifier.padding(top = 2.dp))
                Text("${fmtNumber(tIn.toLong())} be · ${fmtNumber(tOut.toLong())} ki", fontSize = 11.5.sp, color = Pal.muted)
            }
            SectionCard(modifier = Modifier.weight(1f)) {
                Text("Ez a hónap", fontSize = 12.5.sp, color = Pal.muted, fontWeight = FontWeight.SemiBold)
                Text(fmtUsdFine(mCost), fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Pal.text, modifier = Modifier.padding(top = 2.dp))
                Text("${fmtNumber(mIn.toLong())} be · ${fmtNumber(mOut.toLong())} ki", fontSize = 11.5.sp, color = Pal.muted)
            }
        }
        if (limit > 0.0) {
            val ratio = (mCost / limit).coerceIn(0.0, 1.0).toFloat()
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Havi keret", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
                    Text("${fmtUsd(mCost)} / ${fmtUsd(limit)} (${(ratio * 100).toInt()}%)", fontSize = 13.sp, color = if (ratio >= 0.8f) Pal.danger else Pal.textSoft, fontWeight = FontWeight.Medium)
                }
                Spacer(Modifier.height(8.dp))
                Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(6.dp)).background(Pal.surface2)) {
                    Box(Modifier.fillMaxWidth(ratio).height(10.dp).clip(RoundedCornerShape(6.dp)).background(if (ratio >= 0.8f) Pal.danger else Pal.accent))
                }
                if (ratio >= 0.8f) Text(if (ratio >= 1f) "A keret elfogyott – a TreeAI figyelmeztet, mielőtt tovább költene." else "A keret 80%-a felett jársz.", fontSize = 12.5.sp, color = Pal.danger, modifier = Modifier.padding(top = 6.dp))
            }
        } else {
            Text("Havi költségkeretet a Beállításokban adhatsz meg (0 = nincs keret).", fontSize = 12.5.sp, color = Pal.muted)
        }

        // Napi költség az elmúlt 14 napban
        val days = (0..13).map { back ->
            val c = Calendar.getInstance().apply { timeInMillis = dayStart; add(Calendar.DAY_OF_YEAR, -back) }
            val s = c.timeInMillis
            val e = (c.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, 1) }.timeInMillis
            s to Db.usage.filter { it.ts in s until e }.sumOf { it.costUsd }
        }.reversed()
        val maxCost = days.maxOfOrNull { it.second } ?: 0.0
        SectionCard {
            Text("Napi költség (14 nap)", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Spacer(Modifier.height(8.dp))
            if (maxCost <= 0.0) Text("Még nincs elszámolt költség. A modell árát a Beállításokban adhatod meg (USD / 1M token).", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
            else {
                Canvas(Modifier.fillMaxWidth().height(110.dp)) {
                    val n = days.size
                    val gap = size.width * 0.02f
                    val bw = (size.width - gap * (n - 1)) / n
                    for (i in 0 until n) {
                        val h = ((days[i].second / maxCost) * (size.height - 6f)).toFloat().coerceAtLeast(if (days[i].second > 0) 3f else 1f)
                        val color = if (i == n - 1) Pal.accent else Pal.accent.copy(alpha = 0.45f)
                        drawRoundRect(color = color, topLeft = androidx.compose.ui.geometry.Offset(i * (bw + gap), size.height - h), size = androidx.compose.ui.geometry.Size(bw, h), cornerRadius = androidx.compose.ui.geometry.CornerRadius(4f, 4f))
                    }
                }
                Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(fmtDayLabel(days.first().first), fontSize = 10.5.sp, color = Pal.muted)
                    Text("max ${fmtUsdFine(maxCost)}", fontSize = 10.5.sp, color = Pal.muted)
                    Text("ma", fontSize = 10.5.sp, color = Pal.muted)
                }
            }
        }

        // Modellenként
        val byModel = month.groupBy { it.model.ifBlank { "ismeretlen" } }.mapValues { e -> Triple(e.value.sumOf { it.tokensIn }, e.value.sumOf { it.tokensOut }, e.value.sumOf { it.costUsd }) }.entries.sortedByDescending { it.value.third }
        if (byModel.isNotEmpty()) {
            SectionCard {
                Text("Modellenként (ez a hónap)", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                byModel.forEach { (model, v) ->
                    Row(Modifier.fillMaxWidth().padding(top = 6.dp)) {
                        Text(model, fontSize = 13.sp, color = Pal.textSoft, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${fmtNumber(v.first.toLong())}↑ ${fmtNumber(v.second.toLong())}↓ · ${fmtUsdFine(v.third)}", fontSize = 12.sp, color = Pal.muted)
                    }
                }
            }
        }

        // Ügynökönként (ez a hónap)
        val byAgent = month.groupBy { it.agentId }.mapValues { e -> e.value.sumOf { it.costUsd } }.entries.sortedByDescending { it.value }
        if (byAgent.isNotEmpty()) {
            SectionCard {
                Text("Ügynökönként (ez a hónap)", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                byAgent.forEach { (id, cost) ->
                    val a = Db.agent(id)
                    Row(Modifier.fillMaxWidth().padding(top = 6.dp)) {
                        Text("${a?.emoji ?: "🤖"} ${a?.name ?: if (id.isBlank()) "Ismeretlen" else id}", fontSize = 13.sp, color = Pal.textSoft, modifier = Modifier.weight(1f))
                        Text(fmtUsdFine(cost), fontSize = 12.sp, color = Pal.muted)
                    }
                }
            }
        }
        Text("A költség becslés: a Beállításokban megadott bemeneti és kimeneti ár alapján számolja a TreeAI (USD / 1M token). Ha az árak 0-k, a költség is 0.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
    }
}

private fun fmtDayLabel(ts: Long): String {
    val c = Calendar.getInstance().apply { timeInMillis = ts }
    return "${c.get(Calendar.MONTH) + 1}.${c.get(Calendar.DAY_OF_MONTH)}."
}

/* --------------------------------- promptok -------------------------------- */

@Serializable
data class PromptItem(val id: String, val title: String, val text: String)

object Prompts {
    private const val KEY = "prompts_v1"
    fun list(): List<PromptItem> = runCatching { AppJson.decodeFromString(ListSerializer(PromptItem.serializer()), Kv.get(KEY, "[]")) }.getOrDefault(emptyList())
    fun save(items: List<PromptItem>) { Kv.put(KEY, AppJson.encodeToString(ListSerializer(PromptItem.serializer()), items)) }
}

@Composable
fun PromptsPanel() {
    val ctx = LocalContext.current
    var title by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var items by remember { mutableStateOf(Prompts.list()) }
    PanelScaffold("Promptok") {
        Text("Mentett utasítások: a beírómezőbe illeszted, és kiegészíted a konkrét adatokkal. A koppintás a chat beírómezőjébe teszi a szöveget, a panel bezárul.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        SectionCard {
            Field("Cím", title, { title = it }, placeholder = "pl. E-mail megfogalmazása")
            Spacer(Modifier.height(6.dp))
            MultiField("Utasítás", text, { text = it }, minLines = 3, placeholder = "pl. Fogalmazz egy udvarias e-mailt az alábbi ügyben: …")
            Spacer(Modifier.height(6.dp))
            PrimaryButton("Mentés", {
                if (text.isBlank()) { toast(ctx, "Az utasítás üres."); return@PrimaryButton }
                val next = items + PromptItem(newId("p"), title.ifBlank { text.take(30) }, text.trim())
                Prompts.save(next); items = next; title = ""; text = ""
                toast(ctx, "Prompt mentve")
            })
        }
        if (items.isEmpty()) EmptyState("✨", "Még nincs mentett prompt", "Mentsd el a gyakran használt utasításaidat.")
        items.forEach { p ->
            SectionCard(onClick = {
                UiState.composer = p.text
                UiState.closePanel()
            }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).clickable {
                        UiState.composer = p.text
                        UiState.closePanel()
                    }) {
                        Text(p.title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                        Text(p.text, fontSize = 12.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                    }
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { val next = items - p; Prompts.save(next); items = next }, tint = Pal.muted, size = 34.dp)
                }
            }
        }
    }
}

/* ----------------------------------- MCP ----------------------------------- */

@Composable
fun McpPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    PanelScaffold("MCP kiszolgálók") {
        Text("Az MCP (Model Context Protocol) külső eszközkiszolgálók csatlakoztatása: egy Streamable HTTP végpont URL-je. Ha csatlakozik, az eszközei mindkét ügynökfajtának (TreeBit, TreeByte) elérhetők a chatben. A token (ha kell) a fejlécbe kerül.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        SectionCard {
            Field("Név", name, { name = it }, placeholder = "pl. Saját eszközeim")
            Spacer(Modifier.height(6.dp))
            Field("Végpont URL", url, { url = it }, placeholder = "https://pelda.hu/mcp")
            Spacer(Modifier.height(6.dp))
            Field("Token (opcionális)", token, { token = it }, secret = true)
            Spacer(Modifier.height(8.dp))
            PrimaryButton("Hozzáadás és kapcsolódás", {
                if (url.isBlank()) { toast(ctx, "Add meg a végpont URL-jét."); return@PrimaryButton }
                val srv = McpServer(id = newId("mcp"), name = name.ifBlank { url.substringAfter("//").substringBefore("/") }, url = url.trim(), token = token.trim())
                Db.saveMcp(srv)
                name = ""; url = ""; token = ""
                busy = srv.id
                scope.launch {
                    val res = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(srv) } }
                    busy = ""
                    res.onSuccess { s -> toast(ctx, if (s.lastError.isBlank()) "Kapcsolódva: ${s.toolCount} eszköz" else "Hiba: ${s.lastError}") }
                    res.onFailure { toast(ctx, "Hiba: ${it.message}") }
                }
            })
        }
        if (busy.isNotBlank()) Row(verticalAlignment = Alignment.CenterVertically) { androidx.compose.material3.CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp); Spacer(Modifier.width(8.dp)); Text("Kapcsolódás…", fontSize = 13.sp, color = Pal.muted) }
        if (Db.mcp.isEmpty()) EmptyState("🔌", "Még nincs MCP kiszolgáló", "Adj hozzá egy Streamable HTTP végpontot.")
        Db.mcp.forEach { s ->
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(s.name, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(s.url, fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { Db.deleteMcp(s.id) }, tint = Pal.muted, size = 34.dp)
                }
                Text(
                    if (s.lastError.isNotBlank()) "⚠ ${s.lastError}" else "✅ ${s.toolCount} eszköz elérhető",
                    fontSize = 12.5.sp, color = if (s.lastError.isNotBlank()) Pal.danger else Pal.accentStrong, modifier = Modifier.padding(top = 4.dp)
                )
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    PillButton(if (busy == s.id) "Kapcsolódás…" else "Újratöltés", {
                        busy = s.id
                        scope.launch {
                            val res = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(s) } }
                            busy = ""
                            res.onSuccess { u -> toast(ctx, if (u.lastError.isBlank()) "Kapcsolódva: ${u.toolCount} eszköz" else "Hiba: ${u.lastError}") }
                            res.onFailure { toast(ctx, "Hiba: ${it.message}") }
                        }
                    })
                    Spacer(Modifier.width(10.dp))
                    Box(Modifier.weight(1f)) { SwitchRow("Bekapcsolva", s.enabled, { on -> Db.saveMcp(s.copy(enabled = on)) }) }
                }
            }
        }
    }
}
