package hu.treeai.android.studio

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.File

/**
 * TreeAI 0.6.0 / Android 1.0.21 – PDF szerkesztés a telefonon.
 *
 * A terv (melyik forrásoldal milyen forgatással kerül a kimenetbe) tiszta Kotlin, így tesztelhető.
 * A tényleges alkalmazás raszteres: az Android beépített PdfRenderer-e kirajzolja az oldalakat
 * bitképre, a rájuk írt szöveg / vízjel / oldalszám / kitakarás a bitképre kerül, majd a PdfDocument
 * új PDF-be menti. Ezért a telefonon szerkesztett PDF szövegrétege nem kereshető (a szöveg a kép
 * része lesz) – a keresés és a szövegkinyerés OCR-rel (ML Kit) történik, legfeljebb 8 oldalig.
 */
object PdfEdit {
    /** Egy kimeneti oldal: melyik forrásoldalból (0-tól) és milyen forgatással (0/90/180/270). */
    data class PageRef(val src: Int, val rotate: Int = 0)

    /** Egy oldalművelet. A `page`, `from`, `to` 0-tól számozott oldalindex. */
    data class Op(
        val type: String, val page: Int = -1, val from: Int = -1, val to: Int = -1,
        val degrees: Int = 0, val x: Float = 0f, val y: Float = 0f, val text: String = "", val size: Float = 12f
    )

    data class Redact(val page: Int, val x: Float, val y: Float, val w: Float, val h: Float)

    /**
     * Az oldalak tervének kiszámítása: rotate, delete, move, duplicate műveletek sorban.
     * Érvénytelen oldalszámokat figyelmen kívül hagy; ha minden oldalt törölnének, az első megmarad.
     */
    fun buildPages(count: Int, ops: List<Op>): List<PageRef> {
        if (count <= 0) return emptyList()
        val pages = (0 until count).map { PageRef(it) }.toMutableList()
        for (op in ops) {
            when (op.type) {
                "rotate" -> {
                    val i = op.page
                    if (i in pages.indices) {
                        val deg = ((op.degrees % 360) + 360) % 360
                        val d = if (deg == 90 || deg == 180 || deg == 270) deg else 90
                        pages[i] = pages[i].copy(rotate = (pages[i].rotate + d) % 360)
                    }
                }
                "delete" -> {
                    val i = op.page
                    if (i in pages.indices && pages.size > 1) pages.removeAt(i)
                }
                "move" -> {
                    val f = op.from; val t = op.to
                    if (f in pages.indices && t in pages.indices && f != t) {
                        val p = pages.removeAt(f); pages.add(t, p)
                    }
                }
                "duplicate" -> {
                    val i = op.page
                    if (i in pages.indices && pages.size < 400) pages.add(i + 1, pages[i])
                }
                else -> {}
            }
        }
        if (pages.isEmpty()) pages.add(PageRef(0))
        return pages
    }

    /** A PDF oldalszáma (PdfRenderer). Hiba esetén 0. */
    fun pageCount(file: File): Int {
        var pfd: ParcelFileDescriptor? = null
        var r: PdfRenderer? = null
        return try {
            pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            r = PdfRenderer(pfd)
            r.pageCount
        } catch (_: Exception) { 0 } finally {
            runCatching { r?.close() }; runCatching { pfd?.close() }
        }
    }

