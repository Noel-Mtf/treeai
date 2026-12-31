package hu.treeai.android.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas as GCanvas
import android.graphics.Paint as GPaint
import android.graphics.Path as GPath
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.ui.layout.ContentScale
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import hu.treeai.android.paint.PaintModel
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.CreditCard
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Save
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtDateTime
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.Preview
import hu.treeai.android.model.Attachment
import hu.treeai.android.model.Note
import hu.treeai.android.remote.RemoteClient
import hu.treeai.android.sync.CloudNotes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONTokener
import java.io.File
import java.net.URLEncoder

/* --------------------------------- jegyzetek -------------------------------- */

@Composable
fun NotesPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val s = Db.settings.value
    var syncing by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }
    fun sync() {
        if (syncing) return
        if (s.syncCode.isBlank()) { toast(ctx, "Előbb add meg a szinkronkódot a Beállításokban."); return }
        syncing = true; status = "Szinkronizálás…"
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { CloudNotes.sync() } }
            syncing = false
            r.onSuccess { res -> status = if (res.error != null) "Hiba: ${res.error}" else "Kész: ${res.pushed} feltöltve, ${res.pulled} letöltve, ${res.removed} törölve." }
            r.onFailure { status = "Hiba: ${it.message}" }
        }
    }
    val list = Db.notes.filter { !it.deleted }.sortedByDescending { it.updatedAt }
    PanelScaffold("Jegyzetek", trailing = {
        if (s.syncEnabled) IconBtn(Icons.Rounded.Sync, "Szinkron most", { sync() }, tint = if (syncing) Pal.muted else Pal.accent)
        IconBtn(Icons.Rounded.Add, "Új jegyzet", {
            val now = System.currentTimeMillis()
            val n = Note(id = newId("n"), title = "", body = "", createdAt = now, updatedAt = now, dirty = true)
            Db.saveNote(n)
            UiState.openPanel("noteEdit", n.id)
        })
    }) {
        val hint = when {
            !s.syncEnabled -> "A felhőszinkron ki van kapcsolva. A Beállításokban közös szinkronkódot adhatsz meg a laptopon és a telefonon, és a jegyzetek mindkét eszközön megjelennek (Firestore)."
            s.syncCode.isBlank() -> "A felhőszinkron be van kapcsolva, de még nincs szinkronkód megadva a Beállításokban."
            else -> "Felhőszinkron bekapcsolva. A ✎ gombbal a jegyzetben szerkeszthetsz (formázott előnézet és Markdown eszköztár). " + status
        }
        Text(hint, fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
        if (list.isEmpty()) EmptyState("📝", "Még nincs jegyzet", "Koppints a jobb felső + gombra, vagy kérd meg a TreeBit/TreeByte-ot: „Írj egy jegyzetet…”.")
        list.forEach { n ->
            RowCard(onClick = { UiState.openPanel("noteEdit", n.id) }) {
                Column(Modifier.weight(1f)) {
                    Text(n.title.ifBlank { "Cím nélkül" }, fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val preview = n.body.replace(Regex("[#*`>\\-\\[\\]]"), " ").replace(Regex("\\s+"), " ").trim()
                    if (preview.isNotBlank()) Text(preview, fontSize = 12.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                    Text(fmtRelative(n.updatedAt) + (if (s.syncEnabled && n.dirty) " · még nincs feltöltve" else ""), fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                }
                if (s.syncEnabled && n.dirty) Dot(Pal.amber)
            }
        }
    }
}

@Composable
private fun ToolBtn(label: String, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(9.dp), color = Pal.surface, border = BorderStroke(1.dp, Pal.border),
        modifier = Modifier.clip(RoundedCornerShape(9.dp)).clickable { onClick() }
    ) {
        Text(label, fontSize = 13.sp, color = Pal.textSoft, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp))
    }
}

private fun wrapSel(v: TextFieldValue, before: String, after: String = before): TextFieldValue {
    val t = v.text
    val s = minOf(v.selection.start, v.selection.end).coerceIn(0, t.length)
    val e = maxOf(v.selection.start, v.selection.end).coerceIn(0, t.length)
    val sel = t.substring(s, e)
    val nt = t.substring(0, s) + before + sel + after + t.substring(e)
    return TextFieldValue(nt, TextRange(s + before.length, s + before.length + sel.length))
}

private fun prefixSel(v: TextFieldValue, prefix: String): TextFieldValue {
    val t = v.text
    val s = minOf(v.selection.start, v.selection.end).coerceIn(0, t.length)
    val e = maxOf(v.selection.start, v.selection.end).coerceIn(0, t.length)
    val lineStart = if (s == 0) 0 else { val nl = t.lastIndexOf('\n', s - 1); if (nl < 0) 0 else nl + 1 }
    val segment = t.substring(lineStart, e)
    val changed = segment.split("\n").joinToString("\n") { if (it.startsWith(prefix)) it else prefix + it }
    val nt = t.substring(0, lineStart) + changed + t.substring(e)
    return TextFieldValue(nt, TextRange(lineStart + changed.length, lineStart + changed.length))
}

@Composable
fun NoteEditPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val id = UiState.panelArg
    val note = Db.note(id)
    if (note == null) {
        PanelScaffold("Jegyzet") { EmptyState("📝", "A jegyzet nem található", "Lehet, hogy közben törölted vagy a szinkron felülírta.") }
        return
    }
    var title by remember(id) { mutableStateOf(note.title) }
    var value by remember(id) { mutableStateOf(TextFieldValue(note.body, TextRange(note.body.length))) }
    var preview by remember(id) { mutableStateOf(false) }
    var confirmDel by remember { mutableStateOf(false) }

    fun save(newTitle: String = title, newBody: String = value.text) {
        val cur = Db.note(id) ?: return
        Db.saveNote(cur.copy(title = newTitle, body = newBody, updatedAt = System.currentTimeMillis(), dirty = true))
    }

    PanelScaffold("Jegyzet", scroll = false, trailing = {
        IconBtn(if (preview) Icons.Rounded.Edit else Icons.Rounded.Visibility, if (preview) "Szerkesztés" else "Előnézet", { preview = !preview }, tint = if (preview) Pal.accent else Pal.textSoft)
        IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { confirmDel = true }, tint = Pal.danger)
    }) {
        OutlinedTextField(
            value = title, onValueChange = { title = it; save(newTitle = it) },
            placeholder = { Text("Jegyzet címe", color = Pal.muted.copy(alpha = 0.7f), fontSize = 16.sp) },
            singleLine = true, textStyle = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Pal.text),
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
            shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()
        )
        if (!preview) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ToolBtn("B") { value = wrapSel(value, "**"); save() }
                ToolBtn("I") { value = wrapSel(value, "_"); save() }
                ToolBtn("H1") { value = prefixSel(value, "# "); save() }
                ToolBtn("H2") { value = prefixSel(value, "## "); save() }
                ToolBtn("• Lista") { value = prefixSel(value, "- "); save() }
                ToolBtn("1. Lista") { value = prefixSel(value, "1. "); save() }
                ToolBtn("❝ Idézet") { value = prefixSel(value, "> "); save() }
                ToolBtn("`Kód`") { value = wrapSel(value, "`"); save() }
                ToolBtn("Kódblokk") { value = wrapSel(value, "\n```\n", "\n```\n"); save() }
                ToolBtn("Link") { value = wrapSel(value, "[", "](https://)"); save() }
                ToolBtn("Táblázat") {
                    val tbl = "\n| Oszlop 1 | Oszlop 2 |\n| --- | --- |\n| | |\n"
                    val t = value.text; val p = value.selection.start.coerceIn(0, t.length)
                    value = TextFieldValue(t.substring(0, p) + tbl + t.substring(p), TextRange(p + tbl.length)); save()
                }
                ToolBtn("— Vonal") {
                    val t = value.text; val p = value.selection.start.coerceIn(0, t.length)
                    value = TextFieldValue(t.substring(0, p) + "\n---\n" + t.substring(p), TextRange(p + 6)); save()
                }
            }
        }
        if (preview) {
            Column(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Pal.surface).border(1.dp, Pal.border, RoundedCornerShape(12.dp)).verticalScroll(rememberScrollState()).padding(14.dp)) {
                if (value.text.isBlank()) Text("Az előnézet itt jelenik meg. Koppints a ceruzára a szerkesztéshez.", fontSize = 13.5.sp, color = Pal.muted)
                else MarkdownText(value.text, onLink = { openUrl(ctx, it) })
            }
        } else {
            OutlinedTextField(
                value = value, onValueChange = { value = it; save() },
                placeholder = { Text("Írd ide a jegyzetet… (Markdown: **félkövér**, # címsor, - lista)", color = Pal.muted.copy(alpha = 0.7f), fontSize = 14.sp) },
                textStyle = TextStyle(fontSize = 15.sp, color = Pal.text, lineHeight = 22.sp),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
                shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f).fillMaxWidth()
            )
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                (if (Db.settings.value.syncEnabled) (if (note.dirty) "Mentve a telefonon · még nincs a felhőben" else "Szinkronizálva a felhővel") else "Mentve a telefonon") + " · ${fmtDateTime(note.updatedAt)}",
                fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.weight(1f), maxLines = 2
            )
            val host = Db.hosts.firstOrNull()
            if (host != null) PillButton("Laptopra", {
                scope.launch {
                    val ok = withContext(Dispatchers.IO) { runCatching { RemoteClient(host).saveNote(null, title, value.text) }.isSuccess }
                    toast(ctx, if (ok) "Elküldve a laptopra (${host.name})" else "Nem sikerült elküldeni a laptopra")
                }
            })
        }
    }
    if (confirmDel) {
        ConfirmDialog("Jegyzet törlése", "Törlöd a(z) „${title.ifBlank { "Cím nélkül" }}” jegyzetet?", onConfirm = {
            Db.deleteNote(id)
            confirmDel = false
            UiState.openPanel("notes")
        }, onDismiss = { confirmDel = false })
    }
}

