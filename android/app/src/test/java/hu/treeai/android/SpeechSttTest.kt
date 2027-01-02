package hu.treeai.android

import hu.treeai.android.data.SecretStore
import hu.treeai.android.llm.SpeechStt
import hu.treeai.android.model.Settings
import hu.treeai.android.sync.CloudSettings
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/** 1.0.24 – beépített beszédleírás (Cloudflare Workers AI + Groq tartalék) és a saját kulcs. */
class SpeechSttTest {
    private val base = Settings(provider = "openai", preset = "openai", baseUrl = "https://api.openai.com/v1", model = "gpt-4o-mini", apiKey = "sk-chat-kulcs")
    private val cf = SpeechStt.Builtin("cf-token-titok", "fiok-123")
    private val groq = "gsk-groq-titok"
    private var realCall: (SpeechStt.Route, File, String, String) -> String = SpeechStt.transcribeCall

    @Before fun save() {
        realCall = SpeechStt.transcribeCall
        SecretStore.remove(SpeechStt.SECRET_KEY)
    }

    @After fun restore() {
        SpeechStt.transcribeCall = realCall
        SecretStore.remove(SpeechStt.SECRET_KEY)
    }

    private fun audio(): File {
        val f = File.createTempFile("hang", ".webm")
        f.writeBytes(ByteArray(2048) { 7 })
        f.deleteOnExit()
        return f
    }

    @Test fun noKeysGivesClearError() {
        val st = SpeechStt.status(base, ownKey = "", builtin = null, groq = "", provider = null)
        assertFalse(st.ready)
        assertEquals("none", st.route)
        assertEquals("Nincs kulcs", st.routeLabel)
        assertEquals(SpeechStt.NO_KEY_ERROR, st.reason)
        val ex = runCatching { SpeechStt.transcribe(audio(), "", "", base, "", null, "", null) }.exceptionOrNull()
        assertNotNull(ex)
        assertEquals(SpeechStt.NO_KEY_ERROR, ex!!.message)
        assertTrue(ex.message!!.contains("saját kulcsot"))
    }

    @Test fun routesOrderAndModels() {
        val list = SpeechStt.routes(base, "sk-sajat", cf, groq, null)
        assertEquals(listOf("own", "builtin", "groq"), list.map { it.id })
        assertEquals("https://api.openai.com/v1", list[0].base)
        assertEquals("whisper-1", list[0].model)
        assertEquals("https://api.cloudflare.com/client/v4/accounts/fiok-123/ai/v1", list[1].base)
        assertEquals("@cf/openai/whisper-large-v3-turbo", list[1].model)
        assertEquals("cf-token-titok", list[1].key)
        assertEquals("https://api.groq.com/openai/v1", list[2].base)
        assertEquals("whisper-large-v3-turbo", list[2].model)
        assertEquals("gsk-groq-titok", list[2].key)
    }

    @Test fun ownKeyUsesCustomBaseAndModel() {
        val s = base.copy(speechBaseUrl = "https://api.groq.com/openai/v1/", speechModel = "whisper-large-v3-turbo")
        val list = SpeechStt.routes(s, "sk-sajat", cf, groq, null)
        assertEquals("https://api.groq.com/openai/v1", list[0].base)
        assertEquals("whisper-large-v3-turbo", list[0].model)
        // végpont nélkül az OpenAI az alap, modell nélkül a whisper-1
        val d = SpeechStt.routes(base, "sk-sajat", null, "", null)
        assertEquals("https://api.openai.com/v1", d[0].base)
        assertEquals("whisper-1", d[0].model)
    }

    @Test fun statusShowsRouteAndFlagsButNoKeyValue() {
        val st = SpeechStt.status(base, "sk-sajat-kulcs", cf, groq, null)
        assertTrue(st.ready)
        assertEquals("own", st.route)
        assertEquals("Saját kulcs", st.routeLabel)
        assertEquals(listOf("builtin", "groq"), st.fallbacks)
        assertTrue(st.own && st.builtin && st.groq && !st.provider)
        assertTrue(st.hasOwnKey)
        assertFalse("a státusz nem tartalmazhatja a kulcsot", st.toString().contains("sk-sajat-kulcs"))
        assertFalse("a státusz nem tartalmazhatja a beépített tokent", st.toString().contains("cf-token-titok"))
        assertFalse("a státusz nem tartalmazhatja a Groq kulcsot", st.toString().contains("gsk-groq-titok"))
        val b = SpeechStt.status(base, "", cf, groq, null)
        assertEquals("builtin", b.route)
        assertEquals("Beépített kulcs", b.routeLabel)
        assertEquals(listOf("groq"), b.fallbacks)
        assertFalse(b.hasOwnKey)
        val g = SpeechStt.status(base, "", null, groq, null)
        assertEquals("groq", g.route)
        assertEquals("Beépített kulcs (Groq)", g.routeLabel)
        assertTrue(g.fallbacks.isEmpty())
    }

