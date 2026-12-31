package hu.treeai.android.imageedit

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import hu.treeai.android.agent.ToolCtx
import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Db
import hu.treeai.android.model.Attachment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * AI képszerkesztő a telefonon (1.0.7): ugyanazok a műveletek, mint a laptopos image_edit-ben.
 * Átméretezés, kivágás, forgatás, tükrözés, szürkeárnyalat, invertálás, fényerő, kontraszt,
 * valamint rajzolás a képre (téglalap, ellipszis, vonal, szöveg).
 * Mentés: az eredetibe, ha PNG/JPEG; minden más formátumnál (webp, gif, bmp, heic…) PNG készül.
 */
object ImageEdit {
    data class Result(val log: List<String>, val bitmap: Bitmap? = null, val error: String = "")

    /** A képformátumok, amelyeket a telefon közvetlenül szerkeszthetőnek tekint (a többiből PNG lesz). */
    val editableExt = setOf("png", "jpg", "jpeg")

    /* ----------------------------- tiszta segédek ---------------------------- */

    /** Hex szín (#RRGGBB vagy #AARRGGBB) → ARGB int. Hibás értékre fekete. */
    fun hexColor(s: String, fallback: Int = Color.BLACK): Int {
        val h = s.trim().removePrefix("#")
        return try {
            when (h.length) {
                6 -> (0xFF000000L or h.toLong(16)).toInt()
                8 -> h.toLong(16).toInt()
                3 -> {
                    val r = h[0].toString().repeat(2); val g = h[1].toString().repeat(2); val b = h[2].toString().repeat(2)
                    (0xFF000000L or (r + g + b).toLong(16)).toInt()
                }
                else -> fallback
            }
        } catch (_: Exception) { fallback }
    }

    /** A szöveg rajzolásához: ékezetek lecsupaszítása, hogy a rendszerbetű mindenhol megjelenjen. */
    fun plainText(s: String): String {
        val map = mapOf('á' to 'a', 'é' to 'e', 'í' to 'i', 'ó' to 'o', 'ö' to 'o', 'ő' to 'o', 'ú' to 'u', 'ü' to 'u', 'ű' to 'u',
            'Á' to 'A', 'É' to 'E', 'Í' to 'I', 'Ó' to 'O', 'Ö' to 'O', 'Ő' to 'O', 'Ú' to 'U', 'Ü' to 'U', 'Ű' to 'U')
        return s.map { map[it] ?: it }.joinToString("")
    }

    /* ------------------------------- műveletek ------------------------------ */

    private fun num(o: JsonObject, k: String, def: Double): Double =
        (o[k] as? JsonPrimitive)?.doubleOrNull ?: def
    private fun str(o: JsonObject, k: String, def: String = ""): String =
        (o[k] as? JsonPrimitive)?.contentOrNull ?: def
    private fun flag(o: JsonObject, k: String, def: Boolean): Boolean =
        (o[k] as? JsonPrimitive)?.let { it.booleanOrNull ?: it.contentOrNull?.let { c -> c == "true" || c == "1" } } ?: def

