package hu.treeai.android.ui

import android.os.Environment
import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.Image
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.model.Note
import hu.treeai.android.model.RemoteHost
import hu.treeai.android.remote.RemoteClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/* ------------------------------ segédek ------------------------------------ */

@Composable
fun SubScaffold(title: String, onBack: () -> Unit, scroll: Boolean = true, trailing: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().background(Pal.bg).systemBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 8.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconBtn(Icons.Rounded.ArrowBack, "Vissza", onBack)
            Text(title, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            trailing()
            IconBtn(Icons.Rounded.Close, "Bezárás", { UiState.closePanel() })
        }
        DividerLine()
        if (scroll) Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
        else Column(Modifier.fillMaxSize().padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

private fun js(o: JsonObject, key: String): String = o[key]?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }.orEmpty()
private fun jl(o: JsonObject, key: String): Long = o[key]?.let { runCatching { it.jsonPrimitive.contentOrNull?.toLongOrNull() }.getOrNull() } ?: 0L
private fun jo(o: JsonObject, key: String): JsonObject? = o[key] as? JsonObject
private fun ja(o: JsonObject, key: String): JsonArray = (o[key] as? JsonArray) ?: JsonArray(emptyList())

private data class RMsg(val role: String, val content: String, val name: String = "", val emoji: String = "", val error: String = "")

private fun parseMsgs(arr: JsonArray): List<RMsg> = arr.mapNotNull { el ->
    val o = el as? JsonObject ?: return@mapNotNull null
    val sender = jo(o, "sender")
    RMsg(
        role = js(o, "role").ifBlank { "assistant" },
        content = js(o, "content"),
        name = sender?.let { js(it, "name") }.orEmpty(),
        emoji = sender?.let { js(it, "emoji") }.orEmpty(),
        error = js(o, "error")
    )
}

/* -------------------------------- fő lista --------------------------------- */

@Composable
fun RemotePanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf("list") }
    var code by remember { mutableStateOf("") }
    var lanUrl by remember { mutableStateOf("") }
    var secret by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("Laptop") }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf("") }
    var del by remember { mutableStateOf<RemoteHost?>(null) }

    fun doPair() {
        if (code.length != 6) { msg = "A párosítási kód 6 számjegy."; return }
        if (lanUrl.isBlank() && secret.isBlank()) { msg = "Add meg a laptop helyi címét (ugyanaz a Wi-Fi), vagy az átjáró titkát a QR-kódból."; return }
        busy = true; msg = "Párosítás…"
        val h = RemoteHost(id = newId("h"), name = name.ifBlank { "Laptop" }, url = lanUrl.trim().trimEnd('/'), secret = secret.trim())
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { RemoteClient(h).pair(code.trim(), h.secret, name.ifBlank { "Android telefon" }) } }
            busy = false
            r.onSuccess { j ->
                val token = js(j, "token")
                val sec = js(j, "secret").ifBlank { h.secret }
                val devId = js(j, "deviceId")
                val hostObj = jo(j, "host")
                val ver = hostObj?.let { js(it, "version") }.orEmpty()
                val urls = hostObj?.let { ja(it, "urls") }?.mapNotNull { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }.orEmpty()
                val bestUrl = h.url.ifBlank { urls.firstOrNull { it.startsWith("http://") } ?: urls.firstOrNull().orEmpty() }
                val saved = h.copy(token = token, secret = sec, deviceId = devId, version = ver, lastSeen = System.currentTimeMillis(), url = bestUrl)
                Db.saveHost(saved)
                toast(ctx, "Párosítva: ${saved.name} ${ver}")
                code = ""; secret = ""; lanUrl = ""; msg = ""; mode = "list"
            }.onFailure { e -> msg = "Nem sikerült: ${e.message}" }
        }
    }

    PanelScaffold("Távoli elérés", trailing = {
        IconBtn(Icons.Rounded.Add, "Laptop párosítása", { mode = if (mode == "list") "addPair" else "list"; msg = "" })
    }) {
        if (mode == "list") {
            Text("A telefon a laptop TreeAI 0.3.2-jéhez csatlakozik: ha ugyanazon a Wi-Fi-n vagytok, közvetlenül a helyi hálózaton; ha nem, a Firebase átjárón keresztül (ingyenes). A laptopon a TreeAI-ban kapcsold be a Távoli elérést, és olvasd be a párosítási kódot (6 számjegy).", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
            if (Db.hosts.isEmpty()) EmptyState("🔗", "Még nincs párosított laptop", "Koppints a jobb felső + gombra, és írd be a laptopon látható kódot.")
            Db.hosts.forEach { h ->
                RowCard(onClick = { UiState.openPanel("remoteHost", h.id) }) {
                    Text("💻", fontSize = 20.sp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(h.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${if (h.version.isNotBlank()) "TreeAI ${h.version} · " else ""}${h.url.ifBlank { "átjáró" }}", fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(if (h.lastSeen > 0) "Utoljára: ${fmtRelative(h.lastSeen)}" else "Még nem kapcsolódott", fontSize = 11.5.sp, color = Pal.muted)
                    }
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { del = h }, tint = Pal.muted, size = 34.dp)
                }
            }
            if (Db.hosts.isNotEmpty()) {
                Text("A kártyára koppintva beszélgethetsz a laptop ügynökeivel, fájlokat tölthetsz le és fel, jegyzeteket hozhatsz át, vagy műveleteket indíthatsz a laptopon.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PillButton("➕ Új laptop párosítása", { mode = "addPair"; msg = "" })
            }
        } else {
            SectionCard {
                Text("Laptop párosítása", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text("A laptopon: TreeAI → Távoli elérés → Új eszköz párosítása. A képernyőn megjelenik egy 6 jegyű kód (és egy QR-kód, amiben a cím és az átjáró titka is benne van).", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
                Spacer(Modifier.height(8.dp))
                Field("Párosítási kód", code, { v -> code = v.filter { it.isDigit() }.take(6) }, numeric = true, placeholder = "123456")
                Spacer(Modifier.height(8.dp))
                Field("A laptop címe a helyi hálózaton (ha ugyanazon a Wi-Fi-n vagytok)", lanUrl, { lanUrl = it }, placeholder = "http://192.168.1.5:47800")
                Spacer(Modifier.height(8.dp))
                Field("Átjáró titka (a QR-kódból, ha nem ugyanazon a Wi-Fi-n vagytok)", secret, { secret = it }, secret = true, placeholder = "base64url titok")
                Spacer(Modifier.height(8.dp))
                Field("Ez a telefon neve a laptopon", name, { name = it }, placeholder = "Telefon")
                Spacer(Modifier.height(10.dp))
                PrimaryButton(if (busy) "Párosítás…" else "Párosítás", { doPair() }, enabled = !busy, modifier = Modifier.fillMaxWidth())
                if (busy) Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp)
                    Spacer(Modifier.width(8.dp))
                    Text("A laptop válaszára várok… (helyi hálózaton azonnal, átjárón néhány másodperc)", fontSize = 12.5.sp, color = Pal.muted)
                }
                if (msg.isNotBlank()) Text(msg, fontSize = 13.sp, color = if (msg.startsWith("Nem sikerült")) Pal.danger else Pal.textSoft, modifier = Modifier.padding(top = 8.dp), lineHeight = 18.sp)
            }
        }
    }
    del?.let { h ->
        ConfirmDialog("Laptop törlése", "Törlöd a(z) „${h.name}” párosítást? A laptopon a kapcsolat ettől még megmarad, de ez a telefon többé nem éri el.", onConfirm = {
            Db.deleteHost(h.id); del = null
        }, onDismiss = { del = null })
    }
}

/* ----------------------------- egy laptop nézete --------------------------- */

@Composable
fun RemoteHostPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val host = Db.host(UiState.panelArg)
    if (host == null) {
        PanelScaffold("Távoli elérés") { EmptyState("🔗", "A laptop nincs meg", "Lehet, hogy törölted.") }
        return
    }
    val client = remember(host.id, host.token, host.url, host.secret) { RemoteClient(host) }
    var ping by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    fun doPing() {
        busy = true; ping = "Kapcsolat ellenőrzése…"
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { client.ping() } }
            busy = false
            r.onSuccess { j ->
                val v = js(j, "version"); val n = js(j, "name")
                ping = "✅ Elérhető: $n (TreeAI $v) – útvonal: ${if (client.lastRoute == "lan") "helyi hálózat" else "Firebase átjáró"}"
                val cur = Db.host(host.id)
                if (cur != null) Db.saveHost(cur.copy(lastSeen = System.currentTimeMillis(), version = v.ifBlank { cur.version }))
            }.onFailure { ping = "❌ ${it.message}" }
        }
    }

    LaunchedEffect(host.id) { if (ping.isBlank()) doPing() }

    PanelScaffold("💻 ${host.name}") {
        SectionCard {
            Text(host.name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("${if (host.version.isNotBlank()) "TreeAI ${host.version} · " else ""}${host.url.ifBlank { "csak átjáró" }}", fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
            if (ping.isNotBlank()) Text(ping, fontSize = 13.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 6.dp), lineHeight = 18.sp)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PillButton(if (busy) "Ellenőrzés…" else "🔄 Kapcsolat ellenőrzése", { doPing() })
                if (host.url.isNotBlank()) PillButton("Helyi cím újrapróbálása", { client.resetLanCache(); doPing() })
            }
        }
        val tiles = listOf(
            Triple("rcontrol", "🖥️", "Vezérlés – élő képernyőkép, koppintás, gépelés, billentyűk és laptop-ébresztés"),
            Triple("convs", "💬", "Beszélgetések – a laptop ügynökeivel folytathatod a munkát, új üzenetet küldhetsz"),
            Triple("rfiles", "📁", "Fájlok – letöltés a laptopról és feltöltés a laptopra"),
            Triple("rnotes", "📝", "Jegyzetek – a laptop jegyzeteinek letöltése, helyi jegyzet küldése"),
            Triple("ractions", "⚡", "Műveletek – értesítés és weboldal megnyitása a laptopon")
        )
        tiles.forEach { (id, icon, label) ->
            RowCard(onClick = { UiState.openPanel(id, host.id) }) {
                Text(icon, fontSize = 20.sp)
                Spacer(Modifier.width(10.dp))
                Text(label, fontSize = 14.sp, color = Pal.text, modifier = Modifier.weight(1f), lineHeight = 19.sp)
            }
        }
        Text("A laptop csak gépen működő funkciói (asztali programok, képernyővezérlés, Pet) a laptopon érhetők el; a fájlok és a beszélgetések innen is elérhetők.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
    }
}

