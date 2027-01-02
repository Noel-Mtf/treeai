package hu.treeai.android.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.print.PrintAttributes
import android.print.PrintManager
import android.util.Base64 as AndroidBase64
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.studio.StudioDocs
import hu.treeai.android.studio.StudioDocs.DeckModel
import hu.treeai.android.studio.StudioDocs.DocModel
import hu.treeai.android.studio.StudioDocs.SlideModel
import hu.treeai.android.studio.StudioDocs.PageSetup
import hu.treeai.android.studio.StudioDocs.DocComment
import hu.treeai.android.studio.StudioDocs.SlideVideo
import hu.treeai.android.studio.StudioDocs.SlideElement
import hu.treeai.android.sync.CloudDocs
import hu.treeai.android.studio.Spell
import hu.treeai.android.studio.DocsExtra
import hu.treeai.android.studio.SlideVideo as SlideExport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.Base64

/* ------------------------------ ötletek ------------------------------ */
private val DOC_IDEAS: List<Pair<String, String>> = listOf(
    "Hivatalos levél" to "Írj egy hivatalos panaszlevelet a szolgáltatónak a hibás számlázás miatt, udvarias hangnemben, dátummal és hivatkozási számmal.",
    "Önéletrajz" to "Készíts egy modern, egyszerű önéletrajzot: bemutatkozás, tapasztalat, tanulmányok, készségek, elérhetőségek.",
    "Edzésterv" to "Írj egy 4 hetes kezdő futó edzéstervet táblázattal (hét, nap, feladat, időtartam) és rövid tanácsokkal.",
    "Kutatási vázlat" to "Készíts egy ismeretterjesztő cikket a méhek szerepéről a mezőgazdaságban, címsorokkal, listával és egy összefoglaló táblázattal.",
    "Mese gyereknek" to "Írj egy rövid, kedves mesét egy kíváncsi mókuskáról, címsorokkal és tanulsággal a végén.",
    "Használati útmutató" to "Készíts egy lépésről lépésre szóló útmutatót egy kávéfőző beüzemeléséről, számozott listával és tippekkel."
)
private val SLIDE_IDEAS: List<Pair<String, String>> = listOf(
    "Cégbemutató" to "Készíts egy 6 diás céges bemutatót: mi vagyunk, szolgáltatások, csapat, eredmények diagramon, miért mi, kapcsolat.",
    "Iskolai előadás" to "Készíts egy 7 diás előadást a naprendszerről: cím, áttekintés, bolygók, összehasonlító táblázat, diagram, összefoglalás.",
    "Termékbevezető" to "Készíts egy 6 diás termékbevezető diasort egy okos otthoni lámpáról: probléma, megoldás, funkciók, árak táblázatban, CTA.",
    "Utazási terv" to "Készíts egy 8 diás utazási tervet Olaszországba: útvonal, napok, költségvetés diagramon, tippek, packlista.",
    "Kutatási eredmények" to "Készíts egy 6 diás diasort egy iskolai felmérés eredményeiről: módszer, eredmények diagramokon, következtetések.",
    "Köszöntő" to "Készíts egy 5 diás köszöntő diasort egy kolléga nyugdíjba vonulására, humoros idézettel és képpel."
)

@Composable
fun DocsPanel() { StudioListPanel(StudioDocs.DOCS) }

@Composable
fun SlidesPanel() { StudioListPanel(StudioDocs.SLIDES) }

/* ------------------------------ lista panel ------------------------------ */
@Composable
private fun StudioListPanel(kind: String) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val isSlides = kind == StudioDocs.SLIDES
    val arg = UiState.panelArg
    if (arg.isNotBlank() && StudioDocs.exists(kind, arg)) {
        if (isSlides) DeckViewer(arg) else DocViewer(arg)
        return
    }
    var items by remember { mutableStateOf<List<StudioDocs.StudioItem>>(emptyList()) }
    var idea by remember { mutableStateOf("") }
    var syncing by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf(Kv.get("docs_sync_msg")) }
    var loaded by remember { mutableStateOf(false) }
    val s = Db.settings.value
    fun load() { scope.launch { items = withContext(Dispatchers.IO) { StudioDocs.list(kind) }; loaded = true } }
    LaunchedEffect(kind) { load() }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    val bytes = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@runCatching null
                    StudioDocs.importZip(kind, bytes) ?: StudioDocs.importZip(if (isSlides) StudioDocs.DOCS else StudioDocs.SLIDES, bytes)
                }.getOrNull()
            }
            if (res == null) { toast(ctx, "Ez a fájl nem érvényes TreeDocs/TreeSlides csomag.") }
            else { toast(ctx, "Importálva."); UiState.openPanel(res.first, res.second) }
        }
    }

    fun syncNow() {
        if (syncing) return
        syncing = true
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { CloudDocs.sync(FirestoreClient()) } }
            syncing = false
            r.onSuccess { res ->
                msg = if (res.error.isNotBlank()) "Szinkron hiba: ${res.error}"
                else "Szinkron kész: ${res.pushed} fel, ${res.pulled} le, ${res.removed} törölve" + (if (res.skipped > 0) ", ${res.skipped} túl nagy kihagyva" else "")
                Kv.put("docs_sync_msg", msg)
                if (res.error.isBlank()) Kv.putLong("docs_sync_at", System.currentTimeMillis())
                load()
            }
            r.onFailure { msg = "Szinkron hiba: ${it.message}" }
        }
    }

    PanelScaffold(if (isSlides) "TreeSlides – diasorok" else "TreeDocs – dokumentumok", trailing = {
        PillButton("Frissítés", { load() })
    }) {
        Text(
            if (isSlides) "Diasorok képekkel, diagramokkal, táblázattal és témákkal: nézd át lapozva, szerkeszd a diák szövegét, nyomtasd PDF-be vagy oszd meg. A saját fájl (.treeslides) szerkeszthető marad."
            else "Dokumentumok igazi WYSIWYG szerkesztővel: címsorok, listák, táblázat, kép, link, oldaltörés. A saját fájl (.treedocs) szerkeszthető marad.",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
        )
        // Új létrehozás
        SectionCard {
            Text("Új létrehozás", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                "Írd le, mit szeretnél, vagy válassz egy ötletet. A létrehozás azonnal új " + (if (isSlides) "diasort" else "dokumentumot") + " nyit. A chatbe küldött prompttal a laptop TreeAI-ja írja meg a teljes tartalmat (az AI a laptopon dolgozik, a szinkronnal ide is átkerül).",
                fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
            )
            Spacer(Modifier.height(8.dp))
            MultiField(if (isSlides) "Miről szóljon a diasor?" else "Miről szóljon a dokumentum?", idea, { idea = it }, minLines = 2, placeholder = if (isSlides) "pl. Cégbemutató 6 diában" else "pl. Panaszlevél a szolgáltatónak")
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton(if (isSlides) "Diasor létrehozása" else "Dokumentum létrehozása", {
                    val t = idea.trim().lineSequence().firstOrNull()?.take(60) ?: ""
                    val newId = if (isSlides) StudioDocs.createDeck(t) else StudioDocs.createDoc(t)
                    idea = ""
                    UiState.openPanel(kind, newId)
                }, selected = true)
                PillButton("Prompt a chatbe", {
                    val desc = idea.trim()
                    if (desc.isBlank()) { toast(ctx, "Írd le, miről szóljon."); return@PillButton }
                    UiState.composer = if (isSlides) "Készíts egy diasort a TreeSlides stúdióval: $desc"
                    else "Készíts egy dokumentumot a TreeDocs stúdióval: $desc"
                    UiState.closePanel()
                })
            }
            Spacer(Modifier.height(10.dp))
            Text("Ötletek – koppints, és bekerül a mezőbe:", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.height(2.dp))
            (if (isSlides) SLIDE_IDEAS else DOC_IDEAS).forEach { (title, prompt) ->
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
        // Szinkron és import
        SectionCard {
            Text("Szinkron a laptoppal", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                if (s.syncEnabled && s.syncCode.isNotBlank()) "Titkosítva, ugyanazzal a szinkronkóddal, mint a jegyzetek (treeaiNotes/…/docs). A laptop TreeDocs/TreeSlides stúdiójában készült dokumentumok és diasorok itt is megjelennek, és a telefonon módosított szöveg visszakerül a laptopra."
                else "A szinkronhoz add meg a szinkronkódot a Beállításokban (ugyanaz, mint a jegyzeteknél).",
                fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton(if (syncing) "Szinkronizálás…" else "Szinkron most", { syncNow() }, enabled = !syncing, selected = true)
                PillButton("Importálás", { picker.launch(arrayOf("*/*")) })
            }
            if (msg.isNotBlank()) Text(msg, fontSize = 12.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 6.dp))
            val at = Kv.getLong("docs_sync_at", 0L)
            if (at > 0) Text("Utolsó szinkron: ${fmtDateTime(at)}", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
        }
        // Lista
        when {
            !loaded -> Text("Betöltés…", fontSize = 13.sp, color = Pal.muted)
            items.isEmpty() -> EmptyState(if (isSlides) "📊" else "📄", if (isSlides) "Még nincs diasor" else "Még nincs dokumentum", "Hozz létre újat fent, vagy szinkronizálj a laptoppal.")
            else -> {
                Text("${items.size} ${if (isSlides) "diasor" else "dokumentum"}", fontSize = 12.sp, color = Pal.muted)
                items.forEach { it ->
                    var confirm by remember(it.id) { mutableStateOf(false) }
                    SectionCard(onClick = { UiState.openPanel(kind, it.id) }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(it.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text(
                                    if (isSlides) "${it.slideCount} dia · ${fmtDateTime(it.updatedAt)} · ${fmtBytes(it.size)}"
                                    else "${fmtDateTime(it.updatedAt)} · ${fmtBytes(it.size)}",
                                    fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp)
                                )
                                if (!isSlides && it.excerpt.isNotBlank()) Text(it.excerpt, fontSize = 12.5.sp, color = Pal.textSoft, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 3.dp), lineHeight = 17.sp)
                            }
                            Text("›", fontSize = 22.sp, color = Pal.muted, modifier = Modifier.padding(start = 6.dp))
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 6.dp)) {
                            PillButton("Megnyitás", { UiState.openPanel(kind, it.id) }, selected = true)
                            PillButton("Törlés", { confirm = true })
                        }
                    }
                    if (confirm) ConfirmDialog(
                        if (isSlides) "Diasor törlése" else "Dokumentum törlése",
                        "Biztosan törlöd: „${it.title}”? A laptopról is törlődik a következő szinkronnál.",
                        onConfirm = {
                            confirm = false
                            scope.launch { withContext(Dispatchers.IO) { StudioDocs.remove(kind, it.id) }; load() }
                        },
                        onDismiss = { confirm = false }
                    )
                }
            }
        }
    }
}

