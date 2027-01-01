package hu.treeai.android.pricing

/**
 * TreeAI – modell-ártábla és költségbecslés (Android 1.0.1).
 *
 * A laptopos pricing.js táblájának megfelelője: USD / 1 millió token. A beállításokban megadott
 * egyéni ár (priceIn / priceOut) felülírja a táblát. Ha a modell nincs a táblában és egyéni ár sincs,
 * a költség 0 (a felület ilyenkor „–”-t mutat).
 */
object Pricing {
    data class Price(val inPerM: Double, val outPerM: Double)

    /** Sorrend számít: a konkrétabb (rövidített) modellnév előbb szerepel. */
    val TABLE: List<Pair<String, Price>> = listOf(
        "gpt-5-mini" to Price(0.25, 2.00),
        "gpt-5-nano" to Price(0.05, 0.40),
        "gpt-5" to Price(1.25, 10.00),
        "gpt-4.1-mini" to Price(0.40, 1.60),
        "gpt-4.1-nano" to Price(0.10, 0.40),
        "gpt-4.1" to Price(2.00, 8.00),
        "gpt-4o-mini" to Price(0.15, 0.60),
        "gpt-4o" to Price(2.50, 10.00),
        "o4-mini" to Price(1.10, 4.40),
        "o3-mini" to Price(1.10, 4.40),
        "o3" to Price(2.00, 8.00),
        "claude-haiku-4-5" to Price(1.00, 5.00),
        "claude-sonnet-4" to Price(3.00, 15.00),
        "claude-opus-4" to Price(15.00, 75.00),
        "claude-3-5-haiku" to Price(0.80, 4.00),
        "claude-3-5-sonnet" to Price(3.00, 15.00),
        "gemini-2.5-pro" to Price(1.25, 10.00),
        "gemini-2.5-flash-lite" to Price(0.10, 0.40),
        "gemini-2.5-flash" to Price(0.30, 2.50),
        "gemini-2.0-flash-lite" to Price(0.075, 0.30),
        "gemini-2.0-flash" to Price(0.10, 0.40),
        "deepseek-reasoner" to Price(0.55, 2.19),
        "deepseek-chat" to Price(0.27, 1.10),
        "grok-4" to Price(3.00, 15.00),
        "grok-3-mini" to Price(0.30, 0.50),
        "grok-3" to Price(3.00, 15.00),
        "mistral-large" to Price(2.00, 6.00),
        "mistral-small" to Price(0.20, 0.60),
        "llama-3.3-70b" to Price(0.59, 0.79),
        "llama-3.1-8b" to Price(0.05, 0.08)
    )

    fun normalize(model: String): String {
        val m = model.trim().lowercase()
        val base = if (m.contains('/')) m.substringAfterLast('/') else m
        return base.trim()
    }

    fun lookup(model: String): Price? {
        val m = normalize(model)
        if (m.isEmpty()) return null
        for ((name, p) in TABLE) {
            if (m == name || m.startsWith("$name-") || m.startsWith("$name.") || m.startsWith("$name:") || m.contains("-$name") || m.endsWith("-$name")) return p
        }
        // lazább egyezés: a név eleje (pl. dátumozott változatok: gpt-4o-mini-2024-07-18)
        for ((name, p) in TABLE) if (m.startsWith(name)) return p
        return null
    }

    /** Költség USD-ben. Az egyéni ár (ha > 0) felülírja a táblát. */
    fun cost(model: String, tokensIn: Int, tokensOut: Int, customIn: Double = 0.0, customOut: Double = 0.0): Double {
        val base = lookup(model)
        val inRate = if (customIn > 0.0) customIn else base?.inPerM ?: 0.0
        val outRate = if (customOut > 0.0) customOut else base?.outPerM ?: 0.0
        return tokensIn / 1_000_000.0 * inRate + tokensOut / 1_000_000.0 * outRate
    }

    /** Emberi formázás: pl. „$0.0123”. */
    fun fmtUsd(v: Double): String {
        if (v <= 0.0) return "\$0.0000"
        return if (v < 0.01) String.format(java.util.Locale.US, "\$%.5f", v) else String.format(java.util.Locale.US, "\$%.4f", v)
    }
}
