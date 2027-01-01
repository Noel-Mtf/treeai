package hu.treeai.android.studio

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import java.io.File
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** TreeSlides dia-képkockák rajzolása és H.264 MP4 exportja. */
object SlideVideo {
    private const val BASE_W = 1280f
    private const val BASE_H = 720f
    private const val MIME = "video/avc"
    private const val TIMEOUT_US = 10_000L

    /** A teljes képkocka-sorozat diaindexei; minden dia azonos ideig látható. */
    fun framePlan(slideCount: Int, fps: Int = 12, secondsPerSlide: Int = 2, tailFrames: Int = 0): List<Int> {
        if (slideCount <= 0 || fps <= 0 || secondsPerSlide <= 0) return emptyList()
        val perSlide = fps.toLong() * secondsPerSlide.toLong()
        val count = (perSlide * slideCount + tailFrames.coerceAtLeast(0)).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        return List(count) { i -> if (i < perSlide * slideCount) (i.toLong() / perSlide).toInt() else slideCount - 1 }
    }

    /** A kodek számára biztonságos, páros és 16-tal osztható képméret. */
    internal fun encoderDimension(value: Int): Int = ((value.coerceAtLeast(16) + 15) / 16) * 16

    fun canExport(): Boolean {
        if (Build.VERSION.SDK_INT < 26) return false
        return runCatching { MediaCodec.createEncoderByType(MIME).release(); true }.getOrDefault(false)
    }

    /** Egy dia kirajzolása ARGB_8888 Bitmapre, 1280×720 koordinátákra méretezve. */
    fun renderSlide(deck: StudioDocs.DeckModel, index: Int, width: Int, height: Int): Bitmap {
        val w = width.coerceAtLeast(1); val h = height.coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val slide = deck.slides.getOrNull(index)
        val bg = color(slide?.bg?.ifBlank { deck.bg } ?: deck.bg, Color.rgb(15, 31, 24))
        val fg = color(deck.fg, Color.rgb(242, 247, 243))
        val accent = color(deck.accent, Color.rgb(87, 201, 138))
        val accent2 = color(deck.accent2, Color.rgb(242, 193, 78))
        canvas.drawColor(bg)
        if (slide == null) return bitmap
        canvas.save()
        canvas.scale(w / BASE_W, h / BASE_H)
        val padH = 84f; val padV = 56f
        val content = RectF(padH, padV, BASE_W - padH, BASE_H - padV)
        when (slide.layout) {
            "title" -> { text(canvas, slide.title, content.left, 260f, content.width(), 100f, 62f, fg, true); text(canvas, slide.subtitle, content.left, 375f, content.width(), 55f, 27f, fg.withAlpha(0.82f), false) }
            "section" -> { canvas.drawRect(content.left, 270f, content.left + 90f, 278f, paint(accent)); text(canvas, slide.title, content.left, 305f, content.width(), 75f, 46f, fg, true); text(canvas, slide.subtitle, content.left, 395f, content.width(), 55f, 27f, fg.withAlpha(0.82f), false) }
            "image" -> drawImageSlide(canvas, slide, content, fg)
            "two-col" -> drawTwoColumns(canvas, slide, content, fg, accent, accent2)
            "quote" -> { canvas.drawRect(content.left, 265f, content.left + 10f, 435f, paint(accent)); text(canvas, "„${slide.quoteText}”", content.left + 36f, 255f, content.width() - 36f, 170f, 42f, fg, true, italic = true); text(canvas, if (slide.quoteBy.isBlank()) "" else "– ${slide.quoteBy}", content.left + 36f, 445f, content.width() - 36f, 45f, 24f, fg.withAlpha(0.75f)) }
            "code" -> { if (slide.title.isNotBlank()) text(canvas, slide.title, content.left, 90f, content.width(), 60f, 40f, fg, true); canvas.drawRoundRect(RectF(content.left, 170f, content.right, 590f), 16f, 16f, paint(Color.argb(90, 0, 0, 0))); text(canvas, slide.codeText.ifBlank { " " }, content.left + 22f, 192f, content.width() - 44f, 370f, 22f, Color.rgb(234, 245, 238), false, mono = true) }
            "table" -> drawTable(canvas, slide, content, fg)
            "chart" -> drawChart(canvas, slide, content, fg, accent, accent2)
            "blank" -> Unit
            else -> drawBullets(canvas, slide, content, fg, accent)
        }
        if (slide.video.src.isNotBlank() || slide.video.poster.isNotBlank()) drawVideo(canvas, slide, content, fg)
        slide.elements.forEach { drawElement(canvas, it, fg, accent) }
        if (deck.showNumbers) text(canvas, (index + 1).toString(), BASE_W - 120f, BASE_H - 56f, 45f, 28f, 19f, fg.withAlpha(0.55f), false, align = Layout.Alignment.ALIGN_OPPOSITE)
        canvas.restore()
        return bitmap
    }

