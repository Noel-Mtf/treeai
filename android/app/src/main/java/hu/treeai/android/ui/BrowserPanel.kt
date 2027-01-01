package hu.treeai.android.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ArrowForward
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.CreditCard
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import hu.treeai.android.account.AccountRules
import hu.treeai.android.account.GoogleAccount
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.data.BrowserBookmark
import hu.treeai.android.data.BrowserDownload
import hu.treeai.android.data.BrowserHistoryEntry
import hu.treeai.android.data.BrowserPassword
import hu.treeai.android.data.BrowserRules
import hu.treeai.android.data.BrowserStore
import hu.treeai.android.data.Db
import hu.treeai.android.sync.CloudBrowser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONTokener
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder

/* ============================================================================
 * TreeAI 1.0.18 – beépített böngésző (a laptopos 0.4.9 párja)
 *
 *  - cím- és keresősáv, vissza / előre / újratöltés / ⋮ menü, nagyítás
 *  - a TreeAI saját oldalai a fülön belül: treeai://history, treeai://password,
 *    treeai://account, treeai://settings, treeai://downloads, treeai://bookmarks
 *  - előzmények mentése (automatikusan), könyvjelzők, letöltések, jelszavak
 *    (a jelszavak titkosítva tárolva; az AI-eszközök soha nem kapják meg őket)
 *  - linkkattintás: beépített / külső böngésző / kérdezzen (Beállításokban állítható)
 *  - a böngésző beállításai (kezdőlap, keresőmotor, sütik, JavaScript, nagyítás…)
 *    és a titkosított böngésző-szinkron (ugyanaz a szinkronkód, mint a laptopon)
 * ========================================================================== */

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun BrowserPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var rev by remember { mutableStateOf(0) }
    val data = remember(rev) { BrowserStore.data }
    val settings = data.settings

    val startUrl = remember {
        /* A LinkChooser / más panelok a panelArg-ban adják át a megnyitandó címet (1.0.18). */
        val arg = UiState.panelArg.trim()
        val saved = if (arg.isNotBlank()) arg else UiState.browserUrl.trim()
        if (saved.isNotBlank()) saved else settings.homepage.ifBlank { "https://www.google.com/" }
    }
    var internalPage by remember { mutableStateOf(BrowserRules.internalPage(startUrl)?.takeIf { it != "home" }) }
    var current by remember { mutableStateOf(if (internalPage == null) startUrl else settings.homepage.ifBlank { "https://www.google.com/" }) }
    var lastWeb by remember { mutableStateOf(if (internalPage == null) startUrl else "") }
    var urlText by remember { mutableStateOf(startUrl) }
    var loading by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf(0) }
    var webRef by remember { mutableStateOf<WebView?>(null) }
    var menuOpen by remember { mutableStateOf(false) }
    var askLink by remember { mutableStateOf<String?>(null) }
    var askRemember by remember { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf(false) }

    fun homeUrl(): String = BrowserStore.data.settings.homepage.ifBlank { "https://www.google.com/" }

    /** Cím vagy keresés feloldása és megnyitása. A `treeai://` oldalak a saját felületet nyitják. */
    fun go(input: String) {
        val s = BrowserStore.data.settings
        val norm = BrowserRules.normalize(input, s.searchEngine, s.homepage.ifBlank { "https://www.google.com/" })
        val pg = BrowserRules.internalPage(norm)
        if (pg != null && pg != "home") {
            internalPage = pg
            urlText = "treeai://$pg"
            UiState.browserUrl = "treeai://$pg"
            return
        }
        internalPage = null
        current = norm
        lastWeb = norm
        urlText = norm
        UiState.browserUrl = norm
    }

    fun openInternal(pg: String) = go("treeai://$pg")

    fun openExternal(url: String) {
        runCatching {
            val i = if (url.startsWith("mailto:", true) || url.startsWith("tel:", true) || url.startsWith("sms:", true) || url.startsWith("intent:", true))
                Intent(Intent.ACTION_VIEW, Uri.parse(url))
            else Intent(Intent.ACTION_VIEW, Uri.parse(url))
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
        }.onFailure { toast(ctx, "Nem sikerült megnyitni: $url") }
    }

    /** Hova nyissuk a linket? A beállítás szerint azonnal, vagy kérdésre. */
    fun handleLink(url: String) {
        if (BrowserRules.isInternal(url)) { go(url); return }
        if (!BrowserRules.isWebUrl(url)) { openExternal(url); return }
        when (BrowserStore.data.settings.linkOpen) {
            "internal" -> go(url)
            "external" -> openExternal(url)
            else -> askLink = url
        }
    }

    fun pageTextToChat() {
        val w = webRef
        if (internalPage != null || w == null) { toast(ctx, "Ez a művelet weboldalon működik."); return }
        w.evaluateJavascript("(function(){try{return document.body?document.body.innerText:''}catch(e){return ''}})()") { raw ->
            val text = runCatching { JSONTokener(raw).nextValue() as? String ?: "" }.getOrDefault("")
            if (text.isBlank()) { toast(ctx, "Ezen az oldalon nincs kiolvasható szöveg."); return@evaluateJavascript }
            UiState.composer = "Az oldal tartalma (${UiState.browserUrl}):\n" + text.take(6000).trim() + "\n\n"
            UiState.closePanel()
            toast(ctx, "A lap szövege a beírómezőbe került")
        }
    }

    // A titkos ablakban egyszer megadott kártya- és szállítási adatokkal kitölti az űrlapot.
    // Fizetést NEM indít, gombot NEM nyom meg: a jóváhagyás a felhasználóé.
    fun fillCheckout() {
        val w = webRef
        if (internalPage != null || w == null) { toast(ctx, "Ez a művelet weboldalon működik."); return }
        val p = hu.treeai.android.shop.ShopProfile.load()
        if (p == null || !p.complete()) {
            toast(ctx, "Előbb add meg egyszer a kártya- és szállítási adatokat a titkos űrlapon.")
            UiState.openPanel("shopProfile")
            return
        }
        val values = hu.treeai.android.shop.Shop.prepareCheckoutValues(p.addressMap(), p.cardMap())
        w.evaluateJavascript(hu.treeai.android.shop.Shop.checkoutFillScript(values)) { raw ->
            val parsed = runCatching {
                var v: Any? = JSONTokener(raw).nextValue()
                if (v is String) v = JSONTokener(v).nextValue()
                v as? org.json.JSONArray
            }.getOrNull()
            if (parsed == null) { toast(ctx, "A kitöltés nem sikerült ezen a lapon."); return@evaluateJavascript }
            val list = (0 until parsed.length()).map { parsed.optString(it) }
            val rep = hu.treeai.android.shop.Shop.summarizeCheckoutReport(list)
            val msg = when {
                rep.filled.isEmpty() && rep.missing.isEmpty() -> "Ezen a lapon nem találtam űrlapmezőket."
                rep.missing.isEmpty() -> "Kitöltve: ${rep.filled.joinToString(", ")}. Ellenőrizd, majd te nyomd meg a fizetést."
                rep.filled.isEmpty() -> "Hiányzó mezők: ${rep.missing.joinToString(", ")}."
                else -> "Kitöltve: ${rep.filled.joinToString(", ")} · hiányzik: ${rep.missing.joinToString(", ")}"
            }
            toast(ctx, msg)
        }
    }

    fun startDownload(url: String, suggested: String, mime: String) {
        val dir = File(ctx.getExternalFilesDir(null) ?: ctx.filesDir, "TreeAI/Downloads").apply { mkdirs() }
        toast(ctx, "Letöltés indul…")
        scope.launch {
            val res = withContext(Dispatchers.IO) { runCatching { downloadTo(url, dir, suggested) } }
            res.onSuccess { f ->
                BrowserStore.addDownload(url, f.name, f.absolutePath, f.length())
                toast(ctx, "Letöltve: ${f.name} (${fmtBytes(f.length())})")
            }.onFailure { toast(ctx, "A letöltés nem sikerült: ${it.message}") }
        }
    }

    DisposableEffect(Unit) {
        BrowserStore.onChange = { rev++ }
        onDispose { BrowserStore.onChange = {} }
    }

    // Jelszó-import CSV-ből (Chrome/Edge, Bitwarden vagy általános formátum).
    DisposableEffect(Unit) {
        Picker.onPicked = { purpose, file ->
            if (purpose == "browserpw") {
                scope.launch {
                    val r = withContext(Dispatchers.IO) {
                        runCatching {
                            val text = file.inputStream().use { it.readBytes().toString(Charsets.UTF_8) }
                            BrowserStore.importPasswordsCsv(text)
                        }
                    }
                    r.onSuccess { (added, updated) ->
                        toast(ctx, if (added == 0 && updated == 0) "A fájlban nem találtam jelszót." else "Importálva: $added új, $updated frissítve.")
                    }.onFailure { toast(ctx, "Az import nem sikerült: ${it.message}") }
                }
            } else Picker.onPicked?.let { /* más cél: nem nyúlunk hozzá */ }
        }
        onDispose { Picker.onPicked = null }
    }

    PanelScaffold("Böngésző", scroll = false, trailing = {
        IconBtn(Icons.Rounded.CreditCard, "Kosár adatainak kitöltése", { fillCheckout() }, tint = Pal.accent)
        IconBtn(Icons.Rounded.ContentCopy, "Lap szövege a chatbe", { pageTextToChat() }, tint = Pal.accent)
    }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(0.dp)) {
            IconBtn(Icons.Rounded.ArrowBack, "Vissza", {
                if (internalPage != null) go(lastWeb.ifBlank { homeUrl() })
                else { val w = webRef; if (w != null && w.canGoBack()) w.goBack() else toast(ctx, "Nincs korábbi oldal.") }
            }, size = 34.dp)
            IconBtn(Icons.Rounded.ArrowForward, "Előre", {
                val w = webRef; if (internalPage == null && w != null && w.canGoForward()) w.goForward() else toast(ctx, "Nincs következő oldal.")
            }, size = 34.dp)
            IconBtn(Icons.Rounded.Refresh, "Újratöltés", {
                if (internalPage != null) rev++ else webRef?.reload()
            }, size = 34.dp)
            OutlinedTextField(
                value = urlText, onValueChange = { urlText = it },
                singleLine = true, shape = RoundedCornerShape(18.dp),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { go(urlText) }),
                textStyle = TextStyle(fontSize = 13.sp, color = Pal.text),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
                modifier = Modifier.weight(1f)
            )
            Box {
                IconBtn(Icons.Rounded.MoreVert, "Menü", { menuOpen = true }, size = 34.dp)
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    val items = listOf(
                        "history" to "Előzmények",
                        "password" to "Jelszavak",
                        "bookmarks" to "Könyvjelzők",
                        "downloads" to "Letöltések",
                        "account" to "Fiók",
                        "settings" to "Beállítások"
                    )
                    items.forEach { (id, label) ->
                        DropdownMenuItem(text = { Text(label, color = Pal.text, fontSize = 14.sp) }, onClick = { menuOpen = false; openInternal(id) })
                    }
                    DropdownMenuItem(text = { Text("Kezdőlap", color = Pal.text, fontSize = 14.sp) }, onClick = { menuOpen = false; go(homeUrl()) })
                    DropdownMenuItem(text = { Text("Könyvjelző hozzáadása / törlése", color = Pal.text, fontSize = 14.sp) }, onClick = {
                        menuOpen = false
                        val u = current
                        if (!BrowserRules.isWebUrl(u)) toast(ctx, "Ez az oldal nem menthető könyvjelzőként.")
                        else if (BrowserStore.isBookmarked(u)) { BrowserStore.removeBookmarkByUrl(u); toast(ctx, "Könyvjelző törölve.") }
                        else { BrowserStore.addBookmark(u, urlText.ifBlank { BrowserRules.hostOf(u) }); toast(ctx, "Könyvjelző hozzáadva.") }
                    })
                    DropdownMenuItem(text = { Text("Oldal mentése az előzményekbe", color = Pal.text, fontSize = 14.sp) }, onClick = {
                        menuOpen = false
                        val u = current
                        if (BrowserRules.isWebUrl(u)) { BrowserStore.addHistory(u, BrowserRules.hostOf(u)); toast(ctx, "Előzmény mentve.") } else toast(ctx, "Ez nem weboldal.")
                    })
                    DropdownMenuItem(text = { Text("Megnyitás külső böngészőben", color = Pal.text, fontSize = 14.sp) }, onClick = {
                        menuOpen = false
                        if (BrowserRules.isWebUrl(current)) openExternal(current) else toast(ctx, "Ez nem weboldal.")
                    })
                    DropdownMenuItem(text = { Text("Nagyítás − (${settings.zoom}%)", color = Pal.text, fontSize = 14.sp) }, onClick = {
                        menuOpen = false
                        BrowserStore.updateSettings { it.copy(zoom = (it.zoom - 10).coerceIn(50, 250)) }
                    })
                    DropdownMenuItem(text = { Text("Nagyítás + (${settings.zoom}%)", color = Pal.text, fontSize = 14.sp) }, onClick = {
                        menuOpen = false
                        BrowserStore.updateSettings { it.copy(zoom = (it.zoom + 10).coerceIn(50, 250)) }
                    })
                    DropdownMenuItem(text = { Text("Nagyítás vissza 100%-ra", color = Pal.text, fontSize = 14.sp) }, onClick = {
                        menuOpen = false
                        BrowserStore.updateSettings { it.copy(zoom = 100) }
                    })
                }
            }
        }
        if (loading && internalPage == null) LinearProgressIndicator(progress = { progress / 100f }, modifier = Modifier.fillMaxWidth().height(2.dp), color = Pal.accent, trackColor = Pal.surface2)
        Box(modifier = Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(12.dp)).border(1.dp, Pal.border, RoundedCornerShape(12.dp))) {
            /* A webnézet mindig megvan (megőrzi a lap állapotát); a treeai:// oldalak föléje kerülnek. */
            AndroidView(
                factory = { c ->
                    WebView(c).apply {
                        this.settings.javaScriptEnabled = BrowserStore.data.settings.javascript
                        this.settings.domStorageEnabled = true
                        this.settings.databaseEnabled = true
                        this.settings.loadWithOverviewMode = true
                        this.settings.useWideViewPort = true
                        this.settings.setSupportZoom(true)
                        this.settings.builtInZoomControls = true
                        this.settings.displayZoomControls = false
                        this.settings.textZoom = BrowserStore.data.settings.zoom
                        this.settings.javaScriptCanOpenWindowsAutomatically = BrowserStore.data.settings.popups
                        this.settings.setSupportMultipleWindows(BrowserStore.data.settings.popups)
                        this.settings.userAgentString = this.settings.userAgentString.replace("; wv", "")
                        applyCookies(this, BrowserStore.data.settings.cookies)
                        webViewClient = object : WebViewClient() {
                            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                                loading = true; progress = 5
                                if (!url.isNullOrBlank()) { view?.tag = url }
                            }
                            override fun onPageFinished(view: WebView?, url: String?) {
                                loading = false; progress = 100
                                val u = url ?: return
                                if (view != null) view.tag = u
                                if (BrowserRules.isWebUrl(u)) {
                                    urlText = u; UiState.browserUrl = u; lastWeb = u
                                    if (BrowserStore.data.settings.saveHistory) BrowserStore.addHistory(u, view?.title.orEmpty())
                                }
                            }
                            override fun shouldOverrideUrlLoading(view: WebView?, request: android.webkit.WebResourceRequest?): Boolean {
                                val u = request?.url?.toString() ?: return false
                                if (BrowserRules.isInternal(u) || !BrowserRules.isWebUrl(u)) { handleLink(u); return true }
                                val how = BrowserStore.data.settings.linkOpen
                                if (how == "internal") return false
                                handleLink(u)
                                return true
                            }
                        }
                        webChromeClient = object : WebChromeClient() {
                            override fun onProgressChanged(view: WebView?, newProgress: Int) { progress = newProgress; loading = newProgress < 100 }
                        }
                        setDownloadListener(DownloadListener { url, _, _, mimetype, _ ->
                            val name = Uri.parse(url).lastPathSegment?.takeIf { it.isNotBlank() } ?: "letoltes"
                            startDownload(url, name, mimetype.orEmpty())
                        })
                        webRef = this
                        tag = current
                        loadUrl(current)
                    }
                },
                update = { w ->
                    webRef = w
                    w.settings.javaScriptEnabled = BrowserStore.data.settings.javascript
                    w.settings.textZoom = BrowserStore.data.settings.zoom
                    applyCookies(w, BrowserStore.data.settings.cookies)
                    val want = current
                    if (BrowserRules.isWebUrl(want) && w.tag != want) { w.tag = want; w.loadUrl(want) }
                },
                modifier = Modifier.fillMaxSize()
            )
            val pg = internalPage
            if (pg != null) {
                Column(modifier = Modifier.fillMaxSize().background(Pal.bg).verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    when (pg) {
                        "history" -> InternalHistory(rev, onOpen = { go(it) }, onClear = { confirmClear = true })
                        "password" -> InternalPasswords(rev)
                        "account" -> InternalAccount(rev)
                        "settings" -> InternalSettings(rev)
                        "downloads" -> InternalDownloads(rev)
                        "bookmarks" -> InternalBookmarks(rev, onOpen = { go(it) })
                        else -> Text("Ez a TreeAI-oldal nem található.", color = Pal.textSoft, fontSize = 13.sp)
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }
        }
    }

    if (askLink != null) {
        AlertDialog(
            onDismissRequest = { askLink = null },
            containerColor = Pal.surface,
            title = { Text("Hova nyissuk a linket?", color = Pal.text, fontWeight = FontWeight.SemiBold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(askLink.orEmpty(), color = Pal.muted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().clickable { askRemember = !askRemember }) {
                        Checkbox(checked = askRemember, onCheckedChange = { askRemember = it })
                        Text("Ne kérdezze többet", color = Pal.textSoft, fontSize = 13.sp)
                    }
                }
            },
            confirmButton = {
                Row {
                    TextButton(onClick = {
                        val u = askLink.orEmpty()
                        if (askRemember) BrowserStore.updateSettings { it.copy(linkOpen = "internal") }
                        askLink = null; go(u)
                    }) { Text("Beépített böngésző", color = Pal.accent, fontWeight = FontWeight.SemiBold) }
                    TextButton(onClick = {
                        val u = askLink.orEmpty()
                        if (askRemember) BrowserStore.updateSettings { it.copy(linkOpen = "external") }
                        askLink = null; openExternal(u)
                    }) { Text("Külső böngésző", color = Pal.accent, fontWeight = FontWeight.SemiBold) }
                }
            },
            dismissButton = { TextButton(onClick = { askLink = null }) { Text("Mégse", color = Pal.textSoft) } }
        )
    }

    if (confirmClear) {
        ConfirmDialog("Előzmények törlése", "Biztosan törlöd az összes böngészési előzményt? Ez a szinkronizált előzményeket is érinti.", confirmLabel = "Törlés", onConfirm = { BrowserStore.clearHistory() }, onDismiss = { confirmClear = false })
    }
}

