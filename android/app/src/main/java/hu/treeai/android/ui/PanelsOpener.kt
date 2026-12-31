package hu.treeai.android.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.media.MediaPlayer
import android.os.ParcelFileDescriptor
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Save
import androidx.compose.material.icons.rounded.SaveAlt
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import hu.treeai.android.core.AppHost
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.OpenedDoc
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.fileio.Preview
import hu.treeai.android.ocr.Ocr
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/* --------------------------- megnyitott fájlok (1.0.3) --------------------------- */

private fun kindEmoji(k: FileOpenSupport.Kind): String = when (k) {
    FileOpenSupport.Kind.TEXT -> "📄"
    FileOpenSupport.Kind.IMAGE -> "🖼"
    FileOpenSupport.Kind.PDF -> "📕"
    FileOpenSupport.Kind.DOCUMENT -> "📑"
    FileOpenSupport.Kind.SPREADSHEET -> "📊"
    FileOpenSupport.Kind.PRESENTATION -> "📽"
    FileOpenSupport.Kind.AUDIO -> "🎵"
    FileOpenSupport.Kind.VIDEO -> "🎬"
    FileOpenSupport.Kind.ARCHIVE -> "🗜"
    FileOpenSupport.Kind.OTHER -> "📦"
}

private fun fmtClock(ms: Int): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(s / 60, s % 60)
}

@Composable
fun OpenedListPanel() {
    OpenedFiles.rev
    val docs = OpenedFiles.docs.toList()
    LaunchedEffect(Unit) { OpenedFiles.ensureLoaded() }
    PanelScaffold("Megnyitott fájlok", trailing = {
        IconBtn(Icons.Rounded.Add, "Fájl megnyitása", { AppHost.pickFile?.invoke("open") })
    }) {
        Text("Itt vannak a TreeAI-val megnyitott fájlok. A szöveg, a kód, az SVG, a CSV/TSV, az xlsx, valamint a docx/odt/rtf helyben szerkeszthető és menthető; a kép, PDF, bemutató, hang és videó saját nézetben nyílik meg; az archívumok mappákkal együtt kibonthatók. Az AI a chatben a megnyitott fájlt olvassa és szerkeszti.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton("Fájl megnyitása…", { AppHost.pickFile?.invoke("open") })
            PillButton("Fájlok panel", { UiState.openPanel("files") })
        }
        if (docs.isEmpty()) EmptyState("📂", "Még nincs megnyitott fájl", "Válassz egy fájlt a telefonról, vagy oszd meg a TreeAI-val – itt jelenik meg a saját nézetével.")
        docs.forEach { doc ->
            key(doc.id) {
                RowCard(onClick = { OpenedFiles.open(doc) }) {
                    Text(kindEmoji(doc.k), fontSize = 18.sp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(doc.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            "${FileOpenSupport.kindLabel(doc.k)} · ${FileOpenSupport.humanSize(doc.size)}" + (if (OpenedFiles.isDirty(doc)) " · mentetlen" else "") + (if (doc.treeUri != null) " · kibontva" else ""),
                            fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis
                        )
                    }
                    IconBtn(Icons.Rounded.Close, "Bezárás", { OpenedFiles.close(doc) }, size = 34.dp)
                }
            }
        }
    }
}

@Composable
fun OpenerPanel() {
    OpenedFiles.rev
    val doc = OpenedFiles.find(UiState.panelArg) ?: OpenedFiles.active()
    if (doc == null) {
        PanelScaffold("Fájlmegnyitó") {
            EmptyState("📂", "Nincs megnyitott fájl", "Nyiss meg egy fájlt a telefonról, vagy oszd meg a TreeAI-val.")
            PrimaryButton("Fájl megnyitása…", { AppHost.pickFile?.invoke("open") })
        }
        return
    }
    key(doc.id) { OpenerBody(doc) }
}

