package hu.treeai.android.ui

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.data.SecretStore
import hu.treeai.android.mcp.Connector
import hu.treeai.android.mcp.ConnectorFile
import hu.treeai.android.mcp.Connectors
import hu.treeai.android.mcp.Mcp
import hu.treeai.android.mcp.McpOAuth
import hu.treeai.android.mcp.OAuthError
import hu.treeai.android.model.McpServer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/* --------------------------- MCP és Connectors panel -------------------------- */

private const val CONN_PAGE = 60

/**
 * Beállítások → MCP és Connectors. Alapnézet a Connectors katalógus (távoli MCP-alkalmazások:
 * Gmail, Drive, GitHub stb.) állapotjelzéssel és egygombos csatlakoztatással; a „Helyi
 * szerverek” nézet a kézzel megadott (Streamable HTTP) végpontoké.
 */
@Composable
fun McpPanel() {
    val ctx = LocalContext.current
    var view by remember { mutableStateOf("connectors") }
    val file = remember { runCatching { Connectors.load(ctx) }.getOrNull() }
    PanelScaffold("MCP és Connectors") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PillButton("Connectors", { view = "connectors" }, selected = view == "connectors")
            PillButton("Helyi szerverek", { view = "local" }, selected = view == "local")
        }
        if (view == "connectors") ConnectorsView(ctx, file) else LocalServersView(ctx)
    }
}

