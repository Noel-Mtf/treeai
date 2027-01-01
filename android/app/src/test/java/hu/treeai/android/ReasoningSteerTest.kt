package hu.treeai.android

import hu.treeai.android.agent.Steer
import hu.treeai.android.llm.Llm
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Message
import hu.treeai.android.sync.CloudChats
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 1.0.8 – a chatenkénti gondolkodási szint és a közbeszólás (steering) öntesztje (JVM, hálózat nélkül). */
class ReasoningSteerTest {

    /* ------------------------------ gondolkodási szint ------------------------------ */

    @Test fun levelsAreNormalized() {
        assertEquals("", Llm.normReasoning(null))
        assertEquals("", Llm.normReasoning(""))
        assertEquals("", Llm.normReasoning("alap"))
        assertEquals("off", Llm.normReasoning(" OFF "))
        assertEquals("low", Llm.normReasoning("Low"))
        assertEquals("medium", Llm.normReasoning("medium"))
        assertEquals("high", Llm.normReasoning("HIGH"))
        assertEquals("", Llm.normReasoning("valami-egyéb"))
        assertEquals(listOf("off", "low", "medium", "high"), Llm.REASONING_LEVELS)
    }

    @Test fun whichModelsSupportReasoning() {
        // OpenAI / OpenAI-kompatibilis
        assertTrue(Llm.supportsReasoning("openai", "o3-mini"))
        assertTrue(Llm.supportsReasoning("openai", "gpt-5"))
        assertTrue(Llm.supportsReasoning("nvidia", "deepseek-ai/deepseek-r1"))
        assertTrue(Llm.supportsReasoning("openrouter", "qwen/qwen3-235b"))
        assertFalse(Llm.supportsReasoning("openai", "gpt-4o"))
        assertFalse(Llm.supportsReasoning("openai", "gpt-4o-mini"))
        // Anthropic
        assertTrue(Llm.supportsReasoning("anthropic", "claude-sonnet-4-20250514"))
        assertTrue(Llm.supportsReasoning("anthropic", "claude-3-7-sonnet-latest"))
        assertFalse(Llm.supportsReasoning("anthropic", "claude-3-5-sonnet-20241022"))
        assertFalse(Llm.supportsReasoning("anthropic", "claude-3-haiku-20240307"))
        // Gemini
        assertTrue(Llm.supportsReasoning("gemini", "gemini-2.5-flash"))
        assertTrue(Llm.supportsReasoning("gemini", "gemini-2.5-pro"))
        assertFalse(Llm.supportsReasoning("gemini", "gemini-2.0-flash"))
        assertFalse(Llm.supportsReasoning("openai", ""))
    }

    @Test fun openAiSpecUsesReasoningEffort() {
        val hi = Llm.reasoningSpec("openai", "gpt-5", "high")
        assertNotNull(hi)
        assertEquals("high", hi!!.effort)
        assertEquals(0, hi.thinkingBudget)
        assertEquals("low", Llm.reasoningSpec("openai", "o4-mini", "low")!!.effort)
        // „Ki” = nincs effort paraméter
        assertNull(Llm.reasoningSpec("openai", "gpt-5", "off"))
        // Alap = a modell dönti el
        assertNull(Llm.reasoningSpec("openai", "gpt-5", ""))
        // Nem támogató modellnél a szintet egyszerűen kihagyjuk (nem hiba)
        assertNull(Llm.reasoningSpec("openai", "gpt-4o", "high"))
    }

    @Test fun anthropicSpecUsesThinkingBudget() {
        val low = Llm.reasoningSpec("anthropic", "claude-sonnet-4-20250514", "low")!!
        assertEquals(1024, low.thinkingBudget)
        assertEquals(1024 + 4096, low.maxTokens)
        val med = Llm.reasoningSpec("anthropic", "claude-sonnet-4-20250514", "medium")!!
        assertEquals(4096, med.thinkingBudget)
        val hi = Llm.reasoningSpec("anthropic", "claude-opus-4-20250514", "high")!!
        assertEquals(16000, hi.thinkingBudget)
        // a max_tokens mindig nagyobb a gondolkodási keretnél
        assertTrue(hi.maxTokens > hi.thinkingBudget)
        // a beállított max tokens nagyobb értékét megtartjuk
        assertEquals(64000, Llm.reasoningSpec("anthropic", "claude-sonnet-4-20250514", "low", 64000)!!.maxTokens)
        assertNull(Llm.reasoningSpec("anthropic", "claude-sonnet-4-20250514", "off"))
        assertNull(Llm.reasoningSpec("anthropic", "claude-3-5-sonnet-20241022", "high"))
    }