@Composable
private fun OpenerBody(doc: OpenedDoc) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val id = doc.id
    val work = remember(id) { OpenedFiles.workFile(doc) }
    val editable = remember(id) { FileOpenSupport.canWriteText(doc.name) }
    var text by remember(id) { mutableStateOf<String?>(null) }
    var dirty by remember(id) { mutableStateOf(false) }
    var busy by remember(id) { mutableStateOf("") }
    var info by remember(id) { mutableStateOf("") }
    var csvRows by remember(id) { mutableStateOf<List<List<String>>?>(null) }
    var csvTable by remember(id) { mutableStateOf(true) }
    var xlsx by remember(id) { mutableStateOf<List<FileOpenSupport.Sheet>?>(null) }
    var sheetIdx by remember(id) { mutableStateOf(0) }
    var err by remember(id) { mutableStateOf("") }
    // 1.0.8: HTML / Markdown / SVG előnézet a beépített WebView-ban (élőben frissül szerkesztés közben).
    val previewable = remember(id) { Preview.isPreviewable(doc.name) }
    var previewOn by remember(id) { mutableStateOf(previewable) }

    LaunchedEffect(id) {
        withContext(Dispatchers.IO) {
            runCatching {
                if (editable || doc.ext == "doc") text = OpenedFiles.readText(doc)
                if (doc.k == FileOpenSupport.Kind.SPREADSHEET) {
                    when (doc.ext) {
                        "csv", "tsv" -> csvRows = FileOpenSupport.parseCsv(text ?: OpenedFiles.readText(doc), if (doc.ext == "tsv") '\t' else ',')
                        "xlsx" -> xlsx = FileOpenSupport.xlsxSheets(work)
                    }
                }
            }.onFailure { err = it.message ?: "A fájl nem olvasható." }
        }
    }

    fun saveNow() {
        if (busy.isNotEmpty()) return
        val msg = when {
            doc.ext == "xlsx" -> {
                val sh = xlsx?.getOrNull(sheetIdx)
                if (sh == null) "A táblázat még nem töltődött be." else OpenedFiles.saveXlsx(doc, sheetIdx, sh.rows)
            }
            editable && text != null -> OpenedFiles.saveText(doc, text!!)
            else -> OpenedFiles.saveWork(doc)
        }
        dirty = false
        toast(ctx, msg)
    }

    fun runOcr() {
        if (busy.isNotEmpty()) return
        busy = "ocr"
        scope.launch {
            val res = withContext(Dispatchers.IO) { runCatching { Ocr.recognizeFile(work) }.getOrNull() }
            busy = ""
            if (res == null) info = "A szövegfelismerés nem sikerült."
            else if (res.text.isBlank()) info = res.error.ifBlank { "Ezen a fájlon nem találtam olvasható szöveget." }
            else info = res.text.trim()
        }
    }

    // „Mentés másként" és a kibontott archívum ZIP-jének mentése a rendszer választójával.
    DisposableEffect(id) {
        SavePicker.onSaved = { purpose, uri ->
            if (uri != null) {
                when (purpose) {
                    "saveas:$id" -> {
                        if (editable && text != null) runCatching { OpenedFiles.writeTextToWork(doc, text!!) }
                        val msg = OpenedFiles.saveAsToUri(doc, uri)
                        dirty = false
                        toast(ctx, msg)
                    }
                    "savezip:$id" -> scope.launch {
                        val msg = withContext(Dispatchers.IO) {
                            runCatching {
                                val zf = OpenedFiles.zipOfArchive(ctx, doc)
                                ctx.contentResolver.openOutputStream(uri, "wt")?.use { o -> zf.inputStream().use { it.copyTo(o) } } ?: error("nincs kimenet")
                                "Mentve: ${zf.name}"
                            }.getOrElse { "A mentés nem sikerült: ${it.message}" }
                        }
                        toast(ctx, msg)
                    }
                }
            }
        }
        onDispose { SavePicker.onSaved = null }
    }

    // Archívum kibontása a választott mappába (Storage Access Framework).
    DisposableEffect(id) {
        FolderPicker.onAny = { purpose, uri ->
            if (purpose == "openextract:$id") {
                scope.launch {
                    val msg = withContext(Dispatchers.IO) {
                        runCatching {
                            val cur = OpenedFiles.find(id) ?: doc
                            val n = OpenedFiles.extractToTree(ctx, cur, uri)
                            "Kibontva: $n fájl a(z) „${cur.name.substringBeforeLast('.', cur.name)}” mappába."
                        }.getOrElse { "A kibontás nem sikerült: ${it.message}" }
                    }
                    toast(ctx, msg)
                }
            }
        }
        onDispose { FolderPicker.onAny = null }
    }

    PanelScaffold(doc.name, scroll = false, trailing = {
        IconBtn(Icons.Rounded.ArrowBack, "Vissza a megnyitott fájlokhoz", { UiState.openPanel("opened") }, size = 36.dp)
        IconBtn(Icons.Rounded.SaveAlt, "Mentés másként", { AppHost.createDoc?.invoke("saveas:$id", doc.name) }, size = 36.dp)
        IconBtn(Icons.Rounded.Save, "Mentés", { saveNow() }, tint = if (dirty) Pal.accent else Pal.muted, size = 36.dp)
    }) {
        Text(
            "${kindEmoji(doc.k)} ${FileOpenSupport.kindLabel(doc.k)} · ${FileOpenSupport.humanSize(doc.size)} · ${doc.ext.uppercase()}" +
                (if (dirty) " · mentetlen változás" else "") + (if (busy.isNotEmpty()) " · dolgozom…" else ""),
            fontSize = 11.5.sp, color = if (dirty) Pal.amber else Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis
        )

        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (doc.k) {
                FileOpenSupport.Kind.TEXT, FileOpenSupport.Kind.DOCUMENT -> {
                    if (doc.ext == "doc") {
                        // Régi Word: csak olvasható, a szöveget a docparse-szerű kinyerő adja.
                        Column(Modifier.fillMaxSize()) {
                            Text("Régi .doc dokumentum – csak olvasható szöveg. Szerkesztéshez mentsd .docx-ként.", fontSize = 11.5.sp, color = Pal.amber, lineHeight = 16.sp)
                            Spacer(Modifier.height(6.dp))
                            val t = text
                            if (t == null) Text(if (err.isNotBlank()) err else "Betöltés…", fontSize = 13.sp, color = Pal.muted)
                            else Box(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())) {
                                Text(t.ifBlank { "(A dokumentumból nem sikerült szöveget kinyerni.)" }, fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = Pal.text, lineHeight = 20.sp)
                            }
                        }
                    } else {
                        Column(Modifier.fillMaxSize()) {
                            if (doc.k == FileOpenSupport.Kind.DOCUMENT) Text("A dokumentum szövege szerkeszthető; mentéskor a bekezdések megmaradnak, az összetett formázás (félkövér, képek, táblázatok) nem.", fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp)
                            if (previewable) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    PillButton("Előnézet", { previewOn = true }, selected = previewOn)
                                    PillButton("Forrás", { previewOn = false }, selected = !previewOn)
                                    Text(if (FileOpenSupport.isSvg(doc.name)) "SVG" else "élőben frissül, mentés nélkül", fontSize = 11.sp, color = Pal.muted)
                                }
                                Spacer(Modifier.height(6.dp))
                            } else if (FileOpenSupport.isSvg(doc.name)) Text("SVG kép – szövegként szerkeszthető (a mentés után a kép nézet is frissül).", fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp)
                            val t = text
                            if (t == null) Text(if (err.isNotBlank()) err else "Betöltés…", fontSize = 13.sp, color = Pal.muted)
                            else if (previewable && previewOn) Box(Modifier.weight(1f).fillMaxWidth().border(1.dp, Pal.border, RoundedCornerShape(12.dp))) {
                                WebPreview(t, doc.name, work.parentFile ?: work, Modifier.fillMaxSize())
                            }
                            else OutlinedTextField(
                                value = t, onValueChange = { text = it; dirty = true },
                                placeholder = { Text("Ide írd a fájl tartalmát…", color = Pal.muted.copy(alpha = 0.7f), fontSize = 14.sp) },
                                textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.5.sp, color = Pal.text, lineHeight = 20.sp),
                                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
                                shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f).fillMaxWidth()
                            )
                        }
                    }
                }

                FileOpenSupport.Kind.SPREADSHEET -> {
                    when (doc.ext) {
                        "csv", "tsv" -> Column(Modifier.fillMaxSize()) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                PillButton("Táblázat", { csvTable = true }, selected = csvTable)
                                PillButton("Szöveg", {
                                    if (csvRows != null && text != null) text = rowsToCsv(csvRows!!, if (doc.ext == "tsv") '\t' else ',')
                                    csvTable = false
                                }, selected = !csvTable)
                                Text("${csvRows?.size ?: 0} sor", fontSize = 11.5.sp, color = Pal.muted)
                            }
                            Spacer(Modifier.height(6.dp))
                            if (csvTable) {
                                val rows = csvRows
                                if (rows == null) Text(if (err.isNotBlank()) err else "Betöltés…", fontSize = 13.sp, color = Pal.muted)
                                else EditableTable(rows, onChange = { r, c, v ->
                                    val nr = rows.toMutableList()
                                    val row = (nr.getOrNull(r) ?: emptyList()).toMutableList()
                                    while (row.size <= c) row.add("")
                                    row[c] = v
                                    while (nr.size <= r) nr.add(emptyList())
                                    nr[r] = row
                                    csvRows = nr
                                    text = rowsToCsv(nr, if (doc.ext == "tsv") '\t' else ',')
                                    dirty = true
                                })
                            } else {
                                val t = text
                                if (t == null) Text("Betöltés…", fontSize = 13.sp, color = Pal.muted)
                                else OutlinedTextField(
                                    value = t, onValueChange = { text = it; csvRows = runCatching { FileOpenSupport.parseCsv(it, if (doc.ext == "tsv") '\t' else ',') }.getOrDefault(emptyList()); dirty = true },
                                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = Pal.text, lineHeight = 20.sp),
                                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
                                    shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f).fillMaxWidth()
                                )
                            }
                        }
                        "xlsx" -> {
                            val sheets = xlsx
                            if (sheets == null) Text(if (err.isNotBlank()) err else "A táblázat betöltése…", fontSize = 13.sp, color = Pal.muted)
                            else if (sheets.isEmpty()) Text("A munkafüzetben nem találtam munkalapot.", fontSize = 13.sp, color = Pal.muted)
                            else Column(Modifier.fillMaxSize()) {
                                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    sheets.forEachIndexed { i, sh -> PillButton(sh.name, { sheetIdx = i }, selected = i == sheetIdx) }
                                }
                                Spacer(Modifier.height(6.dp))
                                val cur = sheets.getOrNull(sheetIdx)
                                if (cur == null) Text("Válassz munkalapot.", fontSize = 13.sp, color = Pal.muted)
                                else EditableTable(cur.rows, onChange = { r, c, v ->
                                    val rows = cur.rows.toMutableList()
                                    val row = (rows.getOrNull(r) ?: emptyList()).toMutableList()
                                    while (row.size <= c) row.add("")
                                    row[c] = v
                                    while (rows.size <= r) rows.add(emptyList())
                                    rows[r] = row
                                    val ns = sheets.toMutableList()
                                    ns[sheetIdx] = cur.copy(rows = rows)
                                    xlsx = ns
                                    dirty = true
                                })
                            }
                        }
                        else -> Column(Modifier.fillMaxSize()) {
                            Text("A régi .xls formátum a telefonon nem olvasható. Nyisd meg a laptopos TreeAI-val, vagy mentsd .xlsx / .csv formátumban.", fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp)
                        }
                    }
                }

                FileOpenSupport.Kind.IMAGE -> ImageView(work)
                FileOpenSupport.Kind.PDF -> PdfView(work)
                FileOpenSupport.Kind.PRESENTATION -> PresentationView(work)
                FileOpenSupport.Kind.AUDIO -> AudioPlayer(work)
                FileOpenSupport.Kind.VIDEO -> VideoPlayer(work)
                FileOpenSupport.Kind.ARCHIVE -> ArchiveView(doc, onOpenEntry = { name ->
                    scope.launch {
                        val res = withContext(Dispatchers.IO) { runCatching { OpenedFiles.openEntry(ctx, OpenedFiles.find(id) ?: doc, name) }.getOrNull() }
                        if (res == null) toast(ctx, "A bejegyzést nem sikerült megnyitni: $name")
                    }
                })
                FileOpenSupport.Kind.OTHER -> Column(Modifier.fillMaxSize()) {
                    Text(FileOpenSupport.unsupportedHint(doc.name), fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp)
                }
            }
        }

        if (info.isNotBlank()) {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Felismert szöveg", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f))
                    IconBtn(Icons.Rounded.Close, "Bezárás", { info = "" }, size = 30.dp)
                }
                Box(Modifier.fillMaxWidth().height(140.dp).verticalScroll(rememberScrollState())) {
                    Text(info.take(6000), fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 18.sp)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton("A chatbe", {
                        UiState.composer = listOf(UiState.composer, "A(z) „${doc.name}” fájlból felismert szöveg:\n```\n${info.take(12000)}\n```").filter { it.isNotBlank() }.joinToString("\n\n")
                        UiState.closePanel()
                    })
                }
            }
        }

        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton("Mentés", { saveNow() })
            when (doc.k) {
                FileOpenSupport.Kind.IMAGE, FileOpenSupport.Kind.PDF -> PillButton(if (busy == "ocr") "Felolvasás…" else "Szöveg felismerése (OCR)", { runOcr() }, enabled = busy.isEmpty())
                else -> {}
            }
            if (doc.k == FileOpenSupport.Kind.IMAGE) PillButton("🎨 Szerkesztés a festőben", {
                // 1.0.5: a megnyitott kép a Festés panelen szerkeszthető (ecset, radír, alakzatok),
                // a mentés visszaírja a fájl munka-példányát (az eredeti formátumba).
                if (work.exists()) UiState.openPanel("paint", work.absolutePath)
                else toast(ctx, "A kép még nem készült el, próbáld újra egy pillanat múlva.")
            })
            if (doc.k == FileOpenSupport.Kind.ARCHIVE) {
                PillButton("Kibontás mappába…", { AppHost.pickFolder?.invoke("openextract:$id") })
                PillButton("Kibontott ZIP mentése…", { AppHost.createDoc?.invoke("savezip:$id", doc.name.substringBeforeLast('.', doc.name).ifBlank { "archivum" } + ".zip") })
            }
            PillButton("AI szerkesztés", {
                OpenedFiles.activeId = id
                UiState.composer = "A megnyitott „${doc.name}” fájlt szerkeszd: "
                UiState.closePanel()
                toast(ctx, "Írd le a chatben, mit módosítson az AI.")
            })
            if (text != null && text!!.isNotBlank()) PillButton("A chatbe", {
                UiState.composer = listOf(UiState.composer, "A megnyitott „${doc.name}” fájl tartalma:\n```\n${text!!.take(12000)}\n```").filter { it.isNotBlank() }.joinToString("\n\n")
                UiState.closePanel()
            })
        }
    }
}

