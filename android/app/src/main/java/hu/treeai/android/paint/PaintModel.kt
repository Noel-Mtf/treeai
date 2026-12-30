package hu.treeai.android.paint

/**
 * TreeAI Android – Festés panel tiszta logikája (1.0.5)
 * -----------------------------------------------------
 * Megnyitott képfájlok szerkesztése a festővel: a műveletek (ecsetvonás, vonal, téglalap,
 * ellipszis, radír) listája, a kép átméretezése megnyitáskor, a mentési formátum és a
 * színátalakítás. Itt csak sima Kotlin van (JVM-en tesztelhető), a rajzolást a Compose
 * réteg (PanelsNotes.kt) végzi.
 */
data class Pt(val x: Float, val y: Float)

/** Egy festő-művelet. A koordináták a kép (vagy vászon) pixeljeiben értendők. */
sealed class PaintOp {
    abstract val color: Int
    abstract val width: Float
    abstract val erase: Boolean
}

data class StrokeOp(
    val pts: List<Pt>,
    override val color: Int,
    override val width: Float,
    override val erase: Boolean = false
) : PaintOp()

/** Alakzat: kind = "line" | "rect" | "ellipse", a két sarokpont (x1,y1)-(x2,y2). */
data class ShapeOp(
    val kind: String,
    val x1: Float,
    val y1: Float,
    val x2: Float,
    val y2: Float,
    override val color: Int,
    override val width: Float,
    override val erase: Boolean = false
) : PaintOp()

object PaintModel {
    /** A megnyitott kép leghosszabb oldala legfeljebb ennyi pixel lesz szerkesztéskor. */
    const val MAX_DIM = 2048

    /** Milyen képfájlokat tud a festő megnyitni (amit a platform dekódol). */
    val imageExts: Set<String> = setOf("png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif", "ico", "svg")

    fun extOf(path: String): String = path.substringAfterLast('/').substringAfterLast('\\').substringAfterLast('.', "").lowercase()

    fun isImageExt(ext: String): Boolean = ext.lowercase() in imageExts

    /**
     * Mentési formátum a kiterjesztésből: png → PNG, jpg/jpeg → JPEG, webp → WEBP,
     * minden más (gif, bmp, heic, svg, ico, ismeretlen) → PNG, mert azt mindenki megnyitja.
     */
    fun formatFor(ext: String): String = when (ext.lowercase().trimStart('.')) {
        "jpg", "jpeg" -> "JPEG"
        "webp" -> "WEBP"
        else -> "PNG"
    }

    /** Kiterjesztés a mentési formátumhoz. */
    fun extForFormat(format: String): String = when (format.uppercase()) {
        "JPEG" -> "jpg"
        "WEBP" -> "webp"
        else -> "png"
    }

    /**
     * BitmapFactory inSampleSize: mekkora kettő-hatvány kicsinyítéssel lesz a kép
     * leghosszabb oldala legfeljebb `max` pixel (1, 2, 4, 8 …).
     */
    fun sampleSizeFor(w: Int, h: Int, max: Int = MAX_DIM): Int {
        if (w <= 0 || h <= 0) return 1
        var s = 1
        while (w / s > max || h / s > max) s *= 2
        return s
    }

    /** „#RRGGBB” vagy „RRGGBB” (esetleg „#AARRGGBB”) → ARGB szín, vagy null, ha hibás. */
    fun parseHex(hex: String): Int? {
        val t = hex.trim().trimStart('#')
        if (t.length != 6 && t.length != 8) return null
        if (t.any { it.digitToIntOrNull(16) == null }) return null
        val v = t.toLong(16)
        return if (t.length == 6) (0xFF000000L or v).toInt() else v.toInt()
    }

    fun hexOf(color: Int): String = "#%06X".format(color and 0xFFFFFF)

    /** Két sarokpontból (bal, felső, jobb, alsó), a sorrend független az iránytól. */
    fun rectOf(x1: Float, y1: Float, x2: Float, y2: Float): FloatArray =
        floatArrayOf(minOf(x1, x2), minOf(y1, y2), maxOf(x1, x2), maxOf(y1, y2))

    /**
     * Egy alakzat pontjai (a Compose előnézethez és a rajzoláshoz):
     * line → 2 pont; rect → 5 pont (zárt); ellipse → steps+1 pont a téglalapba írt ellipszisre.
     */
    fun shapePoints(kind: String, x1: Float, y1: Float, x2: Float, y2: Float, steps: Int = 48): List<Pt> {
        val r = rectOf(x1, y1, x2, y2)
        return when (kind) {
            "rect" -> listOf(Pt(r[0], r[1]), Pt(r[2], r[1]), Pt(r[2], r[3]), Pt(r[0], r[3]), Pt(r[0], r[1]))
            "ellipse" -> {
                val cx = (r[0] + r[2]) / 2f
                val cy = (r[1] + r[3]) / 2f
                val rx = (r[2] - r[0]) / 2f
                val ry = (r[3] - r[1]) / 2f
                val n = if (steps < 8) 8 else steps
                (0..n).map { i ->
                    val a = Math.PI * 2 * i / n
                    Pt(cx + rx * kotlin.math.cos(a).toFloat(), cy + ry * kotlin.math.sin(a).toFloat())
                }
            }
            else -> listOf(Pt(x1, y1), Pt(x2, y2))
        }
    }

    /** A „Mentés másként” javasolt fájlneve. */
    fun saveName(origName: String?, nowMs: Long): String {
        val base = origName.orEmpty().substringBeforeLast('.').ifBlank { "festmeny" }
        return "$base-szerkesztett-$nowMs.png"
    }

    /** Hány szín van a palettán + az egyéni színek (a felülethez). */
    fun paletteOf(base: List<Int>, extra: List<Int>): List<Int> = (base + extra).distinct()
}
