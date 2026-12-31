package hu.treeai.android.llm

import hu.treeai.android.data.SecretStore
import hu.treeai.android.model.Settings

/**
 * TreeAI Android – szolgáltatói előbeállítások (1.0.5)
 * ----------------------------------------------------
 * Cherry Studio szintű, „csak írd be az API kulcsot” élmény: minden szolgáltatónak van
 * alapértelmezett végpontja, kész modelllistája és képmodell-listája. A chat szolgáltatót a
 * Beállításokban, a chatenkénti modellválasztóban („preset|modell”, pl.
 * „nvidia|meta/llama-3.3-70b-instruct”) és a képgenerálásnál (külön kép szolgáltató és
 * képmodell) is lehet váltani. A szolgáltatónkénti kulcsok a titkos tárolóban (SecretStore)
 * vannak, így váltáskor nem kell újra beírni őket.
 *
 * A „type” a hívási protokoll: openai (OpenAI-kompatibilis), anthropic (Claude Messages API),
 * gemini (Google Generative Language API).
 */
data class ProviderPreset(
    val id: String,
    val name: String,
    val type: String,
    val baseUrl: String,
    val keyUrl: String = "",
    val note: String = "",
    val models: List<String> = emptyList(),
    val imageModels: List<String> = emptyList()
)

data class ModelRef(val preset: String, val model: String)

data class ChatModelOption(val preset: String, val provider: String, val model: String, val ref: String, val label: String)

data class ImageModelOption(val preset: String, val provider: String, val model: String, val ref: String, val label: String)

/** Egy LLM-hívás célja: melyik szolgáltató, milyen protokollal, végponttal és kulccsal. */
data class LlmTarget(val preset: ProviderPreset, val model: String, val baseUrl: String, val apiKey: String) {
    val type: String get() = preset.type
}

/** Egy képgenerálás célja. */
data class ImageTarget(val preset: ProviderPreset, val model: String, val baseUrl: String, val apiKey: String) {
    val type: String get() = preset.type
    /** A képet Gemini generateContent hívással kell kérni (nem OpenAI-kompatibilis /images/generations). */
    val geminiStyle: Boolean get() = type == "gemini"
}

object Providers {
    const val OPENAI_BASE = "https://api.openai.com/v1"