/* ---------------------------------- festés --------------------------------- */
/*
 * Festő panel (1.0.5): szabadkézi rajz mellett megnyitott képfájlok szerkesztése.
 *  - Ha a panel egy képpel nyílik (panelArg = a kép útvonala, pl. a chatben generált kép
 *    „Megnyitás a festőben” gombjáról vagy a fájlmegnyitó képnézetéből), a kép lesz a vászon
 *    háttere, és a rajzok rá kerülnek. Mentéskor az eredeti fájlba, az eredeti formátumban
 *    (png / jpg / webp, más esetben PNG) írunk vissza.
 *  - Eszközök: ecset, radír (a képen valódi törlés átlátszóra), vonal, téglalap, ellipszis,
 *    színek, vonalvastagság, visszavonás, törlés, galéria, „Mentés másként” (rendszer-választó).
 *  - A műveletek listája (PaintOp) a tiszta modellben van (paint/PaintModel.kt), a képet
 *    mindig a háttérből + a műveletekből rajzoljuk újra, így a visszavonás mindig pontos.
 */

private fun paintFiles(): List<File> = runCatching { Db.paintDir().listFiles { f -> f.isFile && f.name.endsWith(".png") }?.sortedByDescending { it.lastModified() }.orEmpty() }.getOrDefault(emptyList())

