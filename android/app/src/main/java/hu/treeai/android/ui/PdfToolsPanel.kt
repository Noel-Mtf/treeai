package hu.treeai.android.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.studio.PdfEdit
import hu.treeai.android.studio.PdfPro
import hu.treeai.android.sync.CloudPdf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * 1.0.22: PDF-eszközök a telefonon – szöveg átírása a helyén, jelszavas védelem és jogosultságok,
 * kötegelt feldolgozás (vízjel, oldalszám, forgatás, metaadat-törlés), és a felhőből letöltött PDF-ek listája.
 */
@Composable
fun PdfToolsPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var src by remember { mutableStateOf<File?>(null) }
    var srcName by remember { mutableStateOf("") }
    var pages by remember { mutableStateOf(0) }
    var items by remember { mutableStateOf(listOf<PdfPro.TextItem>()) }
    var picked by remember { mutableStateOf<PdfPro.TextItem?>(null) }
    var newText by remember { mutableStateOf("") }
    var pw by remember { mutableStateOf("") }
    var ownerPw by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var mode by remember { mutableStateOf("text") }
    var perms by remember { mutableStateOf(listOf<String>()) }
    var watermark by remember { mutableStateOf("Bizalmas") }
    var opened by remember { mutableStateOf(listOf<Pair<String, String>>()) }   // id -> név (megnyitott PDF-ek)
    var pulled by remember { mutableStateOf(listOf<CloudPdf.Pulled>()) }
    var allowPrint by remember { mutableStateOf(true) }
    var allowCopy by remember { mutableStateOf(true) }
    var allowEdit by remember { mutableStateOf(true) }

    fun refreshLists() {
        scope.launch {
            val d = withContext(Dispatchers.IO) {
                runCatching {
                    OpenedFiles.ensureLoaded()
                    OpenedFiles.docs.filter { it.ext.equals("pdf", true) || it.kind.contains("PDF", true) }.map { it.id to it.name }
                }.getOrDefault(emptyList())
            }
            opened = d
            pulled = withContext(Dispatchers.IO) { runCatching { CloudPdf.pulledList() }.getOrDefault(emptyList()) }
        }
    }
    LaunchedEffect(Unit) { refreshLists() }

    fun pick(file: File, name: String) {
        src = file; srcName = name; items = emptyList(); picked = null; perms = emptyList(); status = "Betöltés…"
        scope.launch {
            val info = withContext(Dispatchers.IO) {
                runCatching {
                    val pc = PdfPro.pageCount(file, pw)
                    val list = ArrayList<PdfPro.TextItem>()
                    if (pc > 0) for (p in 0 until minOf(pc, 8)) list += PdfPro.textItems(file, p, pw, 60)
                    Triple(pc, list, PdfPro.permissions(file, pw))
                }.getOrNull()
            }
            if (info == null) { status = "A PDF nem olvasható. Ha jelszavas, írd be a jelszót, és nyomd meg az „Újra” gombot."; return@launch }
            pages = info.first; items = info.second.take(60); perms = info.third
            status = when {
                info.first <= 0 -> "A PDF nem olvasható (sérült vagy jelszavas fájl)."
                info.second.isEmpty() -> "${info.first} oldal · ebben a PDF-ben nincs kiolvasható szöveg (beszkennelt PDF – OCR szükséges)."
                else -> "${info.first} oldal · ${info.second.size} szövegmező"
            }
        }
    }

    fun outFile(): File {
        val dir = File(ctx.filesDir, "pdfout").apply { mkdirs() }
        return File(dir, "szerkesztett-" + System.currentTimeMillis() + ".pdf")
    }

    fun finish(out: File, msg: String) {
        if (!out.exists() || out.length() < 200) { status = "$msg – a fájl nem készült el."; return }
        val doc = OpenedFiles.openLocal(ctx, out, out.name)
        status = msg
        refreshLists()
        if (doc != null) OpenedFiles.open(doc)
    }

    fun run(label: String, block: (File) -> String) {
        val s = src ?: run { status = "Előbb válassz PDF-et."; return }
        if (busy) return
        busy = true; status = "$label…"
        scope.launch {
            val out = outFile()
            val msg = withContext(Dispatchers.IO) { runCatching { block(out) }.getOrElse { "$label nem sikerült: ${it.message}" } }
            busy = false
            if (out.exists() && out.length() > 200) finish(out, msg) else status = msg
        }
    }

    PanelScaffold("PDF eszközök") {
        Text("Szöveg átírása a helyén, jelszó és jogosultságok, vízjel, oldalszám, forgatás és metaadat-törlés. A kész PDF új fájlként megnyílik, az eredetit nem írja felül.",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 18.sp)

        SectionCard {
            Text("1. PDF kiválasztása", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            if (opened.isEmpty() && pulled.isEmpty()) Text("Még nincs megnyitott PDF. Nyiss meg egyet a Fájlok panelen, vagy töltsd le a felhőből lentebb.", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
            opened.take(8).forEach { (id, name) ->
                val f = OpenedFiles.find(id)?.let { File(it.workPath) }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(name, fontSize = 13.sp, color = Pal.text, modifier = Modifier.weight(1f))
                    if (f != null) PillButton(if (src?.absolutePath == f.absolutePath) "Kiválasztva" else "Kiválaszt", { pick(f, name) }, selected = src?.absolutePath == f.absolutePath)
                }
            }
            if (src != null) {
                Spacer(Modifier.height(4.dp))
                Text("Kiválasztva: $srcName" + (if (pages > 0) " · $pages oldal" else ""), fontSize = 12.5.sp, color = Pal.accent, fontWeight = FontWeight.SemiBold)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PillButton("Újra beolvasás", { src?.let { pick(it, srcName) } })
                    PillButton("Jelszó megadása ehhez", { src?.let { pick(it, srcName) } })
                }
            }
        }

        if (src != null) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PillButton("Szöveg átírása", { mode = "text" }, selected = mode == "text")
                PillButton("Jelszó és jogosultságok", { mode = "protect" }, selected = mode == "protect")
                PillButton("Kötegelt feldolgozás", { mode = "batch" }, selected = mode == "batch")
            }
            if (mode == "text") {
                SectionCard {
                    Text("2. Szöveg átírása a helyén", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    OutlinedTextField(pw, { pw = it }, Modifier.fillMaxWidth(), label = { Text("PDF jelszava (ha van)") }, singleLine = true)
                    Spacer(Modifier.height(6.dp))
                    if (items.isEmpty()) Text("Ehhez a PDF-hez nincs kiolvasható szöveg. Beszkennelt PDF-nél OCR kell (a laptop TreeAI PDF Szerkesztőjében).", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
                    items.take(30).forEach { it ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("${it.page + 1}. o. · ${it.text.take(60)}", fontSize = 12.5.sp, color = if (picked == it) Pal.accent else Pal.text, modifier = Modifier.weight(1f))
                            PillButton(if (picked == it) "Kiválasztva" else "Kiválaszt", { picked = it; newText = it.text }, selected = picked == it)
                        }
                    }
                    val p = picked
                    if (p != null) {
                        Spacer(Modifier.height(6.dp))
                        OutlinedTextField(newText, { newText = it }, Modifier.fillMaxWidth(), label = { Text("Új szöveg (${p.page + 1}. oldal)") }, maxLines = 4)
                        Spacer(Modifier.height(6.dp))
                        PrimaryButton(if (busy) "Átírás…" else "Átírás és mentés új PDF-be", {
                            run("Szöveg átírása") { out ->
                                if (PdfPro.rewriteText(src!!, out, p, newText, pw)) "Szöveg átírva – új PDF készült" else "A szöveg átírása nem sikerült"
                            }
                        }, enabled = !busy && newText.isNotBlank())
                    }
                }
            }
            if (mode == "protect") {
                SectionCard {
                    Text("Jelszó és jogosultságok", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    Text("Jelenlegi jogosultságok: " + if (perms.isEmpty()) "(nincs korlátozás vagy jelszavas)" else perms.joinToString(", "), fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp)
                    OutlinedTextField(pw, { pw = it }, Modifier.fillMaxWidth(), label = { Text("Megnyitási jelszó") }, singleLine = true)
                    Spacer(Modifier.height(4.dp))
                    OutlinedTextField(ownerPw, { ownerPw = it }, Modifier.fillMaxWidth(), label = { Text("Tulajdonosi jelszó (a módosításhoz)") }, singleLine = true)
                    Spacer(Modifier.height(6.dp))
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PillButton("Nyomtatás: " + if (allowPrint) "igen" else "nem", { allowPrint = !allowPrint }, selected = allowPrint)
                        PillButton("Másolás: " + if (allowCopy) "igen" else "nem", { allowCopy = !allowCopy }, selected = allowCopy)
                        PillButton("Szerkesztés: " + if (allowEdit) "igen" else "nem", { allowEdit = !allowEdit }, selected = allowEdit)
                    }
                    Spacer(Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PrimaryButton(if (busy) "Védelem…" else "Jelszavas védelem", {
                            run("Jelszavas védelem") { out ->
                                val opts = PdfPro.ProtectOpts(userPassword = pw, ownerPassword = ownerPw, allowPrint = allowPrint, allowCopy = allowCopy, allowEdit = allowEdit)
                                if (PdfPro.protect(src!!, out, opts)) "A PDF jelszóval védve – új fájl készült" else "A jelszavas védelem nem sikerült"
                            }
                        }, enabled = !busy && (pw.isNotBlank() || ownerPw.isNotBlank()))
                        PillButton("Védelem levétele", {
                            run("Védelem levétele") { out ->
                                if (PdfPro.unprotect(src!!, out, ownerPw.ifBlank { pw })) "A jelszavas védelem lekerült – új fájl készült" else "A védelem levétele nem sikerült (rossz tulajdonosi jelszó?)"
                            }
                        }, enabled = !busy)
                    }
                }
            }
            if (mode == "batch") {
                SectionCard {
                    Text("Kötegelt feldolgozás", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    OutlinedTextField(watermark, { watermark = it }, Modifier.fillMaxWidth(), label = { Text("Vízjel szövege") }, singleLine = true)
                    Spacer(Modifier.height(6.dp))
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PillButton("Vízjel ráírása", {
                            val wm = watermark.trim().ifBlank { "Bizalmas" }
                            run("Vízjel") { out -> val n = PdfEdit.apply(src!!, out, emptyList(), watermark = wm); if (n > 0) "Vízjel ráírva ($n oldal) – új PDF készült" else "A vízjel nem sikerült" }
                        }, enabled = !busy)
                        PillButton("Oldalszámozás", {
                            run("Oldalszámozás") { out -> val n = PdfEdit.apply(src!!, out, emptyList(), pageNumbers = true); if (n > 0) "Oldalszámok ráírva ($n oldal) – új PDF készült" else "Az oldalszámozás nem sikerült" }
                        }, enabled = !busy)
                        PillButton("Forgatás 90°", {
                            run("Forgatás") { out ->
                                val pc = PdfEdit.pageCount(src!!)
                                val ops = (0 until pc).map { PdfEdit.Op("rotate", page = it, degrees = 90) }
                                val n = PdfEdit.apply(src!!, out, ops); if (n > 0) "Minden oldal elforgatva ($n oldal) – új PDF készült" else "A forgatás nem sikerült"
                            }
                        }, enabled = !busy)
                        PillButton("Metaadatok törlése", {
                            run("Metaadat-törlés") { out -> if (PdfPro.removeMetadata(src!!, out)) "A metaadatok törölve – új PDF készült" else "A metaadatok törlése nem sikerült" }
                        }, enabled = !busy)
                    }
                    Text("A vízjel, az oldalszám és a forgatás az összes oldalra kerül. A kész PDF új fájlként nyílik meg.", fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 4.dp))
                }
            }
        }
        if (status.isNotBlank()) Text(status, fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 18.sp)

        SectionCard {
            Text("Felhőből letöltött PDF-ek" + if (pulled.isNotEmpty()) " (${pulled.size})" else "", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            if (pulled.isEmpty()) Text("Még nincs letöltött PDF. A Beállítások → Szinkron „Szinkron most” gombja a laptop PDF-jeit is letölti ide (a szinkronkóddal, titkosítva).", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
            pulled.forEach { pf ->
                Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text(pf.name, fontSize = 13.sp, color = Pal.text)
                        Text("${fmtDateTime(pf.updatedAt)} · ${pf.size / 1024} kB", fontSize = 11.5.sp, color = Pal.muted)
                    }
                    PillButton("Megnyitás", {
                        val f = File(pf.path)
                        if (f.exists()) { val d = OpenedFiles.openLocal(ctx, f, pf.name); if (d != null) OpenedFiles.open(d) else toast(ctx, "A fájl nem nyitható meg.") } else toast(ctx, "A fájl már nincs meg.")
                    })
                    PillButton("Törlés", {
                        scope.launch { withContext(Dispatchers.IO) { runCatching { CloudPdf.deletePulled(pf.id) } }; refreshLists() }
                    })
                }
            }
            Spacer(Modifier.height(6.dp))
            PillButton("Lista frissítése", { refreshLists() })
        }
    }
}
