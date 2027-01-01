package hu.treeai.android.studio

import android.content.Context
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream.AppendMode
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import com.tom_roush.pdfbox.pdmodel.encryption.AccessPermission
import com.tom_roush.pdfbox.pdmodel.encryption.StandardProtectionPolicy
import com.tom_roush.pdfbox.pdmodel.font.PDFont
import com.tom_roush.pdfbox.pdmodel.font.PDType0Font
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import com.tom_roush.pdfbox.pdmodel.graphics.color.PDColor
import com.tom_roush.pdfbox.pdmodel.graphics.color.PDDeviceRGB
import com.tom_roush.pdfbox.text.PDFTextStripper
import com.tom_roush.pdfbox.text.TextPosition
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** PDF-szerkesztési és -védelemi műveletek egyetlen, hibabiztos felületen. */
object PdfPro {
    private var appContext: Context? = null

    /** Inicializálja a PDFBox Android-erőforrásait és eltárolja az alkalmazási kontextust. */
    fun init(ctx: Context) {
        try {
            appContext = ctx.applicationContext
            PDFBoxResourceLoader.init(appContext)
        } catch (_: Throwable) {
            // A későbbi műveletek így is biztonságosan hamissal térnek vissza.
        }
    }

    /** Megadja, hogy a fájl titkosított-e. */
    fun isEncrypted(file: File): Boolean = try {
        PDDocument.load(file).use { it.isEncrypted }
    } catch (_: Throwable) {
        false
    }

    /** Feloldja a jelszóval védett PDF-et, és titkosítatlan másolatot ment. */
    fun unlock(src: File, out: File, password: String): Boolean = try {
        PDDocument.load(src, password).use { it.isAllSecurityToBeRemoved = true; it.save(out) }
        true
    } catch (_: Throwable) {
        false
    }

    /** Visszaadja a PDF oldalszámát; a számozás nulla alapú a többi API-ban. */
    fun pageCount(src: File, password: String = ""): Int = try {
        PDDocument.load(src, password).use { it.numberOfPages }
    } catch (_: Throwable) {
        0
    }

    /**
     * Soronként csoportosított szövegelemeket ad vissza. Az x és y pontban mért,
     * felső bal sarokból induló koordináta, a page pedig nulla alapú.
     */
    fun textItems(src: File, page: Int, password: String = "", limit: Int = 500): List<TextItem> {
    return try {
        if (page < 0) return emptyList()
        PDDocument.load(src, password).use { document ->
            if (page >= document.numberOfPages) return emptyList()
            val positions = mutableListOf<Position>()
            val stripper = object : PDFTextStripper() {
                init { sortByPosition = true }
                override fun processTextPosition(text: TextPosition) {
                    positions += Position(text)
                    super.processTextPosition(text)
                }
            }
            stripper.startPage = page + 1
            stripper.endPage = page + 1
            stripper.getText(document)
            val lines = positions.groupBy { p -> positions.filter { abs(it.y - p.y) <= 2f }.minOf { it.y } }
                .values
                .sortedBy { it.minOf { p -> p.y } }
                .map { line ->
                    val sorted = line.sortedBy { it.x }
                    val text = buildString {
                        sorted.forEachIndexed { index, p ->
                            if (index > 0 && p.x - (sorted[index - 1].x + sorted[index - 1].w) > p.size * 0.18f) append(' ')
                            append(p.textValue)
                        }
                    }
                    val left = sorted.minOf { it.x }
                    val top = sorted.minOf { it.y }
                    val right = sorted.maxOf { it.x + it.w }
                    val bottom = sorted.maxOf { it.y + it.h }
                    TextItem(page, text, left, top, right - left, bottom - top, sorted.maxOf { it.size }, sorted.first().font)
                }
            lineItems = lines.take(max(0, limit))
            lineItems
        }
    } catch (_: Throwable) {
        emptyList()
    }
    }

    /** Letakarja és újrarajzolja egy sor szövegét az eredeti oldalon. */
    fun rewriteText(src: File, out: File, item: TextItem, newText: String, password: String = ""): Boolean = try {
        PDDocument.load(src, password).use { document ->
            if (item.page !in 0 until document.numberOfPages) return false
            val page = document.getPage(item.page)
            val height = page.mediaBox.height
            val font = loadReplacementFont(document, item.font)
            val baseSize = max(4f, item.size)
            var size = baseSize
            while (size > 4f && font.getStringWidth(newText) / 1000f * size > item.w) size -= 0.5f
            val fitted = if (font.getStringWidth(newText) / 1000f * size <= item.w) newText else fitText(font, newText, size, item.w)
            PDPageContentStream(document, page, AppendMode.APPEND, true, true).use { stream ->
                stream.setNonStrokingColor(PDColor(floatArrayOf(1f, 1f, 1f), PDDeviceRGB.INSTANCE))
                stream.addRect(item.x, height - item.y - item.h, max(1f, item.w), max(1f, item.h * 1.25f))
                stream.fill()
                stream.beginText()
                stream.setFont(font, size)
                stream.setNonStrokingColor(PDColor(floatArrayOf(0f, 0f, 0f), PDDeviceRGB.INSTANCE))
                stream.newLineAtOffset(item.x, height - item.y - item.h)
                stream.showText(fitted)
                stream.endText()
            }
            document.save(out)
        }
        true
    } catch (_: Throwable) {
        false
    }

