package hu.treeai.android.ui

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.data.Db
import hu.treeai.android.pages.PhonePub
import hu.treeai.android.pages.PhonePubItem
import hu.treeai.android.pages.Publish
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Telefonos közzététel (1.0.15): egy kész HTML fájl (weboldal vagy játék) kiválasztása,
 * címe/leírása, majd közzététele a treeai-app.web.app/pages/ címen – ugyanabba a Firestore
 * gyűjteménybe, ugyanabban a formátumban, ahogy a laptopos TreeAI teszi.
 *
 * A HTML a telefonon is megmarad (filesDir/publish/<id>.html), így később újraközölhető,
 * visszavonható, törölhető. A lista alján a telefonról közzétett dolgok látszanak.
 */
@Composable
fun PhonePublishCard(kind: String, onChanged: () -> Unit = {}) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val syncCode = Db.settings.value.syncCode
    val isGame = kind == "game"

    var title by remember(kind) { mutableStateOf("") }
    var desc by remember(kind) { mutableStateOf("") }
    var html by remember(kind) { mutableStateOf("") }
    var fileName by remember(kind) { mutableStateOf("") }
    var genre by remember(kind) { mutableStateOf("") }
    var mode by remember(kind) { mutableStateOf("2d") }
    var emoji by remember(kind) { mutableStateOf("") }
    var accent by remember(kind) { mutableStateOf("") }
    var accent2 by remember(kind) { mutableStateOf("") }
    var busy by remember(kind) { mutableStateOf(false) }
    var msg by remember(kind) { mutableStateOf("") }
    var err by remember(kind) { mutableStateOf("") }
    var lastUrl by remember(kind) { mutableStateOf("") }
    var busyId by remember(kind) { mutableStateOf("") }
    var confirm by remember(kind) { mutableStateOf<PhonePubItem?>(null) }
    var previewing by remember(kind) { mutableStateOf(false) }

    LaunchedEffect(Unit) { PhonePub.all() }
    val mine = PhonePub.items.filter { it.kind == kind }.sortedByDescending { it.updatedAt }

    fun pickFile() {
        Picker.onPicked = { _, file ->
            scope.launch {
                val r = withContext(Dispatchers.IO) { runCatching { file.readText() } }
                r.onSuccess { text ->
                    when {
                        text.isBlank() -> err = "A fájl üres."
                        !Publish.looksLikeHtml(text) ->
                            err = "Ez a fájl nem HTML oldal (nincs benne <html>, <body>, <script> vagy hasonló tag). Válassz egy .html fájlt."
                        Publish.byteSize(text) > Publish.MAX_BYTES ->
                            err = "Túl nagy fájl (${fmtBytes(Publish.byteSize(text))}). Legfeljebb 9 MB-os HTML tölthető fel a telefonról."
                        else -> {
                            html = text
                            fileName = file.name
                            err = ""
                            msg = ""
                            if (title.isBlank()) {
                                title = file.nameWithoutExtension.replace('-', ' ').replace('_', ' ').trim()
                                    .replaceFirstChar { it.uppercase() }.take(60)
                            }
                        }
                    }
                }
                r.onFailure { err = "A fájl nem olvasható: ${it.message}" }
            }
        }
        AppHost.pickFile?.invoke("pub_$kind") ?: toast(ctx, "A fájlválasztó most nem érhető el.")
    }

    fun newId(base: String): String {
        var id = Publish.newId(base.ifBlank { kind }, kotlin.random.Random.Default)
        var tries = 0
        while (PhonePub.byId(id) != null && tries < 8) {
            id = Publish.newId(base.ifBlank { kind }, kotlin.random.Random.Default)
            tries++
        }
        return id
    }

    fun publishForm() {
        if (busy) return
        val content = html
        val t = title.trim()
        when {
            content.isBlank() -> { err = "Előbb válassz egy HTML fájlt."; return }
            t.isBlank() -> { err = "Adj nevet az oldalnak (Cím)."; return }
        }
        val id = newId(t)
        val item = PhonePubItem(
            id = id, kind = kind, title = t.take(Publish.MAX_TITLE), description = desc.trim().take(Publish.MAX_DESC),
            emoji = emoji.trim(), accent = accent.trim(), accent2 = accent2.trim(),
            genre = if (isGame) genre.trim().ifBlank { "Játék" } else "",
            mode = if (isGame) (if (mode == "3d") "3d" else "2d") else "",
            size = Publish.byteSize(content), updatedAt = System.currentTimeMillis()
        )
        busy = true; err = ""; msg = ""; lastUrl = ""
        scope.launch {
            // 1) helyi mentés (a fájl és a nyilvántartás) – hiba esetén is megmarad, újrapróbálható
            val saved = withContext(Dispatchers.IO) {
                runCatching {
                    val path = PhonePub.saveHtml(id, content)
                    val full = item.copy(sourcePath = path)
                    PhonePub.save(full)
                    full
                }
            }
            val local = saved.getOrNull()
            if (local == null) {
                busy = false
                err = "A helyi mentés nem sikerült: ${saved.exceptionOrNull()?.message}"
                return@launch
            }
            val r = runCatching { PhonePub.publishNow(local, content, syncCode) }
            busy = false
            r.onSuccess { out ->
                msg = "Közzétéve (v${out.version}, ${out.chunks} darab): ${out.url}"
                lastUrl = out.url
                onChanged()
            }
            r.onFailure { err = Publish.friendlyError(it) }
        }
    }

    fun runItem(item: PhonePubItem, block: suspend () -> Unit) {
        if (busyId.isNotBlank()) return
        busyId = item.id; msg = ""; err = ""
        scope.launch {
            val r = runCatching { block() }
            busyId = ""
            r.onFailure { err = Publish.friendlyError(it) }
        }
    }

    SectionCard {
        Text(
            if (isGame) "Játék közzététele a telefonról" else "Oldal közzététele a telefonról",
            fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text
        )
        Text(
            (if (isGame) "Van egy kész, egyfájlos HTML játékod (a laptopon készült, vagy letöltötted)? Válaszd ki, töltsd ki a nevét, és tedd közzé – "
            else "Van egy kész, egyfájlos HTML oldalad (a laptopon készült, vagy letöltötted)? Válaszd ki, töltsd ki a nevét, és tedd közzé – ") +
                "a link azonnal működik a treeai-app.web.app/pages/ címen, és a laptop TreeAI listájában is megjelenik.",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
        )
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton(if (html.isBlank()) "HTML fájl választása" else "Másik HTML választása", { pickFile() }, selected = html.isBlank())
            if (html.isNotBlank()) PillButton("Előnézet", { previewing = true })
        }
        if (fileName.isNotBlank()) {
            Text(
                "Kiválasztva: $fileName · ${fmtBytes(Publish.byteSize(html))}",
                fontSize = 12.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 6.dp),
                maxLines = 2, overflow = TextOverflow.Ellipsis
            )
        }
        Spacer(Modifier.height(8.dp))
        Field("Cím", title, { title = it }, placeholder = if (isGame) "pl. Neon kígyó" else "pl. Kertinapló")
        Spacer(Modifier.height(6.dp))
        MultiField("Leírás (nem kötelező)", desc, { desc = it }, minLines = 2, placeholder = "Pár szó arról, mi ez")
        if (isGame) {
            Spacer(Modifier.height(6.dp))
            Field("Műfaj", genre, { genre = it }, placeholder = "pl. Ügyességi")
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Típus:", fontSize = 12.5.sp, color = Pal.muted)
                PillButton("2D · HTML5", { mode = "2d" }, selected = mode == "2d")
                PillButton("3D · Three.js", { mode = "3d" }, selected = mode == "3d")
            }
            Spacer(Modifier.height(6.dp))
            Field("Emoji", emoji, { emoji = it }, placeholder = if (mode == "3d") "🧊" else "🎮")
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Field("Szín", accent, { accent = it }, modifier = Modifier.weight(1f), placeholder = "#0b1d4d")
                Field("Második szín", accent2, { accent2 = it }, modifier = Modifier.weight(1f), placeholder = "#7ff0ff")
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton(if (busy) "Közzététel…" else "Közzététel", { publishForm() }, enabled = !busy && html.isNotBlank() && title.isNotBlank())
            if (html.isNotBlank() && !busy) PillButton("Mezők törlése", {
                html = ""; fileName = ""; title = ""; desc = ""; genre = ""; emoji = ""; accent = ""; accent2 = ""; msg = ""; err = ""; lastUrl = ""
            })
        }
        if (msg.isNotBlank()) {
            Text(msg, fontSize = 12.5.sp, color = Pal.accentStrong, lineHeight = 17.sp, modifier = Modifier.padding(top = 8.dp))
        }
        if (lastUrl.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton("Megnyitás", { openUrl(ctx, lastUrl) }, selected = true)
                PillButton("Link másolása", { copyText(ctx, "TreeAI link", lastUrl) })
                PillButton("Megosztás", { shareText(ctx, "$title\n$lastUrl", "Megosztás") })
            }
        }
        if (err.isNotBlank()) {
            Text(err, fontSize = 12.5.sp, color = Pal.danger, lineHeight = 17.sp, modifier = Modifier.padding(top = 8.dp))
        }
    }

    if (mine.isNotEmpty()) {
        Spacer(Modifier.height(4.dp))
        Text("Saját közzétételek a telefonról", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
        mine.forEach { item ->
            SectionCard(padding = 10.dp) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (item.emoji.isNotBlank()) Text(item.emoji + " ", fontSize = 16.sp)
                    Text(
                        item.title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)
                    )
                    if (item.published) Tag("v${item.version}") else Tag("piszkozat", Pal.surface2, Pal.muted)
                }
                if (item.description.isNotBlank()) {
                    Text(item.description, fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
                }
                Text(item.statusLine(), fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                if (item.published && item.url.isNotBlank()) {
                    Text(
                        item.url.removePrefix("https://"), fontSize = 12.sp, color = Pal.accentStrong,
                        modifier = Modifier.padding(top = 2.dp), maxLines = 1, overflow = TextOverflow.Ellipsis
                    )
                }
                Spacer(Modifier.height(6.dp))
                val working = busyId == item.id
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (item.published) {
                        PillButton("Megnyitás", { openUrl(ctx, item.url) }, selected = true)
                        PillButton(if (working) "…" else "Újraközzététel", {
                            runItem(item) {
                                val content = PhonePub.readItemHtml(item)
                                if (content.isNullOrBlank()) throw IllegalStateException("A helyi HTML nem található ehhez: ${item.title}. Válaszd ki újra a fájlt a fenti űrlapon.")
                                val out = PhonePub.publishNow(item, content, syncCode)
                                msg = "Újraközzétéve (v${out.version}): ${out.url}"
                                onChanged()
                            }
                        }, enabled = !working && busyId.isBlank())
                        PillButton(if (working) "…" else "Visszavonás", {
                            runItem(item) {
                                val out = PhonePub.unpublishNow(item, syncCode)
                                msg = "Visszavonva: ${out.title}"
                                onChanged()
                            }
                        }, enabled = !working && busyId.isBlank())
                    } else {
                        PillButton(if (working) "Közzététel…" else "Közzététel", {
                            runItem(item) {
                                val content = PhonePub.readItemHtml(item)
                                if (content.isNullOrBlank()) throw IllegalStateException("A helyi HTML nem található ehhez: ${item.title}. Válaszd ki újra a fájlt a fenti űrlapon.")
                                val out = PhonePub.publishNow(item, content, syncCode)
                                msg = "Közzétéve (v${out.version}): ${out.url}"
                                onChanged()
                            }
                        }, selected = true, enabled = !working && busyId.isBlank())
                    }
                }
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (item.published && item.url.isNotBlank()) {
                        PillButton("Link másolása", { copyText(ctx, "TreeAI link", item.url) })
                        PillButton("Megosztás", { shareText(ctx, shareItem(item), "Megosztás") })
                    }
                    PillButton("Törlés", { confirm = item }, enabled = !working && busyId.isBlank())
                }
            }
        }
    }

    if (previewing && html.isNotBlank()) {
        WebPreviewDialog(title.ifBlank { fileName.ifBlank { "Előnézet" } }, html = html, onClose = { previewing = false })
    }

    val del = confirm
    if (del != null) {
        ConfirmDialog(
            title = "Törlés",
            text = if (del.published) "A(z) „${del.title}” törlődik a telefonról és a netről is (a link megszűnik). Biztos?" else "A(z) „${del.title}” piszkozat törlődik a telefonról. Biztos?",
            onConfirm = {
                runItem(del) {
                    PhonePub.deleteNow(del)
                    msg = "Törölve: ${del.title}"
                    onChanged()
                }
            },
            onDismiss = { confirm = null }
        )
    }
}

private fun shareItem(item: PhonePubItem): String =
    if (item.description.isNotBlank()) "${item.title}\n${item.description}\n${item.url}" else "${item.title}\n${item.url}"

/**
 * Teljes képernyős HTML előnézet: vagy egy URL-t tölt be (közzétett oldal / TreeApp),
 * vagy nyers HTML-t (a telefonon készült TreeApp, illetve a kiválasztott HTML fájl).
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebPreviewDialog(title: String, url: String? = null, html: String? = null, onClose: () -> Unit, trailing: @Composable () -> Unit = {}) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(Pal.bg).systemBarsPadding()) {
            TopClose(title, onClose, trailing = { trailing() })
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
                        if (!html.isNullOrBlank()) loadDataWithBaseURL("https://treeai-app.web.app/", html, "text/html", "utf-8", null)
                        else loadUrl(url.orEmpty())
                    }
                }
            )
        }
    }
}