/* ------------------------- laptop beszélgetések ---------------------------- */

@Composable
fun RemoteConvsPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val host = Db.host(UiState.panelArg)
    if (host == null) { SubScaffold("Beszélgetések", { UiState.openPanel("remote") }) { EmptyState("🔗", "A laptop nincs meg") }; return }
    val client = remember(host.id) { RemoteClient(host) }
    var targets by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var agentId by remember { mutableStateOf("bit") }
    var agentName by remember { mutableStateOf("Bit") }
    var convs by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf("") }

    fun loadConvs(id: String) {
        busy = true
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { client.conversations(id) } }
            busy = false
            r.onSuccess { arr -> convs = arr.mapNotNull { it as? JsonObject }; msg = if (convs.isEmpty()) "Ezen az ügynökön még nincs beszélgetés – indíts újat." else "" }
            r.onFailure { msg = "Nem sikerült: ${it.message}" }
        }
    }

    LaunchedEffect(host.id) {
        busy = true
        val r = withContext(Dispatchers.IO) { runCatching { client.targets() } }
        r.onSuccess { arr ->
            val list = arr.mapNotNull { it as? JsonObject }.filter { js(it, "type").ifBlank { "agent" } == "agent" }
            targets = list
            val first = list.firstOrNull { js(it, "id") == "bit" } ?: list.firstOrNull()
            if (first != null) { agentId = js(first, "id"); agentName = js(first, "name").ifBlank { agentId } }
        }.onFailure { msg = "Nem sikerült: ${it.message}" }
        busy = false
        loadConvs(agentId)
    }

    SubScaffold("Beszélgetések · ${host.name}", { UiState.openPanel("remoteHost", host.id) }, trailing = {
        IconBtn(Icons.Rounded.Add, "Új beszélgetés", {
            busy = true
            scope.launch {
                val r = withContext(Dispatchers.IO) { runCatching { client.newConversation(agentId) } }
                busy = false
                r.onSuccess { j ->
                    val c = jo(j, "conversation")
                    val cid = c?.let { js(it, "id") }.orEmpty()
                    if (cid.isNotBlank()) UiState.openPanel("rchat", "${host.id}|$cid|${c?.let { js(it, "title") }.orEmpty()}|$agentName")
                }.onFailure { msg = "Nem sikerült: ${it.message}" }
            }
        })
    }) {
        if (targets.isNotEmpty()) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                targets.forEach { t ->
                    val id = js(t, "id")
                    PillButton("${js(t, "emoji")} ${js(t, "name").ifBlank { id }}", { agentId = id; agentName = js(t, "name").ifBlank { id }; loadConvs(id) }, selected = agentId == id)
                }
            }
        }
        if (busy) Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp); Spacer(Modifier.width(8.dp)); Text("Betöltés…", fontSize = 13.sp, color = Pal.muted) }
        if (msg.isNotBlank()) Text(msg, fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp)
        convs.forEach { c ->
            val cid = js(c, "id"); val title = js(c, "title").ifBlank { "Új beszélgetés" }
            RowCard(onClick = { UiState.openPanel("rchat", "${host.id}|$cid|$title|$agentName") }) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(title, fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        if (js(c, "running") == "true") { Spacer(Modifier.width(6.dp)); Dot(Pal.amber) }
                    }
                    val prev = js(c, "preview")
                    if (prev.isNotBlank()) Text(prev, fontSize = 12.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                    Text("${jl(c, "messageCount")} üzenet · ${fmtRelative(jl(c, "updatedAt"))}", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                }
                IconBtn(Icons.Rounded.DeleteOutline, "Törlés", {
                    scope.launch {
                        val r = withContext(Dispatchers.IO) { runCatching { client.deleteConversation(cid) } }
                        if (r.isSuccess) loadConvs(agentId) else msg = "Nem sikerült törölni: ${r.exceptionOrNull()?.message}"
                    }
                }, tint = Pal.muted, size = 34.dp)
            }
        }
    }
}