/** Kép dekódolása legfeljebb PaintModel.MAX_DIM pixelre (inSampleSize-szal, hogy ne fogyjon el a memória). */
private fun decodeScaled(path: String): Bitmap? = runCatching {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, o)
    if (o.outWidth <= 0 || o.outHeight <= 0) return null
    val sample = hu.treeai.android.paint.PaintModel.sampleSizeFor(o.outWidth, o.outHeight)
    val opt = BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.ARGB_8888 }
    val b = BitmapFactory.decodeFile(path, opt) ?: return null
    if (b.isMutable) b else b.copy(Bitmap.Config.ARGB_8888, true)
}.getOrNull()

private fun paintOf(op: hu.treeai.android.paint.PaintOp, scale: Float): GPaint = GPaint().apply {
    isAntiAlias = true
    style = GPaint.Style.STROKE
    strokeCap = GPaint.Cap.ROUND
    strokeJoin = GPaint.Join.ROUND
    strokeWidth = op.width / scale
    if (op.erase) {
        color = android.graphics.Color.TRANSPARENT
        xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR)
    } else color = op.color
}

/** Egy művelet kirajzolása a vászonra. A `scale` a kép és a képernyő aránya (kép px / képernyő px). */
private fun drawPaintOp(c: GCanvas, op: hu.treeai.android.paint.PaintOp, scale: Float) {
    val p = paintOf(op, scale)
    fun sx(v: Float) = v / scale
    when (op) {
        is hu.treeai.android.paint.StrokeOp -> {
            if (op.pts.isEmpty()) return
            if (op.pts.size == 1) {
                val f = GPaint(p).apply { style = GPaint.Style.FILL }
                c.drawCircle(sx(op.pts[0].x), sx(op.pts[0].y), op.width / scale / 2f, f)
            } else {
                val path = GPath()
                path.moveTo(sx(op.pts[0].x), sx(op.pts[0].y))
                for (i in 1 until op.pts.size) path.lineTo(sx(op.pts[i].x), sx(op.pts[i].y))
                c.drawPath(path, p)
            }
        }
        is hu.treeai.android.paint.ShapeOp -> {
            val pts = hu.treeai.android.paint.PaintModel.shapePoints(op.kind, op.x1, op.y1, op.x2, op.y2)
            if (pts.isEmpty()) return
            val path = GPath()
            path.moveTo(sx(pts[0].x), sx(pts[0].y))
            for (i in 1 until pts.size) path.lineTo(sx(pts[i].x), sx(pts[i].y))
            c.drawPath(path, p)
        }
    }
}

/**
 * A háttérkép (vagy fehér vászon) + a műveletek kirajzolása egy új bitmapre.
 * base == null esetén fehér vászon készül a megadott méretben (szabad rajzolás).
 */
private fun renderPaint(base: Bitmap?, canvas: IntSize, ops: List<hu.treeai.android.paint.PaintOp>): Bitmap? {
    val w = base?.width ?: canvas.width
    val h = base?.height ?: canvas.height
    if (w <= 0 || h <= 0) return null
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val c = GCanvas(bmp)
    if (base != null) c.drawBitmap(base, 0f, 0f, null) else c.drawColor(android.graphics.Color.WHITE)
    // A műveletek koordinátái és vonalvastagsága már a kép pixeljeiben vannak (a kézmozdulatnál váltjuk át).
    for (op in ops) drawPaintOp(c, op, 1f)
    return bmp
}

