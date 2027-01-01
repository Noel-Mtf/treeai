package hu.treeai.android.apps

import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.core.sha256
import hu.treeai.android.pages.Pages
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.FirestoreClient
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.text.Normalizer
import java.util.Locale

/**
 * TreeAI Android – TreeApps (app-stúdió), 0.4.6 / 1.0.15.
 *
 * A laptopos `src/main/apps-templates.js` és `apps-preview.html` Androidra átültetett párja:
 * a telefon ugyanabból a 6 sablonból és 10 ötletből dolgozik, ugyanazt a specifikációt
 * normalizálja, és ugyanazzal a HTML5 motorral (assets/apps-preview.html) jeleníti meg az appot –
 * így a telefonon készült app a laptopon is ugyanúgy néz ki, és a közzétett TreeApp
 * (kind = "app" a treeaiPages gyűjteményben) a https://treeai-app.web.app/pages/<id> címen él.
 *
 * Natív Android APK / Windows .exe / iOS build a laptopon készül (build_app) – a telefon a webes
 * változatot építi meg, azonnal használhatóan és közzétehetően.
 */
@Serializable
data class AppScreen(
    val id: String = "",
    val title: String = "",
    val icon: String = "",
    val kind: String = "info",
    val unit: String = "",
    val step: Int = 1,
    val start: Int = 0,
    val items: List<String> = emptyList(),
    val placeholder: String = "",
    val text: String = "",
    val note: String = ""
)

@Serializable
data class AppSpec(
    val name: String = "Saját app",
    val tagline: String = "",
    val emoji: String = "📱",
    val accent: String = "#2563eb",
    val screens: List<AppScreen> = emptyList(),
    val platforms: List<String> = listOf("android", "windows", "ios")
)

@Serializable
data class AppTemplate(
    val id: String,
    val emoji: String,
    val title: String,
    val desc: String,
    val spec: AppSpec
)

/** Egy közzétett TreeApp (a treeaiPages gyűjteményből, kind = "app"). */
data class TreeApp(
    val id: String,
    val appId: String,
    val name: String,
    val description: String,
    val emoji: String,
    val accent: String,
    val screens: Int,
    val version: Int,
    val updatedAt: Long,
    val publishedAt: Long,
    val size: Long,
    val owner: String,
    val uid: String,
    val mine: Boolean,
    val url: String
)

/** Egy ötlet a stúdióban: emoji, cím, a chatbe tehető prompt. */
data class AppIdea(val emoji: String, val title: String, val prompt: String)

