package hu.treeai.android

import hu.treeai.android.llm.Providers
import hu.treeai.android.model.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProvidersTest {
    private val def = Settings()

    @Test fun presetsCoverTheMajorProviders() {
        val ids = Providers.presets.map { it.id }
        for (id in listOf("openai", "anthropic", "gemini", "deepseek", "groq", "openrouter", "mistral", "xai", "nvidia", "together", "fireworks", "cerebras", "perplexity", "ollama", "lmstudio", "custom")) {
            assertTrue("hiányzó szolgáltató: $id", ids.contains(id))
        }
        assertEquals("a szolgáltatói azonosítók egyediek", ids.size, ids.distinct().size)
        assertTrue("legalább 16 szolgáltató", Providers.presets.size >= 16)
    }

    @Test fun everyPresetHasBaseUrlAndModels() {
        for (p in Providers.presets) {
            if (p.id != "custom") assertTrue("${p.id}: nincs base URL", p.baseUrl.startsWith("http"))
            if (p.id != "custom") assertTrue("${p.id}: nincs modell", p.models.isNotEmpty())
            assertTrue("${p.id}: nincs név", p.name.isNotBlank())
            assertTrue("${p.id}: ismeretlen protokoll", p.type in setOf("openai", "anthropic", "gemini"))
        }
    }

    @Test fun nvidiaNimPresetIsOpenAiCompatible() {
        val n = Providers.get("nvidia")
        assertNotNull(n)
        assertEquals("https://integrate.api.nvidia.com/v1", n!!.baseUrl)
        assertEquals("openai", n.type)
        assertTrue(n.models.any { it.contains("llama") })
        assertTrue(n.imageModels.any { it.contains("flux") })
        assertTrue(n.keyUrl.contains("build.nvidia.com"))
    }

    @Test fun parseModelRefSplitsKnownPreset() {
        val r = Providers.parseModelRef("nvidia|meta/llama-3.3-70b-instruct")
        assertEquals("nvidia", r.preset)
        assertEquals("meta/llama-3.3-70b-instruct", r.model)
        val plain = Providers.parseModelRef("gpt-4o")
        assertEquals("", plain.preset)
        assertEquals("gpt-4o", plain.model)
        // ismeretlen előtag: a teljes szöveg a modell neve
        val unknown = Providers.parseModelRef("ismeretlen|valami")
        assertEquals("", unknown.preset)
        assertEquals("ismeretlen|valami", unknown.model)
        assertEquals("gemini|gemini-2.5-flash", Providers.modelRef("gemini", "gemini-2.5-flash"))
        assertEquals("gpt-4o", Providers.modelRef("", "gpt-4o"))
    }

    @Test fun presetOfUnderstandsLegacySettings() {
        assertEquals("openai", Providers.presetOf(Settings()).id)
        assertEquals("openai", Providers.presetOf(Settings(preset = "openai", baseUrl = Providers.OPENAI_BASE)).id)
        // régi beállítás egyéni végponttal → egyéni szolgáltató marad
        assertEquals("custom", Providers.presetOf(Settings(preset = "openai", baseUrl = "https://sajat.example/v1")).id)
        // 1.0.4-es beállítás preset mező nélkül
        assertEquals("gemini", Providers.presetOf(Settings(preset = "", provider = "gemini", baseUrl = "")).id)
        assertEquals("openai", Providers.presetOf(Settings(preset = "", provider = "openai", baseUrl = "")).id)
    }

    @Test fun normalizeMigratesOldSettings() {
        val old = Settings(preset = "", provider = "openai", baseUrl = Providers.OPENAI_BASE)
        val n = Providers.normalize(old)
        assertEquals("openai", n.preset)
        assertEquals("openai", n.provider)
        val custom = Providers.normalize(Settings(preset = "openai", baseUrl = "https://sajat.example/v1"))
        assertEquals("custom", custom.preset)
        assertEquals("openai", custom.provider)
        val gem = Providers.normalize(Settings(preset = "", provider = "gemini", baseUrl = ""))
        assertEquals("gemini", gem.preset)
        assertEquals("gemini", gem.provider)
    }

    @Test fun resolveChatSwitchesProviderWithTheModelRef() {
        val openai = Providers.resolveChat(def, "")
        assertEquals("openai", openai.preset.id)
        assertEquals("gpt-4.1-mini", openai.model)
        assertEquals("https://api.openai.com/v1", openai.baseUrl)

        val nv = Providers.resolveChat(def, "nvidia|meta/llama-3.3-70b-instruct")
        assertEquals("nvidia", nv.preset.id)
        assertEquals("https://integrate.api.nvidia.com/v1", nv.baseUrl)
        assertEquals("meta/llama-3.3-70b-instruct", nv.model)
        assertEquals("openai", nv.type)

        val claude = Providers.resolveChat(def, "anthropic|claude-sonnet-4-5")
        assertEquals("anthropic", claude.type)
        assertEquals("https://api.anthropic.com/v1", claude.baseUrl)

        val gem = Providers.resolveChat(def, "gemini|gemini-2.5-flash")
        assertEquals("gemini", gem.type)
        assertEquals("https://generativelanguage.googleapis.com/v1beta", gem.baseUrl)

        val groq = Providers.resolveChat(def, "groq|")
        assertEquals("groq", groq.preset.id)
        assertEquals("llama-3.3-70b-versatile", groq.model) // üres modell → a szolgáltató első modellje
    }

    @Test fun customBaseUrlIsKeptForCustomPreset() {
        val s = Settings(preset = "custom", baseUrl = "https://sajat.example/v1/")
        val t = Providers.resolveChat(s, "custom|sajat-modell")
        assertEquals("https://sajat.example/v1", t.baseUrl)
        assertEquals("sajat-modell", t.model)
    }

    @Test fun resolveImagePicksProviderAndImageModel() {
        val img = Providers.resolveImage(def, "")
        assertEquals("openai", img.preset.id)
        assertEquals("gpt-image-1", img.model)
        assertFalse(img.geminiStyle)

        val nv = Providers.resolveImage(def.copy(imagePreset = "nvidia"), "")
        assertEquals("nvidia", nv.preset.id)
        assertEquals("https://integrate.api.nvidia.com/v1", nv.baseUrl)
        assertEquals("black-forest-labs/flux.1-dev", nv.model)
        assertFalse(nv.geminiStyle)

        val gem = Providers.resolveImage(def, "gemini|gemini-2.5-flash-image")
        assertEquals("gemini", gem.preset.id)
        assertEquals("gemini-2.5-flash-image", gem.model)
        assertTrue(gem.geminiStyle)

        // a képvégpont felülírása (pl. helyi képkiszolgáló)
        val local = Providers.resolveImage(def.copy(imageBaseUrl = "http://127.0.0.1:8765/v1/"), "")
        assertEquals("http://127.0.0.1:8765/v1", local.baseUrl)
    }

    @Test fun imageModelsAreListedPerProvider() {
        assertTrue(Providers.imageModelsFor("openai").containsAll(listOf("gpt-image-1", "dall-e-3")))
        assertTrue(Providers.imageModelsFor("gemini").contains("gemini-2.5-flash-image"))
        assertTrue(Providers.imageModelsFor("nvidia").any { it.contains("flux") })
        assertTrue(Providers.imageModelsFor("together").any { it.contains("FLUX") })
        assertTrue(Providers.imageModelsFor("fireworks").any { it.contains("flux") })
        assertTrue(Providers.imageModelsFor("openrouter").any { it.contains("flux") })
        assertTrue(Providers.imageModelsFor("anthropic").isEmpty())
        assertTrue(Providers.allImageModels().size >= 10)
        assertTrue(Providers.allChatModels().size >= 40)
        for (o in Providers.allImageModels()) assertTrue(o.ref.startsWith(o.preset + "|"))
    }

    @Test fun needsKeyIsFalseForLocalProviders() {
        assertFalse(Providers.needsKey("ollama"))
        assertFalse(Providers.needsKey("lmstudio"))
        assertTrue(Providers.needsKey("openai"))
        assertTrue(Providers.needsKey("nvidia"))
        assertTrue(Providers.needsKey("custom"))
        assertTrue(Providers.needsKey("nincs-ilyen"))
    }

    @Test fun hasKeyUsesLegacyApiKeyForTheActiveProvider() {
        assertFalse(Providers.hasKey(def))
        assertFalse(Providers.hasKey(def, "nvidia|meta/llama-3.3-70b-instruct"))
        // a helyi szolgáltató kulcs nélkül is használható
        assertTrue(Providers.hasKey(def.copy(preset = "ollama", baseUrl = "http://localhost:11434/v1"), "ollama|llama3.1"))
        // a régi apiKey mező az aktív szolgáltatóhoz tartozik
        assertTrue(Providers.hasKey(def.copy(apiKey = "sk-test"), "openai|gpt-4o-mini"))
        assertFalse(Providers.hasKey(def.copy(apiKey = "sk-test"), "nvidia|meta/llama-3.3-70b-instruct"))
    }

    @Test fun labelsAndDescriptions() {
        assertEquals("NVIDIA NIM – meta/llama-3.3-70b-instruct", Providers.labelFor("nvidia|meta/llama-3.3-70b-instruct", def))
        assertEquals("OpenAI – gpt-4.1-mini", Providers.labelFor("", def))
        assertEquals("meta/llama-3.3-70b-instruct", Providers.displayModel("nvidia|meta/llama-3.3-70b-instruct"))
        assertEquals("gpt-4o", Providers.displayModel("gpt-4o"))
        val (name, model) = Providers.describeModel("gemini|gemini-2.5-pro")
        assertEquals("Google Gemini", name)
        assertEquals("gemini-2.5-pro", model)
        val (plainName, plainModel) = Providers.describeModel("sajat-modell")
        assertEquals("", plainName)
        assertEquals("sajat-modell", plainModel)
    }
}