/** Sütik beállítása: allow = minden süti, session = csak első féltől (a munkamenet idejére), block = semmi. */
@Suppress("DEPRECATION")
private fun applyCookies(w: WebView, mode: String) {
    runCatching {
        val cm = CookieManager.getInstance()
        when (mode) {
            "block" -> { cm.setAcceptCookie(false); cm.setAcceptThirdPartyCookies(w, false) }
            "session" -> { cm.setAcceptCookie(true); cm.setAcceptThirdPartyCookies(w, false) }
            else -> { cm.setAcceptCookie(true); cm.setAcceptThirdPartyCookies(w, true) }
        }
    }
}

/** Egyszerű letöltés az app saját Letöltések mappájába (nem kell tárhelyengedély). */
private fun downloadTo(url: String, dir: File, suggested: String): File {
    var target = url
    var name = suggested
    var conn: HttpURLConnection? = null
    var hops = 0
    while (hops++ < 6) {
        val c = URL(target).openConnection() as HttpURLConnection
        c.connectTimeout = 15000; c.readTimeout = 60000
        c.instanceFollowRedirects = false
        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) TreeAI")
        runCatching { CookieManager.getInstance().getCookie(target)?.let { c.setRequestProperty("Cookie", it) } }
        val code = c.responseCode
        if (code in 300..399) {
            val loc = c.getHeaderField("Location") ?: break
            c.disconnect()
            target = URL(URL(target), loc).toString()
            continue
        }
        if (code !in 200..299) { c.disconnect(); error("HTTP $code") }
        val cd = c.getHeaderField("Content-Disposition").orEmpty()
        val cdName = Regex("filename\\*?=(?:UTF-8''|\"?)([^\";]+)", RegexOption.IGNORE_CASE).find(cd)?.groupValues?.getOrNull(1)
        if (!cdName.isNullOrBlank()) name = runCatching { URLDecoder.decode(cdName, "UTF-8") }.getOrDefault(cdName)
        conn = c
        break
    }
    val c = conn ?: error("Nem sikerült letölteni.")
    val safe = name.replace(Regex("[^A-Za-z0-9._áéíóöőúüűÁÉÍÓÖŐÚÜŰ-]"), "_").take(120).ifBlank { "letoltes" }
    var f = File(dir, safe)
    var n = 1
    val base = safe.substringBeforeLast('.', safe); val ext = safe.substringAfterLast('.', "")
    while (f.exists()) { f = File(dir, base + "-" + (n++) + (if (ext.isNotBlank()) ".$ext" else "")) }
    c.inputStream.use { i -> f.outputStream().use { o -> i.copyTo(o) } }
    c.disconnect()
    return f
}