    @Test fun ownFailsThenBuiltinSucceeds() {
        val calls = ArrayList<String>()
        SpeechStt.transcribeCall = { r, _, _, _ ->
            calls.add(r.id)
            if (r.id == "own") throw SpeechStt.HttpFailure(401, "{\"error\":{\"message\":\"Incorrect API key provided\"}}", "http", "Incorrect API key provided")
            "Szia, itt a szöveg."
        }
        val res = SpeechStt.transcribe(audio(), "hu", "", base, "sk-sajat", cf, groq, null)
        assertEquals(listOf("own", "builtin"), calls)
        assertEquals("builtin", res.route)
        assertEquals("Beépített kulcs", res.routeLabel)
        assertEquals("@cf/openai/whisper-large-v3-turbo", res.model)
        assertEquals("Szia, itt a szöveg.", res.text)
    }

    @Test fun ownKeyWinsWhenItWorks() {
        val calls = ArrayList<String>()
        SpeechStt.transcribeCall = { r, _, _, _ -> calls.add(r.id); "Saját átirat" }
        val res = SpeechStt.transcribe(audio(), "hu", "", base, "sk-sajat", cf, groq, null)
        assertEquals(listOf("own"), calls)
        assertEquals("own", res.route)
        assertEquals("Saját kulcs", res.routeLabel)
    }

    @Test fun cloudflareQuotaFallsBackToGroq() {
        val calls = ArrayList<String>()
        SpeechStt.transcribeCall = { r, _, _, _ ->
            calls.add(r.id)
            when (r.id) {
                "builtin" -> throw SpeechStt.HttpFailure(429, "{\"errors\":[{\"message\":\"Daily Neurons limit exceeded\"}]}", "http", "Daily Neurons limit exceeded")
                "groq" -> "Groq szöveg"
                else -> "x"
            }
        }
        val res = SpeechStt.transcribe(audio(), "", "", base, "", cf, groq, null)
        assertEquals(listOf("builtin", "groq"), calls)
        assertEquals("groq", res.route)
        assertEquals("Beépített kulcs (Groq)", res.routeLabel)
        assertEquals("whisper-large-v3-turbo", res.model)
        assertEquals("Groq szöveg", res.text)
    }

    @Test fun cloudflareServerErrorFallsBackToGroq() {
        SpeechStt.transcribeCall = { r, _, _, _ ->
            if (r.id == "builtin") throw SpeechStt.HttpFailure(500, "", "http", "HTTP 500") else "Groq tartalék"
        }
        val res = SpeechStt.transcribe(audio(), "", "", base, "", cf, groq, null)
        assertEquals("groq", res.route)
        assertEquals("Groq tartalék", res.text)
    }

    @Test fun bothBuiltinQuotasGivesCombinedMessage() {
        SpeechStt.transcribeCall = { _, _, _, _ -> throw SpeechStt.HttpFailure(429, "quota", "http", "rate limit exceeded") }
        val ex = runCatching { SpeechStt.transcribe(audio(), "", "", base, "", cf, groq, null) }.exceptionOrNull()
        assertNotNull(ex)
        val m = ex!!.message!!
        assertTrue(m, m.contains("elfogytak"))
        assertTrue(m, m.contains("Cloudflare Workers AI"))
        assertTrue(m, m.contains("Groq"))
        assertTrue(m, m.contains("saját kulccsal"))
    }

    @Test fun cloudflareQuotaAloneSaysTomorrowOrOwnKey() {
        SpeechStt.transcribeCall = { _, _, _, _ -> throw SpeechStt.HttpFailure(429, "Daily Neurons limit exceeded", "http", "Daily Neurons limit exceeded") }
        val ex = runCatching { SpeechStt.transcribe(audio(), "", "", base, "", cf, "", null) }.exceptionOrNull()
        assertNotNull(ex)
        val m = ex!!.message!!
        assertTrue(m, m.contains("Cloudflare Workers AI"))
        assertTrue(m, m.contains("Holnap újra működik"))
        assertTrue(m, m.contains("saját kulccsal azonnal"))
    }