@Composable
fun RemoteChatPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val parts = UiState.panelArg.split("|")
    val hostId = parts.getOrElse(0) { "" }
    val convId = parts.getOrElse(1) { "" }
    val title = parts.getOrElse(2) { "Beszélgetés" }
    val agentName = parts.getOrElse(3) { "" }
    val host = Db.host(hostId)
    if (host == null) { SubScaffold("Beszélgetés", { UiState.openPanel("remote") }) { EmptyState("🔗", "A laptop nincs meg") }; return }
    val client = remember(host.id) { RemoteClient(host) }
    var messages by remember { mutableStateOf<List<RMsg>>(emptyList()) }
    var running by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf("") }
    var input by remember { mutableStateOf("") }
    var loaded by remember { mutableStateOf(false) }
    var nextAfter by remember { mutableStateOf("") }
    val listState = rememberLazyListState()

    suspend fun refreshAll() {
        val j = withContext(Dispatchers.IO) { client.conversation(convId, 200, null) }
        messages = parseMsgs(ja(j, "messages"))
        running = js(j, "running") == "true"
        nextAfter = js(j, "next").ifBlank { js(j, "after") }
    }

    suspend fun pollOnce() {
        val j = withContext(Dispatchers.IO) { client.conversation(convId, 200, nextAfter.ifBlank { null }) }
        val fresh = parseMsgs(ja(j, "messages"))
        if (fresh.isNotEmpty()) messages = messages + fresh
        running = js(j, "running") == "true"
        nextAfter = js(j, "next").ifBlank { js(j, "after").ifBlank { nextAfter } }
    }

    LaunchedEffect(convId) {
        busy = true
        runCatching { refreshAll() }.onFailure { msg = "Nem sikerült betölteni: ${it.message}" }
        busy = false; loaded = true
        // Ha a laptopon épp fut a válasz, kövessük
        var guard = 0
        while (running && guard < 120) {
            delay(1500); guard++
            runCatching { pollOnce() }.onFailure { running = false }
        }
    }

    LaunchedEffect(messages.size, running) {
        if (messages.isNotEmpty()) runCatching { listState.animateScrollToItem(messages.size - 1) }
    }

    fun send() {
        val text = input.trim()
        if (text.isEmpty() || busy) return
        input = ""
        busy = true; msg = ""
        messages = messages + RMsg("user", text, "Te")
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { client.chat(convId, text) } }
            r.onFailure { busy = false; msg = "Nem sikerült elküldeni: ${it.message}"; return@launch }
            // Válasz követése
            var guard = 0
            var got = 0
            running = true
            while (guard < 160) {
                delay(1200); guard++
                val rr = runCatching { pollOnce() }
                if (rr.isSuccess) {
                    if (messages.size > 0) got = messages.size
                    if (!running && guard > 1) break
                }
                if (!running && got == 0 && guard > 4) break
            }
            busy = false
            if (got == 0) msg = "A laptop még nem válaszolt – koppints a frissítésre később."
        }
    }

    SubScaffold("$agentName · $title", { UiState.openPanel("convs", host.id) }, scroll = false, trailing = {
        IconBtn(Icons.Rounded.Refresh, "Frissítés", {
            if (!busy) scope.launch {
                busy = true
                runCatching { refreshAll() }.onFailure { msg = "Nem sikerült: ${it.message}" }
                busy = false
            }
        })
    }) {
        if (msg.isNotBlank()) Text(msg, fontSize = 12.5.sp, color = Pal.danger, lineHeight = 17.sp)
        LazyColumn(state = listState, modifier = Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(vertical = 4.dp)) {
            if (messages.isEmpty() && loaded && !busy) item { EmptyState("💬", "Még nincs üzenet", "Írj a laptop ügynökének – ott folytatja, ahol a laptopon abbahagyta.") }
            items(messages.size) { i ->
                val m = messages[i]
                when (m.role) {
                    "user" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        Surface(color = Pal.accentSoft, shape = RoundedCornerShape(18.dp, 18.dp, 5.dp, 18.dp)) {
                            Text(m.content, fontSize = 14.5.sp, color = Pal.text, lineHeight = 21.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
                        }
                    }
                    else -> Column(Modifier.fillMaxWidth()) {
                        if (m.name.isNotBlank() || m.emoji.isNotBlank()) Text("${m.emoji} ${m.name}".trim(), fontSize = 11.5.sp, color = Pal.muted, fontWeight = FontWeight.Medium, modifier = Modifier.padding(bottom = 2.dp))
                        if (m.content.isNotBlank()) MarkdownText(m.content, onLink = { openUrl(ctx, it) })
                        if (m.error.isNotBlank()) Text("⚠ ${m.error}", fontSize = 12.5.sp, color = Pal.danger)
                    }
                }
            }
            if (busy) item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(13.dp), color = Pal.accent, strokeWidth = 1.6.dp)
                    Spacer(Modifier.width(8.dp))
                    Text("A laptop ügynöke dolgozik…", fontSize = 13.sp, color = Pal.accentStrong)
                }
            }
        }
        Row(verticalAlignment = Alignment.Bottom) {
            OutlinedTextField(
                value = input, onValueChange = { input = it },
                placeholder = { Text("Írj a laptop ügynökének…", color = Pal.muted.copy(alpha = 0.75f), fontSize = 14.5.sp) },
                maxLines = 4, shape = RoundedCornerShape(22.dp),
                textStyle = TextStyle(fontSize = 15.sp, color = Pal.text),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
                modifier = Modifier.weight(1f)
            )
            if (busy) {
                IconBtn(Icons.Rounded.Close, "Leállítás", {
                    scope.launch { withContext(Dispatchers.IO) { runCatching { client.stop(convId) } }; busy = false; running = false }
                }, tint = Pal.danger)
            } else {
                Surface(color = if (input.isNotBlank()) Pal.accent else Pal.surface2, shape = RoundedCornerShape(22.dp), modifier = Modifier.padding(4.dp).clip(RoundedCornerShape(22.dp)).clickable(enabled = input.isNotBlank()) { send() }) {
                    Text("Küldés", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = if (input.isNotBlank()) androidx.compose.ui.graphics.Color.White else Pal.muted, modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp))
                }
            }
        }
    }
}

