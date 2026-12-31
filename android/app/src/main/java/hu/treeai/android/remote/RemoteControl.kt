package hu.treeai.android.remote

import kotlinx.serialization.json.*
import kotlin.math.roundToInt
import java.util.Arrays

/** A laptop/telefon protokoll platformfüggetlen részei. */
object RemoteControlProtocol {
    fun ctlCmd(type: String, fields: Map<String, String> = emptyMap()): JsonObject = buildJsonObject {
        put("t", type); fields.forEach { (k, v) -> put(k, v) }
    }
    fun ctlEnvelope(type: String, sid: String = "", cid: String = "", body: JsonObject? = null): JsonObject = buildJsonObject {
        put("t", type); if (sid.isNotBlank()) put("sid", sid); if (cid.isNotBlank()) put("cid", cid); if (body != null) put("cmd", body)
    }
    fun coordinate(imagePx: Int, imageSize: Int, screenSize: Int): Int {
        require(imageSize > 0 && screenSize > 0) { "A képméret és a képernyőméret pozitív kell legyen." }
        return (imagePx.toDouble() * screenSize / imageSize).roundToInt().coerceIn(0, screenSize - 1)
    }
    fun coordinate(x: Float, shown: Int, real: Int): Int = coordinate(x.roundToInt(), shown, real)
    /** A telefonon megjelenített kép (ContentScale.Fit, középre igazítva) egy pontját számolja át a laptop
     *  képernyőjének koordinátájává: figyelembe veszi a képarány miatti levélkeretet (fekete sávokat) is. */
    fun fitPoint(px: Float, py: Float, boxW: Int, boxH: Int, imgW: Int, imgH: Int, screenW: Int, screenH: Int): Pair<Int, Int> {
        if (boxW <= 0 || boxH <= 0 || imgW <= 0 || imgH <= 0 || screenW <= 0 || screenH <= 0) return 0 to 0
        val scale = minOf(boxW.toDouble() / imgW, boxH.toDouble() / imgH)
        val dw = imgW * scale; val dh = imgH * scale
        val ox = (boxW - dw) / 2.0; val oy = (boxH - dh) / 2.0
        val nx = ((px - ox) / dw).coerceIn(0.0, 1.0); val ny = ((py - oy) / dh).coerceIn(0.0, 1.0)
        val x = (nx * screenW).roundToInt().coerceIn(0, screenW - 1)
        val y = (ny * screenH).roundToInt().coerceIn(0, screenH - 1)
        return x to y
    }
    fun refreshDelayMs(now: Long, last: Long, minimumMs: Long = 500L): Long = (minimumMs - (now - last)).coerceAtLeast(0L)
    fun normalizeKey(key: String): String = when (key.lowercase().trim()) {
        "backspace", "del", "delete" -> "backspace"; "escape" -> "esc"; else -> key.lowercase().trim()
    }
    fun safeFileName(name: String): String = name.replace('\\', '/').substringAfterLast('/').replace(Regex("[\\u0000-\\u001f<>:\"|?*]"), "_").trim().ifBlank { "fajl" }.take(120)
    fun jpegScale(width: Int, height: Int, maxWidth: Int = 720): Pair<Int, Int> {
        if (width <= maxWidth) return width to height
        val h = (height.toDouble() * maxWidth / width).roundToInt().coerceAtLeast(1)
        return maxWidth to h
    }
    fun ctlResult(sid: String, cid: Any?, ok: Boolean, result: JsonElement? = null, error: String? = null): JsonObject = buildJsonObject {
        put("t", "ctl_res"); put("sid", sid); put("cid", cid?.toString() ?: ""); put("ok", ok)
        if (result != null) put("result", result); if (!error.isNullOrBlank()) put("error", error)
    }
}

object WakeOnLan {
    fun macBytes(mac: String): ByteArray { val clean = mac.trim().replace(":", "").replace("-", ""); require(clean.length == 12 && clean.all { it in "0123456789abcdefABCDEF" }) { "Érvénytelen MAC-cím." }; return ByteArray(6) { clean.substring(it*2, it*2+2).toInt(16).toByte() } }
    fun magicPacket(mac: String): ByteArray { val a = macBytes(mac); return ByteArray(102) { i -> if (i < 6) 0xff.toByte() else a[(i-6) % 6] } }
}

data class ControlApproval(val rid: String, val hostName: String, val createdAt: Long = System.currentTimeMillis(), var state: String = "pending", var sid: String = "")
object ControlApprovalState {
    fun transition(a: ControlApproval, event: String, sid: String = ""): ControlApproval = when (event) {
        "grant" -> a.copy(state = "granted", sid = sid)
        "deny" -> a.copy(state = "denied")
        "timeout" -> if (a.state == "pending") a.copy(state = "timeout") else a
        else -> a
    }
}