    /**
     * A PDF alkalmazása: oldalak átrendezése/forgatása/törlése/duplikálása, majd a szöveg-, vízjel-,
     * oldalszám- és kitakarás-műveletek a bitképre rajzolva, új PDF-be mentve.
     * A koordináták és a betűméret pontban (1/72 hüvelyk) értendők, a kimeneti oldal bal felső sarkától.
     * @return a kimeneti oldalak száma
     */
    fun apply(src: File, out: File, ops: List<Op>, redacts: List<Redact> = emptyList(), watermark: String = "", pageNumbers: Boolean = false, scale: Float = 2f): Int {
        val pageOps = ops.filter { it.type == "rotate" || it.type == "delete" || it.type == "move" || it.type == "duplicate" }
        val texts = ops.filter { it.type == "text" }
        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null
        val doc = PdfDocument()
        try {
            pfd = ParcelFileDescriptor.open(src, ParcelFileDescriptor.MODE_READ_ONLY)
            renderer = PdfRenderer(pfd)
            val total = renderer.pageCount
            if (total <= 0) throw IllegalArgumentException("A PDF nem tartalmaz oldalt.")
            val plan = buildPages(total, pageOps)
            var outNo = 0
            for (ref in plan) {
                if (outNo >= 400) break
                val page = renderer.openPage(ref.src)
                try {
                    val pw = page.width; val ph = page.height
                    val rotated = ref.rotate == 90 || ref.rotate == 270
                    val wPt = if (rotated) ph else pw
                    val hPt = if (rotated) pw else ph
                    val bw = (wPt * scale).toInt().coerceIn(1, 6000)
                    val bh = (hPt * scale).toInt().coerceIn(1, 6000)
                    val bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
                    bmp.eraseColor(Color.WHITE)
                    val m = Matrix()
                    m.postScale(bw.toFloat() / pw.toFloat(), bh.toFloat() / ph.toFloat())
                    if (ref.rotate != 0) m.postRotate(ref.rotate.toFloat())
                    // a forgatás után a rajzvászon a kimeneti (forgatott) méretre igazítva
                    page.render(bmp, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    val canvas = Canvas(bmp)
                    // kitakarások (fehér téglalapok) – a koordináták a kimeneti oldal pontjaiban
                    val fill = Paint().apply { color = Color.WHITE; style = Paint.Style.FILL }
                    for (r in redacts.filter { it.page == outNo }) {
                        canvas.drawRect(r.x * scale, r.y * scale, (r.x + r.w) * scale, (r.y + r.h) * scale, fill)
                    }
                    // szövegek
                    for (t in texts.filter { it.page == outNo }) {
                        val p = Paint().apply {
                            color = Color.BLACK; textSize = t.size * scale; isAntiAlias = true
                            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
                        }
                        canvas.drawText(t.text, t.x * scale, t.y * scale + t.size * scale, p)
                    }
                    // vízjel: átlós, halvány, a kimeneti oldal közepén
                    if (watermark.isNotBlank()) {
                        val p = Paint().apply {
                            color = Color.argb(46, 20, 20, 20); textSize = (wPt * 0.16f) * scale; isAntiAlias = true
                            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD); textAlign = Paint.Align.CENTER
                        }
                        canvas.save()
                        canvas.rotate(-32f, bw / 2f, bh / 2f)
                        canvas.drawText(watermark.take(60), bw / 2f, bh / 2f, p)
                        canvas.restore()
                    }
                    // oldalszám
                    if (pageNumbers) {
                        val p = Paint().apply {
                            color = Color.argb(160, 0, 0, 0); textSize = 11f * scale; isAntiAlias = true; textAlign = Paint.Align.CENTER
                        }
                        canvas.drawText("${outNo + 1} / ${plan.size}", bw / 2f, bh - 10f * scale, p)
                    }
                    outNo++
                    val info = PdfDocument.PageInfo.Builder(wPt, hPt, outNo).create()
                    val outPage = doc.startPage(info)
                    val draw = Matrix()
                    draw.setScale(outPage.canvas.width.toFloat() / bw.toFloat(), outPage.canvas.height.toFloat() / bh.toFloat())
                    outPage.canvas.drawBitmap(bmp, draw, Paint(Paint.FILTER_BITMAP_FLAG))
                    doc.finishPage(outPage)
                    bmp.recycle()
                } finally {
                    runCatching { page.close() }
                }
            }
            out.parentFile?.mkdirs()
            val tmp = File(out.parentFile, out.name + ".tmp")
            tmp.outputStream().use { doc.writeTo(it) }
            if (!tmp.renameTo(out)) { tmp.copyTo(out, overwrite = true); tmp.delete() }
            return outNo
        } finally {
            runCatching { doc.close() }
            runCatching { renderer?.close() }
            runCatching { pfd?.close() }
        }
    }

    /** Egy PDF oldal kirajzolása PNG-be (a megadott oldalindex, 0-tól). */
    fun renderPagePng(src: File, index: Int, out: File, widthPx: Int = 1600): Boolean {
        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null
        try {
            pfd = ParcelFileDescriptor.open(src, ParcelFileDescriptor.MODE_READ_ONLY)
            renderer = PdfRenderer(pfd)
            val n = renderer.pageCount
            if (index !in 0 until n) return false
            val page = renderer.openPage(index)
            try {
                val w = widthPx
                val h = (widthPx.toFloat() * page.height / page.width).toInt().coerceAtLeast(1)
                val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                bmp.eraseColor(Color.WHITE)
                page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                out.parentFile?.mkdirs()
                out.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                bmp.recycle()
                return true
            } finally { runCatching { page.close() } }
        } catch (_: Exception) {
            return false
        } finally {
            runCatching { renderer?.close() }
            runCatching { pfd?.close() }
        }
    }
}
