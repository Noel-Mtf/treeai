package hu.treeai.android.remote

import hu.treeai.android.core.b64
import hu.treeai.android.core.b64Decode
import hu.treeai.android.model.RemoteHost
import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class RemoteException(message: String, val status: Int = 0) : Exception(message)

data class RemoteResponse(val status: Int, val body: ByteArray, val headers: Map<String, String> = emptyMap()) {
    fun text(): String = String(body, Charsets.UTF_8)
    fun json(): JsonObject = Json.parseToJsonElement(text()).jsonObject
    fun ok(): Boolean = status in 200..299
}

/**
 * A laptop 0.3.2 távoli elérésének kliense. Először a helyi hálózaton (LAN) próbálja,
 * ha az nem elérhető, a Firebase átjárón (treeaiRelay) keresztül küldi a kérést.
 */
class RemoteClient(val host: RemoteHost, private val fs: FirestoreClient = FirestoreClient()) {
    companion object {
        private val lanFailAt = ConcurrentHashMap<String, Long>()
        private const val LAN_RETRY_MS = 30_000L
        private val jsonMedia = "application/json; charset=utf-8".toMediaType()
        private val lanHttp: OkHttpClient by lazy {
            OkHttpClient.Builder().connectTimeout(3, TimeUnit.SECONDS).readTimeout(120, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS).build()
        }
    }

    @Volatile var lastRoute: String = ""

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    fun resetLanCache() { lanFailAt.remove(host.id) }

    /** Kérés a laptop felé; LAN elsőbbséggel, majd átjáróval. */
    fun request(method: String, path: String, query: Map<String, String> = emptyMap(), body: ByteArray? = null, contentType: String = "application/json; charset=utf-8", relayTimeoutMs: Long = 60_000L, lanOnly: Boolean = false): RemoteResponse {
        val lan = tryLan(method, path, query, body, contentType)
        if (lan != null) return lan
        if (lanOnly) throw RemoteException("A laptop nem érhető el a helyi hálózaton (${host.url.ifBlank { "nincs cím megadva" }}).")
        if (host.secret.isBlank()) throw RemoteException("A laptop nem érhető el a helyi hálózaton, és átjáró titok sincs megadva. Ellenőrizd, hogy ugyanazon a Wi-Fi-n vagytok-e, vagy párosíts újra.")
        return viaRelay(method, path, query, body, contentType, relayTimeoutMs)
    }

    private fun tryLan(method: String, path: String, query: Map<String, String>, body: ByteArray?, contentType: String): RemoteResponse? {
        val base = host.url.trim().trimEnd('/')
        if (base.isEmpty()) return null
        val failAt = lanFailAt[host.id] ?: 0L
        if (System.currentTimeMillis() - failAt < LAN_RETRY_MS) return null
        val qs = if (query.isEmpty()) "" else "?" + query.entries.joinToString("&") { "${enc(it.key)}=${enc(it.value)}" }
        val rb = Request.Builder().url(base + path + qs).header("Authorization", "Bearer ${host.token}")
        when {
            body != null -> rb.method(method, body.toRequestBody(contentType.toMediaType()))
            method == "GET" || method == "DELETE" -> rb.method(method, null)
            else -> rb.method(method, ByteArray(0).toRequestBody(contentType.toMediaType()))
        }
        return try {
            lanHttp.newCall(rb.build()).execute().use { r ->
                val bytes = r.body?.bytes() ?: ByteArray(0)
                val hdrs = HashMap<String, String>()
                for (n in r.headers.names()) hdrs[n.lowercase()] = r.header(n) ?: ""
                lanFailAt.remove(host.id)
                lastRoute = "lan"
                RemoteResponse(r.code, bytes, hdrs)
            }
        } catch (e: Exception) {
            lanFailAt[host.id] = System.currentTimeMillis()
            null
        }
    }