@Composable
fun PaintPanel(arg: String = "") {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val ops = remember { mutableStateListOf<hu.treeai.android.paint.PaintOp>() }
    val palette = listOf(Color(0xFF292821), Pal.accent, Color(0xFF3B6FB6), Color(0xFFC0503F), Color(0xFFD98B2B), Color(0xFF8A5BB8), Color(0xFF2E8B8B), Color(0xFF7D786B), Color.White)
    var penColor by remember { mutableStateOf(Pal.accent) }
    var width by remember { mutableStateOf(6f) }
    var tool by remember { mutableStateOf("brush") }   // brush | eraser | line | rect | ellipse
    var drawSize by remember { mutableStateOf(IntSize.Zero) }
    var gallery by remember { mutableStateOf(false) }
    var files by remember { mutableStateOf(paintFiles()) }
    var srcPath by remember(arg) { mutableStateOf(arg) }
    var base by remember { mutableStateOf<Bitmap?>(null) }
    var work by remember { mutableStateOf<Bitmap?>(null) }
    var loadMsg by remember { mutableStateOf("") }
    var drag by remember { mutableStateOf<hu.treeai.android.paint.PaintOp?>(null) }
    var hexText by remember { mutableStateOf("") }
    var regenOpen by remember { mutableStateOf(false) }        // 1.0.8: Átalakítás leírással
    var regenBusy by remember { mutableStateOf(false) }

    // A megnyitott kép betöltése (ha a panel útvonallal nyílt).
    LaunchedEffect(srcPath) {
        ops.clear(); drag = null; work = null; loadMsg = ""
        base = if (srcPath.isNotBlank()) {
            val b = withContext(Dispatchers.IO) { decodeScaled(srcPath) }
            if (b == null) loadMsg = "A(z) „${srcPath.substringAfterLast('/')}” képet a telefon nem tudta dekódolni (pl. SVG vagy sérült fájl). A rajzolás üres vászonnal indul."
            b
        } else null
    }
    // A kép újrarajzolása, ha változott a műveletlista, a háttér vagy a vászon mérete.
    LaunchedEffect(ops.size, base, drawSize) {
        work = when {
            ops.isEmpty() -> base
            base == null && (drawSize.width <= 0 || drawSize.height <= 0) -> null
            else -> withContext(Dispatchers.Default) { renderPaint(base, drawSize, ops.toList()) }
        }
    }

    val scale = if (base != null && drawSize.width > 0) base!!.width.toFloat() / drawSize.width else 1f

    fun buildBitmap(): Bitmap? {
        val b = base
        if (b != null && ops.isEmpty()) return b
        if (b == null && (drawSize.width <= 0 || drawSize.height <= 0)) return null
        return renderPaint(b, drawSize, ops.toList())
    }

    /** Bitmap kiírása fájlba a formátumnak megfelelően (JPEG/WEBP esetén fehér háttérrel). */
    fun writeBitmap(bmp: Bitmap, f: File, fmt: String): Boolean = runCatching {
        var out = bmp
        if (fmt != "PNG") {
            val w = Bitmap.createBitmap(bmp.width, bmp.height, Bitmap.Config.ARGB_8888)
            val c = GCanvas(w)
            c.drawColor(android.graphics.Color.WHITE)
            c.drawBitmap(bmp, 0f, 0f, null)
            out = w
        }
        val cf = when (fmt) { "JPEG" -> Bitmap.CompressFormat.JPEG; "WEBP" -> Bitmap.CompressFormat.WEBP; else -> Bitmap.CompressFormat.PNG }
        f.parentFile?.mkdirs()
        f.outputStream().use { out.compress(cf, 95, it) }
    }.isSuccess

    fun saveToSource(): Boolean {
        val bmp = buildBitmap() ?: return false
        val fmt = hu.treeai.android.paint.PaintModel.formatFor(hu.treeai.android.paint.PaintModel.extOf(srcPath))
        val ok = writeBitmap(bmp, File(srcPath), fmt)
        if (ok) { work = bmp; ops.clear() }
        return ok
    }

    fun saveToGallery(): File? {
        val bmp = buildBitmap() ?: return null
        val f = File(Db.paintDir(), "festmeny-${System.currentTimeMillis()}.png")
        return if (writeBitmap(bmp, f, "PNG")) f else null
    }

    fun save(attachToChat: Boolean) {
        if (ops.isEmpty() && base == null) { toast(ctx, "Előbb rajzolj valamit, vagy nyiss meg egy képet."); return }
        if (attachToChat) {
            val f = saveToGallery()
            if (f == null) { toast(ctx, "Nem sikerült a kép mentése."); return }
            if (srcPath.isNotBlank() && ops.isNotEmpty()) runCatching { saveToSource() }
            files = paintFiles()
            UiState.pending.add(Attachment(name = f.name, path = f.absolutePath, kind = "image", size = f.length(), mime = "image/png"))
            toast(ctx, "A kép mellékletként a beírómezőnél vár")
            UiState.closePanel()
            return
        }
        if (srcPath.isNotBlank()) {
            if (ops.isEmpty()) { toast(ctx, "Nincs változás, amit menteni kellene."); return }
            if (saveToSource()) { toast(ctx, "Mentve az eredeti fájlba (${srcPath.substringAfterLast('/')})."); files = paintFiles() }
            else toast(ctx, "Nem sikerült a mentés ide: $srcPath")
            return
        }
        val f = saveToGallery()
        if (f == null) toast(ctx, "Nem sikerült a kép mentése.") else { files = paintFiles(); toast(ctx, "Mentve: ${f.name}") }
    }

    // „Mentés másként” a rendszer választójával (Storage Access Framework): PNG-t ír a választott helyre.
    var exportToken by remember { mutableStateOf("") }
    DisposableEffect(Unit) {
        SavePicker.onSaved = { purpose, uri ->
            if (purpose.startsWith("paint:") && uri != null) {
                val bmp = runCatching { buildBitmap() }.getOrNull()
                if (bmp == null) toast(ctx, "Nincs mit menteni.") else {
                    val ok = runCatching {
                        ctx.contentResolver.openOutputStream(uri)?.use { os ->
                            val fmt = hu.treeai.android.paint.PaintModel.formatFor(hu.treeai.android.paint.PaintModel.extOf(purpose.removePrefix("paint:")))
                            if (fmt == "PNG") bmp.compress(Bitmap.CompressFormat.PNG, 100, os) else {
                                val w = Bitmap.createBitmap(bmp.width, bmp.height, Bitmap.Config.ARGB_8888)
                                val c = GCanvas(w); c.drawColor(android.graphics.Color.WHITE); c.drawBitmap(bmp, 0f, 0f, null)
                                w.compress(if (fmt == "JPEG") Bitmap.CompressFormat.JPEG else Bitmap.CompressFormat.WEBP, 95, os)
                            }
                        } != null
                    }.getOrDefault(false)
                    toast(ctx, if (ok) "Mentve a választott helyre." else "Nem sikerült a mentés a választott helyre.")
                }
            }
        }
        onDispose { SavePicker.onSaved = null }
    }

    fun exportAs() {
        if (ops.isEmpty() && base == null) { toast(ctx, "Előbb rajzolj valamit, vagy nyiss meg egy képet."); return }
        val now = System.currentTimeMillis()
        val name = if (srcPath.isNotBlank()) srcPath.substringAfterLast('/').substringBeforeLast('.') + "-szerkesztett-$now.png"
        else hu.treeai.android.paint.PaintModel.saveName(null, now)
        exportToken = "paint:$name"
        AppHost.createDoc?.invoke(exportToken, name) ?: toast(ctx, "A mentés-választó most nem érhető el.")
    }

    PanelScaffold(if (srcPath.isNotBlank()) "Festés – ${srcPath.substringAfterLast('/')}" else "Festés", scroll = false, trailing = {
        IconBtn(Icons.Rounded.Save, "Kép mentése", { save(false) }, tint = Pal.accent)
        IconBtn(Icons.Rounded.Add, "Kép a chatbe", { save(true) }, tint = Pal.accent)
    }) {
        Box(
            Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(14.dp)).background(Color(0xFFE6E3DA)).border(1.dp, Pal.border, RoundedCornerShape(14.dp)),
            contentAlignment = Alignment.Center
        ) {
            val b = base
            Box(
                Modifier
                    .then(if (b != null) Modifier.aspectRatio(b.width.toFloat() / b.height, matchHeightConstraintsFirst = true) else Modifier.fillMaxSize())
                    .background(Color.White)
                    .onSizeChanged { drawSize = it }
                    .pointerInput(tool, penColor, width, base) {
                        val erase = tool == "eraser"
                        val boxW = size.width
                        val bb = base
                        val sc = if (bb != null && boxW > 0) bb.width.toFloat() / boxW else 1f
                        fun toImg(o: Offset): hu.treeai.android.paint.Pt = hu.treeai.android.paint.Pt(o.x * sc, o.y * sc)
                        fun penW(): Float = width * sc
                        detectDragGestures(
                            onDragStart = { off ->
                                val p = toImg(off)
                                drag = if (tool == "brush" || tool == "eraser")
                                    hu.treeai.android.paint.StrokeOp(listOf(p), penColor.toArgb(), penW(), erase)
                                else hu.treeai.android.paint.ShapeOp(tool, p.x, p.y, p.x, p.y, penColor.toArgb(), penW())
                            },
                            onDrag = { change, _ ->
                                change.consume()
                                val p = toImg(change.position)
                                drag = when (val d = drag) {
                                    is hu.treeai.android.paint.StrokeOp -> d.copy(pts = d.pts + p)
                                    is hu.treeai.android.paint.ShapeOp -> d.copy(x2 = p.x, y2 = p.y)
                                    null -> null
                                }
                            },
                            onDragEnd = { drag?.let { ops.add(it) }; drag = null },
                            onDragCancel = { drag?.let { ops.add(it) }; drag = null }
                        )
                    }
            ) {
                work?.let { Image(it.asImageBitmap(), contentDescription = "Festő vászon", modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Fit) }
                Canvas(Modifier.fillMaxSize()) {
                    val d = drag ?: return@Canvas
                    when (d) {
                        is hu.treeai.android.paint.StrokeOp -> {
                            val pts = d.pts
                            if (pts.isEmpty()) return@Canvas
                            if (pts.size == 1) drawCircle(Color(d.color), d.width / scale / 2f, Offset(pts[0].x / scale, pts[0].y / scale))
                            else {
                                val path = Path()
                                path.moveTo(pts[0].x / scale, pts[0].y / scale)
                                for (i in 1 until pts.size) path.lineTo(pts[i].x / scale, pts[i].y / scale)
                                drawPath(path, Color(d.color), style = Stroke(width = d.width / scale, cap = StrokeCap.Round, join = StrokeJoin.Round))
                            }
                        }
                        is hu.treeai.android.paint.ShapeOp -> {
                            val pts = hu.treeai.android.paint.PaintModel.shapePoints(d.kind, d.x1, d.y1, d.x2, d.y2)
                            if (pts.size >= 2) {
                                val path = Path()
                                path.moveTo(pts[0].x / scale, pts[0].y / scale)
                                for (i in 1 until pts.size) path.lineTo(pts[i].x / scale, pts[i].y / scale)
                                drawPath(path, Color(d.color), style = Stroke(width = d.width / scale, cap = StrokeCap.Round, join = StrokeJoin.Round))
                            }
                        }
                    }
                }
                if (ops.isEmpty() && drag == null && base == null) Text(
                    "Rajzolj az ujjaddal, vagy nyiss meg egy képet a fájlmegnyitóból / a chatben generált kép „Megnyitás a festőben” gombjával. A ✓ menti (megnyitott képnél az eredeti fájlba), a + egyenesen a chatbe küldi képként.",
                    fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.align(Alignment.Center).padding(24.dp)
                )
            }
            if (loadMsg.isNotBlank()) Text(loadMsg, fontSize = 12.sp, color = Pal.danger, modifier = Modifier.align(Alignment.BottomCenter).padding(10.dp))
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("🖌 Ecset", { tool = "brush" }, selected = tool == "brush")
            PillButton("🧽 Radír", { tool = "eraser" }, selected = tool == "eraser")
            PillButton("╱ Vonal", { tool = "line" }, selected = tool == "line")
            PillButton("▭ Téglalap", { tool = "rect" }, selected = tool == "rect")
            PillButton("◯ Ellipszis", { tool = "ellipse" }, selected = tool == "ellipse")
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            palette.forEach { c ->
                Box(Modifier.size(28.dp).clip(CircleShape).background(c).border(if (c == penColor) 3.dp else 1.dp, if (c == penColor) Pal.text else Pal.border, CircleShape).clickable { penColor = c; if (tool == "eraser") tool = "brush" })
            }
            // egyéni szín hexben (pl. #1E88E5)
            var hex by remember { mutableStateOf("") }
            OutlinedTextField(value = hex, onValueChange = { v ->
                hex = v.take(9)
                hu.treeai.android.paint.PaintModel.parseHex(hex)?.let { penColor = Color(it); if (tool == "eraser") tool = "brush" }
            }, placeholder = { Text("#RRGGBB", fontSize = 12.sp, color = Pal.muted) }, singleLine = true, modifier = Modifier.width(120.dp))
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("Vékony", { width = 3f }, selected = width == 3f)
            PillButton("Közepes", { width = 7f }, selected = width == 7f)
            PillButton("Vastag", { width = 14f }, selected = width == 14f)
            PillButton("Visszavonás", { if (ops.isNotEmpty()) ops.removeAt(ops.size - 1) })
            PillButton("Törlés", { ops.clear() })
            PillButton("💾 Mentés másként", { exportAs() })
            PillButton("🖼 Galéria (${files.size})", { gallery = !gallery }, selected = gallery)
            // 1.0.8: a kép átgenerálása AI-val (nem csak szerkesztés) – a mostani képből és a leírásból
            PillButton(if (regenBusy) "✨ Átalakítás…" else "✨ Átalakítás leírással", { if (!regenBusy) regenOpen = true }, enabled = !regenBusy)
        }
        if (regenBusy) Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
            androidx.compose.material3.CircularProgressIndicator(Modifier.size(13.dp), color = Pal.accent, strokeWidth = 1.6.dp)
            Spacer(Modifier.width(8.dp))
            Text("A kép átgenerálása… (a képet referenciaként adva, vagy a leírásából)", fontSize = 12.5.sp, color = Pal.accentStrong)
        }
        if (regenOpen) {
            InputDialog(
                "Átalakítás leírással",
                "Mit változtasson az új képen? (pl. téli táj, havazás, melegebb színek – üresen szép új változat)",
                "", "Átalakítás", false,
                onOk = { ins ->
                    regenOpen = false
                    val bmp = runCatching { buildBitmap() }.getOrNull()
                    if (bmp == null) toast(ctx, "Előbb rajzolj valamit, vagy nyiss meg egy képet.")
                    else {
                        regenBusy = true
                        scope.launch {
                            val res = runCatching {
                                val tmp = File(ctx.cacheDir, "regen-src-${System.currentTimeMillis()}.png")
                                tmp.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                                val out = hu.treeai.android.agent.ExtraTools.regenerateBytes(tmp, ins)
                                runCatching { tmp.delete() }
                                val bytes = out.bytes ?: error(out.error.ifBlank { "Az átgenerálás nem sikerült." })
                                val f = File(Db.paintDir(), "festmeny-${System.currentTimeMillis()}-regen.${hu.treeai.android.agent.ExtraTools.regenExt(bytes)}")
                                f.writeBytes(bytes)
                                f
                            }
                            regenBusy = false
                            res.getOrNull()?.let { f ->
                                files = paintFiles()
                                srcPath = f.absolutePath
                                toast(ctx, "Kész: ${f.name} (${if (ins.isBlank()) "szép új változat" else ins.trim()})")
                            } ?: toast(ctx, res.exceptionOrNull()?.message ?: "Az átgenerálás nem sikerült.")
                        }
                    }
                },
                onDismiss = { regenOpen = false }
            )
        }
        if (gallery) {
            if (files.isEmpty()) Text("Még nincs mentett kép.", fontSize = 13.sp, color = Pal.muted)
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                files.forEach { f ->
                    val bmp = remember(f.absolutePath) { runCatching { BitmapFactory.decodeFile(f.absolutePath) }.getOrNull() }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        if (bmp != null) Image(bmp.asImageBitmap(), contentDescription = f.name, modifier = Modifier.size(96.dp).clip(RoundedCornerShape(10.dp)).background(Color.White).border(1.dp, Pal.border, RoundedCornerShape(10.dp)).clickable {
                            UiState.pending.add(Attachment(name = f.name, path = f.absolutePath, kind = "image", size = f.length(), mime = "image/png"))
                            toast(ctx, "A kép mellékletként a beírómezőnél vár")
                            UiState.closePanel()
                        })
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(fmtRelative(f.lastModified()), fontSize = 10.5.sp, color = Pal.muted)
                            IconBtn(Icons.Rounded.Edit, "Megnyitás a festőben", { srcPath = f.absolutePath }, tint = Pal.accent, size = 28.dp)
                            IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { f.delete(); files = paintFiles() }, tint = Pal.muted, size = 28.dp)
                        }
                    }
                }
            }
        }
    }
}

