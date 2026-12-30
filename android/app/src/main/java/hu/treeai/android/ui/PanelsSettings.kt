package hu.treeai.android.ui

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.pm.PackageManager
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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import hu.treeai.android.BuildConfig
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.data.SecurePrefs
import hu.treeai.android.sync.CloudNotes
import hu.treeai.android.update.UpdateInfo
import hu.treeai.android.update.Updater
import hu.treeai.android.remote.RelayControlService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun numText(v: Double): String = if (v == Math.floor(v) && !v.isInfinite()) v.toInt().toString() else v.toString()

@Composable
private fun NumField(label: String, value: Double, onChange: (Double) -> Unit, modifier: Modifier = Modifier, placeholder: String = "") {
    var txt by remember { mutableStateOf(numText(value)) }
    Field(label, txt, { t ->
        txt = t
        val d = t.replace(',', '.').trim().toDoubleOrNull()
        if (d != null) onChange(d)
    }, modifier = modifier, placeholder = placeholder, numeric = true)
}

@Composable
fun SettingsPanel(onlyAi: Boolean = false) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val s = Db.settings.value
    var syncBusy by remember { mutableStateOf(false) }
    var syncMsg by remember { mutableStateOf("") }
    var updBusy by remember { mutableStateOf(false) }
    var updMsg by remember { mutableStateOf("") }
    var updInfo by remember { mutableStateOf<UpdateInfo?>(null) }
    var syncCodeText by remember { mutableStateOf(s.syncCode) }

    fun runSync() {
        if (syncBusy) return
        if (syncCodeText.isBlank()) { syncMsg = "Add meg a szinkronkódot."; return }
        Db.updateSettings { it.copy(syncCode = syncCodeText.trim(), syncEnabled = true) }
        syncBusy = true; syncMsg = "Szinkronizálás…"
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { CloudNotes.sync() } }
            syncBusy = false
            r.onSuccess { res -> syncMsg = if (res.error != null) "Hiba: ${res.error}" else "Kész: ${res.pushed} feltöltve, ${res.pulled} letöltve, ${res.removed} törölve." }
            r.onFailure { syncMsg = "Hiba: ${it.message}" }
        }
    }

    fun checkUpdate() {
        if (updBusy) return
        updBusy = true; updMsg = "Frissítés keresése…"
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { Updater.check() } }
            updBusy = false
            r.onSuccess { info ->
                if (info == null) updMsg = "Naprakész (${BuildConfig.VERSION_NAME})." else { updInfo = info; updMsg = "Új verzió érhető el: ${info.version}" }
            }
            r.onFailure { updMsg = "Nem sikerült ellenőrizni: ${it.message}" }
        }
    }

    fun downloadUpdate(info: UpdateInfo) {
        updBusy = true; updMsg = "Letöltés indul…"
        scope.launch {
            val res = withContext(Dispatchers.IO) { runCatching { Updater.download(ctx, info) } }
            res.onFailure { updBusy = false; updMsg = "Nem sikerült elindítani a letöltést: ${it.message}" }
            res.onSuccess {
                updMsg = "Letöltés folyamatban…"
                var waited = 0
                while (waited < 300_000) {
                    delay(1500); waited += 1500
                    val f = Updater.apkFile(ctx, info.version)
                    if (f.exists() && f.length() > 0 && f.length() >= info.size * 0.999) break
                }
                updBusy = false
                val f = Updater.apkFile(ctx, info.version)
                if (f.exists() && f.length() > 0) {
                    updMsg = "Letöltve (${f.length() / 1024} KB) – telepítés…"
                    AppHost.installApk?.invoke(f.absolutePath)
                } else updMsg = "A letöltés nem fejeződött be. Próbáld újra."
            }
        }
    }

    PanelScaffold(if (onlyAi) "AI" else "Beállítások") {
        /* ------------------------------- modell ------------------------------- */
        SectionCard {
            Text("Modell", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PillButton("OpenAI-kompatibilis", { Db.updateSettings { it.copy(provider = "openai", baseUrl = if (it.baseUrl.contains("googleapis")) "https://api.openai.com/v1" else it.baseUrl, model = if (it.model.startsWith("gemini")) "gpt-4o-mini" else it.model) } }, selected = s.provider == "openai")
                PillButton("Gemini", { Db.updateSettings { it.copy(provider = "gemini", model = if (it.model.startsWith("gpt")) "gemini-2.0-flash" else it.model) } }, selected = s.provider == "gemini")
            }
            Spacer(Modifier.height(8.dp))
            if (s.provider == "openai") {
                Field("API végpont", s.baseUrl, { v -> Db.updateSettings { it.copy(baseUrl = v) } }, placeholder = "https://api.openai.com/v1")
                Spacer(Modifier.height(8.dp))
            }
            Field(if (s.provider == "gemini") "Gemini API kulcs" else "API kulcs", s.apiKey, { v -> Db.updateSettings { it.copy(apiKey = v.trim()) } }, secret = true, placeholder = "Ide kerül a szolgáltató kulcsa")
            Spacer(Modifier.height(8.dp))
            Field("Modell", s.model, { v -> Db.updateSettings { it.copy(model = v.trim()) } }, placeholder = if (s.provider == "gemini") "gemini-2.0-flash" else "gpt-4o-mini")
            Spacer(Modifier.height(8.dp))
            if (s.provider == "openai") {
                Field("Képmodell (generate_image)", s.imageModel, { v -> Db.updateSettings { it.copy(imageModel = v.trim()) } }, placeholder = "gpt-image-1")
                Spacer(Modifier.height(8.dp))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumField("Hőmérséklet", s.temperature, { v -> Db.updateSettings { it.copy(temperature = v.coerceIn(0.0, 2.0)) } }, Modifier.weight(1f))
                NumField("topP", s.topP, { v -> Db.updateSettings { it.copy(topP = v.coerceIn(0.0, 1.0)) } }, Modifier.weight(1f))
                NumField("Max. token", s.maxTokens.toDouble(), { v -> Db.updateSettings { it.copy(maxTokens = v.toInt().coerceIn(64, 200_000)) } }, Modifier.weight(1f))
            }
            SwitchRow("Streamelés (a válasz szavanként jelenik meg)", s.stream, { on -> Db.updateSettings { it.copy(stream = on) } })
        }

        /* ------------------------------ költség ------------------------------- */
        SectionCard {
            Text("Költség és keret", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("A modell ára USD-ben, 1 millió tokenre. Ha nem tudod, hagyd 0-n – akkor a statisztika nem számol költséget.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumField("Bemeneti ár", s.priceIn, { v -> Db.updateSettings { it.copy(priceIn = v.coerceAtLeast(0.0)) } }, Modifier.weight(1f))
                NumField("Kimeneti ár", s.priceOut, { v -> Db.updateSettings { it.copy(priceOut = v.coerceAtLeast(0.0)) } }, Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            NumField("Havi költségkeret (USD, 0 = nincs)", s.budgetLimitUsd, { v -> Db.updateSettings { it.copy(budgetLimitUsd = v.coerceAtLeast(0.0)) } })
        }

        /* ----------------------------- viselkedés ----------------------------- */
        if (!onlyAi) {
            SectionCard {
                Text("Viselkedés", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Spacer(Modifier.height(6.dp))
                MultiField("Kiegészítő rendszerutasítás (minden ügynöknek)", s.systemExtra, { v -> Db.updateSettings { it.copy(systemExtra = v) } }, minLines = 2, placeholder = "pl. Mindig magyarul válaszolj, és a végén adj egy rövid összefoglalót.")
                Spacer(Modifier.height(4.dp))
                SwitchRow("Automatikus beszélgetés-cím", s.autoTitle, { on -> Db.updateSettings { it.copy(autoTitle = on) } }, subtitle = "Az első üzenetből címet készít.")
                SwitchRow("Terv mód több lépéses kérésnél", s.planAuto, { on -> Db.updateSettings { it.copy(planAuto = on) } }, subtitle = "Előbb tervet mutat, csak jóváhagyás után dolgozik. A beírómezőnél is kapcsolható.")
                SwitchRow("Fájltudás és tudás használata", s.useKnowledge, { on -> Db.updateSettings { it.copy(useKnowledge = on) } }, subtitle = "A fájltudás, a tudás és a memória bekerül a válaszokba.")
                SwitchRow("Értesítések", s.notifications, { on -> Db.updateSettings { it.copy(notifications = on) } }, subtitle = "Szól, ha egy háttérfeladat kész, elakad vagy segítséget kér.")
                SwitchRow("Értesítési hang", s.notifySound, { on -> Db.updateSettings { it.copy(notifySound = on) } })
            }

            /* ---------------------------- szinkron ---------------------------- */
            SectionCard {
                Text("Jegyzet-szinkron (Firestore)", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text("A Firebase-projekt beépített (treeai-app), nem módosítható. A jegyzetek a laptop TreeAI-val szinkronizálódnak; mindkét eszközön ugyanazt a szinkronkódot add meg. A kód a szoba titka, ne oszd meg senkivel.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
                Spacer(Modifier.height(8.dp))
                Field("Szinkronkód", syncCodeText, { v -> syncCodeText = v; Db.updateSettings { it.copy(syncCode = v) } }, placeholder = "Telefonról laptopra is beírható kód")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 4.dp)) {
                    PillButton("Kód másolása", {
                        val code = Db.settings.value.syncCode
                        if (code.isNotBlank()) {
                            val clipboard = ctx.getSystemService(ClipboardManager::class.java)
                            clipboard?.setPrimaryClip(ClipData.newPlainText("TreeAI szinkronkód", code))
                            toast(ctx, "Szinkronkód a vágólapra másolva")
                        } else toast(ctx, "Nincs mentett szinkronkód")
                    })
                }
                if (Db.securePrefsError.value.isNotBlank()) {
                    Text("Biztonságos tárolási hiba: ${Db.securePrefsError.value}", fontSize = 12.5.sp, color = Pal.amber, modifier = Modifier.padding(top = 4.dp))
                }
                Spacer(Modifier.height(4.dp))
                SwitchRow("Szinkron bekapcsolva", s.syncEnabled, { on -> Db.updateSettings { it.copy(syncEnabled = on) } }, subtitle = "Ha ki van kapcsolva, a jegyek csak a telefonon vannak.")
                Spacer(Modifier.height(8.dp))
                SwitchRow("Távoli vezérlés engedélyezése a laptopról", s.remoteControlReceiving, { on ->
                    Db.updateSettings { it.copy(remoteControlReceiving = on) }
                    if (on) RelayControlService.start(ctx) else RelayControlService.stop(ctx)
                }, subtitle = "A párosított laptop kéréseit a telefon háttérben is figyeli; minden vezérléshez jóváhagyás kell.")
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PrimaryButton(if (syncBusy) "Szinkronizálás…" else "Szinkron most", { runSync() }, enabled = !syncBusy)
                    PillButton("Szinkronkód generálása", {
                        val code = SecurePrefs.generateSyncCode()
                        syncCodeText = code
                        Db.updateSettings { it.copy(syncCode = code, syncEnabled = true) }
                        toast(ctx, "Új kód: $code – írd be a laptopon is")
                    })
                }
                if (syncMsg.isNotBlank()) Text(syncMsg, fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 6.dp))
            }

            /* ---------------------------- frissítés --------------------------- */
            SectionCard {
                Text("Frissítés", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                SwitchRow("Automatikus frissítés", s.autoUpdate, { on -> Db.updateSettings { it.copy(autoUpdate = on) } }, subtitle = "Indításkor a háttérben keresi az új TreeAI-Android APK-t a GitHub kiadásokban.")
                Spacer(Modifier.height(6.dp))
                PrimaryButton(if (updBusy) "Keresés…" else "Frissítés keresése", { checkUpdate() }, enabled = !updBusy)
                if (updMsg.isNotBlank()) Text(updMsg, fontSize = 12.5.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 6.dp))
                Text("A frissítések a Noel-Mtf/treeai GitHub kiadásaiból jönnek (ugyanabból, mint a laptopos .exe).", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
            }

            /* ----------------------------- engedélyek -------------------------- */
            SectionCard {
                Text("Engedélyek", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                SwitchRow("Helymeghatározás engedélyezése", s.locationAllowed, { on -> Db.updateSettings { it.copy(locationAllowed = on) } }, subtitle = "Időjárás a pontos helyzeteden, útvonaltervezés, közeli helyek.")
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    PillButton("📍 Hely", { scope.launch { val ok = AppHost.requestLocationPermission?.invoke() ?: false; toast(ctx, if (ok) "Helyengedély megadva" else "Helyengedély nélkül nem működik az időjárás") } })
                    PillButton("🎤 Mikrofon", { scope.launch { val ok = AppHost.requestMicPermission?.invoke() ?: false; toast(ctx, if (ok) "Mikrofonengedély megadva" else "Mikrofonengedély nélkül nincs beszédleírás") } })
                    PillButton("🔔 Értesítés", { scope.launch { val ok = AppHost.requestNotificationPermission?.invoke() ?: false; toast(ctx, if (ok) "Értesítés engedélyezve" else "Értesítés nélkül nem szól, ha kész a feladat") } })
                }
                Spacer(Modifier.height(6.dp))
                val grants = listOf(
                    "Hely" to (ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED),
                    "Mikrofon" to (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED),
                    "Naptár" to (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED),
                    "Telefon" to (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED)
                )
                Text(grants.joinToString("  ·  ") { (n, ok) -> "$n: ${if (ok) "✅" else "–"}" }, fontSize = 12.sp, color = Pal.muted)
            }
        }

        /* ------------------------------ névjegy ------------------------------- */
        SectionCard {
            Text("Névjegy", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("TreeAI Android ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})", fontSize = 13.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp))
            Text("A laptop TreeAI 0.3.2 távoli eléréséhez és a Firebase átjáróhoz csatlakozik. A TreeBit és a TreeByte a saját API-kulcsoddal dolgozik; a kulcs csak ezen a telefonon, a TreeAI saját mappájában van tárolva.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 4.dp))
            Text("Tárolt beállítások: ${fmtDateTime(Kv.getLong("installedAt", 0L).takeIf { it > 0 } ?: System.currentTimeMillis())}", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
        }
    }

    updInfo?.let { info ->
        AlertDialog(
            onDismissRequest = { updInfo = null }, containerColor = Pal.surface,
            title = { Text("Új verzió: ${info.version}", color = Pal.text, fontWeight = FontWeight.SemiBold) },
            text = {
                Column {
                    Text("Méret: ${info.size / 1024} KB${if (info.publishedAt.isNotBlank()) " · ${info.publishedAt.take(10)}" else ""}", fontSize = 12.5.sp, color = Pal.muted)
                    Spacer(Modifier.height(8.dp))
                    Text(info.notes.take(1500).ifBlank { "Új TreeAI Android kiadás." }, fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp)
                }
            },
            confirmButton = { TextButton(onClick = { updInfo = null; downloadUpdate(info) }) { Text("Letöltés", color = Pal.accent, fontWeight = FontWeight.SemiBold) } },
            dismissButton = { TextButton(onClick = { updInfo = null }) { Text("Most nem", color = Pal.muted) } }
        )
    }
}
