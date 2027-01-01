package hu.treeai.android.ui

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import hu.treeai.android.data.Db
import hu.treeai.android.games.Game
import hu.treeai.android.games.Games
import hu.treeai.android.remote.FirestoreClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/* ------------------------------ Játékok stúdió ------------------------------ */
/**
 * A Játékok panel (0.4.3 / 1.0.12): a laptopon a Játékok stúdióval készített és közzétett
 * játékok listája (treeaiPages, kind = "game"). A telefon itt olvas és játszik: a kártyára
 * koppintva teljes képernyős WebView-ban indul a játék (érintésre is). A készítés a laptopon.
 */
/** Játékötletek: a koppintás a „Mit építsen?” mezőbe teszi a leírást. */
private val GAME_IDEAS: List<Pair<String, String>> = listOf(
    "Űrlövők" to "Űrhajós lövöldözős játék (2D, canvas): hullámokban jövő aszteroidák és ellenségek, részecske-robbanások, csillagmező, WebAudio lézer- és robbanáshangok, pontszám, nehézségi szintek, mentés, érintésre is jól irányítható.",
    "Ugráló kaland" to "Platformer (2D): ugráló hős, mozgó platformok, érmék, ellenségek, több szint, parallax háttér, részecskék, WebAudio hangok, pontszám és mentés, érintésre is.",
    "Neon kígyó" to "Neon kígyójáték (2D): szép fényhatások, gyümölcsök, növekvő kígyó, pontszám, szintek, mentés, érintésre is.",
    "Végtelen futós" to "Végtelen futós játék (2D): városi parallax háttér, ugrás és csúszás, akadályok, érmék, részecskék, WebAudio hangok, pontszám, mentés, érintésre is.",
    "Kristályvadász 3D" to "3D gyűjtögető játék Three.js-szel: kristályok gyűjtése, fény és árnyék, részecskék, animált kamera, pontszám, időzítő, mentés, érintésre is.",
    "Neon golyó" to "3D akadálypálya Three.js-szel: guruló neon golyó, akadályok, ugrás, fények, részecskék, szintek, pontszám, mentés, érintésre is.",
    "Űrpakli" to "Memória kártyajáték (2D): űr témájú kártyák, szép animációk, WebAudio hangok, lépésszámláló, időzítő, mentés, érintésre is.",
    "Buborék pukkasztó" to "Buborékpukkasztó játék (2D): színes buborékok, részecske-robbanások, kombinációs pontszám, WebAudio hangok, mentés, érintésre is."
)