/* ------------------------------ közös elemek ------------------------------ */

@Composable
private fun BiHeading(title: String, hint: String = "") {
    Column(modifier = Modifier.fillMaxWidth().padding(top = 4.dp)) {
        Text(title, fontSize = 19.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
        if (hint.isNotBlank()) Text(hint, fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp)
    }
}

@Composable
private fun BiRow(title: String, subtitle: String = "", onClick: (() -> Unit)? = null, trailing: @Composable () -> Unit = {}) {
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Pal.surface).then(if (onClick != null) Modifier.clickable { onClick() } else Modifier).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(title.ifBlank { "—" }, fontSize = 14.sp, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (subtitle.isNotBlank()) Text(subtitle, fontSize = 11.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        trailing()
    }
}

@Composable
private fun BiChip(text: String, selected: Boolean, onClick: () -> Unit) {
    PillButton(text, onClick, selected = selected)
}

private fun shareBytes(ctx: Context, fileName: String, mime: String, bytes: ByteArray) {
    runCatching {
        val dir = File(ctx.cacheDir, "browser").apply { mkdirs() }
        val f = File(dir, fileName.replace(Regex("[^A-Za-z0-9._-]"), "_"))
        f.writeBytes(bytes)
        val uri: Uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", f)
        val i = Intent(Intent.ACTION_SEND).apply {
            type = mime; putExtra(Intent.EXTRA_STREAM, uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        ctx.startActivity(Intent.createChooser(i, "Megosztás").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }.onFailure { toast(ctx, "Nem sikerült megosztani.") }
}

/* ------------------------------- előzmények ------------------------------- */

@Composable
private fun InternalHistory(rev: Int, onOpen: (String) -> Unit, onClear: () -> Unit) {
    val ctx = LocalContext.current
    val all = remember(rev) { BrowserStore.data.history }
    var q by remember { mutableStateOf("") }
    BiHeading("Előzmények", "A beépített böngészőben megnyitott oldalak, dátum szerint. Az AI-eszközök is kereshetnek benne és törölhetnek belőle.")
    Field("Keresés az előzményekben", q, { q = it }, placeholder = "cím vagy webcím")
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
        PillButton("JSON", { shareBytes(ctx, "treeai-elozmenyek.json", "application/json", BrowserRules.historyToJson(all).toByteArray()) })
        PillButton("HTML", { shareBytes(ctx, "treeai-elozmenyek.html", "text/html", BrowserRules.historyToHtml(all).toByteArray()) })
        PillButton("CSV", { shareBytes(ctx, "treeai-elozmenyek.csv", "text/csv", BrowserRules.historyToCsv(all).toByteArray()) })
        PillButton("Összes törlése", onClear, enabled = all.isNotEmpty())
    }
    val filtered = remember(all, q) {
        val s = q.trim().lowercase()
        if (s.isBlank()) all else all.filter { it.url.lowercase().contains(s) || it.title.lowercase().contains(s) }
    }
    if (filtered.isEmpty()) {
        EmptyState("🕘", if (all.isEmpty()) "Még nincs előzmény" else "Nincs találat", if (all.isEmpty()) "Amit a beépített böngészőben megnyitsz, az automatikusan ide kerül." else "Próbálj más szót.")
        return
    }
    val groups = remember(filtered) { BrowserRules.groupByDay(filtered) }
    groups.forEach { g ->
        Text(g.label, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accent, modifier = Modifier.padding(top = 6.dp))
        g.items.forEach { h ->
            BiRow(
                title = h.title.ifBlank { h.url },
                subtitle = "${BrowserRules.timeLabel(h.at)} · ${h.url}",
                onClick = { onOpen(h.url) },
                trailing = { IconBtn(Icons.Rounded.DeleteOutline, "Előzmény törlése", { BrowserStore.removeHistory(h.id) }, tint = Pal.muted, size = 34.dp) }
            )
        }
    }
}

/* -------------------------------- jelszavak ------------------------------- */

@Composable
private fun InternalPasswords(rev: Int) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val list = remember(rev) { BrowserStore.data.passwords }
    var revealed by remember { mutableStateOf(setOf<String>()) }
    var editing by remember { mutableStateOf<BrowserPassword?>(null) }
    var adding by remember { mutableStateOf(false) }
    var deleteId by remember { mutableStateOf<String?>(null) }

    BiHeading("Jelszavak", "Titkosítva, a telefon saját kulcsával tárolva. Az AI-eszközök soha nem kapják meg a jelszavakat – csak az oldal nevét és a felhasználónevet.")
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
        PillButton("+ Új jelszó", { editing = null; adding = true })
        PillButton("Import CSV", {
            if (AppHost.pickFile != null) AppHost.pickFile?.invoke("browserpw") else toast(ctx, "A fájlválasztó most nem érhető el.")
        })
        PillButton("Export CSV", { shareBytes(ctx, "treeai-jelszavak.csv", "text/csv", BrowserRules.passwordsToCsv(list).toByteArray()) }, enabled = list.isNotEmpty())
        PillButton("Export JSON", { shareBytes(ctx, "treeai-jelszavak.json", "application/json", BrowserRules.passwordsToJson(list).toByteArray()) }, enabled = list.isNotEmpty())
    }
    if (list.isEmpty()) {
        EmptyState("🔑", "Nincs mentett jelszó", "Vegyél fel újat, vagy importálj CSV-t (Chrome/Edge vagy Bitwarden export).")
    }
    list.forEach { p ->
        val shown = p.id in revealed
        BiRow(
            title = p.site.ifBlank { BrowserRules.hostOf(p.url).ifBlank { p.url } },
            subtitle = listOf(p.username, if (shown) p.password else BrowserRules.MASK, p.url).filter { it.isNotBlank() }.joinToString(" · "),
            trailing = {
                IconBtn(if (shown) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility, if (shown) "Elrejtés" else "Megmutatás", {
                    revealed = if (shown) revealed - p.id else revealed + p.id
                }, tint = Pal.muted, size = 34.dp)
                IconBtn(Icons.Rounded.ContentCopy, "Felhasználónév másolása", {
                    runCatching { (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newPlainText("felhasználónév", p.username)) }
                    toast(ctx, "Felhasználónév másolva")
                }, tint = Pal.muted, size = 34.dp)
                IconBtn(Icons.Rounded.ContentCopy, "Jelszó másolása", {
                    runCatching { (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newPlainText("jelszó", p.password)) }
                    toast(ctx, "Jelszó másolva a vágólapra")
                }, tint = Pal.muted, size = 34.dp)
                IconBtn(Icons.Rounded.DeleteOutline, "Jelszó törlése", { deleteId = p.id }, tint = Pal.muted, size = 34.dp)
            }
        )
    }
    if (adding || editing != null) {
        PasswordForm(initial = editing, onDismiss = { adding = false; editing = null }, onSave = { site, url, user, pass, note ->
            BrowserStore.savePassword(site, url, user, pass, note, id = editing?.id.orEmpty())
            adding = false; editing = null
            toast(ctx, "Jelszó mentve (titkosítva).")
        })
    }
    if (deleteId != null) {
        ConfirmDialog("Jelszó törlése", "Biztosan törlöd ezt a mentett jelszót?", onConfirm = { deleteId?.let { BrowserStore.deletePassword(it) }; deleteId = null }, onDismiss = { deleteId = null })
    }
}

@Composable
private fun PasswordForm(initial: BrowserPassword?, onDismiss: () -> Unit, onSave: (String, String, String, String, String) -> Unit) {
    var site by remember { mutableStateOf(initial?.site.orEmpty()) }
    var url by remember { mutableStateOf(initial?.url.orEmpty()) }
    var user by remember { mutableStateOf(initial?.username.orEmpty()) }
    var pass by remember { mutableStateOf(initial?.password.orEmpty()) }
    var note by remember { mutableStateOf(initial?.note.orEmpty()) }
    Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Pal.surface2).padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(if (initial == null) "Új jelszó" else "Jelszó szerkesztése", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
        Field("Oldal neve", site, { site = it }, placeholder = "pl. Gmail")
        Field("Webcím", url, { url = it }, placeholder = "https://…")
        Field("Felhasználónév", user, { user = it })
        Field("Jelszó", pass, { pass = it }, secret = true)
        Field("Megjegyzés", note, { note = it })
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton("Mentés", { onSave(site, url, user, pass, note) }, enabled = pass.isNotBlank())
            GhostButton("Mégse", onDismiss)
        }
    }
}