object Apps {
    const val KIND = "app"
    val ACCENTS = listOf("#2563eb", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#0891b2", "#ca8a04", "#dc2626")
    val SCREEN_KINDS = listOf("counter", "checklist", "notes", "timer", "info")

    val IDEAS: List<AppIdea> = listOf(
        AppIdea("💧", "Szokáskövető", "Készíts egy szokáskövető appot: vízivás számláló (+250 ml gombokkal), napi lépésszám és egy heti teendőlista."),
        AppIdea("🛒", "Bevásárlólista", "Készíts egy bevásárlólista appot pipálható tételekkel és egy jegyzettel a heti menühöz."),
        AppIdea("📚", "Tanulókártyák", "Készíts egy tanulókártya appot: kártyalista pipával és jegyzet a magyarázatokhoz."),
        AppIdea("🏋️", "Edzésnapló", "Készíts egy edzésnapló appot: ismétlésszámláló, gyakorlat-lista és jegyzet az edzésekről."),
        AppIdea("🍅", "Pomodoro időzítő", "Készíts egy pomodoro időzítő appot: időzítő és feladatlista."),
        AppIdea("💰", "Kiadásnapló", "Készíts egy kiadáskövető appot: összeg-számláló és jegyzet, hova ment a pénz."),
        AppIdea("📖", "Olvasónapló", "Készíts egy olvasónapló appot: elolvasott könyvek listája és jegyzet a kedvenc idézetekkel."),
        AppIdea("🌱", "Növénygondozó", "Készíts egy növénygondozó appot: öntözési lista és jegyzet a növényekről."),
        AppIdea("🎯", "Célkövető", "Készíts egy célkövető appot: számláló a haladáshoz és teendőlista."),
        AppIdea("🎵", "Zenei napló", "Készíts egy zenei napló appot: hallgatott albumok listája és jegyzet.")
    )

    val TEMPLATES: List<AppTemplate> = listOf(
        AppTemplate(
            id = "szokas", emoji = "💧", title = "Szokáskövető", desc = "Vízivás + lépések + heti lista",
            spec = AppSpec(
                name = "Szokáskövető", tagline = "Napi szokások egy helyen", emoji = "💧", accent = "#0891b2",
                screens = listOf(
                    AppScreen(id = "water", title = "Vízivás", icon = "💧", kind = "counter", unit = "ml", step = 250, start = 0),
                    AppScreen(id = "steps", title = "Lépések", icon = "👟", kind = "counter", unit = "lépés", step = 500, start = 0),
                    AppScreen(
                        id = "week", title = "Heti terv", icon = "✅", kind = "checklist",
                        items = listOf("Hétfő: 20 perc séta", "Kedd: nyújtás", "Szerda: edzés", "Csütörtök: korai alvás", "Péntek: vízivás 2 l", "Hétvége: pihenés")
                    )
                )
            )
        ),
        AppTemplate(
            id = "bevasarlolista", emoji = "🛒", title = "Bevásárlólista", desc = "Pipálható lista + menü-jegyzet",
            spec = AppSpec(
                name = "Bevásárlólista", tagline = "Ami kell, az bekerül", emoji = "🛒", accent = "#16a34a",
                screens = listOf(
                    AppScreen(
                        id = "list", title = "Bevásárlás", icon = "🛒", kind = "checklist",
                        items = listOf("Kenyér", "Tej", "Tojás", "Sajt", "Alma", "Paradicsom", "Tészta", "Olívaolaj")
                    ),
                    AppScreen(id = "menu", title = "Heti menü", icon = "📝", kind = "notes", placeholder = "Mit főzünk a héten?")
                )
            )
        ),
        AppTemplate(
            id = "jegyzet", emoji = "📝", title = "Jegyzetfüzet", desc = "Két jegyzetoldal + teendők",
            spec = AppSpec(
                name = "Jegyzetfüzet", tagline = "Gyors jegyzetek", emoji = "📝", accent = "#7c3aed",
                screens = listOf(
                    AppScreen(id = "note1", title = "Jegyzet", icon = "📝", kind = "notes", placeholder = "Írd ide a jegyzetedet…"),
                    AppScreen(id = "todo", title = "Teendők", icon = "✅", kind = "checklist", items = listOf("Első teendő", "Második teendő", "Harmadik teendő"))
                )
            )
        ),
        AppTemplate(
            id = "edzes", emoji = "🏋️", title = "Edzésnapló", desc = "Ismétlésszámláló + gyakorlatok + jegyzet",
            spec = AppSpec(
                name = "Edzésnapló", tagline = "Minden ismétlés számít", emoji = "🏋️", accent = "#ea580c",
                screens = listOf(
                    AppScreen(id = "reps", title = "Ismétlések", icon = "🔢", kind = "counter", unit = "ismétlés", step = 1, start = 0),
                    AppScreen(
                        id = "ex", title = "Gyakorlatok", icon = "✅", kind = "checklist",
                        items = listOf("Fekvőtámasz", "Guggolás", "Plank", "Kitörés", "Hason fekvés", "Nyújtás")
                    ),
                    AppScreen(id = "log", title = "Napló", icon = "📝", kind = "notes", placeholder = "Hogy ment az edzés?")
                )
            )
        ),
        AppTemplate(
            id = "tanulokartya", emoji = "📚", title = "Tanulókártyák", desc = "Kártyalista + magyarázat",
            spec = AppSpec(
                name = "Tanulókártyák", tagline = "Ismétlés három perc alatt", emoji = "📚", accent = "#2563eb",
                screens = listOf(
                    AppScreen(
                        id = "cards", title = "Kártyák", icon = "🃏", kind = "checklist",
                        items = listOf("Fővárosok", "Szorzótábla", "Angol szavak", "Fontos dátumok", "Képletek")
                    ),
                    AppScreen(id = "expl", title = "Magyarázat", icon = "📝", kind = "notes", placeholder = "Írd ide a magyarázatot…")
                )
            )
        ),
        AppTemplate(
            id = "pomodoro", emoji = "🍅", title = "Pomodoro", desc = "Időzítő + feladatok",
            spec = AppSpec(
                name = "Pomodoro", tagline = "25 perc fókusz, 5 perc szünet", emoji = "🍅", accent = "#dc2626",
                screens = listOf(
                    AppScreen(id = "timer", title = "Fókusz", icon = "⏱", kind = "timer", unit = "25 perces fókusz"),
                    AppScreen(id = "tasks", title = "Feladatok", icon = "✅", kind = "checklist", items = listOf("Első fókusz", "Második fókusz", "Harmadik fókusz"))
                )
            )
        )
    )

    /* ------------------------------ normalizálás ------------------------------ */

    private fun cut(s: String?, max: Int): String {
        val t = s ?: ""
        return if (t.length > max) t.substring(0, max) else t
    }

    /** Ugyanaz a hash, mint a laptopos `hash(s)` (32 bites, előjeles). */
    fun hash(s: String): Int {
        var h = 0
        for (c in s) h = (h shl 5) - h + c.code
        return h
    }

    fun slug(s: String?, fallback: String = "app"): String {
        val norm = Normalizer.normalize(s ?: "", Normalizer.Form.NFD).replace(Regex("[\\u0300-\\u036f]"), "")
        val out = norm.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-").trim('-').take(40).trim('-')
        return out.ifBlank { fallback }
    }

    fun isHex6(s: String): Boolean = Regex("^#[0-9a-fA-F]{6}$").matches(s)

    fun defaultAccent(name: String): String = ACCENTS[Math.floorMod(hash(name), ACCENTS.size)]

    private fun defaultIcon(kind: String): String = when (kind) {
        "counter" -> "🔢"
        "checklist" -> "✅"
        "notes" -> "📝"
        "timer" -> "⏱"
        else -> "ℹ️"
    }

    fun normalizeScreen(s: AppScreen, index: Int): AppScreen {
        val kind = if (s.kind in SCREEN_KINDS) s.kind else "info"
        val base = AppScreen(
            id = slug(s.id.ifBlank { s.title }.ifBlank { "s${index + 1}" }, "s${index + 1}").replace('-', '_'),
            title = cut(s.title.ifBlank { "Képernyő ${index + 1}" }, 60),
            icon = cut(s.icon.ifBlank { defaultIcon(kind) }, 8),
            kind = kind
        )
        return when (kind) {
            "counter" -> base.copy(unit = cut(s.unit, 24), step = if (s.step > 0) minOf(1000, s.step) else 1, start = s.start)
            "checklist" -> {
                val items = s.items.map { cut(it, 120) }.filter { it.isNotBlank() }.take(60).ifEmpty { listOf("Első teendő", "Második teendő") }
                base.copy(items = items)
            }
            "notes" -> base.copy(placeholder = cut(s.placeholder.ifBlank { "Írd ide a jegyzetedet…" }, 120))
            "timer" -> base.copy(unit = cut(s.unit, 40))
            else -> base.copy(text = cut(s.text, 1200))
        }.let { if (s.note.isNotBlank()) it.copy(note = cut(s.note, 400)) else it }
    }

    /** A laptopos `normalizeSpec()` hű megfelelője. */
    fun normalizeSpec(raw: AppSpec): AppSpec {
        val name = cut(raw.name.ifBlank { "Saját app" }, 48).trim().ifBlank { "Saját app" }
        var screens = raw.screens.take(8).mapIndexed { i, s -> normalizeScreen(s, i) }
        if (screens.isEmpty()) {
            screens = listOf(
                normalizeScreen(
                    AppScreen(title = "Kezdőképernyő", kind = "info", text = cut(raw.tagline.ifBlank { "Ez az app még készül." }, 400)), 0
                )
            )
        }
        val used = HashSet<String>()
        val unique = screens.map { s ->
            var id = s.id
            var n = 2
            while (used.contains(id)) { id = s.id + "_" + n; n++ }
            used.add(id)
            s.copy(id = id)
        }
        val accent = if (isHex6(raw.accent)) raw.accent else defaultAccent(name)
        return AppSpec(
            name = name,
            tagline = cut(raw.tagline, 140),
            emoji = cut(raw.emoji.ifBlank { "📱" }, 8),
            accent = accent,
            screens = unique,
            platforms = listOf("android", "windows", "ios")
        )
    }

    fun fromTemplate(id: String): AppSpec? = TEMPLATES.firstOrNull { it.id == id }?.spec?.let { normalizeSpec(it) }

    fun templateOf(id: String): AppTemplate? = TEMPLATES.firstOrNull { it.id == id }

    /** Melyik sablon illik a leírásra (a laptopos `guessTemplate` kulcsszavai alapján). */
    fun guessTemplate(text: String): String {
        val t = text.lowercase(Locale.ROOT)
        fun has(vararg w: String) = w.any { t.contains(it) }
        return when {
            has("pomodoro", "időzítő", "idozito", "fókusz", "fokusz", "timer", "szünet") -> "pomodoro"
            has("bevásárl", "bevasarl", "lista", "kenyér", "tej,", "tojás", "menü", "menü") -> "bevasarlolista"
            has("edzés", "edzes", "gyakorlat", "ismétlés", "ismetles", "fitness", "reps") -> "edzes"
            has("tanul", "kártya", "kartya", "szókincs", "szokincs", "szorzó", "vizsga") -> "tanulokartya"
            has("szokás", "szokas", "víz", "viz", "ivás", "ivas", "lépés", "lepes") -> "szokas"
            else -> "jegyzet"
        }
    }

    /**
     * Spec készítése egy leírásból: sablon (ha meg van adva, vagy a leírásból kitalálható),
     * felülírható névvel és emojival. Ha a leírás nem illik egy sablonra sem, akkor a
     * Jegyzetfüzet-sablonnal indul, de a saját leírásával és címével.
     */
    fun specFromPrompt(prompt: String, template: String = "", title: String = "", emoji: String = ""): AppSpec {
        val tplId = if (template.isNotBlank() && TEMPLATES.any { it.id == template }) template else guessTemplate(prompt)
        val tpl = TEMPLATES.first { it.id == tplId }
        val base = tpl.spec
        val ownTitle = title.trim().ifBlank { if (prompt.isNotBlank() && template.isBlank() && tplId == "jegyzet") titleFromPrompt(prompt) else tpl.title }
        val spec = base.copy(
            name = ownTitle.take(48).ifBlank { "Saját app" },
            emoji = emoji.trim().ifBlank { tpl.emoji },
            tagline = if (tplId == "jegyzet" && prompt.isNotBlank()) prompt.trim().take(140) else base.tagline,
            accent = defaultAccent(ownTitle.ifBlank { tpl.title })
        )
        return normalizeSpec(spec)
    }

    private fun titleFromPrompt(prompt: String): String {
        val first = prompt.trim().removePrefix("Készíts").removePrefix("készíts").trim()
        val words = first.split(Regex("\\s+")).filter { it.isNotBlank() }.take(4).joinToString(" ")
        val t = words.replace(Regex("^egy\\s+", RegexOption.IGNORE_CASE), "").trim().trimEnd('.', ',', ':')
        return t.ifBlank { "Saját app" }.take(32).replaceFirstChar { it.uppercase(Locale.ROOT) }
    }

    /* ------------------------------ HTML / spec ------------------------------ */

    private fun screenJson(s: AppScreen): JsonObject = buildJsonObject {
        put("id", s.id)
        put("title", s.title)
        put("icon", s.icon)
        put("kind", s.kind)
        when (s.kind) {
            "counter" -> { put("unit", s.unit); put("step", s.step); put("start", s.start) }
            "checklist" -> put("items", JsonArray(s.items.map { JsonPrimitive(it) }))
            "notes" -> put("placeholder", s.placeholder)
            "timer" -> put("unit", s.unit)
            else -> put("text", s.text)
        }
        if (s.note.isNotBlank()) put("note", s.note)
    }

    /** A `window.__APP_SPEC__` JSON – ugyanaz a szerkezet, mint a laptopos `JSON.stringify(spec)`-je. */
    fun specJson(spec: AppSpec, id: String = ""): String {
        val obj = buildJsonObject {
            if (id.isNotBlank()) put("id", id)
            put("name", spec.name)
            put("tagline", spec.tagline)
            put("emoji", spec.emoji)
            put("accent", spec.accent)
            put("screens", buildJsonArray { spec.screens.forEach { add(screenJson(it)) } })
            put("platforms", buildJsonArray { spec.platforms.forEach { add(JsonPrimitive(it)) } })
        }
        return obj.toString().replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    }

    fun escapeHtml(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    /** Az apps-preview.html sablon (asset) – tesztből fájlból is betölthető. */
    fun assetTemplate(): String? = runCatching {
        AppHost.ctx().assets.open("apps-preview.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
    }.getOrNull()

    /** A sablon kitöltése. `window = true` → teljes képernyős app (előnézet és közzététel), false → telefonkeret. */
    fun render(template: String, rawSpec: AppSpec, window: Boolean = true, caption: String? = null, id: String = ""): String {
        val spec = normalizeSpec(rawSpec)
        val cap = caption ?: "Élő előnézet – ${spec.name} · ${spec.screens.size} képernyő · a gombok, listák, jegyzetek itt valóban működnek"
        return template
            .replace("{{TITLE}}", escapeHtml(spec.name))
            .replace("{{ACCENT}}", spec.accent)
            .replace("{{BODY_CLASS}}", if (window) "window" else "preview")
            .replace("{{CAPTION}}", escapeHtml(cap))
            .replace("{{SPEC_JSON}}", specJson(spec, id))
    }

    /** Kész, futtatható HTML a spec-ből (a beépített asset sablonnal). */
    fun previewHtml(rawSpec: AppSpec, window: Boolean = true, caption: String? = null, id: String = ""): String {
        val tpl = assetTemplate() ?: fallbackTemplate
        return render(tpl, rawSpec, window, caption, id)
    }

    /** Ha valamiért nem olvasható az asset (pl. teszt környezet), ez a minimális, működő változat. */
    private val fallbackTemplate = """
<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title><style>:root{--accent:{{ACCENT}}}body{margin:0;background:#0b1220;color:#e8eefc;font-family:system-ui,sans-serif}</style></head>
<body class="{{BODY_CLASS}}"><div class="caption">{{CAPTION}}</div>
<script>window.__APP_SPEC__ = {{SPEC_JSON}};</script>
<script>(function(){var S=window.__APP_SPEC__||{};var d=document.createElement('div');d.style.padding='18px';d.innerHTML='<h1>'+(S.emoji||'')+' '+String(S.name||'App').replace(/</g,'&lt;')+'</h1><p>'+String(S.tagline||'').replace(/</g,'&lt;')+'</p>';document.body.appendChild(d);})();</script>
</body></html>
""".trim()

    /* ------------------------------ Firestore ------------------------------ */

    fun fromDoc(d: FsDoc, syncCode: String = ""): TreeApp? {
        val page = Pages.fromDoc(d, syncCode) ?: return null
        if (!page.isApp) return null
        return TreeApp(
            id = page.id,
            appId = page.appId.ifBlank { page.id },
            name = page.appName.ifBlank { page.title },
            description = page.description,
            emoji = page.emoji.ifBlank { "📱" },
            accent = if (isHex6(page.accent)) page.accent else "#2563eb",
            screens = page.screens,
            version = page.version,
            updatedAt = page.updatedAt,
            publishedAt = page.publishedAt,
            size = page.size,
            owner = page.owner,
            uid = page.uid,
            mine = page.mine,
            url = page.url
        )
    }

    /** A közzétett TreeAppok: sajátok elöl, jelölés nélküliek, majd idegenek; legutóbb frissített elöl. */
    fun visible(docs: List<FsDoc>, syncCode: String = ""): List<TreeApp> {
        val hash = Pages.ownerHash(syncCode)
        val apps = docs.mapNotNull { fromDoc(it, syncCode) }
        fun rank(a: TreeApp): Int = when {
            hash.isEmpty() || a.owner == hash -> 0
            a.owner.isEmpty() -> 1
            else -> 2
        }
        return apps.sortedWith(compareBy<TreeApp> { rank(it) }.thenByDescending { maxOf(it.updatedAt, it.publishedAt) })
    }

    fun list(client: FirestoreClient, syncCode: String = ""): List<TreeApp> =
        visible(client.listPath(Pages.COLLECTION, pageSize = 100), syncCode)

    fun metaLine(a: TreeApp): String {
        val parts = ArrayList<String>()
        if (a.version > 0) parts.add("v${a.version}")
        if (a.screens > 0) parts.add("${a.screens} képernyő")
        if (a.size > 0) parts.add(fmtBytes(a.size))
        if (a.publishedAt > 0) parts.add("közzétéve " + fmtRelative(a.publishedAt))
        else if (a.updatedAt > 0) parts.add("frissítve " + fmtRelative(a.updatedAt))
        return parts.joinToString(" · ")
    }

    fun shareText(a: TreeApp): String =
        if (a.description.isNotBlank()) "${a.emoji} ${a.name}\n${a.description}\n${a.url}" else "${a.emoji} ${a.name}\n${a.url}"

    fun countLine(apps: List<TreeApp>, syncCode: String = ""): String {
        if (apps.isEmpty()) return "0 app"
        val mine = apps.count { it.mine }
        val sb = StringBuilder("${apps.size} app")
        if (syncCode.isNotBlank() && mine > 0) sb.append(" · $mine saját")
        return sb.toString()
    }

    /**
     * A chat-kártya JSON-je (ugyanaz a mezőkészlet, mint a laptopos app-kártyáé):
     * { type: "app", id, title, emoji, description, accent, screens, platforms, url, published, version, updatedAt }.
     */
    fun appCardJson(
        id: String,
        title: String,
        emoji: String = "📱",
        description: String = "",
        accent: String = "#2563eb",
        screens: Int = 0,
        url: String = "",
        published: Boolean = false,
        version: Int = 0,
        updatedAt: Long = System.currentTimeMillis()
    ): String = buildJsonObject {
        put("type", "app")
        put("id", id)
        put("title", title)
        put("emoji", emoji.ifBlank { "📱" })
        put("description", description)
        put("accent", if (isHex6(accent)) accent else "#2563eb")
        put("screens", screens)
        put("platforms", buildJsonArray { add(JsonPrimitive("android")); add(JsonPrimitive("windows")); add(JsonPrimitive("ios")) })
        put("url", url)
        put("published", published)
        put("version", version)
        put("updatedAt", updatedAt)
    }.toString()

    /** Rövid, olvasható azonosító a telefonon készült appnak: „szokaskoveto-a3f9”. */
    fun newAppId(name: String, random: kotlin.random.Random = kotlin.random.Random.Default): String {
        val h = ByteArray(2) { random.nextInt(256).toByte() }
        val hex = h.joinToString("") { String.format("%02x", it.toInt() and 0xff) }
        return slug(name, "app") + "-" + hex
    }

    /** Ellenőrző összeg a helyi app HTML-jéhez (változásfigyeléshez). */
    fun htmlHash(html: String): String = sha256(html).take(8).joinToString("") { String.format("%02x", it.toInt() and 0xff) }
}
