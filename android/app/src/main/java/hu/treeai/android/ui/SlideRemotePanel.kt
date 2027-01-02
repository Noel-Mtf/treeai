package hu.treeai.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.data.Db
import hu.treeai.android.remote.SlideRemote
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 1.0.22: TreeSlides távvezérlő a telefonról.
 *
 * A laptopon a vetítésben a „Távvezérlő” gomb kiír egy címet és egy QR-kódot. Ezt a címet ide bemásolva
 * (vagy a gépet és a tokent külön megadva) a telefon lépteti a laptop vetítését: előző / következő / első /
 * utolsó / adott dia, és látja az aktuális dia címét, jegyzeteit és a következő diát.
 */
@Composable
fun SlideRemotePanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf(Db.settings.value.slideRemoteUrl) }
    var saved by remember { mutableStateOf(Db.settings.value.slideRemoteUrl) }
    var state by remember { mutableStateOf(SlideRemote.State()) }
    var status by remember { mutableStateOf("") }
    var gotoText by remember { mutableStateOf("") }
    var connected by remember { mutableStateOf(false) }
    val parsed = remember(saved) { SlideRemote.parse(saved) }

    fun connect() {
        val clean = url.trim()
        if (SlideRemote.parse(clean) == null) { status = "A cím nem olvasható. Másold be a laptopon kiírt teljes címet (http://192.168.…:port/?t=token), vagy írd be: gép:port token"; return }
        saved = clean
        Db.settings.value = Db.settings.value.copy(slideRemoteUrl = clean)
        Db.save("settings")
        status = "Csatlakozás…"
        connected = true
    }

    LaunchedEffect(parsed, connected) {
        val p = parsed ?: return@LaunchedEffect
        if (!connected) return@LaunchedEffect
        while (true) {
            val r = withContext(Dispatchers.IO) { SlideRemote.getState(p.first, p.second) }
            state = r
            status = if (r.error.isNotBlank()) r.error else if (r.total > 0) "Kapcsolódva · ${r.total} dia" else "Kapcsolódva · a laptop vetítése még nem indult el"
            if (r.error.isNotBlank() && r.total == 0 && r.ok.not()) {
                // néhány próbálkozás után megállunk, hogy ne pörögjön feleslegesen
                delay(2500)
            } else delay(1000)
        }
    }

    fun send(type: String, i: Int = 0) {
        val p = parsed ?: return
        scope.launch {
            val r = withContext(Dispatchers.IO) { SlideRemote.send(p.first, p.second, type, i) }
            state = r
            if (r.error.isNotBlank()) status = r.error
        }
    }

    PanelScaffold("Diasor távvezérlő") {
        Text("A laptopon indítsd el a vetítést, és nyomd meg a „Távvezérlő” gombot. Az ott kiírt címet másold ide: a telefon onnantól lépteti a diákat, és látja a jegyzeteket is. Csak azonos Wi-Fi-n működik.",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 18.sp)
        OutlinedTextField(url, { url = it }, Modifier.fillMaxWidth(), label = { Text("A laptop távvezérlő címe") },
            placeholder = { Text("http://192.168.1.20:51234/?t=…") }, singleLine = false, maxLines = 3)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton("Csatlakozás", { connect() })
            PillButton("Beillesztés", {
                val c = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                val t = c?.primaryClip?.getItemAt(0)?.coerceToText(ctx)?.toString().orEmpty().trim()
                if (t.isNotBlank()) { url = t; status = "Beillesztve – nyomd meg a Csatlakozást." } else status = "A vágólap üres."
            })
            if (connected) PillButton("Leállítás", { connected = false; status = "Leállítva." })
        }
        if (status.isNotBlank()) Text(status, fontSize = 12.5.sp, color = if (status.contains("nem") || status.contains("Nincs") || status.contains("Érvénytelen")) Pal.danger else Pal.textSoft, lineHeight = 18.sp)
        if (connected && parsed != null) {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(if (state.total > 0) "${state.cur} / ${state.total}" else "– / –", fontSize = 26.sp, fontWeight = FontWeight.Bold, color = Pal.accent)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        if (state.title.isNotBlank()) Text(state.title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 2)
                        Text(if (state.clients > 0) "A laptop vetítése él" else "Várakozás a vetítésre…", fontSize = 11.5.sp, color = Pal.muted)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    PillButton("⏮ Első", { send("goto", 0) }, enabled = !state.isFirst)
                    PillButton("◀ Előző", { send("prev") }, enabled = !state.isFirst)
                    PrimaryButton("Következő ▶", { send("next") }, enabled = !state.isLast)
                    PillButton("Utolsó ⏭", { send("goto", 9999) }, enabled = !state.isLast)
                }
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedTextField(gotoText, { v -> gotoText = v.filter { it.isDigit() }.take(4) }, Modifier.width(110.dp), singleLine = true, label = { Text("Ugrás") })
                    PillButton("Ugrás erre a diára", { val n = gotoText.toIntOrNull(); if (n != null && n >= 1) { send("goto", n - 1); gotoText = "" } }, enabled = gotoText.isNotBlank())
                }
            }
            SectionCard {
                Text("Aktuális dia", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted)
                Text(state.curTitle.ifBlank { if (state.total > 0) "(${state.cur}. dia)" else "–" }, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Spacer(Modifier.height(6.dp))
                Text("Jegyzetek", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted)
                Text(state.curNotes.ifBlank { "Ehhez a diához nincs jegyzet." }, fontSize = 13.5.sp, color = Pal.textSoft, lineHeight = 19.sp)
            }
            SectionCard {
                Text("Következő dia", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted)
                Text(state.nextTitle.ifBlank { if (state.isLast) "Ez az utolsó dia." else "–" }, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = Pal.text)
                if (state.nextNotes.isNotBlank()) { Spacer(Modifier.height(4.dp)); Text(state.nextNotes, fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp) }
            }
        }
    }
}