@Composable
private fun ConnectorsView(ctx: Context, file: ConnectorFile?) {
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("") }
    var family by remember { mutableStateOf("") }
    var featuredOnly by remember { mutableStateOf(false) }
    var limit by remember { mutableStateOf(CONN_PAGE) }
    var busy by remember { mutableStateOf("") }
    var hint by remember { mutableStateOf("") }
    var apiFor by remember { mutableStateOf<Connector?>(null) }
    var clientFor by remember { mutableStateOf<Connector?>(null) }

    if (file == null) {
        EmptyState("📦", "A Connectors katalógus nem olvasható", "Telepítsd újra az appot.")
        return
    }
    val all = file.connectors
    val st = remember(all) { Connectors.stats(all) }
    val cats = remember(all) { Connectors.categories(all) }
    val fams = remember(all) { Connectors.families(all, file.families.keys.toList()) }
    // Van-e beépített Google OAuth kliens ebben a buildben (a titok a buildbe kerül, a felületre nem).
    val hasBuiltin = remember { McpOAuth.hasBuiltinGoogleClient() }
    val items = remember(all, query, category, family, featuredOnly, limit) {
        Connectors.filter(all, query = query, category = category, featuredOnly = featuredOnly, limit = limit, family = family)
    }

    Text(
        "Távoli MCP-alkalmazások (Gmail, Drive, GitHub és több ezer más): csatlakoztatás után az eszközeik a chatben is elérhetők. A bejelentkezés a szolgáltatás saját oldalán, a böngészőben történik; a TreeAI csak a hozzáférési tokent tárolja titkosítva a telefonon. Ha egy szolgáltatás fizetős csomagot vagy kártyaadatot kér, ne add meg – válassz másikat.",
        fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
    )
    Text(
        "${st.total} távoli MCP-alkalmazás · ${st.oauth} bejelentkezéssel (ebből ${st.dcr} automatikus, ${st.manualClient} saját kliens-azonosítóval) · ${st.apikey} API-kulccsal · ${st.none} kulcs nélkül" +
            if (st.builtinGoogle > 0) " · ${st.builtinGoogle} Google Workspace beépített Google klienssel" else "",
        fontSize = 12.sp, color = Pal.textSoft, lineHeight = 16.sp
    )
    Field("Keresés", query, { query = it; limit = CONN_PAGE }, placeholder = "pl. gmail, naptár, fájl, adatbázis, számlázás")
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically, modifier = Modifier.horizontalScroll(rememberScrollState())) {
        PillButton("★ Kiemeltek (${st.featured})", { featuredOnly = !featuredOnly; limit = CONN_PAGE }, selected = featuredOnly)
        PillButton("Mind (${st.total})", { category = ""; limit = CONN_PAGE }, selected = category.isEmpty())
        for ((name, count) in cats) {
            PillButton("$name ($count)", { category = name; limit = CONN_PAGE }, selected = category == name)
        }
    }
    // Gyűjtemények (pl. „Google Workspace” – a 11 Google-os Connector együtt)
    if (fams.isNotEmpty()) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically, modifier = Modifier.horizontalScroll(rememberScrollState())) {
            for ((name, count) in fams) {
                PillButton("$name ($count)", { family = if (family == name) "" else name; category = ""; limit = CONN_PAGE }, selected = family == name)
            }
        }
    }
    if (busy.isNotBlank()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp)
            Spacer(Modifier.width(8.dp))
            Text("Csatlakozás…", fontSize = 13.sp, color = Pal.muted)
        }
    }
    if (hint.isNotBlank()) Text(hint, fontSize = 12.5.sp, color = Pal.accentStrong, lineHeight = 17.sp)

    if (items.isEmpty()) {
        EmptyState("🔍", "Nincs találat", "Próbáld más szóval, vagy töröld a szűrőket.")
    }
    for (c in items) ConnectorCard(
        c = c, busy = busy, scope = scope, ctx = ctx, hasBuiltin = hasBuiltin,
        onState = { b, h -> busy = b; hint = h },
        onNeedKey = { apiFor = c },
        onNeedClient = { clientFor = c }
    )
    if (items.size >= limit && limit < all.size) {
        Box(Modifier.padding(top = 4.dp)) {
            PillButton("Több megjelenítése (${all.size - limit} van még)", { limit += CONN_PAGE })
        }
    }

    apiFor?.let { c ->
        ApiKeyDialog(c, onDismiss = { apiFor = null }) { key ->
            val srv = (Db.mcp.firstOrNull { it.connectorId == c.id } ?: Connectors.toServer(c)).copy(enabled = true)
            SecretStore.set(McpOAuth.apiKeyKey(srv.id), key)
            Db.saveMcp(srv)
            apiFor = null
            busy = c.id
            scope.launch {
                val r = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(srv) } }
                busy = ""
                r.onSuccess { u -> Db.saveMcp(u); toast(ctx, if (u.lastError.isBlank()) "Csatlakozva: ${u.toolCount} eszköz" else "Hiba: ${u.lastError}") }
                r.onFailure { e -> toast(ctx, "Hiba: ${e.message}") }
            }
        }
    }
    clientFor?.let { c ->
        ClientDialog(c, hasBuiltin = hasBuiltin, onDismiss = { clientFor = null }) { cid, secret ->
            val srv = (Db.mcp.firstOrNull { it.connectorId == c.id } ?: Connectors.toServer(c)).copy(
                enabled = true, clientId = cid, useDcr = false, useOwnClient = true,
                tokenEndpointAuthMethod = if (secret.isBlank()) "none" else "client_secret_post"
            )
            SecretStore.set(McpOAuth.clientSecretKey(srv.id), secret)
            Db.saveMcp(srv)
            clientFor = null
            busy = c.id
            hint = "A böngészőben jelentkezz be; ha kész, az app automatikusan visszatér."
            scope.launch {
                val res = runCatching {
                    withContext(Dispatchers.IO) {
                        McpOAuth.login(srv, openBrowser = { url -> Handler(Looper.getMainLooper()).post { openUrl(ctx, url) } })
                    }
                }
                if (res.isFailure) {
                    busy = ""; hint = ""
                    val e = res.exceptionOrNull()
                    toast(ctx, (e as? OAuthError)?.message ?: "A bejelentkezés nem sikerült: ${e?.message ?: "ismeretlen hiba"}")
                    return@launch
                }
                val r = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(srv) } }
                busy = ""; hint = ""
                r.onSuccess { u -> Db.saveMcp(u); toast(ctx, if (u.lastError.isBlank()) "Csatlakozva: ${u.toolCount} eszköz" else "Bejelentkeztél, de a kapcsolódás nem sikerült: ${u.lastError}") }
                r.onFailure { e -> toast(ctx, "Hiba: ${e.message}") }
            }
        }
    }
}