/* ------------------------------- nézet-segédek ------------------------------- */

private fun rowsToCsv(rows: List<List<String>>, sep: Char): String {
    fun cell(v: String): String = if (v.contains(sep) || v.contains('"') || v.contains('\n') || v.contains('\r')) "\"" + v.replace("\"", "\"\"") + "\"" else v
    return rows.joinToString("\n") { r -> r.joinToString(sep.toString()) { cell(it) } }
}

/** Egyszerű, szerkeszthető cellás táblázat (CSV/TSV és xlsx nézethez). */
@Composable
private fun EditableTable(rows: List<List<String>>, onChange: (Int, Int, String) -> Unit) {
    val cols = maxOf(1, rows.maxOfOrNull { it.size } ?: 1)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState())) {
        rows.forEachIndexed { r, row ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${r + 1}", fontSize = 10.sp, color = Pal.muted, modifier = Modifier.width(28.dp).padding(start = 2.dp))
                for (c in 0 until cols) {
                    val v = row.getOrNull(c) ?: ""
                    BasicTextField(
                        value = v,
                        onValueChange = { onChange(r, c, it) },
                        singleLine = true,
                        textStyle = TextStyle(fontSize = 12.5.sp, color = Pal.text, fontWeight = if (r == 0) FontWeight.SemiBold else FontWeight.Normal),
                        modifier = Modifier.width(132.dp).padding(1.dp).background(Pal.surface, RoundedCornerShape(6.dp)).border(1.dp, Pal.border, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 7.dp)
                    )
                }
            }
        }
    }
}

