package hu.treeai.android.ui

import android.content.Intent
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.AppJson
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.data.Kv
import hu.treeai.android.studio.StudioDocs
import hu.treeai.android.sync.CloudCollab
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/**
 * 1.0.22: közös szerkesztés a telefonon.
 *
 * Ugyanazt a titkosított szobaprotokollt használja, mint a laptopos TreeAI (treeaiCollab gyűjtemény):
 * szobakód → szobaidő, a tartalom a szinkronkódból származó kulccsal titkosítva utazik. A dokumentumot
 * vagy diasort az egyik fél feltölti, a másik letölti (új TreeDocs / TreeSlides készül belőle), a
 * megjegyzések és a jelenlévők listája közös.
 */
@Composable
fun CollabPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var author by remember { mutableStateOf(Kv.get("collab_author", "Telefon")) }
    var code by remember { mutableStateOf("") }
    var room by remember { mutableStateOf<CloudCollab.Room?>(null) }
    var status by remember { mutableStateOf("") }
    var newTitle by remember { mutableStateOf("") }
    var newKind by remember { mutableStateOf("docs") }
    var members by remember { mutableStateOf(listOf<String>()) }
    var comments by remember { mutableStateOf(listOf<CloudCollab.Comment>()) }
    var commentText by remember { mutableStateOf("") }
    var payload by remember { mutableStateOf<CloudCollab.Pull?>(null) }
    var docs by remember { mutableStateOf(listOf<StudioDocs.StudioItem>()) }
    var decks by remember { mutableStateOf(listOf<StudioDocs.StudioItem>()) }
    var busy by remember { mutableStateOf(false) }

    fun refreshLists() {
        scope.launch {
            val d = withContext(Dispatchers.IO) { runCatching { StudioDocs.list(StudioDocs.DOCS) }.getOrDefault(emptyList()) }
            docs = d
            val s = withContext(Dispatchers.IO) { runCatching { StudioDocs.list(StudioDocs.SLIDES) }.getOrDefault(emptyList()) }
            decks = s
        }
    }

    fun enterRoom(r: CloudCollab.Room) {
        room = r; code = r.code; Kv.put("collab_code", r.code)
        scope.launch {
            val p = withContext(Dispatchers.IO) { runCatching { CloudCollab.pull(r) }.getOrNull() }
            if (p != null) payload = p
            comments = withContext(Dispatchers.IO) { runCatching { CloudCollab.comments(r) }.getOrDefault(emptyList()) }
            members = withContext(Dispatchers.IO) { runCatching { CloudCollab.members(r) }.getOrDefault(emptyList()) }
        }
    }

    LaunchedEffect(Unit) {
        val c0 = Kv.get("collab_code", "")
        if (c0.isNotBlank()) {
            val r = withContext(Dispatchers.IO) { runCatching { CloudCollab.join(c0) }.getOrNull() }
            if (r != null) { room = r; code = r.code }
        }
    }
    LaunchedEffect(room?.id) { refreshLists() }

    // jelenlét, tagok és megjegyzések frissítése, amíg a szobában vagyunk
    LaunchedEffect(room?.id) {
        val r = room ?: return@LaunchedEffect
        while (true) {
            withContext(Dispatchers.IO) { runCatching { CloudCollab.presence(r, author) } }
            val m = withContext(Dispatchers.IO) { runCatching { CloudCollab.members(r) }.getOrDefault(emptyList()) }
            if (m.isNotEmpty()) members = m
            val c = withContext(Dispatchers.IO) { runCatching { CloudCollab.comments(r) }.getOrDefault(emptyList()) }
            comments = c
            delay(15000)
        }
    }

    fun doCreate() {
        if (busy) return
        val t = newTitle.trim().ifBlank { if (newKind == "slides") "Közös diasor" else "Közös dokumentum" }
        busy = true; status = "Szoba létrehozása…"
        scope.launch {
            val res = withContext(Dispatchers.IO) { runCatching { CloudCollab.create(newKind, t, author) }.getOrNull() }
            busy = false
            if (res == null) status = "A szoba létrehozása nem sikerült (hálózat?)."
            else { status = "Szoba létrehozva. Oszd meg a kódot: ${res.second}"; enterRoom(res.first) }
        }
    }

    fun doJoin() {
        val c = CloudCollab.normalizeCode(code)
        if (c.isBlank()) { status = "Írd be a szobakódot."; return }
        if (busy) return
        busy = true; status = "Csatlakozás…"
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { CloudCollab.join(c) }.getOrNull() }
            busy = false
            if (r == null) status = "Ehhez a kódhoz nem találok szobát. Ellenőrizd a kódot (a kis-nagybetű és a kötőjel nem számít)."
            else { status = "Csatlakoztál: ${r.title}"; enterRoom(r) }
        }
    }

    fun doPull() {
        val r = room ?: return
        if (busy) return
        busy = true; status = "Letöltés…"
        scope.launch {
            val p = withContext(Dispatchers.IO) { runCatching { CloudCollab.pull(r) }.getOrNull() }
            busy = false
            if (p == null || p.error.isNotBlank()) { status = "A letöltés nem sikerült: ${p?.error ?: "hálózati hiba"}"; return@launch }
            payload = p
            if (p.payload.isBlank()) { status = "A szobában még nincs tartalom."; return@launch }
            if (p.kind == "slides") {
                val newId = withContext(Dispatchers.IO) { runCatching { importSlides(p.title, p.payload) }.getOrNull() }
                status = if (newId != null) "Új TreeSlides készült: ${p.title.ifBlank { newId }}" else "A diák beolvasása nem sikerült."
            } else {
                val newId = withContext(Dispatchers.IO) {
                    runCatching {
                        val t = p.title.ifBlank { "Közös dokumentum" }
                        val id = StudioDocs.createDoc(t)
                        if (StudioDocs.saveDoc(id, t, p.payload)) id else null
                    }.getOrNull()
                }
                status = if (newId != null) "Új TreeDocs készült: ${p.title.ifBlank { newId }}" else "A dokumentum mentése nem sikerült."
            }
            refreshLists()
        }
    }

    fun pushDoc(item: StudioDocs.StudioItem) {
        val r = room ?: return
        if (busy) return
        busy = true; status = "Feltöltés…"
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    val d = StudioDocs.loadDoc(item.id) ?: return@runCatching CloudCollab.PushResult(false, error = "A dokumentum nem található.")
                    CloudCollab.push(r, author, "docs", d.html)
                }.getOrElse { CloudCollab.PushResult(false, error = it.message ?: "hiba") }
            }
            busy = false
            status = pushMessage(res)
            if (res.ok) { val p = withContext(Dispatchers.IO) { runCatching { CloudCollab.pull(r) }.getOrNull() }; if (p != null) payload = p }
        }
    }

    fun pushDeck(item: StudioDocs.StudioItem) {
        val r = room ?: return
        if (busy) return
        busy = true; status = "Feltöltés…"
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    val d = StudioDocs.loadDeck(item.id) ?: return@runCatching CloudCollab.PushResult(false, error = "A diasor nem található.")
                    val obj = buildJsonObject {
                        put("title", d.title)
                        putJsonArray("slides") {
                            d.slides.forEach { s ->
                                addJsonObject {
                                    put("layout", s.layout); put("title", s.title); put("subtitle", s.subtitle)
                                    putJsonArray("bullets") { s.bullets.forEach { add(JsonPrimitive(it)) } }
                                    put("notes", s.notes)
                                }
                            }
                        }
                    }
                    CloudCollab.push(r, author, "slides", obj.toString())
                }.getOrElse { CloudCollab.PushResult(false, error = it.message ?: "hiba") }
            }
            busy = false
            status = pushMessage(res)
        }
    }

    fun doComment() {
        val r = room ?: return
        val t = commentText.trim()
        if (t.isBlank()) return
        commentText = ""
        scope.launch {
            withContext(Dispatchers.IO) { runCatching { CloudCollab.comment(r, author, t) } }
            comments = withContext(Dispatchers.IO) { runCatching { CloudCollab.comments(r) }.getOrDefault(emptyList()) }
        }
    }

    PanelScaffold("Közös szerkesztés") {
        Text("Több TreeAI-felhasználó dolgozhat ugyanazon a dokumentumon vagy dián: az egyik feltölti, a másik letölti, a megjegyzések közösek. A szobakód titkosított csatornát nyit ugyanazzal a szinkronkóddal, mint a laptopos TreeAI – a szobakódot oszd meg a másik féllel.",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 18.sp)
        OutlinedTextField(author, { v -> author = v.take(40); Kv.put("collab_author", v.take(40)) }, Modifier.fillMaxWidth(), label = { Text("A te neved") }, singleLine = true)

        val r = room
        if (r == null) {
            SectionCard {
                Text("Új szoba", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                OutlinedTextField(newTitle, { newTitle = it.take(80) }, Modifier.fillMaxWidth(), label = { Text("A közös munka címe") }, singleLine = true)
                Spacer(Modifier.height(6.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PillButton("TreeDocs", { newKind = "docs" }, selected = newKind == "docs")
                    PillButton("TreeSlides", { newKind = "slides" }, selected = newKind == "slides")
                    PillButton("PDF", { newKind = "pdf" }, selected = newKind == "pdf")
                }
                Spacer(Modifier.height(6.dp))
                PrimaryButton(if (busy) "Szoba létrehozása…" else "Szoba létrehozása", { doCreate() }, enabled = !busy)
            }
            SectionCard {
                Text("Csatlakozás szobakódkal", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                OutlinedTextField(code, { code = it.uppercase().take(12) }, Modifier.fillMaxWidth(), label = { Text("Szobakód") }, placeholder = { Text("pl. ABCD-EFGH") }, singleLine = true)
                Spacer(Modifier.height(6.dp))
                PrimaryButton(if (busy) "Csatlakozás…" else "Csatlakozás", { doJoin() }, enabled = !busy && code.isNotBlank())
            }
        } else {
            SectionCard {
                Text(r.title.ifBlank { "Közös munka" }, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                Text(kindLabelOf(r.kind) + " · szobakód: " + r.code, fontSize = 13.sp, color = Pal.accent, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    PillButton("Kód megosztása", {
                        val send = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_TEXT, "Csatlakozz a TreeAI közös szerkesztéshez! Szobakód: ${r.code} (${r.title})")
                        }
                        runCatching { ctx.startActivity(Intent.createChooser(send, "Szobakód megosztása")) }
                    })
                    PillButton("Kilépés", {
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { CloudCollab.leave(r, author) } }
                            room = null; Kv.put("collab_code", ""); payload = null; status = "Kiléptél a szobából."
                        }
                    })
                }
                if (members.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    Text("Jelenlévők: " + members.joinToString(", "), fontSize = 12.5.sp, color = Pal.textSoft)
                }
            }
            SectionCard {
                Text("Letöltés a szobából", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                val p = payload
                Text(
                    if (p == null || p.payload.isBlank()) "A szobában még nincs tartalom. Tölts fel egy dokumentumot vagy diasort."
                    else "Legutóbbi változat: ${p.rev}. · ${p.author.ifBlank { "ismeretlen" }} · ${fmtDateTime(p.updatedAt)} (${p.payload.length} karakter)",
                    fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 18.sp)
                Spacer(Modifier.height(6.dp))
                PrimaryButton(if (busy) "Letöltés…" else "Letöltés új TreeDocs / TreeSlides fájlba", { doPull() }, enabled = !busy)
                if (p != null && p.payload.isNotBlank()) Text("Letöltéskor a telefonon új fájl készül (a meglévőidet nem írja felül). A szerkesztés utána a TreeDocs / TreeSlides nézetben folytatható.", fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 4.dp))
            }
            if (r.kind != "pdf") {
                SectionCard {
                    Text("Feltöltés a szobába", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    if (r.kind == "slides") {
                        if (decks.isEmpty()) Text("Még nincs TreeSlides fájlod a telefonon.", fontSize = 12.5.sp, color = Pal.muted)
                        decks.take(10).forEach { item ->
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(item.title, fontSize = 13.5.sp, color = Pal.text, modifier = Modifier.weight(1f))
                                PillButton("Feltöltés", { pushDeck(item) }, enabled = !busy)
                            }
                        }
                    } else {
                        if (docs.isEmpty()) Text("Még nincs TreeDocs fájlod a telefonon.", fontSize = 12.5.sp, color = Pal.muted)
                        docs.take(10).forEach { item ->
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(item.title, fontSize = 13.5.sp, color = Pal.text, modifier = Modifier.weight(1f))
                                PillButton("Feltöltés", { pushDoc(item) }, enabled = !busy)
                            }
                        }
                    }
                }
            } else {
                Text("A PDF fájlokat a Fájlok panelen oszthatod meg; a szoba itt a megjegyzésekre és a jelenlétre szolgál.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
            }
            SectionCard {
                Text("Megjegyzések" + if (comments.isNotEmpty()) " (${comments.size})" else "", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                if (comments.isEmpty()) Text("Még nincs megjegyzés.", fontSize = 12.5.sp, color = Pal.muted)
                comments.takeLast(20).forEach { c ->
                    Column(Modifier.padding(vertical = 3.dp)) {
                        Text(c.author.ifBlank { "?" } + " · " + fmtDateTime(c.at), fontSize = 11.5.sp, color = Pal.muted)
                        Text(c.text, fontSize = 13.5.sp, color = Pal.text, lineHeight = 19.sp)
                    }
                }
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(commentText, { commentText = it }, Modifier.fillMaxWidth(), label = { Text("Új megjegyzés") }, maxLines = 3)
                Spacer(Modifier.height(6.dp))
                PillButton("Megjegyzés küldése", { doComment() }, selected = true, enabled = commentText.isNotBlank())
            }
        }
        if (status.isNotBlank()) Text(status, fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 18.sp)
        Spacer(Modifier.width(1.dp))
    }
}