    @Test fun cloudflareServerErrorAloneIsFriendly() {
        SpeechStt.transcribeCall = { _, _, _, _ -> throw SpeechStt.HttpFailure(503, "", "http", "HTTP 503") }
        val ex = runCatching { SpeechStt.transcribe(audio(), "", "", base, "", cf, "", null) }.exceptionOrNull()
        assertNotNull(ex)
        assertTrue(ex!!.message!!, ex.message!!.contains("hibát ad (HTTP 503)"))
        assertTrue(ex.message!!, ex.message!!.contains("beépített beszédleírás"))
    }

    @Test fun groqQuotaMessageMentionsHourlyAndDailyLimit() {
        SpeechStt.transcribeCall = { _, _, _, _ -> throw SpeechStt.HttpFailure(429, "rate limit", "http", "rate limit") }
        val ex = runCatching { SpeechStt.transcribe(audio(), "", "", base, "", null, groq, null) }.exceptionOrNull()
        assertNotNull(ex)
        val m = ex!!.message!!
        assertTrue(m, m.contains("tartalékának kerete is elfogyott"))
        assertTrue(m, m.contains("óránként 30 perc"))
    }

    @Test fun ownFailureThenQuotasGivesDetailedFallbackList() {
        SpeechStt.transcribeCall = { r, _, _, _ ->
            when (r.id) {
                "own" -> throw SpeechStt.HttpFailure(401, "", "http", "Hibás kulcs")
                "builtin" -> throw SpeechStt.HttpFailure(429, "quota", "http", "rate limit")
                else -> throw SpeechStt.HttpFailure(429, "quota", "http", "rate limit")
            }
        }
        val ex = runCatching { SpeechStt.transcribe(audio(), "", "", base, "sk-rossz", cf, groq, null) }.exceptionOrNull()
        assertNotNull(ex)
        val m = ex!!.message!!
        assertTrue(m, m.contains("HTTP 401"))
        assertTrue(m, m.contains("tartalék útvonalak sem működtek"))
        assertTrue(m, m.contains("Beépített kulcs (Groq)"))
    }

    @Test fun timeoutAndNetworkErrorsAreFriendly() {
        val r = SpeechStt.Route("own", "https://api.openai.com/v1", "sk-x", "whisper-1")
        assertEquals("A beszédleírás időtúllépés miatt megszakadt.", SpeechStt.friendlyError(r, SpeechStt.HttpFailure(0, "", "timeout", "időtúllépés")))
        assertTrue(SpeechStt.friendlyError(r, SpeechStt.HttpFailure(0, "", "network", "Unable to resolve host")).contains("nem sikerült: Unable to resolve host"))
        val b = SpeechStt.Route("builtin", "https://api.cloudflare.com/x", "t", SpeechStt.BUILTIN_MODEL)
        assertEquals("A beépített beszédleírás nem válaszolt időben. Próbáld újra.", SpeechStt.friendlyError(b, SpeechStt.HttpFailure(0, "", "timeout", "időtúllépés")))
        assertTrue(SpeechStt.friendlyError(b, SpeechStt.HttpFailure(403, "", "http", "forbidden")).contains("nem fogadta el"))
    }

    @Test fun providerRouteOnlyForOpenAiCompatibleWithKey() {
        val p = SpeechStt.providerTarget(base)
        assertNotNull(p)
        val list = SpeechStt.routes(base, "", null, "", p)
        assertEquals(listOf("provider"), list.map { it.id })
        assertEquals("sk-chat-kulcs", list[0].key)
        assertEquals("https://api.openai.com/v1", list[0].base)
        // a Gemini nem OpenAI-kompatibilis az /audio/transcriptions végponton
        assertNull(SpeechStt.providerTarget(base.copy(provider = "gemini", preset = "gemini", model = "gemini-2.5-flash", apiKey = "AIza-x")))
        // helyi végpont kulcs nélkül is jó
        val local = Settings(provider = "openai", preset = "custom", baseUrl = "http://127.0.0.1:11434/v1", model = "whisper-1", apiKey = "")
        val lp = SpeechStt.providerTarget(local)
        assertNotNull(lp)
        assertEquals("http://127.0.0.1:11434/v1", lp!!.baseUrl)
        // távoli végpont kulcs nélkül nem
        assertNull(SpeechStt.providerTarget(base.copy(apiKey = "")))
    }