    /** Egy műveletsor alkalmazása a képre; új bitképet ad vissza. */
    fun apply(srcIn: Bitmap, ops: List<JsonObject>): Result {
        var img = srcIn.copy(Bitmap.Config.ARGB_8888, true)
        val log = ArrayList<String>()
        for (o in ops) {
            val op = str(o, "op").lowercase()
            when (op) {
                "resize" -> {
                    val w = num(o, "width", img.width.toDouble()).toInt().coerceIn(1, 12000)
                    val h = num(o, "height", 0.0).toInt()
                    val keep = flag(o, "keep_aspect", true)
                    val nh = if (h > 0) h.coerceIn(1, 12000) else if (keep) (img.height.toDouble() * w / img.width).roundToInt().coerceAtLeast(1) else img.height
                    val nw = if (h > 0 && keep && o["width"] == null) (img.width.toDouble() * nh / img.height).roundToInt().coerceAtLeast(1) else w
                    img = Bitmap.createScaledBitmap(img, nw, nh, true)
                    log.add("átméretezve ${nw}×${nh}")
                }
                "crop" -> {
                    val x = num(o, "x", 0.0).toInt().coerceIn(0, max(0, img.width - 1))
                    val y = num(o, "y", 0.0).toInt().coerceIn(0, max(0, img.height - 1))
                    val w = num(o, "width", img.width.toDouble()).toInt().coerceAtLeast(1)
                    val h = num(o, "height", img.height.toDouble()).toInt().coerceAtLeast(1)
                    val cw = min(w, img.width - x); val ch = min(h, img.height - y)
                    if (cw < 1 || ch < 1) return Result(log, error = "A kivágás a kép határán kívül esne (${img.width}×${img.height}).")
                    img = Bitmap.createBitmap(img, x, y, cw, ch)
                    log.add("kivágva $x,$y ${cw}×${ch}")
                }
                "rotate" -> {
                    val deg = num(o, "degrees", 90.0).toFloat()
                    val m = Matrix().apply { postRotate(deg) }
                    img = Bitmap.createBitmap(img, 0, 0, img.width, img.height, m, true)
                    log.add("elforgatva ${deg.toInt()}°")
                }
                "flip" -> {
                    val dir = str(o, "axis", str(o, "direction", "h")).lowercase()
                    val m = Matrix().apply { if (dir.startsWith("v")) postScale(1f, -1f) else postScale(-1f, 1f) }
                    img = Bitmap.createBitmap(img, 0, 0, img.width, img.height, m, true)
                    log.add(if (dir.startsWith("v")) "függőlegesen tükrözve" else "vízszintesen tükrözve")
                }
                "grayscale" -> {
                    img = colorMatrix(img, floatArrayOf(
                        0.299f, 0.587f, 0.114f, 0f, 0f,
                        0.299f, 0.587f, 0.114f, 0f, 0f,
                        0.299f, 0.587f, 0.114f, 0f, 0f,
                        0f, 0f, 0f, 1f, 0f))
                    log.add("szürkeárnyalat")
                }
                "invert" -> {
                    img = colorMatrix(img, floatArrayOf(
                        -1f, 0f, 0f, 0f, 255f,
                        0f, -1f, 0f, 0f, 255f,
                        0f, 0f, -1f, 0f, 255f,
                        0f, 0f, 0f, 1f, 0f))
                    log.add("invertálva")
                }
                "brightness" -> {
                    val v = num(o, "value", 0.0).toFloat().coerceIn(-255f, 255f)
                    img = colorMatrix(img, floatArrayOf(
                        1f, 0f, 0f, 0f, v,
                        0f, 1f, 0f, 0f, v,
                        0f, 0f, 1f, 0f, v,
                        0f, 0f, 0f, 1f, 0f))
                    log.add("fényerő ${v.toInt()}")
                }
                "contrast" -> {
                    val c = num(o, "value", 1.0).toFloat().coerceIn(0.05f, 4f)
                    val t = (-0.5f * c + 0.5f) * 255f
                    img = colorMatrix(img, floatArrayOf(
                        c, 0f, 0f, 0f, t,
                        0f, c, 0f, 0f, t,
                        0f, 0f, c, 0f, t,
                        0f, 0f, 0f, 1f, 0f))
                    log.add("kontraszt ×$c")
                }
                "draw_rect", "draw_ellipse", "draw_line", "draw_text" -> {
                    val canvas = Canvas(img)
                    val p = Paint(Paint.ANTI_ALIAS_FLAG)
                    val color = hexColor(str(o, "color", "#000000"))
                    val alpha = (num(o, "opacity", 1.0).coerceIn(0.05, 1.0) * 255).toInt()
                    p.color = Color.argb(alpha, Color.red(color), Color.green(color), Color.blue(color))
                    val thick = num(o, "thickness", 3.0).toFloat().coerceAtLeast(1f)
                    when (op) {
                        "draw_rect" -> {
                            val r = RectF(num(o, "x", 0.0).toFloat(), num(o, "y", 0.0).toFloat(),
                                (num(o, "x", 0.0) + num(o, "width", 0.0)).toFloat(), (num(o, "y", 0.0) + num(o, "height", 0.0)).toFloat())
                            if (flag(o, "fill", false)) { p.style = Paint.Style.FILL; canvas.drawRect(r, p) }
                            else { p.style = Paint.Style.STROKE; p.strokeWidth = thick; canvas.drawRect(r, p) }
                            log.add("téglalap rajzolva")
                        }
                        "draw_ellipse" -> {
                            val r = RectF(num(o, "x", 0.0).toFloat(), num(o, "y", 0.0).toFloat(),
                                (num(o, "x", 0.0) + num(o, "width", 0.0)).toFloat(), (num(o, "y", 0.0) + num(o, "height", 0.0)).toFloat())
                            if (flag(o, "fill", false)) { p.style = Paint.Style.FILL; canvas.drawOval(r, p) }
                            else { p.style = Paint.Style.STROKE; p.strokeWidth = thick; canvas.drawOval(r, p) }
                            log.add("ellipszis rajzolva")
                        }
                        "draw_line" -> {
                            p.style = Paint.Style.STROKE; p.strokeWidth = thick; p.strokeCap = Paint.Cap.ROUND
                            canvas.drawLine(num(o, "x1", 0.0).toFloat(), num(o, "y1", 0.0).toFloat(),
                                num(o, "x2", 0.0).toFloat(), num(o, "y2", 0.0).toFloat(), p)
                            log.add("vonal rajzolva")
                        }
                        "draw_text" -> {
                            val size = num(o, "size", 24.0).toFloat().coerceIn(4f, 1000f)
                            p.textSize = size
                            p.style = Paint.Style.FILL
                            canvas.drawText(plainText(str(o, "text")), num(o, "x", 0.0).toFloat(), num(o, "y", 0.0).toFloat() + size, p)
                            log.add("szöveg ráírva")
                        }
                    }
                }
                else -> return Result(log, error = "Ismeretlen képművelet: $op. Használható: resize, crop, rotate, flip, grayscale, invert, brightness, contrast, draw_rect, draw_ellipse, draw_line, draw_text.")
            }
        }
        return Result(log, img)
    }

