package hu.treeai.android.ui

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color as AndroidColor
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import hu.treeai.android.data.Db
import hu.treeai.android.pages.Pages
import hu.treeai.android.pages.WebPage
import hu.treeai.android.remote.FirestoreClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/* ------------------------------- WebPages -------------------------------- */
/**
 * A WebPages panel: a laptopon épített és közzétett weboldalak listája (treeaiPages a Firestore-ban).
 * Itt csak olvasás van: megnyitás a böngészőben, beépített előnézet, link másolása, megosztás.
 * Az oldalak készítése és szerkesztése a laptopon (vagy távoli elérésen át) történik.
 */
/** WebPages ötletek: a koppintás a „Mit építsen?” mezőbe teszi a leírást. */
private val PAGE_IDEAS: List<Pair<String, String>> = listOf(
    "Kertinapló" to "Kerti napló weboldal: vetési naptár, öntözési emlékeztető, szép zöld design, mobilon is jól nézzen ki.",
    "Névjegykártya" to "Egyszerű bemutatkozó oldal: ki vagyok, szolgáltatások, árak, kapcsolat e-mail linkkel, letisztult design.",
    "Esküvői meghívó" to "Esküvői meghívó: dátum, helyszín térképpel, program, visszajelzés e-mail linkkel, elegáns betűtípusok.",
    "Receptgyűjtemény" to "Receptgyűjtemény: kategóriák, kereső, minden recept külön kártyán, nyomtatható nézet.",
    "Portfólió" to "Személyes portfólió: projektek képekkel, rólam szakasz, elérhetőségek, világos és sötét téma.",
    "Szülinapi meghívó" to "Szülinapi meghívó: visszaszámláló, helyszín, ajándékötletek, visszajelzés e-mail linkkel."
)