/* --------------------------- laptop fájlok -------------------------------- */

@Composable
fun RemoteFilesPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val host = Db.host(UiState.panelArg)
    if (host == null) { SubScaffold("Fájlok", { UiState.openPanel("remote") }) { EmptyState("🔗", "A laptop nincs meg") }; return }
    val client = remember(host.id) { RemoteClient(host) }
    var files by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf("") }
    var tab by remember { mutableStateOf("outbox") }
    var showUpload by remember { mutableStateOf(false) }

    fun load() {
        busy = true
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { client.files("") } }
            busy = false
            r.onSuccess { arr -> files = arr.mapNotNull { it as? JsonObject } }
            r.onFailure { msg = "Nem sikerült: ${it.message}" }
        }
    }
    LaunchedEffect(host.id) { load() }

    SubScaffold("Fájlok · ${host.name}", { UiState.openPanel("remoteHost", host.id) }, trailing = {
        IconBtn(Icons.Rounded.Add, "Feltöltés a laptopra", { showUpload = !showUpload })
    }) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            PillButton("📥 A laptopról (outbox)", { tab = "outbox" }, selected = tab == "outbox")
            PillButton("📤 A laptopra küldött (inbox)", { tab = "inbox" }, selected = tab == "inbox")
        }
        if (showUpload) {
            SectionCard {
                Text("Feltöltés a laptopra", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text("Válassz egy fájlt, ami a telefonon a TreeAI mappájában van (chat-mellékletek, ügynök-munkaterületek). A laptop a saját inbox mappájába teszi.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
                Spacer(Modifier.height(6.dp))
                val local = remember(showUpload) {
                    (Db.attachmentsDir().listFiles()?.filter { it.isFile }?.map { it } ?: emptyList()) +
                        Db.agents.flatMap { a -> Db.listWorkspace(a.id).mapNotNull { Db.resolveInWorkspace(a.id, it.rel) } }
                }
                if (local.isEmpty()) Text("Nincs feltölthető helyi fájl. Csatolj egyet a chatben, vagy importálj a Fájlok panelen.", fontSize = 12.5.sp, color = Pal.muted)
                local.take(40).forEach { f ->
                    RowCard(onClick = {
                        busy = true; msg = "Feltöltés: ${f.name}…"
                        scope.launch {
                            val r = withContext(Dispatchers.IO) { runCatching { client.upload(f.name, f.readBytes()) } }
                            busy = false
                            r.onSuccess { j -> msg = "Feltöltve a laptopra: ${jo(j, "file")?.let { js(it, "name") }?.ifBlank { f.name } ?: f.name}"; load() }
                            r.onFailure { msg = "Nem sikerült feltölteni: ${it.message}" }
                        }
                    }) {
                        Text("📤", fontSize = 16.sp)
                        Spacer(Modifier.width(8.dp))
                        Text(f.name, fontSize = 13.5.sp, color = Pal.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(fmtBytes(f.length()), fontSize = 11.5.sp, color = Pal.muted)
                    }
                }
            }
        }
        if (busy) Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp); Spacer(Modifier.width(8.dp)); Text("Dolgozom…", fontSize = 13.sp, color = Pal.muted) }
        if (msg.isNotBlank()) Text(msg, fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp)
        val list = files.filter { js(it, "direction") == tab }
        if (list.isEmpty() && !busy) EmptyState(if (tab == "outbox") "📥" else "📤", if (tab == "outbox") "Nincs fájl a laptopon" else "Nincs fájl, amit a telefon küldött", if (tab == "outbox") "A laptopon az outbox mappába tett fájlok itt jelennek meg." else "Feltöltés a jobb felső + gombbal.")
        list.forEach { f ->
            val id = js(f, "id"); val name = js(f, "name")
            RowCard {
                Text(if (js(f, "kind") == "image") "🖼" else "📄", fontSize = 18.sp)
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    Text(name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${fmtBytes(jl(f, "size"))} · ${js(f, "modified").take(16).replace("T", " ")}", fontSize = 11.5.sp, color = Pal.muted)
                }
                PillButton("Letöltés", {
                    busy = true; msg = "Letöltés: $name…"
                    scope.launch {
                        val r = withContext(Dispatchers.IO) { runCatching { client.download(id) } }
                        busy = false
                        r.onSuccess { bytes ->
                            val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: ctx.filesDir
                            val dest = File(dir, name.replace(Regex("[\\\\/:*?\"<>|]"), "_"))
                            val ok = runCatching { dest.writeBytes(bytes) }.isSuccess
                            msg = if (ok) "Letöltve: ${dest.absolutePath}" else "Nem sikerült a mentés."
                        }.onFailure { msg = "Nem sikerült letölteni: ${it.message}" }
                    }
                })
                IconBtn(Icons.Rounded.DeleteOutline, "Törlés", {
                    scope.launch {
                        val r = withContext(Dispatchers.IO) { runCatching { client.deleteFile(id) } }
                        if (r.isSuccess) load() else msg = "Nem sikerült törölni: ${r.exceptionOrNull()?.message}"
                    }
                }, tint = Pal.muted, size = 34.dp)
            }
        }
    }
}

