package hu.treeai.android.agent

import hu.treeai.android.apps.Apps
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.data.Db
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.pages.Pages
import hu.treeai.android.pages.PhonePub
import hu.treeai.android.pages.PhonePubItem
import hu.treeai.android.pages.Publish
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.studio.StudioDocs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.Locale

/**
 * TreeApps (app-stúdió) és telefonos közzététel eszközök (1.0.15).
 *
 * A telefon ugyanazt a 6 sablont és HTML5 motort használja, mint a laptopos TreeAI: az
 * app a telefonon készül el webes (HTML5) változatban, előnézetben kipróbálható, közzétehető
 * a treeai-app.web.app/pages/ címen. A natív Android APK / Windows .exe / iOS (Expo) build
 * a laptopon készül – ezt az eszközök őszintén jelzik.
 *
 * Emellett a telefonról is közzétehető kész HTML oldal és játék (ugyanabba a treeaiPages
 * gyűjteménybe, ugyanabban a formátumban, mint a laptopos publish_page / publish_game).
 */
object AppsTools {
    fun definitions(): List<LlmTool> = listOf(
        LlmTool(
            "create_app",
            "TreeApp (app) készítése a telefonon: leírásból és/vagy sablonból (szokas, bevasarlolista, jegyzet, edzes, tanulokartya, pomodoro) " +
                "működő HTML5 appot gyárt (számláló, pipálható lista, jegyzet, időzítő), elmenti a telefonra, és megjeleníti a chatben kártyaként. " +
                "A natív Android APK / Windows .exe / iOS build a laptopon készül.",
            schema(
                mapOf(
                    "prompt" to tStr("Mit tudjon az app? Pl. „Szokáskövető: vízivás számláló, lépésszám és heti teendőlista”"),
                    "title" to tStr("Az app neve (nem kötelező; ha üres, a sablon vagy a leírás adja)"),
                    "template" to tStr("Sablon azonosító: szokas, bevasarlolista, jegyzet, edzes, tanulokartya, pomodoro (nem kötelező)"),
                    "emoji" to tStr("Az app emojija (nem kötelező)")
                ), listOf("prompt")
            )
        ),
        LlmTool(
            "build_app",
            "TreeApp fordítása. A telefonon a webes (HTML5) változat készül el; a natív Android APK, Windows .exe és iOS (Expo/EAS) build " +
                "a laptop TreeAI-jával készül – az eszköz megmondja, mi készülhet el a telefonon és mihez kell a laptop.",
            schema(
                mapOf(
                    "app" to tStr("Az app neve vagy azonosítója"),
                    "platform" to tStr("Célplatform: web (alapértelmezés), android, windows, ios")
                ), listOf("app")
            )
        ),
        LlmTool(
            "install_app",
            "Megmondja, hogyan telepíthető a TreeApp a telefonra (kezdőképernyőhöz adás a böngészőből) vagy a gépre – és ha közzé van téve, megadja a linket.",
            schema(
                mapOf(
                    "app" to tStr("Az app neve vagy azonosítója"),
                    "platform" to tStr("Célplatform: android (alapértelmezés), windows, ios")
                ), listOf("app")
            )
        ),
        LlmTool("list_apps", "Kilistázza a TreeAppokat: a telefonon készült (helyi) appokat és a közzétett TreeAppokat a netről.", schema(emptyMap())),
        LlmTool(
            "publish_app",
            "Közzéteszi a telefonon készült TreeAppot a treeai-app.web.app/pages/<id> címen (ugyanaz a link, mint a laptopos közzétételnél), és frissíti a chat-kártyát.",
            schema(mapOf("app" to tStr("Az app neve vagy azonosítója")), listOf("app"))
        ),
        LlmTool(
            "unpublish_app",
            "Visszavonja a telefonról közzétett TreeAppot (a link megszűnik, a helyi app megmarad).",
            schema(mapOf("app" to tStr("Az app neve vagy azonosítója")), listOf("app"))
        ),
        LlmTool(
            "delete_app",
            "Töröl egy telefonon készült TreeAppot; ha közzé volt téve, a közzétételét is visszavonja.",
            schema(mapOf("app" to tStr("Az app neve vagy azonosítója")), listOf("app"))
        ),
        LlmTool(
            "publish_page",
            "Kész HTML weboldalt tesz közzé a telefonról a treeai-app.web.app/pages/<id> címen (ugyanaz a gyűjtemény és formátum, mint a laptopon). " +
                "A HTML jöhet közvetlenül (html) vagy fájlból a munkaterületről (path).",
            schema(
                mapOf(
                    "title" to tStr("Az oldal címe (pl. „Kertinapló”)"),
                    "description" to tStr("Rövid leírás (nem kötelező)"),
                    "html" to tStr("A teljes HTML tartalom (ha nincs fájl)"),
                    "path" to tStr("Egy HTML fájl a munkaterületen (pl. „oldal.html”) – a html helyett"),
                    "id" to tStr("Azonosító (nem kötelező; ha üres, a címből és véletlen jelből készül)")
                ), listOf("title")
            )
        ),
        LlmTool(
            "unpublish_page",
            "Visszavonja a telefonról közzétett weboldalt (a link megszűnik).",
            schema(mapOf("id" to tStr("Az oldal azonosítója vagy címe")), listOf("id"))
        ),
        LlmTool("list_pages", "Kilistázza a weboldalakat: a telefonról közzétetteket és a neten közzétett oldalakat.", schema(emptyMap())),
        LlmTool(
            "publish_game",
            "Kész HTML játékot tesz közzé a telefonról a treeai-app.web.app/pages/<id> címen (ugyanaz a gyűjtemény és formátum, mint a laptopon). " +
                "A HTML jöhet közvetlenül (html) vagy fájlból a munkaterületről (path).",
            schema(
                mapOf(
                    "title" to tStr("A játék neve (pl. „Neon kígyó”)"),
                    "description" to tStr("Rövid leírás (nem kötelező)"),
                    "genre" to tStr("Műfaj (pl. „Ügyességi”)"),
                    "mode" to tStr("Típus: 2d vagy 3d"),
                    "emoji" to tStr("Emoji (pl. „🎮” vagy „🧊”)"),
                    "accent" to tStr("Első szín, pl. #0b1d4d"),
                    "accent2" to tStr("Második szín, pl. #7ff0ff"),
                    "html" to tStr("A teljes HTML tartalom (ha nincs fájl)"),
                    "path" to tStr("Egy HTML fájl a munkaterületen – a html helyett"),
                    "id" to tStr("Azonosító (nem kötelező)")
                ), listOf("title")
            )
        ),
        LlmTool(
            "unpublish_game",
            "Visszavonja a telefonról közzétett játékot (a link megszűnik).",
            schema(mapOf("id" to tStr("A játék azonosítója vagy címe")), listOf("id"))
        )
        ,
        LlmTool(
            "tree_docs_publish",
            "TreeDocs dokumentum közzététele a webre: a dokumentum olvasható, formázott változata a https://treeai-app.web.app/pages/<id> címen bárki számára megnyílik.",
            schema(mapOf("id" to tStr("A dokumentum azonosítója")), listOf("id"))
        ),
        LlmTool(
            "tree_docs_unpublish",
            "Visszavonja a TreeDocs dokumentum közzétételét (a link megszűnik, a dokumentum megmarad).",
            schema(mapOf("id" to tStr("A dokumentum azonosítója")), listOf("id"))
        ),
        LlmTool(
            "tree_slides_publish",
            "TreeSlides diasor közzététele a webre: a diák nyomtatható, lapozható változata a https://treeai-app.web.app/pages/<id> címen bárki számára megnyílik.",
            schema(mapOf("id" to tStr("A diasor azonosítója")), listOf("id"))
        ),
        LlmTool(
            "tree_slides_unpublish",
            "Visszavonja a TreeSlides diasor közzétételét (a link megszűnik, a diasor megmarad).",
            schema(mapOf("id" to tStr("A diasor azonosítója")), listOf("id"))
        )
    )

