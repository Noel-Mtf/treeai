package hu.treeai.android.llm

import hu.treeai.android.BuildConfig
import hu.treeai.android.data.SecretStore
import hu.treeai.android.model.Settings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit

/**
 * Beszédleírás (speech-to-text) – 1.0.24, a laptopos src/main/speech.js párja.
 *
 * A hangfájlt egy OpenAI-kompatibilis `/audio/transcriptions` végpontra küldi, négy lehetséges
 * útvonalon, ebben a sorrendben:
 *
 *   1. own      – a felhasználó saját beszédleírás-kulcsa (Beállítások → Beszédleírás),
 *                 bármely OpenAI-kompatibilis végponttal (alap: https://api.openai.com/v1)
 *   2. builtin  – a beépített, ingyenes kulcs: Cloudflare Workers AI
 *                 (`@cf/openai/whisper-large-v3-turbo`), a build titkaiból (WORKERS_AI_TOKEN, CF_ACCOUNT_ID)
 *   3. groq     – a beépített, ingyenes tartalék: Groq (`whisper-large-v3-turbo`, GROQ_API_KEY).
 *                 Akkor lép be, ha a Cloudflare nem megy (pl. elfogyott a napi keret) vagy nincs beállítva.
 *   4. provider – a Modell fülön beállított OpenAI-kompatibilis chat-szolgáltató kulcsa (a régi út)
 *
 * A saját kulcs mindig felülírja a beépítettet. Ha egy útvonal nem működik, a következővel
 * próbálkozik, és ha mind elbukik, érthető magyar hibát ad. A beépített kulcsok értéke a
 * BuildConfigba kerül a GitHub Secretekből, a felületre, a naplókba és a szinkronba nem kerül.
 * A Live hívás és a diktálás a telefon saját, ingyenes SpeechRecognizerét használja (kulcs nélkül).
 */
object SpeechStt {
    const val DEFAULT_MODEL = "whisper-1"
    const val BUILTIN_MODEL = "@cf/openai/whisper-large-v3-turbo"
    const val GROQ_MODEL = "whisper-large-v3-turbo"
    const val GROQ_BASE = "https://api.groq.com/openai/v1"
    const val OWN_DEFAULT_BASE = "https://api.openai.com/v1"
    const val SECRET_KEY = "speech:stt"
    const val MAX_BYTES = 25L * 1024 * 1024
    const val NO_KEY_ERROR = "A beszédleíráshoz nincs elérhető kulcs: a beépített beszédleírás ebben a buildben nincs beállítva, és saját kulcs sincs megadva. A Beállítások → Beszédleírás részen adj meg egy saját kulcsot (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató), vagy használd a rendszer beszédfelismerését."

    val ROUTE_LABELS: Map<String, String> = mapOf(
        "own" to "Saját kulcs",
        "builtin" to "Beépített kulcs",
        "groq" to "Beépített kulcs (Groq)",
        "provider" to "Saját kulcs (a Modell fül szolgáltatója)",
        "none" to "Nincs kulcs"
    )

    /** A buildbe került Cloudflare kulcs (token + fiók azonosító). */
    data class Builtin(val token: String, val accountId: String)

    /** Egy beszédleírás-útvonal. */
    data class Route(val id: String, val base: String, val key: String, val model: String)

    /** Az útvonalak állapota a felületnek. */
    data class Status(
        val ready: Boolean,
        val route: String,
        val routeLabel: String,
        val model: String,
        val fallbacks: List<String>,
        val own: Boolean,
        val builtin: Boolean,
        val groq: Boolean,
        val provider: Boolean,
        val hasOwnKey: Boolean,
        val reason: String = ""
    )

    /** Egy sikeres átirat. */
    data class Result(val text: String, val model: String, val route: String, val routeLabel: String)

    /** Egy útvonal hibája: HTTP állapot és a válasz törzse (a keret-felismeréshez). */
    class HttpFailure(val status: Int, val body: String, val kind: String, message: String) : Exception(message)

