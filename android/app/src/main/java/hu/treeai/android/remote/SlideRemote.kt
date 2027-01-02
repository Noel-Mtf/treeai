package hu.treeai.android.remote

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/**
 * 1.0.22: TreeSlides távvezérlő a telefonról.
 *
 * A laptopos vetítés (src/main/slideremote.js) egy kis LAN-kiszolgálót indít:
 *   GET  http://<lan-cím>:<port>/?t=<token>        – a telefonos oldal (böngészőből)
 *   GET  http://<lan-cím>:<port>/state?t=<token>   – az aktuális állapot (dia, címe, jegyzetei, következő dia)
 *   POST http://<lan-cím>:<port>/cmd?t=<token>     – { "type": "next" | "prev" | "goto", "i": szám }
 *
 * A laptop a vetítés „Távvezérlő” gombjára kiír egy címet (és QR-kódot). Ezt a címet a telefonra bemásolva
 * (vagy a gépet és a tokent külön megadva) ez a kliens ugyanazt a három végpontot használja, mint a böngészős oldal.
 */
object SlideRemote {
    /** A bemásolt cím (vagy puszta token) értelmezése: (alap URL, token). Hibás bemenetre null. */
    fun parse(input: String): Pair<String, String>? {
        val raw = input.trim()
        if (raw.isEmpty()) return null
        val withScheme = if (raw.startsWith("http://", true) || raw.startsWith("https://", true)) raw else "http://$raw"
        val u = runCatching { java.net.URI(withScheme) }.getOrNull() ?: return null
        val host = u.host ?: return null
        if (host.isBlank()) return null
        val port = if (u.port > 0) u.port else 80
        var token = ""
        val q = u.rawQuery ?: ""
        for (pair in q.split('&')) {
            val k = pair.substringBefore('=', ""); val v = pair.substringAfter('=', "")
            if (k == "t" || k == "token") token = v
        }
        if (token.isBlank()) {
            // a laptop csak a tokent írta ki, a gépet külön adja meg: "gép:port token"
            val parts = raw.split(Regex("\\s+"))
            if (parts.size == 2) {
                val p2 = parse(parts[0] + "/?t=" + parts[1]) ?: return null
                return p2
            }
            return null
        }
        val base = "${u.scheme ?: "http"}://$host:$port"
        return base to token
    }

    fun stateUrl(base: String, token: String): String = "$base/state?t=$token"
    fun cmdUrl(base: String, token: String): String = "$base/cmd?t=$token"

    /** A /cmd kéréstörzse. Csak a laptop által ismert három típust küldi. */
    fun cmdBody(type: String, i: Int = 0): String = when (type) {
        "goto" -> buildJsonObject { put("type", "goto"); put("i", i) }.toString()
        "prev" -> """{"type":"prev"}"""
        else -> """{"type":"next"}"""
    }

    data class State(
        val index: Int = 0, val total: Int = 0, val title: String = "",
        val curTitle: String = "", val curNotes: String = "",
        val nextTitle: String = "", val nextNotes: String = "",
        val clients: Int = 0, val ok: Boolean = false, val error: String = ""
    ) {
        val cur: Int get() = (index + 1).coerceAtMost(total.coerceAtLeast(1))
        val isLast: Boolean get() = total <= 0 || index + 1 >= total
        val isFirst: Boolean get() = index <= 0
    }

    private fun str(o: JsonObject?, k: String): String = o?.get(k)?.jsonPrimitive?.contentOrNull ?: ""
    private fun obj(o: JsonObject?, k: String): JsonObject? = (o?.get(k) as? JsonObject)

    fun parseState(json: String): State = runCatching {
        val o = hu.treeai.android.core.AppJson.parseToJsonElement(json).jsonObject
        val cur = obj(o, "cur"); val next = obj(o, "next")
        State(
            index = (o["index"]?.jsonPrimitive?.longOrNull ?: 0L).toInt(),
            total = (o["total"]?.jsonPrimitive?.longOrNull ?: 0L).toInt(),
            title = str(o, "title"),
            curTitle = str(cur, "title"), curNotes = str(cur, "notes"),
            nextTitle = str(next, "title"), nextNotes = str(next, "notes"),
            clients = (o["clients"]?.jsonPrimitive?.longOrNull ?: 0L).toInt(),
            ok = o["ok"]?.jsonPrimitive?.contentOrNull == "true",
            error = str(o, "error")
        )
    }.getOrElse { State(error = "A válasz nem olvasható: ${it.message}") }

    private val http: OkHttpClient by lazy {
        OkHttpClient.Builder().connectTimeout(3, TimeUnit.SECONDS).readTimeout(6, TimeUnit.SECONDS).writeTimeout(6, TimeUnit.SECONDS).build()
    }
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    fun getState(base: String, token: String): State = runCatching {
        val req = Request.Builder().url(stateUrl(base, token)).get().build()
        http.newCall(req).execute().use { r ->
            val body = r.body?.string().orEmpty()
            if (!r.isSuccessful) return State(error = if (r.code == 403) "Érvénytelen vagy lejárt token – olvasd be újra a QR-kódot a laptopon." else "A laptop nem válaszol (HTTP ${r.code}).")
            parseState(body)
        }
    }.getOrElse { State(error = "Nincs kapcsolat a laptoppal (${it.message ?: "hálózati hiba"}). Ellenőrizd, hogy ugyanazon a Wi-Fi-n vagytok-e, és fut-e a vetítés a laptopon.") }

    fun send(base: String, token: String, type: String, i: Int = 0): State = runCatching {
        val req = Request.Builder().url(cmdUrl(base, token)).post(cmdBody(type, i).toRequestBody(jsonMedia)).build()
        http.newCall(req).execute().use { r ->
            val body = r.body?.string().orEmpty()
            if (!r.isSuccessful) return State(error = if (r.code == 403) "Érvénytelen vagy lejárt token." else "A parancs nem ment át (HTTP ${r.code}).")
            parseState(body)
        }
    }.getOrElse { State(error = "Nincs kapcsolat a laptoppal (${it.message ?: "hálózati hiba"}).") }
}