private fun decodeSampled(path: String, maxDim: Int = 2400): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    var sample = 1
    while (bounds.outWidth / sample > maxDim || bounds.outHeight / sample > maxDim) sample *= 2
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    return runCatching { BitmapFactory.decodeFile(path, opts) }.getOrNull()
}

@Composable
private fun ImageView(file: File) {
    var bmp by remember(file.absolutePath) { mutableStateOf<Bitmap?>(null) }
    var tried by remember(file.absolutePath) { mutableStateOf(false) }
    var scale by remember(file.absolutePath) { mutableStateOf(1f) }
    var dx by remember(file.absolutePath) { mutableStateOf(0f) }
    var dy by remember(file.absolutePath) { mutableStateOf(0f) }
    LaunchedEffect(file.absolutePath) {
        bmp = withContext(Dispatchers.IO) { decodeSampled(file.absolutePath) }
        tried = true
    }
    Column(Modifier.fillMaxSize()) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("−", { scale = (scale / 1.25f).coerceIn(0.25f, 8f) })
            PillButton("+", { scale = (scale * 1.25f).coerceIn(0.25f, 8f) })
            PillButton("1:1", { scale = 1f; dx = 0f; dy = 0f })
            Text("${(scale * 100).toInt()}% · csippentéssel is nagyítható", fontSize = 11.sp, color = Pal.muted)
        }
        Spacer(Modifier.height(6.dp))
        Box(
            Modifier.weight(1f).fillMaxWidth().background(Pal.surface2, RoundedCornerShape(12.dp))
                .pointerInput(Unit) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        scale = (scale * zoom).coerceIn(0.25f, 8f)
                        dx += pan.x
                        dy += pan.y
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            val b = bmp
            if (b != null) {
                Image(b.asImageBitmap(), contentDescription = file.name, modifier = Modifier.fillMaxWidth().graphicsLayer(scaleX = scale, scaleY = scale, translationX = dx, translationY = dy))
            } else if (tried) {
                Text("Ez a képformátum a telefonon nem jeleníthető meg (pl. HEIC/ICO). Az AI és a fájlműveletek ettől még elérik.", fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp, modifier = Modifier.padding(16.dp))
            } else {
                Text("Betöltés…", fontSize = 13.sp, color = Pal.muted)
            }
        }
    }
}

