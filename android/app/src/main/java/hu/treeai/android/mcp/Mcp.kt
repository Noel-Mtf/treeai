package hu.treeai.android.mcp

import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Db
import hu.treeai.android.llm.Llm
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.model.McpServer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.util.concurrent.ConcurrentHashMap

@Serializable
data class McpToolInfo(
    val serverId: String,
    val name: String,
    val description: String = "",
    val schema: JsonObject = JsonObject(emptyMap()),
    val exposed: String = ""
)

/**
 * MCP kliens HTTP-n (streamable HTTP, JSON-RPC 2.0). A kiszolgáló eszközeit le tudja kérdezni
 * (tools/list) és hívni (tools/call); az eszközlistát fájlban gyorsítótárazza.
 */
object Mcp {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val sessions = ConcurrentHashMap<String, String>()
    @Volatile private var cache: MutableMap<String, List<McpToolInfo>>? = null

    private fun cacheFile() = File(Db.root, "mcp_tools.json")

    @Synchronized
    private fun load(): MutableMap<String, List<McpToolInfo>> {
        cache?.let { return it }
        val m = HashMap<String, List<McpToolInfo>>()
        runCatching {
            val f = cacheFile()
            if (f.exists()) {
                val decoded = AppJson.decodeFromString(MapSerializer(String.serializer(), ListSerializer(McpToolInfo.serializer())), f.readText())
                m.putAll(decoded)
            }
        }
        cache = m
        return m
    }

    private fun persist() {
        runCatching {
            val c = cache ?: return
            cacheFile().writeText(AppJson.encodeToString(MapSerializer(String.serializer(), ListSerializer(McpToolInfo.serializer())), c))
        }
    }

    fun exposeName(serverId: String, tool: String): String {
        val clean = tool.replace(Regex("[^a-zA-Z0-9_-]"), "_")
        // A szerver-azonosítóból legfeljebb 16 karakter kerül a névbe, hogy olvasható maradjon
        // (pl. mcp_filesystem_read_file), a teljes név pedig legfeljebb 64 karakter.
        val prefix = "mcp_" + serverId.replace(Regex("[^a-zA-Z0-9]"), "").take(16) + "_"
        val name = prefix + clean
        return if (name.length <= 64) name else name.take(64)
    }

    fun parseToolName(exposed: String): Pair<String, String>? {
        if (!exposed.startsWith("mcp_")) return null
        for ((sid, list) in load()) {
            val t = list.firstOrNull { it.exposed == exposed }
            if (t != null) return sid to t.name
        }
        return null
    }

    fun toolDefs(): List<LlmTool> {
        val out = ArrayList<LlmTool>()
        val map = load()
        for (srv in Db.mcp) {
            if (!srv.enabled) continue
            for (t in map[srv.id].orEmpty()) {
                val desc = (t.description.ifBlank { t.name }).take(900) + " (MCP: ${srv.name})"
                out.add(LlmTool(t.exposed, desc, t.schema))
            }
        }
        return out
    }

    /* ------------------------------ JSON-RPC -------------------------------- */

