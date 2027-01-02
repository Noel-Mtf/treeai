package hu.treeai.android.core

import kotlinx.serialization.json.Json
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Base64
import java.util.Date
import java.util.Locale
import java.util.UUID

/** A teljes app egyetlen JSON beállítása: ismeretlen mezőket elenged, hiányzókat alapértékkel tölt. */
val AppJson: Json = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    isLenient = true
    explicitNulls = false
    coerceInputValues = true
}

fun newId(prefix: String): String =
    prefix + "_" + UUID.randomUUID().toString().replace("-", "").take(12)

/* ------------------------------- base64 -------------------------------- */

fun b64url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
fun b64urlDecode(s: String): ByteArray = Base64.getUrlDecoder().decode(s)
fun b64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
fun b64Decode(s: String): ByteArray = Base64.getDecoder().decode(s)

fun sha256(vararg parts: ByteArray): ByteArray {
    val md = MessageDigest.getInstance("SHA-256")
    for (p in parts) md.update(p)
    return md.digest()
}

fun sha256(text: String): ByteArray = sha256(text.toByteArray(Charsets.UTF_8))

/* ------------------------------ formázás -------------------------------- */

fun fmtBytes(n: Long): String {
    if (n < 1024) return "$n B"
    val kb = n / 1024.0
    if (kb < 1024) return String.format(Locale.US, "%.1f KB", kb)
    val mb = kb / 1024.0
    if (mb < 1024) return String.format(Locale.US, "%.1f MB", mb)
    return String.format(Locale.US, "%.2f GB", mb / 1024.0)
}

fun fmtTime(ts: Long): String =
    if (ts <= 0L) "" else SimpleDateFormat("HH:mm", Locale("hu", "HU")).format(Date(ts))

fun fmtDate(ts: Long): String =
    if (ts <= 0L) "" else SimpleDateFormat("yyyy.MM.dd.", Locale("hu", "HU")).format(Date(ts))

fun fmtDateTime(ts: Long): String =
    if (ts <= 0L) "" else SimpleDateFormat("yyyy.MM.dd. HH:mm", Locale("hu", "HU")).format(Date(ts))

fun fmtRelative(ts: Long, now: Long = System.currentTimeMillis()): String {
    if (ts <= 0L) return ""
    val d = now - ts
    if (d < 0) return "most"
    if (d < 60_000) return "most"
    if (d < 3_600_000) return "${d / 60_000} perccel ezelőtt"
    if (d < 86_400_000) return "${d / 3_600_000} órával ezelőtt"
    if (d < 2 * 86_400_000) return "tegnap"
    if (d < 7 * 86_400_000) return "${d / 86_400_000} nappal ezelőtt"
    return fmtDate(ts)
}

fun fmtNumber(n: Long): String {
    val s = n.toString()
    val sb = StringBuilder()
    for ((i, c) in s.withIndex()) {
        if (i > 0 && (s.length - i) % 3 == 0) sb.append('\u00A0')
        sb.append(c)
    }
    return sb.toString()
}

fun fmtUsd(v: Double): String = if (v <= 0.0) "0,00 $" else String.format(Locale.US, "%.2f $", v).replace('.', ',')

fun fmtUsdFine(v: Double): String = String.format(Locale.US, "%.4f $", v).replace('.', ',')

fun fmtDuration(ms: Long): String {
    if (ms < 1000) return "${ms} ms"
    val s = ms / 1000.0
    if (s < 60) return String.format(Locale.US, "%.1f s", s)
    val m = (ms / 60000).toInt()
    val r = ((ms % 60000) / 1000).toInt()
    return if (m < 60) "$m perc ${r.toString().padStart(2, '0')} mp" else "${m / 60} óra ${m % 60} perc"
}

/** Egyszerű token-becslés, ha a szolgáltató nem ad használati adatot. */
fun estimateTokens(text: String): Int = (text.length / 4) + 1

fun truncate(s: String, n: Int): String = if (s.length <= n) s else s.take(n - 1).trimEnd() + "…"

fun singleLine(s: String): String = s.replace(Regex("\\s+"), " ").trim()

fun autoTitle(text: String): String {
    val t = singleLine(text)
    if (t.isEmpty()) return "Új beszélgetés"
    return if (t.length <= 48) t else t.take(47).trimEnd() + "…"
}