@Composable
private fun PdfView(file: File) {
    var pageCount by remember(file.absolutePath) { mutableStateOf(0) }
    var page by remember(file.absolutePath) { mutableStateOf(0) }
    var bmp by remember(file.absolutePath) { mutableStateOf<Bitmap?>(null) }
    var err by remember(file.absolutePath) { mutableStateOf("") }
    var zoom by remember(file.absolutePath) { mutableStateOf(1f) }
    var renderer by remember(file.absolutePath) { mutableStateOf<PdfRenderer?>(null) }
    var pfd by remember(file.absolutePath) { mutableStateOf<ParcelFileDescriptor?>(null) }
    DisposableEffect(file.absolutePath) {
        runCatching {
            val fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            pfd = fd
            val r = PdfRenderer(fd)
            renderer = r
            pageCount = r.pageCount
        }.onFailure { err = "A PDF nem nyitható meg: ${it.message}" }
        onDispose {
            runCatching { renderer?.close() }
            runCatching { pfd?.close() }
            renderer = null
            pfd = null
        }
    }
    LaunchedEffect(page, zoom, renderer) {
        val r = renderer ?: return@LaunchedEffect
        bmp = withContext(Dispatchers.IO) {
            runCatching {
                val p = r.openPage(page)
                try {
                    val w = (1240 * zoom).toInt().coerceIn(400, 3600)
                    val h = (w.toLong() * p.height / p.width.coerceAtLeast(1)).toInt().coerceIn(1, 7000)
                    val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    b.eraseColor(android.graphics.Color.WHITE)
                    p.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    b
                } finally {
                    runCatching { p.close() }
                }
            }.getOrNull()
        }
    }
    Column(Modifier.fillMaxSize()) {
        if (err.isNotBlank()) { Text(err, fontSize = 13.sp, color = Pal.danger); return@Column }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("Előző", { if (page > 0) page-- }, enabled = page > 0)
            Text("${if (pageCount > 0) page + 1 else 0} / $pageCount", fontSize = 12.5.sp, color = Pal.text)
            PillButton("Következő", { if (page + 1 < pageCount) page++ }, enabled = page + 1 < pageCount)
            PillButton("−", { zoom = (zoom / 1.25f).coerceIn(0.5f, 4f) })
            PillButton("+", { zoom = (zoom * 1.25f).coerceIn(0.5f, 4f) })
        }
        Spacer(Modifier.height(6.dp))
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().background(Pal.surface2, RoundedCornerShape(12.dp))) {
            val w = maxWidth
            val b = bmp
            if (b == null) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("A PDF betöltése…", fontSize = 13.sp, color = Pal.muted) }
            else Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState())) {
                Image(b.asImageBitmap(), contentDescription = "PDF ${page + 1}. oldal", modifier = Modifier.width(w * zoom).aspectRatio(b.width.toFloat() / b.height.coerceAtLeast(1)))
            }
        }
    }
}

