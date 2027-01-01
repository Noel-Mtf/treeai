package hu.treeai.android.export

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import androidx.core.content.FileProvider
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.min

/**
 * TreeAI – beszélgetés vagy egy üzenet mentése képként (PNG) a telefonra (Android 1.0.1).
 *
 * A képet a telefon saját rajzolójával (Canvas) készítjük: fejléc a címmel, utána a üzenetbuborékok,
 * a felhasználó üzenetei jobbra, az asszisztens válaszai balra igazítva. Android 10 (API 29) felett
 * a Képek/TreeAI mappába kerül (MediaStore), azonnal látható a galériában; régebbi rendszeren az app
 * saját Pictures/TreeAI mappájába, galéria-értesítéssel. Megosztás a rendszer megosztó lapjával.
 */
data class ChatLine(val role: String, val text: String, val sender: String = "")

object ChatImage {
    private const val W = 1080
    private const val PAD = 44f
    private const val GAP = 22f
    private const val MAX_H = 16000
    private const val HEADER_H = 156f
    private const val FOOTER_H = 78f

    /** Szövegtördelés: soronként, szavanként, legfeljebb maxChars karakter szélességben (tiszta függvény). */
    fun wrapText(text: String, maxChars: Int): List<String> {
        if (maxChars < 8) return listOf(text)
        val out = ArrayList<String>()
        for (para in text.replace("\r\n", "\n").replace('\r', '\n').split('\n')) {
            if (para.isEmpty()) { out.add(""); continue }
            var line = StringBuilder()
            for (word in para.split(' ')) {
                var w = word
                while (w.length > maxChars) {
                    if (line.isNotEmpty()) { out.add(line.toString()); line = StringBuilder() }
                    out.add(w.substring(0, maxChars)); w = w.substring(maxChars)
                }
                if (line.isEmpty()) line.append(w)
                else if (line.length + 1 + w.length <= maxChars) line.append(' ').append(w)
                else { out.add(line.toString()); line = StringBuilder(w) }
            }
            if (line.isNotEmpty()) out.add(line.toString())
        }
        return out
    }

    /** Beszélgetés → kirajzolandó sorok (a streamelő, még készülő üzenet kimarad). */
    fun conversationLines(conv: Conversation): List<ChatLine> =
        conv.messages.filter { it.role == "user" || it.role == "assistant" }
            .filter { !it.streaming && it.content.isNotBlank() }
            .map { ChatLine(it.role, it.content.trim(), it.senderName) }

    fun messageLines(msg: Message): List<ChatLine> = listOf(ChatLine(msg.role, msg.content.trim(), msg.senderName))

    private fun dateStr(ms: Long): String = SimpleDateFormat("yyyy. MM. dd. HH:mm", Locale("hu")).format(Date(if (ms > 0) ms else System.currentTimeMillis()))

