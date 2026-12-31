package hu.treeai.android.ocr

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * TreeAI – OCR szkennelt PDF-hez és képekhez (Android 1.0.1).
 *
 * A szövegfelismerés a beépített, offline ML Kit latin betűs motorjával történik (magyar ékezeteket is
 * ismeri), a PDF-oldalakat az Android saját PdfRenderer-e rajzolja ki bitképre (API 21+).
 * Korlátok: legfeljebb MAX_PAGES oldal és MAX_BYTES méret, hogy a telefon ne akadjon le.
 */
object Ocr {
    const val MAX_PAGES = 8
    const val MAX_BYTES = 40L * 1024 * 1024
    const val MAX_CHARS = 24000
    const val RENDER_WIDTH = 1600

    data class Result(val text: String, val pages: Int = 0, val error: String = "")

    private val IMAGE_EXT = setOf("png", "jpg", "jpeg", "webp", "bmp", "heic", "heif", "gif")

    fun ext(name: String): String = name.substringAfterLast('.', "").lowercase()

    fun isPdf(name: String): Boolean = ext(name) == "pdf"

    fun isImage(name: String): Boolean = ext(name) in IMAGE_EXT

    /** Szövegtisztítás: sortörések egységesítése, elválasztott szavak összevonása, felesleges szóközök. */
    fun cleanText(raw: String): String {
        var t = raw.replace("\r\n", "\n").replace('\r', '\n').replace('\u00a0', ' ')
        t = Regex("(\\p{Ll})-\\n(\\p{Ll})").replace(t) { m -> m.groupValues[1] + m.groupValues[2] }
        t = t.lines().joinToString("\n") { l -> l.replace(Regex("[ \\t]+"), " ").trim() }
        t = Regex("\\n{3,}").replace(t, "\n\n")
        return t.trim()
    }

    /** Egy bitkép szövegének felismerése az ML Kit motorral. */
    suspend fun recognizeBitmap(bmp: Bitmap): String = suspendCancellableCoroutine { cont ->
        val recognizer: TextRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
            val img = InputImage.fromBitmap(bmp, 0)
            recognizer.process(img)
                .addOnSuccessListener { res ->
                    runCatching { recognizer.close() }
                    if (cont.isActive) cont.resume(res.text)
                }
                .addOnFailureListener { e ->
                    runCatching { recognizer.close() }
                    if (cont.isActive) cont.resumeWithException(e)
                }
        } catch (e: Exception) {
            runCatching { recognizer.close() }
            if (cont.isActive) cont.resumeWithException(e)
        }
    }

    /** PDF-oldalak kirajzolása és felismerése. Csak az első MAX_PAGES oldalt olvassa. */
    suspend fun recognizePdf(file: File): Result = withContext(Dispatchers.IO) {
        if (file.length() > MAX_BYTES) return@withContext Result("", 0, "A PDF túl nagy (${file.length() / 1024 / 1024} MB); a korlát ${MAX_BYTES / 1024 / 1024} MB.")
        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null
        try {
            pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            renderer = PdfRenderer(pfd)
            val n = renderer.pageCount
            if (n == 0) return@withContext Result("", 0, "A PDF nem tartalmaz oldalt.")
            val sb = StringBuilder()
            val pages = minOf(n, MAX_PAGES)
            for (i in 0 until pages) {
                val page = renderer.openPage(i)
                try {
                    val w = RENDER_WIDTH
                    val h = (RENDER_WIDTH.toFloat() * page.height / page.width).toInt().coerceAtLeast(1)
                    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    bmp.eraseColor(Color.WHITE)
                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    val txt = cleanText(runCatching { recognizeBitmap(bmp) }.getOrElse { "" })
                    bmp.recycle()
                    if (txt.isNotBlank()) sb.append("--- Oldal ${i + 1} ---\n").append(txt).append("\n\n")
                } finally {
                    runCatching { page.close() }
                }
                if (sb.length > MAX_CHARS) break
            }
            val out = sb.toString().trim().let { if (it.length > MAX_CHARS) it.take(MAX_CHARS) + "\n… (csonkolva)" else it }
            val note = if (n > pages) "\n\n(A PDF $n oldalas, az első $pages oldal lett feldolgozva.)" else ""
            if (out.isBlank()) Result("", pages, "Nem sikerült szöveget felismerni a PDF-ben (üres vagy csak képi tartalom).") else Result(out + note, pages)
        } catch (e: Exception) {
            Result("", 0, "A PDF feldolgozása nem sikerült: ${e.message}")
        } finally {
            runCatching { renderer?.close() }
            runCatching { pfd?.close() }
        }
    }

    /** Képfájl szövegének felismerése (szükség esetén kicsinyítve). */
    suspend fun recognizeImage(file: File): Result = withContext(Dispatchers.IO) {
        if (file.length() > MAX_BYTES) return@withContext Result("", 0, "A kép túl nagy.")
        try {
            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, opts)
            var sample = 1
            var w = opts.outWidth; var h = opts.outHeight
            while (w / sample > 2600 || h / sample > 2600) sample *= 2
            val bmp = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
                ?: return@withContext Result("", 0, "A képet nem sikerült megnyitni.")
            val txt = cleanText(runCatching { recognizeBitmap(bmp) }.getOrElse { "" })
            bmp.recycle()
            if (txt.isBlank()) Result("", 1, "Nem sikerült szöveget felismerni a képen.") else Result(txt.take(MAX_CHARS), 1)
        } catch (e: Exception) {
            Result("", 0, "A kép feldolgozása nem sikerült: ${e.message}")
        }
    }

    /** PDF vagy kép alapján automatikus felismerés. */
    suspend fun recognizeFile(file: File): Result {
        val n = file.name
        return when {
            isPdf(n) -> recognizePdf(file)
            isImage(n) -> recognizeImage(file)
            else -> Result("", 0, "Az OCR csak PDF-hez és képhez (png, jpg, webp, bmp, heic) használható.")
        }
    }
}