@Composable
fun GamesPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val syncCode = Db.settings.value.syncCode
    var loading by remember { mutableStateOf(false) }
    var games by remember { mutableStateOf<List<Game>>(emptyList()) }
    var error by remember { mutableStateOf("") }
    var loadedAt by remember { mutableStateOf(0L) }
    var playing by remember { mutableStateOf<Game?>(null) }
    var idea by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }

    fun load() {
        if (loading) return
        loading = true
        error = ""
        scope.launch {
            val r = withContext(Dispatchers.IO) {
                runCatching { Games.list(FirestoreClient(), syncCode) }
            }
            loading = false
            r.onSuccess { games = it; loadedAt = System.currentTimeMillis() }
            r.onFailure { error = it.message ?: "Ismeretlen hiba" }
        }
    }
    LaunchedEffect(Unit) { if (loadedAt == 0L) load() }

    val current = playing
    if (current != null) {
        GamePlayer(current, onClose = { playing = null })
        return
    }

    PanelScaffold("Játékok", trailing = {
        PillButton("Frissítés", { load() }, enabled = !loading)
    }) {
        Text(
            "A TreeAI a laptopon építi a játékot a Játékok stúdióval (2D HTML5 vagy 3D Three.js), külön munkamappában, " +
                "és közzéteszi a treeai-app.web.app/pages/ címen. Itt a közzétett játékok látszanak: koppints a „Játék” gombra, " +
                "és teljes képernyőn, érintéssel is játszható. A készítés a laptopon (vagy távoli elérésen át) történik – " +
                "de egy kész HTML játékot most már a telefonról is közzétehetsz (lásd lent).",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
        )
        // „Új létrehozás”: a prompt a chat beírómezőjébe kerül (a szinkronizált beszélgetés a laptopra is átmegy).
        SectionCard {
            Text("Új létrehozás", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                "Írd le, milyen játékot szeretnél, vagy válassz egy ötletet. A prompt a chat beírómezőjébe kerül: a szinkronizált beszélgetés a laptopra is átmegy, ahol a TreeAI megépíti és közzéteszi a játékot. " +
                    "A telefon AI-ja nem tud játékot építeni – ehhez a laptop kell; kész HTML játékot viszont a lentebbi kártyával közvetlenül közzétehetsz.",
                fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
            )
            Spacer(Modifier.height(8.dp))
            MultiField(
                "Mit építsen?", idea, { idea = it }, minLines = 2,
                placeholder = "pl. Űrlövők aszteroidákkal, részecske-robbanásokkal és hangokkal"
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton("Prompt a chatbe", {
                    val desc = idea.trim()
                    if (desc.isBlank()) { toast(ctx, "Írd le, milyen játékot szeretnél."); return@PillButton }
                    UiState.composer = "Készíts egy böngészős játékot a Játékok stúdióval: $desc " +
                        "A laptopos TreeAI építse meg a munkamappájában, nézze meg élő előnézetben, és tegye közzé a WebPages alá; utána küldd el a játék linkjét."
                    UiState.closePanel()
                }, selected = true)
                PillButton("Vágólapra", {
                    val desc = idea.trim()
                    if (desc.isBlank()) { toast(ctx, "Írd le, milyen játékot szeretnél."); return@PillButton }
                    runCatching {
                        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("TreeAI Játékok prompt", desc))
                    }
                    toast(ctx, "A leírás a vágólapra került – a laptop TreeAI chatjébe illesztheted.")
                })
            }
            Spacer(Modifier.height(10.dp))
            Text("Ötletek – koppints, és bekerül a mezőbe:", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.height(2.dp))
            GAME_IDEAS.forEach { (title, prompt) ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { idea = prompt }.padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(title, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
                        Text(prompt, fontSize = 11.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 15.sp)
                    }
                    Text("→", fontSize = 14.sp, color = Pal.accentStrong, modifier = Modifier.padding(start = 6.dp))
                }
            }
        }
        // 1.0.15: játék közzététele a telefonról (kész HTML fájl, műfaj, 2D/3D, színek).
        PhonePublishCard("game", onChanged = { load() })
        when {
            loading && loadedAt == 0L && error.isBlank() -> {
                Text("Játékok betöltése…", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
            }
            error.isNotBlank() -> {
                SectionCard {
                    Text("Nem sikerült betölteni a játékokat", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.danger)
                    Text(error, fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp), lineHeight = 17.sp)
                    Text("Ellenőrizd az internetkapcsolatot, majd koppints a Frissítés gombra.", fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
                }
            }
            games.isEmpty() -> {
                EmptyState(
                    "🎮", "Még nincs közzétett játék",
                    "A laptopon a TreeAI Játékok paneljében (vagy a chatben: „Készíts egy játékot…”) hozhatsz létre és közzétehető játékot."
                )
            }
            else -> {
                if (games.size > 3) {
                    Field("Keresés", query, { query = it }, placeholder = "Cím, műfaj vagy leírás…")
                }
                val shown = Games.search(games, query)
                Text(Games.countLine(games, syncCode), fontSize = 12.sp, color = Pal.muted)
                if (shown.isEmpty()) {
                    EmptyState("🔎", "Nincs találat", "Próbálj más szót: „kígyó”, „3D”, „űr”…")
                }
                shown.forEach { g ->
                    GameCard(
                        g = g,
                        onPlay = { playing = g },
                        onOpen = { openUrl(ctx, g.url) },
                        onCopy = {
                            runCatching {
                                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                cm.setPrimaryClip(ClipData.newPlainText("TreeAI játék", g.url))
                            }
                            toast(ctx, "A link a vágólapra került.")
                        },
                        onShare = {
                            runCatching {
                                val i = Intent(Intent.ACTION_SEND).apply {
                                    type = "text/plain"
                                    putExtra(Intent.EXTRA_SUBJECT, g.title)
                                    putExtra(Intent.EXTRA_TEXT, Games.shareText(g))
                                }
                                ctx.startActivity(Intent.createChooser(i, "Játék megosztása").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            }.onFailure { toast(ctx, "Nem sikerült megosztani.") }
                        }
                    )
                }
            }
        }
    }
}

