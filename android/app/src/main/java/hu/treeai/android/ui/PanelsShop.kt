package hu.treeai.android.ui

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.data.Db
import hu.treeai.android.model.BasketItem
import hu.treeai.android.shop.BasketSummary
import hu.treeai.android.shop.Shop
import hu.treeai.android.shop.ShopProfile
import hu.treeai.android.shop.ShopProfileData
import hu.treeai.android.watch.WatchScan
import hu.treeai.android.watch.Watchers
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/* ------------------------------- bevásárlás ------------------------------- */

/**
 * A bevásárlás panel: a titkos adatlap állapota és a beszélgetés kosara áruházanként.
 * Fizetni itt sem lehet: a rendelést mindig a felhasználó hagyja jóvá az áruház oldalán.
 */
@Composable
fun ShopPanel() {
    val ctx = LocalContext.current
    val chat = UiState.currentChatId?.let { Db.chat(it) }
    val basket = chat?.basket ?: emptyList()
    val summary = remember(basket) { Shop.summarize(basket) }
    var profile by remember { mutableStateOf(ShopProfile.load()) }
    val complete = profile?.complete() == true

    PanelScaffold("Bevásárlás") {
        Text(
            "Több áruház termékeit egy közös kosárba teszi az AI, áruházanként csoportosítva (termék, márka, ár, mennyiség, kiszállítás, végösszeg). A kártya- és szállítási adatokat egyszer, a titkos adatlapon adod meg – az AI nem látja őket. Fizetni a TreeAI nem tud: a rendelést te hagyod jóvá az áruház oldalán.",
            fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp
        )

        Spacer(Modifier.height(10.dp))
        SectionCard {
            Text("Fizetési és szállítási adatok", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                if (complete) ShopProfile.statusLine(profile) else "Még nincsenek megadva. A titkos adatlapon egyszer kitöltöd a bankkártya- és szállítási adatokat (titkosított tároló, az AI nem fér hozzá).",
                fontSize = 12.5.sp, color = if (complete) Pal.textSoft else Pal.muted, modifier = Modifier.padding(top = 3.dp), lineHeight = 17.sp
            )
            Text(shopSyncNote(), fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 3.dp), lineHeight = 16.sp)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PillButton(if (complete) "Adatok módosítása" else "Adatok megadása", { UiState.openPanel("shopProfile") }, selected = !complete)
                if (complete) PillButton("Törlés", { ShopProfile.clear(); profile = null; toast(ctx, "Az adatok törölve") })
            }
        }

        Spacer(Modifier.height(10.dp))
        SubHeader("Kosár${if (summary.itemCount > 0) " (${summary.itemCount} tétel, ${summary.storeCount} áruház)" else ""}")
        if (summary.groups.isEmpty()) {
            EmptyState("🧺", "A kosár üres", "A chatben kérheted: „Keress 1 liter 2%-os tejet és egy kávét több áruházban, és tedd a kosárba.”")
        } else {
            summary.groups.forEach { g ->
                SectionCard(modifier = Modifier.padding(bottom = 8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(g.storeName, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
                        Tag(if (g.known) "${g.count} tétel" else "külső áruház")
                    }
                    g.items.forEach { it0 ->
                        Column(Modifier.padding(top = 6.dp)) {
                            Text("${it0.qty} × ${it0.name}${if (it0.brand.isNotBlank() && !it0.name.contains(it0.brand, true)) " · ${it0.brand}" else ""}", fontSize = 13.5.sp, color = Pal.text, lineHeight = 18.sp)
                            Text(
                                (if (it0.lineTotal != null) Shop.formatMoney(it0.lineTotal, it0.currency) else "ár nélkül") +
                                    (if (it0.qty > 1 && it0.price != null) "  (${Shop.formatMoney(it0.price, it0.currency)} / db)" else ""),
                                fontSize = 12.5.sp, color = Pal.muted
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    DividerLine()
                    Spacer(Modifier.height(6.dp))
                    Text("Részösszeg: ${Shop.formatMoney(g.subtotal, g.currency)}" + (if (g.unknownPrice) " (néhány tétel ára ismeretlen)" else ""), fontSize = 12.5.sp, color = Pal.textSoft)
                    if (g.shippingKnown) Text("Kiszállítás: ${g.shippingText}", fontSize = 12.5.sp, color = Pal.textSoft)
                    Text("Összesen: ${Shop.formatMoney(g.total, g.currency)}", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong, modifier = Modifier.padding(top = 2.dp))
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val st = Shop.storeById(g.storeId)
                        if (st != null && st.cart.isNotBlank()) {
                            PillButton("Kosár megnyitása", {
                                UiState.browserUrl = st.cart
                                UiState.openPanel("browser")
                            })
                        }
                        if (g.items.any { it.url.isNotBlank() }) {
                            PillButton("Termékoldal", {
                                UiState.browserUrl = g.items.firstOrNull { it.url.isNotBlank() }?.url.orEmpty()
                                UiState.openPanel("browser")
                            })
                        }
                    }
                    if (!g.known) {
                        Text(
                            "Ehhez az áruházhoz nincs beépített kosár-összegző cím; a termékoldalakat a böngészőben megnyitva a kosárba tehetők.",
                            fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp), lineHeight = 16.sp
                        )
                    }
                }
            }
            SectionCard(color = Pal.accentSoft) {
                if (summary.mixedCurrency) {
                    summary.totals.forEach { t -> Text("Összesen: ${Shop.formatMoney(t.total, t.currency)}", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong) }
                    Text("A kosár több pénznemben tartalmaz tételeket, ezért pénznemenként külön végösszeg látszik.", fontSize = 11.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 2.dp))
                } else {
                    Text("Végösszeg: ${Shop.formatMoney(summary.grandTotal, summary.currency.ifBlank { "HUF" })}", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
                }
                Text(
                    "Fizetés: a TreeAI nem fizet. A böngészőben a „Kosár adatainak kitöltése” gomb tölti ki az űrlapokat a titkos adataiddal; a rendelést és a fizetést te hagyod jóvá.",
                    fontSize = 12.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp), lineHeight = 17.sp
                )
            }
        }

        if (basket.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GhostButton("Kosár törlése", {
                    val c = chat ?: return@GhostButton
                    Db.saveChat(c.copy(basket = emptyList(), updatedAt = System.currentTimeMillis()))
                    toast(ctx, "A kosár kiürítve")
                }, color = Pal.danger)
            }
        }
    }
}