    /** A kép megrajzolása. title: fejléc-cím, subtitle: kis felirat a cím alatt. */
    fun render(title: String, lines: List<ChatLine>, subtitle: String = ""): Bitmap {
        val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = 32f; color = Color.rgb(26, 26, 28); typeface = Typeface.create("sans-serif", Typeface.NORMAL)
        }
        val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = 44f; color = Color.rgb(20, 20, 22); typeface = Typeface.create("sans-serif", Typeface.BOLD)
        }
        val subPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = 26f; color = Color.rgb(120, 122, 128); typeface = Typeface.create("sans-serif", Typeface.NORMAL)
        }
        val rolePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = 24f; color = Color.rgb(110, 112, 118); typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        }
        val bubblePadH = 30f
        val bubblePadV = 24f
        val maxBubbleW = W * 0.84f
        val textW = (maxBubbleW - bubblePadH * 2).toInt()

        // 1) buborékok méretezése; ha nem fér ki, a végét levágjuk
        data class Bubble(val line: ChatLine, val layout: StaticLayout, val w: Float, val h: Float)
        val bubbles = ArrayList<Bubble>()
        var total = HEADER_H + 24f
        var cut = false
        for (l in lines) {
            val txt = if (l.text.length > 12000) l.text.take(12000) + "…" else l.text
            val layout = StaticLayout.Builder.obtain(txt, 0, txt.length, textPaint, textW)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL).setLineSpacing(0f, 1.15f).setIncludePad(false).build()
            val maxLine = (0 until layout.lineCount).maxOfOrNull { layout.getLineWidth(it) } ?: 0f
            val bw = min(maxBubbleW, maxLine + bubblePadH * 2 + 8f)
            val bh = layout.height + bubblePadV * 2
            if (total + bh + 44f + GAP + FOOTER_H > MAX_H) { cut = true; break }
            bubbles.add(Bubble(l, layout, bw, bh))
            total += bh + 44f + GAP
        }
        val footerText = "TreeAI · ${dateStr(System.currentTimeMillis())}" + if (cut) " · (a kép végére nem fért minden üzenet)" else ""
        val h = (total + FOOTER_H + 16f).toInt().coerceAtLeast(360)

        val bmp = Bitmap.createBitmap(W, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.rgb(245, 246, 248))

        // fejléc
        var t = title.ifBlank { "TreeAI beszélgetés" }
        if (t.length > 46) t = t.take(45) + "…"
        c.drawText(t, PAD, 76f, titlePaint)
        c.drawText(subtitle.ifBlank { "TreeAI beszélgetés" }.take(90), PAD, 118f, subPaint)
        val div = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(224, 226, 230); strokeWidth = 2f }
        c.drawLine(PAD, HEADER_H - 12f, W - PAD, HEADER_H - 12f, div)

        // buborékok
        var y = HEADER_H + 24f
        val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2f; color = Color.rgb(226, 228, 232) }
        for (b in bubbles) {
            val user = b.line.role == "user"
            val left = if (user) W - PAD - b.w else PAD
            val rect = RectF(left, y, left + b.w, y + b.h)
            fill.color = if (user) Color.rgb(214, 241, 224) else Color.WHITE
            c.drawRoundRect(rect, 30f, 30f, fill)
            if (!user) c.drawRoundRect(rect, 30f, 30f, stroke)
            val label = b.line.sender.ifBlank { if (user) "Te" else "TreeAI" }
            c.drawText(label, left + bubblePadH, y - 10f, rolePaint)
            c.save()
            c.translate(left + bubblePadH, y + bubblePadV)
            b.layout.draw(c)
            c.restore()
            y += b.h + 44f + GAP
        }
        c.drawText(footerText, PAD, h - 26f, subPaint)
        return bmp
    }

    fun renderConversation(conv: Conversation, agentName: String = ""): Bitmap {
        val lines = conversationLines(conv)
        val sub = (if (agentName.isNotBlank()) "$agentName · " else "") + "${lines.size} üzenet"
        val bmp = render(conv.title, lines.ifEmpty { listOf(ChatLine("assistant", "Ez a beszélgetés még üres.")) }, sub)
        return bmp
    }

    fun renderMessage(msg: Message, agentName: String = ""): Bitmap =
        render(if (agentName.isNotBlank()) agentName else "TreeAI", messageLines(msg), dateStr(msg.createdAt))

    private fun fileName(base: String): String {
        val safe = base.lowercase().replace(Regex("[^a-z0-9áéíóöőúüű]+"), "-").trim('-').take(40).ifEmpty { "treeai" }
        return "treeai-$safe-${SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())}.png"
    }

    /** Kép mentése a telefonra. Visszaadja az emberi üzenetet (hova került). */
    fun saveToGallery(ctx: Context, bmp: Bitmap, baseName: String): String {
        val name = fileName(baseName)
        return try {
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, name)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                    put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/TreeAI")
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                val resolver = ctx.contentResolver
                val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return "Nem sikerült a kép mentése."
                resolver.openOutputStream(uri)?.use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                values.clear(); values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                "Kép mentve: Képek/TreeAI/$name"
            } else {
                val dir = File(ctx.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "TreeAI").apply { mkdirs() }
                val f = File(dir, name)
                FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                MediaScannerConnection.scanFile(ctx, arrayOf(f.absolutePath), arrayOf("image/png"), null)
                "Kép mentve: ${f.absolutePath}"
            }
        } catch (e: Exception) {
            "Nem sikerült a kép mentése: ${e.message}"
        }
    }

    /** Kép megosztása a rendszer megosztó lapjával. */
    fun share(ctx: Context, bmp: Bitmap, baseName: String) {
        try {
            val dir = File(ctx.cacheDir, "export").apply { mkdirs() }
            val f = File(dir, fileName(baseName))
            FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            val uri: Uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", f)
            val i = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"; putExtra(Intent.EXTRA_STREAM, uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            ctx.startActivity(Intent.createChooser(i, "Kép megosztása").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) { }
    }
}