@Composable
private fun ConnectorCard(
    c: Connector,
    busy: String,
    scope: kotlinx.coroutines.CoroutineScope,
    ctx: Context,
    hasBuiltin: Boolean,
    onState: (String, String) -> Unit,
    onNeedKey: () -> Unit,
    onNeedClient: () -> Unit
) {
    val server = Db.mcp.firstOrNull { it.connectorId == c.id }
    val needsAuth = server != null && Mcp.isNeedsAuth(server)
    val needsKey = server != null && Mcp.isNeedsKey(server)
    // Google Workspace Connector beépített Google klienssel (ha a buildbe bekerült a titok)
    val googleBuiltin = c.builtinClient == "google" && hasBuiltin

    val refresh: (McpServer) -> Unit = { srv ->
        onState(c.id, "")
        scope.launch {
            val r = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(srv) } }
            onState("", "")
            r.onSuccess { u -> Db.saveMcp(u); toast(ctx, if (u.lastError.isBlank()) "Csatlakozva: ${u.toolCount} eszköz" else "Hiba: ${u.lastError}") }
            r.onFailure { e -> toast(ctx, "Hiba: ${e.message}") }
        }
    }
    val login: (McpServer) -> Unit = { srv ->
        onState(c.id, "A böngészőben jelentkezz be; ha kész, az app automatikusan visszatér.")
        scope.launch {
            val res = runCatching {
                withContext(Dispatchers.IO) {
                    McpOAuth.login(srv, openBrowser = { url -> Handler(Looper.getMainLooper()).post { openUrl(ctx, url) } })
                }
            }
            if (res.isFailure) {
                onState("", "")
                val e = res.exceptionOrNull()
                toast(ctx, (e as? OAuthError)?.message ?: "A bejelentkezés nem sikerült: ${e?.message ?: "ismeretlen hiba"}")
                return@launch
            }
            val r = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(srv) } }
            onState("", "")
            r.onSuccess { u -> Db.saveMcp(u); toast(ctx, if (u.lastError.isBlank()) "Csatlakozva: ${u.toolCount} eszköz" else "Bejelentkeztél, de a kapcsolódás nem sikerült: ${u.lastError}") }
            r.onFailure { e -> toast(ctx, "Hiba: ${e.message}") }
        }
    }
    val connectPlain: (McpServer) -> Unit = { srv -> Db.saveMcp(srv); refresh(srv) }
    // Visszaváltás a beépített Google kliensre (a korábban megadott saját kliens kikapcsolása)
    val googleLogin: (McpServer) -> Unit = { srv ->
        val s = srv.copy(useOwnClient = false, clientId = "")
        SecretStore.remove(McpOAuth.clientSecretKey(s.id))
        Db.saveMcp(s)
        login(s)
    }

    SectionCard {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(c.label, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    if (c.featured) Text("  ★", fontSize = 13.sp, color = Pal.amber)
                }
                if (c.description.isNotBlank()) {
                    Text(c.description, fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 6.dp).horizontalScroll(rememberScrollState())) {
            Tag(c.category)
            if (c.family.isNotBlank()) Tag(c.family, color = Pal.accentSoft, textColor = Pal.accentStrong)
            Tag(Connectors.authLabel(c, hasBuiltin), color = if (c.auth == "none") Pal.surface2 else Pal.accentSoft, textColor = if (c.auth == "none") Pal.textSoft else Pal.accentStrong)
            if (c.source == "registry") Tag("MCP Registry", color = Pal.surface2, textColor = Pal.muted)
        }
        // állapotjelzés
        val (statusText, statusColor) = when {
            busy == c.id -> "Csatlakozás…" to Pal.muted
            server == null -> "Nincs csatlakoztatva" to Pal.muted
            needsAuth -> "Bejelentkezés szükséges" to Pal.amber
            needsKey -> "API-kulcs szükséges" to Pal.amber
            server.lastError.isNotBlank() -> "⚠ ${server.lastError}" to Pal.danger
            else -> "✅ Csatlakozva · ${server.toolCount} eszköz" to Pal.accentStrong
        }
        Text(statusText, fontSize = 12.5.sp, color = statusColor, modifier = Modifier.padding(top = 6.dp))

        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically, modifier = Modifier.horizontalScroll(rememberScrollState())) {
            if (server == null) {
                when (c.auth) {
                    "oauth" -> if (c.manualClient && googleBuiltin) {
                        PillButton("Csatlakozás Google-fiókkal", {
                            val srv = Connectors.toServer(c)
                            Db.saveMcp(srv)
                            login(srv)
                        }, enabled = busy.isBlank())
                        PillButton("Saját kliens", { onNeedClient() }, enabled = busy.isBlank())
                    } else if (c.manualClient) PillButton("Kliens megadása és bejelentkezés", { onNeedClient() }, enabled = busy.isBlank())
                    else PillButton("Bejelentkezés böngészőben", {
                        val srv = Connectors.toServer(c)
                        Db.saveMcp(srv)
                        login(srv)
                    }, enabled = busy.isBlank())
                    "apikey" -> PillButton("API-kulcs megadása", { onNeedKey() }, enabled = busy.isBlank())
                    else -> PillButton("Csatlakozás", { connectPlain(Connectors.toServer(c)) }, enabled = busy.isBlank())
                }
            } else {
                if (needsAuth) {
                    PillButton(
                        when {
                            googleBuiltin && !server.useOwnClient -> "Bejelentkezés Google-fiókkal"
                            googleBuiltin -> "Bejelentkezés (saját kliens)"
                            else -> "Bejelentkezés"
                        },
                        { login(server) },
                        enabled = busy.isBlank()
                    )
                    if (googleBuiltin && !server.useOwnClient) PillButton("Saját kliens", { onNeedClient() }, enabled = busy.isBlank())
                    if (googleBuiltin && server.useOwnClient) PillButton("Beépített Google kliens", { googleLogin(server) }, enabled = busy.isBlank())
                }
                if (needsKey) PillButton("API-kulcs megadása", { onNeedKey() }, enabled = busy.isBlank())
                PillButton(if (busy == c.id) "Kapcsolódás…" else "Újratöltés", { refresh(server) }, enabled = busy.isBlank())
                PillButton("Leválasztás", {
                    Db.deleteMcp(server.id)
                    SecretStore.removePrefix("mcp:${server.id}:")
                    Mcp.forget(server.id)
                    toast(ctx, "Leválasztva: ${c.label}")
                }, enabled = busy.isBlank())
            }
        }
    }
}

