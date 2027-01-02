package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Db
import hu.treeai.android.data.SecretStore
import hu.treeai.android.llm.Providers
import hu.treeai.android.llm.SpeechStt
import hu.treeai.android.model.Settings
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.nio.charset.StandardCharsets
/**
 * Beállítás-szinkron (1.0.7) a treeaiNotes/{syncId}/settings útvonalon – a laptopos
 * src/main/settings-sync.js párja. A telefon a „providers” elemet kezeli (API-kulcsok,
 * szolgáltatói beállítások); az „mcp” elemet a laptop írja, a telefon nem módosítja.
 * Minden tartalom a szinkronkódból származó kulccsal titkosítva utazik.
 */
object CloudSettings {
    const val ENC_VERSION = 2L
    private const val ITEM = "providers"
    private const val STATE_FILE = "settings-sync-state.json"
    data class SyncResult(val pushed: Int = 0, val pulled: Int = 0, val error: String = "")
    data class Entry(val at: Long = 0L, val sig: String = "", val raw: String = "")
    private data class Remote(val at: Long, val rev: Long, val device: String, val updateTime: String?, val payload: JsonObject)
    fun syncId(code: String): String = CloudNotes.syncId(code)
    fun path(code: String): String = "treeaiNotes/${syncId(code)}/settings"
    fun key(code: String): ByteArray = CloudNotes.key(code)
    /* ------------------------------ payload ------------------------------- */
    /** A telefon által kezelt szolgáltatói payload. A base (utoljára letöltött) ismeretlen mezőit megőrzi. */
    fun buildProviders(s: Settings, keys: Map<String, String>, base: JsonObject? = null): JsonObject {
        val out = LinkedHashMap<String, JsonElement>()
        if (base != null) out.putAll(base)
        out["v"] = JsonPrimitive(1)
        val pk = LinkedHashMap<String, JsonElement>()
        for ((preset, key) in keys) if (preset.isNotBlank() && key.isNotBlank()) pk[preset] = JsonPrimitive(key)
        out["providerKeys"] = JsonObject(pk)
        out["providerApiKey"] = JsonPrimitive(s.apiKey)
        if (out["searchApiKey"] !is JsonPrimitive) out["searchApiKey"] = JsonPrimitive("")
        val prov = LinkedHashMap<String, JsonElement>()
        (out["provider"] as? JsonObject)?.let { prov.putAll(it) }
        prov["type"] = JsonPrimitive(s.provider)
        prov["baseUrl"] = JsonPrimitive(s.baseUrl)
        prov["model"] = JsonPrimitive(s.model)
        prov["imageModel"] = JsonPrimitive(s.imageModel)
        prov["temperature"] = JsonPrimitive(s.temperature)
        prov["topP"] = JsonPrimitive(s.topP)
        prov["maxTokens"] = JsonPrimitive(s.maxTokens)
        prov["priceIn"] = JsonPrimitive(s.priceIn)
        prov["priceOut"] = JsonPrimitive(s.priceOut)
        out["provider"] = JsonObject(prov)
        if (out["webSearch"] !is JsonObject) out["webSearch"] = buildJsonObject { put("provider", ""); put("baseUrl", "") }
        // 1.0.24: a beszédleírás saját kulcsa (a titkosított payloadban utazik, mint a többi kulcs) és a végpont/modell
        out["speechApiKey"] = JsonPrimitive(SecretStore.get(SpeechStt.SECRET_KEY))
        out["speechBaseUrl"] = JsonPrimitive(s.speechBaseUrl)
        out["speechModel"] = JsonPrimitive(s.speechModel)
        return JsonObject(out)
    }
    /** Távoli providers payload → új beállítások (a kulcsokat a hívó írja a titkos tárolóba). */
    fun applyProviders(p: JsonObject, s: Settings): Settings {
        val prov = p["provider"] as? JsonObject
        var next = s
        if (prov != null) {
            val type = prov["type"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            val base = prov["baseUrl"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            val model = prov["model"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            val img = prov["imageModel"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            next = next.copy(
                provider = if (type == "gemini") "gemini" else if (type.isNotBlank()) "openai" else next.provider,
                preset = if (type.isNotBlank() && Providers.get(type) != null) type else next.preset,
                baseUrl = base.ifBlank { next.baseUrl },
                model = model.ifBlank { next.model },
                imageModel = img.ifBlank { next.imageModel },
                temperature = prov["temperature"]?.jsonPrimitive?.doubleOrNull ?: next.temperature,
                topP = prov["topP"]?.jsonPrimitive?.doubleOrNull ?: next.topP,
                maxTokens = prov["maxTokens"]?.jsonPrimitive?.intOrNull ?: next.maxTokens,
                priceIn = prov["priceIn"]?.jsonPrimitive?.doubleOrNull ?: next.priceIn,
                priceOut = prov["priceOut"]?.jsonPrimitive?.doubleOrNull ?: next.priceOut
            )
        }
        val apiKey = p["providerApiKey"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (apiKey.isNotBlank()) next = next.copy(apiKey = apiKey)
        // 1.0.24: beszédleírás – a saját kulcs a titkos tárolóba, a végpont és a modell a beállításokba
        val spKey = p["speechApiKey"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (spKey.isNotBlank()) SecretStore.set(SpeechStt.SECRET_KEY, spKey)
        val spBase = p["speechBaseUrl"]?.jsonPrimitive?.contentOrNull?.trim()
        val spModel = p["speechModel"]?.jsonPrimitive?.contentOrNull?.trim()
        if (spBase != null || spModel != null) {
            next = next.copy(
                speechBaseUrl = if (spBase != null) spBase.take(300) else next.speechBaseUrl,
                speechModel = if (!spModel.isNullOrBlank()) spModel.take(80) else next.speechModel
            )
        }
        return next
    }
    fun sigOf(p: JsonObject): String = CloudChats.hashOf(p)
    /* ------------------------------- állapot ------------------------------ */
    private fun stateFile(): File = File(Db.root, STATE_FILE)
    private fun loadState(): Entry {
        return runCatching {
            val f = stateFile()
            if (!f.exists()) return Entry()
            val o = AppJson.parseToJsonElement(f.readText(StandardCharsets.UTF_8)).jsonObject
            val e = o[ITEM] as? JsonObject ?: return Entry()
            Entry(e["at"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0L, e["sig"]?.jsonPrimitive?.contentOrNull ?: "", e["raw"]?.jsonPrimitive?.contentOrNull ?: "")
        }.getOrDefault(Entry())
    }
    private fun saveState(e: Entry) {
        runCatching {
            val o = buildJsonObject {
                put(ITEM, buildJsonObject { put("at", e.at); put("sig", e.sig); put("raw", e.raw) })
            }
            stateFile().parentFile?.mkdirs()
            stateFile().writeText(o.toString(), StandardCharsets.UTF_8)
        }
    }
    fun resetState() { runCatching { stateFile().delete() } }
    /* ------------------------------- szinkron ----------------------------- */
    fun sync(fs: FirestoreClient = FirestoreClient(), device: String = "android"): SyncResult {
        val s = Db.settings.value
        if (!s.syncSettings) return SyncResult(error = "A beállítás-szinkron nincs bekapcsolva.")
        val code = s.syncCode.trim()
        if (code.isBlank()) return SyncResult(error = "Nincs megadva szinkronkód.")
        return try {
            val p = path(code)
            val state = loadState()
            val base = runCatching { AppJson.parseToJsonElement(state.raw).jsonObject }.getOrNull()
            val keys = SecretStore.providerKeys().filterKeys { it.isNotBlank() }
            val local = buildProviders(s, keys, base)
            val localSig = sigOf(local)
            val remoteDoc = fs.listPath(p, pageSize = 20, maxPages = 1).firstOrNull { (it.str("id") ?: it.id) == ITEM }
            val remote = if (remoteDoc != null) {
                val ct = remoteDoc.str("ct") ?: throw IllegalArgumentException("Hiányzó titkosított beállítás.")
                Remote(
                    at = remoteDoc.long("updatedAt") ?: 0L, rev = remoteDoc.long("rev") ?: 0L,
                    device = remoteDoc.str("device") ?: "", updateTime = remoteDoc.updateTime,
                    payload = AppJson.parseToJsonElement(RelayCrypto.open(ct, key(code))).jsonObject
                )
            } else null
            val now = System.currentTimeMillis()
            if (remote == null) {
                fs.setPath(p, ITEM, fields(local, now, 1, code, device), null)
                saveState(Entry(now, localSig, local.toString()))
                return SyncResult(pushed = 1)
            }
            val remoteSig = sigOf(remote.payload)
            if (state.sig.isNotBlank() && state.sig == localSig) {
                // Helyben nem változott semmi: ha a távoli is ugyanaz, nincs teendő; különben letöltjük.
                if (remoteSig == localSig) return SyncResult()
                val next = applyRemote(remote.payload, s)
                Db.updateSettings { next }
                saveState(Entry(remote.at, remoteSig, remote.payload.toString()))
                return SyncResult(pulled = 1)
            }
            if (remote.at > state.at) {
                val next = applyRemote(remote.payload, s)
                Db.updateSettings { next }
                saveState(Entry(remote.at, remoteSig, remote.payload.toString()))
                return SyncResult(pulled = 1)
            }
            val at = maxOf(now, remote.at + 1)
            fs.setPath(p, ITEM, fields(local, at, remote.rev + 1, code, device), remote.updateTime?.let { mapOf("updateTime" to it) })
            saveState(Entry(at, localSig, local.toString()))
            SyncResult(pushed = 1)
        } catch (e: Exception) {
            SyncResult(error = e.message ?: e.javaClass.simpleName)
        }
    }
    /** A távoli kulcsok beírása a titkos tárolóba + a beállítások frissítése. */
    private fun applyRemote(p: JsonObject, s: Settings): Settings {
        (p["providerKeys"] as? JsonObject)?.forEach { (preset, v) ->
            val k = (v as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
            if (preset.isNotBlank() && k.isNotBlank()) SecretStore.setProviderKey(preset, k)
        }
        return applyProviders(p, s)
    }
    private fun fields(payload: JsonObject, at: Long, rev: Long, code: String, device: String): Map<String, Any?> = mapOf(
        "id" to ITEM, "updatedAt" to at, "rev" to rev, "deleted" to false,
        "device" to device, "encVersion" to ENC_VERSION, "ct" to RelayCrypto.seal(payload.toString(), key(code))
    )
}