/** A borító színei: a játék saját két színe (accent → accent2), érvénytelen értéknél az alap. */
private fun accentColor(g: Game): Color = Color(Games.argb(g.accent, 0xFF0B1D4DL))
private fun accent2Color(g: Game): Color = Color(Games.argb(g.accent2, 0xFF7FF0FFL))

@Composable
private fun GameCard(
    g: Game,
    onPlay: () -> Unit,
    onOpen: () -> Unit,
    onCopy: () -> Unit,
    onShare: () -> Unit
) {
    SectionCard(padding = 10.dp) {
        // Borító: a játék színeiből készült átmenet, nagy emojival és 2D/3D jelvénnyel.
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(12.dp))
                .background(Brush.linearGradient(listOf(accentColor(g), accent2Color(g))))
                .clickable { onPlay() }
        ) {
            // Halvány fényfoltok a borítón.
            Box(
                Modifier.align(Alignment.TopStart).padding(start = 18.dp, top = 14.dp)
                    .clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.10f)).padding(34.dp)
            )
            Box(
                Modifier.align(Alignment.BottomEnd).padding(end = 30.dp, bottom = 10.dp)
                    .clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.08f)).padding(24.dp)
            )
            Text(g.emoji, fontSize = 54.sp, modifier = Modifier.align(Alignment.Center))
            Box(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                Surface2Tag(Games.modeBadge(g), g.is3d)
            }
            if (g.mine && g.version > 0) {
                Box(Modifier.align(Alignment.BottomStart).padding(8.dp)) {
                    Surface2Tag("v${g.version}", false)
                }
            }
            Box(Modifier.align(Alignment.BottomEnd).padding(8.dp)) {
                Surface2Tag("▶ Játék", true)
            }
        }
        Text(
            g.title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text,
            maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp)
        )
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
            Text(g.genre, fontSize = 12.sp, color = Pal.accentStrong, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!g.mine) Tag("közzétett", Pal.surface2, Pal.muted)
        }
        if (g.description.isNotBlank()) {
            Text(g.description, fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp, modifier = Modifier.padding(top = 4.dp), maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        val meta = Games.metaLine(g)
        if (meta.isNotBlank()) Text(meta, fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 3.dp))
        Text(
            g.url.removePrefix("https://"), fontSize = 11.5.sp, color = Pal.muted,
            modifier = Modifier.padding(top = 2.dp), maxLines = 1, overflow = TextOverflow.Ellipsis
        )
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("▶ Játék", onPlay, selected = true)
            PillButton("Megosztás", onShare)
        }
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("Link másolása", onCopy)
            PillButton("Böngészőben", onOpen)
        }
    }
}