/* ------------------------------ közös fejléc ------------------------------ */
@Composable
private fun ViewerHeader(title: String, subtitle: String, onBack: () -> Unit, actions: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().background(Pal.bg).systemBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 10.dp, top = 4.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            IconBtn(Icons.AutoMirrored.Rounded.ArrowBack, "Vissza", onBack)
            Column(Modifier.weight(1f).padding(start = 2.dp)) {
                Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle.isNotBlank()) Text(subtitle, fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically
        ) { actions() }
        DividerLine()
    }
}

private fun shareFile(ctx: Context, fileName: String, mime: String, bytes: ByteArray) {
    runCatching {
        val dir = File(ctx.cacheDir, "studios").apply { mkdirs() }
        val f = File(dir, fileName.replace(Regex("[^A-Za-z0-9._-]"), "_"))
        f.writeBytes(bytes)
        val uri: Uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", f)
        val i = Intent(Intent.ACTION_SEND).apply {
            type = mime; putExtra(Intent.EXTRA_STREAM, uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        ctx.startActivity(Intent.createChooser(i, "Megosztás").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }.onFailure { toast(ctx, "Nem sikerült megosztani.") }
}

/** Nyomtatás a rendszer nyomtatójával – itt választható a „PDF mentése” is. */
@SuppressLint("SetJavaScriptEnabled")
private fun printHtml(ctx: Context, html: String, jobName: String) {
    runCatching {
        val wv = WebView(ctx)
        wv.settings.javaScriptEnabled = false
        wv.webViewClient = object : WebViewClient() {
            private var printed = false
            override fun onPageFinished(view: WebView, url: String) {
                if (printed) return
                printed = true
                runCatching {
                    val pm = ctx.getSystemService(Context.PRINT_SERVICE) as PrintManager
                    val adapter = view.createPrintDocumentAdapter(jobName)
                    pm.print(jobName, adapter, PrintAttributes.Builder().build())
                }.onFailure { toast(ctx, "A nyomtatás nem indítható: ${it.message}") }
            }
        }
        wv.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }.onFailure { toast(ctx, "A nyomtatás nem indítható.") }
}

/* ------------------------------ TreeDocs nézet ------------------------------ */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun DocViewer(id: String) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var doc by remember { mutableStateOf<DocModel?>(null) }
    var editing by remember { mutableStateOf(false) }
    var web by remember { mutableStateOf<WebView?>(null) }
    var status by remember { mutableStateOf("") }
    var rename by remember { mutableStateOf(false) }
    var confirmDel by remember { mutableStateOf(false) }
    var setup by remember { mutableStateOf(false) }
    var comments by remember { mutableStateOf(false) }
    var footnote by remember { mutableStateOf(false) }
    var bookmark by remember { mutableStateOf(false) }
    var changes by remember { mutableStateOf(false) }
    var missing by remember { mutableStateOf(false) }
    var spell by remember { mutableStateOf(false) }
    var insertDoc by remember { mutableStateOf(false) }

    fun reload() { scope.launch { val d = withContext(Dispatchers.IO) { StudioDocs.loadDoc(id) }; if (d == null) missing = true else doc = d } }
    LaunchedEffect(id) { reload() }
    BackHandler { UiState.openPanel(StudioDocs.DOCS) }

    if (missing) { LaunchedEffect(Unit) { UiState.openPanel(StudioDocs.DOCS) }; return }
    val d = doc
    if (d == null) { Box(Modifier.fillMaxSize().background(Pal.bg), contentAlignment = Alignment.Center) { Text("Betöltés…", color = Pal.muted) }; return }

    val html = remember(d.html, editing) { StudioDocs.renderDocHtml(d, editing) }
    LaunchedEffect(html, web) { web?.loadDataWithBaseURL(null, html, "text/html", "utf-8", null) }

    fun jsCmd(cmd: String, arg: String? = null) {
        val a = if (arg == null) "null" else "'" + arg.replace("'", "\\'") + "'"
        web?.evaluateJavascript("(function(){var d=document.getElementById('doc'); if(!d) return; d.focus(); document.execCommand('$cmd', false, $a);})()", null)
    }
    fun save() {
        val w = web ?: return
        w.evaluateJavascript("(function(){var d=document.getElementById('doc'); return d ? d.innerHTML : '';})()") { raw ->
            val out = runCatching { Json.parseToJsonElement(raw).jsonPrimitive.content }.getOrDefault("")
            if (out.isBlank()) { status = "Nem sikerült kiolvasni a szöveget."; return@evaluateJavascript }
            scope.launch {
                val ok = withContext(Dispatchers.IO) { runCatching { StudioDocs.saveDoc(id, d.title, out) }.getOrDefault(false) }
                if (ok) { status = "Mentve"; editing = false; reload() } else status = "A mentés nem sikerült."
            }
        }
    }

    Column(Modifier.fillMaxSize().background(Pal.bg)) {
        ViewerHeader(d.title, "TreeDocs · ${fmtDateTime(d.updatedAt)}" + (if (status.isNotBlank()) " · $status" else ""), onBack = { UiState.openPanel(StudioDocs.DOCS) }) {
            if (!editing) PillButton("Szerkesztés", { editing = true; status = "" }, selected = true)
            else { PillButton("Mentés", { save() }, selected = true); PillButton("Mégse", { editing = false; reload() }) }
            PillButton("Átnevezés", { rename = true })
            PillButton("Nyomtatás / PDF", { printHtml(ctx, StudioDocs.renderDocPrintHtml(d), d.title) })
            PillButton("Oldal és vízjel", { setup = true })
            PillButton("Megjegyzések" + (if (d.comments.isNotEmpty()) " (${d.comments.size})" else ""), { comments = true })
            PillButton("Lábjegyzet", { footnote = true })
            PillButton("Könyvjelző", { bookmark = true })
            PillButton("Változások" + (if (d.tracked.isNotEmpty()) " (${d.tracked.size})" else ""), { changes = true })
            PillButton("Helyesírás", { spell = true })
            PillButton("Elem", { insertDoc = true })
            PillButton("Közös", { UiState.openPanel("collab") })
            PillButton("Megosztás", { val z = StudioDocs.rawZip(StudioDocs.DOCS, id); if (z != null) shareFile(ctx, "${d.title}.treedocs", "application/octet-stream", z) })
            PillButton("Törlés", { confirmDel = true })
        }
        if (editing) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).background(Pal.surface2).padding(horizontal = 8.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically
            ) {
                listOf(
                    "Félkövér" to { jsCmd("bold") }, "Dőlt" to { jsCmd("italic") }, "Aláhúzás" to { jsCmd("underline") },
                    "Címsor 1" to { jsCmd("formatBlock", "<h1>") }, "Címsor 2" to { jsCmd("formatBlock", "<h2>") }, "Címsor 3" to { jsCmd("formatBlock", "<h3>") },
                    "Bekezdés" to { jsCmd("formatBlock", "<p>") }, "Felsorolás" to { jsCmd("insertUnorderedList") }, "Számozott" to { jsCmd("insertOrderedList") },
                    "Idézet" to { jsCmd("formatBlock", "<blockquote>") }, "Kód" to { jsCmd("formatBlock", "<pre>") },
                    "Táblázat" to { jsCmd("insertHTML", "<table class=\"doc-table\"><tr><th>Cella</th><th>Cella</th></tr><tr><td>Adat</td><td>Adat</td></tr></table><p><br></p>") },
                    "Oldaltörés" to { jsCmd("insertHTML", "<div class=\"page-break\"></div><p><br></p>") },
                    "Visszavonás" to { jsCmd("undo") }, "Újra" to { jsCmd("redo") }
                ).forEach { (label, fn) -> PillButton(label, fn) }
            }
        }
        AndroidView(
            modifier = Modifier.fillMaxWidth().weight(1f),
            factory = { c ->
                WebView(c).apply {
                    setBackgroundColor(AndroidColor.parseColor("#f3f1ea"))
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = false
                    settings.builtInZoomControls = true
                    settings.displayZoomControls = false
                    settings.useWideViewPort = true
                    settings.loadWithOverviewMode = false
                    webViewClient = WebViewClient()
                    web = this
                }
            }
        )
    }
    if (rename) InputDialog("Dokumentum átnevezése", "Cím", d.title, confirmLabel = "Mentés", onOk = { t ->
        rename = false
        if (t.isNotBlank()) {
            scope.launch {
                val cur = withContext(Dispatchers.IO) { StudioDocs.loadDoc(id) }
                if (cur != null) withContext(Dispatchers.IO) { StudioDocs.saveDoc(id, t.trim(), cur.html) }
                reload()
            }
        }
    }, onDismiss = { rename = false })
    if (confirmDel) ConfirmDialog("Dokumentum törlése", "Biztosan törlöd: „${d.title}”? A laptopról is törlődik a következő szinkronnál.", onConfirm = {
        confirmDel = false
        scope.launch { withContext(Dispatchers.IO) { StudioDocs.remove(StudioDocs.DOCS, id) }; UiState.openPanel(StudioDocs.DOCS) }
    }, onDismiss = { confirmDel = false })
    if (setup) DocSetupDialog(d, onSave = { h, f, wm, ps ->
        setup = false
        scope.launch { withContext(Dispatchers.IO) { StudioDocs.setDocMeta(id, header = h, footer = f, watermark = wm, pageSetup = ps) }; status = "Beállítások mentve"; reload() }
    }, onDismiss = { setup = false })
    if (comments) DocCommentsDialog(d,
        onAdd = { q, t -> scope.launch { withContext(Dispatchers.IO) { StudioDocs.addDocComment(id, q, t) }; reload() } },
        onToggle = { c -> scope.launch { withContext(Dispatchers.IO) {
            val cur = StudioDocs.loadDoc(id)
            if (cur != null) StudioDocs.setDocComments(id, cur.comments.map { if (it.id == c.id) it.copy(resolved = !c.resolved) else it })
        }; reload() } },
        onDelete = { c -> scope.launch { withContext(Dispatchers.IO) {
            val cur = StudioDocs.loadDoc(id)
            if (cur != null) StudioDocs.setDocComments(id, cur.comments.filter { it.id != c.id })
        }; reload() } },
        onDismiss = { comments = false })
    if (footnote) InputDialog("Lábjegyzet beszúrása", "Lábjegyzet szövege", "", confirmLabel = "Beszúrás", onOk = { text ->
        footnote = false
        scope.launch { withContext(Dispatchers.IO) {
            val cur = StudioDocs.loadDoc(id)
            if (cur != null && text.isNotBlank()) { val n = StudioDocs.insertFootnote(id, text); if (n > 0) StudioDocs.saveDoc(id, cur.title, cur.html + "<sup class=\"fn-ref\">$n</sup>") }
        }; reload() }
    }, onDismiss = { footnote = false })
    if (bookmark) InputDialog("Könyvjelző hozzáadása", "Könyvjelző neve", "Könyvjelző", confirmLabel = "Hozzáadás", onOk = { name ->
        bookmark = false
        scope.launch { withContext(Dispatchers.IO) { val cur = StudioDocs.loadDoc(id); if (cur != null && name.isNotBlank()) { val bm = StudioDocs.Bookmark("bm-" + System.currentTimeMillis().toString(16), name.take(120)); StudioDocs.setDocFeatures(id, bookmarks = cur.bookmarks + bm); StudioDocs.saveDoc(id, cur.title, cur.html + "<span id=\"${bm.id}\"></span>") } }; reload() }
    }, onDismiss = { bookmark = false })
    if (changes) TrackChangesDialog(d, onAccept = { c -> scope.launch { withContext(Dispatchers.IO) { StudioDocs.resolveTrackedChanges(id, true, c?.id) }; reload() } }, onReject = { c -> scope.launch { withContext(Dispatchers.IO) { StudioDocs.resolveTrackedChanges(id, false, c?.id) }; reload() } }, onDismiss = { changes = false })
    if (spell) SpellDialog(d,
        onApply = { word, repl ->
            scope.launch {
                val ok = withContext(Dispatchers.IO) { DocsExtra.replaceHtml(id, word, repl) }
                status = if (ok) "Javítva: $word → $repl" else "A javítás nem sikerült (a szó nem található a nyers szövegben)."
                reload()
            }
        },
        onHyphenate = {
            scope.launch {
                val ok = withContext(Dispatchers.IO) {
                    runCatching {
                        val cur = StudioDocs.loadDoc(id) ?: return@runCatching false
                        val h = Spell.hyphenateHtml(cur.html, cur.spellLang.ifBlank { "hu" })
                        StudioDocs.saveDoc(id, cur.title, h)
                    }.getOrDefault(false)
                }
                status = if (ok) "Elválasztás kész" else "Az elválasztás nem sikerült."
                reload()
            }
        },
        onDismiss = { spell = false })
    if (insertDoc) DocInsertDialog(onInsert = { snippet ->
        scope.launch {
            val ok = withContext(Dispatchers.IO) { DocsExtra.insert(id, snippet) }
            status = if (ok) "Elem beszúrva" else "A beszúrás nem sikerült."
            reload()
        }
    }, onDismiss = { insertDoc = false })
}