    /** null = nem ez az osztály kezeli az eszközt. */
    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "create_app" -> withContext(Dispatchers.IO) { createApp(args, tc) }
        "build_app" -> buildApp(args)
        "install_app" -> installApp(args)
        "list_apps" -> withContext(Dispatchers.IO) { listApps() }
        "publish_app" -> withContext(Dispatchers.IO) { publishApp(args, tc) }
        "unpublish_app" -> withContext(Dispatchers.IO) { unpublishApp(args, tc) }
        "delete_app" -> withContext(Dispatchers.IO) { deleteApp(args, tc) }
        "publish_page" -> withContext(Dispatchers.IO) { publishHtml(args, agentId, "page") }
        "unpublish_page" -> withContext(Dispatchers.IO) { unpublishHtml(args, "page") }
        "list_pages" -> withContext(Dispatchers.IO) { listHtml("page") }
        "publish_game" -> withContext(Dispatchers.IO) { publishHtml(args, agentId, "game") }
        "unpublish_game" -> withContext(Dispatchers.IO) { unpublishHtml(args, "game") }
        "tree_docs_publish" -> withContext(Dispatchers.IO) { publishStudio(args, StudioDocs.DOCS) }
        "tree_docs_unpublish" -> withContext(Dispatchers.IO) { unpublishStudio(args, StudioDocs.DOCS) }
        "tree_slides_publish" -> withContext(Dispatchers.IO) { publishStudio(args, StudioDocs.SLIDES) }
        "tree_slides_unpublish" -> withContext(Dispatchers.IO) { unpublishStudio(args, StudioDocs.SLIDES) }
        else -> null
    }

    /* ------------------------------ TreeApps ------------------------------ */

    private fun newId(base: String): String {
        var id = Publish.newId(base.ifBlank { "app" }, kotlin.random.Random.Default)
        var tries = 0
        while (PhonePub.byId(id) != null && tries < 8) {
            id = Publish.newId(base.ifBlank { "app" }, kotlin.random.Random.Default)
            tries++
        }
        return id
    }

    private fun createApp(args: JsonObject, tc: ToolCtx): String {
        val prompt = args.s("prompt").trim()
        val template = args.s("template").trim()
        val title = args.s("title").trim()
        val emoji = args.s("emoji").trim()
        if (prompt.isBlank() && template.isBlank() && title.isBlank()) {
            return "Adj meg egy leírást (prompt) vagy sablont: szokas, bevasarlolista, jegyzet, edzes, tanulokartya, pomodoro."
        }
        val spec = Apps.specFromPrompt(prompt, template, title, emoji)
        val id = newId(spec.name)
        val html = runCatching { Apps.previewHtml(spec, window = true, id = id) }.getOrElse {
            return "Nem sikerült legyártani az appot: ${it.message}"
        }
        val now = System.currentTimeMillis()
        val item = PhonePubItem(
            id = id, kind = Apps.KIND, title = spec.name, description = spec.tagline,
            emoji = spec.emoji, accent = spec.accent, screens = spec.screens.size,
            size = Publish.byteSize(html), updatedAt = now
        )
        val saved = runCatching {
            val path = PhonePub.saveHtml(id, html)
            val full = item.copy(sourcePath = path)
            PhonePub.save(full)
            full
        }.getOrElse { return "A mentés nem sikerült: ${it.message}" }
        tc.card = Apps.appCardJson(
            id = saved.id, title = saved.title, emoji = saved.emoji, description = saved.description,
            accent = saved.accent, screens = saved.screens, url = "", published = false, version = 0, updatedAt = now
        )
        val lines = saved.screens() + "\n\n" +
            "Az app a telefonon készült el (${fmtBytes(saved.size)} HTML5, működő gombokkal és mentéssel) – a chatben kártyaként látszik, " +
            "a TreeApps panelen „Megnyitás”-sal kipróbálható.\n" +
            "Közzététel a netre: publish_app (a link treeai-app.web.app/pages/${saved.id} lesz).\n" +
            "Natív Android APK, Windows .exe vagy iOS build a laptop TreeAI-jával készül (build_app) – a telefon a webes változatot építi."
        return lines
    }

    private fun PhonePubItem.screens(): String {
        val tpl = Apps.TEMPLATES.firstOrNull { it.spec.name == title }
        val parts = if (tpl != null) tpl.spec.screens.joinToString(", ") { it.title } else ""
        return "Elkészült: ${emoji.ifBlank { "📱" }} $title – $screens képernyő" +
            (if (parts.isNotBlank()) " ($parts)" else "") + (if (description.isNotBlank()) " · $description" else "")
    }

    private fun findLocalApp(ref: String): PhonePubItem? {
        val r = ref.trim()
        if (r.isEmpty()) return null
        val apps = PhonePub.ofKind(Apps.KIND)
        return PhonePub.find(apps, r)
    }

    private fun buildApp(args: JsonObject): String {
        val ref = args.s("app").trim()
        val platform = args.s("platform").trim().lowercase(Locale.ROOT).ifBlank { "web" }
        val item = if (ref.isBlank()) null else findLocalApp(ref)
        val name = item?.title ?: ref.ifBlank { "Az app" }
        return when (platform) {
            "web", "html", "html5", "böngésző", "browser" -> {
                if (item == null) {
                    "A(z) „$name” nem található a telefonon készült appok között. Készíts előbb egyet: create_app."
                } else {
                    "A(z) „${item.title}” webes (HTML5) változata készen van a telefonon (${fmtBytes(item.size)}, ${item.screens} képernyő). " +
                        "Nyisd meg a TreeApps panelen (Megnyitás), vagy tedd közzé: publish_app – utána a link bármilyen böngészőben, telefonon és gépen is működik, és a kezdőképernyőhöz adható."
                }
            }
            "android", "apk", "windows", "exe", "ios", "ipa" -> {
                val label = when (platform) {
                    "android", "apk" -> "natív Android APK (Kotlin/Compose, Gradle)"
                    "windows", "exe" -> "Windows .exe (Electron)"
                    else -> "iOS app (Expo/React Native, EAS Build)"
                }
                "A telefonon natív build nem készül: a(z) $label a laptop TreeAI-jával készül el (TreeApps stúdió, build_app eszköz – a munkamappában, a gépen lévő SDK-kal). " +
                    "Amit a telefon meg tud tenni: a webes (HTML5) változat elkészítése (create_app) és közzététele (publish_app) – a link telefonon és gépen is működik, és a kezdőképernyőhöz adható. " +
                    (if (item != null) "A(z) „${item.title}” készen áll a közzétételre: publish_app." else "Készíts egy appot: create_app, majd publish_app.")
            }
            else -> "Ismeretlen platform: $platform. Használd: web, android, windows vagy ios."
        }
    }

    private fun findRemoteApp(ref: String): hu.treeai.android.apps.TreeApp? {
        val r = ref.trim().lowercase(Locale.ROOT)
        if (r.isEmpty()) return null
        val list = runCatching { Apps.list(FirestoreClient(), Db.settings.value.syncCode) }.getOrNull() ?: return null
        return list.firstOrNull { it.id.equals(r, true) || it.appId.equals(r, true) }
            ?: list.firstOrNull { it.name.lowercase(Locale.ROOT) == r }
            ?: list.firstOrNull { it.name.lowercase(Locale.ROOT).contains(r) || r.contains(it.name.lowercase(Locale.ROOT)) }
    }

    private fun installApp(args: JsonObject): String {
        val ref = args.s("app").trim()
        val platform = args.s("platform").trim().lowercase(Locale.ROOT).ifBlank { "android" }
        if (ref.isBlank()) return "Add meg az app nevét vagy azonosítóját."
        val local = findLocalApp(ref)
        val url = when {
            local != null && local.published && local.url.isNotBlank() -> local.url
            else -> findRemoteApp(ref)?.url.orEmpty()
        }
        if (url.isBlank()) {
            return "A(z) „${local?.title ?: ref}” még nincs közzétéve, így nincs letölthető linkje. Előbb: publish_app" +
                (if (local == null) " (vagy a laptopon publish_app)." else ".")
        }
        val how = when (platform) {
            "windows", "exe" -> "Windows gépen nyisd meg a linket a böngészőben (Chrome/Edge: menü → „Alkalmazás telepítése” / „Hozzáadás a kezdőképernyőhöz”). Natív .exe a laptop TreeAI build_app-jával készül."
            "ios", "ipa" -> "iPhone-on nyisd meg a linket a Safariban, majd: Megosztás → „Hozzáadás a főképernyőhöz”. Natív iOS build a laptop Expo/EAS build_app-jával készül."
            else -> "Androidon nyisd meg a linket a Chrome-ban, majd: menü (⋮) → „Hozzáadás a kezdőképernyőhöz” / „Alkalmazás telepítése” – saját ikonnal, teljes képernyőn indul. Natív APK a laptop build_app-jával készül."
        }
        return "A(z) „${local?.title ?: ref}” telepítése:\n$url\n$how"
    }

    private fun listApps(): String {
        val local = PhonePub.ofKind(Apps.KIND)
        val remote = runCatching { Apps.list(FirestoreClient(), Db.settings.value.syncCode) }.getOrNull()
        val sb = StringBuilder()
        sb.append("Telefonon készült TreeAppok (${local.size}):")
        if (local.isEmpty()) sb.append("\n  – még nincs ilyen (készíts: create_app)")
        else local.forEach { i ->
            sb.append("\n  • ${i.emoji.ifBlank { "📱" }} ${i.title} – ${if (i.published) "közzétéve v${i.version}" else "piszkozat"}, ${i.screens} képernyő" +
                (if (i.published && i.url.isNotBlank()) " – ${i.url}" else "") + " [id: ${i.id}]")
        }
        sb.append("\n\nKözzétett TreeAppok a netről:")
        if (remote == null) sb.append("\n  – nem érhető el a lista (nincs internet vagy nincs bejelentkezve)")
        else if (remote.isEmpty()) sb.append("\n  – még nincs közzétett TreeApp")
        else remote.forEach { a ->
            sb.append("\n  • ${a.emoji} ${a.name}${if (a.version > 0) " v${a.version}" else ""} – ${a.url}" + (if (a.description.isNotBlank()) " – ${a.description.take(80)}" else ""))
        }
        return sb.toString()
    }

    private suspend fun publishApp(args: JsonObject, tc: ToolCtx): String {
        val ref = args.s("app").trim()
        if (ref.isBlank()) return "Add meg az app nevét vagy azonosítóját."
        val item = findLocalApp(ref) ?: return "Nem találom a telefonon készült appok között: „$ref”. A listát a list_apps adja."
        val html = PhonePub.readItemHtml(item) ?: return "A helyi HTML nem található ehhez: ${item.title}. Készítsd újra az appot (create_app)."
        val syncCode = Db.settings.value.syncCode
        val r = runCatching { PhonePub.publishNow(item, html, syncCode) }
        val out = r.getOrElse { return "A közzététel nem sikerült: ${Publish.friendlyError(it)}" }
        tc.card = Apps.appCardJson(
            id = out.id, title = out.title, emoji = out.emoji, description = out.description, accent = out.accent,
            screens = out.screens, url = out.url, published = true, version = out.version, updatedAt = out.updatedAt
        )
        return "Közzétéve: ${out.emoji.ifBlank { "📱" }} ${out.title} – v${out.version}, ${out.chunks} darab, ${fmtBytes(out.size)}\n${out.url}\n" +
            "A link telefonon és gépen is működik; telefonon a böngésző menüjéből a kezdőképernyőhöz adható (install_app)."
    }

    private suspend fun unpublishApp(args: JsonObject, tc: ToolCtx): String {
        val ref = args.s("app").trim()
        if (ref.isBlank()) return "Add meg az app nevét vagy azonosítóját."
        val item = findLocalApp(ref) ?: return "Nem találom a telefonon készült appok között: „$ref”."
        if (!item.published) return "A(z) „${item.title}” nincs közzétéve, nincs mit visszavonni."
        val r = runCatching { PhonePub.unpublishNow(item, Db.settings.value.syncCode) }
        val out = r.getOrElse { return "A visszavonás nem sikerült: ${Publish.friendlyError(it)}" }
        tc.card = Apps.appCardJson(
            id = out.id, title = out.title, emoji = out.emoji, description = out.description, accent = out.accent,
            screens = out.screens, url = "", published = false, version = out.version, updatedAt = out.updatedAt
        )
        return "Visszavonva: ${out.title} – a link (${Pages.publicUrl(out.id)}) megszűnt, a helyi app megmaradt."
    }

    private suspend fun deleteApp(args: JsonObject, tc: ToolCtx): String {
        val ref = args.s("app").trim()
        if (ref.isBlank()) return "Add meg az app nevét vagy azonosítóját."
        val item = findLocalApp(ref) ?: return "Nem találom a telefonon készült appok között: „$ref”."
        var note = ""
        if (item.published) {
            note = runCatching { PhonePub.unpublishNow(item, Db.settings.value.syncCode) }.fold({ " A közzététel visszavonva." }, { " A közzétételt nem sikerült visszavonni: ${it.message}" })
        }
        val ok = runCatching { PhonePub.deleteNow(item) }.isSuccess
        return if (ok) "Törölve: TreeApp „${item.title}”.$note" else "A(z) „${item.title}” törlése nem sikerült."
    }

    /* ------------------------- oldal / játék közzététele ------------------------- */

    private fun contentFrom(args: JsonObject, agentId: String): Pair<String?, String?> {
        val html = args.s("html")
        if (html.isNotBlank()) return html to null
        val p = args.s("path").trim()
        if (p.isBlank()) return null to "Adj meg HTML tartalmat (html) vagy egy fájlt a munkaterületről (path)."
        val f: File = Db.resolveInWorkspace(agentId, p) ?: return null to "Érvénytelen útvonal: $p"
        if (!f.exists() || !f.isFile) return null to "Nincs ilyen fájl: $p"
        val text = runCatching { f.readText() }.getOrElse { return null to "A fájl nem olvasható: ${it.message}" }
        return text to null
    }

    private suspend fun publishHtml(args: JsonObject, agentId: String, kind: String): String {
        val isGame = kind == "game"
        val label = if (isGame) "játék" else "oldal"
        val (content, err) = contentFrom(args, agentId)
        if (content == null) return err ?: "Hiba."
        val title = args.s("title").trim().ifBlank { args.s("path").substringAfterLast('/').substringAfterLast('\\').substringBeforeLast('.') }
        if (title.isBlank()) return "Adj nevet a(z) $label-nak (title)."
        when {
            content.isBlank() -> return "A HTML tartalom üres."
            !Publish.looksLikeHtml(content) -> return "Ez nem tűnik HTML oldalnak (nincs benne <html>, <body>, <script> vagy hasonló tag)."
            Publish.byteSize(content) > Publish.MAX_BYTES -> return "Túl nagy fájl (${fmtBytes(Publish.byteSize(content))}). Legfeljebb 9 MB tölthető fel a telefonról."
        }
        val givenId = args.s("id").trim()
        val id = if (givenId.isNotBlank()) Publish.slug(givenId, label) else newId(title)
        val now = System.currentTimeMillis()
        val mode = if (isGame) (if (args.s("mode").trim().lowercase(Locale.ROOT) == "3d") "3d" else "2d") else ""
        val item = PhonePubItem(
            id = id, kind = kind, title = title.take(Publish.MAX_TITLE), description = args.s("description").trim().take(Publish.MAX_DESC),
            emoji = if (isGame) args.s("emoji").trim() else "", accent = if (isGame) args.s("accent").trim() else "",
            accent2 = if (isGame) args.s("accent2").trim() else "", genre = if (isGame) args.s("genre").trim().ifBlank { "Játék" } else "",
            mode = mode, size = Publish.byteSize(content), updatedAt = now
        )
        val saved = runCatching {
            val path = PhonePub.saveHtml(id, content)
            val full = item.copy(sourcePath = path)
            PhonePub.save(full)
            full
        }.getOrElse { return "A helyi mentés nem sikerült: ${it.message}" }
        val r = runCatching { PhonePub.publishNow(saved, content, Db.settings.value.syncCode) }
        val out = r.getOrElse { return "Közzététel nem sikerült: ${Publish.friendlyError(it)}" }
        return "Közzétéve: $label „${out.title}” – v${out.version}, ${out.chunks} darab, ${fmtBytes(out.size)}\n${out.url}\n" +
            "A link telefonon és gépen is működik; a laptop TreeAI listájában is megjelenik."
    }

    private suspend fun unpublishHtml(args: JsonObject, kind: String): String {
        val ref = args.s("id").trim()
        if (ref.isBlank()) return "Add meg az azonosítót vagy a címet (id)."
        val list = PhonePub.ofKind(kind)
        val item = PhonePub.find(list, ref) ?: return "Nem találom a telefonról közzétett ${if (kind == "game") "játékok" else "oldalak"} között: „$ref”."
        if (!item.published) return "A(z) „${item.title}” nincs közzétéve."
        val r = runCatching { PhonePub.unpublishNow(item, Db.settings.value.syncCode) }
        val out = r.getOrElse { return "A visszavonás nem sikerült: ${Publish.friendlyError(it)}" }
        return "Visszavonva: ${out.title} – a link (${Pages.publicUrl(out.id)}) megszűnt."
    }

    /** TreeDocs dokumentum vagy TreeSlides diasor közzététele a telefonról (a HTML-jükből). */
    private suspend fun publishStudio(args: JsonObject, studioKind: String): String {
        val id = args.s("id").trim()
        val slides = studioKind == StudioDocs.SLIDES
        val label = if (slides) "diasor" else "dokumentum"
        if (id.isBlank()) return "Add meg a(z) $label azonosítóját (id)."
        val title: String
        val html: String
        if (slides) {
            val d = StudioDocs.loadDeck(id) ?: return "Nincs ilyen TreeSlides diasor: $id. A tree_slides_list eszközzel megnézheted őket."
            title = d.title.ifBlank { "Diasor" }
            html = StudioDocs.renderDeckPrintHtml(d)
        } else {
            val d = StudioDocs.loadDoc(id) ?: return "Nincs ilyen TreeDocs dokumentum: $id. A tree_docs_list eszközzel megnézheted őket."
            title = d.title.ifBlank { "Dokumentum" }
            html = StudioDocs.renderDocHtml(d)
        }
        if (html.isBlank()) return "A(z) „$title” $label üres, nincs mit közzétenni."
        if (Publish.byteSize(html) > Publish.MAX_BYTES) return "Túl nagy (${fmtBytes(Publish.byteSize(html))}). Legfeljebb 9 MB tölthető fel a telefonról."
        val item = PhonePubItem(
            id = id, kind = if (slides) "slides" else "doc", title = title.take(Publish.MAX_TITLE),
            size = Publish.byteSize(html), updatedAt = System.currentTimeMillis()
        )
        val saved = runCatching {
            val path = PhonePub.saveHtml(id, html)
            val full = item.copy(sourcePath = path)
            PhonePub.save(full)
            full
        }.getOrElse { return "A helyi mentés nem sikerült: ${it.message}" }
        val r = runCatching { PhonePub.publishNow(saved, html, Db.settings.value.syncCode) }
        val out = r.getOrElse { return "Közzététel nem sikerült: ${Publish.friendlyError(it)}" }
        return "Közzétéve: $label „${out.title}” – v${out.version}, ${out.chunks} darab, ${fmtBytes(out.size)}\n${out.url}\n" +
            "A link telefonon és gépen is megnyílik, bárki számára."
    }

    private suspend fun unpublishStudio(args: JsonObject, studioKind: String): String {
        val slides = studioKind == StudioDocs.SLIDES
        val label = if (slides) "diasor" else "dokumentum"
        val id = args.s("id").trim()
        if (id.isBlank()) return "Add meg a(z) $label azonosítóját (id)."
        val kind = if (slides) "slides" else "doc"
        val item = PhonePub.ofKind(kind).firstOrNull { it.id == id } ?: return "A(z) „$id” $label nincs közzétéve."
        if (!item.published) return "A(z) „${item.title}” $label jelenleg nincs közzétéve – nincs mit visszavonni."
        val r = runCatching { PhonePub.unpublishNow(item, Db.settings.value.syncCode) }
        val out = r.getOrElse { return "A visszavonás nem sikerült: ${Publish.friendlyError(it)}" }
        return "Visszavontam a(z) „${out.title}” $label közzétételét. A link (${Pages.publicUrl(out.id)}) megszűnt, a $label megmaradt."
    }

    private fun listHtml(kind: String): String {
        val isGame = kind == "game"
        val local = PhonePub.ofKind(kind)
        val remote = runCatching { Pages.list(FirestoreClient(), Db.settings.value.syncCode) }.getOrNull()
        val sb = StringBuilder()
        sb.append(if (isGame) "Telefonról közzétett játékok (${local.size}):" else "Telefonról közzétett oldalak (${local.size}):")
        if (local.isEmpty()) sb.append("\n  – még nincs ilyen")
        else local.forEach { i ->
            sb.append("\n  • ${i.emoji.ifBlank { if (isGame) "🎮" else "🧩" }} ${i.title} – ${if (i.published) "közzétéve v${i.version}" else "piszkozat"}" +
                (if (i.published && i.url.isNotBlank()) " – ${i.url}" else "") + " [id: ${i.id}]")
        }
        sb.append("\n\nKözzétett ${if (isGame) "játékok" else "oldalak"} a netről:")
        if (remote == null) sb.append("\n  – nem érhető el a lista (nincs internet vagy nincs bejelentkezve)")
        else {
            val list = remote.filter { if (isGame) it.isGame else !it.isGame && !it.isTreed && !it.isApp }
            if (list.isEmpty()) sb.append("\n  – még nincs ilyen")
            else list.forEach { p ->
                sb.append("\n  • ${p.emoji.ifBlank { if (isGame) "🎮" else "🧩" }} ${p.title}${if (p.version > 0) " v${p.version}" else ""} – ${p.url}" +
                    (if (p.description.isNotBlank()) " – ${p.description.take(80)}" else ""))
            }
        }
        return sb.toString()
    }
}