    private fun viaRelay(method: String, path: String, query: Map<String, String>, body: ByteArray?, contentType: String, timeoutMs: Long): RemoteResponse {
        val key = RelayCrypto.key(host.secret)
        val room = RelayCrypto.room(host.secret)
        // A régi, el nem vitt válaszokat kidobjuk, hogy ne keveredjenek az újjal.
        runCatching {
            val old = fs.list(room, "l", "seq", 50)
            val (complete, incomplete) = RelayCrypto.collect(old)
            for (g in complete) for (d in g.docs) runCatching { fs.remove(room, "l", d) }
            for (g in incomplete) if (System.currentTimeMillis() - g.at > 120_000L) for (d in g.docs) runCatching { fs.remove(room, "l", d) }
        }
        val reqObj = buildJsonObject {
            put("m", method)
            put("p", path)
            put("q", buildJsonObject { for ((k, v) in query) put(k, v) })
            put("h", buildJsonObject {
                put("authorization", "Bearer ${host.token}")
                if (body != null) put("content-type", contentType)
            })
            put("b", if (body != null) b64(body) else "")
        }.toString()
        val (eid, parts) = RelayCrypto.pack(reqObj, key)
        val myDocs = ArrayList<String>()
        var seq = System.currentTimeMillis() * 1000
        for ((i, part) in parts.withIndex()) {
            seq += 1
            val docId = "${eid}_$i"
            fs.write(room, "p", docId, mapOf("seq" to seq, "eid" to eid, "p" to i, "n" to parts.size, "ct" to part, "at" to System.currentTimeMillis()))
            myDocs.add(docId)
        }
        val deadline = System.currentTimeMillis() + timeoutMs
        try {
            while (System.currentTimeMillis() < deadline) {
                val docs = fs.list(room, "l", "seq", 20)
                if (docs.isNotEmpty()) {
                    val (complete, _) = RelayCrypto.collect(docs)
                    for (g in complete) {
                        for (d in g.docs) runCatching { fs.remove(room, "l", d) }
                        val obj = runCatching { Json.parseToJsonElement(RelayCrypto.open(g.joined(), key)).jsonObject }.getOrNull() ?: continue
                        val s = obj["s"]?.jsonPrimitive?.intOrNull ?: 200
                        val b = obj["b"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        val headers = (obj["h"] as? JsonObject)?.mapValues { it.value.jsonPrimitive.contentOrNull.orEmpty() }
                            ?: emptyMap()
                        lastRoute = "relay"
                        return RemoteResponse(s, if (b.isEmpty()) ByteArray(0) else runCatching { b64Decode(b) }.getOrDefault(ByteArray(0)), headers)
                    }
                }
                Thread.sleep(600)
            }
            throw RemoteException("A laptop nem válaszolt az átjárón keresztül (${timeoutMs / 1000} mp időtúllépés). Be van kapcsolva a laptopon a Távoli elérés és az átjáró?")
        } finally {
            for (d in myDocs) runCatching { fs.remove(room, "p", d) }
        }
    }

    fun json(method: String, path: String, query: Map<String, String> = emptyMap(), body: JsonObject? = null, relayTimeoutMs: Long = 60_000L): JsonObject {
        val res = request(method, path, query, body?.toString()?.toByteArray(Charsets.UTF_8), relayTimeoutMs = relayTimeoutMs)
        val text = res.text()
        val obj = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull()
        if (!res.ok()) {
            val msg = obj?.get("error")?.jsonPrimitive?.contentOrNull ?: text.take(200)
            throw RemoteException("A laptop hibát adott (${res.status}): $msg", res.status)
        }
        return obj ?: throw RemoteException("Érvénytelen válasz a laptoptól: ${text.take(120)}")
    }

    /* -------------------------------- API hívások ------------------------------- */

    fun ping(): JsonObject = json("GET", "/api/v1/ping", relayTimeoutMs = 25_000L)

    fun ctlRequest(from: String = "Android telefon"): JsonObject =
        json("POST", "/ctl/request", body = buildJsonObject { put("from", from); put("want", "screen") })

    fun ctlStatus(rid: String): JsonObject = json("GET", "/ctl/status", mapOf("rid" to rid), relayTimeoutMs = 25_000L)

    fun ctlCommand(sid: String, command: JsonObject): JsonObject =
        json("POST", "/ctl/cmd", body = buildJsonObject { put("sid", sid); put("cmd", command) })

    fun ctlFrame(sid: String, quality: Int = 60, maxWidth: Int = 1280): RemoteResponse =
        request("GET", "/ctl/frame", mapOf("sid" to sid, "q" to quality.toString(), "max" to maxWidth.toString()), relayTimeoutMs = 25_000L)

    fun ctlStop(sid: String): JsonObject = json("POST", "/ctl/stop", body = buildJsonObject { put("sid", sid) })

    fun pair(code: String, secret: String, deviceName: String): JsonObject {
        val body = buildJsonObject {
            put("code", code)
            if (secret.isNotBlank()) put("secret", secret)
            put("name", deviceName)
            put("platform", "android")
        }
        return json("POST", "/api/v1/pair", body = body, relayTimeoutMs = 25_000L)
    }

    fun me(): JsonObject = json("GET", "/api/v1/me")

    fun targets(): JsonArray = json("GET", "/api/v1/targets").get("targets")?.jsonArray ?: JsonArray(emptyList())

    fun conversations(agentId: String, limit: Int = 30): JsonArray =
        json("GET", "/api/v1/conversations", mapOf("ownerType" to "agent", "ownerId" to agentId, "limit" to limit.toString())).get("conversations")?.jsonArray ?: JsonArray(emptyList())

    fun conversation(id: String, limit: Int = 100, after: String? = null): JsonObject {
        val q = mutableMapOf("limit" to limit.toString())
        if (!after.isNullOrBlank()) q["after"] = after
        return json("GET", "/api/v1/conversations/$id", q, relayTimeoutMs = 90_000L)
    }

    fun newConversation(agentId: String, title: String = "Új beszélgetés"): JsonObject =
        json("POST", "/api/v1/conversations", body = buildJsonObject { put("ownerType", "agent"); put("ownerId", agentId); put("title", title) })

    fun deleteConversation(id: String): JsonObject = json("DELETE", "/api/v1/conversations/$id")

    fun chat(conversationId: String, text: String): JsonObject =
        json("POST", "/api/v1/chat", body = buildJsonObject { put("conversationId", conversationId); put("text", text) })

    fun chatNew(agentId: String, text: String): JsonObject =
        json("POST", "/api/v1/chat", body = buildJsonObject { put("ownerType", "agent"); put("ownerId", agentId); put("text", text) })

    fun stop(conversationId: String): JsonObject = json("POST", "/api/v1/stop", body = buildJsonObject { put("conversationId", conversationId) })

    fun share(text: String, url: String = "", targets: List<Pair<String, String>>): JsonObject {
        val body = buildJsonObject {
            if (text.isNotBlank()) put("text", text)
            if (url.isNotBlank()) put("url", url)
            putJsonArray("targets") {
                for ((type, id) in targets) addJsonObject { put("type", type); put("id", id) }
            }
        }
        return json("POST", "/api/v1/share", body = body)
    }

    fun upload(name: String, bytes: ByteArray, mime: String = "application/octet-stream"): JsonObject {
        val res = request("POST", "/api/v1/upload", mapOf("name" to name), bytes, mime, relayTimeoutMs = 120_000L)
        val obj = runCatching { Json.parseToJsonElement(res.text()).jsonObject }.getOrNull()
        if (!res.ok()) throw RemoteException("Feltöltés hiba (${res.status}): ${obj?.get("error")?.jsonPrimitive?.contentOrNull ?: res.text().take(120)}", res.status)
        return obj ?: throw RemoteException("Érvénytelen válasz feltöltéskor.")
    }

    fun files(direction: String): JsonArray = json("GET", "/api/v1/files", mapOf("direction" to direction)).get("files")?.jsonArray ?: JsonArray(emptyList())

    fun download(id: String): ByteArray {
        val res = request("GET", "/api/v1/files/$id", relayTimeoutMs = 120_000L)
        if (!res.ok()) throw RemoteException("Letöltés hiba (${res.status}).", res.status)
        return res.body
    }

    fun deleteFile(id: String): JsonObject = json("DELETE", "/api/v1/files/$id")

    fun agentFiles(agentId: String): JsonObject = json("GET", "/api/v1/agents/$agentId/files")

    fun agentFile(agentId: String, path: String): ByteArray {
        val res = request("GET", "/api/v1/agents/$agentId/file", mapOf("path" to path), relayTimeoutMs = 120_000L)
        if (!res.ok()) throw RemoteException("Fájl letöltés hiba (${res.status}).", res.status)
        return res.body
    }

    fun notes(): JsonObject = json("GET", "/api/v1/notes")

    fun saveNote(id: String?, title: String, body: String): JsonObject {
        val b = buildJsonObject {
            if (id != null) put("id", id)
            put("title", title)
            put("body", body)
        }
        return json("POST", "/api/v1/notes", body = b)
    }

    fun deleteNote(id: String): JsonObject = json("DELETE", "/api/v1/notes/$id")

    fun action(type: String, extra: Map<String, String> = emptyMap()): JsonObject {
        val b = buildJsonObject {
            put("type", type)
            for ((k, v) in extra) put(k, v)
        }
        return json("POST", "/api/v1/action", body = b)
    }
}