/* ------------------------------ TreeSlides nézet ------------------------------ */
@Composable
private fun DeckViewer(id: String) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var deck by remember { mutableStateOf<DeckModel?>(null) }
    var index by remember { mutableIntStateOf(0) }
    var editing by remember { mutableStateOf(false) }
    var play by remember { mutableStateOf(false) }
    var rename by remember { mutableStateOf(false) }
    var confirmDel by remember { mutableStateOf(false) }
    var fx by remember { mutableStateOf(false) }
    var comments by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }
    // szerkesztő mezők
    var fTitle by remember { mutableStateOf("") }
    var fSub by remember { mutableStateOf("") }
    var fBullets by remember { mutableStateOf("") }
    var fNotes by remember { mutableStateOf("") }
    var loadedFor by remember { mutableStateOf("") }
    var videoDialog by remember { mutableStateOf(false) }
    var elementDialog by remember { mutableStateOf(false) }
    var exportBusy by remember { mutableStateOf(false) }

    fun reload(keepIndex: Int? = null) {
        scope.launch {
            val dd = withContext(Dispatchers.IO) { StudioDocs.loadDeck(id) }
            if (dd != null) {
                deck = dd
                index = (keepIndex ?: index).coerceIn(0, (dd.slides.size - 1).coerceAtLeast(0))
            }
        }
    }
    LaunchedEffect(id) { reload(0) }
    BackHandler {
        if (play) play = false else if (editing) editing = false else UiState.openPanel(StudioDocs.SLIDES)
    }
    val d = deck
    if (d == null) { Box(Modifier.fillMaxSize().background(Pal.bg), contentAlignment = Alignment.Center) { Text("Betöltés…", color = Pal.muted) }; return }
    val safeIndex = index.coerceIn(0, (d.slides.size - 1).coerceAtLeast(0))
    val slide = d.slides.getOrNull(safeIndex)
    val videoPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
                val ok = withContext(Dispatchers.IO) {
                    runCatching {
                        val dir = File(ctx.filesDir, "video").apply { mkdirs() }
                        val out = File(dir, "slide-" + System.currentTimeMillis() + ".mp4")
                        ctx.contentResolver.openInputStream(uri)?.use { inp -> out.outputStream().use { o -> inp.copyTo(o) } } ?: return@runCatching false
                        if (out.length() < 100L) return@runCatching false
                        StudioDocs.setSlideVideo(id, safeIndex, SlideVideo(src = out.absolutePath))
                    }.getOrDefault(false)
                }
                status = if (ok) "Helyi videó beillesztve" else "A videó beillesztése nem sikerült."
                reload(safeIndex)
            }
        }
    }

    fun fillForm(s: SlideModel?) {
        fTitle = s?.title ?: ""; fSub = s?.subtitle ?: ""; fBullets = s?.bullets?.joinToString("\n") ?: ""; fNotes = s?.notes ?: ""
    }
    // a dia váltásakor a szerkesztő mezők frissülnek
    val formKey = "$id|$safeIndex|${d.slides.size}|${d.updatedAt}"
    LaunchedEffect(formKey) { if (loadedFor != formKey) { fillForm(slide); loadedFor = formKey } }

    if (play && slide != null) {
        Column(Modifier.fillMaxSize().background(Color(0xFF0B0F0D)).systemBarsPadding()) {
            Box(Modifier.fillMaxWidth().weight(1f).padding(8.dp), contentAlignment = Alignment.Center) {
                SlideCanvas(slide, d, num = if (d.showNumbers) "${safeIndex + 1} / ${d.slides.size}" else "")
            }
            Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                PillButton("Kilépés", { play = false })
                Text("${safeIndex + 1} / ${d.slides.size}", color = Color.White, fontSize = 13.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PillButton("Előző", { if (safeIndex > 0) index = safeIndex - 1 }, enabled = safeIndex > 0)
                    PillButton("Következő", { if (safeIndex < d.slides.size - 1) index = safeIndex + 1 }, enabled = safeIndex < d.slides.size - 1, selected = true)
                }
            }
        }
        return
    }

    Column(Modifier.fillMaxSize().background(Pal.bg)) {
        ViewerHeader(d.title, "TreeSlides · ${d.slides.size} dia · ${fmtDateTime(d.updatedAt)}" + (if (status.isNotBlank()) " · $status" else ""), onBack = { UiState.openPanel(StudioDocs.SLIDES) }) {
            PillButton("Lejátszás", { play = true }, selected = true)
            if (slide?.video?.src?.isNotBlank() == true) PillButton("Videó lejátszása", { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(slide.video.src))) }.onFailure { toast(ctx, "A videó nem nyitható meg.") } })
            PillButton(if (editing) "Szerkesztés kész" else "Szerkesztés", { editing = !editing; status = "" })
            PillButton("Átnevezés", { rename = true })
            PillButton("Dia effektjei", { fx = true })
            PillButton("Megjegyzések" + if (d.comments.isNotEmpty()) " (${d.comments.size})" else "", { comments = true })
            PillButton("Videó", { videoDialog = true })
            PillButton("Elem hozzáadása", { elementDialog = true })
            PillButton("Helyi videó", { videoPicker.launch(arrayOf("video/*")) })
            PillButton(if (exportBusy) "Videó export…" else "Videó export", {
                if (!exportBusy) {
                    exportBusy = true; status = "Videó export…"
                    scope.launch {
                        val res: Pair<File?, String> = withContext(Dispatchers.IO) {
                            runCatching {
                                if (!SlideExport.canExport()) return@runCatching (null to "A videó export ezen az eszközön nem érhető el.")
                                val dir = File(ctx.filesDir, "exports").apply { mkdirs() }
                                val out = File(dir, "slides-" + System.currentTimeMillis() + ".mp4")
                                if (SlideExport.exportMp4(d, out, 12, 2, 1280, 720) && out.exists() && out.length() > 512) out to "Videó elkészült (${out.length() / 1024} kB)"
                                else null to "A videó export nem sikerült."
                            }.getOrElse { null to "Hiba: ${it.message}" }
                        }
                        status = res.second
                        val f = res.first
                        if (f != null) runCatching { shareFile(ctx, d.title + ".mp4", "video/mp4", f.readBytes()) }
                        exportBusy = false
                    }
                }
            }, enabled = !exportBusy)
            PillButton("Távvezérlő", { UiState.openPanel("slideremote") })
            PillButton("Nyomtatás / PDF", { printHtml(ctx, StudioDocs.renderDeckPrintHtml(d), d.title) })
            PillButton("Megosztás", { val z = StudioDocs.rawZip(StudioDocs.SLIDES, id); if (z != null) shareFile(ctx, "${d.title}.treeslides", "application/octet-stream", z) })
            PillButton("Törlés", { confirmDel = true })
        }
        Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (slide != null) {
                val pager = rememberPagerState(initialPage = safeIndex, pageCount = { d.slides.size })
                LaunchedEffect(safeIndex) { if (pager.currentPage != safeIndex) pager.scrollToPage(safeIndex) }
                LaunchedEffect(pager.currentPage) { if (pager.currentPage != index) index = pager.currentPage }
                HorizontalPager(state = pager, modifier = Modifier.fillMaxWidth(), pageSpacing = 12.dp) { page ->
                    val s = d.slides.getOrNull(page)
                    if (s != null) SlideCanvas(s, d, num = if (d.showNumbers) "${page + 1} / ${d.slides.size}" else "", editing = editing, onMoveElement = { e, nx, ny ->
                        scope.launch {
                            withContext(Dispatchers.IO) { StudioDocs.moveSlideElement(id, page, e.id, nx, ny) }
                            status = "Elem mozgatva"; loadedFor = ""; reload(page)
                        }
                    })
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    PillButton("◀ Előző", { if (safeIndex > 0) index = safeIndex - 1 }, enabled = safeIndex > 0)
                    Text("${safeIndex + 1} / ${d.slides.size}", fontSize = 13.sp, color = Pal.textSoft)
                    PillButton("Következő ▶", { if (safeIndex < d.slides.size - 1) index = safeIndex + 1 }, enabled = safeIndex < d.slides.size - 1)
                }
                if (slide.notes.isNotBlank()) {
                    SectionCard {
                        Text("Előadói jegyzet", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted)
                        Text(slide.notes, fontSize = 13.5.sp, color = Pal.text, lineHeight = 19.sp, modifier = Modifier.padding(top = 3.dp))
                    }
                }
                if (editing) {
                    SectionCard {
                        Text("A dia szerkesztése (${safeIndex + 1}. dia · ${layoutLabel(slide.layout)})", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                        Text("A cím, alcím, felsorolás és előadói jegyzet itt írható át. A képet, diagramot, táblázatot és a témát a laptop TreeSlides stúdiója szerkeszti; az itt mentett szöveg a szinkronnal oda is átkerül.", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 2.dp, bottom = 6.dp))
                        Field("Cím", fTitle, { fTitle = it })
                        Spacer(Modifier.height(6.dp))
                        Field("Alcím", fSub, { fSub = it })
                        Spacer(Modifier.height(6.dp))
                        MultiField("Felsorolás (soronként egy pont)", fBullets, { fBullets = it }, minLines = 3)
                        Spacer(Modifier.height(6.dp))
                        MultiField("Előadói jegyzet", fNotes, { fNotes = it }, minLines = 2)
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            PillButton("Mentés", {
                                scope.launch {
                                    val bullets = fBullets.lines().map { it.trim() }.filter { it.isNotEmpty() }
                                    val ok = withContext(Dispatchers.IO) { runCatching { StudioDocs.saveSlideText(id, safeIndex, fTitle, fSub, bullets, fNotes) }.getOrDefault(false) }
                                    status = if (ok) "Mentve" else "A mentés nem sikerült."
                                    loadedFor = ""; reload(safeIndex)
                                }
                            }, selected = true)
                            PillButton("Visszaállít", { fillForm(slide) })
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            PillButton("Új dia", {
                                scope.launch {
                                    val ni = withContext(Dispatchers.IO) { StudioDocs.addSlide(id) }
                                    status = "Új dia hozzáadva"; loadedFor = ""; if (ni >= 0) reload(ni) else reload(safeIndex)
                                }
                            })
                            PillButton("Fel", { if (safeIndex > 0) scope.launch { withContext(Dispatchers.IO) { StudioDocs.moveSlide(id, safeIndex, safeIndex - 1) }; loadedFor = ""; reload(safeIndex - 1) } }, enabled = safeIndex > 0)
                            PillButton("Le", { if (safeIndex < d.slides.size - 1) scope.launch { withContext(Dispatchers.IO) { StudioDocs.moveSlide(id, safeIndex, safeIndex + 1) }; loadedFor = ""; reload(safeIndex + 1) } }, enabled = safeIndex < d.slides.size - 1)
                            PillButton("Dia törlése", {
                                scope.launch { withContext(Dispatchers.IO) { StudioDocs.deleteSlide(id, safeIndex) }; status = "Dia törölve"; loadedFor = ""; reload((safeIndex - 1).coerceAtLeast(0)) }
                            })
                        }
                    }
                }
            }
        }
    }
    if (rename) InputDialog("Diasor átnevezése", "Cím", d.title, confirmLabel = "Mentés", onOk = { t ->
        rename = false
        if (t.isNotBlank()) scope.launch { withContext(Dispatchers.IO) { StudioDocs.renameDeck(id, t.trim()) }; loadedFor = ""; reload(safeIndex) }
    }, onDismiss = { rename = false })
    if (confirmDel) ConfirmDialog("Diasor törlése", "Biztosan törlöd: „${d.title}”? A laptopról is törlődik a következő szinkronnál.", onConfirm = {
        confirmDel = false
        scope.launch { withContext(Dispatchers.IO) { StudioDocs.remove(StudioDocs.SLIDES, id) }; UiState.openPanel(StudioDocs.SLIDES) }
    }, onDismiss = { confirmDel = false })
    if (fx) SlideFxDialog(d, slide, safeIndex, onSave = { tr, an, bg, nums ->
        fx = false
        scope.launch {
            withContext(Dispatchers.IO) {
                if (nums != d.showNumbers) StudioDocs.setDeckShowNumbers(id, nums)
                if (slide != null) StudioDocs.setSlideFx(id, safeIndex, tr, an, bg)
            }
            status = "Dia effektjei mentve"; reload(safeIndex)
        }
    }, onDismiss = { fx = false })
    if (comments) DocCommentsDialog(DocModel(id = d.id, title = d.title, header = "", footer = "", accent = d.accent, html = "", createdAt = d.createdAt, updatedAt = d.updatedAt, comments = d.comments), onAdd = { _, text -> scope.launch { withContext(Dispatchers.IO) { StudioDocs.addDeckComment(id, text) }; reload(safeIndex) } }, onToggle = { c -> scope.launch { withContext(Dispatchers.IO) { StudioDocs.setDeckComments(id, d.comments.map { if (it.id == c.id) it.copy(resolved = !it.resolved) else it }) }; reload(safeIndex) } }, onDelete = { c -> scope.launch { withContext(Dispatchers.IO) { StudioDocs.setDeckComments(id, d.comments.filter { it.id != c.id }) }; reload(safeIndex) } }, onDismiss = { comments = false })
    if (videoDialog && slide != null) InputDialog("Dia videója", "Videó URL-je", slide.video.src, confirmLabel = "Mentés", onOk = { src ->
        videoDialog = false
        scope.launch { withContext(Dispatchers.IO) { StudioDocs.setSlideVideo(id, safeIndex, SlideVideo(src = src.trim())) }; reload(safeIndex) }
    }, onDismiss = { videoDialog = false })
    if (elementDialog && slide != null) InputDialog("Diaelem hozzáadása", "Szöveg vagy alakzat (pl. szöveg: Üzenet, alakzat: ellipse)", "szöveg: ", confirmLabel = "Hozzáadás", onOk = { value ->
        elementDialog = false
        val raw = value.trim(); val kind = if (raw.startsWith("alakzat:", true)) "shape" else "text"
        val body = raw.substringAfter(":", raw).trim()
        val e = SlideElement("e-" + System.currentTimeMillis().toString(16), type = kind, text = if (kind == "text") body else "", shape = if (kind == "shape") body.lowercase().ifBlank { "rect" } else "rect")
        scope.launch { withContext(Dispatchers.IO) { StudioDocs.addSlideElement(id, safeIndex, e) }; reload(safeIndex) }
    }, onDismiss = { elementDialog = false })
}