@Composable
private fun PresentationView(file: File) {
    var slides by remember(file.absolutePath) { mutableStateOf<List<FileOpenSupport.Slide>?>(null) }
    var err by remember(file.absolutePath) { mutableStateOf("") }
    LaunchedEffect(file.absolutePath) {
        val r = withContext(Dispatchers.IO) { runCatching { FileOpenSupport.pptxSlides(file) } }
        r.onSuccess { slides = it }.onFailure { err = "A bemutató nem olvasható: ${it.message}" }
    }
    val list = slides
    if (list == null) { Text(if (err.isNotBlank()) err else "A bemutató betöltése…", fontSize = 13.sp, color = Pal.muted); return }
    if (list.isEmpty()) { Text("A bemutatóban nem találtam diákat.", fontSize = 13.sp, color = Pal.muted); return }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("${list.size} dia · diánkénti szöveges nézet", fontSize = 11.5.sp, color = Pal.muted)
        list.forEach { s ->
            SectionCard {
                Text("${s.index}. dia", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Pal.accent)
                if (s.paragraphs.isEmpty()) Text("(nincs szöveg ezen a dián)", fontSize = 13.sp, color = Pal.muted)
                else s.paragraphs.forEach { p -> Text("• $p", fontSize = 13.5.sp, color = Pal.text, lineHeight = 19.sp) }
            }
        }
    }
}