/**
 * Titkos adatlap: a bankkártya- és szállítási adatokat EGYSZER, itt kell megadni.
 * A kártyaszám és a CVC maszkolva látszik; a mentés AndroidKeyStore kulccsal titkosítva történik,
 * és az adatok eszközön kívülre nem kerülnek. Az AI csak azt látja, hogy megvannak-e.
 */
@Composable
fun ShopProfilePanel() {
    val ctx = LocalContext.current
    val existing = remember { ShopProfile.load() }
    var cardNumber by remember { mutableStateOf(existing?.cardNumber.orEmpty()) }
    var cardName by remember { mutableStateOf(existing?.cardName.orEmpty()) }
    var expiry by remember { mutableStateOf(existing?.expiry.orEmpty()) }
    var cvc by remember { mutableStateOf(existing?.cvc.orEmpty()) }
    var fullName by remember { mutableStateOf(existing?.fullName.orEmpty()) }
    var phone by remember { mutableStateOf(existing?.phone.orEmpty()) }
    var email by remember { mutableStateOf(existing?.email.orEmpty()) }
    var postalCode by remember { mutableStateOf(existing?.postalCode.orEmpty()) }
    var city by remember { mutableStateOf(existing?.city.orEmpty()) }
    var street by remember { mutableStateOf(existing?.street.orEmpty()) }
    var note by remember { mutableStateOf(existing?.note.orEmpty()) }
    var confirmClear by remember { mutableStateOf(false) }

    PanelScaffold("Fizetési és szállítási adatok") {
        Text(
            "Ezeket az adatokat csak egyszer kell megadnod. Titkosított tárolóba kerülnek az eszközön (AndroidKeyStore kulcs, AES-256-GCM), az AI nem látja őket, és csak akkor használjuk, amikor az áruház űrlapját kitöltöd – fizetést soha nem indítunk.",
            fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp
        )
        Spacer(Modifier.height(10.dp))
        SubHeader("Bankkártya")
        SectionCard {
            Field("Kártyaszám", cardNumber, { cardNumber = it.filter { c -> c.isDigit() || c == ' ' }.take(23) }, placeholder = "1234 5678 9012 3456", secret = true, numeric = true)
            Spacer(Modifier.height(6.dp))
            Field("Kártyán szereplő név", cardName, { cardName = it }, placeholder = "PL. KOVÁCS JÁNOS")
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Field("Lejárat (HH/ÉÉ)", expiry, { expiry = it.take(7) }, modifier = Modifier.weight(1f), placeholder = "12/28")
                Field("CVC", cvc, { cvc = it.filter { c -> c.isDigit() }.take(4) }, modifier = Modifier.weight(1f), placeholder = "123", secret = true, numeric = true)
            }
        }
        Spacer(Modifier.height(10.dp))
        SubHeader("Szállítás")
        SectionCard {
            Field("Teljes név", fullName, { fullName = it }, placeholder = "Kovács János")
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Field("Postai irányítószám", postalCode, { postalCode = it.take(12) }, modifier = Modifier.weight(1f), placeholder = "1052")
                Field("Város", city, { city = it }, modifier = Modifier.weight(1f), placeholder = "Budapest")
            }
            Spacer(Modifier.height(6.dp))
            Field("Utca, házszám", street, { street = it }, placeholder = "Deák Ferenc tér 1.")
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Field("Telefon", phone, { phone = it.take(24) }, modifier = Modifier.weight(1f), placeholder = "+36 30 123 4567")
                Field("E-mail", email, { email = it }, modifier = Modifier.weight(1f), placeholder = "nev@example.com")
            }
            Spacer(Modifier.height(6.dp))
            Field("Megjegyzés a futárnak (nem kötelező)", note, { note = it }, placeholder = "pl. csengő: 12")
        }
        Spacer(Modifier.height(12.dp))
        PrimaryButton("Adatok mentése", {
            if (cardNumber.filter { it.isDigit() }.length < 12) { toast(ctx, "Adj meg egy érvényes kártyaszámot."); return@PrimaryButton }
            if (fullName.isBlank() || postalCode.isBlank() || city.isBlank() || street.isBlank()) { toast(ctx, "A szállítási név, irányítószám, város és utca kötelező."); return@PrimaryButton }
            val data = ShopProfileData(
                cardNumber = cardNumber.trim(), cardName = cardName.trim(), expiry = expiry.trim(), cvc = cvc.trim(),
                fullName = fullName.trim(), phone = phone.trim(), email = email.trim(),
                postalCode = postalCode.trim(), city = city.trim(), street = street.trim(), note = note.trim(),
                updatedAt = System.currentTimeMillis()
            )
            val ok = ShopProfile.save(data)
            if (ok) {
                toast(ctx, "Az adatok titkosítva elmentve")
                UiState.openPanel("shop")
            } else toast(ctx, "A mentés nem sikerült (a titkosított tároló nem érhető el).")
        }, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(6.dp))
        Text(shopSyncNote(existing?.updatedAt ?: 0L), fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
        Spacer(Modifier.height(4.dp))
        if (existing != null && existing.complete()) {
            Text(ShopProfile.statusLine(existing), fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
            Spacer(Modifier.height(4.dp))
            Row {
                TextButton(onClick = { confirmClear = true }) { Text("Adatok törlése", color = Pal.danger) }
            }
        }
    }
    if (confirmClear) {
        ConfirmDialog(
            title = "Törlöm a mentett adatokat?",
            text = "A kártya- és szállítási adatok véglegesen törlődnek az eszközről. A következő vásárlásnál újra meg kell adnod őket.",
            confirmLabel = "Törlés",
            onConfirm = { ShopProfile.clear(); confirmClear = false; toast(ctx, "Az adatok törölve"); UiState.openPanel("shop") },
            onDismiss = { confirmClear = false }
        )
    }
}