/** Kis jelvény a borítón: áttetsző sötét alapon fehér szöveg (a színes háttéren is olvasható). */
@Composable
private fun Surface2Tag(text: String, strong: Boolean) {
    Box(
        Modifier.clip(RoundedCornerShape(8.dp))
            .background(if (strong) Color(0xCC0B1220) else Color(0x990B1220))
            .padding(horizontal = 8.dp, vertical = 3.dp)
    ) {
        Text(text, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
    }
}

/**
 * Teljes képernyős játék: a közzétett játék a WebView-ban (JavaScript, DOM-tárhely, WebAudio,
 * érintés). Töltésjelző, hibaüzenet újrapróbálással, újraindítás és „Böngészőben” gomb.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun GamePlayer(g: Game, onClose: () -> Unit) {
    val ctx = LocalContext.current
    var webView by remember { mutableStateOf<WebView?>(null) }
    var progress by remember { mutableIntStateOf(0) }
    var finished by remember { mutableStateOf(false) }
    var loadError by remember { mutableStateOf("") }

    BackHandler { onClose() }

    Column(Modifier.fillMaxSize().background(Color(0xFF0A0E1A)).systemBarsPadding()) {
        TopClose(g.title, onClose, trailing = {
            PillButton("↻ Újraindítás", {
                loadError = ""
                finished = false
                progress = 0
                val w = webView
                if (w != null) w.loadUrl(g.url)
            })
        })
        DividerLine()
        Box(Modifier.fillMaxWidth().weight(1f)) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { c ->
                    WebView(c).apply {
                        setBackgroundColor(AndroidColor.BLACK)
                        keepScreenOn = true
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.loadWithOverviewMode = true
                        settings.useWideViewPort = true
                        settings.builtInZoomControls = false
                        settings.displayZoomControls = false
                        settings.setSupportZoom(false)
                        webChromeClient = object : WebChromeClient() {
                            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                progress = newProgress
                            }
                        }
                        webViewClient = object : WebViewClient() {
                            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                                finished = false
                                loadError = ""
                                progress = 5
                            }
                            override fun onPageFinished(view: WebView?, url: String?) {
                                finished = true
                                progress = 100
                            }
                            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                                // Csak a fő oldal hibája számít: egy hiányzó kép vagy hang nem állítja meg a játékot.
                                if (request != null && request.isForMainFrame) {
                                    finished = true
                                    loadError = "A játék nem tölthető be (${error?.errorCode ?: 0} – ${error?.description ?: "hálózati hiba"})."
                                }
                            }
                            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: android.webkit.WebResourceResponse?) {
                                if (request != null && request.isForMainFrame && (errorResponse?.statusCode ?: 200) >= 400) {
                                    finished = true
                                    loadError = "A játék nem érhető el (HTTP ${errorResponse?.statusCode}). Lehet, hogy visszavonták a közzétételt."
                                }
                            }
                            override fun onRenderProcessGone(view: WebView?, detail: android.webkit.RenderProcessGoneDetail?): Boolean {
                                // A WebView folyamata leállt (pl. kevés memória, WebGL hiba): érthető üzenet, nem összeomlás.
                                finished = true
                                loadError = "A játék megjelenítője leállt (valószínűleg kevés a memória). Nyomd meg az Újrapróbálom gombot."
                                return true
                            }
                        }
                        webView = this
                        loadUrl(g.url)
                    }
                }
            )
            if (!finished && loadError.isBlank()) {
                Column(
                    Modifier.align(Alignment.Center),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(g.emoji, fontSize = 46.sp)
                    Spacer(Modifier.height(10.dp))
                    Text("Játék betöltése… ${if (progress in 1..99) "$progress%" else ""}", fontSize = 13.sp, color = Color.White.copy(alpha = 0.8f))
                    Spacer(Modifier.height(10.dp))
                    Box(Modifier.width(180.dp).height(4.dp).clip(RoundedCornerShape(2.dp)).background(Color.White.copy(alpha = 0.18f))) {
                        Box(Modifier.fillMaxWidth(if (progress in 1..99) progress / 100f else 0.25f).height(4.dp).background(Color(0xFF7FF0FF)))
                    }
                }
            }
            if (loadError.isNotBlank()) {
                Column(
                    Modifier.align(Alignment.Center).padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text("🎮", fontSize = 40.sp)
                    Spacer(Modifier.height(8.dp))
                    Text(g.title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                    Spacer(Modifier.height(6.dp))
                    Text(loadError, fontSize = 13.sp, color = Color.White.copy(alpha = 0.85f), lineHeight = 18.sp)
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PillButton("Újrapróbálom", {
                            loadError = ""
                            finished = false
                            progress = 0
                            val w = webView
                            if (w != null) w.loadUrl(g.url)
                        }, selected = true)
                        PillButton("Böngészőben", { openUrl(ctx, g.url) })
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().background(Color(0xFF0A0E1A)).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${g.emoji} ${g.genre} · ${Games.modeBadge(g)}",
                fontSize = 11.5.sp, color = Color.White.copy(alpha = 0.65f),
                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis
            )
        }
    }
}