    private fun colorMatrix(src: Bitmap, m: FloatArray): Bitmap {
        val out = Bitmap.createBitmap(src.width, src.height, Bitmap.Config.ARGB_8888)
        val c = Canvas(out)
        val p = Paint()
        p.colorFilter = android.graphics.ColorMatrixColorFilter(android.graphics.ColorMatrix(m))
        c.drawBitmap(src, 0f, 0f, p)
        return out
    }

    /* ------------------------------- eszközhívás ----------------------------- */

    /** A kép_edit eszköz végrehajtása: fájl a munkaterületen, műveletek, mentés. */
    suspend fun run(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val f = Db.resolveInWorkspace(agentId, str(args, "path")) ?: return@withContext "Érvénytelen útvonal."
        if (!f.exists() || f.isDirectory) return@withContext "Nincs ilyen képfájl: ${str(args, "path")}"
        val ext = f.extension.lowercase()
        val src = BitmapFactory.decodeFile(f.absolutePath)
            ?: return@withContext "A(z) ${f.name} nem nyitható meg képként (támogatott: png, jpg, webp, gif, bmp, heic)."
        val ops = ArrayList<JsonObject>()
        (args["ops"] as? JsonArray)?.forEach { (it as? JsonObject)?.let { o -> ops.add(o) } }
        if (ops.isEmpty() && args["op"] != null) ops.add(args)
        if (ops.isEmpty()) return@withContext "Add meg legalább egy műveletet az ops listában (pl. [{ \"op\": \"resize\", \"width\": 800 }])."
        val res = apply(src, ops)
        if (res.error.isNotBlank()) return@withContext res.error
        var outFile: File
        val outRel = str(args, "out_path").trim()
        val wantSame = outRel.isBlank()
        if (wantSame) {
            outFile = if (ext in editableExt) f else File(f.parentFile, f.nameWithoutExtension + ".png")
        } else {
            outFile = Db.resolveInWorkspace(agentId, outRel) ?: return@withContext "Érvénytelen kimeneti útvonal: $outRel"
            if (outFile.extension.lowercase() !in editableExt) outFile = File(outFile.parentFile, outFile.name + ".png")
        }
        outFile.parentFile?.mkdirs()
        val bmp = res.bitmap ?: return@withContext "A képműveletek nem adtak eredményt."
        val outExt = outFile.extension.lowercase()
        val mime = if (outExt == "png") "image/png" else "image/jpeg"
        FileOutputStream(outFile).use { fos ->
            if (outExt == "png") bmp.compress(Bitmap.CompressFormat.PNG, 100, fos)
            else {
                // JPEG nem tárol átlátszóságot: fehér háttérre másoljuk.
                val flat = Bitmap.createBitmap(bmp.width, bmp.height, Bitmap.Config.ARGB_8888)
                val c = Canvas(flat); c.drawColor(Color.WHITE); c.drawBitmap(bmp, 0f, 0f, null)
                flat.compress(Bitmap.CompressFormat.JPEG, 92, fos)
            }
        }
        val rel = runCatching { outFile.canonicalFile.relativeTo(Db.workspaceDir(agentId).canonicalFile).path }.getOrDefault(outFile.name)
        tc.attachment = Attachment(name = outFile.name, path = outFile.absolutePath, kind = "image", size = outFile.length(), mime = mime)
        val note = if (wantSame && ext !in editableExt) "\nA(z) $ext formátum nem írható vissza közvetlenül, ezért PNG készült: $rel" else "\nMentve: $rel"
        "Kép szerkesztve (${bmp.width}×${bmp.height}): ${res.log.joinToString(", ")}.$note"
    }

}