    /* --------------------------- a build titkai ---------------------------- */
    /**
     * A beépített kulcsok forrása. Alapból a BuildConfig (a GitHub Secretek a buildkor),
     * tesztben felülírható. A titok értéke sehol nem kerül naplóba vagy a felületre.
     */
    @Volatile
    var builtinSource: () -> Builtin? = {
        runCatching {
            val t = BuildConfig.WORKERS_AI_TOKEN.trim()
            val a = BuildConfig.CF_ACCOUNT_ID.trim()
            if (t.isNotEmpty() && a.isNotEmpty()) Builtin(t, a) else null
        }.getOrNull()
    }

    @Volatile
    var groqSource: () -> String = {
        runCatching { BuildConfig.GROQ_API_KEY.trim() }.getOrDefault("")
    }

    /** A tényleges feltöltés és átirat; tesztben hamis függvényre cserélhető. */
    @Volatile
    var transcribeCall: (Route, File, String, String) -> String = { route, file, lang, prompt ->
        httpTranscribe(route, file, lang, prompt)
    }

    fun builtinConfig(): Builtin? = runCatching { builtinSource() }.getOrNull()?.takeIf { it.token.isNotBlank() && it.accountId.isNotBlank() }

    fun groqKey(): String = runCatching { groqSource() }.getOrNull().orEmpty().trim()

    /* ------------------------------ a saját kulcs -------------------------- */
    fun ownKey(): String = runCatching { SecretStore.get(SECRET_KEY) }.getOrDefault("").trim()

    fun hasOwnKey(): Boolean = ownKey().isNotBlank()

    fun setOwnKey(key: String) {
        val k = key.trim()
        if (k.isBlank()) SecretStore.remove(SECRET_KEY) else SecretStore.set(SECRET_KEY, k)
    }

    fun clearOwnKey() = SecretStore.remove(SECRET_KEY)

    fun ownBase(s: Settings): String {
        val b = normalizeBase(s.speechBaseUrl)
        return b.ifEmpty { OWN_DEFAULT_BASE }
    }

    fun ownModel(s: Settings): String = s.speechModel.trim().ifEmpty { DEFAULT_MODEL }

    fun normalizeBase(base: String): String {
        var x = base.trim().trimEnd('/')
        if (x.isEmpty()) return ""
        if (!x.startsWith("http://", true) && !x.startsWith("https://", true)) x = "https://$x"
        return x.trimEnd('/')
    }

    fun isLocalBase(base: String): Boolean =
        Regex("^https?://(localhost|127\\.0\\.0\\.1|\\[::1\\])(:\\d+)?", RegexOption.IGNORE_CASE).containsMatchIn(base.trim())

    /* ------------------------------ útvonalak ------------------------------ */
    /** A Modell fül szolgáltatója (csak OpenAI-kompatibilis végponttal). */
    fun providerTarget(s: Settings): LlmTarget? {
        val ref = s.model.ifBlank { Providers.presetOf(s).models.firstOrNull() ?: Llm.defaultModel(s.provider) }
        val t = Providers.resolveChat(s, ref)
        if (t.type != "openai") return null
        if (t.apiKey.isBlank() && !isLocalBase(t.baseUrl)) return null
        return t
    }

    /** Az elérhető útvonalak, fontossági sorrendben. */
    fun routes(
        s: Settings,
        ownKey: String = ownKey(),
        builtin: Builtin? = builtinConfig(),
        groq: String = groqKey(),
        provider: LlmTarget? = providerTarget(s)
    ): List<Route> {
        val list = ArrayList<Route>()
        val k = ownKey.trim()
        if (k.isNotEmpty()) list.add(Route("own", ownBase(s), k, ownModel(s)))
        if (builtin != null) list.add(Route("builtin", "https://api.cloudflare.com/client/v4/accounts/${builtin.accountId}/ai/v1", builtin.token, BUILTIN_MODEL))
        if (groq.isNotBlank()) list.add(Route("groq", GROQ_BASE, groq.trim(), GROQ_MODEL))
        if (provider != null) list.add(Route("provider", provider.baseUrl.trimEnd('/'), provider.apiKey, ownModel(s)))
        return list
    }

