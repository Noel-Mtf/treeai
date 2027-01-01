package hu.treeai.android.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.data.Db
import hu.treeai.android.remote.RemoteClient
import hu.treeai.android.remote.RemoteControlProtocol
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun RemoteControlPanel() {
    val host = Db.host(UiState.panelArg)
    if (host == null) { PanelScaffold("Vezérlés") { EmptyState("🖥️", "A laptop nincs meg") }; return }
    val client = remember(host.id, host.token, host.secret) { RemoteClient(host) }
    val scope = rememberCoroutineScope()
    var rid by remember { mutableStateOf("") }; var sid by remember { mutableStateOf("") }
    var state by remember { mutableStateOf("Indíts vezérlést, majd hagyd jóvá a laptopon.") }
    var bitmap by remember { mutableStateOf<android.graphics.Bitmap?>(null) }
    var screenW by remember { mutableStateOf(0) }; var screenH by remember { mutableStateOf(0) }
    var input by remember { mutableStateOf("") }; var scrollMode by remember { mutableStateOf(false) }
    var apps by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    // 1.0.4: a koppintás és a hosszú nyomás annak a pontnak a koordinátáját küldi, ahova a felhasználó ért (nem a kép közepét).
    var tapPos by remember { mutableStateOf<Offset?>(null) }
    var tapSize by remember { mutableStateOf(IntSize.Zero) }
    fun cmd(o: JsonObject) { if (sid.isBlank()) return; scope.launch { withContext(Dispatchers.IO) { runCatching { client.ctlCommand(sid, o) } } } }
    fun request() { if (rid.isNotBlank() || sid.isNotBlank()) return; busy = true; state = "Várd meg, hogy a laptopon jóváhagyd a vezérlést."; scope.launch { val r = withContext(Dispatchers.IO) { runCatching { client.ctlRequest("TreeAI Android") } }; busy = false; r.onSuccess { rid = it["rid"]?.jsonPrimitive?.contentOrNull.orEmpty() }.onFailure { state = "Hiba: ${it.message}" } } }
    LaunchedEffect(rid) { if (rid.isBlank()) return@LaunchedEffect; repeat(90) { delay(1000); val r = withContext(Dispatchers.IO) { runCatching { client.ctlStatus(rid) }.getOrNull() }; val st = r?.get("state")?.jsonPrimitive?.contentOrNull.orEmpty(); if (st == "granted") { sid = r?.get("sid")?.jsonPrimitive?.contentOrNull.orEmpty(); state = "Aktív"; return@repeat }; if (st == "denied") { state = r?.get("error")?.jsonPrimitive?.contentOrNull ?: "A laptop elutasította a vezérlést."; return@repeat } } }
    LaunchedEffect(sid) { while (sid.isNotBlank()) { val r = withContext(Dispatchers.IO) { runCatching { client.ctlFrame(sid, 60, 1280) }.getOrNull() }; if (r?.ok() == true && r.body.isNotEmpty()) { bitmap = BitmapFactory.decodeByteArray(r.body, 0, r.body.size); screenW = r.headers["x-screen-w"]?.toIntOrNull() ?: bitmap?.width ?: 1; screenH = r.headers["x-screen-h"]?.toIntOrNull() ?: bitmap?.height ?: 1 }; delay(1000) } }
    fun point(x: Float, y: Float, w: Int, h: Int): Pair<Int, Int> { val b = bitmap ?: return 0 to 0; return RemoteControlProtocol.fitPoint(x, y, w, h, b.width, b.height, screenW.takeIf { it > 0 } ?: b.width, screenH.takeIf { it > 0 } ?: b.height) }
    SubScaffold("Vezérlés · ${host.name}", { UiState.openPanel("remoteHost", host.id) }, scroll = false) {
        Text(state, color = if (state.startsWith("Hiba") || state.contains("elutas")) Pal.danger else Pal.textSoft, fontSize = 13.sp)
        val b = bitmap
        if (b != null) Box(Modifier.fillMaxWidth().weight(1f).pointerInput(sid) { awaitPointerEventScope { while (true) { val ev = awaitPointerEvent(PointerEventPass.Initial); val ch = ev.changes.firstOrNull(); if (ch != null) { tapPos = ch.position; tapSize = size } } } }.pointerInput(sid, scrollMode) { detectDragGestures(onDragEnd = {}, onDragCancel = {}, onDrag = { change, drag -> change.consume(); val (x1, y1) = point(change.position.x, change.position.y, size.width, size.height); val (x2, y2) = point(change.position.x + drag.x * 8, change.position.y + drag.y * 8, size.width, size.height); if (scrollMode) cmd(buildJsonObject { put("t", "scroll"); put("x", x1); put("y", y1); put("dy", drag.y.toInt()) }) else cmd(buildJsonObject { put("t", "move"); put("x", x2); put("y", y2) }) }) }.combinedClickable(onClick = { val q = tapPos; val sz = if (tapSize.width > 0) tapSize else IntSize(b.width, b.height); val p = point(q?.x ?: (sz.width / 2).toFloat(), q?.y ?: (sz.height / 2).toFloat(), sz.width, sz.height); cmd(buildJsonObject { put("t", "tap"); put("x", p.first); put("y", p.second) }) }, onLongClick = { val q = tapPos; val sz = if (tapSize.width > 0) tapSize else IntSize(b.width, b.height); val p = point(q?.x ?: (sz.width / 2).toFloat(), q?.y ?: (sz.height / 2).toFloat(), sz.width, sz.height); cmd(buildJsonObject { put("t", "right"); put("x", p.first); put("y", p.second) }) }).padding(2.dp)) { Image(b.asImageBitmap(), "A laptop képernyője", Modifier.fillMaxSize()) }
        else Box(Modifier.fillMaxWidth().weight(1f)) { Text("A laptop képe a jóváhagyás után jelenik meg.", color = Pal.muted) }
        Row(horizontalArrangement = Arrangement.spacedBy(5.dp), modifier = Modifier.fillMaxWidth()) { listOf("esc", "tab", "win", "copy", "paste").forEach { k -> PillButton(k.replaceFirstChar { it.uppercase() }, { cmd(buildJsonObject { put("t", "key"); put("key", k) }) }) }; PillButton("Görgetés", { scrollMode = !scrollMode }, selected = scrollMode) }
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) { OutlinedTextField(input, { input = it }, Modifier.weight(1f), singleLine = true, placeholder = { Text("Szöveg a laptopra") }); Spacer(Modifier.width(6.dp)); PrimaryButton("Küldés", { if (input.isNotBlank()) { cmd(buildJsonObject { put("t", "type"); put("text", input) }); input = "" } }) }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { PrimaryButton(if (sid.isBlank()) "Vezérlés indítása" else "Appok", { if (sid.isBlank()) request() else scope.launch { val r = withContext(Dispatchers.IO) { runCatching { client.ctlCommand(sid, buildJsonObject { put("t", "apps") }) }.getOrNull() }; apps = (r?.get("result") as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList() } }); PillButton("Frissítés", { cmd(buildJsonObject { put("t", "frame") }) }); PillButton("Leállítás", { if (sid.isNotBlank()) scope.launch { withContext(Dispatchers.IO) { runCatching { client.ctlStop(sid) } }; sid = ""; rid = ""; state = "Leállt." } }) }
        apps.take(12).forEach { a -> RowCard(onClick = { cmd(buildJsonObject { put("t", "app"); put("name", a["name"]?.jsonPrimitive?.contentOrNull.orEmpty()) }); apps = emptyList() }) { Text(a["name"]?.jsonPrimitive?.contentOrNull.orEmpty(), color = Pal.text) } }
    }
}
