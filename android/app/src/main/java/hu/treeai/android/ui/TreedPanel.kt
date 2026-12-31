package hu.treeai.android.ui

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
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
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.treed.Treed
import hu.treeai.android.treed.TreedModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/* ------------------------------ TreeD 3D stúdió ------------------------------ */
/**
 * A TreeD panel (0.4.4 / 1.0.13): a laptopon a TreeD stúdióval készített és közzétett 3D
 * modellek listája (treeaiPages, kind = "treed"). A telefon itt olvas és forgat: a kártyára
 * koppintva teljes képernyős 3D néző (WebView) indul, érintéssel forgatható és nagyítható.
 * A készítés, az export és a nyomtatás-ellenőrzés a laptopon (vagy távoli elérésen át) történik.
 */
private val TRD_IDEAS: List<Pair<String, String>> = listOf(
    "Kerámia váza" to "Kerámia váza, finoman ívelt nyakkal, kézzel készített hatású anyaggal, meleg fényű asztalon.",
    "Kulcstartó névvel" to "Nyomtatható kulcstartó (3D nyomtatás) egy névvel és egy kis lyukkal a kulcskarika számára.",
    "Kávésbögre" to "Kávésbögre fogóval, gőzölgő kávéval, fa asztalon, reggeli fényben.",
    "Felhőkarcoló" to "Modern felhőkarcoló üvegfelülettel és világító ablakokkal, naplementés fényben.",
    "DNS hélix" to "DNS kettős hélix bázispárokkal, világító szálakkal, tudományos kiállítási modellként.",
    "Naprendszer 3D Web" to "Naprendszer 3D Web: a bolygók a Nap körül keringenek, kattintásra megmutatja az adatokat, csillagok, fény, animáció.",
    "Fogaskerék nyomtatható" to "Nyomtatható fogaskerék (3D nyomtatás) pontos fogakkal, tengellyel – ellenőrizze vízzáróságra.",
    "Kocka-kattintó 3D Web" to "3D Web játék: kockák jelennek meg a térben, kattints rájuk, mielőtt eltűnnek, pontszámmal és hangokkal."
)