private fun layoutLabel(l: String): String = when (l) {
    "title" -> "cím dia"; "section" -> "szakasz"; "bullets" -> "felsorolás"; "image" -> "kép"; "two-col" -> "két oszlop"
    "quote" -> "idézet"; "code" -> "kód"; "table" -> "táblázat"; "chart" -> "diagram"; "blank" -> "üres"; else -> l
}

/* ------------------------------ dia kirajzolás ------------------------------ */
private fun hexColor(hex: String, fallback: Color): Color = runCatching { Color(AndroidColor.parseColor(hex)) }.getOrDefault(fallback)

private fun decodeDataUri(src: String): android.graphics.Bitmap? {
    if (!src.startsWith("data:")) return null
    val comma = src.indexOf(',')
    if (comma < 0) return null
    return runCatching {
        val bytes = AndroidBase64.decode(src.substring(comma + 1), AndroidBase64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }.getOrNull()
}

@Composable
private fun SlideCanvas(s: SlideModel, d: DeckModel, modifier: Modifier = Modifier, num: String = "", editing: Boolean = false, onMoveElement: (SlideElement, Float, Float) -> Unit = { _, _, _ -> }) {
    val bg = hexColor(s.bg.ifBlank { d.bg }, Color(0xFF0F1F18))
    val fg = hexColor(d.fg, Color(0xFFF2F7F3))
    val accent = hexColor(d.accent, Color(0xFF57C98A))
    val accent2 = hexColor(d.accent2, Color(0xFFF2C14E))
    BoxWithConstraints(modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(14.dp)).background(bg)) {
        val u: Dp = maxWidth / 1280f
        val den = LocalDensity.current
        @Composable fun T(text: String, size: Float, weight: FontWeight = FontWeight.Normal, color: Color = fg, modifier: Modifier = Modifier, italic: Boolean = false, mono: Boolean = false, align: TextAlign? = null) {
            Text(
                text, color = color, modifier = modifier,
                fontSize = with(den) { (u * size).toSp() },
                fontWeight = weight, fontStyle = if (italic) FontStyle.Italic else FontStyle.Normal,
                fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
                lineHeight = with(den) { (u * size * 1.28f).toSp() },
                textAlign = align, maxLines = 40, overflow = TextOverflow.Ellipsis
            )
        }
        val padH = u * 84; val padV = u * 56
        Column(Modifier.fillMaxSize().padding(horizontal = padH, vertical = padV), verticalArrangement = Arrangement.Center) {
            when (s.layout) {
                "title" -> {
                    T(s.title, 62f, FontWeight.ExtraBold)
                    if (s.subtitle.isNotBlank()) { Spacer(Modifier.height(u * 14)); T(s.subtitle, 27f, color = fg.copy(alpha = 0.82f)) }
                }
                "section" -> {
                    Box(Modifier.width(u * 90).height(u * 8).background(accent))
                    Spacer(Modifier.height(u * 18))
                    T(s.title, 46f, FontWeight.ExtraBold)
                    if (s.subtitle.isNotBlank()) { Spacer(Modifier.height(u * 10)); T(s.subtitle, 27f, color = fg.copy(alpha = 0.82f)) }
                }
                "image" -> {
                    if (s.title.isNotBlank()) { T(s.title, 42f, FontWeight.ExtraBold); Spacer(Modifier.height(u * 10)) }
                    val bmp = remember(s.imageSrc) { decodeDataUri(s.imageSrc) }
                    if (bmp != null) Image(bitmap = bmp.asImageBitmap(), contentDescription = s.imageCaption, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().weight(1f))
                    else Box(Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(u * 14)).background(fg.copy(alpha = 0.08f)), contentAlignment = Alignment.Center) { T("Nincs kép ezen a dián", 22f, color = fg.copy(alpha = 0.6f)) }
                    if (s.imageCaption.isNotBlank()) { Spacer(Modifier.height(u * 8)); T(s.imageCaption, 20f, color = fg.copy(alpha = 0.8f), align = TextAlign.Center, modifier = Modifier.fillMaxWidth()) }
                }
                "two-col" -> {
                    if (s.title.isNotBlank()) { T(s.title, 42f, FontWeight.ExtraBold); Spacer(Modifier.height(u * 14)) }
                    Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(u * 40)) {
                        Column(Modifier.weight(1f)) {
                            if (s.leftTitle.isNotBlank()) { T(s.leftTitle, 30f, FontWeight.Bold, accent); Spacer(Modifier.height(u * 8)) }
                            s.leftBullets.filter { it.isNotBlank() }.forEach { b -> T("•  $b", 25f, modifier = Modifier.padding(vertical = u * 5)) }
                            if (s.leftText.isNotBlank()) T(s.leftText, 24f, modifier = Modifier.padding(top = u * 6))
                        }
                        Column(Modifier.weight(1f)) {
                            if (s.rightTitle.isNotBlank()) { T(s.rightTitle, 30f, FontWeight.Bold, accent2); Spacer(Modifier.height(u * 8)) }
                            s.rightBullets.filter { it.isNotBlank() }.forEach { b -> T("•  $b", 25f, modifier = Modifier.padding(vertical = u * 5)) }
                            if (s.rightText.isNotBlank()) T(s.rightText, 24f, modifier = Modifier.padding(top = u * 6))
                        }
                    }
                }
                "quote" -> {
                    Row(Modifier.fillMaxWidth()) {
                        Box(Modifier.width(u * 10).height(u * 170).background(accent))
                        Spacer(Modifier.width(u * 26))
                        Column(Modifier.weight(1f)) {
                            T("„${s.quoteText}”", 42f, FontWeight.SemiBold, italic = true)
                            if (s.quoteBy.isNotBlank()) { Spacer(Modifier.height(u * 16)); T("– ${s.quoteBy}", 24f, color = fg.copy(alpha = 0.75f)) }
                        }
                    }
                }
                "code" -> {
                    if (s.title.isNotBlank()) { T(s.title, 40f, FontWeight.ExtraBold); Spacer(Modifier.height(u * 12)) }
                    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(u * 16)).background(Color.Black.copy(alpha = 0.35f)).padding(u * 22)) {
                        T(s.codeText.ifBlank { " " }, 22f, mono = true, color = Color(0xFFEAF5EE))
                    }
                }
                "table" -> {
                    if (s.title.isNotBlank()) { T(s.title, 40f, FontWeight.ExtraBold); Spacer(Modifier.height(u * 12)) }
                    val rows = s.tableRows
                    val line = fg.copy(alpha = 0.45f)
                    Column(Modifier.fillMaxWidth().border(u * 1.5f, line)) {
                        rows.take(8).forEachIndexed { ri, row ->
                            Row(Modifier.fillMaxWidth().background(if (ri == 0) fg.copy(alpha = 0.10f) else Color.Transparent)) {
                                row.take(5).forEach { cell ->
                                    Box(Modifier.weight(1f).border(u * 0.8f, line).padding(horizontal = u * 10, vertical = u * 8)) {
                                        T(cell, if (ri == 0) 21f else 20f, if (ri == 0) FontWeight.Bold else FontWeight.Normal)
                                    }
                                }
                            }
                        }
                    }
                }
                "chart" -> {
                    if (s.title.isNotBlank()) { T(s.title, 40f, FontWeight.ExtraBold); Spacer(Modifier.height(u * 6)) }
                    if (s.chartTitle.isNotBlank()) T(s.chartTitle, 22f, color = fg.copy(alpha = 0.85f), align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                    ChartView(s.chartType, s.chartLabels, s.chartValues, accent, accent2, fg, Modifier.fillMaxWidth().weight(1f))
                    if (s.chartLabels.isNotEmpty()) {
                        T(s.chartLabels.mapIndexed { i, l -> "$l: ${fmtChartValue(s.chartValues.getOrElse(i) { 0.0 })}" }.joinToString("   ·   "), 17f, color = fg.copy(alpha = 0.8f), align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                    }
                }
                "blank" -> {}
                else -> {
                    if (s.title.isNotBlank()) { T(s.title, 44f, FontWeight.ExtraBold); Spacer(Modifier.height(u * 18)) }
                    s.bullets.filter { it.isNotBlank() }.forEach { b ->
                        Row(Modifier.padding(vertical = u * 7), verticalAlignment = Alignment.Top) {
                            Box(Modifier.padding(top = u * 14).size(u * 12).clip(RoundedCornerShape(u * 6)).background(accent))
                            Spacer(Modifier.width(u * 18))
                            T(b, 30f, modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }
        if (num.isNotBlank()) {
            Text(num, color = fg.copy(alpha = 0.55f), fontSize = with(den) { (u * 19).toSp() }, modifier = Modifier.align(Alignment.BottomEnd).padding(horizontal = padH * 0.45f, vertical = padV * 0.45f))
        }
        val dragPos = remember(s.id, s.elements) { mutableStateMapOf<String, Pair<Float, Float>>() }
        s.elements.forEach { e ->
            val cur = dragPos[e.id]
            val ex = cur?.first ?: e.x
            val ey = cur?.second ?: e.y
            val x = (ex / 1280f).coerceIn(-0.2f, 1.15f)
            val y = (ey / 720f).coerceIn(-0.2f, 1.15f)
            val w = (e.w / 1280f).coerceIn(0.02f, 1f)
            val h = (e.h / 720f).coerceIn(0.03f, 1f)
            val dragMod = if (editing) Modifier.pointerInput(e.id, s.id, maxWidth.value, maxHeight.value, den.density) {
                detectDragGestures(
                    onDragEnd = {
                        val p = dragPos[e.id]
                        if (p != null) onMoveElement(e, p.first.coerceIn(0f, (1280f - e.w).coerceAtLeast(0f)), p.second.coerceIn(0f, (720f - e.h).coerceAtLeast(0f)))
                    },
                    onDrag = { change, drag ->
                        change.consume()
                        val p = dragPos[e.id] ?: (e.x to e.y)
                        val kx = 1280f / (maxWidth.value * den.density).coerceAtLeast(1f)
                        val ky = 720f / (maxHeight.value * den.density).coerceAtLeast(1f)
                        dragPos[e.id] = (p.first + drag.x * kx) to (p.second + drag.y * ky)
                    }
                )
            } else Modifier
            Box(
                Modifier.fillMaxWidth(w).fillMaxHeight(h).align(Alignment.TopStart)
                    .padding(start = maxWidth * x, top = maxHeight * y)
                    .then(dragMod)
                    .background(if (e.type == "shape") hexColor(e.fill, accent).copy(alpha = 0.75f) else Color.Transparent)
                    .border(if (e.type == "shape") 1.dp else 0.dp, hexColor(e.color, accent))
            ) {
                if (e.type == "text") Text(e.text, color = hexColor(e.color, fg), fontSize = with(den) { (u * e.fontSize).toSp() }, fontWeight = if (e.bold) FontWeight.Bold else FontWeight.Normal, textAlign = when (e.align) { "center" -> TextAlign.Center; "right" -> TextAlign.Right; else -> TextAlign.Left }, modifier = Modifier.fillMaxSize())
                else if (e.type == "image") { val bmp = remember(e.src) { decodeDataUri(e.src) }; if (bmp != null) Image(bitmap = bmp.asImageBitmap(), contentDescription = e.id, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize()) }
                else if (e.type == "video") Text("▶", color = Color.White, fontSize = 30.sp, modifier = Modifier.align(Alignment.Center))
            }
        }
    }
}

private fun fmtChartValue(v: Double): String = if (v == Math.floor(v)) v.toLong().toString() else String.format(java.util.Locale.US, "%.1f", v)

@Composable
private fun ChartView(type: String, labels: List<String>, values: List<Double>, accent: Color, accent2: Color, fg: Color, modifier: Modifier = Modifier) {
    val palette = listOf(accent, accent2, Color(0xFF6AA9FF), Color(0xFFFF8A65), Color(0xFFBA68C8), Color(0xFF4DB6AC), Color(0xFFE57373), Color(0xFF9CCC65))
    Canvas(modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
        if (values.isEmpty()) return@Canvas
        val max = (values.maxOrNull() ?: 1.0).let { if (it <= 0.0) 1.0 else it }
        val w = size.width; val h = size.height
        if (type == "pie") {
            val total = values.sum().let { if (it <= 0.0) 1.0 else it }
            val r = minOf(w, h) * 0.42f
            var a0 = -90f
            values.forEachIndexed { i, v ->
                val sweep = (360.0 * (v / total)).toFloat()
                drawArc(color = palette[i % palette.size], startAngle = a0, sweepAngle = sweep - 0.8f, useCenter = true, topLeft = Offset(w / 2 - r, h / 2 - r), size = Size(r * 2, r * 2))
                a0 += sweep
            }
            return@Canvas
        }
        val padL = 8f; val bottom = h - 4f
        val plotW = w - padL * 2; val plotH = h - 16f
        drawLine(color = fg.copy(alpha = 0.35f), start = Offset(padL, bottom), end = Offset(w - padL, bottom), strokeWidth = 2f)
        val n = values.size
        val step = plotW / n
        if (type == "line") {
            val path = Path()
            values.forEachIndexed { i, v ->
                val x = padL + step * (i + 0.5f); val y = bottom - plotH * (v / max).toFloat()
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            drawPath(path, color = accent, style = Stroke(width = 7f, cap = StrokeCap.Round))
            values.forEachIndexed { i, v ->
                val x = padL + step * (i + 0.5f); val y = bottom - plotH * (v / max).toFloat()
                drawCircle(color = accent2, radius = 9f, center = Offset(x, y))
            }
        } else {
            val bw = step * 0.58f
            values.forEachIndexed { i, v ->
                val bh = plotH * (v / max).toFloat()
                drawRoundRect(color = if (i % 2 == 0) accent else accent2, topLeft = Offset(padL + step * i + (step - bw) / 2, bottom - bh), size = Size(bw, bh), cornerRadius = androidx.compose.ui.geometry.CornerRadius(10f, 10f))
            }
        }
    }
}

/* ------------------------------ 0.6.0: TreeDocs oldalbeállítás, vízjel, megjegyzések ------------------------------ */
@Composable
private fun DocSetupDialog(d: DocModel, onSave: (String, String, String, PageSetup) -> Unit, onDismiss: () -> Unit) {
    var header by remember(d.id) { mutableStateOf(d.header) }
    var footer by remember(d.id) { mutableStateOf(d.footer) }
    var wm by remember(d.id) { mutableStateOf(d.watermark) }
    var size by remember(d.id) { mutableStateOf(StudioDocs.normPageSetup(d.pageSetup.size, d.pageSetup.orientation, d.pageSetup.margin).size) }
    var orient by remember(d.id) { mutableStateOf(d.pageSetup.orientation) }
    var margin by remember(d.id) { mutableStateOf(d.pageSetup.margin.toString()) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Pal.surface,
        title = { Text("Oldal és vízjel", fontWeight = FontWeight.SemiBold, color = Pal.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Field("Fejléc", header, { header = it.take(200) }, placeholder = "pl. TreeAI Kft. – belső")
                Field("Lábléc", footer, { footer = it.take(200) }, placeholder = "pl. Bizalmas")
                Field("Vízjel", wm, { wm = it.take(80) }, placeholder = "pl. PISKOZAT (üres = nincs)")
                Text("Oldalméret", fontSize = 12.5.sp, color = Pal.muted)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    StudioDocs.PAGE_SIZES.forEach { sz -> PillButton(sz, { size = sz }, selected = size == sz) }
                }
                Text("Tájolás", fontSize = 12.5.sp, color = Pal.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PillButton("Álló", { orient = "portrait" }, selected = orient != "landscape")
                    PillButton("Fekvő", { orient = "landscape" }, selected = orient == "landscape")
                }
                Field("Margó (mm, 5–45)", margin, { margin = it.filter { c -> c.isDigit() }.take(2) }, numeric = true)
                Text("A vízjel és az oldalbeállítás a nyomtatásba / PDF-be kerül. A vízjel a képernyőn is látszik.", fontSize = 11.5.sp, color = Pal.muted)
            }
        },
        confirmButton = { PillButton("Mentés", { onSave(header, footer, wm, StudioDocs.normPageSetup(size, orient, margin.toIntOrNull() ?: 18)) }, selected = true) },
        dismissButton = { PillButton("Mégse", onDismiss) }
    )
}

@Composable
private fun DocCommentsDialog(d: DocModel, onAdd: (String, String) -> Unit, onToggle: (DocComment) -> Unit, onDelete: (DocComment) -> Unit, onDismiss: () -> Unit) {
    var quote by remember(d.id) { mutableStateOf("") }
    var text by remember(d.id) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Pal.surface,
        title = { Text("Megjegyzések (${d.comments.size})", fontWeight = FontWeight.SemiBold, color = Pal.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (d.comments.isEmpty()) Text("Még nincs megjegyzés.", fontSize = 13.sp, color = Pal.muted)
                d.comments.forEach { c ->
                    Column(Modifier.fillMaxWidth().border(1.dp, Pal.border, RoundedCornerShape(10.dp)).padding(8.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        if (c.quote.isNotBlank()) Text("„${c.quote}”", fontSize = 12.sp, fontStyle = FontStyle.Italic, color = Pal.muted)
                        Text(c.text, fontSize = 13.5.sp, color = if (c.resolved) Pal.muted else Pal.text)
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (c.resolved) Tag("Megoldva")
                            PillButton(if (c.resolved) "Újra nyitás" else "Kész", { onToggle(c) })
                            PillButton("Törlés", { onDelete(c) })
                        }
                    }
                }
                DividerLine()
                Text("Új megjegyzés", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.muted)
                Field("Idézett részlet (nem kötelező)", quote, { quote = it.take(300) })
                Field("Megjegyzés", text, { text = it.take(2000) })
                PillButton("Hozzáadás", {
                    if (text.isNotBlank()) { onAdd(quote.trim(), text.trim()); quote = ""; text = "" }
                }, selected = true, enabled = text.isNotBlank())
            }
        },
        confirmButton = { PillButton("Bezárás", onDismiss) }
    )
}

@Composable
private fun TrackChangesDialog(d: DocModel, onAccept: (StudioDocs.TrackedChange?) -> Unit, onReject: (StudioDocs.TrackedChange?) -> Unit, onDismiss: () -> Unit) {
    AlertDialog(onDismissRequest = onDismiss, containerColor = Pal.surface,
        title = { Text("Változások követése", fontWeight = FontWeight.SemiBold, color = Pal.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (d.trackChanges) "Bekapcsolva: az új beszúrások listába kerülnek." else "Kikapcsolva", fontSize = 12.sp, color = Pal.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PillButton(if (d.trackChanges) "Kikapcsolás" else "Bekapcsolás", { StudioDocs.setDocFeatures(d.id, trackChanges = !d.trackChanges) }, selected = d.trackChanges)
                    PillButton("Mind elfogad", { onAccept(null) }, enabled = d.tracked.isNotEmpty())
                    PillButton("Mind elutasít", { onReject(null) }, enabled = d.tracked.isNotEmpty())
                }
                if (d.tracked.isEmpty()) Text("Nincs függő változás.", fontSize = 13.sp, color = Pal.muted)
                d.tracked.forEach { c ->
                    Column(Modifier.fillMaxWidth().border(1.dp, Pal.border, RoundedCornerShape(10.dp)).padding(8.dp)) {
                        Text("+ ${c.text}", color = Pal.text, fontSize = 13.sp)
                        Text("${c.author.ifBlank { "Ismeretlen" }} · ${if (c.at > 0) fmtDateTime(c.at) else ""}", color = Pal.muted, fontSize = 11.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { PillButton("Elfogad", { onAccept(c) }); PillButton("Elutasít", { onReject(c) }) }
                    }
                }
            }
        }, confirmButton = { PillButton("Bezárás", onDismiss) })
}

/* ------------------------------ 0.6.0: TreeSlides dia effektjei ------------------------------ */
@Composable
private fun SlideFxDialog(d: DeckModel, slide: SlideModel?, index: Int, onSave: (String, String, String, Boolean) -> Unit, onDismiss: () -> Unit) {
    var tr by remember(index, d.updatedAt) { mutableStateOf(slide?.transition ?: "none") }
    var an by remember(index, d.updatedAt) { mutableStateOf(slide?.anim ?: "none") }
    var bg by remember(index, d.updatedAt) { mutableStateOf(slide?.bg ?: "") }
    var nums by remember(d.updatedAt) { mutableStateOf(d.showNumbers) }
    val trLabel = mapOf("none" to "Nincs", "fade" to "Halványulás", "slide" to "Csúszás", "zoom" to "Zoom", "flip" to "Fordulás", "push" to "Tolás")
    val anLabel = mapOf("none" to "Nincs", "fade" to "Előbukkan", "up" to "Felcsúszik", "left" to "Becsúszik", "zoom" to "Felnagyul")
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Pal.surface,
        title = { Text("Dia effektjei – ${index + 1}. dia", fontWeight = FontWeight.SemiBold, color = Pal.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Áttűnés (a következő diára lépéskor)", fontSize = 12.5.sp, color = Pal.muted)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    StudioDocs.TRANSITIONS.forEach { t -> PillButton(trLabel[t] ?: t, { tr = t }, selected = tr == t) }
                }
                Text("Belépő animáció (a dia megjelenésekor)", fontSize = 12.5.sp, color = Pal.muted)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    StudioDocs.ANIMS.forEach { a -> PillButton(anLabel[a] ?: a, { an = a }, selected = an == a) }
                }
                Field("A dia saját háttere (pl. #102030, üres = téma háttere)", bg, { bg = it.trim().take(9) })
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton(if (nums) "Diaszámok: be" else "Diaszámok: ki", { nums = !nums }, selected = nums)
                    Text("az egész diasorra", fontSize = 11.5.sp, color = Pal.muted)
                }
            }
        },
        confirmButton = { PillButton("Mentés", { onSave(tr, an, bg.trim(), nums) }, selected = true) },
        dismissButton = { PillButton("Mégse", onDismiss) }
    )
}