@Composable
fun PagesPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val syncCode = Db.settings.value.syncCode
    var loading by remember { mutableStateOf(false) }
    var pages by remember { mutableStateOf<List<WebPage>>(emptyList()) }
    var error by remember { mutableStateOf("") }
    var loadedAt by remember { mutableStateOf(0L) }
    var preview by remember { mutableStateOf<WebPage?>(null) }
    var idea by remember { mutableStateOf("") }

    fun load() {
        if (loading) return
        loading = true
        error = ""
        scope.launch {
            val r = withContext(Dispatchers.IO) {
                runCatching { Pages.list(FirestoreClient(), syncCode) }
            }
            loading = false
            r.onSuccess { pages = it; loadedAt = System.currentTimeMillis() }
            r.onFailure { error = it.message ?: "Ismeretlen hiba" }
        }
    }
    LaunchedEffect(Unit) { if (loadedAt == 0L) load() }

    val current = preview
    if (current != null) {
        PagePreview(current, onClose = { preview = null })
        return
    }

    PanelScaffold("Weboldalak", trailing = {
        PillButton("Frissítés", { load() }, enabled = !loading)
    }) {
        Text(
            "A TreeAI a laptopon építi az oldalt (HTML/CSS/JS, képek), és közzéteszi a treeai-app.web.app/pages/ címen. " +
                "Itt a közzétett oldalak látszanak: megnyithatod, megnézheted előnézetben, másolhatod vagy megoszthatod a linket. " +
                "Az oldal készítése a laptopon (vagy távoli elérésen át) történik – de ha van kész HTML fájlod, " +
                "most már a telefonról is közzéteheted (lásd lent).",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
        )
        // „Új létrehozás”: a prompt a chat beírómezőjébe kerül (a szinkronizált beszélgetés a laptopra is átmegy).
        SectionCard {
            Text("Új létrehozás", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                "Írd le, milyen oldalt szeretnél, vagy válassz egy ötletet. A prompt a chat beírómezőjébe kerül: a szinkronizált beszélgetés a laptopra is átmegy, ahol a TreeAI megépíti és közzéteszi az oldalt. " +
                    "A telefon AI-ja nem tud oldalt építeni – ehhez a laptop kell; kész HTML fájlt viszont a lentebbi kártyával közvetlenül közzétehetsz.",
                fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
            )
            Spacer(Modifier.height(8.dp))
            MultiField(
                "Mit építsen?", idea, { idea = it }, minLines = 2,
                placeholder = "pl. Kertinapló vetési naptárral és öntözési emlékeztetővel"
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton("Prompt a chatbe", {
                    val desc = idea.trim()
                    if (desc.isBlank()) { toast(ctx, "Írd le, milyen oldalt szeretnél."); return@PillButton }
                    UiState.composer = "Készíts egy weboldalt a WebPages stúdióval: $desc " +
                        "A laptopos TreeAI építse meg a munkamappájában, nézze meg előnézetben, és tegye közzé a treeai-app.web.app/pages/ címen; utána küldd el a linket."
                    UiState.closePanel()
                }, selected = true)
                PillButton("Vágólapra", {
                    val desc = idea.trim()
                    if (desc.isBlank()) { toast(ctx, "Írd le, milyen oldalt szeretnél."); return@PillButton }
                    runCatching {
                        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("TreeAI WebPages prompt", desc))
                    }
                    toast(ctx, "A leírás a vágólapra került – a laptop TreeAI chatjébe illesztheted.")
                })
            }
            Spacer(Modifier.height(10.dp))
            Text("Ötletek – koppints, és bekerül a mezőbe:", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.height(2.dp))
            PAGE_IDEAS.forEach { (title, prompt) ->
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
        // 1.0.15: közzététel a telefonról (kész HTML fájl kiválasztása, cím, leírás, közzététel / visszavonás / törlés).
        PhonePublishCard("page", onChanged = { load() })
        when {
            loading && loadedAt == 0L && error.isBlank() -> {
                Text("Oldalak betöltése…", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
            }
            error.isNotBlank() -> {
                SectionCard {
                    Text("Nem sikerült betölteni az oldalakat", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.danger)
                    Text(error, fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp), lineHeight = 17.sp)
                    Text("Ellenőrizd az internetkapcsolatot, majd koppints a Frissítés gombra.", fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
                }
            }
            pages.isEmpty() -> {
                EmptyState(
                    "🧩", "Még nincs közzétett oldal",
                    "A laptopon a TreeAI Oldalak paneljében (vagy a chatben: „Készíts egy weboldalt…”) hozhatsz létre és közzétehető oldalt."
                )
            }
            else -> {
                val mine = pages.count { it.mine }
                Text(
                    if (syncCode.isBlank()) "${pages.size} közzétett oldal"
                    else "$mine saját · ${pages.size - mine} egyéb közzétett oldal",
                    fontSize = 12.sp, color = Pal.muted
                )
                pages.forEach { p ->
                    PageCard(
                        p = p,
                        onOpen = { openUrl(ctx, p.url) },
                        onPreview = { preview = p },
                        onCopy = {
                            runCatching {
                                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                cm.setPrimaryClip(ClipData.newPlainText("TreeAI oldal", p.url))
                            }
                            toast(ctx, "A link a vágólapra került.")
                        },
                        onShare = {
                            runCatching {
                                val i = Intent(Intent.ACTION_SEND).apply {
                                    type = "text/plain"
                                    putExtra(Intent.EXTRA_SUBJECT, p.title)
                                    putExtra(Intent.EXTRA_TEXT, Pages.shareText(p))
                                }
                                ctx.startActivity(Intent.createChooser(i, "Oldal megosztása").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            }.onFailure { toast(ctx, "Nem sikerült megosztani.") }
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun PageCard(
    p: WebPage,
    onOpen: () -> Unit,
    onPreview: () -> Unit,
    onCopy: () -> Unit,
    onShare: () -> Unit
) {
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                p.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text,
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)
            )
            if (p.version > 0) Tag("v${p.version}")
            if (!p.mine) Tag("közzétett", Pal.surface2, Pal.muted)
        }
        if (p.description.isNotBlank()) {
            Text(p.description, fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp))
        }
        Text(
            p.url.removePrefix("https://"), fontSize = 12.sp, color = Pal.accentStrong,
            modifier = Modifier.padding(top = 5.dp), maxLines = 1, overflow = TextOverflow.Ellipsis
        )
        val meta = Pages.metaLine(p)
        if (meta.isNotBlank()) Text(meta, fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("Megnyitás", onOpen, selected = true)
            PillButton("Előnézet", onPreview)
        }
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("Link másolása", onCopy)
            PillButton("Megosztás", onShare)
        }
    }
}

/** Beépített előnézet: a közzétett oldal a WebView-ban (a link a külső böngészőben is megnyitható). */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun PagePreview(p: WebPage, onClose: () -> Unit) {
    val ctx = LocalContext.current
    Column(Modifier.fillMaxSize().background(Pal.bg).systemBarsPadding()) {
        TopClose(p.title, onClose, trailing = {
            PillButton("Böngészőben", { openUrl(ctx, p.url) }, selected = true)
        })
        DividerLine()
        AndroidView(
            modifier = Modifier.fillMaxWidth().weight(1f),
            factory = { c ->
                WebView(c).apply {
                    setBackgroundColor(AndroidColor.WHITE)
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.builtInZoomControls = true
                    settings.displayZoomControls = false
                    settings.loadWithOverviewMode = true
                    settings.useWideViewPort = true
                    webViewClient = WebViewClient()
                    loadUrl(p.url)
                }
            }
        )
        Row(Modifier.fillMaxWidth().padding(10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                p.url.removePrefix("https://"), fontSize = 11.5.sp, color = Pal.muted,
                modifier = Modifier.weight(1f).align(Alignment.CenterVertically), maxLines = 1, overflow = TextOverflow.Ellipsis
            )
            PillButton("Böngészőben", { openUrl(ctx, p.url) })
        }
    }
}