/* ------------------------------ mappafigyelő ------------------------------ */

/**
 * Mappafigyelők: a Storage Access Frameworkkel kiválasztott mappa új fájljait a háttér
 * (WorkManager, kb. 15 percenként) a megadott ügynökkel feldolgoztatja, és értesítést küld.
 */
@Composable
fun WatchersPanel() {
    val ctx = LocalContext.current
    var pendingUri by remember { mutableStateOf<Uri?>(null) }
    var agentId by remember { mutableStateOf(Db.BYTE_ID) }
    var instruction by remember { mutableStateOf(Watchers.DEFAULT_INSTRUCTION) }
    var patterns by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }

    DisposableEffect(Unit) {
        val prev = FolderPicker.onPicked
        FolderPicker.onPicked = { purpose, uri -> if (purpose == "watch") pendingUri = uri }
        onDispose { FolderPicker.onPicked = prev }
    }

    PanelScaffold("Mappafigyelők") {
        Text(
            "A figyelő egy általad kiválasztott mappát figyel: ha új fájl jelenik meg benne (számla, letöltött dokumentum), a kiválasztott ügynök magától feldolgozza háttérfeladatként, és értesítést kapsz. Az ellenőrzés az Android háttérütemezőjével (WorkManager) kb. 15 percenként fut; akkumulátor-kímélő módban késhet. A mappához a rendszer mappaválasztójával adsz tartós olvasási engedélyt.",
            fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp
        )
        Spacer(Modifier.height(10.dp))
        PrimaryButton("＋ Új figyelő (mappa kiválasztása)", {
            val fn = AppHost.pickFolder
            if (fn == null) toast(ctx, "A mappaválasztó most nem érhető el.") else fn("watch")
        }, modifier = Modifier.fillMaxWidth())

        val uri = pendingUri
        if (uri != null) {
            Spacer(Modifier.height(10.dp))
            SectionCard(color = Pal.accentSoft) {
                Text("Új figyelő: ${Watchers.folderNameFromUri(uri.toString())}", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
                Spacer(Modifier.height(6.dp))
                Text("Melyik ügynök dolgozza fel az új fájlokat?", fontSize = 12.5.sp, color = Pal.textSoft)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState()).padding(top = 4.dp)) {
                    Db.agents.forEach { a -> PillButton("${a.emoji} ${a.name}", { agentId = a.id }, selected = agentId == a.id) }
                }
                Spacer(Modifier.height(8.dp))
                MultiField("Mit tegyen az ügynök az új fájllal?", instruction, { instruction = it }, minLines = 3, placeholder = Watchers.DEFAULT_INSTRUCTION)
                Spacer(Modifier.height(6.dp))
                Field("Fájlminták (vesszővel, nem kötelező)", patterns, { patterns = it }, placeholder = "*.pdf, szamla*, *.jpg – üresen minden fájl")
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PrimaryButton("Figyelő mentése", {
                        val w = WatchScan.add(ctx, uri, agentId, instruction.ifBlank { Watchers.DEFAULT_INSTRUCTION }, Watchers.parsePatterns(patterns))
                        toast(ctx, "A(z) ${w.folderName.ifBlank { "mappa" }} figyelése elindult")
                        pendingUri = null
                        patterns = ""
                    })
                    GhostButton("Mégse", { pendingUri = null })
                }
            }
        }

        Spacer(Modifier.height(12.dp))
        SubHeader("Figyelők")
        if (Db.watchers.isEmpty()) {
            EmptyState("👀", "Még nincs mappafigyelő", "Válassz egy mappát (pl. Letöltések vagy egy számlák mappa), és az új fájlokat az ügynök magától feldolgozza.")
        }
        Db.watchers.forEach { w ->
            val ag = Db.agent(w.agentId)
            SectionCard(modifier = Modifier.padding(bottom = 8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(w.folderName.ifBlank { w.folderUri.takeLast(28) }, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
                    Tag(if (w.enabled) "figyel" else "kikapcsolva", color = if (w.enabled) Pal.accentSoft else Pal.surface2, textColor = if (w.enabled) Pal.accentStrong else Pal.muted)
                }
                Text("${ag?.emoji ?: ""} ${ag?.name ?: w.agentId} · ${Watchers.statusText(w)}", fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp), lineHeight = 17.sp)
                if (w.instruction.isNotBlank()) Text("Utasítás: ${w.instruction}", fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 3.dp), lineHeight = 17.sp)
                Text("Minták: ${if (w.patterns.isEmpty()) "minden fájl" else w.patterns.joinToString(", ")}", fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                if (w.lastError.isNotBlank()) Text("Hiba: ${w.lastError}", fontSize = 12.sp, color = Pal.danger, modifier = Modifier.padding(top = 2.dp))
                if (w.runs.isNotEmpty()) {
                    Text("Legutóbbi futások:", fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
                    w.runs.take(3).forEach { r ->
                        Text("• ${if (r.at > 0) fmtRelative(r.at) else ""} ${r.name}${if (r.error.isNotBlank()) " – hiba: ${r.error}" else if (r.taskId.isNotBlank()) " – feldolgozás elindítva" else ""}", fontSize = 12.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 2.dp), lineHeight = 16.sp)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PillButton(if (busy == w.id) "Ellenőrzés…" else "Ellenőrzés most", {
                        if (busy.isNotBlank()) return@PillButton
                        busy = w.id
                        AppScope.launch {
                            val msg = withContext(Dispatchers.IO) { runCatching { WatchScan.scan(ctx, w.id) }.getOrElse { "Hiba az ellenőrzés közben: ${it.message}" } }
                            busy = ""
                            toast(ctx, msg.lineSequence().firstOrNull().orEmpty().ifBlank { "Kész" })
                        }
                    })
                    PillButton(if (w.enabled) "Kikapcsolás" else "Bekapcsolás", {
                        val on = !w.enabled
                        Db.saveWatcher(w.copy(enabled = on))
                        if (on) WatchScan.schedule(ctx, w.id) else WatchScan.cancel(ctx, w.id)
                    })
                    PillButton("Törlés", {
                        WatchScan.remove(ctx, w.id)
                        toast(ctx, "A figyelő törölve")
                    })
                }
            }
        }
    }
}