/* -------------------------- laptop jegyzetek ------------------------------- */

@Composable
fun RemoteNotesPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val host = Db.host(UiState.panelArg)
    if (host == null) { SubScaffold("Jegyzetek", { UiState.openPanel("remote") }) { EmptyState("🔗", "A laptop nincs meg") }; return }
    val client = remember(host.id) { RemoteClient(host) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf("") }

    fun pull() {
        busy = true; msg = "Jegyzetek letöltése…"
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { client.notes() } }
            busy = false
            r.onSuccess { j ->
                val arr = ja(j, "notes")
                var added = 0; var updated = 0
                for (el in arr) {
                    val o = el as? JsonObject ?: continue
                    val id = js(o, "id"); if (id.isBlank()) continue
                    val title = js(o, "title"); val body = js(o, "body")
                    val upd = parseTime(js(o, "updatedAt"))
                    val cur = Db.note(id)
                    if (cur == null) {
                        Db.saveNote(Note(id = id, title = title, body = body, createdAt = parseTime(js(o, "createdAt")).takeIf { it > 0 } ?: upd, updatedAt = upd, folderId = js(o, "folderId").ifBlank { null }, dirty = false, cloudAt = System.currentTimeMillis()))
                        added++
                    } else if (upd > cur.updatedAt && cur.dirty) {
                        // A laptopon frissebb: a felhő változatát vesszük át
                        Db.saveNote(cur.copy(title = title, body = body, updatedAt = upd, dirty = false, cloudAt = System.currentTimeMillis()))
                        updated++
                    } else if (upd > cur.updatedAt && !cur.dirty) {
                        Db.saveNote(cur.copy(title = title, body = body, updatedAt = upd, cloudAt = System.currentTimeMillis()))
                        updated++
                    }
                }
                msg = "Kész: $added új jegyzet, $updated frissítve (összesen ${arr.size} a laptopon)."
            }.onFailure { msg = "Nem sikerült: ${it.message}" }
        }
    }

    SubScaffold("Jegyzetek · ${host.name}", { UiState.openPanel("remoteHost", host.id) }) {
        Text("A laptop jegyzeteit letöltheted (ha még nincs meg, bekerül a telefonra; ha a laptopon frissebb, frissül). A telefonon lévő jegyzetet a „Küld” gombbal új jegyzetként küldheted át a laptopra. A folyamatos kétirányú szinkron a Beállításokban megadható szinkronkóddal működik (Firestore).", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        PrimaryButton(if (busy) "Letöltés…" else "⬇ Laptop jegyzeteinek letöltése", { pull() }, enabled = !busy, modifier = Modifier.fillMaxWidth())
        if (msg.isNotBlank()) Text(msg, fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp)
        SubHeader("Jegyzetek a telefonon (${Db.notes.count { !it.deleted }})")
        Db.notes.filter { !it.deleted }.sortedByDescending { it.updatedAt }.forEach { n ->
            RowCard {
                Column(Modifier.weight(1f)) {
                    Text(n.title.ifBlank { "Cím nélkül" }, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${fmtRelative(n.updatedAt)}${if (n.dirty) " · helyi változás" else ""}", fontSize = 11.5.sp, color = Pal.muted)
                }
                PillButton("Küld", {
                    busy = true; msg = "Küldés: ${n.title.ifBlank { "Cím nélkül" }}…"
                    scope.launch {
                        val r = withContext(Dispatchers.IO) { runCatching { client.saveNote(null, n.title, n.body) } }
                        busy = false
                        r.onSuccess { msg = "Elküldve a laptopra: ${n.title.ifBlank { "Cím nélkül" }}" }
                            .onFailure { msg = "Nem sikerült: ${it.message}" }
                    }
                })
            }
        }
    }
}

private fun parseTime(s: String): Long {
    if (s.isBlank()) return 0L
    s.toLongOrNull()?.let { return it }
    return runCatching { java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", java.util.Locale.US).parse(s)?.time ?: 0L }.getOrDefault(0L)
}

/* --------------------------- laptop műveletek ------------------------------ */

@Composable
fun RemoteActionsPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val host = Db.host(UiState.panelArg)
    if (host == null) { SubScaffold("Műveletek", { UiState.openPanel("remote") }) { EmptyState("🔗", "A laptop nincs meg") }; return }
    val client = remember(host.id) { RemoteClient(host) }
    var title by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    SubScaffold("Műveletek · ${host.name}", { UiState.openPanel("remoteHost", host.id) }) {
        Text("Kis műveletek a laptopon: értesítés megjelenítése, vagy egy weboldal megnyitása a laptop böngészőjében.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        SectionCard {
            Text("Értesítés a laptopon", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Spacer(Modifier.height(6.dp))
            Field("Cím", title, { title = it }, placeholder = "TreeAI")
            Spacer(Modifier.height(6.dp))
            Field("Szöveg", body, { body = it }, placeholder = "pl. Kész a jelentés, nézd meg!")
            Spacer(Modifier.height(8.dp))
            PrimaryButton("Értesítés küldése", {
                busy = true; msg = ""
                scope.launch {
                    val r = withContext(Dispatchers.IO) { runCatching { client.action("notify", mapOf("title" to title.ifBlank { "TreeAI" }, "body" to body)) } }
                    busy = false
                    msg = if (r.isSuccess) "✅ Értesítés elküldve a laptopra." else "❌ ${r.exceptionOrNull()?.message}"
                }
            }, enabled = !busy)
        }
        SectionCard {
            Text("Weboldal megnyitása a laptopon", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Spacer(Modifier.height(6.dp))
            Field("Cím", url, { url = it }, placeholder = "https://…")
            Spacer(Modifier.height(8.dp))
            PrimaryButton("Megnyitás a laptopon", {
                busy = true; msg = ""
                scope.launch {
                    val r = withContext(Dispatchers.IO) { runCatching { client.action("open_url", mapOf("url" to url.trim())) } }
                    busy = false
                    msg = if (r.isSuccess) "✅ Megnyitva a laptopon." else "❌ ${r.exceptionOrNull()?.message}"
                }
            }, enabled = !busy && url.isNotBlank())
        }
        if (busy) Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp); Spacer(Modifier.width(8.dp)); Text("Dolgozom…", fontSize = 13.sp, color = Pal.muted) }
        if (msg.isNotBlank()) Text(msg, fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp)
    }
}