/* ------------------------------ helyesírás és elem-beszúrás ------------------------------ */
@Composable
private fun SpellDialog(d: DocModel, onApply: (String, String) -> Unit, onHyphenate: () -> Unit, onDismiss: () -> Unit) {
    val lang = d.spellLang.ifBlank { "hu" }
    val issues = remember(d.html, lang) {
        runCatching {
            val plain = StudioDocs.stripHtml(d.html)
            Spell.spellCheckText(plain, lang).take(40)
        }.getOrDefault(emptyList())
    }
    AlertDialog(onDismissRequest = onDismiss, containerColor = Pal.surface,
        title = { Text("Helyesírás (${if (lang == "en") "angol" else "magyar"})", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = Pal.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (issues.isEmpty()) Text("Nem találtam hibát a szövegben.", fontSize = 13.sp, color = Pal.textSoft)
                else {
                    Text("${issues.size} szó javaslattal – koppints a javításra:", fontSize = 12.sp, color = Pal.muted)
                    issues.forEach { iss ->
                        val sug = iss.suggestions.firstOrNull()
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(iss.word + if (iss.suggestions.isNotEmpty()) " → " + iss.suggestions.take(3).joinToString(", ") else " (nincs javaslat)",
                                fontSize = 13.sp, color = Pal.text, modifier = Modifier.weight(1f))
                            if (sug != null) PillButton("Kijavítás", { onApply(iss.word, sug) })
                        }
                    }
                }
                Spacer(Modifier.height(6.dp))
                PillButton("Elválasztás az egész dokumentumra", { onHyphenate() })
            }
        },
        confirmButton = { PillButton("Bezárás", onDismiss) })
}