@Composable
private fun AudioPlayer(file: File) {
    var player by remember(file.absolutePath) { mutableStateOf<MediaPlayer?>(null) }
    var playing by remember(file.absolutePath) { mutableStateOf(false) }
    var pos by remember(file.absolutePath) { mutableStateOf(0) }
    var dur by remember(file.absolutePath) { mutableStateOf(0) }
    var err by remember(file.absolutePath) { mutableStateOf("") }
    DisposableEffect(file.absolutePath) {
        val mp = MediaPlayer()
        runCatching {
            mp.setDataSource(file.absolutePath)
            mp.prepare()
            dur = mp.duration
        }.onFailure { err = "A hangfájl nem játszható le: ${it.message}" }
        mp.setOnCompletionListener { playing = false; pos = 0; runCatching { mp.seekTo(0) } }
        player = mp
        onDispose { runCatching { mp.release() } }
    }
    LaunchedEffect(playing) {
        while (playing) {
            runCatching { player?.currentPosition?.let { pos = it } }
            delay(300)
        }
    }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("🎵 ${file.name}", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text)
        if (err.isNotBlank()) { Text(err, fontSize = 13.sp, color = Pal.danger); return@Column }
        Box(Modifier.fillMaxWidth().height(8.dp).background(Pal.surface2, RoundedCornerShape(4.dp))) {
            val frac = if (dur > 0) (pos.toFloat() / dur).coerceIn(0f, 1f) else 0f
            Box(Modifier.fillMaxWidth(frac).fillMaxHeight().background(Pal.accent, RoundedCornerShape(4.dp)))
        }
        Text("${fmtClock(pos)} / ${fmtClock(dur)}", fontSize = 12.sp, color = Pal.muted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton(if (playing) "Szünet" else "Lejátszás", {
                val mp = player ?: return@PrimaryButton
                runCatching {
                    if (playing) mp.pause() else { if (!mp.isPlaying) { if (pos == 0) mp.seekTo(0); mp.start() } }
                    playing = !playing
                }.onFailure { err = "Lejátszási hiba: ${it.message}" }
            })
            PillButton("−10 mp", { runCatching { player?.seekTo((pos - 10000).coerceAtLeast(0)) } })
            PillButton("+10 mp", { runCatching { player?.seekTo((pos + 10000).coerceAtMost(dur.coerceAtLeast(0))) } })
            PillButton("Elejétől", { runCatching { player?.seekTo(0); pos = 0 } })
        }
    }
}