private fun pushMessage(res: CloudCollab.PushResult): String = when {
    res.ok -> "Feltöltve (${res.rev}. változat)."
    res.conflict -> "Ütközés: a szobában már újabb változat van (${res.rev}. változat) – előbb töltsd le, utána tölts fel."
    else -> "A feltöltés nem sikerült: ${res.error}"
}

private fun kindLabelOf(kind: String): String = when (kind) {
    "slides" -> "TreeSlides"; "docs" -> "TreeDocs"; "pdf" -> "PDF"; else -> kind
}

private fun JsonObject.strOr(key: String, def: String = ""): String = (this[key] as? JsonPrimitive)?.content ?: def

/** A szobából letöltött diasor-JSON-ból új TreeSlides fájl készül a telefonon. */
private fun importSlides(title: String, payload: String): String? {
    val root = AppJson.parseToJsonElement(payload).jsonObject
    val t = root.strOr("title").ifBlank { title }.ifBlank { "Közös diasor" }
    val arr = root["slides"] as? JsonArray ?: JsonArray(emptyList())
    if (arr.isEmpty()) return null
    val id = StudioDocs.createDeck(t)
    // a createDeck 2 diával indul: annyi diát hagyunk, amennyi a szobában van
    arr.forEachIndexed { i, el ->
        if (i >= 2) StudioDocs.addSlide(id)
    }
    val existing = StudioDocs.loadDeck(id)?.slides?.size ?: 2
    for (k in existing - 1 downTo arr.size) StudioDocs.deleteSlide(id, k)
    arr.forEachIndexed { i, el ->
        val o = el.jsonObject
        val bullets = (o["bullets"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content } ?: emptyList()
        StudioDocs.saveSlideText(id, i, o.strOr("title"), o.strOr("subtitle"), bullets, o.strOr("notes"))
    }
    return id
}