    fun exportMp4(deck: StudioDocs.DeckModel, out: File, fps: Int = 12, secondsPerSlide: Int = 2, width: Int = 1280, height: Int = 720, onProgress: (done: Int, total: Int) -> Unit = { _, _ -> }): Boolean {
        if (!canExport()) return false
        val safeFps = fps.coerceIn(1, 60); val safeSeconds = secondsPerSlide.coerceAtLeast(1)
        val w = encoderDimension(width); val h = encoderDimension(height)
        val plan = framePlan(deck.slides.size, safeFps, safeSeconds); if (plan.isEmpty()) return false
        var codec: MediaCodec? = null; var muxer: MediaMuxer? = null; var track = -1; var started = false
        return try {
            val format = MediaFormat.createVideoFormat(MIME, w, h).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar)
                setInteger(MediaFormat.KEY_BIT_RATE, max(500_000, w * h * safeFps / 2)); setInteger(MediaFormat.KEY_FRAME_RATE, safeFps); setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
            }
            codec = MediaCodec.createEncoderByType(MIME); codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start(); muxer = MediaMuxer(out.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val info = MediaCodec.BufferInfo(); var cachedIndex = -1; var cached: Bitmap? = null
            fun drain(end: Boolean): Boolean {
                while (true) {
                    val status = codec!!.dequeueOutputBuffer(info, TIMEOUT_US)
                    if (status == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { if (started) return false; track = muxer!!.addTrack(codec!!.outputFormat); muxer!!.start(); started = true }
                    else if (status >= 0) { val data = codec!!.getOutputBuffer(status) ?: return false; if (info.size > 0 && started) { data.position(info.offset); data.limit(info.offset + info.size); muxer!!.writeSampleData(track, data, info) }; codec!!.releaseOutputBuffer(status, false); if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return true }
                    else if (status == MediaCodec.INFO_TRY_AGAIN_LATER) return !end
                }
            }
            plan.forEachIndexed { n, slideIndex ->
                if (slideIndex != cachedIndex) { cached?.recycle(); cached = renderSlide(deck, slideIndex, w, h); cachedIndex = slideIndex }
                val input = codec!!.dequeueInputBuffer(TIMEOUT_US); if (input < 0) return false
                val buffer = codec!!.getInputBuffer(input) ?: return false
                val yuv = bitmapToYuv420(cached!!); if (yuv.size > buffer.capacity()) return false
                buffer.clear(); buffer.put(yuv); codec!!.queueInputBuffer(input, 0, yuv.size, n * 1_000_000L / safeFps, 0)
                while (!drain(false)) { if (codec!!.dequeueOutputBuffer(info, 0) == MediaCodec.INFO_TRY_AGAIN_LATER) break }
                onProgress(n + 1, plan.size)
            }
            val input = codec!!.dequeueInputBuffer(TIMEOUT_US); if (input < 0) return false
            codec!!.queueInputBuffer(input, 0, 0, plan.size * 1_000_000L / safeFps, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            drain(true); while (!drain(true)) { }
            true
        } catch (_: Throwable) { false }
        finally { try { codec?.stop() } catch (_: Throwable) {}; try { codec?.release() } catch (_: Throwable) {}; try { if (started) muxer?.stop() } catch (_: Throwable) {}; try { muxer?.release() } catch (_: Throwable) {} }
    }

    private fun drawBullets(c: Canvas, s: StudioDocs.SlideModel, r: RectF, fg: Int, accent: Int) { if (s.title.isNotBlank()) text(c, s.title, r.left, 90f, r.width(), 65f, 44f, fg, true); var y = 190f; s.bullets.filter { it.isNotBlank() }.forEach { b -> c.drawCircle(r.left + 6f, y + 18f, 6f, paint(accent)); text(c, b, r.left + 30f, y, r.width() - 30f, 70f, 30f, fg); y += 82f } }
    private fun drawTwoColumns(c: Canvas, s: StudioDocs.SlideModel, r: RectF, fg: Int, a: Int, a2: Int) { if (s.title.isNotBlank()) text(c, s.title, r.left, 90f, r.width(), 60f, 42f, fg, true); val half = (r.width() - 40f) / 2; column(c, s.leftTitle, s.leftBullets, s.leftText, r.left, 180f, half, fg, a); column(c, s.rightTitle, s.rightBullets, s.rightText, r.left + half + 40f, 180f, half, fg, a2) }
    private fun column(c: Canvas, title: String, bullets: List<String>, body: String, x: Float, y0: Float, w: Float, fg: Int, accent: Int) { text(c, title, x, y0, w, 45f, 30f, accent, true); var y = y0 + 58f; bullets.filter { it.isNotBlank() }.forEach { text(c, "•  $it", x, y, w, 55f, 25f, fg); y += 58f }; text(c, body, x, y, w, 150f, 24f, fg) }
    private fun drawImageSlide(c: Canvas, s: StudioDocs.SlideModel, r: RectF, fg: Int) { if (s.title.isNotBlank()) text(c, s.title, r.left, 80f, r.width(), 55f, 42f, fg, true); val img = loadBitmap(s.imageSrc); if (img != null) drawFit(c, img, RectF(r.left, 150f, r.right, 590f)) else { c.drawRoundRect(RectF(r.left, 150f, r.right, 590f), 14f, 14f, paint(fg.withAlpha(0.08f))); text(c, "Nincs kép ezen a dián", r.left, 350f, r.width(), 40f, 22f, fg.withAlpha(0.6f), false, align = Layout.Alignment.ALIGN_CENTER) }; text(c, s.imageCaption, r.left, 610f, r.width(), 35f, 20f, fg.withAlpha(0.8f), false, align = Layout.Alignment.ALIGN_CENTER) }
    private fun drawTable(c: Canvas, s: StudioDocs.SlideModel, r: RectF, fg: Int) { if (s.title.isNotBlank()) text(c, s.title, r.left, 80f, r.width(), 55f, 40f, fg, true); val rows = s.tableRows.take(8); if (rows.isEmpty()) return; val cols = rows.maxOf { it.size }.coerceAtLeast(1); val cw = r.width() / cols; val rh = 55f; rows.forEachIndexed { ri, row -> row.take(cols).forEachIndexed { ci, v -> val x = r.left + ci * cw; val y = 160f + ri * rh; if (ri == 0) c.drawRect(x, y, x + cw, y + rh, paint(fg.withAlpha(0.10f))); c.drawRect(x, y, x + cw, y + rh, stroke(fg.withAlpha(0.43f), 1f)); text(c, v, x + 10f, y + 10f, cw - 20f, rh - 10f, if (ri == 0) 21f else 20f, fg, ri == 0) } } }
    private fun drawChart(c: Canvas, s: StudioDocs.SlideModel, r: RectF, fg: Int, a: Int, a2: Int) { if (s.title.isNotBlank()) text(c, s.title, r.left, 70f, r.width(), 55f, 40f, fg, true); if (s.chartTitle.isNotBlank()) text(c, s.chartTitle, r.left, 130f, r.width(), 35f, 22f, fg.withAlpha(0.85f), false, align = Layout.Alignment.ALIGN_CENTER); val vals = s.chartValues; if (vals.isEmpty()) return; val maxV = max(1.0, vals.maxOrNull() ?: 1.0); val base = 610f; val step = r.width() / vals.size; if (s.chartType == "pie") { var start = -90f; val total = max(1.0, vals.sum()); vals.forEachIndexed { i, v -> val sweep = (360 * v / total).toFloat(); c.drawArc(RectF(400f, 180f, 880f, 660f), start, sweep - .8f, true, paint(if (i % 2 == 0) a else a2)); start += sweep } } else { vals.forEachIndexed { i, v -> val x = r.left + i * step + step * .21f; val bw = step * .58f; val top = base - 420f * (v / maxV).toFloat(); if (s.chartType == "line" && i > 0) { val prevX = r.left + (i - 1) * step + step * .5f; val prevY = base - 420f * (vals[i - 1] / maxV).toFloat(); c.drawLine(prevX, prevY, x + bw / 2, top, paint(a, 7f)) }; if (s.chartType != "line") c.drawRoundRect(RectF(x, top, x + bw, base), 10f, 10f, paint(if (i % 2 == 0) a else a2)); if (s.chartType == "line") c.drawCircle(x + bw / 2, top, 9f, paint(a2)) } } }
    private fun drawVideo(c: Canvas, s: StudioDocs.SlideModel, r: RectF, fg: Int) { val poster = loadBitmap(s.video.poster); if (poster != null) drawFit(c, poster, RectF(r.left, 150f, r.right, 590f)) else { c.drawRect(r.left, 150f, r.right, 590f, paint(Color.argb(100, 0, 0, 0))); text(c, "▶", r.left, 315f, r.width(), 70f, 48f, Color.WHITE, true, align = Layout.Alignment.ALIGN_CENTER) }; text(c, s.video.caption, r.left, 610f, r.width(), 35f, 20f, fg.withAlpha(0.8f), false, align = Layout.Alignment.ALIGN_CENTER) }
    private fun drawElement(c: Canvas, e: StudioDocs.SlideElement, fg: Int, accent: Int) { val r = RectF(e.x, e.y, e.x + e.w, e.y + e.h); if (e.type == "shape") { c.drawRect(r, paint(color(e.fill, accent))); c.drawRect(r, stroke(color(e.color, accent), 1f)) }; when (e.type) { "text" -> text(c, e.text, e.x, e.y, e.w, e.h, e.fontSize, color(e.color, fg), e.bold, align = when (e.align) { "center" -> Layout.Alignment.ALIGN_CENTER; "right" -> Layout.Alignment.ALIGN_OPPOSITE; else -> Layout.Alignment.ALIGN_NORMAL }); "image" -> loadBitmap(e.src)?.let { drawFit(c, it, r) }; "video" -> text(c, "▶", e.x, e.y + e.h / 3f, e.w, 60f, 30f, Color.WHITE, true, align = Layout.Alignment.ALIGN_CENTER) } }
    private fun drawFit(c: Canvas, b: Bitmap, target: RectF) { val scale = min(target.width() / b.width, target.height() / b.height); val w = b.width * scale; val h = b.height * scale; c.drawBitmap(b, null, RectF(target.centerX() - w / 2, target.centerY() - h / 2, target.centerX() + w / 2, target.centerY() + h / 2), null) }
    private fun loadBitmap(src: String): Bitmap? { if (src.isBlank()) return null; return runCatching { if (src.startsWith("data:")) { val comma = src.indexOf(','); if (comma < 0) null else { val bytes = java.util.Base64.getDecoder().decode(src.substring(comma + 1).replace(Regex("\\s+"), "")); BitmapFactory.decodeByteArray(bytes, 0, bytes.size) } } else BitmapFactory.decodeFile(src) }.getOrNull() }
    private fun color(value: String, fallback: Int): Int = runCatching { Color.parseColor(value) }.getOrDefault(fallback)
    private fun Int.withAlpha(alpha: Float): Int = Color.argb((alpha.coerceIn(0f, 1f) * 255).toInt(), Color.red(this), Color.green(this), Color.blue(this))
    private fun paint(c: Int, width: Float = 0f) = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = c; if (width > 0) strokeWidth = width; style = if (width > 0) Paint.Style.STROKE else Paint.Style.FILL }
    private fun stroke(c: Int, width: Float) = paint(c, width)
    private fun text(c: Canvas, value: String, x: Float, y: Float, w: Float, h: Float, size: Float, color: Int, bold: Boolean = false, italic: Boolean = false, mono: Boolean = false, align: Layout.Alignment = Layout.Alignment.ALIGN_NORMAL) { if (value.isBlank()) return; val p = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color; textSize = size; typeface = Typeface.create(if (mono) Typeface.MONOSPACE else Typeface.DEFAULT, if (bold) Typeface.BOLD else if (italic) Typeface.ITALIC else Typeface.NORMAL) }; val l = StaticLayout.Builder.obtain(value, 0, value.length, p, w.toInt().coerceAtLeast(1)).setAlignment(align).setIncludePad(false).setMaxLines(40).build(); c.save(); c.translate(x, y); l.draw(c); c.restore() }

    private fun bitmapToYuv420(bitmap: Bitmap): ByteArray { val w = bitmap.width; val h = bitmap.height; val out = ByteArray(w * h * 3 / 2); val px = IntArray(w * h); bitmap.getPixels(px, 0, w, 0, 0, w, h); var yPos = 0; var uvPos = w * h; for (j in 0 until h) for (i in 0 until w) { val p = px[j * w + i]; val r = Color.red(p); val g = Color.green(p); val b = Color.blue(p); val yy = ((66 * r + 129 * g + 25 * b + 128) shr 8) + 16; out[yPos++] = yy.coerceIn(0, 255).toByte(); if (j % 2 == 0 && i % 2 == 0) { out[uvPos++] = (((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128).coerceIn(0, 255).toByte(); out[uvPos++] = (((112 * r - 94 * g - 18 * b + 128) shr 8) + 128).coerceIn(0, 255).toByte() } }; return out }
}