    val presets: List<ProviderPreset> = listOf(
        ProviderPreset("openai", "OpenAI", "openai", OPENAI_BASE, "https://platform.openai.com/api-keys",
            "GPT modellek és képgenerálás (gpt-image-1, dall-e-3).",
            listOf("gpt-4.1-mini", "gpt-4.1", "gpt-4o", "gpt-4o-mini", "o4-mini", "gpt-5-mini"), listOf("gpt-image-1", "dall-e-3")),
        ProviderPreset("anthropic", "Anthropic (Claude)", "anthropic", "https://api.anthropic.com/v1", "https://console.anthropic.com/settings/keys",
            "Claude modellek a hivatalos Messages API-val.",
            listOf("claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5")),
        ProviderPreset("gemini", "Google Gemini", "gemini", "https://generativelanguage.googleapis.com/v1beta", "https://aistudio.google.com/apikey",
            "Gemini modellek és képgenerálás (gemini-2.5-flash-image, más néven Nano Banana).",
            listOf("gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash", "gemini-2.5-flash-lite"),
            listOf("gemini-2.5-flash-image", "gemini-2.0-flash-preview-image-generation")),
        ProviderPreset("deepseek", "DeepSeek", "openai", "https://api.deepseek.com/v1", "https://platform.deepseek.com/api_keys",
            "DeepSeek chat és reasoner modellek.", listOf("deepseek-chat", "deepseek-reasoner")),
        ProviderPreset("groq", "Groq", "openai", "https://api.groq.com/openai/v1", "https://console.groq.com/keys",
            "Nagyon gyors nyílt modellek (Llama, GPT-OSS, Qwen).",
            listOf("llama-3.3-70b-versatile", "llama-3.1-8b-instant", "openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3-32b")),
        ProviderPreset("openrouter", "OpenRouter", "openai", "https://openrouter.ai/api/v1", "https://openrouter.ai/keys",
            "Egy kulccsal több száz modell és képmodell (GPT, Claude, Gemini, FLUX…).",
            listOf("openai/gpt-4.1-mini", "anthropic/claude-sonnet-4.5", "google/gemini-2.5-flash", "deepseek/deepseek-chat", "meta-llama/llama-3.3-70b-instruct"),
            listOf("google/gemini-2.5-flash-image", "openai/gpt-image-1", "black-forest-labs/flux-1.1-pro", "black-forest-labs/flux-schnell")),
        ProviderPreset("mistral", "Mistral AI", "openai", "https://api.mistral.ai/v1", "https://console.mistral.ai/api-keys",
            "Mistral Large, Small, Codestral.", listOf("mistral-large-latest", "mistral-medium-latest", "mistral-small-latest", "codestral-latest")),
        ProviderPreset("xai", "xAI (Grok)", "openai", "https://api.x.ai/v1", "https://console.x.ai/",
            "Grok modellek és képmodell.", listOf("grok-4", "grok-3", "grok-3-mini"), listOf("grok-2-image")),
        ProviderPreset("nvidia", "NVIDIA NIM", "openai", "https://integrate.api.nvidia.com/v1", "https://build.nvidia.com/settings/api-keys",
            "NVIDIA NIM (OpenAI-kompatibilis): Llama, Nemotron, DeepSeek, Qwen, Mistral és FLUX / Stable Diffusion kép modellek.",
            listOf("meta/llama-3.3-70b-instruct", "nvidia/llama-3.1-nemotron-70b-instruct", "deepseek-ai/deepseek-r1", "qwen/qwen2.5-coder-32b-instruct", "mistralai/mistral-large-2-instruct", "google/gemma-3-27b-it"),
            listOf("black-forest-labs/flux.1-dev", "black-forest-labs/flux.1-schnell", "stabilityai/stable-diffusion-xl")),
        ProviderPreset("together", "Together AI", "openai", "https://api.together.xyz/v1", "https://api.together.ai/settings/api-keys",
            "Nyílt modellek és FLUX képmodellek.",
            listOf("meta-llama/Llama-3.3-70B-Instruct-Turbo", "deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct-Turbo", "mistralai/Mixtral-8x7B-Instruct-v0.1"),
            listOf("black-forest-labs/FLUX.1-schnell-Free", "black-forest-labs/FLUX.1-dev", "stabilityai/stable-diffusion-xl-base-1.0")),
        ProviderPreset("fireworks", "Fireworks AI", "openai", "https://api.fireworks.ai/inference/v1", "https://fireworks.ai/account/api-keys",
            "Nyílt modellek és FLUX képmodellek.",
            listOf("accounts/fireworks/models/llama-v3p3-70b-instruct", "accounts/fireworks/models/deepseek-v3", "accounts/fireworks/models/qwen2p5-coder-32b-instruct"),
            listOf("accounts/fireworks/models/flux-1-schnell", "accounts/fireworks/models/flux-1-dev", "accounts/fireworks/models/stable-diffusion-xl-1024-v1-0")),
        ProviderPreset("cerebras", "Cerebras", "openai", "https://api.cerebras.ai/v1", "https://cloud.cerebras.ai/",
            "Nagyon gyors következtetés (Llama, GPT-OSS, Qwen).", listOf("llama-3.3-70b", "gpt-oss-120b", "qwen-3-32b", "llama3.1-8b")),
        ProviderPreset("perplexity", "Perplexity", "openai", "https://api.perplexity.ai", "https://www.perplexity.ai/settings/api",
            "Sonar modellek beépített webkereséssel.", listOf("sonar", "sonar-pro", "sonar-reasoning", "sonar-reasoning-pro")),
        ProviderPreset("ollama", "Ollama (helyi)", "openai", "http://localhost:11434/v1", "",
            "Helyi modellek a saját gépen, kulcs nélkül (az Ollama futnia kell).", listOf("llama3.1", "qwen2.5", "mistral", "llava")),
        ProviderPreset("lmstudio", "LM Studio (helyi)", "openai", "http://localhost:1234/v1", "",
            "Helyi modellek LM Studio szerverrel, kulcs nélkül.", listOf("local-model")),
        ProviderPreset("custom", "Egyéni végpont (OpenAI-kompatibilis)", "openai", "", "",
            "Saját vagy nem listázott végpont: írd be a base URL-t és a modell nevét.")
    )

    val localTypes = setOf("ollama", "lmstudio")

    fun get(id: String): ProviderPreset? = presets.firstOrNull { it.id == id }
    fun byType(type: String): ProviderPreset? = presets.firstOrNull { it.type == type }

    /** „preset|modell” alakú hivatkozás felbontása. Ha nincs érvényes preset előtag, a modell egyszerű név. */
    fun parseModelRef(ref: String): ModelRef {
        val s = ref.trim()
        val i = s.indexOf('|')
        if (i > 0) {
            val preset = s.substring(0, i)
            if (get(preset) != null) return ModelRef(preset, s.substring(i + 1))
        }
        return ModelRef("", s)
    }

    fun modelRef(preset: String, model: String): String = if (preset.isNotEmpty()) "$preset|$model" else model

    /** A beállításból következtetett szolgáltató. A régi (1.0.4-es) beállításokat is értelmezi. */
    fun presetOf(settings: Settings): ProviderPreset {
        get(settings.preset)?.let { p ->
            // Régi beállítás: "openai" preset, de egyéni végponttal – ilyenkor az egyéni végpont marad.
            if (p.id == "openai" && settings.baseUrl.isNotBlank() && settings.baseUrl.trimEnd('/') != OPENAI_BASE) return get("custom")!!
            return p
        }
        if (settings.provider == "gemini") return get("gemini")!!
        return get("openai")!!
    }

    /** Régi beállítás átvezetése az új preset mezőre (a Db betöltéskor hívja). */
    fun normalize(settings: Settings): Settings {
        val p = presetOf(settings)
        val provider = if (p.type == "gemini") "gemini" else "openai"
        return if (settings.preset == p.id && settings.provider == provider) settings
        else settings.copy(preset = p.id, provider = provider)
    }