@Composable
private fun VideoPlayer(file: File) {
    var err by remember(file.absolutePath) { mutableStateOf("") }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.fillMaxWidth().height(250.dp).background(Color.Black, RoundedCornerShape(12.dp))) {
            AndroidView(factory = { c ->
                VideoView(c).apply {
                    val mc = MediaController(c)
                    mc.setAnchorView(this)
                    setMediaController(mc)
                    setOnErrorListener { _, what, extra -> err = "A videó nem játszható le (hibakód: $what/$extra)"; true }
                    setVideoPath(file.absolutePath)
                    setOnPreparedListener { mp -> mp.isLooping = false; runCatching { start() } }
                }
            }, modifier = Modifier.fillMaxSize(), onRelease = { it.stopPlayback() })
        }
        if (err.isNotBlank()) Text(err, fontSize = 13.sp, color = Pal.danger)
        Text("Érintsd meg a videót, és a megjelenő vezérlőkkel állítsd meg vagy tekerd. A film hangja a készülék hangerején szól.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
    }
}

@Composable
private fun ArchiveView(doc: OpenedDoc, onOpenEntry: (String) -> Unit) {
    val ctx = LocalContext.current
    val rev = OpenedFiles.rev
    var entries by remember(doc.id) { mutableStateOf<List<FileOpenSupport.ArcEntry>?>(null) }
    var err by remember(doc.id) { mutableStateOf("") }
    LaunchedEffect(doc.id) {
        val r = withContext(Dispatchers.IO) { runCatching { FileOpenSupport.listArchive(OpenedFiles.workFile(doc)) } }
        r.onSuccess { entries = it }.onFailure { err = "Az archívum nem olvasható: ${it.message}" }
    }
    val cur = OpenedFiles.find(doc.id) ?: doc
    val tree = remember(doc.id, rev, cur.treeUri, cur.folderName) { runCatching { OpenedFiles.treeFiles(ctx, cur) }.getOrDefault(emptyList()) }
    Column(Modifier.fillMaxSize()) {
        val list = entries
        if (list == null) {
            Text(if (err.isNotBlank()) err else "Az archívum olvasása…", fontSize = 13.sp, color = Pal.muted)
        } else {
            Text("${list.count { !it.dir }} fájl · ${list.count { it.dir }} mappa · koppints egy fájlra a megnyitáshoz", fontSize = 11.5.sp, color = Pal.muted)
            Spacer(Modifier.height(4.dp))
            if (list.isEmpty()) Text("Az archívum üres.", fontSize = 13.sp, color = Pal.muted)
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                items(list, key = { it.name }) { e ->
                    val depth = e.name.count { it == '/' }
                    val label = e.name.trimEnd('/').substringAfterLast('/')
                    if (e.dir) {
                        Row(Modifier.fillMaxWidth().padding(start = (depth * 14).dp, top = 6.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("📁 $label", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Pal.textSoft)
                        }
                    } else {
                        Row(
                            Modifier.fillMaxWidth().padding(start = (depth * 14).dp).background(Pal.surface, RoundedCornerShape(8.dp)).clickable { onOpenEntry(e.name) }.padding(horizontal = 8.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(kindEmoji(FileOpenSupport.kind(label)), fontSize = 14.sp)
                            Spacer(Modifier.width(8.dp))
                            Text(label, fontSize = 13.sp, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            Text(FileOpenSupport.humanSize(e.size), fontSize = 11.sp, color = Pal.muted)
                        }
                    }
                }
            }
        }
        if (tree.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text("Kibontva ide: ${cur.folderName ?: "kiválasztott mappa"} (${tree.size} elem) – koppints a megnyitáshoz", fontSize = 11.5.sp, color = Pal.accent, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                tree.take(60).forEach { df ->
                    PillButton(df.name ?: "?", {
                        if (df.isDirectory) toast(ctx, "Mappa: ${df.name}")
                        else {
                            val res = runCatching { OpenedFiles.openUri(ctx, df.uri, "tree") }.getOrNull()
                            if (res == null) toast(ctx, "A fájl nem nyitható meg: ${df.name}")
                        }
                    })
                }
            }
        }
    }
}