    @Test fun baseNormalizationAndLocalDetection() {
        assertEquals("https://api.groq.com/openai/v1", SpeechStt.normalizeBase("  api.groq.com/openai/v1/ "))
        assertEquals("https://api.openai.com/v1", SpeechStt.normalizeBase("https://api.openai.com/v1/"))
        assertEquals("", SpeechStt.normalizeBase("   "))
        assertTrue(SpeechStt.isLocalBase("http://localhost:1234/v1"))
        assertTrue(SpeechStt.isLocalBase("http://127.0.0.1:8080/v1"))
        assertFalse(SpeechStt.isLocalBase("https://api.openai.com/v1"))
        assertEquals("https://api.openai.com/v1", SpeechStt.ownBase(base))
        assertEquals("https://api.groq.com/openai/v1", SpeechStt.ownBase(base.copy(speechBaseUrl = "https://api.groq.com/openai/v1/")))
        assertEquals("whisper-large-v3-turbo", SpeechStt.ownModel(base.copy(speechModel = "whisper-large-v3-turbo")))
        assertEquals("whisper-1", SpeechStt.ownModel(base.copy(speechModel = " ")))
    }

    @Test fun speechSettingsTravelInProvidersPayload() {
        val s = base.copy(speechBaseUrl = "https://api.groq.com/openai/v1", speechModel = "whisper-large-v3-turbo")
        val p = CloudSettings.buildProviders(s, emptyMap())
        assertEquals("https://api.groq.com/openai/v1", p["speechBaseUrl"]!!.jsonPrimitive.content)
        assertEquals("whisper-large-v3-turbo", p["speechModel"]!!.jsonPrimitive.content)
        assertTrue(p.containsKey("speechApiKey"))
        // a laptop által küldött beszédleírás-beállítások átvétele
        val remote = buildJsonObject {
            put("speechApiKey", "sk-tavoli-beszed")
            put("speechBaseUrl", "https://api.openai.com/v1")
            put("speechModel", "whisper-1")
        }
        val applied = CloudSettings.applyProviders(remote, base)
        assertEquals("https://api.openai.com/v1", applied.speechBaseUrl)
        assertEquals("whisper-1", applied.speechModel)
        assertEquals("sk-tavoli-beszed", SecretStore.get(SpeechStt.SECRET_KEY))
        // az üres kulcs nem törli a helyit, és a mostani kulcs bekerül a feltöltendő payloadba
        val applied2 = CloudSettings.applyProviders(buildJsonObject { put("speechApiKey", "") }, s)
        assertEquals("https://api.groq.com/openai/v1", applied2.speechBaseUrl)
        assertEquals("sk-tavoli-beszed", SecretStore.get(SpeechStt.SECRET_KEY))
        val p2 = CloudSettings.buildProviders(applied2, emptyMap())
        assertEquals("sk-tavoli-beszed", p2["speechApiKey"]!!.jsonPrimitive.content)
    }

    @Test fun builtinSourceReadsBuildConfigAndCanBeOverridden() {
        val savedB = SpeechStt.builtinSource
        val savedG = SpeechStt.groqSource
        try {
            // üres forrásnál nincs beépített útvonal (a CI-buildben a BuildConfig már tartalmazhatja a titkokat)
            SpeechStt.builtinSource = { null }
            SpeechStt.groqSource = { "" }
            assertNull(SpeechStt.builtinConfig())
            assertEquals("", SpeechStt.groqKey())
            // a beépített titkok forrása felülírható (a build a GitHub Secretekből tölti)
            SpeechStt.builtinSource = { cf }
            SpeechStt.groqSource = { "  $groq  " }
            assertEquals(cf, SpeechStt.builtinConfig())
            assertEquals("gsk-groq-titok", SpeechStt.groqKey())
            // hiányos beépített kulcs nem elég
            SpeechStt.builtinSource = { SpeechStt.Builtin("csak-token", " ") }
            assertNull(SpeechStt.builtinConfig())
            SpeechStt.builtinSource = { throw IllegalStateException("hiba") }
            assertNull(SpeechStt.builtinConfig())
        } finally {
            SpeechStt.builtinSource = savedB
            SpeechStt.groqSource = savedG
        }
    }

    @Test fun ownKeyIsStoredInSecretStore() {
        SpeechStt.setOwnKey("  sk-sajat-titok  ")
        assertEquals("sk-sajat-titok", SpeechStt.ownKey())
        assertTrue(SpeechStt.hasOwnKey())
        SpeechStt.setOwnKey("   ")
        assertEquals("", SpeechStt.ownKey())
        assertFalse(SpeechStt.hasOwnKey())
    }
}