@Composable
private fun ApiKeyDialog(c: Connector, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    val ctx = LocalContext.current
    var key by remember(c.id) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss, containerColor = Pal.surface,
        title = { Text("API-kulcs – ${c.label}", color = Pal.text, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "A kulcsot a szolgáltatás fejlesztői oldalán tudod létrehozni (általában ingyenes csomagban, bankkártya nélkül). A kulcs a telefon titkosított tárolójába kerül, nem a beállításfájlba, és a felületre sem kerül vissza.",
                    fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
                )
                if (c.website.isNotBlank()) {
                    TextButton(onClick = { openUrl(ctx, c.website) }, contentPadding = PaddingValues(0.dp)) {
                        Text("Fejlesztői oldal megnyitása", color = Pal.accent)
                    }
                }
                Field("API-kulcs", key, { key = it }, placeholder = "pl. sk-…", secret = true)
            }
        },
        confirmButton = {
            TextButton(onClick = { if (key.isNotBlank()) onSave(key.trim()) }, enabled = key.isNotBlank()) {
                Text("Mentés és csatlakozás", color = if (key.isNotBlank()) Pal.accent else Pal.muted, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Mégse", color = Pal.muted) } }
    )
}

@Composable
private fun ClientDialog(c: Connector, hasBuiltin: Boolean = false, onDismiss: () -> Unit, onSave: (String, String) -> Unit) {
    val ctx = LocalContext.current
    var cid by remember(c.id) { mutableStateOf("") }
    var secret by remember(c.id) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss, containerColor = Pal.surface,
        title = { Text("Saját kliens – ${c.label}", color = Pal.text, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    if (hasBuiltin)
                        "A TreeAI-nak van beépített Google OAuth kliense, amit alapból használ. Ha mégis a sajátodat akarod használni, hozz létre a Google Cloud Console-ban egy „Webes alkalmazás” típusú OAuth klienst, és másold ide a kliens-azonosítót (és a kliens-titkot, ha van). A titok a telefon titkosított tárolójába kerül."
                    else
                        "Ez a szolgáltatás saját OAuth alkalmazást kér (ingyenes). A fejlesztői oldalán hozz létre egy „Desktop” vagy „Telefon” típusú alkalmazást, és másold ide a kliens-azonosítót (és a kliens-titkot, ha van). A titok a telefon titkosított tárolójába kerül.",
                    fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
                )
                if (c.website.isNotBlank()) {
                    TextButton(onClick = { openUrl(ctx, c.website) }, contentPadding = PaddingValues(0.dp)) {
                        Text("Fejlesztői oldal megnyitása", color = Pal.accent)
                    }
                }
                Field("Kliens-azonosító", cid, { cid = it }, placeholder = "pl. 1234567890-abc.apps.googleusercontent.com")
                Field("Kliens-titok (ha van)", secret, { secret = it }, secret = true)
            }
        },
        confirmButton = {
            TextButton(onClick = { if (cid.isNotBlank()) onSave(cid.trim(), secret.trim()) }, enabled = cid.isNotBlank()) {
                Text("Mentés és bejelentkezés", color = if (cid.isNotBlank()) Pal.accent else Pal.muted, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Mégse", color = Pal.muted) } }
    )
}

/* ----------------------------- helyi szerverek ------------------------------ */

@Composable
private fun LocalServersView(ctx: Context) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    val locals = Db.mcp.filter { it.connectorId.isBlank() }
    Text("Saját (helyi vagy egyéni) MCP-kiszolgáló hozzáadása Streamable HTTP végponttal. Ha csatlakozik, az eszközei mindkét ügynökfajtának (TreeBit, TreeByte) elérhetők a chatben. A token (ha kell) a fejlécbe kerül.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
    SectionCard {
        Field("Név", name, { name = it }, placeholder = "pl. Saját eszközeim")
        Spacer(Modifier.height(6.dp))
        Field("Végpont URL", url, { url = it }, placeholder = "https://pelda.hu/mcp")
        Spacer(Modifier.height(6.dp))
        Field("Token (opcionális)", token, { token = it }, secret = true)
        Spacer(Modifier.height(8.dp))
        PrimaryButton("Hozzáadás és kapcsolódás", {
            if (url.isBlank()) { toast(ctx, "Add meg a végpont URL-jét."); return@PrimaryButton }
            val srv = McpServer(id = newId("mcp"), name = name.ifBlank { url.substringAfter("//").substringBefore("/") }, url = url.trim(), token = token.trim())
            Db.saveMcp(srv)
            name = ""; url = ""; token = ""
            busy = srv.id
            scope.launch {
                val res = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(srv) } }
                busy = ""
                res.onSuccess { s -> Db.saveMcp(s); toast(ctx, if (s.lastError.isBlank()) "Kapcsolódva: ${s.toolCount} eszköz" else "Hiba: ${s.lastError}") }
                res.onFailure { toast(ctx, "Hiba: ${it.message}") }
            }
        })
    }
    if (busy.isNotBlank()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(14.dp), color = Pal.accent, strokeWidth = 1.6.dp)
            Spacer(Modifier.width(8.dp))
            Text("Kapcsolódás…", fontSize = 13.sp, color = Pal.muted)
        }
    }
    if (locals.isEmpty()) EmptyState("🔌", "Még nincs helyi MCP kiszolgáló", "Adj hozzá egy Streamable HTTP végpontot, vagy csatlakozz távoli alkalmazáshoz a Connectors nézetben.")
    for (s in locals) {
        SectionCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(s.name, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(s.url, fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconBtn(Icons.Rounded.DeleteOutline, "Törlés", {
                    Db.deleteMcp(s.id)
                    SecretStore.removePrefix("mcp:${s.id}:")
                    Mcp.forget(s.id)
                }, tint = Pal.muted, size = 34.dp)
            }
            Text(
                if (s.lastError.isNotBlank()) "⚠ ${s.lastError}" else "✅ ${s.toolCount} eszköz elérhető",
                fontSize = 12.5.sp, color = if (s.lastError.isNotBlank()) Pal.danger else Pal.accentStrong, modifier = Modifier.padding(top = 4.dp)
            )
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                PillButton(if (busy == s.id) "Kapcsolódás…" else "Újratöltés", {
                    busy = s.id
                    scope.launch {
                        val res = runCatching { withContext(Dispatchers.IO) { Mcp.refresh(s) } }
                        busy = ""
                        res.onSuccess { u -> Db.saveMcp(u); toast(ctx, if (u.lastError.isBlank()) "Kapcsolódva: ${u.toolCount} eszköz" else "Hiba: ${u.lastError}") }
                        res.onFailure { toast(ctx, "Hiba: ${it.message}") }
                    }
                })
                Spacer(Modifier.width(10.dp))
                Box(Modifier.weight(1f)) { SwitchRow("Bekapcsolva", s.enabled, { on -> Db.saveMcp(s.copy(enabled = on)) }) }
            }
        }
    }
}