@Composable
fun TreedPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val syncCode = Db.settings.value.syncCode
    var loading by remember { mutableStateOf(false) }
    var models by remember { mutableStateOf<List<TreedModel>>(emptyList()) }
    var error by remember { mutableStateOf("") }
    var loadedAt by remember { mutableStateOf(0L) }
    var viewing by remember { mutableStateOf<TreedModel?>(null) }
    var idea by remember { mutableStateOf("") }
    var ttype by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }

    fun load() {
        if (loading) return
        loading = true
        error = ""
        scope.launch {
            val r = withContext(Dispatchers.IO) {
                runCatching { Treed.list(FirestoreClient(), syncCode) }
            }
            loading = false
            r.onSuccess { models = it; loadedAt = System.currentTimeMillis() }
            r.onFailure { error = it.message ?: "Ismeretlen hiba" }
        }
    }
    LaunchedEffect(Unit) { if (loadedAt == 0L) load() }

    val current = viewing
    if (current != null) {
        TreedViewer(current, onClose = { viewing = null })
        return
    }

    PanelScaffold("TreeD – 3D stúdió", trailing = {
        PillButton("Frissítés", { load() }, enabled = !loading)
    }) {
        Text(
            "A TreeAI a laptopon építi a 3D modellt a TreeD stúdióval (Three.js), külön munkamappában, és közzéteszi a " +
                "treeai-app.web.app/pages/ címen. Itt a közzétett modellek látszanak: koppints a „3D néző” gombra, és érintéssel " +
                "forgasd, két ujjal nagyítsd. A készítés, az export (GLB, STL, 3MF, OBJ) és a nyomtatás-ellenőrzés a laptopon történik.",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
        )
        // „Új létrehozás”: a prompt a chat beírómezőjébe kerül (a szinkronizált beszélgetés a laptopra is átmegy).
        SectionCard {
            Text("Új létrehozás", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                "Írd le, mit szeretnél, vagy válassz egy ötletet. A prompt a chat beírómezőjébe kerül: a szinkronizált beszélgetés a laptopra is átmegy, ahol a TreeAI megépíti és közzéteszi a 3D modellt. " +
                    "A telefon AI-ja nem tud 3D modellt építeni – ehhez a laptop kell.",
                fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
            )
            Spacer(Modifier.height(8.dp))
            Text("Típus", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.height(4.dp))
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PillButton("Automatikus", { ttype = "" }, selected = ttype == "")
                PillButton("3D Web", { ttype = "web" }, selected = ttype == "web")
                PillButton("3D modell", { ttype = "model" }, selected = ttype == "model")
                PillButton("3D nyomtatás", { ttype = "print" }, selected = ttype == "print")
            }
            Spacer(Modifier.height(8.dp))
            MultiField(
                "Mit készítsen?", idea, { idea = it }, minLines = 2,
                placeholder = "pl. Kerámia váza finoman ívelt nyakkal, meleg fényben"
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton("Prompt a chatbe", {
                    val desc = idea.trim()
                    if (desc.isBlank()) { toast(ctx, "Írd le, milyen 3D modellt szeretnél."); return@PillButton }
                    val typeText = when (ttype) {
                        "web" -> " Típus: 3D Web (interaktív oldal)."
                        "model" -> " Típus: 3D modell (forgatható tárgy)."
                        "print" -> " Típus: 3D nyomtatás (STL / 3MF, nyomtatható, vízzáró)."
                        else -> ""
                    }
                    UiState.composer = "Készíts egy 3D modellt a TreeD stúdióval: $desc$typeText " +
                        "A laptopos TreeAI építse meg a munkamappájában (Three.js, a TreeD runtime primitívjeivel), nézze meg a forgatható nézőben, " +
                        "és tegye közzé a WebPages alá; utána küldd el a 3D néző linkjét."
                    UiState.closePanel()
                }, selected = true)
                PillButton("Vágólapra", {
                    val desc = idea.trim()
                    if (desc.isBlank()) { toast(ctx, "Írd le, milyen 3D modellt szeretnél."); return@PillButton }
                    runCatching {
                        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("TreeAI TreeD prompt", desc))
                    }
                    toast(ctx, "A leírás a vágólapra került – a laptop TreeAI chatjébe illesztheted.")
                })
            }
            Spacer(Modifier.height(10.dp))
            Text("Ötletek – koppints, és bekerül a mezőbe:", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.height(2.dp))
            TRD_IDEAS.forEach { (title, prompt) ->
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
        when {
            loading && loadedAt == 0L && error.isBlank() -> {
                Text("3D modellek betöltése…", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
            }
            error.isNotBlank() -> {
                SectionCard {
                    Text("Nem sikerült betölteni a 3D modelleket", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.danger)
                    Text(error, fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp), lineHeight = 17.sp)
                    Text("Ellenőrizd az internetkapcsolatot, majd koppints a Frissítés gombra.", fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
                }
            }
            models.isEmpty() -> {
                EmptyState(
                    "🧊", "Még nincs közzétett 3D modell",
                    "A laptopon a TreeAI TreeD paneljében (vagy a chatben: „Készíts egy 3D modellt…”) hozhatsz létre és tehetsz közzé 3D modellt."
                )
            }
            else -> {
                if (models.size > 3) {
                    Field("Keresés", query, { query = it }, placeholder = "Cím, típus vagy leírás…")
                }
                val shown = Treed.search(models, query)
                Text(Treed.countLine(models, syncCode), fontSize = 12.sp, color = Pal.muted)
                if (shown.isEmpty()) {
                    EmptyState("🔎", "Nincs találat", "Próbálj más szót: „váza”, „nyomtatás”, „3D Web”…")
                }
                shown.forEach { m ->
                    TreedCard(
                        m = m,
                        onView = { viewing = m },
                        onOpen = { openUrl(ctx, m.url) },
                        onCopy = {
                            runCatching {
                                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                cm.setPrimaryClip(ClipData.newPlainText("TreeAI TreeD", m.url))
                            }
                            toast(ctx, "A link a vágólapra került.")
                        },
                        onShare = {
                            runCatching {
                                val i = Intent(Intent.ACTION_SEND).apply {
                                    type = "text/plain"
                                    putExtra(Intent.EXTRA_SUBJECT, m.title)
                                    putExtra(Intent.EXTRA_TEXT, Treed.shareText(m))
                                }
                                ctx.startActivity(Intent.createChooser(i, "3D modell megosztása").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            }.onFailure { toast(ctx, "Nem sikerült megosztani.") }
                        }
                    )
                }
            }
        }
    }
}

/** A borító színei: a modell saját két színe (accent → accent2), érvénytelen értéknél a típus alapja. */
private fun treedAccent(m: TreedModel): Color = Color(Treed.argb(m.accent, Treed.argb(Treed.defaultAccent(m.tdType))))
private fun treedAccent2(m: TreedModel): Color = Color(Treed.argb(m.accent2, Treed.argb(Treed.defaultAccent2(m.tdType))))

@Composable
private fun TreedCard(
    m: TreedModel,
    onView: () -> Unit,
    onOpen: () -> Unit,
    onCopy: () -> Unit,
    onShare: () -> Unit
) {
    SectionCard(padding = 10.dp) {
        // Borító: a modell színeiből készült átmenet, nagy emojival és típusjelvénnyel.
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(12.dp))
                .background(Brush.linearGradient(listOf(treedAccent(m), treedAccent2(m))))
                .clickable { onView() }
        ) {
            Box(
                Modifier.align(Alignment.TopStart).padding(start = 18.dp, top = 14.dp)
                    .clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.10f)).padding(34.dp)
            )
            Box(
                Modifier.align(Alignment.BottomEnd).padding(end = 30.dp, bottom = 10.dp)
                    .clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.08f)).padding(24.dp)
            )
            Text(m.emoji, fontSize = 54.sp, modifier = Modifier.align(Alignment.Center))
            Box(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                TreedTag(Treed.typeLabel(m.tdType), m.isPrint)
            }
            if (m.mine && m.version > 0) {
                Box(Modifier.align(Alignment.BottomStart).padding(8.dp)) {
                    TreedTag("v${m.version}", false)
                }
            }
            Box(Modifier.align(Alignment.BottomEnd).padding(8.dp)) {
                TreedTag("▶ 3D néző", true)
            }
        }
        Text(
            m.title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text,
            maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp)
        )
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
            Text(Treed.typeLine(m.tdType), fontSize = 12.sp, color = Pal.accentStrong, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!m.mine) Tag("közzétett", Pal.surface2, Pal.muted)
        }
        if (m.description.isNotBlank()) {
            Text(m.description, fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp, modifier = Modifier.padding(top = 4.dp), maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        val meta = Treed.metaLine(m)
        if (meta.isNotBlank()) Text(meta, fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 3.dp))
        Text(
            m.url.removePrefix("https://"), fontSize = 11.5.sp, color = Pal.muted,
            modifier = Modifier.padding(top = 2.dp), maxLines = 1, overflow = TextOverflow.Ellipsis
        )
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("▶ 3D néző", onView, selected = true)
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
private fun TreedTag(text: String, strong: Boolean) {
    Box(
        Modifier.clip(RoundedCornerShape(8.dp))
            .background(if (strong) Color(0xCC0B1220) else Color(0x990B1220))
            .padding(horizontal = 8.dp, vertical = 3.dp)
    ) {
        Text(text, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
    }
}

/**
 * Teljes képernyős 3D néző: a közzétett modell a WebView-ban (JavaScript, WebGL, érintéses
 * forgatás és kétujjas nagyítás – a treed-viewer.html pointer-eseményekkel kezeli). Töltésjelző,
 * hibaüzenet újrapróbálással, újraindítás és „Böngészőben” gomb.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun TreedViewer(m: TreedModel, onClose: () -> Unit) {
    val ctx = LocalContext.current
    var webView by remember { mutableStateOf<WebView?>(null) }
    var progress by remember { mutableIntStateOf(0) }
    var finished by remember { mutableStateOf(false) }
    var loadError by remember { mutableStateOf("") }

    BackHandler { onClose() }

    Column(Modifier.fillMaxSize().background(Color(0xFF0A0E1A)).systemBarsPadding()) {
        TopClose(m.title, onClose, trailing = {
            PillButton("↻ Újraindítás", {
                loadError = ""
                finished = false
                progress = 0
                val w = webView
                if (w != null) w.loadUrl(m.url)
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
                                // Csak a fő oldal hibája számít: egy hiányzó textúra nem állítja meg a nézőt.
                                if (request != null && request.isForMainFrame) {
                                    finished = true
                                    loadError = "A 3D néző nem tölthető be (${error?.errorCode ?: 0} – ${error?.description ?: "hálózati hiba"})."
                                }
                            }
                            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                                if (request != null && request.isForMainFrame && (errorResponse?.statusCode ?: 200) >= 400) {
                                    finished = true
                                    loadError = "A 3D modell nem érhető el (HTTP ${errorResponse?.statusCode}). Lehet, hogy visszavonták a közzétételt."
                                }
                            }
                            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                                // A WebView folyamata leállt (pl. kevés memória, WebGL hiba): érthető üzenet, nem összeomlás.
                                finished = true
                                loadError = "A 3D néző megjelenítője leállt (valószínűleg kevés a memória). Nyomd meg az Újrapróbálom gombot."
                                return true
                            }
                        }
                        webView = this
                        loadUrl(m.url)
                    }
                }
            )
            if (!finished && loadError.isBlank()) {
                Column(
                    Modifier.align(Alignment.Center),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(m.emoji, fontSize = 46.sp)
                    Spacer(Modifier.height(10.dp))
                    Text("3D modell betöltése… ${if (progress in 1..99) "$progress%" else ""}", fontSize = 13.sp, color = Color.White.copy(alpha = 0.8f))
                    Spacer(Modifier.height(10.dp))
                    Box(Modifier.width(180.dp).height(4.dp).clip(RoundedCornerShape(2.dp)).background(Color.White.copy(alpha = 0.18f))) {
                        Box(Modifier.fillMaxWidth(if (progress in 1..99) progress / 100f else 0.25f).height(4.dp).background(Color(0xFFB28BFF)))
                    }
                }
            }
            if (loadError.isNotBlank()) {
                Column(
                    Modifier.align(Alignment.Center).padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text("🧊", fontSize = 40.sp)
                    Spacer(Modifier.height(8.dp))
                    Text(m.title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                    Spacer(Modifier.height(6.dp))
                    Text(loadError, fontSize = 13.sp, color = Color.White.copy(alpha = 0.85f), lineHeight = 18.sp)
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PillButton("Újrapróbálom", {
                            loadError = ""
                            finished = false
                            progress = 0
                            val w = webView
                            if (w != null) w.loadUrl(m.url)
                        }, selected = true)
                        PillButton("Böngészőben", { openUrl(ctx, m.url) })
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().background(Color(0xFF0A0E1A)).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${m.emoji} ${Treed.typeLabel(m.tdType)} · érintsd és húzd: forgatás · két ujjal: nagyítás" +
                    (if (m.triangles > 0) " · ${Treed.fmtInt(m.triangles)} háromszög" else ""),
                fontSize = 11.5.sp, color = Color.White.copy(alpha = 0.65f),
                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis
            )
        }
    }
}