    /** Van-e értelme API kulcsot kérni (a helyi szolgáltatók nem kérnek). */
    fun needsKey(presetId: String): Boolean {
        val p = get(presetId) ?: return true
        return !localTypes.contains(p.type) && !localTypes.contains(p.id)
    }

    /**
     * A szolgáltatóhoz tartozó kulcs: előbb a titkos tárolóból (szolgáltatónkénti kulcs),
     * majd – ha az adott szolgáltató az aktuálisan beállított – a régi apiKey mezőből.
     */
    fun keyFor(settings: Settings, presetId: String): String {
        val k = SecretStore.providerKey(presetId)
        if (k.isNotBlank()) return k
        return if (presetId == presetOf(settings).id) settings.apiKey.trim() else ""
    }

    /** A chat-hívás célja a beállított (vagy „preset|modell” alakú) modellből. */
    fun resolveChat(settings: Settings, modelRef: String): LlmTarget {
        val r = parseModelRef(modelRef)
        val active = presetOf(settings)
        val p = if (r.preset.isNotEmpty()) get(r.preset) ?: active else active
        val model = r.model.ifBlank { p.models.firstOrNull() ?: settings.model.ifBlank { "gpt-4o-mini" } }
        val base = if (p.id == "custom") settings.baseUrl.trim().ifBlank { OPENAI_BASE } else p.baseUrl
        return LlmTarget(p, model, base.trimEnd('/'), keyFor(settings, p.id))
    }

    /**
     * A képgenerálás célja. A képmodell lehet „preset|modell” vagy egyszerű név; ha üres vagy nem
     * illik a kép szolgáltatóhoz, a szolgáltató első képmodellje lesz.
     */
    fun resolveImage(settings: Settings, modelArg: String): ImageTarget {
        val ref = modelArg.trim().ifBlank { settings.imageModel.trim() }
        val r = parseModelRef(ref)
        val active = presetOf(settings)
        val presetId = when {
            r.preset.isNotEmpty() -> r.preset
            settings.imagePreset.isNotBlank() -> settings.imagePreset
            else -> active.id
        }
        val p = get(presetId) ?: active
        var model = r.model
        if (model.isEmpty() || (p.imageModels.isNotEmpty() && !p.imageModels.contains(model) && (r.preset.isEmpty() || r.preset != p.id))) {
            model = p.imageModels.firstOrNull() ?: model.ifBlank { settings.imageModel.ifBlank { "gpt-image-1" } }
        }
        if (model.isEmpty()) model = p.imageModels.firstOrNull() ?: "gpt-image-1"
        val base = when {
            settings.imageBaseUrl.isNotBlank() -> settings.imageBaseUrl.trim()
            p.id == "custom" -> settings.baseUrl.trim().ifBlank { OPENAI_BASE }
            else -> p.baseUrl
        }
        return ImageTarget(p, model, base.trimEnd('/'), keyFor(settings, p.id))
    }

    fun imageModelsFor(presetId: String): List<String> = get(presetId)?.imageModels.orEmpty()

    fun allChatModels(): List<ChatModelOption> = presets.flatMap { p ->
        p.models.map { m -> ChatModelOption(p.id, p.name, m, modelRef(p.id, m), "${p.name} – $m") }
    }

    fun allImageModels(): List<ImageModelOption> = presets.flatMap { p ->
        p.imageModels.map { m -> ImageModelOption(p.id, p.name, m, modelRef(p.id, m), "${p.name} – $m") }
    }

    /** A modell rövid neve a felületre és az árazáshoz (a „preset|” előtag nélkül). */
    fun displayModel(ref: String): String = parseModelRef(ref).model.ifBlank { ref }

    /** „preset|modell” felbontása megjelenítéshez: (szolgáltató neve, modell). */
    fun describeModel(ref: String): Pair<String, String> {
        val r = parseModelRef(ref)
        val name = if (r.preset.isNotEmpty()) get(r.preset)?.name.orEmpty() else ""
        return name to r.model
    }

    /**
     * Megjeleníthető felirat egy modellhivatkozáshoz: „NVIDIA NIM – meta/llama-3.3-70b-instruct”.
     * Ha a hivatkozásban nincs „preset|” előtag, az aktív szolgáltatót használja a névhez.
     */
    fun labelFor(ref: String, settings: Settings): String {
        val r = parseModelRef(ref)
        val p = if (r.preset.isNotEmpty()) get(r.preset) else presetOf(settings)
        val m = r.model.ifBlank { p?.models?.firstOrNull().orEmpty() }
        val name = p?.name.orEmpty()
        return when {
            name.isNotBlank() && m.isNotBlank() -> "$name – $m"
            m.isNotBlank() -> m
            else -> ref
        }
    }

    /** Megvan-e a hívás kulcsa (helyi szolgáltatónál kulcs nélkül is rendben). */
    fun hasKey(settings: Settings, ref: String = ""): Boolean {
        val t = resolveChat(settings, ref)
        return !needsKey(t.preset.id) || t.apiKey.isNotBlank()
    }
}