/* ------------------------------ fájlszerkesztő ------------------------------ */

@Composable
fun EditorPanel() {
    val ctx = LocalContext.current
    val agent = Db.agent(UiState.agentId) ?: Db.bit()
    val rel = UiState.panelArg
    var showNew by remember { mutableStateOf(false) }
    var refresh by remember { mutableStateOf(0) }

    if (rel.isBlank()) {
        val files = remember(refresh, agent.id) { Db.listWorkspace(agent.id) }
        PanelScaffold("File · ${agent.emoji} ${agent.name}", trailing = {
            IconBtn(Icons.Rounded.Add, "Új fájl", { showNew = true })
        }) {
            Text("A(z) ${agent.name} munkaterületének fájljai. A szöveg/kód/SVG közvetlenül szerkeszthető; a kép, PDF, média, Office és tömörített csomag (zip, rar, 7z) megnyitási nézetet kap, az AI pedig a támogatott formátumokat olvashatja.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
            if (files.isEmpty()) EmptyState("📄", "Még nincs szöveges fájl", "Koppints a jobb felső + gombra egy új fájlhoz, vagy kérd meg az ügynököt, hogy készítsen egyet.")
            files.forEach { f ->
                RowCard(onClick = { UiState.openPanel("editor", f.rel) }) {
                Text(when (f.kind) { "image" -> "🖼"; "media" -> "🎬"; "archive" -> "🗜"; "spreadsheet" -> "📊"; "presentation" -> "📽"; "document" -> "📑"; else -> "📄" }, fontSize = 18.sp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(f.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${f.rel} · ${fmtBytes(f.size)} · ${fmtRelative(f.modified)}", fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        if (showNew) {
            InputDialog("Új fájl", "Fájlnév (pl. jegyzet.md, lista.txt)", "", "Létrehozás", false, onOk = { name ->
                val safe = name.trim().replace(Regex("[\\\\/:*?\"<>|]"), "_")
                if (safe.isNotBlank()) {
                    val dir = Db.workspaceDir(agent.id)
                    val f = File(dir, safe)
                    if (!f.exists()) runCatching { f.writeText("") }
                    showNew = false
                    UiState.openPanel("editor", safe)
                }
            }, onDismiss = { showNew = false })
        }
        return
    }

    val file = Db.resolveInWorkspace(agent.id, rel)
    val kind = Db.fileKind(rel)
    var text by remember(rel, agent.id) { mutableStateOf(if (kind == "text") runCatching { file?.readText() ?: "" }.getOrDefault("") else "") }
    var dirty by remember(rel, agent.id) { mutableStateOf(false) }
    // 1.0.8: HTML / Markdown / SVG élő előnézet a beépített WebView-ban (mentés nélkül, gépelés közben).
    val previewable = remember(rel) { Preview.isPreviewable(rel) }
    var previewOn by remember(rel) { mutableStateOf(false) }

    fun save() {
        val f = file ?: return
        if (kind != "text") { toast(ctx, "A(z) $kind fájl megtekinthető, de ebben a nézetben nem szerkeszthető."); return }
        // Visszavonáshoz megőrizzük a fájl mentés előtti állapotát, ha tényleg változik.
        val before = runCatching { if (f.exists()) f.readText() else null }.getOrNull()
        if (before != null && before != text) {
            hu.treeai.android.undo.UndoActions.recordFile(f, "editor", agent.id, UiState.currentChatId.orEmpty(), f.name)
        }
        runCatching { f.parentFile?.mkdirs(); f.writeText(text) }
            .onSuccess { dirty = false; toast(ctx, "Mentve: $rel") }
            .onFailure { toast(ctx, "Nem sikerült menteni: ${it.message}") }
    }

    PanelScaffold("Szerkesztés", scroll = false, trailing = {
        IconBtn(Icons.Rounded.Save, "Mentés", { save() }, tint = if (dirty) Pal.accent else Pal.muted)
    }) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconBtn(Icons.Rounded.ArrowBack, "Vissza a fájllistához", { save(); UiState.openPanel("editor", "") }, size = 34.dp)
            Column(Modifier.weight(1f)) {
                Text(rel, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${agent.emoji} ${agent.name} munkaterülete · ${if (dirty) "mentetlen változás" else "mentve"}", fontSize = 11.5.sp, color = if (dirty) Pal.amber else Pal.muted)
            }
        }
        if (previewable && kind == "text") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton("Szerkesztés", { previewOn = false }, selected = !previewOn)
                PillButton(Preview.label(rel), { previewOn = true }, selected = previewOn)
                Text("élőben frissül, mentés nélkül", fontSize = 11.sp, color = Pal.muted)
            }
            Spacer(Modifier.height(6.dp))
        }
        if (previewable && previewOn && kind == "text") {
            Box(Modifier.weight(1f).fillMaxWidth().border(1.dp, Pal.border, RoundedCornerShape(12.dp))) {
                WebPreview(text, rel, Db.workspaceDir(agent.id), Modifier.fillMaxSize())
            }
        } else
        if (kind == "text") OutlinedTextField(
            value = text, onValueChange = { text = it; dirty = true },
            placeholder = { Text("Ide írd a fájl tartalmát…", color = Pal.muted.copy(alpha = 0.7f), fontSize = 14.sp) },
            textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.5.sp, color = Pal.text, lineHeight = 20.sp),
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
            shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f).fillMaxWidth()
        ) else SectionCard {
            Text("${kind.replaceFirstChar { it.uppercase() }} fájl", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text("${file?.name ?: rel} · ${file?.length() ?: 0} bájt", fontSize = 13.sp, color = Pal.muted)
            Text("Ez a formátum biztonságosan importálható és az AI-eszközök számára olvasható. Ebben a nézetben a közvetlen szövegszerkesztés txt, kód, CSV és SVG fájlokra érhető el.", fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton("Mentés", { save() })
            PillButton("A chatbe", {
                UiState.composer = listOf(UiState.composer, "A(z) $rel fájl tartalma:\n```\n${text.take(12000)}\n```").filter { it.isNotBlank() }.joinToString("\n\n")
                UiState.closePanel()
            })
        }
    }
}

/* --------------------------------- böngésző -------------------------------- */

@Composable
fun BrowserPanel() {
    val ctx = LocalContext.current
    var urlText by remember { mutableStateOf(UiState.browserUrl.ifBlank { "https://www.google.com" }) }
    var loading by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf(0) }
    var webRef by remember { mutableStateOf<WebView?>(null) }
    var loadRequest by remember { mutableStateOf(UiState.browserUrl.ifBlank { "https://www.google.com" }) }

    fun normalize(input: String): String {
        val t = input.trim()
        if (t.isBlank()) return "https://www.google.com"
        if (t.startsWith("http://") || t.startsWith("https://")) return t
        if (t.contains(" ") || !t.contains(".")) return "https://www.google.com/search?q=" + URLEncoder.encode(t, "UTF-8")
        return "https://$t"
    }

    fun go(input: String) {
        val u = normalize(input)
        urlText = u
        loadRequest = u
        UiState.browserUrl = u
    }

    fun pageTextToChat() {
        val w = webRef
        if (w == null) { toast(ctx, "A lap még nem töltődött be."); return }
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
        if (w == null) { toast(ctx, "A lap még nem töltődött be."); return }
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

    PanelScaffold("Böngésző", scroll = false, trailing = {
        IconBtn(Icons.Rounded.CreditCard, "Kosár adatainak kitöltése", { fillCheckout() }, tint = Pal.accent)
        IconBtn(Icons.Rounded.ContentCopy, "Lap szövege a chatbe", { pageTextToChat() }, tint = Pal.accent)
    }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            IconBtn(Icons.Rounded.ArrowBack, "Vissza", { webRef?.let { if (it.canGoBack()) it.goBack() } }, size = 36.dp)
            IconBtn(Icons.Rounded.Refresh, "Újratöltés", { webRef?.reload() }, size = 36.dp)
            OutlinedTextField(
                value = urlText, onValueChange = { urlText = it },
                singleLine = true, shape = RoundedCornerShape(18.dp),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { go(urlText) }),
                textStyle = TextStyle(fontSize = 13.5.sp, color = Pal.text),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
                modifier = Modifier.weight(1f)
            )
        }
        if (loading) LinearProgressIndicator(progress = { progress / 100f }, modifier = Modifier.fillMaxWidth().height(2.dp), color = Pal.accent, trackColor = Pal.surface2)
        AndroidView(
            factory = { c ->
                WebView(c).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.databaseEnabled = true
                    settings.loadWithOverviewMode = true
                    settings.useWideViewPort = true
                    settings.setSupportZoom(true)
                    settings.builtInZoomControls = true
                    settings.displayZoomControls = false
                    settings.userAgentString = settings.userAgentString.replace("; wv", "")
                    webViewClient = object : WebViewClient() {
                        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                            loading = true; progress = 5
                            if (!url.isNullOrBlank()) { urlText = url; UiState.browserUrl = url }
                        }
                        override fun onPageFinished(view: WebView?, url: String?) {
                            loading = false; progress = 100
                            if (!url.isNullOrBlank()) { urlText = url; UiState.browserUrl = url }
                        }
                    }
                    webChromeClient = object : WebChromeClient() {
                        override fun onProgressChanged(view: WebView?, newProgress: Int) { progress = newProgress; loading = newProgress < 100 }
                    }
                    webRef = this
                    loadUrl(loadRequest)
                }
            },
            update = { w ->
                webRef = w
                if (w.url != loadRequest && loadRequest.isNotBlank()) w.loadUrl(loadRequest)
            },
            modifier = Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(12.dp)).border(1.dp, Pal.border, RoundedCornerShape(12.dp))
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Jelentkezz be bármilyen oldalra (pl. Google), és a felső gombbal a lap szövegét a chatbe küldheted a TreeBit/TreeByte-nak.", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.weight(1f), lineHeight = 15.sp)
        }
    }
}
