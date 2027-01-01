package hu.treeai.android
import hu.treeai.android.core.b64urlDecode
import hu.treeai.android.model.Attachment
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import hu.treeai.android.model.Settings
import hu.treeai.android.remote.RelayCrypto
import hu.treeai.android.sync.CloudChats
import hu.treeai.android.sync.CloudNotes
import hu.treeai.android.sync.CloudSettings
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
/** 1.0.7 – a laptopos chat- és beállítás-szinkron párjának öntesztje (JVM, hálózat nélkül). */
class CloudSyncTest {
    private val code = "szinkron-titkos-kód-038"
    private val vectorPlain = """{"v":2,"id":"conv_vec","title":"Vektor","updatedAt":1767000000000,"messages":[{"id":"m","role":"user","content":"Szia 🌳","createdAt":1767000000000}]}"""
    private val vectorCt = "AAECAwQFBgcICQoLZ63de3409omKzIBnDYhGnWKIYIDdsRn-ureN7jYxC9Vb7bxBIUiUHh3uKjV416ZBRz-CmuLzsN_l0Os_Qp4jjy75lZGq8UOi7oDH0IZhEFBKR3XT44xPncxr71WRm_6x-x_qDimaIwYLqAJFsDMdJwKqfIrDoWUwLEIwkYC1wqtpy_ZtSK31JvVtINf9jCxUHTW2APG8wMKKE2VICZDGjbj0A4Y_j7fV"
    @Test fun desktopVectorDecryptsAndEncryptsIdentically() {
        // A laptopon (chat-sync.js) készült borítékot a telefon ugyanazzal a kulccsal nyitja.
        assertEquals(vectorPlain, CloudChats.decrypt(code, vectorCt).toString())
        val iv = b64urlDecode("AAECAwQFBgcICQoL")
        val again = RelayCrypto.seal(vectorPlain, CloudChats.key(code), iv)
        assertEquals(vectorCt, again)
    }
    @Test fun sameRoomAndPathAsNotes() {
        assertEquals(CloudNotes.syncId(code), CloudChats.syncId(code))
        assertEquals(CloudSettings.syncId(code), CloudNotes.syncId(code))
        assertEquals("treeaiNotes/${CloudNotes.syncId(code)}/chats", CloudChats.path(code))
        assertEquals("treeaiNotes/${CloudNotes.syncId(code)}/settings", CloudSettings.path(code))
        // szóközök a kód körül nem számítanak
        assertEquals(CloudChats.path(code), CloudChats.path("  $code  "))
    }
    @Test fun payloadShapeMatchesDesktop() {
        val conv = Conversation(
            id = "c1", agentId = "bit", title = "Próba", createdAt = 1000, updatedAt = 2000, model = "openai|gpt-4o", titleAuto = true,
            messages = listOf(
                Message(id = "m1", role = "user", content = "Szia", createdAt = 1100, attachments = listOf(Attachment(name = "kép.png", kind = "image", size = 1234, mime = "image/png", path = "/helyi/útvonal.png"))),
                Message(id = "m2", role = "assistant", content = "Szia!", createdAt = 1200, model = "gpt-4o", tokensIn = 10, tokensOut = 5, costUsd = 0.0001),
                Message(id = "m3", role = "plan", content = "terv-lépés"),
                Message(id = "m4", role = "info", content = "infó")
            )
        )
        val p = CloudChats.payloadOf(conv)
        assertEquals(2L, p["v"]!!.jsonPrimitive.content.toLong())
        assertEquals("c1", p["id"]!!.jsonPrimitive.content)
        assertEquals("agent", p["ownerType"]!!.jsonPrimitive.content)
        assertEquals("bit", p["ownerId"]!!.jsonPrimitive.content)
        assertEquals("local", p["kind"]!!.jsonPrimitive.content)
        assertEquals(true, p["titleAuto"]!!.jsonPrimitive.content.toBoolean())
        // csak a user/assistant/system/tool üzenetek mennek át
        assertEquals(2, p["messages"]!!.let { (it as kotlinx.serialization.json.JsonArray).size })
        val first = (p["messages"] as kotlinx.serialization.json.JsonArray)[0].jsonObject
        assertEquals(1100L, first["createdAt"]!!.jsonPrimitive.content.toLong())
        val att = (first["attachments"] as kotlinx.serialization.json.JsonArray)[0].jsonObject
        assertEquals("kép.png", att["name"]!!.jsonPrimitive.content)
        assertEquals("image/png", att["type"]!!.jsonPrimitive.content)
        assertEquals("image", att["kind"]!!.jsonPrimitive.content)
        assertEquals(1234L, att["size"]!!.jsonPrimitive.content.toLong())
        // a helyi fájlútvonal és a data-tartalom soha nem megy fel
        assertFalse(p.toString().contains("/helyi/útvonal.png"))
    }
    @Test fun canonIgnoresKeyOrderAndNumberFormats() {
        val a = buildJsonObject { put("b", 1); put("a", "x"); put("d", 0.0) }
        val b = buildJsonObject { put("a", "x"); put("d", 0); put("b", 1.0) }
        assertEquals(CloudChats.canon(a), CloudChats.canon(b))
        assertEquals(CloudChats.hashOf(a), CloudChats.hashOf(b))
        val c = buildJsonObject { put("a", "x"); put("d", 0); put("b", 2) }
        assertTrue(CloudChats.hashOf(a) != CloudChats.hashOf(c))
    }
    @Test fun trimIsIdempotentAndKeepsNewest() {
        val msgs = (1..60).map { Message(id = "m$it", role = "user", content = "x".repeat(20_000), createdAt = it.toLong()) }
        val conv = Conversation(id = "c", agentId = "bit", title = "Nagy", createdAt = 1, updatedAt = 60, messages = msgs)
        val p = CloudChats.trimPayload(CloudChats.payloadOf(conv))
        assertTrue(p.toString().toByteArray().size <= CloudChats.MAX_CT_CHARS)
        assertEquals(true, p["truncated"]!!.jsonPrimitive.content.toBoolean())
        val out = p["messages"] as kotlinx.serialization.json.JsonArray
        assertTrue(out.isNotEmpty())
        assertTrue(out.size < 60)
        assertEquals("m60", out.last().jsonObject["id"]!!.jsonPrimitive.content)
        // újra alkalmazva ugyanazt adja (a két eszköz így össze tudja hasonlítani)
        assertEquals(CloudChats.hashOf(p), CloudChats.hashOf(CloudChats.trimPayload(p)))
        // ami belefér, az változatlan
        val small = CloudChats.payloadOf(Conversation(id = "s", agentId = "bit", updatedAt = 1, messages = listOf(Message(id = "a", role = "user", content = "ok", createdAt = 1))))
        assertEquals(small, CloudChats.trimPayload(small))
    }
    @Test fun payloadRoundTripKeepsConversation() {
        val conv = Conversation(
            id = "c2", agentId = "byte", title = "Kör", createdAt = 500, updatedAt = 900, model = "gemini|gemini-2.0-flash", pinned = true,
            branchedFrom = "c1", titleAuto = true, planMode = true,
            messages = listOf(
                Message(id = "u", role = "user", content = "Kérdés", createdAt = 600, attachments = listOf(Attachment(name = "a.txt", kind = "file", size = 12, mime = "text/plain"))),
                Message(id = "a", role = "assistant", content = "Válasz", createdAt = 700, model = "gemini-2.0-flash", tokensIn = 3, tokensOut = 4, costUsd = 0.5, error = "figyelmeztetés")
            )
        )
        val back = CloudChats.convFromPayload(CloudChats.payloadOf(conv), null)
        assertEquals(conv.id, back.id)
        assertEquals(conv.agentId, back.agentId)
        assertEquals(conv.title, back.title)
        assertEquals(conv.createdAt, back.createdAt)
        assertEquals(conv.updatedAt, back.updatedAt)
        assertEquals(conv.model, back.model)
        assertEquals(conv.pinned, back.pinned)
        assertEquals(conv.branchedFrom, back.branchedFrom)
        assertEquals(conv.titleAuto, back.titleAuto)
        assertEquals(2, back.messages.size)
        assertEquals(conv.messages[0].content, back.messages[0].content)
        assertEquals(600L, back.messages[0].createdAt)
        assertEquals("a.txt", back.messages[0].attachments[0].name)
        assertEquals(3, back.messages[1].tokensIn)
        assertEquals(0.5, back.messages[1].costUsd, 0.000001)
        assertEquals("figyelmeztetés", back.messages[1].error)
        // a helyi mezők (kosár, terv mód) megmaradnak a helyi példányról
        val base = conv.copy(planMode = false)
        assertEquals(false, CloudChats.convFromPayload(CloudChats.payloadOf(conv), base).planMode)
    }
    @Test fun lastWriterWinsRulesAreDeterministic() {
        assertEquals("remote", CloudChats.winner(100, 200, "desktop", false))
        assertEquals("local", CloudChats.winner(300, 200, "desktop", false))
        // azonos időnél a laptop nyer, androiddal szemben a telefon a sajátját küldi tovább (+1 ms)
        assertEquals("remote", CloudChats.winner(200, 200, "desktop", false))
        assertEquals("local", CloudChats.winner(200, 200, "android", false))
        // törlés nyer azonos időnél
        assertEquals("remote", CloudChats.winner(200, 200, "android", true))
    }
    @Test fun providersPayloadIsStableAndApplies() {
        val s = Settings(provider = "openai", preset = "openai", baseUrl = "https://api.openai.com/v1", model = "gpt-4o-mini", apiKey = "sk-régi", temperature = 0.7, topP = 1.0, maxTokens = 2048, imageModel = "gpt-image-1", priceIn = 1.0, priceOut = 2.0)
        val p = CloudSettings.buildProviders(s, mapOf("openai" to "sk-openai", "gemini" to "AIza-gemini"))
        assertEquals("1", p["v"]!!.jsonPrimitive.content)
        assertEquals("sk-régi", p["providerApiKey"]!!.jsonPrimitive.content)
        assertEquals("sk-openai", (p["providerKeys"] as JsonObject)["openai"]!!.jsonPrimitive.content)
        assertEquals("gpt-4o-mini", (p["provider"] as JsonObject)["model"]!!.jsonPrimitive.content)
        assertEquals("gpt-image-1", (p["provider"] as JsonObject)["imageModel"]!!.jsonPrimitive.content)
        // a telefon nem kezel külön kereső-beállítást: üresen küldi, a laptop értékét a base megőrzi
        assertEquals("", (p["webSearch"] as JsonObject)["provider"]!!.jsonPrimitive.content)
        assertEquals("brave", ((CloudSettings.buildProviders(s, emptyMap(), buildJsonObject { put("webSearch", buildJsonObject { put("provider", "brave"); put("baseUrl", "") }) })["webSearch"]) as JsonObject)["provider"]!!.jsonPrimitive.content)
        // ugyanabból az adatból mindig ugyanaz az ujjlenyomat (a laptop ezzel dönti el, változott-e valami)
        assertEquals(CloudSettings.sigOf(p), CloudSettings.sigOf(CloudSettings.buildProviders(s, mapOf("gemini" to "AIza-gemini", "openai" to "sk-openai"))))
        // ismeretlen (desktop-specifikus) mezők megmaradnak, így a kör-üzenet nem ping-pongol
        val base = buildJsonObject { put("v", 1); put("extra", "megmarad") }
        val withBase = CloudSettings.buildProviders(s, emptyMap(), base)
        assertEquals("megmarad", withBase["extra"]!!.jsonPrimitive.content)
        // a távoli értékek átvétele
        val remote = CloudSettings.buildProviders(
            Settings(provider = "gemini", preset = "gemini", baseUrl = "https://generativelanguage.googleapis.com", model = "gemini-2.0-flash", apiKey = "AIza-távoli", temperature = 0.3, topP = 0.9, maxTokens = 4096, imageModel = "imagen-3", priceIn = 0.5, priceOut = 1.5),
            mapOf("openai" to "sk-távoli")
        )
        val applied = CloudSettings.applyProviders(remote, s)
        assertEquals("gemini", applied.provider)
        assertEquals("gemini", applied.preset)
        assertEquals("gemini-2.0-flash", applied.model)
        assertEquals("AIza-távoli", applied.apiKey)
        assertEquals(0.3, applied.temperature, 0.000001)
        assertEquals(4096, applied.maxTokens)
        assertEquals("imagen-3", applied.imageModel)
        assertEquals(1.5, applied.priceOut, 0.000001)
        // a titkosítás ugyanazzal a kulccsal megy, mint a jegyzeteknél
        val sealed = RelayCrypto.seal(remote.toString(), CloudSettings.key(code), b64urlDecode("AAECAwQFBgcICQoL"))
        assertNotNull(sealed)
        assertEquals(remote.toString(), RelayCrypto.open(sealed, CloudSettings.key(code)))
    }
}
