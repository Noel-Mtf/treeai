package hu.treeai.android.ui

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.provider.Settings as ASettings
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
import androidx.compose.material3.Slider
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import hu.treeai.android.BuildConfig
import hu.treeai.android.FloatingBubbleService
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.data.SecurePrefs
import hu.treeai.android.data.SecretStore
import hu.treeai.android.llm.Providers
import hu.treeai.android.llm.SpeechStt
import hu.treeai.android.sync.CloudBrowser
import hu.treeai.android.sync.CloudChats
import hu.treeai.android.sync.CloudDocs
import hu.treeai.android.sync.CloudMemory
import hu.treeai.android.sync.CloudMore
import hu.treeai.android.sync.CloudNotes
import hu.treeai.android.sync.MoreForeign
import hu.treeai.android.sync.CloudSettings
import hu.treeai.android.update.UpdateInfo
import hu.treeai.android.update.Updater
import hu.treeai.android.remote.RelayControlService
import hu.treeai.android.remote.TreeAiAccessibilityService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull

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
            val r = withContext(Dispatchers.IO) { runCatching {
                val notes = CloudNotes.sync()
                val st = Db.settings.value
                val chats = if (st.syncChats) CloudChats.sync() else null
                val sets = if (st.syncSettings) CloudSettings.sync() else null
                val docs = CloudDocs.sync()
                val mem = if (st.memorySync) CloudMemory.sync() else null
                val br = if (st.browserSync) CloudBrowser.sync(code = st.syncCode.trim()) else null
                val more = if (st.syncMore) CloudMore.sync() else null
                SyncAll(notes, chats, sets, docs, mem, br, more)
            } }
            syncBusy = false
            r.onSuccess { all ->
                val notes = all.notes; val chats = all.chats; val sets = all.sets; val docs = all.docs; val mem = all.mem; val br = all.browser
                val parts = ArrayList<String>()
                parts.add(if (notes.error.isNotBlank()) "jegyzet: hiba – ${notes.error}" else "jegyzet: ${notes.pushed} fel, ${notes.pulled} le, ${notes.removed} törölve")
                if (chats != null) parts.add(if (chats.error.isNotBlank()) "beszélgetés: hiba – ${chats.error}" else "beszélgetés: ${chats.pushed} fel, ${chats.pulled} le, ${chats.removed} törölve")
                if (sets != null) parts.add(if (sets.error.isNotBlank()) "beállítás: hiba – ${sets.error}" else "beállítás: ${sets.pushed} fel, ${sets.pulled} le")
                parts.add(if (docs.error.isNotBlank()) "dokumentum: hiba – ${docs.error}" else "dokumentum: ${docs.pushed} fel, ${docs.pulled} le, ${docs.removed} törölve")
                if (mem != null) parts.add(if (mem.error.isNotBlank()) "memória: hiba – ${mem.error}" else "memória: ${mem.pushed} fel, ${mem.pulled} le, ${mem.removed} törölve")
                if (br != null) parts.add(if (br.error.isNotBlank()) "böngésző: hiba – ${br.error}" else "böngésző: ${br.pushed} fel, ${br.pulled} le, ${br.changed.size} módosítva")
                if (all.more != null) parts.add(if (all.more.error.isNotBlank()) "több adat: hiba – ${all.more.error}" else "több adat: ${all.more.pushed} fel, ${all.more.pulled} le, ${all.more.removed} törölve")
                Db.updateSettings { it.copy(
                    chatSyncAt = if (chats != null && chats.error.isBlank()) System.currentTimeMillis() else it.chatSyncAt,
                    chatSyncError = chats?.error ?: "",
                    settingsSyncAt = if (sets != null && sets.error.isBlank()) System.currentTimeMillis() else it.settingsSyncAt,
                    settingsSyncError = sets?.error ?: "",
                    docsSyncAt = if (docs.error.isBlank()) System.currentTimeMillis() else it.docsSyncAt,
                    docsSyncError = docs.error,
                    memorySyncAt = if (mem != null && mem.error.isBlank()) System.currentTimeMillis() else it.memorySyncAt,
                    memorySyncError = mem?.error ?: "",
                    browserSyncAt = if (br != null && br.error.isBlank()) System.currentTimeMillis() else it.browserSyncAt,
                    browserSyncError = br?.error ?: "",
                    syncMoreAt = if (all.more != null && all.more.ok) all.more.at else it.syncMoreAt,
                    syncMorePushed = all.more?.pushed ?: it.syncMorePushed,
                    syncMorePulled = all.more?.pulled ?: it.syncMorePulled,
                    syncMoreRemoved = all.more?.removed ?: it.syncMoreRemoved,
                    syncMoreSkipped = all.more?.skipped ?: it.syncMoreSkipped,
                    syncMoreError = all.more?.error ?: ""
                ) }
                syncMsg = "Kész – " + parts.joinToString(" · ")
            }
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
            Text("Válaszd ki a szolgáltatót, és csak az API-kulcsot kell beírnod – a végpontot és a kész modelllistát a TreeAI hozza. A szolgáltatónkénti kulcsok titkosítva, a telefon kulcstárában maradnak, így váltáskor nem kell újra beírni őket.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(8.dp))
            val active = Providers.presetOf(s)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Providers.presets.forEach { p ->
                    PillButton(p.name, {
                        // a most látható kulcs mentése a régi szolgáltatóhoz, majd váltás az újra
                        val curKey = s.apiKey.trim()
                        if (curKey.isNotBlank()) SecretStore.setProviderKey(active.id, curKey)
                        val newKey = SecretStore.providerKey(p.id)
                        Db.updateSettings { st ->
                            val keepModel = st.model.isNotBlank() && (p.models.isEmpty() || p.models.contains(st.model))
                            st.copy(
                                preset = p.id,
                                provider = if (p.type == "gemini") "gemini" else "openai",
                                model = if (keepModel) st.model else (p.models.firstOrNull() ?: ""),
                                apiKey = newKey
                            )
                        }
                    }, selected = active.id == p.id)
                }
            }
            if (active.note.isNotBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(active.note, fontSize = 12.sp, color = Pal.textSoft, lineHeight = 16.sp)
            }
            Spacer(Modifier.height(8.dp))
            if (Providers.needsKey(active.id)) {
                var keyText by remember(active.id) { mutableStateOf(Providers.keyFor(s, active.id)) }
                Field(active.name + " API kulcs", keyText, { v ->
                    keyText = v.trim()
                    SecretStore.setProviderKey(active.id, v.trim())
                    Db.updateSettings { it.copy(apiKey = v.trim()) }
                }, secret = true, placeholder = "Ide kerül a szolgáltató kulcsa (titkosítva tárolva)")
                Spacer(Modifier.height(6.dp))
                if (active.keyUrl.isNotBlank()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton("Kulcs kérése (ingyenes)", { openUrl(ctx, active.keyUrl) })
                }
                Spacer(Modifier.height(8.dp))
            }
            if (active.id == "custom" || active.id == "ollama" || active.id == "lmstudio") {
                Field("API végpont (base URL)", s.baseUrl, { v -> Db.updateSettings { it.copy(baseUrl = v) } }, placeholder = if (active.id == "custom") "https://api.openai.com/v1" else active.baseUrl)
                Spacer(Modifier.height(8.dp))
            } else {
                Text("Végpont: ${active.baseUrl}", fontSize = 12.sp, color = Pal.muted)
                Spacer(Modifier.height(8.dp))
            }
            if (active.models.isNotEmpty()) {
                Text("Kész modellek (koppints a választáshoz):", fontSize = 12.sp, color = Pal.muted)
                Spacer(Modifier.height(4.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    active.models.forEach { m ->
                        PillButton(m, { Db.updateSettings { it.copy(model = m) } }, selected = s.model == m)
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            Field("Modell (kézzel is átírható)", s.model, { v -> Db.updateSettings { it.copy(model = v.trim()) } }, placeholder = active.models.firstOrNull() ?: "gpt-4o-mini")
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumField("Hőmérséklet", s.temperature, { v -> Db.updateSettings { it.copy(temperature = v.coerceIn(0.0, 2.0)) } }, Modifier.weight(1f))
                NumField("topP", s.topP, { v -> Db.updateSettings { it.copy(topP = v.coerceIn(0.0, 1.0)) } }, Modifier.weight(1f))
                NumField("Max. token", s.maxTokens.toDouble(), { v -> Db.updateSettings { it.copy(maxTokens = v.toInt().coerceIn(64, 200_000)) } }, Modifier.weight(1f))
            }
            SwitchRow("Streamelés (a válasz szavanként jelenik meg)", s.stream, { on -> Db.updateSettings { it.copy(stream = on) } })
        }

        /* ------------------------------ TreeAI Live --------------------------- */
        if (!onlyAi) SectionCard {
            Text("TreeAI Live", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("Élő hanghívás a megnyitott beszélgetéssel, ugyanazzal a modellel és eszközökkel.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
            Spacer(Modifier.height(8.dp))
            Text("Nyelv", fontSize = 12.5.sp, color = Pal.muted)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("auto" to "Automatikus", "hu-HU" to "Magyar", "en-US" to "English", "de-DE" to "Deutsch", "fr-FR" to "Français", "es-ES" to "Español").forEach { (code, label) -> PillButton(label, { Db.updateSettings { it.copy(liveLang = code) } }, selected = s.liveLang == code) }
            }
            Spacer(Modifier.height(8.dp))
            Field("TTS hang neve (üres = alapértelmezett)", s.liveVoice, { v -> Db.updateSettings { it.copy(liveVoice = v.trim()) } }, placeholder = "A rendszer TextToSpeech hangneve")
            Spacer(Modifier.height(8.dp))
            Text("Automatikus lerakás csend után: ${s.liveAutoHangupSec.coerceIn(60, 120)} mp", fontSize = 12.5.sp, color = Pal.textSoft)
            Slider(value = s.liveAutoHangupSec.coerceIn(60, 120).toFloat(), onValueChange = { value -> Db.updateSettings { it.copy(liveAutoHangupSec = value.toInt().coerceIn(60, 120)) } }, valueRange = 60f..120f, steps = 3)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { listOf(60, 75, 90).forEach { v -> PillButton("$v mp", { Db.updateSettings { it.copy(liveAutoHangupSec = v) } }, selected = s.liveAutoHangupSec == v) } }
            SwitchRow("Kamera alapból bekapcsolva", s.liveCameraDefault, { on -> Db.updateSettings { it.copy(liveCameraDefault = on) } })
            SwitchRow("Kihangosítás alapból bekapcsolva", s.liveSpeakerDefault, { on -> Db.updateSettings { it.copy(liveSpeakerDefault = on) } })
        }

        /* --------------------------- beszédleírás (1.0.24) -------------------- */
        SectionCard {
            Text("Beszédleírás (hang → szöveg)", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("A hangfájlok átirata (media_transcribe) ehhez fordul. Sorrend: a saját kulcsod (ha megadod) → a beépített ingyenes kulcs (Cloudflare Whisper, tartaléka a Groq Whisper) → a Modell fül szolgáltatójának kulcsa. A TreeAI Live hívás és a diktálás a telefon saját, ingyenes beszédfelismerését használja, kulcs nélkül.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(8.dp))
            var keyTick by remember { mutableStateOf(0) }
            var keyText by remember { mutableStateOf("") }
            var keyMsg by remember { mutableStateOf("") }
            val st = remember(keyTick, s.speechBaseUrl, s.speechModel, s.provider, s.preset, s.model, s.apiKey, s.baseUrl) { SpeechStt.status(s) }
            Text(
                "Beszédleírás: " + (if (st.ready) st.routeLabel else "Nincs kulcs"),
                fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                color = if (st.ready) Pal.accent else Pal.danger
            )
            Spacer(Modifier.height(4.dp))
            val hint = when (st.route) {
                "own" -> "Most a saját kulcsod dolgozik – ez mindig elsőbbséget élvez a beépített kulccsal szemben."
                "builtin" -> "Most a beépített ingyenes kulcs dolgozik (Cloudflare Whisper, napi ingyenes kerettel; ha ez elfogy, a beépített Groq tartalék lép be). Saját kulcs megadásával azonnal a tiéd lép előre."
                "groq" -> "Most a beépített ingyenes tartalék dolgozik (Groq Whisper, óránként 30 perc / naponta kb. 2 óra ingyenes keret), mert a Cloudflare éppen nem volt elérhető. Saját kulcs megadásával azonnal a tiéd lép előre."
                "provider" -> "Most a Modell fülön beállított szolgáltató kulcsa dolgozik. Saját kulcs megadásával ez felülírható."
                else -> "Nincs elérhető kulcs: a beépített ingyenes kulcs ebben a buildben nincs beállítva, és saját kulcs sincs megadva. Adj meg saját kulcsot (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató), vagy használd a rendszer beszédfelismerését."
            }
            Text(hint, fontSize = 12.sp, color = Pal.textSoft, lineHeight = 16.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(8.dp))
            Field("Saját beszédleírás-kulcs (opcionális)", keyText, { keyText = it.trim() }, secret = true, placeholder = if (st.hasOwnKey) "Kulcs mentve – hagyd üresen, vagy írj be újat a cseréhez" else "sk-… (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató)")
            Text("A saját kulcs mindig felülírja a beépítettet. A kulcsot a telefon titkos tárolója őrzi, és a felület soha nem mutatja vissza.", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(6.dp))
            Field("Saját végpont (opcionális)", s.speechBaseUrl, { v -> Db.updateSettings { it.copy(speechBaseUrl = v.trim()) } }, placeholder = "https://api.openai.com/v1")
            Text("Üresen hagyva: OpenAI. Groq: https://api.groq.com/openai/v1", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(6.dp))
            Field("Beszédleírás modellje (saját kulcshoz)", s.speechModel, { v -> Db.updateSettings { it.copy(speechModel = v.trim()) } }, placeholder = "whisper-1")
            Text("OpenAI: whisper-1; Groq: whisper-large-v3-turbo; más szolgáltatónál a saját modellneve.", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PillButton("Saját kulcs mentése", {
                    if (keyText.isBlank()) {
                        keyMsg = "Írd be a saját beszédleírás-kulcsot."
                    } else {
                        SpeechStt.setOwnKey(keyText)
                        keyText = ""
                        keyTick++
                        keyMsg = "A saját beszédleírás-kulcs mentve – mostantól ez lesz használatban."
                    }
                }, selected = true)
                PillButton("Saját kulcs törlése", {
                    SpeechStt.clearOwnKey()
                    keyTick++
                    keyMsg = "A saját kulcs törölve."
                }, enabled = st.hasOwnKey)
            }
            if (keyMsg.isNotBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(keyMsg, fontSize = 12.sp, color = Pal.textSoft)
            }
        }

        /* --------------------------- ügynök viselkedés ------------------------ */
        SectionCard {
            Text("Ügynök viselkedés", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("Hogyan dolgozzon a TreeBit és a TreeByte.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(4.dp))
            SwitchRow("Ne kérdezz, csak csináld", s.justDo, { on -> Db.updateSettings { it.copy(justDo = on) } }, subtitle = "Nagyobb kérésnél sem kér tervet jóváhagyásra: azonnal nekilát. Fizetés, bankkártya és titkos adat kérése előtt ilyenkor is megáll.")
            SwitchRow("Önellenőrzés és újrapróbálás", s.selfVerify, { on -> Db.updateSettings { it.copy(selfVerify = on) } }, subtitle = "Minden fájl- és eszközlépés után ellenőrzi, hogy tényleg elkészült-e, és ha nem, magától javítja.")
            SwitchRow("Automatikus memória", s.memoryAuto, { on -> Db.updateSettings { it.copy(memoryAuto = on) } }, subtitle = "A beszélgetésből magától kiemeli a hosszú távon fontos tényeket (neved, preferenciáid, szokásaid).")
        }

        /* ----------------------------- képgenerálás --------------------------- */
        SectionCard {
            Text("Kép generálása", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("A chatben kért képek (generate_image) és a Festés panel képgenerálása ezt használja. Válassz külön kép szolgáltatót és képmodellt; ha az „Automatikus”, akkor a chat szolgáltatójáét.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(8.dp))
            val imgPreset = s.imagePreset.trim()
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PillButton("Automatikus", { Db.updateSettings { it.copy(imagePreset = "", imageModel = "") } }, selected = imgPreset.isBlank())
                Providers.presets.filter { it.imageModels.isNotEmpty() }.forEach { p ->
                    PillButton(p.name, { Db.updateSettings { it.copy(imagePreset = p.id, imageModel = Providers.modelRef(p.id, p.imageModels.first())) } }, selected = imgPreset == p.id)
                }
            }
            Spacer(Modifier.height(8.dp))
            val imgOpts = Providers.allImageModels().filter { imgPreset.isBlank() || it.preset == imgPreset }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                imgOpts.forEach { o ->
                    PillButton(o.provider + " – " + o.model, { Db.updateSettings { it.copy(imagePreset = o.preset, imageModel = o.ref) } }, selected = s.imageModel == o.ref)
                }
            }
            Spacer(Modifier.height(6.dp))
            val curImg = Providers.resolveImage(s, "")
            Text("Jelenlegi képmodell: ${curImg.preset.name} – ${curImg.model}" + if (Providers.needsKey(curImg.preset.id) && curImg.apiKey.isBlank()) " (nincs hozzá API-kulcs!)" else "", fontSize = 12.sp, color = if (Providers.needsKey(curImg.preset.id) && curImg.apiKey.isBlank()) Pal.danger else Pal.muted)
            Spacer(Modifier.height(8.dp))
            Field("Képmodell (kézzel, „szolgáltató|modell” is lehet)", s.imageModel, { v -> Db.updateSettings { it.copy(imageModel = v.trim()) } }, placeholder = "pl. openai|gpt-image-1, gemini|gemini-2.5-flash-image, nvidia|black-forest-labs/flux.1-dev")
            Spacer(Modifier.height(8.dp))
            Field("Kép végpont felülírása (opcionális)", s.imageBaseUrl, { v -> Db.updateSettings { it.copy(imageBaseUrl = v.trim()) } }, placeholder = "üresen a szolgáltató végpontja")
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

            /* ------------------------ Quick Chat buborék ---------------------- */
            SectionCard {
                Text("Quick Chat buborék", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text("A Quick Chat összecsukva egy lebegő körként más appok fölött is ott marad; koppintásra újra megnyílik. Húzd a körre az ujjad a mozgatáshoz.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp))
                Spacer(Modifier.height(4.dp))
                SwitchRow("Lebegő buborék megjelenítése", s.quickBubble, { on ->
                    Db.updateSettings { it.copy(quickBubble = on, prefsUpdatedAt = System.currentTimeMillis()) }
                    if (on) {
                        if (FloatingBubbleService.canDraw(ctx)) FloatingBubbleService.start(ctx)
                        else { toast(ctx, "Engedély kell: engedélyezd a TreeAI-t az „Egyéb alkalmazások fölött” listában"); FloatingBubbleService.requestPermission(ctx) }
                    } else FloatingBubbleService.stop(ctx)
                }, subtitle = "Más appok fölött is látszik, amíg a Quick Chat be van csukva.")
                Spacer(Modifier.height(6.dp))
                val sizePx = s.quickBubbleSize.coerceIn(40, 84)
                val opPx = s.quickBubbleOpacity.coerceIn(0.3, 1.0).toFloat()
                var sizeV by remember { mutableStateOf(sizePx.toFloat()) }
                var opV by remember { mutableStateOf(opPx) }
                Text("Buborék mérete: ${sizeV.toInt()} dp", fontSize = 12.5.sp, color = Pal.textSoft)
                Slider(value = sizeV, onValueChange = { sizeV = it }, valueRange = 40f..84f, onValueChangeFinished = {
                    Db.updateSettings { it.copy(quickBubbleSize = sizeV.toInt().coerceIn(40, 84), prefsUpdatedAt = System.currentTimeMillis()) }
                    FloatingBubbleService.refresh(ctx)
                })
                Text("Átlátszóság: ${(opV * 100).toInt()}%", fontSize = 12.5.sp, color = Pal.textSoft)
                Slider(value = opV, onValueChange = { opV = it }, valueRange = 0.3f..1.0f, onValueChangeFinished = {
                    Db.updateSettings { it.copy(quickBubbleOpacity = opV.toDouble().coerceIn(0.3, 1.0), prefsUpdatedAt = System.currentTimeMillis()) }
                    FloatingBubbleService.refresh(ctx)
                })
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton("Alaphelyzet", {
                        Db.updateSettings { it.copy(quickBubbleSize = 56, quickBubbleOpacity = 0.92, prefsUpdatedAt = System.currentTimeMillis()) }
                        sizeV = 56f; opV = 0.92f
                        FloatingBubbleService.refresh(ctx)
                        toast(ctx, "Buborék visszaállítva (56 dp, 92%)")
                    })
                    PillButton("Engedély", { FloatingBubbleService.requestPermission(ctx) })
                }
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
                SwitchRow("Beszélgetések szinkronja", s.syncChats, { on -> Db.updateSettings { it.copy(syncChats = on) } }, subtitle = "A beszélgetések (üzenetek, cím, modellválasztás) titkosítva átmennek a laptopra és vissza. A csatolmányok csak névvel, tartalom nélkül.")
                SwitchRow("Beállítások és API-kulcsok szinkronja", s.syncSettings, { on -> Db.updateSettings { it.copy(syncSettings = on) } }, subtitle = "A szolgáltatói API-kulcsok és a modell-beállítások titkosítva átmennek a laptopra. A bejelentkezési tokenek nem.")
                SwitchRow("Memória szinkronja", s.memorySync, { on -> Db.updateSettings { it.copy(memorySync = on) } }, subtitle = "A TreeBit és a TreeByte hosszú távú memóriája titkosítva átmegy a laptopra és vissza.")
                SwitchRow("Böngésző szinkronja", s.browserSync, { on -> Db.updateSettings { it.copy(browserSync = on) } }, subtitle = "A beépített böngésző előzményei, könyvjelzői, beállításai és a jelszótára titkosítva átmegy a laptopra és vissza.")
                Spacer(Modifier.height(8.dp))
                Text("Több adat szinkronja", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text("A laptop és a telefon között titkosítva járnak át: ügynökök, csapattábla, ütemezések, mappafigyelők, makrók, tudásbázis, háttérfeladatok, MCP OAuth-állapot (a tokenek is), a projektek és a WebPages / Játékok / TreeD / TreeApps nyilvántartása, a megnyitott fájlok, a szerkesztő-dokumentumok, a visszavonás-napló, a statisztika, a bevásárlási profil és a Quick Chat beállításai. A munkamappák fájljai nem mennek fel, csak a nyilvántartás; a másik eszköz adatai eszközönként külön jelennek meg.", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp)
                SwitchRow("Több adat szinkronja", s.syncMore, { on -> Db.updateSettings { it.copy(syncMore = on) } })
                val moreNames = listOf("agents" to "Ügynökök", "team" to "Csapattábla", "schedules" to "Ütemezések", "watchers" to "Mappafigyelők", "macros" to "Makrók", "knowledge" to "Tudásbázis", "tasks" to "Háttérfeladatok", "mcpauth" to "MCP OAuth-állapot (tokenek)", "projects" to "Projektek", "pages" to "WebPages oldalak (laptop)", "games" to "Játékok (laptop)", "treed" to "TreeD munkák (laptop)", "apps" to "TreeApps alkalmazások (laptop)", "editordocs" to "Szerkesztő-dokumentumok", "openfiles" to "Megnyitott fájlok", "undolog" to "Visszavonás-napló", "stats" to "Token- és költségstatisztika", "shop" to "Bevásárlási profil", "prefs" to "Quick Chat és panelek")
                moreNames.forEach { (id, title) -> SwitchRow(title, id !in s.syncMoreDisabled, { on -> Db.updateSettings { st -> st.copy(syncMoreDisabled = if (on) st.syncMoreDisabled - id else (st.syncMoreDisabled + id).distinct()) } }) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    PillButton("Mindent szinkronizál", { Db.updateSettings { it.copy(syncMoreDisabled = emptyList()) } })
                    PrimaryButton("Szinkron most", { scope.launch {
                        val r = withContext(Dispatchers.IO) { runCatching { CloudMore.syncNow() } }.getOrNull()
                        if (r != null) Db.updateSettings { st -> st.copy(syncMoreAt = if (r.ok) r.at else st.syncMoreAt, syncMorePushed = r.pushed, syncMorePulled = r.pulled, syncMoreRemoved = r.removed, syncMoreSkipped = r.skipped, syncMoreError = r.error) }
                        toast(ctx, if (r == null) "A szinkron nem sikerült." else if (!r.ok) "Hiba: ${r.error}" else "Több adat: ${r.pushed} fel, ${r.pulled} le, ${r.removed} törölve")
                    } })
                }
                Text("Utolsó szinkron: ${if (s.syncMoreAt > 0) fmtDateTime(s.syncMoreAt) else "még nem volt"} · fel: ${s.syncMorePushed} · le: ${s.syncMorePulled} · törölve: ${s.syncMoreRemoved} · kihagyva: ${s.syncMoreSkipped}" + if (s.syncMoreError.isNotBlank()) " · hiba: ${s.syncMoreError}" else "", fontSize = 12.sp, color = if (s.syncMoreError.isBlank()) Pal.muted else Pal.amber, modifier = Modifier.padding(top = 4.dp))
                ForeignBlock()
                if (s.browserSyncAt > 0L || s.browserSyncError.isNotBlank()) Text(
                    "Böngésző-szinkron: " + (if (s.browserSyncError.isNotBlank()) "hiba – ${s.browserSyncError}" else "utolsó sikeres: ${fmtDateTime(s.browserSyncAt)}"),
                    fontSize = 12.sp, color = if (s.browserSyncError.isNotBlank()) Pal.amber else Pal.muted, modifier = Modifier.padding(top = 2.dp)
                )
                if (s.chatSyncAt > 0L || s.chatSyncError.isNotBlank()) Text(
                    "Beszélgetés-szinkron: " + (if (s.chatSyncError.isNotBlank()) "hiba – ${s.chatSyncError}" else "utolsó sikeres: ${fmtDateTime(s.chatSyncAt)}"),
                    fontSize = 12.sp, color = if (s.chatSyncError.isNotBlank()) Pal.amber else Pal.muted, modifier = Modifier.padding(top = 4.dp)
                )
                if (s.settingsSyncAt > 0L || s.settingsSyncError.isNotBlank()) Text(
                    "Beállítás-szinkron: " + (if (s.settingsSyncError.isNotBlank()) "hiba – ${s.settingsSyncError}" else "utolsó sikeres: ${fmtDateTime(s.settingsSyncAt)}"),
                    fontSize = 12.sp, color = if (s.settingsSyncError.isNotBlank()) Pal.amber else Pal.muted, modifier = Modifier.padding(top = 2.dp)
                )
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
                if (s.memorySyncAt > 0L || s.memorySyncError.isNotBlank()) Text(
                    "Memória-szinkron: " + (if (s.memorySyncError.isNotBlank()) "hiba – ${s.memorySyncError}" else "utolsó sikeres: ${fmtDateTime(s.memorySyncAt)}"),
                    fontSize = 12.sp, color = if (s.memorySyncError.isNotBlank()) Pal.amber else Pal.muted, modifier = Modifier.padding(top = 4.dp)
                )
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
                Spacer(Modifier.height(8.dp))
                val accOn = TreeAiAccessibilityService.instance != null
                Text("Kisegítő szolgáltatás (képernyővezérlés, koppintás, szövegbeírás a telefonon): ${if (accOn) "bekapcsolva ✅" else "kikapcsolva"} – a Távoli vezérléshez és a telefonos AI-eszközökhöz kell.", fontSize = 12.sp, color = if (accOn) Pal.muted else Pal.textSoft, lineHeight = 16.sp)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton(if (accOn) "Kisegítő szolgáltatás beállításai" else "Kisegítő szolgáltatás bekapcsolása", {
                        runCatching { ctx.startActivity(Intent(ASettings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    })
                }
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

private data class SyncAll(
    val notes: CloudNotes.Result,
    val chats: CloudChats.Result?,
    val sets: CloudSettings.SyncResult?,
    val docs: CloudDocs.Result,
    val mem: CloudMemory.Result?,
    val browser: CloudBrowser.SyncResult? = null,
    val more: CloudMore.Result? = null
)

/* ------------------------- 1.0.20 – Más eszközről ------------------------- */
private fun deviceLabel(d: String): String = when (d.lowercase()) {
    "android" -> "Android telefon"; "desktop" -> "Laptop"; "" -> "másik eszköz"; else -> d
}

/** Egy sor olvasható összefoglalója a másik eszközről érkezett adatból (típusonként más mezők). */
private fun foreignLine(item: String, d: kotlinx.serialization.json.JsonObject): String {
    fun str(k: String) = (d[k] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull.orEmpty()
    fun long(k: String) = (d[k] as? kotlinx.serialization.json.JsonPrimitive)?.longOrNull ?: 0L
    fun bool(k: String) = (d[k] as? kotlinx.serialization.json.JsonPrimitive)?.booleanOrNull == true
    val dev = deviceLabel(str("device"))
    return when (item) {
        "stats" -> {
            val msgs = (d["messages"] as? kotlinx.serialization.json.JsonObject)?.get("total")?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.longOrNull } ?: 0L
            val conv = long("conversations"); val tools = long("toolCalls")
            val cost = ((d["cost"] as? kotlinx.serialization.json.JsonObject)?.get("spentUsd") as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull.orEmpty()
            "$dev: $conv beszélgetés, $msgs üzenet, $tools eszközhívás" + (if (cost.isNotBlank()) ", $cost USD ebben a hónapban" else "")
        }
        "undolog" -> "${str("label").ifBlank { str("name").ifBlank { str("id") } }} – ${str("kind")}" + (if (bool("reverted")) " (visszavonva)" else "") + " · $dev"
        "openfiles", "projects", "pages", "games", "treed", "apps", "editordocs" -> {
            val n = str("name").ifBlank { str("title") }.ifBlank { str("id") }
            val sz = long("size"); n + (if (sz > 0) " · " + (if (sz >= 1024) "${sz / 1024} kB" else "$sz B") else "") + " · $dev"
        }
        "mcpauth" -> (str("name").ifBlank { str("id") }) + " · token " + (if (str("accessToken").isNotBlank() || ((d["token"] as? kotlinx.serialization.json.JsonObject)?.get("access_token")?.toString()?.length ?: 2) > 2) "megvan" else "nincs")
        else -> str("name").ifBlank { str("title") }.ifBlank { str("id") } + " · $dev"
    }
}

/**
 * „Más eszközről” blokk a Beállítások → Adatok fülön: a laptopról szinkronizált nyilvántartások
 * (projektek, WebPages, Játékok, TreeD, TreeApps, megnyitott fájlok, szerkesztő-dokumentumok,
 * visszavonás-napló, statisztika). Csak megjelenítésre vannak – a telefon saját adatait nem írják
 * felül, és változtatás nélkül kerülnek vissza a felhőbe.
 */
@Composable
private fun ForeignBlock() {
    val rev = MoreForeign.rev // feliratkozás: szinkron után azonnal frissül
    val all = remember(rev) { MoreForeign.all() }
    val total = all.values.sumOf { it.size }
    Spacer(Modifier.height(10.dp))
    Text("Más eszközről (laptop)", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
    Text("A laptopról szinkronizált adatok – itt csak megjelenítésre, a telefon saját adatait nem írják felül. Ha a laptopon törlöd őket, innen is eltűnnek.", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp)
    if (total == 0) {
        Text("Még nem érkezett adat a laptopról. Kapcsold be a „Több adat szinkronját” mindkét eszközön ugyanazzal a szinkronkóddal, majd nyomd meg a „Szinkron most” gombot.", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 4.dp))
        return
    }
    val titles = listOf("projects" to "Projektek", "pages" to "WebPages oldalak", "games" to "Játékok", "treed" to "TreeD munkák", "apps" to "TreeApps alkalmazások", "editordocs" to "Szerkesztő-dokumentumok", "openfiles" to "Megnyitott fájlok", "undolog" to "Visszavonás-napló", "stats" to "Statisztika")
    Column(Modifier.fillMaxWidth().padding(top = 4.dp)) {
        for ((id, title) in titles) {
            val rows = all[id] ?: continue
            if (rows.isEmpty()) continue
            Text("$title (${rows.size})", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = Pal.textSoft, modifier = Modifier.padding(top = 4.dp))
            for (r in rows.sortedByDescending { it.updatedAt }.take(6)) Text("· " + foreignLine(id, r.data), fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (rows.size > 6) Text("… és még ${rows.size - 6}", fontSize = 12.sp, color = Pal.muted)
        }
        Spacer(Modifier.height(6.dp))
        PillButton("Más eszközről érkezett adatok elrejtése", { MoreForeign.clear() })
        Text("Ez csak a telefonon lévő másolatot törli; a laptopon és a felhőben az adatok megmaradnak, a következő szinkron újra letölti őket.", fontSize = 11.5.sp, color = Pal.muted, lineHeight = 15.sp)
    }
}
