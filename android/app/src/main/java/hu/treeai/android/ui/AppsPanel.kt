package hu.treeai.android.ui

import android.graphics.Color as AndroidColor
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.apps.Apps
import hu.treeai.android.apps.IosFree
import hu.treeai.android.apps.TreeApp
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.data.Db
import hu.treeai.android.pages.PhonePub
import hu.treeai.android.pages.PhonePubItem
import hu.treeai.android.pages.Publish
import hu.treeai.android.remote.FirestoreClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Az éppen megnyitott előnézet: vagy a telefonon lévő HTML, vagy egy közzétett cím. */
private data class AppPreview(val title: String, val html: String? = null, val url: String = "")

/**
 * TreeApps – app-stúdió (1.0.15).
 *
 * A telefon ugyanazt a 6 sablont, 10 ötletet és HTML5 motort használja, mint a laptopos TreeAI
 * (assets/apps-preview.html): a leírásból vagy sablonból néhány koppintással kész, azonnal
 * használható app lesz, ami előnézetben kipróbálható, közzétehető a treeai-app.web.app/pages/
 * címen, és megosztható. A natív Android APK / Windows .exe / iOS (Expo) build a laptopon
 * készül a TreeApps stúdióval – a telefon a webes változatot építi.
 */
@Composable
fun AppsPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val syncCode = Db.settings.value.syncCode

    var loading by remember { mutableStateOf(false) }
    var apps by remember { mutableStateOf<List<TreeApp>>(emptyList()) }
    var error by remember { mutableStateOf("") }
    var loadedAt by remember { mutableStateOf(0L) }
    var query by remember { mutableStateOf("") }

    var prompt by remember { mutableStateOf("") }
    var template by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var emoji by remember { mutableStateOf("") }

    var msg by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var busyId by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf<PhonePubItem?>(null) }
    var installApp by remember { mutableStateOf<TreeApp?>(null) }
    var installItem by remember { mutableStateOf<PhonePubItem?>(null) }
    var preview by remember { mutableStateOf<AppPreview?>(null) }

    fun load() {
        if (loading) return
        loading = true
        error = ""
        scope.launch {
            val r = withContext(Dispatchers.IO) {
                runCatching { Apps.list(FirestoreClient(), syncCode) }
            }
            loading = false
            r.onSuccess { apps = it; loadedAt = System.currentTimeMillis() }
            r.onFailure { error = it.message ?: "Ismeretlen hiba" }
        }
    }

    LaunchedEffect(Unit) {
        PhonePub.all()
        if (loadedAt == 0L) load()
    }

    val curPreview = preview
    if (curPreview != null) {
        WebPreviewDialog(
            curPreview.title.ifBlank { "TreeApp" },
            url = curPreview.url.takeIf { it.isNotBlank() && curPreview.html.isNullOrBlank() },
            html = curPreview.html,
            onClose = { preview = null },
            trailing = {
                if (curPreview.url.isNotBlank()) {
                    PillButton("Böngészőben", { openUrl(ctx, curPreview.url) })
                }
            }
        )
        return
    }

    val mine = PhonePub.items.filter { it.kind == Apps.KIND }.sortedByDescending { it.updatedAt }

    fun openLocal(item: PhonePubItem) {
        scope.launch {
            val html = withContext(Dispatchers.IO) { runCatching { PhonePub.readItemHtml(item) }.getOrNull() }
            if (html.isNullOrBlank()) {
                toast(ctx, "A helyi HTML nem található ehhez: ${item.title}")
            } else {
                preview = AppPreview(item.title, html = html, url = item.url)
            }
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

    fun createLocal() {
        if (busyId.isNotBlank()) return
        val desc = prompt.trim()
        val spec = Apps.specFromPrompt(desc, template, title.trim(), emoji.trim())
        var id = Apps.newAppId(spec.name)
        var tries = 0
        while (PhonePub.byId(id) != null && tries < 8) {
            id = Apps.newAppId(spec.name)
            tries++
        }
        val html = runCatching { Apps.previewHtml(spec, window = true, id = id) }.getOrElse {
            err = "Nem sikerült legyártani az appot: ${it.message}"
            return
        }
        val item = PhonePubItem(
            id = id, kind = Apps.KIND, title = spec.name, description = spec.tagline,
            emoji = spec.emoji, accent = spec.accent, screens = spec.screens.size,
            size = Publish.byteSize(html), updatedAt = System.currentTimeMillis()
        )
        busyId = id; msg = ""; err = ""
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                runCatching {
                    val path = PhonePub.saveHtml(id, html)
                    val full = item.copy(sourcePath = path)
                    PhonePub.save(full)
                    full
                }
            }
            busyId = ""
            saved.onSuccess { full ->
                msg = "Elkészült: ${full.emoji} ${full.title} (${full.screens} képernyő). Próbáld ki, és tedd közzé!"
                preview = AppPreview(full.title, html = html)
            }
            saved.onFailure { err = "A mentés nem sikerült: ${it.message}" }
        }
    }

    fun chatPrompt(): String {
        val desc = prompt.trim().ifBlank { template.takeIf { it.isNotBlank() }?.let { Apps.templateOf(it)?.desc }.orEmpty() }
        val name = title.trim().ifBlank { template.takeIf { it.isNotBlank() }?.let { Apps.templateOf(it)?.title }.orEmpty() }
        val head = if (name.isNotBlank()) "Készíts egy „$name” nevű appot a TreeApps stúdióval" else "Készíts egy appot a TreeApps stúdióval"
        return "$head: $desc " +
            "A laptopos TreeAI építse meg a munkamappájában natív Android (Kotlin/Compose), Windows (.exe, Electron) és iOS (Expo) változatban is, " +
            "nézze meg élő előnézetben, tegye közzé, és utána küldd el a linket."
    }

    PanelScaffold("TreeApps", trailing = {
        PillButton("Frissítés", { load() }, enabled = !loading)
    }) {
        Text(
            "A TreeApps stúdióval a telefonon is készíthetsz appot: írd le, mit szeretnél, vagy válassz egy sablont, és a TreeAI " +
                "néhány koppintással legyártja a működő HTML5 appot (számláló, pipálható lista, jegyzet, időzítő – a gombok és a mentés valóban működnek). " +
                "Azonnal kipróbálhatod előnézetben, közzéteheted a treeai-app.web.app/pages/ címen, és megoszthatod. " +
                "A natív Android APK, a Windows .exe és az iOS build a laptopon készül (a chatben kérd: „Készíts egy appot…”).",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
        )

        // „Új létrehozás”: leírás + sablon + ötletek → app a telefonon.
        SectionCard {
            Text("Új létrehozás", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                "Írd le, milyen appot szeretnél, vagy koppints egy sablonra. A létrehozás a telefonon történik, azonnal használható webes app lesz belőle – " +
                    "ha natív Android/Windows/iOS változatot is szeretnél, a „Prompt a chatbe” gombbal a laptop TreeAI-jához küldheted.",
                fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
            )
            Spacer(Modifier.height(8.dp))
            MultiField(
                "Mit építsen?", prompt, { prompt = it }, minLines = 2,
                placeholder = "pl. Szokáskövető: vízivás számláló, lépésszám és heti teendőlista"
            )
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Field("Név (nem kötelező)", title, { title = it }, modifier = Modifier.weight(1f), placeholder = "pl. Víznapló")
                Field("Emoji", emoji, { emoji = it }, modifier = Modifier.width(96.dp), placeholder = "💧")
            }
            Spacer(Modifier.height(8.dp))
            Text("Sablonok – koppints, és onnan indul:", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.height(2.dp))
            Apps.TEMPLATES.chunked(3).forEach { row ->
                Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    row.forEach { tpl ->
                        PillButton(
                            "${tpl.emoji} ${tpl.title}",
                            {
                                template = if (template == tpl.id) "" else tpl.id
                                if (template.isNotBlank()) { err = ""; msg = "" }
                            },
                            selected = template == tpl.id
                        )
                    }
                }
            }
            val chosen = template.takeIf { it.isNotBlank() }?.let { Apps.templateOf(it) }
            if (chosen != null) {
                Text(
                    "${chosen.emoji} ${chosen.title}: ${chosen.desc} · ${chosen.spec.screens.size} képernyő (" +
                        chosen.spec.screens.joinToString(", ") { it.title } + ")",
                    fontSize = 11.5.sp, color = Pal.textSoft, lineHeight = 16.sp, modifier = Modifier.padding(top = 6.dp)
                )
            }
            Spacer(Modifier.height(10.dp))
            Text("Ötletek – koppints, és bekerül a mezőbe:", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.height(2.dp))
            Apps.IDEAS.forEach { idea ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable {
                        prompt = idea.prompt; title = idea.title; emoji = idea.emoji; template = ""; err = ""; msg = ""
                    }.padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(idea.emoji + "  ", fontSize = 15.sp)
                    Column(Modifier.weight(1f)) {
                        Text(idea.title, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
                        Text(idea.prompt, fontSize = 11.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 15.sp)
                    }
                    Text("→", fontSize = 14.sp, color = Pal.accentStrong, modifier = Modifier.padding(start = 6.dp))
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                PrimaryButton(
                    if (busyId.isNotBlank()) "Készül…" else "Létrehozás a telefonon",
                    { createLocal() },
                    enabled = busyId.isBlank() && (prompt.isNotBlank() || template.isNotBlank())
                )
            }
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton("Prompt a chatbe", {
                    UiState.composer = chatPrompt()
                    UiState.closePanel()
                }, selected = true, enabled = prompt.isNotBlank() || template.isNotBlank())
                PillButton("Vágólapra", {
                    copyText(ctx, "TreeApps prompt", chatPrompt())
                }, enabled = prompt.isNotBlank() || template.isNotBlank())
                if (prompt.isNotBlank() || title.isNotBlank() || emoji.isNotBlank() || template.isNotBlank()) {
                    PillButton("Mezők törlése", {
                        prompt = ""; title = ""; emoji = ""; template = ""; msg = ""; err = ""
                    })
                }
            }
            if (msg.isNotBlank()) {
                Text(msg, fontSize = 12.5.sp, color = Pal.accentStrong, lineHeight = 17.sp, modifier = Modifier.padding(top = 8.dp))
            }
            if (err.isNotBlank()) {
                Text(err, fontSize = 12.5.sp, color = Pal.danger, lineHeight = 17.sp, modifier = Modifier.padding(top = 8.dp))
            }
        }

        // iOS – ingyenes utak (1.0.17): a telefonon is elmagyarázva, koppintható linkekkel.
        IosFreeCard(ctx)

        // Saját appok a telefonon (PhonePub, kind = "app").
        if (mine.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text("Saját appok a telefonon", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                "A telefonon készült appok. Nyisd meg előnézetben, tedd közzé, vond vissza, oszd meg vagy töröld – a közzétett link ugyanaz a treeai-app.web.app/pages/ cím, mint a laptopon.",
                fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp
            )
            mine.forEach { item ->
                val working = busyId == item.id
                val accent = appAccent(item.accent)
                SectionCard(padding = 10.dp) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier.width(4.dp).height(38.dp).clip(RoundedCornerShape(2.dp)).background(accent)
                        )
                        Spacer(Modifier.width(8.dp))
                        Box(
                            Modifier.width(34.dp).height(34.dp).clip(RoundedCornerShape(10.dp)).background(accent.copy(alpha = 0.16f)),
                            contentAlignment = Alignment.Center
                        ) { Text(item.emoji.ifBlank { "📱" }, fontSize = 18.sp) }
                        Spacer(Modifier.width(8.dp))
                        Column(Modifier.weight(1f)) {
                            Text(item.title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            if (item.description.isNotBlank()) {
                                Text(item.description, fontSize = 12.sp, color = Pal.textSoft, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 16.sp)
                            }
                        }
                        if (item.published) Tag("v${item.version}", color = accent.copy(alpha = 0.18f), textColor = accent) else Tag("piszkozat", Pal.surface2, Pal.muted)
                    }
                    val info = buildList {
                        if (item.screens > 0) add("${item.screens} képernyő")
                        if (item.size > 0) add(fmtBytes(item.size))
                        if (item.updatedAt > 0) add("frissítve " + fmtRelative(item.updatedAt))
                    }
                    if (info.isNotEmpty()) Text(info.joinToString(" · "), fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
                    if (item.published && item.url.isNotBlank()) {
                        Text(item.url.removePrefix("https://"), fontSize = 12.sp, color = Pal.accentStrong, modifier = Modifier.padding(top = 2.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Spacer(Modifier.height(6.dp))
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        PillButton("Megnyitás", { openLocal(item) }, selected = true, enabled = !working)
                        if (item.published) {
                            PillButton(if (working) "…" else "Újraközzététel", {
                                runItem(item) {
                                    val content = PhonePub.readItemHtml(item)
                                        ?: throw IllegalStateException("A helyi HTML nem található ehhez: ${item.title}. Hozd létre újra az appot.")
                                    val out = PhonePub.publishNow(item, content, syncCode)
                                    msg = "Újraközzétéve (v${out.version}): ${out.url}"
                                }
                            }, enabled = !working && busyId.isBlank())
                            PillButton(if (working) "…" else "Visszavonás", {
                                runItem(item) {
                                    val out = PhonePub.unpublishNow(item, syncCode)
                                    msg = "Visszavonva: ${out.title}"
                                }
                            }, enabled = !working && busyId.isBlank())
                        } else {
                            PillButton(if (working) "Közzététel…" else "Közzététel", {
                                runItem(item) {
                                    val content = PhonePub.readItemHtml(item)
                                        ?: throw IllegalStateException("A helyi HTML nem található ehhez: ${item.title}. Hozd létre újra az appot.")
                                    val out = PhonePub.publishNow(item, content, syncCode)
                                    msg = "Közzétéve (v${out.version}, ${out.chunks} darab): ${out.url}"
                                }
                            }, selected = true, enabled = !working && busyId.isBlank())
                        }
                        if (item.published && item.url.isNotBlank()) {
                            PillButton("Link másolása", { copyText(ctx, "TreeApp link", item.url) })
                            PillButton("Megosztás", { shareText(ctx, shareItem(item), "TreeApp megosztása") })
                            PillButton("Telepítés", { installItem = item })
                        }
                        PillButton("Törlés", { confirm = item }, enabled = !working && busyId.isBlank())
                    }
                }
            }
        }

        // Közzétett TreeApps (Firestore, kind = "app").
        Spacer(Modifier.height(4.dp))
        when {
            loading && loadedAt == 0L && error.isBlank() -> {
                Text("TreeAppok betöltése…", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
            }
            error.isNotBlank() -> {
                SectionCard {
                    Text("Nem sikerült betölteni a TreeAppokat", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.danger)
                    Text(error, fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp), lineHeight = 17.sp)
                    Text("Ellenőrizd az internetkapcsolatot, majd koppints a Frissítés gombra.", fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
                }
            }
            apps.isEmpty() -> {
                EmptyState(
                    "📱", "Még nincs közzétett TreeApp",
                    "Hozz létre egyet fent a telefonon, vagy a laptopon a TreeApps stúdióval (a chatben: „Készíts egy appot…”), és tedd közzé – itt azonnal megjelenik."
                )
            }
            else -> {
                Text("Közzétett TreeApps", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                if (apps.size > 3) {
                    Field("Keresés", query, { query = it }, placeholder = "Név vagy leírás…")
                }
                val q = query.trim().lowercase()
                val shown = if (q.isBlank()) apps else apps.filter {
                    it.name.lowercase().contains(q) || it.description.lowercase().contains(q) || it.appId.lowercase().contains(q)
                }
                Text(Apps.countLine(apps, syncCode), fontSize = 12.sp, color = Pal.muted)
                if (shown.isEmpty()) {
                    EmptyState("🔎", "Nincs találat", "Próbálj más szót: „lista”, „jegyzet”, „időzítő”…")
                }
                shown.forEach { app ->
                    AppCard(
                        app = app,
                        onOpen = { preview = AppPreview(app.name, url = app.url) },
                        onBrowser = { openUrl(ctx, app.url) },
                        onCopy = { copyText(ctx, "TreeApp link", app.url) },
                        onShare = { shareText(ctx, Apps.shareText(app), "TreeApp megosztása") },
                        onInstall = { installApp = app }
                    )
                }
            }
        }
    }

    val del = confirm
    if (del != null) {
        ConfirmDialog(
            title = "Törlés",
            text = if (del.published) "A(z) „${del.title}” törlődik a telefonról és a netről is (a link megszűnik). Biztos?" else "A(z) „${del.title}” piszkozat törlődik a telefonról. Biztos?",
            onConfirm = {
                confirm = null
                runItem(del) {
                    PhonePub.deleteNow(del)
                    msg = "Törölve: ${del.title}"
                }
            },
            onDismiss = { confirm = null }
        )
    }

    val inst = installApp
    if (inst != null) {
        ConfirmDialog(
            title = "Telepítés a telefonra",
            text = "A(z) „${inst.name}” webes app. Nyisd meg a böngészőben, majd a menüből válaszd a „Hozzáadás a kezdőképernyőhöz” pontot – onnantól saját ikonnal, teljes képernyőn indul, mint egy rendes app. Natív Android APK, Windows .exe és iOS build a laptop TreeAI-jával készül.",
            confirmLabel = "Megnyitom",
            onConfirm = { installApp = null; openUrl(ctx, inst.url) },
            onDismiss = { installApp = null }
        )
    }
    val instItem = installItem
    if (instItem != null) {
        ConfirmDialog(
            title = "Telepítés a telefonra",
            text = "A(z) „${instItem.title}” webes app. Nyisd meg a böngészőben, majd a menüből válaszd a „Hozzáadás a kezdőképernyőhöz” pontot – onnantól saját ikonnal, teljes képernyőn indul, mint egy rendes app.",
            confirmLabel = "Megnyitom",
            onConfirm = { installItem = null; openUrl(ctx, instItem.url) },
            onDismiss = { installItem = null }
        )
    }
}

/** iOS – ingyenes utak kártya (1.0.17): magyarázat és koppintható linkek, fizetős rész csak jelzés. */
@Composable
private fun IosFreeCard(ctx: android.content.Context) {
    SectionCard {
        Text(IosFree.TITLE, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
        Text(
            IosFree.INTRO,
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp)
        )
        IosFree.links.forEach { link ->
            Row(
                Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(10.dp)).clickable { openUrl(ctx, link.url) },
                verticalAlignment = Alignment.Top
            ) {
                Column(Modifier.weight(1f)) {
                    Text(link.label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
                    Text(link.note, fontSize = 11.5.sp, color = Pal.textSoft, lineHeight = 16.sp)
                    Text(link.url.removePrefix("https://"), fontSize = 11.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Text("↗", fontSize = 14.sp, color = Pal.accentStrong, modifier = Modifier.padding(start = 6.dp, top = 1.dp))
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(IosFree.PAID_NOTE, fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp)
        Spacer(Modifier.height(4.dp))
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            IosFree.links.forEach { link ->
                PillButton(link.label, { openUrl(ctx, link.url) })
            }
            PillButton("Apple Developer Program", { openUrl(ctx, IosFree.APPLE_DEV_URL) })
        }
    }
}

/** Egy közzétett TreeApp kártyája a listában. */
@Composable
private fun AppCard(
    app: TreeApp,
    onOpen: () -> Unit,
    onBrowser: () -> Unit,
    onCopy: () -> Unit,
    onShare: () -> Unit,
    onInstall: () -> Unit
) {
    val accent = appAccent(app.accent)
    SectionCard(padding = 10.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(4.dp).height(42.dp).clip(RoundedCornerShape(2.dp)).background(accent))
            Spacer(Modifier.width(8.dp))
            Box(
                Modifier.width(38.dp).height(38.dp).clip(RoundedCornerShape(10.dp)).background(accent.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center
            ) { Text(app.emoji, fontSize = 20.sp) }
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(app.name, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (app.description.isNotBlank()) {
                    Text(app.description, fontSize = 12.sp, color = Pal.textSoft, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 16.sp)
                }
            }
            if (app.mine && app.version > 0) Tag("v${app.version}", color = accent.copy(alpha = 0.18f), textColor = accent)
            else if (app.version > 0) Tag("v${app.version}", color = Pal.surface2, textColor = Pal.textSoft)
        }
        val meta = Apps.metaLine(app)
        if (meta.isNotBlank()) Text(meta, fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
        Text(app.url.removePrefix("https://"), fontSize = 12.sp, color = Pal.accentStrong, modifier = Modifier.padding(top = 2.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(6.dp))
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("Megnyitás", onOpen, selected = true)
            PillButton("Böngészőben", onBrowser)
            PillButton("Link másolása", onCopy)
            PillButton("Megosztás", onShare)
            PillButton("Telepítés", onInstall)
        }
    }
}

/** A kártya színcsíkja / emoji-háttere: a TreeApp saját színe, érvénytelen értéknél az alap. */
internal fun appAccent(hex: String, fallback: Color = Pal.accent): Color = runCatching {
    if (Regex("^#[0-9a-fA-F]{6}$").matches(hex.trim())) Color(AndroidColor.parseColor(hex.trim())) else fallback
}.getOrDefault(fallback)

private fun shareItem(item: PhonePubItem): String =
    if (item.description.isNotBlank()) "${item.emoji.ifBlank { "📱" }} ${item.title}\n${item.description}\n${item.url}" else "${item.emoji.ifBlank { "📱" }} ${item.title}\n${item.url}"