    fun status(
        s: Settings,
        ownKey: String = ownKey(),
        builtin: Builtin? = builtinConfig(),
        groq: String = groqKey(),
        provider: LlmTarget? = providerTarget(s)
    ): Status {
        val list = routes(s, ownKey, builtin, groq, provider)
        val has = { id: String -> list.any { it.id == id } }
        val active = list.firstOrNull()
        val hasOwn = ownKey.trim().isNotEmpty()
        if (active == null) {
            return Status(false, "none", ROUTE_LABELS["none"]!!, ownModel(s), emptyList(), false, false, false, false, hasOwn, NO_KEY_ERROR)
        }
        return Status(
            ready = true, route = active.id, routeLabel = ROUTE_LABELS[active.id] ?: active.id, model = active.model,
            fallbacks = list.drop(1).map { it.id },
            own = has("own"), builtin = has("builtin"), groq = has("groq"), provider = has("provider"),
            hasOwnKey = hasOwn
        )
    }

    /* ------------------------------- átirat -------------------------------- */
    /**
     * Hangfájl átirata szöveggé. Sorban próbálja az útvonalakat; ha mind elbukik, érthető
     * magyar üzenetű kivételt dob.
     */
    fun transcribe(
        file: File,
        lang: String = "",
        prompt: String = "",
        s: Settings,
        ownKey: String = ownKey(),
        builtin: Builtin? = builtinConfig(),
        groq: String = groqKey(),
        provider: LlmTarget? = providerTarget(s)
    ): Result {
        val list = routes(s, ownKey, builtin, groq, provider)
        if (list.isEmpty()) throw Exception(NO_KEY_ERROR)
        if (file.length() > MAX_BYTES) throw Exception("A hangfelvétel túl nagy (max 25 MB).")
        val errors = ArrayList<Pair<Route, String>>()
        for (route in list) {
            try {
                val text = transcribeCall(route, file, lang, prompt).trim()
                return Result(text, route.model, route.id, ROUTE_LABELS[route.id] ?: route.id)
            } catch (e: Throwable) {
                errors.add(route to friendlyError(route, e))
            }
        }
        var message = errors[0].second
        if (errors.size > 1) {
            val allQuota = errors.all { (r, m) -> (r.id == "builtin" || r.id == "groq") && m.contains("elfogyott") }
            message = if (allQuota) {
                "A beépített beszédleírás ingyenes keretei elfogytak (Cloudflare Workers AI és a Groq tartalék is). A Cloudflare kerete holnap, a Groq kerete rövid idő múlva áll vissza – vagy a Beállítások → Beszédleírás részen megadott saját kulccsal most azonnal működik."
            } else {
                message + " (A tartalék útvonalak sem működtek: " + errors.drop(1).joinToString(" ") { (r, m) -> "${ROUTE_LABELS[r.id] ?: r.id} – $m" } + " )"
            }
        }
        throw Exception(message)
    }

    fun looksLikeQuota(status: Int, body: String, message: String): Boolean {
        if (status == 429) return true
        return Regex("quota|neuron|daily|napi keret|limit|exceeded|rate.?limit|out of", RegexOption.IGNORE_CASE)
            .containsMatchIn("${message.orEmpty()} ${body.take(500)}")
    }