    private fun rpc(server: McpServer, method: String, params: JsonObject?, id: Int?): JsonElement? {
        val body = buildJsonObject {
            put("jsonrpc", "2.0")
            if (id != null) put("id", id)
            put("method", method)
            if (params != null) put("params", params)
        }
        val rb = Request.Builder().url(server.url.trim())
            .header("Accept", "application/json, text/event-stream")
            .header("Content-Type", "application/json")
            .header("User-Agent", "TreeAI-Android/1.0.0")
        if (server.token.isNotBlank()) rb.header("Authorization", "Bearer ${server.token.trim()}")
        sessions[server.id]?.let { rb.header("Mcp-Session-Id", it) }
        rb.post(body.toString().toRequestBody(jsonMedia))
        Llm.http.newCall(rb.build()).execute().use { resp ->
            resp.header("Mcp-Session-Id")?.let { if (it.isNotBlank()) sessions[server.id] = it }
            val text = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw RuntimeException("HTTP ${resp.code}: ${text.take(160)}")
            if (id == null) return null
            val ct = resp.header("Content-Type").orEmpty()
            val candidates = if (ct.contains("text/event-stream")) {
                text.lineSequence().map { it.trim() }.filter { it.startsWith("data:") }.map { it.removePrefix("data:").trim() }.toList().reversed()
            } else {
                listOf(text.trim())
            }
            val payload = candidates.firstOrNull { it.startsWith("{") && it.contains("\"id\"") } ?: candidates.firstOrNull { it.startsWith("{") }
                ?: throw RuntimeException("Üres válasz a(z) ${server.name} MCP-kiszolgálótól.")
            val j = runCatching { Json.parseToJsonElement(payload).jsonObject }.getOrElse { throw RuntimeException("Érvénytelen JSON a(z) ${server.name} kiszolgálótól.") }
            j["error"]?.let { e ->
                val msg = (e as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull ?: e.toString()
                throw RuntimeException("MCP hiba: $msg")
            }
            return j["result"]
        }
    }

    private fun initialize(server: McpServer) {
        sessions.remove(server.id)
        rpc(server, "initialize", buildJsonObject {
            put("protocolVersion", "2024-11-05")
            put("capabilities", buildJsonObject { })
            putJsonObject("clientInfo") { put("name", "TreeAI-Android"); put("version", "1.0.0") }
        }, 1)
        runCatching { rpc(server, "notifications/initialized", null, null) }
    }

    /* ------------------------------- műveletek -------------------------------- */

    suspend fun refresh(server: McpServer): McpServer = withContext(Dispatchers.IO) {
        try {
            initialize(server)
            val res = rpc(server, "tools/list", buildJsonObject { }, 2)
            val tools = res?.jsonObject?.get("tools")?.jsonArray ?: JsonArray(emptyList())
            val infos = tools.mapNotNull { t ->
                val o = t as? JsonObject ?: return@mapNotNull null
                val name = o["name"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                McpToolInfo(
                    serverId = server.id, name = name,
                    description = o["description"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                    schema = (o["inputSchema"] as? JsonObject) ?: JsonObject(emptyMap()),
                    exposed = exposeName(server.id, name)
                )
            }
            val m = load()
            m[server.id] = infos
            persist()
            server.copy(toolCount = infos.size, lastError = "")
        } catch (e: Exception) {
            server.copy(lastError = e.message ?: e.javaClass.simpleName)
        }
    }

    suspend fun call(serverId: String, tool: String, args: JsonObject): String = withContext(Dispatchers.IO) {
        val server = Db.mcp.firstOrNull { it.id == serverId } ?: return@withContext "Az MCP-kiszolgáló már nincs megadva."
        try {
            if (!sessions.containsKey(server.id)) initialize(server)
            val res = rpc(server, "tools/call", buildJsonObject { put("name", tool); put("arguments", args) }, 3)
            formatResult(res)
        } catch (e: Exception) {
            // Lejárt munkamenet esetén újra inicializálunk és még egyszer próbáljuk.
            try {
                initialize(server)
                val res = rpc(server, "tools/call", buildJsonObject { put("name", tool); put("arguments", args) }, 3)
                formatResult(res)
            } catch (e2: Exception) {
                "MCP hiba (${server.name} / $tool): ${e2.message ?: e2.javaClass.simpleName}"
            }
        }
    }

    private fun formatResult(res: JsonElement?): String {
        val o = res as? JsonObject ?: return res?.toString() ?: "(üres eredmény)"
        val isError = o["isError"]?.jsonPrimitive?.booleanOrNull == true
        val sb = StringBuilder()
        (o["content"] as? JsonArray)?.forEach { c ->
            val co = c as? JsonObject ?: return@forEach
            when (co["type"]?.jsonPrimitive?.contentOrNull) {
                "text" -> sb.append(co["text"]?.jsonPrimitive?.contentOrNull.orEmpty())
                "image" -> sb.append("[kép: ${co["mimeType"]?.jsonPrimitive?.contentOrNull ?: "image"}]")
                "resource" -> sb.append(co["resource"]?.jsonObject?.get("text")?.jsonPrimitive?.contentOrNull.orEmpty())
                else -> sb.append(co.toString())
            }
            sb.append('\n')
        }
        if (sb.isEmpty() && o["structuredContent"] != null) sb.append(o["structuredContent"].toString())
        val text = sb.toString().trim()
        return if (isError) "Hiba: ${text.ifEmpty { "az eszköz hibát jelzett" }}" else text.ifEmpty { "(üres eredmény)" }
    }
}