/* ---------------------------------- fiók ---------------------------------- */

@Composable
private fun InternalAccount(rev: Int) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var session by remember { mutableStateOf(GoogleAccount.session()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    BiHeading("TreeAI fiók", "A Google-fiókkal bejelentkezve a szinkron és a közzétett oldalak a saját fiókodhoz tartoznak. Ingyenes, kártya és telefonszám nélkül.")
    val s = session
    if (s != null && AccountRules.usable(s)) {
        Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Pal.surface).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Bejelentkezve", fontSize = 12.sp, color = Pal.accent, fontWeight = FontWeight.SemiBold)
            Text(s.name.ifBlank { "Google-fiók" }, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(s.email, fontSize = 13.sp, color = Pal.textSoft)
            if (s.uid.isNotBlank()) Text("Firebase azonosító: ${s.uid.take(12)}…", fontSize = 11.sp, color = Pal.muted)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PillButton("Kijelentkezés", {
                GoogleAccount.signOut(); session = null; error = ""; toast(ctx, "Kijelentkezve – vendég mód.")
            })
        }
    } else {
        Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Pal.surface).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Vendég mód", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("Bejelentkezés nélkül is minden működik; a szinkron ilyenkor névtelen fiókkal megy. Google-fiókkal a saját fiókodhoz kötve tárolódnak az adataid.", fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp)
        }
        PrimaryButton(if (busy) "Bejelentkezés…" else "Bejelentkezés Google-fiókkal", {
            if (busy) return@PrimaryButton
            busy = true; error = ""
            scope.launch {
                val r = GoogleAccount.signIn(ctx)
                busy = false
                r.onSuccess { session = it; toast(ctx, "Sikeres bejelentkezés: ${AccountRules.label(it)}") }
                r.onFailure { error = it.message ?: "A bejelentkezés nem sikerült." }
            }
        }, enabled = !busy)
        if (error.isNotBlank()) Text(error, fontSize = 12.5.sp, color = Pal.danger, lineHeight = 17.sp)
    }
    Text("Ugyanez a bejelentkezés a Beállítások → Fiók (Google) szakaszban is elérhető.", fontSize = 11.5.sp, color = Pal.muted)
    if (rev < 0) Text("")
}