    /** Érthető magyar hibaüzenet útvonalanként (a laptopos speech.js szövegeivel). */
    fun friendlyError(route: Route, err: Throwable): String {
        val f = err as? HttpFailure
        val status = f?.status ?: 0
        val body = f?.body.orEmpty()
        val detail = (err.message ?: "ismeretlen hiba").take(300)
        val timeout = f != null && f.kind == "timeout"
        if (route.id == "builtin") {
            if (status > 0 && looksLikeQuota(status, body, detail)) {
                return "A beépített beszédleírás ingyenes napi kerete elfogyott (Cloudflare Workers AI). Holnap újra működik, vagy a Beállítások → Beszédleírás részen megadott saját kulccsal azonnal."
            }
            if (status == 401 || status == 403) return "A beépített beszédleírás kulcsát a szolgáltatás nem fogadta el (HTTP $status). Próbáld újra később, vagy adj meg saját kulcsot a Beállításokban."
            if (status >= 500) return "A beépített beszédleírás szolgáltatása most hibát ad (HTTP $status). Próbáld újra egy kicsit később, vagy adj meg saját kulcsot a Beállításokban."
            if (timeout) return "A beépített beszédleírás nem válaszolt időben. Próbáld újra."
            if (status > 0) return "A beépített beszédleírás nem sikerült (HTTP $status): $detail"
            return "A beépített beszédleírás nem érhető el (hálózati hiba): $detail"
        }
        if (route.id == "groq") {
            if (status == 429 || (status > 0 && looksLikeQuota(status, body, detail))) {
                return "A beépített beszédleírás ingyenes tartalékának kerete is elfogyott (Groq: óránként 30 perc, naponta kb. 2 óra). Egy kis idő múlva újra működik, vagy a Beállítások → Beszédleírás részen megadott saját kulccsal azonnal."
            }
            if (status == 401 || status == 403) return "A beépített beszédleírás tartalék kulcsát a szolgáltatás nem fogadta el (Groq, HTTP $status). Próbáld újra később, vagy adj meg saját kulcsot a Beállításokban."
            if (status >= 500) return "A beépített beszédleírás tartaléka (Groq) most hibát ad (HTTP $status). Próbáld újra egy kicsit később, vagy adj meg saját kulcsot a Beállításokban."
            if (timeout) return "A beépített beszédleírás tartaléka (Groq) nem válaszolt időben. Próbáld újra."
            if (status > 0) return "A beépített beszédleírás tartaléka (Groq) nem sikerült (HTTP $status): $detail"
            return "A beépített beszédleírás tartaléka (Groq) nem érhető el (hálózati hiba): $detail"
        }
        if (timeout) return "A beszédleírás időtúllépés miatt megszakadt."
        if (status > 0) return "A beszédleírás nem sikerült (HTTP $status): $detail"
        return "A beszédleírás nem sikerült: $detail"
    }

    /* -------------------------------- HTTP --------------------------------- */
    private fun detailFrom(raw: String): String {
        val text = raw.orEmpty()
        runCatching {
            val j = Json.parseToJsonElement(text).jsonObject
            val e = j["error"]
            val d = when {
                e is kotlinx.serialization.json.JsonObject -> e["message"]?.jsonPrimitive?.contentOrNull
                e is kotlinx.serialization.json.JsonPrimitive -> e.contentOrNull
                else -> null
            }
            if (!d.isNullOrBlank()) return d.take(300)
        }
        return text.take(300)
    }

    private fun httpTranscribe(route: Route, file: File, lang: String, prompt: String): String {
        val client = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS).readTimeout(180, TimeUnit.SECONDS).writeTimeout(120, TimeUnit.SECONDS).build()
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", file.name, file.asRequestBody("application/octet-stream".toMediaType()))
            .addFormDataPart("model", route.model.ifBlank { DEFAULT_MODEL })
            .addFormDataPart("response_format", "json")
            .apply { if (lang.isNotBlank()) addFormDataPart("language", lang.trim().lowercase().take(8)) }
            .apply { if (prompt.isNotBlank()) addFormDataPart("prompt", prompt.trim().take(800)) }
            .build()
        val req = Request.Builder().url("${route.base.trimEnd('/')}/audio/transcriptions")
            .apply { if (route.key.isNotBlank()) header("Authorization", "Bearer ${route.key}") }
            .post(body).build()
        try {
            client.newCall(req).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (!r.isSuccessful) throw HttpFailure(r.code, text.take(2000), "http", detailFrom(text).ifBlank { "HTTP ${r.code}" })
                val j = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull()
                val out = j?.get("text")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                return out.ifEmpty { text.trim() }
            }
        } catch (e: HttpFailure) {
            throw e
        } catch (e: SocketTimeoutException) {
            throw HttpFailure(0, "", "timeout", "időtúllépés")
        } catch (e: InterruptedIOException) {
            throw HttpFailure(0, "", "timeout", "időtúllépés")
        } catch (e: IOException) {
            throw HttpFailure(0, "", "network", e.message ?: e.javaClass.simpleName)
        }
    }
}
