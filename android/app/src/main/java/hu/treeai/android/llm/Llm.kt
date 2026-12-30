package hu.treeai.android.llm

import hu.treeai.android.core.estimateTokens
import hu.treeai.android.core.newId
import hu.treeai.android.model.Settings
import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/* ------------------------------- adattípusok ------------------------------- */

data class ToolCall(val id: String, val name: String, val arguments: String = "{}")

data class LlmMessage(
    val role: String,                         // system | user | assistant | tool
    val content: String = "",
    val toolCalls: List<ToolCall> = emptyList(),
    val toolCallId: String = "",              // OpenAI: hívás azonosító; Gemini: függvénynév
    val toolName: String = "",
    val images: List<String> = emptyList()    // data URL-ek (data:image/...;base64,...)
)

data class LlmTool(val name: String, val description: String, val parameters: JsonObject)

data class LlmResult(
    val text: String,
    val toolCalls: List<ToolCall>,
    val tokensIn: Int,
    val tokensOut: Int,
    val finishReason: String,
    val model: String
)

class LlmException(message: String, val code: Int = 0) : Exception(message)

/* ------------------------------- kliens ------------------------------------ */

object Llm {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    val http: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(300, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .callTimeout(0, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    /**
     * Egy kör becsült költsége USD-ben. Ha a felhasználó saját árat adott meg (priceIn/priceOut),
     * az felülírja a beépített árlistát; különben a Pricing tábla adja az árat a modell nevéhez.
     */
    fun costOf(s: Settings, tokensIn: Int, tokensOut: Int, model: String = s.model): Double =
        hu.treeai.android.pricing.Pricing.cost(model, tokensIn, tokensOut, s.priceIn, s.priceOut)

    fun defaultModel(provider: String): String = if (provider == "gemini") "gemini-2.0-flash" else "gpt-4o-mini"

    /**
     * Egy modellkör: elküldi a beszélgetést és az eszközöket, streamelt szövegrészeket ad
     * vissza az onDelta-n, majd a teljes szöveggel és az eszközhívásokkal tér vissza.
     */
    fun complete(
        s: Settings,
        model: String,
        system: String,
        messages: List<LlmMessage>,
        tools: List<LlmTool>,
        onDelta: (String) -> Unit
    ): LlmResult {
        if (s.apiKey.isBlank()) throw LlmException("Nincs megadva API-kulcs. Nyisd meg: ☰ → AI beállítások.")
        val m = model.ifBlank { defaultModel(s.provider) }
        return if (s.provider == "gemini") gemini(s, m, system, messages, tools, onDelta)
        else openAi(s, m, system, messages, tools, onDelta)
    }

    /* --------------------------- OpenAI-kompatibilis --------------------------- */

    private class Acc { var id: String = ""; val name = StringBuilder(); val args = StringBuilder() }

    private fun openAi(
        s: Settings, model: String, system: String, messages: List<LlmMessage>, tools: List<LlmTool>, onDelta: (String) -> Unit
    ): LlmResult {
        val base = s.baseUrl.trim().trimEnd('/').ifEmpty { "https://api.openai.com/v1" }
        val url = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
        val body = buildJsonObject {
            put("model", model)
            put("stream", s.stream)
            put("temperature", s.temperature)
            put("top_p", s.topP)
            put("max_tokens", s.maxTokens)
            putJsonArray("messages") {
                if (system.isNotBlank()) addJsonObject { put("role", "system"); put("content", system) }
                for (msg in messages) addJsonObject { fillMessage(msg) }
            }
            if (tools.isNotEmpty()) putJsonArray("tools") {
                for (t in tools) addJsonObject {
                    put("type", "function")
                    putJsonObject("function") {
                        put("name", t.name)
                        put("description", t.description.take(1024))
                        put("parameters", t.parameters)
                    }
                }
            }
        }
        val req = Request.Builder().url(url)
            .header("Authorization", "Bearer ${s.apiKey.trim()}")
            .header("Accept", if (s.stream) "text/event-stream" else "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                val err = runCatching { resp.body?.string() }.getOrNull().orEmpty()
                throw LlmException(parseError(err, resp.code), resp.code)
            }
            val text = StringBuilder()
            val calls = sortedMapOf<Int, Acc>()
            var tokensIn = 0
            var tokensOut = 0
            var finish = ""
            if (!s.stream) {
                val raw = resp.body?.string().orEmpty()
                val j = runCatching { Json.parseToJsonElement(raw).jsonObject }.getOrElse { throw LlmException("Érvénytelen válasz a szolgáltatótól.") }
                j["error"]?.let { throw LlmException(parseError(raw, resp.code)) }
                j["usage"]?.jsonObject?.let { u ->
                    tokensIn = u["prompt_tokens"]?.jsonPrimitive?.intOrNull ?: 0
                    tokensOut = u["completion_tokens"]?.jsonPrimitive?.intOrNull ?: 0
                }
                val c0 = j["choices"]?.jsonArray?.firstOrNull()?.jsonObject
                finish = c0?.get("finish_reason")?.jsonPrimitive?.contentOrNull.orEmpty()
                val msg = c0?.get("message")?.jsonObject
                val content = msg?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
                if (content.isNotEmpty()) { text.append(content); onDelta(content) }
                msg?.get("tool_calls")?.jsonArray?.forEachIndexed { i, el ->
                    val o = el.jsonObject
                    val fn = o["function"]?.jsonObject
                    calls[i] = Acc().apply {
                        id = o["id"]?.jsonPrimitive?.contentOrNull ?: newId("call")
                        name.append(fn?.get("name")?.jsonPrimitive?.contentOrNull.orEmpty())
                        args.append(fn?.get("arguments")?.jsonPrimitive?.contentOrNull.orEmpty())
                    }
                }
            } else {
                val source = resp.body?.source() ?: throw LlmException("Üres válasz a szolgáltatótól.")
                while (true) {
                    val line = source.readUtf8Line() ?: break
                    if (!line.startsWith("data:")) continue
                    val data = line.substring(5).trim()
                    if (data.isEmpty() || data == "[DONE]") continue
                    val j = runCatching { Json.parseToJsonElement(data).jsonObject }.getOrNull() ?: continue
                    j["error"]?.let { e ->
                        val em = (e as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull ?: e.toString()
                        throw LlmException(em)
                    }
                    j["usage"]?.jsonObject?.let { u ->
                        tokensIn = u["prompt_tokens"]?.jsonPrimitive?.intOrNull ?: tokensIn
                        tokensOut = u["completion_tokens"]?.jsonPrimitive?.intOrNull ?: tokensOut
                    }
                    val c0 = j["choices"]?.jsonArray?.firstOrNull()?.jsonObject ?: continue
                    c0["finish_reason"]?.jsonPrimitive?.contentOrNull?.let { if (it.isNotEmpty() && it != "null") finish = it }
                    val delta = c0["delta"]?.jsonObject ?: continue
                    delta["content"]?.jsonPrimitive?.contentOrNull?.let { piece ->
                        if (piece.isNotEmpty()) { text.append(piece); onDelta(piece) }
                    }
                    delta["tool_calls"]?.jsonArray?.forEachIndexed { idx, el ->
                        val o = el as? JsonObject ?: return@forEachIndexed
                        val i = o["index"]?.jsonPrimitive?.intOrNull ?: idx
                        val acc = calls.getOrPut(i) { Acc() }
                        o["id"]?.jsonPrimitive?.contentOrNull?.let { if (it.isNotEmpty()) acc.id = it }
                        val fn = o["function"]?.jsonObject
                        fn?.get("name")?.jsonPrimitive?.contentOrNull?.let { if (it.isNotEmpty()) acc.name.append(it) }
                        fn?.get("arguments")?.jsonPrimitive?.contentOrNull?.let { acc.args.append(it) }
                    }
                }
            }
            val outText = text.toString()
            val outCalls = calls.values.map { a ->
                ToolCall(a.id.ifEmpty { newId("call") }, a.name.toString(), a.args.toString().ifBlank { "{}" })
            }
            if (tokensIn == 0) tokensIn = messages.sumOf { estimateTokens(it.content) + estimateTokens(it.toolName) } + estimateTokens(system)
            if (tokensOut == 0) tokensOut = estimateTokens(outText) + outCalls.sumOf { estimateTokens(it.arguments) }
            return LlmResult(outText, outCalls, tokensIn, tokensOut, finish, model)
        }
    }

    private fun JsonObjectBuilder.fillMessage(m: LlmMessage) {
        when (m.role) {
            "tool" -> {
                put("role", "tool")
                put("tool_call_id", m.toolCallId)
                put("content", m.content)
            }
            "assistant" -> {
                put("role", "assistant")
                if (m.content.isEmpty() && m.toolCalls.isNotEmpty()) put("content", JsonNull) else put("content", m.content)
                if (m.toolCalls.isNotEmpty()) putJsonArray("tool_calls") {
                    for (tc in m.toolCalls) addJsonObject {
                        put("id", tc.id)
                        put("type", "function")
                        putJsonObject("function") { put("name", tc.name); put("arguments", tc.arguments) }
                    }
                }
            }
            else -> {
                put("role", "user")
                if (m.images.isEmpty()) {
                    put("content", m.content)
                } else {
                    putJsonArray("content") {
                        if (m.content.isNotEmpty()) addJsonObject { put("type", "text"); put("text", m.content) }
                        for (u in m.images) addJsonObject { put("type", "image_url"); putJsonObject("image_url") { put("url", u) } }
                    }
                }
            }
        }
    }

    /* ---------------------------------- Gemini -------------------------------- */

    private fun gemini(
        s: Settings, model: String, system: String, messages: List<LlmMessage>, tools: List<LlmTool>, onDelta: (String) -> Unit
    ): LlmResult {
        val base = if (s.baseUrl.contains("googleapis")) s.baseUrl.trim().trimEnd('/') else "https://generativelanguage.googleapis.com/v1beta"
        val m = model.removePrefix("models/").ifEmpty { "gemini-2.0-flash" }
        val url = if (s.stream) "$base/models/$m:streamGenerateContent?alt=sse&key=${s.apiKey.trim()}"
        else "$base/models/$m:generateContent?key=${s.apiKey.trim()}"
        val body = buildJsonObject {
            if (system.isNotBlank()) putJsonObject("system_instruction") { putJsonArray("parts") { addJsonObject { put("text", system) } } }
            putJsonArray("contents") {
                var i = 0
                while (i < messages.size) {
                    val msg = messages[i]
                    when (msg.role) {
                        "assistant" -> addJsonObject {
                            put("role", "model")
                            putJsonArray("parts") {
                                if (msg.content.isNotBlank()) addJsonObject { put("text", msg.content) }
                                for (tc in msg.toolCalls) {
                                    val args = runCatching { Json.parseToJsonElement(tc.arguments) as? JsonObject }.getOrNull() ?: buildJsonObject { }
                                    addJsonObject { putJsonObject("functionCall") { put("name", tc.name); put("args", args) } }
                                }
                                if (msg.content.isBlank() && msg.toolCalls.isEmpty()) addJsonObject { put("text", " ") }
                            }
                        }
                        "tool" -> {
                            // Az egymás utáni eszközválaszok egyetlen felhasználói üzenetbe kerülnek.
                            addJsonObject {
                                put("role", "user")
                                putJsonArray("parts") {
                                    while (i < messages.size && messages[i].role == "tool") {
                                        val t = messages[i]
                                        val name = t.toolName.ifEmpty { t.toolCallId }
                                        addJsonObject {
                                            putJsonObject("functionResponse") {
                                                put("name", name)
                                                putJsonObject("response") { put("result", t.content.take(60000)) }
                                            }
                                        }
                                        i++
                                    }
                                }
                            }
                            continue
                        }
                        else -> addJsonObject {
                            put("role", "user")
                            putJsonArray("parts") {
                                if (msg.content.isNotEmpty() || msg.images.isEmpty()) addJsonObject { put("text", msg.content.ifEmpty { " " }) }
                                for (u in msg.images) {
                                    val mime = u.substringAfter("data:", "image/jpeg").substringBefore(";")
                                    val data = u.substringAfter("base64,", "")
                                    if (data.isNotEmpty()) addJsonObject { putJsonObject("inline_data") { put("mime_type", mime); put("data", data) } }
                                }
                            }
                        }
                    }
                    i++
                }
            }
            if (tools.isNotEmpty()) putJsonArray("tools") {
                addJsonObject {
                    putJsonArray("functionDeclarations") {
                        for (t in tools) addJsonObject {
                            put("name", t.name)
                            put("description", t.description.take(1024))
                            put("parameters", GeminiSchema.clean(t.parameters))
                        }
                    }
                }
            }
            putJsonObject("generationConfig") {
                put("temperature", s.temperature)
                put("topP", s.topP)
                put("maxOutputTokens", s.maxTokens)
            }
        }
        val req = Request.Builder().url(url)
            .header("Accept", if (s.stream) "text/event-stream" else "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                val err = runCatching { resp.body?.string() }.getOrNull().orEmpty()
                throw LlmException(parseError(err, resp.code), resp.code)
            }
            val text = StringBuilder()
            val calls = mutableListOf<ToolCall>()
            var tokensIn = 0
            var tokensOut = 0
            var finish = ""
            fun handle(j: JsonObject) {
                j["usageMetadata"]?.jsonObject?.let { u ->
                    tokensIn = u["promptTokenCount"]?.jsonPrimitive?.intOrNull ?: tokensIn
                    val cand = u["candidatesTokenCount"]?.jsonPrimitive?.intOrNull ?: 0
                    val thought = u["thoughtsTokenCount"]?.jsonPrimitive?.intOrNull ?: 0
                    tokensOut = cand + thought
                }
                j["promptFeedback"]?.jsonObject?.get("blockReason")?.jsonPrimitive?.contentOrNull?.let { reason ->
                    throw LlmException("A Gemini biztonsági okból nem adott választ ($reason).")
                }
                val c0 = j["candidates"]?.jsonArray?.firstOrNull()?.jsonObject ?: return
                c0["finishReason"]?.jsonPrimitive?.contentOrNull?.let { if (it.isNotEmpty() && it != "null") finish = it }
                val parts = c0["content"]?.jsonObject?.get("parts")?.jsonArray ?: return
                for (p in parts) {
                    val o = p as? JsonObject ?: continue
                    if (o["thought"]?.jsonPrimitive?.booleanOrNull == true) continue
                    o["text"]?.jsonPrimitive?.contentOrNull?.let { piece ->
                        if (piece.isNotEmpty()) { text.append(piece); onDelta(piece) }
                    }
                    o["functionCall"]?.jsonObject?.let { fc ->
                        val name = fc["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        if (name.isNotEmpty()) {
                            val args = fc["args"]?.toString() ?: "{}"
                            calls.add(ToolCall(newId("call"), name, args))
                        }
                    }
                }
            }
            if (!s.stream) {
                val raw = resp.body?.string().orEmpty()
                val j = runCatching { Json.parseToJsonElement(raw).jsonObject }.getOrElse { throw LlmException("Érvénytelen válasz a szolgáltatótól.") }
                j["error"]?.let { throw LlmException(parseError(raw, resp.code)) }
                handle(j)
            } else {
                val source = resp.body?.source() ?: throw LlmException("Üres válasz a szolgáltatótól.")
                while (true) {
                    val line = source.readUtf8Line() ?: break
                    if (!line.startsWith("data:")) continue
                    val data = line.substring(5).trim()
                    if (data.isEmpty() || data == "[DONE]") continue
                    val j = runCatching { Json.parseToJsonElement(data).jsonObject }.getOrNull() ?: continue
                    j["error"]?.let { throw LlmException(parseError(data, 400)) }
                    handle(j)
                }
            }
            val outText = text.toString()
            if (tokensIn == 0) tokensIn = messages.sumOf { estimateTokens(it.content) } + estimateTokens(system)
            if (tokensOut == 0) tokensOut = estimateTokens(outText) + calls.sumOf { estimateTokens(it.arguments) }
            return LlmResult(outText, calls, tokensIn, tokensOut, finish, m)
        }
    }

    /* --------------------------------- hibák ---------------------------------- */

    fun parseError(raw: String, code: Int): String {
        val j = runCatching { Json.parseToJsonElement(raw) }.getOrNull()
        val msg = when (j) {
            is JsonObject -> {
                val e = j["error"]
                when (e) {
                    is JsonObject -> e["message"]?.jsonPrimitive?.contentOrNull
                    is JsonPrimitive -> e.contentOrNull
                    else -> j["message"]?.jsonPrimitive?.contentOrNull
                }
            }
            is JsonArray -> (j.firstOrNull() as? JsonObject)?.get("error")?.let { (it as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull }
            else -> null
        } ?: raw.take(300)
        val prefix = when {
            code == 401 || code == 403 -> "Hitelesítési hiba ($code)"
            code == 429 -> "Túl sok kérés vagy elfogyott a keret ($code)"
            code == 404 -> "Nem található ($code)"
            code >= 500 -> "A szolgáltató hibája ($code)"
            else -> "Hiba ($code)"
        }
        return "$prefix: ${msg.trim().ifEmpty { "ismeretlen hiba" }}"
    }
}