/** A kosár összesítő kártyájához a kártya-modell (a chatben is ezt rajzoljuk ki). */
fun basketFromCard(json: String): BasketSummary? =
    runCatching { hu.treeai.android.core.AppJson.decodeFromString(BasketSummary.serializer(), json) }.getOrNull()

/** Egy kosárbeli tétel rövid címkéje (pl. „2 × Tej 2,8%”). */
fun basketItemLabel(it0: BasketItem): String = "${it0.qty} × ${it0.name}"

/**
 * Összesítő kosár-kártya a chatben: áruházanként a tételek (termék, márka, ár, mennyiség),
 * a kiszállítás és a végösszeg. Fizetni itt sem lehet – a rendelést a felhasználó hagyja jóvá.
 */
@Composable
fun BasketCard(json: String) {
    val sum = remember(json) { basketFromCard(json) } ?: return
    if (sum.groups.isEmpty()) return
    SectionCard(color = Pal.surface, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("🧺", fontSize = 16.sp)
            Spacer(Modifier.width(6.dp))
            Text("Összesítő kosár", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
            Tag("${sum.itemCount} tétel · ${sum.storeCount} áruház")
        }
        sum.groups.forEach { g ->
            Spacer(Modifier.height(8.dp))
            DividerLine()
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(g.storeName, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong, modifier = Modifier.weight(1f))
                Text(Shop.formatMoney(g.total, g.currency), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            }
            g.items.forEach { it0 ->
                Column(Modifier.padding(top = 4.dp)) {
                    Text("${it0.qty} × ${it0.name}", fontSize = 13.sp, color = Pal.text, lineHeight = 18.sp)
                    val bits = buildList {
                        if (it0.brand.isNotBlank() && !it0.name.contains(it0.brand, true)) add(it0.brand)
                        if (it0.price != null) add("${Shop.formatMoney(it0.price, it0.currency)} / db")
                        if (it0.lineTotal != null && it0.qty > 1) add("összesen ${Shop.formatMoney(it0.lineTotal, it0.currency)}")
                    }
                    if (bits.isNotEmpty()) Text(bits.joinToString(" · "), fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp)
                }
            }
            if (g.shippingKnown) Text("Kiszállítás: ${g.shippingText}", fontSize = 11.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp))
            if (g.unknownPrice) Text("Néhány tétel ára nem ismert.", fontSize = 11.5.sp, color = Pal.amber, modifier = Modifier.padding(top = 2.dp))
            val st = Shop.storeById(g.storeId)
            if (st != null && st.cart.isNotBlank()) {
                Row(Modifier.padding(top = 6.dp)) {
                    PillButton("${g.storeName} kosár megnyitása", {
                        UiState.browserUrl = st.cart
                        UiState.openPanel("browser")
                    })
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        DividerLine()
        Spacer(Modifier.height(6.dp))
        if (sum.mixedCurrency) {
            sum.totals.forEach { t -> Text("Összesen: ${Shop.formatMoney(t.total, t.currency)}", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong) }
        } else {
            Text("Végösszeg: ${Shop.formatMoney(sum.grandTotal, sum.currency.ifBlank { "HUF" })}", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
        }
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            PillButton("Bevásárlás panel", { UiState.openPanel("shop") })
        }
        Text(
            "A TreeAI nem fizet: a böngészőben a „Kosár adatainak kitöltése” gomb tölti ki az űrlapokat a titkos adataiddal, a rendelést te hagyod jóvá.",
            fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp), lineHeight = 16.sp
        )
    }
}

/**
 * 1.0.20 – a bevásárlási profil szinkronjának jelzése a panelen: a cím és a bankkártya a
 * szinkronkóddal titkosítva átmegy a laptop és a telefon között (ha a „Több adat szinkronja” be van
 * kapcsolva). A felhő csak a titkosított borítékot látja.
 */
private fun shopSyncNote(updatedAt: Long = 0L): String {
    val st = Db.settings.value
    val when_ = if (updatedAt > 0) " · utolsó módosítás: ${fmtDateTime(updatedAt)}" else ""
    return when {
        !st.syncMore -> "Szinkron: ki van kapcsolva – a bevásárlási profil csak ezen a telefonon van.$when_"
        st.syncCode.isBlank() -> "Szinkron: add meg a szinkronkódot a Beállításokban, hogy a profil a laptop és a telefon között átmenjen.$when_"
        st.syncMoreError.isNotBlank() -> "Szinkron: a legutóbbi több adat szinkron hibával ért véget (${st.syncMoreError}) – a profil a következő szinkronnál megy át.$when_"
        else -> "Szinkron: a profil titkosítva átmegy a laptopra és vissza (Beállítások → Adatok → Több adat szinkronja)" + (if (st.syncMoreAt > 0) " · utolsó szinkron: ${fmtDateTime(st.syncMoreAt)}" else "") + when_
    }
}