    @Test fun geminiSpecUsesThinkingConfig() {
        val off = Llm.reasoningSpec("gemini", "gemini-2.5-flash", "off")!!
        assertEquals(0, off.thinkingBudget)
        assertFalse(off.includeThoughts)
        // a 2.5-pro nem tud teljesen kikapcsolni: 128 a legkisebb keret
        assertEquals(128, Llm.reasoningSpec("gemini", "gemini-2.5-pro", "off")!!.thinkingBudget)
        val low = Llm.reasoningSpec("gemini", "gemini-2.5-flash", "low")!!
        assertEquals(1024, low.thinkingBudget); assertTrue(low.includeThoughts)
        assertEquals(8192, Llm.reasoningSpec("gemini", "gemini-2.5-flash", "medium")!!.thinkingBudget)
        assertEquals(24576, Llm.reasoningSpec("gemini", "gemini-2.5-pro", "high")!!.thinkingBudget)
        assertNull(Llm.reasoningSpec("gemini", "gemini-2.5-flash", ""))
        assertNull(Llm.reasoningSpec("gemini", "gemini-2.0-flash", "high"))
    }

    /* ------------------------------- közbeszólás -------------------------------- */

    @Test fun steerKeepsOrderAndDrainsOnce() {
        val chat = "chat-steer-1"
        Steer.clear(chat)
        assertFalse(Steer.has(chat))
        assertEquals(0, Steer.size(chat))
        Steer.enqueue(chat, "Szia, megnéznéd az aktuális időjárást?")
        Steer.enqueue(chat, "Ja, a holnapit nézd, holnap Bécsben leszek.")
        Steer.enqueue(chat, "És a hőmérsékletet is írd.", listOf("data:image/png;base64,AAAA"))
        assertTrue(Steer.has(chat))
        assertEquals(3, Steer.size(chat))
        val items = Steer.drain(chat)
        assertEquals(listOf(
            "Szia, megnéznéd az aktuális időjárást?",
            "Ja, a holnapit nézd, holnap Bécsben leszek.",
            "És a hőmérsékletet is írd."
        ), items.map { it.text })
        assertEquals(listOf("data:image/png;base64,AAAA"), items[2].images)
        assertTrue(items[0].images.isEmpty())
        // a második kivétel már üres
        assertFalse(Steer.has(chat))
        assertTrue(Steer.drain(chat).isEmpty())
        // a beszélgetések elkülönülnek
        Steer.enqueue("chat-a", "egy"); Steer.enqueue("chat-b", "kettő")
        assertEquals(listOf("egy"), Steer.drain("chat-a").map { it.text })
        assertEquals(listOf("kettő"), Steer.drain("chat-b").map { it.text })
    }

    @Test fun steerInterruptedFlagAndClear() {
        val chat = "chat-steer-2"
        Steer.clear(chat)
        assertFalse(Steer.takeInterrupted(chat))
        Steer.markInterrupted(chat)
        assertTrue(Steer.takeInterrupted(chat))
        // egyszeri: a második lekérés már hamis
        assertFalse(Steer.takeInterrupted(chat))
        // a Leállítás (stop) mindent töröl: a várakozó üzenet és a jelző is
        Steer.enqueue(chat, "várakozó")
        Steer.markInterrupted(chat)
        Steer.clear(chat)
        assertFalse(Steer.has(chat))
        assertFalse(Steer.takeInterrupted(chat))
    }

    /* --------------------------- szinkron: reasoning --------------------------- */

    @Test fun reasoningTravelsInChatSyncPayload() {
        val code = "szinkron-titkos-kód-038"
        val conv = Conversation(
            id = "c-reason", agentId = "bit", title = "Gondolkodás", createdAt = 1000, updatedAt = 2000,
            model = "openai|o3-mini", reasoning = "high",
            messages = listOf(
                Message(id = "m1", role = "user", content = "Mennyi 17% a 12 400-ból?", createdAt = 1100),
                Message(id = "m2", role = "assistant", content = "2108 Ft.", createdAt = 1200, model = "o3-mini", reasoning = "A 12 400 17%-a: 12400 × 0,17 = 2108.")
            )
        )
        val payload = CloudChats.payloadOf(conv)
        assertEquals("high", payload["reasoning"]!!.jsonPrimitive.content)
        val msgs = payload["messages"] as JsonArray
        assertEquals("A 12 400 17%-a: 12400 × 0,17 = 2108.", msgs[1].jsonObject["reasoning"]!!.jsonPrimitive.content)
        assertNull(msgs[0].jsonObject["reasoning"])
        // titkosított borítékkal oda-vissza
        val back = CloudChats.convFromPayload(CloudChats.decrypt(code, CloudChats.encrypt(code, payload)), null)
        assertEquals("high", back.reasoning)
        assertEquals("A 12 400 17%-a: 12400 × 0,17 = 2108.", back.messages[1].reasoning)
        assertEquals("", back.messages[0].reasoning)
        // alap szintnél ("" = a modell dönti el) nem terheli a payloadot
        val plain = CloudChats.payloadOf(conv.copy(reasoning = "", messages = listOf(Message(id = "x", role = "user", content = "Szia", createdAt = 1))))
        assertNull(plain["reasoning"])
        assertNull((plain["messages"] as JsonArray)[0].jsonObject["reasoning"])
        // ismeretlen érték nem kerül át változatlanul a másik eszközre? – a payload a nyers értéket viszi, a motor normalizál
        val raw = CloudChats.convFromPayload(CloudChats.decrypt(code, CloudChats.encrypt(code, CloudChats.payloadOf(conv.copy(reasoning = "medium")))), null)
        assertEquals("medium", Llm.normReasoning(raw.reasoning))
    }
}