@Composable
private fun DocInsertDialog(onInsert: (String) -> Unit, onDismiss: () -> Unit) {
    var mode by remember { mutableStateOf("textbox") }
    var a by remember { mutableStateOf("") }
    var b by remember { mutableStateOf("") }
    var c by remember { mutableStateOf("") }
    AlertDialog(onDismissRequest = onDismiss, containerColor = Pal.surface,
        title = { Text("Elem beszúrása a dokumentumba", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = Pal.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    listOf("textbox" to "Szövegdoboz", "shape" to "Alakzat", "chart" to "Diagram", "smartart" to "SmartArt", "equation" to "Egyenlet", "compare" to "Összehasonlítás").forEach { (m, label) ->
                        PillButton(label, { mode = m }, selected = mode == m)
                    }
                }
                when (mode) {
                    "textbox" -> { Field("A szövegdoboz tartalma", a, { a = it }); Field("Háttérszín (pl. #fff3c4, üres = nincs)", b, { b = it }) }
                    "shape" -> { Field("Alakzat: rect, round, ellipse, triangle, arrow", a, { a = it }); Field("Szín (pl. #57C98A)", b, { b = it }) }
                    "chart" -> { Field("Diagram címe", a, { a = it }); Field("Címkék vesszővel (pl. Q1, Q2, Q3)", b, { b = it }); Field("Értékek vesszővel (pl. 12, 18, 9)", c, { c = it }) }
                    "smartart" -> { Field("Lépések vesszővel (pl. Terv, Építés, Teszt)", a, { a = it }) }
                    "equation" -> { Field("Egyenlet (pl. E = mc^2, a^2 + b^2 = c^2)", a, { a = it }) }
                    "compare" -> { MultiField("A változat szövege", a, { a = it }, minLines = 2); MultiField("B változat szövege", b, { b = it }, minLines = 2) }
                }
            }
        },
        confirmButton = { PillButton("Beszúrás", {
            val snippet = runCatching {
                when (mode) {
                    "textbox" -> DocsExtra.textboxHtml(a.ifBlank { "Szövegdoboz" }, true, b.trim(), 520)
                    "shape" -> DocsExtra.shapeHtml(a.ifBlank { "round" }, b.ifBlank { "#57C98A" }, 120)
                    "chart" -> DocsExtra.chartHtml(a, b.split(",").map { it.trim() }.filter { it.isNotEmpty() }, c.split(",").mapNotNull { it.trim().toDoubleOrNull() }, "bar", 520, 300)
                    "smartart" -> DocsExtra.smartArtHtml(a.split(",").map { it.trim() }.filter { it.isNotEmpty() }, "chevron")
                    "equation" -> DocsExtra.equationHtml(a.ifBlank { "E = mc^2" })
                    "compare" -> DocsExtra.compareHtml("<p>$a</p>", "<p>$b</p>")
                    else -> ""
                }
            }.getOrDefault("")
            if (snippet.isNotBlank()) { onInsert(snippet); onDismiss() }
        }, selected = true) },
        dismissButton = { PillButton("Mégse", onDismiss) })
}