    /** PDF jogosultságait és a felhasználói/tulajdonosi jelszót írja elő. */
    fun protect(src: File, out: File, o: ProtectOpts, password: String = ""): Boolean = try {
        PDDocument.load(src, password).use { document ->
            val permission = AccessPermission().apply {
                setCanPrint(o.allowPrint)
                setCanExtractContent(o.allowCopy)
                setCanModify(o.allowEdit)
                setCanModifyAnnotations(o.allowAnnot)
                setCanFillInForm(o.allowForm)
                setCanAssembleDocument(o.allowAssemble)
            }
            val owner = o.ownerPassword.ifEmpty { o.userPassword.ifEmpty { "TreeAI" } }
            val policy = StandardProtectionPolicy(owner, o.userPassword, permission).apply {
                encryptionKeyLength = 256
            }
            try {
                document.protect(policy)
                document.save(out)
            } catch (_: Throwable) {
                // Régebbi Android-portokon csak az AES-128 kulcshossz érhető el.
                document.isAllSecurityToBeRemoved = true
                val fallback = StandardProtectionPolicy(owner, o.userPassword, permission).apply { encryptionKeyLength = 128 }
                document.protect(fallback)
                document.save(out)
            }
        }
        true
    } catch (_: Throwable) {
        false
    }

    /** Tulajdonosi jelszóval eltávolítja a PDF-védelmet. */
    fun unprotect(src: File, out: File, ownerPassword: String): Boolean = unlock(src, out, ownerPassword)

    /** Magyar, ember által olvasható jogosultságlistát ad vissza. */
    fun permissions(src: File, password: String = ""): List<String> = try {
        PDDocument.load(src, password).use { document ->
            if (!document.isEncrypted) return emptyList()
            val p = document.currentAccessPermission
            buildList {
                if (p.canPrint()) add("Nyomtatás engedélyezve")
                if (p.canExtractContent()) add("Másolás engedélyezve")
                if (p.canModify()) add("Szerkesztés engedélyezve")
                if (p.canModifyAnnotations()) add("Jegyzetek és jelölések engedélyezve")
                if (p.canFillInForm()) add("Űrlapkitöltés engedélyezve")
                if (p.canAssembleDocument()) add("Dokumentum-összeállítás engedélyezve")
            }
        }
    } catch (_: Throwable) {
        emptyList()
    }

    /** Törli az Info szótárat és az XMP metaadatfolyamot. */
    fun removeMetadata(src: File, out: File, password: String = ""): Boolean = try {
        PDDocument.load(src, password).use { document ->
            document.documentInformation.cosObject.clear()
            document.documentCatalog.metadata = null
            document.save(out)
        }
        true
    } catch (_: Throwable) {
        false
    }

    data class TextItem(val page: Int, val text: String, val x: Float, val y: Float, val w: Float, val h: Float, val size: Float, val font: String)
    data class ProtectOpts(val userPassword: String = "", val ownerPassword: String = "", val allowPrint: Boolean = true, val allowCopy: Boolean = true, val allowEdit: Boolean = true, val allowAnnot: Boolean = true, val allowForm: Boolean = true, val allowAssemble: Boolean = true)

    private data class Position(val text: TextPosition) {
        val x get() = text.xDirAdj
        val y get() = text.yDirAdj
        val w get() = text.widthDirAdj
        val h get() = text.heightDir
        val size get() = text.fontSizeInPt
        val font get() = text.font?.name ?: ""
        val textValue get() = text.unicode
    }

    private fun loadReplacementFont(document: PDDocument, original: String): PDFont {
        val bold = original.contains("bold", true)
        val fileName = if (bold) "DejaVuSans-Bold.ttf" else "DejaVuSans.ttf"
        appContext?.let { context ->
            return PDType0Font.load(document, context.assets.open("fonts/$fileName"), true)
        }
        val candidates = listOf("/usr/share/fonts/truetype/dejavu/$fileName", "/usr/share/fonts/dejavu/$fileName")
        candidates.firstOrNull { File(it).canRead() }?.let { return PDType0Font.load(document, File(it)) }
        return PDType1Font.HELVETICA
    }

    private fun fitText(font: PDFont, text: String, size: Float, width: Float): String {
        var result = text
        while (result.isNotEmpty() && font.getStringWidth(result) / 1000f * size > width) result = result.dropLast(1)
        return result
    }

    private var lineItems: List<TextItem> = emptyList()
}