/* ------------------------------- beállítások ------------------------------ */

@Composable
private fun InternalSettings(rev: Int) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val s = remember(rev) { BrowserStore.data.settings }
    var home by remember(rev) { mutableStateOf(s.homepage) }
    var syncBusy by remember { mutableStateOf(false) }
    var syncMsg by remember { mutableStateOf("") }
    BiHeading("A böngésző beállításai", "Ezek a beépített böngészőre érvényesek, és a titkosított szinkronnal a laptopra is átkerülnek.")
    Field("Kezdőlap", home, { home = it }, placeholder = "https://www.google.com/")
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        PillButton("Mentés", { BrowserStore.updateSettings { it.copy(homepage = home.trim().ifBlank { "https://www.google.com/" }) }; toast(ctx, "Kezdőlap mentve.") })
    }
    Text("Keresőmotor", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.padding(top = 4.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
        BrowserRules.ENGINES.forEach { e -> BiChip(e.label, s.searchEngine == e.id, { BrowserStore.updateSettings { it.copy(searchEngine = e.id) } }) }
    }
    Text("Nagyítás: ${s.zoom}%", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.padding(top = 4.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        PillButton("−", { BrowserStore.updateSettings { it.copy(zoom = (it.zoom - 10).coerceIn(50, 250)) } })
        PillButton("100%", { BrowserStore.updateSettings { it.copy(zoom = 100) } })
        PillButton("+", { BrowserStore.updateSettings { it.copy(zoom = (it.zoom + 10).coerceIn(50, 250)) } })
    }
    Text("Sütik", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.padding(top = 4.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
        BiChip("Engedélyezve", s.cookies == "allow", { BrowserStore.updateSettings { it.copy(cookies = "allow") } })
        BiChip("Csak munkamenet", s.cookies == "session", { BrowserStore.updateSettings { it.copy(cookies = "session") } })
        BiChip("Tiltva", s.cookies == "block", { BrowserStore.updateSettings { it.copy(cookies = "block") } })
    }
    Text("Külső linkek megnyitása", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.padding(top = 4.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
        BiChip("Kérdezzen", s.linkOpen == "ask", { BrowserStore.updateSettings { it.copy(linkOpen = "ask") } })
        BiChip("Beépített böngésző", s.linkOpen == "internal", { BrowserStore.updateSettings { it.copy(linkOpen = "internal") } })
        BiChip("Külső böngésző", s.linkOpen == "external", { BrowserStore.updateSettings { it.copy(linkOpen = "external") } })
    }
    SwitchRow("Előzmények mentése", s.saveHistory, { v -> BrowserStore.updateSettings { st -> st.copy(saveHistory = v) } }, "A megnyitott oldalak automatikusan az előzményekbe kerülnek.")
    SwitchRow("JavaScript", s.javascript, { v -> BrowserStore.updateSettings { st -> st.copy(javascript = v) } }, "Kikapcsolva a weboldalak nem futtathatnak parancsfájlt (egyes oldalak nem működnek).")
    SwitchRow("Felugró ablakok", s.popups, { v -> BrowserStore.updateSettings { st -> st.copy(popups = v) } }, "Engedélyezve az oldalak új lapot nyithatnak.")
    SwitchRow("Jelszókezelő", s.passwordManager, { v -> BrowserStore.updateSettings { st -> st.copy(passwordManager = v) } }, "A jelszavak mentése és felajánlása a treeai://password oldalon.")
    DividerLine()
    Text("Böngésző szinkronja (titkosítva)", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
    Text("A beállítások → Adatszinkron szakaszban állítható a böngésző szinkronja a közös szinkronkóddal. Itt azonnal szinkronizálhatsz.", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        PillButton(if (syncBusy) "Szinkronizálás…" else "Szinkron most", {
            if (syncBusy) return@PillButton
            val st = Db.settings.value
            if (st.syncCode.isBlank()) { toast(ctx, "Előbb add meg a szinkronkódot a Beállításokban."); return@PillButton }
            syncBusy = true; syncMsg = ""
            scope.launch {
                val r = withContext(Dispatchers.IO) { runCatching { CloudBrowser.sync(code = st.syncCode) } }
                syncBusy = false
                r.onSuccess { res ->
                    if (res.error.isNotBlank()) syncMsg = "Hiba: ${res.error}"
                    else syncMsg = "Kész – fel: ${res.pushed}, le: ${res.pulled}" + if (res.changed.isNotEmpty()) " (${res.changed.joinToString(", ")})" else ""
                    Db.updateSettings { it.copy(browserSyncAt = if (res.error.isBlank()) System.currentTimeMillis() else it.browserSyncAt, browserSyncError = res.error) }
                }.onFailure { syncMsg = "Hiba: ${it.message}" }
            }
        }, enabled = !syncBusy)
    }
    if (syncMsg.isNotBlank()) Text(syncMsg, fontSize = 12.sp, color = Pal.textSoft)
    Text(BrowserStore.summary(), fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
}

/* ------------------------------- letöltések ------------------------------- */

@Composable
private fun InternalDownloads(rev: Int) {
    val ctx = LocalContext.current
    val list = remember(rev) { BrowserStore.data.downloads }
    BiHeading("Letöltések", "A beépített böngészőben letöltött fájlok az app saját mappájában (TreeAI/Downloads).")
    if (list.isEmpty()) {
        EmptyState("⬇", "Még nincs letöltés", "Ha egy oldalról fájlt töltesz le, az itt jelenik meg.")
        return
    }
    list.forEach { d ->
        BiRow(
            title = d.name,
            subtitle = "${fmtBytes(d.size)} · ${BrowserRules.timeLabel(d.at)} · ${d.url}",
            trailing = {
                IconBtn(Icons.Rounded.Visibility, "Megnyitás", { openDownloaded(ctx, d) }, tint = Pal.muted, size = 34.dp)
                IconBtn(Icons.Rounded.DeleteOutline, "Törlés a listából", { BrowserStore.removeDownload(d.id) }, tint = Pal.muted, size = 34.dp)
            }
        )
    }
}

private fun openDownloaded(ctx: Context, d: BrowserDownload) {
    val f = File(d.path)
    if (!f.exists()) { toast(ctx, "A fájl már nincs meg: ${d.path}"); return }
    runCatching {
        val uri: Uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", f)
        val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(f.extension.lowercase()) ?: "*/*"
        val i = Intent(Intent.ACTION_VIEW).apply { setDataAndType(uri, mime); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK) }
        ctx.startActivity(i)
    }.onFailure { toast(ctx, "Nem sikerült megnyitni: ${it.message}") }
}

/* ------------------------------- könyvjelzők ------------------------------ */

@Composable
private fun InternalBookmarks(rev: Int, onOpen: (String) -> Unit) {
    val list = remember(rev) { BrowserStore.data.bookmarks }
    BiHeading("Könyvjelzők", "Elmentett oldalak. A ⋮ menüben a „Könyvjelző hozzáadása” gombbal menthetsz újat.")
    if (list.isEmpty()) {
        EmptyState("⭐", "Még nincs könyvjelző", "Nyiss meg egy oldalt, majd a ⋮ menüben add hozzá.")
        return
    }
    list.forEach { b: BrowserBookmark ->
        BiRow(
            title = b.title.ifBlank { b.url },
            subtitle = b.url,
            onClick = { onOpen(b.url) },
            trailing = { IconBtn(Icons.Rounded.DeleteOutline, "Könyvjelző törlése", { BrowserStore.removeBookmark(b.id) }, tint = Pal.muted, size = 34.dp) }
        )
    }
}
