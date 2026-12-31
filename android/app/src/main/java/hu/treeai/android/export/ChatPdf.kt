package hu.treeai.android.export

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * TreeAI – beszélgetés (vagy egy üzenet) mentése PDF-be (Android 1.0.9).
 *
 * A4-es oldalak, a telefon saját PdfDocument rajzolójával: fejléc a címmel és az ügynök nevével,
 * utána a küldő neve és a szöveg, lap alján „TreeAI · dátum · i / N oldal”. A tördelést és a lapozást
 * a [ChatPdfLayout] végzi (tiszta, tesztelt rész). Android 10 felett a Letöltések/TreeAI mappába kerül
 * (MediaStore), régebbi rendszeren az app Documents/TreeAI mappájába.
 */
object ChatPdf {
    private const val MAX_PAGES = ChatPdfLayout.MAX_PAGES

    private fun dateStr(ms: Long): String = SimpleDateFormat("yyyy. MM. dd. HH:mm", Locale("hu")).format(Date(if (ms > 0) ms else System.currentTimeMillis()))

    private fun clip(s: String, max: Int): String = if (s.length > max) s.take(max - 1) + "…" else s

    private fun paint(size: Float, color: Int, bold: Boolean = false): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = size; this.color = color; typeface = Typeface.create("sans-serif", if (bold) Typeface.BOLD else Typeface.NORMAL)
    }

    /** A beszélgetés PDF dokumentuma (minden oldal már kirajzolva). */
    fun build(conv: Conversation, agentName: String = ""): PdfDocument {
        val lines = ChatImage.conversationLines(conv)
        val src = lines.ifEmpty { listOf(ChatLine("assistant", "Ez a beszélgetés még üres.")) }
        val body = paint(ChatPdfLayout.BODY_SIZE, Color.rgb(26, 26, 28))
        val role = paint(ChatPdfLayout.ROLE_SIZE, Color.rgb(96, 100, 110), bold = true)
        val title = paint(18f, Color.rgb(20, 20, 22), bold = true)
        val sub = paint(9.5f, Color.rgb(120, 122, 128))
        val small = paint(8f, Color.rgb(130, 133, 140))
        val more = paint(10f, Color.rgb(90, 94, 102), bold = true)
        val rule = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(220, 223, 228); strokeWidth = 0.8f }

        val maxW = ChatPdfLayout.PAGE_W - 2 * ChatPdfLayout.PAD
        val flow = ChatPdfLayout.flow(src, agentName, maxW) { body.measureText(it) }
        val pages = ChatPdfLayout.paginate(flow, maxPages = MAX_PAGES)
        val truncated = !ChatPdfLayout.fitsAll(pages, flow.size)
        val docTitle = conv.title.ifBlank { "TreeAI beszélgetés" }
        val docSub = (if (agentName.isNotBlank()) "$agentName · " else "") + "${lines.size} üzenet"
        val now = System.currentTimeMillis()
        val stamp = dateStr(now)
        val right = ChatPdfLayout.PAGE_W - ChatPdfLayout.PAD

        val doc = PdfDocument()
        pages.forEachIndexed { idx, pl ->
            val page = doc.startPage(PdfDocument.PageInfo.Builder(ChatPdfLayout.PAGE_W.toInt(), ChatPdfLayout.PAGE_H.toInt(), idx + 1).create())
            val c = page.canvas
            c.drawColor(Color.WHITE)
            val top = if (idx == 0) ChatPdfLayout.HEAD_FIRST else ChatPdfLayout.HEAD_MORE
            if (idx == 0) {
                c.drawText(clip(docTitle, 56), ChatPdfLayout.PAD, 56f, title)
                c.drawText(clip(docSub, 110), ChatPdfLayout.PAD, 76f, sub)
                c.drawText("TreeAI · beszélgetés export", right, 56f, small)
            } else {
                c.drawText(clip(docTitle, 56) + " · folytatás", ChatPdfLayout.PAD, 40f, more)
                c.drawText("TreeAI · beszélgetés export", right, 40f, small)
            }
            c.drawLine(ChatPdfLayout.PAD, top - 16f, right, top - 16f, rule)

            var y = top + 6f
            for (l in pl) {
                when (l.kind) {
                    "role" -> { c.drawText(l.text, ChatPdfLayout.PAD, y + ChatPdfLayout.ROLE_SIZE, role); y += ChatPdfLayout.LINE_H }
                    "gap" -> y += ChatPdfLayout.GAP_H
                    else -> { c.drawText(l.text, ChatPdfLayout.PAD, y + ChatPdfLayout.BODY_SIZE, body); y += ChatPdfLayout.LINE_H }
                }
            }
            var foot = ChatPdfLayout.footerText(stamp, idx + 1, pages.size)
            if (truncated && idx == pages.size - 1) foot += " · a végére nem fért minden üzenet"
            c.drawLine(ChatPdfLayout.PAD, ChatPdfLayout.PAGE_H - ChatPdfLayout.FOOT + 8f, right, ChatPdfLayout.PAGE_H - ChatPdfLayout.FOOT + 8f, rule)
            c.drawText(foot, ChatPdfLayout.PAD, ChatPdfLayout.PAGE_H - 16f, small)
            doc.finishPage(page)
        }
        return doc
    }

    /** Egyetlen üzenet PDF dokumentuma. */
    fun buildMessage(msg: Message, agentName: String = ""): PdfDocument {
        val conv = Conversation(id = "msg", agentId = "", title = if (agentName.isNotBlank()) agentName else "TreeAI", messages = listOf(msg))
        return build(conv, "")
    }

    fun bytes(doc: PdfDocument): ByteArray {
        val out = ByteArrayOutputStream()
        doc.writeTo(out)
        return out.toByteArray()
    }

    fun fileName(base: String): String {
        val safe = base.lowercase().replace(Regex("[^a-z0-9áéíóöőúüű]+"), "-").trim('-').take(40).ifEmpty { "treeai" }
        return "treeai-$safe-${SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())}.pdf"
    }

    /** PDF mentése a telefonra. Visszaadja az emberi üzenetet (hova került). */
    fun save(ctx: Context, doc: PdfDocument, baseName: String): String {
        val name = fileName(baseName)
        return try {
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/TreeAI")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = ctx.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return "Nem sikerült a PDF mentése."
                resolver.openOutputStream(uri)?.use { doc.writeTo(it) }
                values.clear(); values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                "PDF mentve: Letöltések/TreeAI/$name"
            } else {
                val dir = File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS), "TreeAI").apply { mkdirs() }
                val f = File(dir, name)
                FileOutputStream(f).use { doc.writeTo(it) }
                "PDF mentve: ${f.absolutePath}"
            }
        } catch (e: Exception) {
            "Nem sikerült a PDF mentése: ${e.message}"
        }
    }

    /** PDF megosztása a rendszer megosztó lapjával. */
    fun share(ctx: Context, doc: PdfDocument, baseName: String) {
        try {
            val dir = File(ctx.cacheDir, "export").apply { mkdirs() }
            val f = File(dir, fileName(baseName))
            FileOutputStream(f).use { doc.writeTo(it) }
            val uri: Uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", f)
            val i = Intent(Intent.ACTION_SEND).apply {
                type = "application/pdf"; putExtra(Intent.EXTRA_STREAM, uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            ctx.startActivity(Intent.createChooser(i, "PDF megosztása").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) { }
    }
}
