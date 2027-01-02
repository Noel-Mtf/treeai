package hu.treeai.android

import hu.treeai.android.apps.AppScreen
import hu.treeai.android.apps.AppSpec
import hu.treeai.android.apps.Apps
import hu.treeai.android.core.AppJson
import hu.treeai.android.core.Cards
import hu.treeai.android.pages.Pages
import hu.treeai.android.remote.FsDoc
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * TreeApps (0.4.6 / 1.0.15): a 6 sablon és 10 ötlet, a specifikáció normalizálása, a HTML
 * sablon kitöltése (assets/apps-preview.html), a leírásból induló app, a közzétett TreeApp
 * felismerése (kind = "app"), a sorrend, a kártya JSON és a chat-kártya beolvasása – hálózat nélkül.
 */
class AppsTest {
    private fun assetTemplate(): String {
        val candidates = listOf(
            File("src/main/assets/apps-preview.html"),
            File("app/src/main/assets/apps-preview.html"),
            File("../app/src/main/assets/apps-preview.html")
        )
        return candidates.firstOrNull { it.isFile }?.readText(Charsets.UTF_8)
            ?: error("Nem található az apps-preview.html asset")
    }

    private fun doc(id: String, map: Map<String, Any?>) = FsDoc(id, map)

    /* ------------------------------ sablonok, ötletek ------------------------------ */

    @Test fun sixTemplatesTenIdeasAndValidKinds() {
        assertEquals(6, Apps.TEMPLATES.size)
        assertEquals(10, Apps.IDEAS.size)
        assertEquals(6, Apps.TEMPLATES.map { it.id }.toSet().size)
        assertEquals(listOf("szokas", "bevasarlolista", "jegyzet", "edzes", "tanulokartya", "pomodoro"), Apps.TEMPLATES.map { it.id })
        assertEquals(Apps.ACCENTS.size, Apps.ACCENTS.toSet().size)
        assertEquals(8, Apps.ACCENTS.size)
        assertTrue(Apps.ACCENTS.all { Apps.isHex6(it) })
        for (t in Apps.TEMPLATES) {
            val spec = Apps.fromTemplate(t.id)!!
            assertEquals(t.spec.name, spec.name)
            assertTrue("${t.id}: nincs képernyő", spec.screens.isNotEmpty())
            assertTrue("${t.id}: érvénytelen típus", spec.screens.all { it.kind in Apps.SCREEN_KINDS })
            assertTrue("${t.id}: érvénytelen szín", Apps.isHex6(spec.accent))
            assertTrue("${t.id}: azonosító ütközés", spec.screens.map { it.id }.toSet().size == spec.screens.size)
            assertEquals(listOf("android", "windows", "ios"), spec.platforms)
        }
        assertNull(Apps.fromTemplate("nincs-ilyen"))
        assertNull(Apps.templateOf("nincs-ilyen"))
        // A szokáskövető: számláló (250 ml lépés), számláló, pipálható heti lista.
        val sz = Apps.fromTemplate("szokas")!!
        assertEquals(listOf("counter", "counter", "checklist"), sz.screens.map { it.kind })
        assertEquals(250, sz.screens[0].step)
        assertEquals("ml", sz.screens[0].unit)
        assertEquals(6, sz.screens[2].items.size)
        // A pomodoro: időzítő + feladatok.
        val po = Apps.fromTemplate("pomodoro")!!
        assertEquals(listOf("timer", "checklist"), po.screens.map { it.kind })
        assertTrue(Apps.IDEAS.all { it.emoji.isNotBlank() && it.title.isNotBlank() && it.prompt.contains("app", true) })
    }

    /* ------------------------------ normalizálás ------------------------------ */

    @Test fun normalizeSpecFillsDefaultsAndLimits() {
        val raw = AppSpec(name = "  ", tagline = "", emoji = "", accent = "nem-szin", screens = emptyList())
        val n = Apps.normalizeSpec(raw)
        assertEquals("Saját app", n.name)
        assertEquals("📱", n.emoji)
        assertEquals(Apps.defaultAccent("Saját app"), n.accent)
        assertTrue(Apps.isHex6(n.accent))
        assertEquals(1, n.screens.size)
        assertEquals("info", n.screens[0].kind)
        assertEquals("Kezdőképernyő", n.screens[0].title)
        assertEquals(listOf("android", "windows", "ios"), n.platforms)

        // Legfeljebb 8 képernyő, a cím 48 karakter, az ismeretlen típus „info” lesz.
        val many = AppSpec(
            name = "A".repeat(80), tagline = "T".repeat(200), accent = "#ABCDEF",
            screens = (1..12).map { AppScreen(title = "Képernyő $it", kind = "ismeretlen") }
        )
        val m = Apps.normalizeSpec(many)
        assertEquals(48, m.name.length)
        assertEquals(140, m.tagline.length)
        assertEquals(8, m.screens.size)
        assertTrue(m.screens.all { it.kind == "info" })
        assertEquals("#ABCDEF", m.accent)

        // Az ütköző azonosítók sorszámot kapnak, a pipálható lista üresen sem üres.
        val dup = Apps.normalizeSpec(
            AppSpec(
                name = "Teszt", accent = "#2563eb",
                screens = listOf(
                    AppScreen(id = "lista", title = "Egy", kind = "checklist", items = emptyList()),
                    AppScreen(id = "lista", title = "Kettő", kind = "checklist", items = listOf("  ", "Alma", "Körte"))
                )
            )
        )
        assertEquals(listOf("lista", "lista_2"), dup.screens.map { it.id })
        assertEquals(listOf("Első teendő", "Második teendő"), dup.screens[0].items)
        assertEquals(listOf("Alma", "Körte"), dup.screens[1].items)
    }

    /* ------------------------------ leírásból app ------------------------------ */

    @Test fun guessTemplateByKeywords() {
        assertEquals("pomodoro", Apps.guessTemplate("Készíts egy pomodoro időzítőt"))
        assertEquals("pomodoro", Apps.guessTemplate("fókusz timer szünettel"))
        assertEquals("bevasarlolista", Apps.guessTemplate("Bevásárlólista a hétre"))
        assertEquals("edzes", Apps.guessTemplate("Edzésnapló ismétlésszámlálóval"))
        assertEquals("tanulokartya", Apps.guessTemplate("Tanulókártyák vizsgára"))
        assertEquals("szokas", Apps.guessTemplate("Szokáskövető vízivással"))
        assertEquals("jegyzet", Apps.guessTemplate("Valami egészen más"))
    }

    @Test fun specFromPromptUsesTemplateTitleAndEmoji() {
        val a = Apps.specFromPrompt("Készíts egy szokáskövető appot: vízivás és lépések", "", "", "")
        assertEquals("Szokáskövető", a.name)
        assertEquals("💧", a.emoji)
        assertEquals(3, a.screens.size)
        assertEquals(Apps.defaultAccent("Szokáskövető"), a.accent)

        val b = Apps.specFromPrompt("", "pomodoro", "", "")
        assertEquals("Pomodoro", b.name)
        assertEquals(listOf("timer", "checklist"), b.screens.map { it.kind })
        assertEquals("🍅", b.emoji)

        val c = Apps.specFromPrompt("bármi", "bevasarlolista", "Heti lista", "🧺")
        assertEquals("Heti lista", c.name)
        assertEquals("🧺", c.emoji)
        assertEquals(2, c.screens.size)
        assertEquals(Apps.defaultAccent("Heti lista"), c.accent)

        // Ismeretlen leírás: a Jegyzetfüzet-sablon, de a saját címével és leírásával.
        val d = Apps.specFromPrompt("Készíts egy naplót a kertemről", "", "", "")
        assertEquals("Naplót a kertemről", d.name)
        assertTrue(d.tagline.contains("kertemről"))
        assertEquals(2, d.screens.size)

        // Érvénytelen sablon-azonosító: a leírás dönt.
        val e = Apps.specFromPrompt("edzés", "nincs-ilyen", "", "")
        assertEquals("Edzésnapló", e.name)
    }

    /* ------------------------------ HTML ------------------------------ */

    @Test fun specJsonIsValidAndEscapesHtml() {
        val spec = Apps.normalizeSpec(
            AppSpec(
                name = "</script><b>App</b>", tagline = "Idézet \"és\" <tag>", emoji = "🧪", accent = "#16a34a",
                screens = listOf(
                    AppScreen(id = "w", title = "Víz", icon = "💧", kind = "counter", unit = "ml", step = 250, start = 500, note = "jegyzet"),
                    AppScreen(id = "l", title = "Lista", kind = "checklist", items = listOf("A", "B")),
                    AppScreen(id = "n", title = "Jegyzet", kind = "notes", placeholder = "Ide írj…"),
                    AppScreen(id = "t", title = "Időzítő", kind = "timer", unit = "25 perc"),
                    AppScreen(id = "i", title = "Infó", kind = "info", text = "Szöveg")
                )
            )
        )
        val json = Apps.specJson(spec, "teszt-1234")
        assertFalse("A '<' nem szökhet el a script blokkba", json.contains("<"))
        assertTrue(json.contains("\\u003c/script>"))
        val obj = AppJson.parseToJsonElement(json).jsonObject
        assertEquals("teszt-1234", obj["id"]!!.jsonPrimitive.content)
        assertEquals(spec.name, obj["name"]!!.jsonPrimitive.content)
        assertEquals("#16a34a", obj["accent"]!!.jsonPrimitive.content)
        val screens = obj["screens"]!!.let { it as kotlinx.serialization.json.JsonArray }
        assertEquals(5, screens.size)
        val w = screens[0].jsonObject
        assertEquals("counter", w["kind"]!!.jsonPrimitive.content)
        assertEquals("250", w["step"]!!.jsonPrimitive.content)
        assertEquals("500", w["start"]!!.jsonPrimitive.content)
        assertEquals("jegyzet", w["note"]!!.jsonPrimitive.content)
        assertEquals("Lista", screens[1].jsonObject["title"]!!.jsonPrimitive.content)
        assertEquals(3, obj["platforms"]!!.let { it as kotlinx.serialization.json.JsonArray }.size)
        // Azonosító nélkül nincs id mező.
        val noId = AppJson.parseToJsonElement(Apps.specJson(spec)).jsonObject
        assertNull(noId["id"])
    }

    @Test fun renderFillsRealAssetWithoutLeftoverPlaceholders() {
        val tpl = assetTemplate()
        assertTrue(tpl.contains("{{SPEC_JSON}}"))
        assertTrue(tpl.contains("{{TITLE}}"))
        assertTrue(tpl.contains("{{ACCENT}}"))
        assertTrue(tpl.contains("{{BODY_CLASS}}"))
        val spec = Apps.fromTemplate("szokas")!!
        val html = Apps.render(tpl, spec, window = true, id = "szokas-1a2b")
        assertFalse(html.contains("{{TITLE}}") || html.contains("{{ACCENT}}") || html.contains("{{BODY_CLASS}}") || html.contains("{{CAPTION}}") || html.contains("{{SPEC_JSON}}"))
        assertTrue(html.contains("<title>Szokáskövető</title>"))
        assertTrue(html.contains("--accent:#0891b2") || html.contains("--accent: #0891b2"))
        assertTrue(html.contains("body class=\"window\""))
        assertTrue(html.contains("window.__APP_SPEC__"))
        // A beágyazott spec JSON valódi JSON, és a képernyők benne vannak.
        val m = Regex("window\\.__APP_SPEC__\\s*=\\s*(\\{.*?\\});</script>", RegexOption.DOT_MATCHES_ALL).find(html)
        assertNotNull("Nincs __APP_SPEC__ a kész HTML-ben", m)
        val obj = AppJson.parseToJsonElement(m!!.groupValues[1]).jsonObject
        assertEquals("Szokáskövető", obj["name"]!!.jsonPrimitive.content)
        assertEquals(3, (obj["screens"] as kotlinx.serialization.json.JsonArray).size)
        // A telefonkeret módban a body class "preview".
        val framed = Apps.render(tpl, spec, window = false, caption = "Előnézet")
        assertTrue(framed.contains("body class=\"preview\""))
        assertTrue(framed.contains("Előnézet"))
    }

    @Test fun previewHtmlWorksWithoutAssetToo() {
        // Teszt környezetben nincs Android Context: az asset helyett a beépített minimális sablon fut, de működik.
        val spec = Apps.fromTemplate("bevasarlolista")!!
        val html = Apps.previewHtml(spec, window = true, id = "lista-9f9f")
        assertTrue(html.contains("window.__APP_SPEC__"))
        assertTrue(html.contains("Bevásárlólista"))
        assertFalse(html.contains("{{SPEC_JSON}}"))
        assertTrue(Apps.htmlHash(html).length == 16)
        assertEquals(Apps.htmlHash(html), Apps.htmlHash(Apps.previewHtml(spec, window = true, id = "lista-9f9f")))
        assertTrue(Apps.htmlHash(html) != Apps.htmlHash(html + " "))
    }

    @Test fun escapeHtmlCoversSpecialCharacters() {
        assertEquals("&lt;a&gt; &amp; &quot;b&quot;", Apps.escapeHtml("<a> & \"b\""))
        assertEquals("arvizturo-tukorfurogep", Apps.slug("Árvíztűrő tükörfúrógép"))
        assertEquals("kerti-naplo", Apps.slug("Kerti napló"))
        assertEquals("app", Apps.slug("   "))
        assertEquals("app", Apps.slug(null))
        assertTrue(Apps.slug("a".repeat(100)).length <= 40)
        // A hash ugyanaz, mint a laptopos hash(s): (h << 5) - h + c.
        assertEquals(0, Apps.hash(""))
        assertEquals('a'.code, Apps.hash("a"))
        assertEquals(31 * 'a'.code + 'b'.code, Apps.hash("ab"))
    }

    @Test fun newAppIdIsSlugPlusFourHex() {
        val id = Apps.newAppId("Víznapló", kotlin.random.Random(7))
        assertTrue(id, Regex("^[a-z0-9-]+-[0-9a-f]{4}$").matches(id))
        assertTrue(id.startsWith("viznaplo-"))
        val other = Apps.newAppId("Víznapló", kotlin.random.Random(8))
        assertTrue(id != other)
        // Az ismételhető véletlen ugyanazt adja.
        assertEquals(id, Apps.newAppId("Víznapló", kotlin.random.Random(7)))
    }

    /* ------------------------------ Firestore dokumentumok ------------------------------ */

    private fun appDoc(id: String, title: String, extra: Map<String, Any?> = emptyMap()) =
        doc(id, mapOf("title" to title, "published" to true, "kind" to "app", "version" to 2L, "chunks" to 1L) + extra)

    @Test fun fromDocOnlyAcceptsApps() {
        val a = Apps.fromDoc(
            appDoc("szokaskoveto-a3f9", "Szokáskövető", mapOf(
                "description" to "Napi szokások", "appName" to "Szokáskövető", "appId" to "szokaskoveto",
                "emoji" to "💧", "accent" to "#0891b2", "screens" to 3L, "size" to 12_000L,
                "publishedAt" to 1000L, "updatedAt" to 2000L
            )), ""
        )
        assertNotNull(a)
        val x = a!!
        assertEquals("szokaskoveto-a3f9", x.id)
        assertEquals("szokaskoveto", x.appId)
        assertEquals("Szokáskövető", x.name)
        assertEquals("Napi szokások", x.description)
        assertEquals("💧", x.emoji)
        assertEquals("#0891b2", x.accent)
        assertEquals(3, x.screens)
        assertEquals(2, x.version)
        assertEquals("https://treeai-app.web.app/pages/szokaskoveto-a3f9", x.url)
        assertTrue(x.mine)

        // Hiányzó mezők: appId = id, appName = title, emoji 📱, szín az alap, képernyő 0.
        val d = Apps.fromDoc(doc("sajat-1", mapOf("title" to "Saját", "published" to true, "kind" to "app", "accent" to "piros")), "")!!
        assertEquals("sajat-1", d.appId)
        assertEquals("Saját", d.name)
        assertEquals("📱", d.emoji)
        assertEquals("#2563eb", d.accent)
        assertEquals(0, d.screens)
        assertEquals(0, d.version)

        // Nem app: weboldal, játék, TreeD, piszkozat – egyik sem TreeApp.
        assertNull(Apps.fromDoc(doc("oldal-1", mapOf("title" to "Oldal", "published" to true)), ""))
        assertNull(Apps.fromDoc(doc("jatek-1", mapOf("title" to "Játék", "published" to true, "kind" to "game")), ""))
        assertNull(Apps.fromDoc(doc("modell-1", mapOf("title" to "Modell", "published" to true, "kind" to "treed")), ""))
        assertNull(Apps.fromDoc(appDoc("piszkozat-1", "Piszkozat", mapOf("published" to false)), ""))
        assertNull(Apps.fromDoc(doc("ures-1", emptyMap()), ""))
    }

    @Test fun visibleOrdersMineThenUnownedThenOthers() {
        val code = "Kert-2026"
        val mine = Pages.ownerHash(code)
        val docs = listOf(
            appDoc("idegen-1", "Idegen", mapOf("owner" to "más", "updatedAt" to 9000L)),
            appDoc("sajat-regi", "Saját régi", mapOf("owner" to mine, "updatedAt" to 1000L)),
            appDoc("gazdatlan", "Gazdátlan", mapOf("owner" to "", "updatedAt" to 5000L)),
            appDoc("sajat-uj", "Saját új", mapOf("owner" to mine, "updatedAt" to 3000L)),
            appDoc("piszkozat", "Piszkozat", mapOf("published" to false, "updatedAt" to 99999L))
        )
        val list = Apps.visible(docs, code)
        assertEquals(listOf("sajat-uj", "sajat-regi", "gazdatlan", "idegen-1"), list.map { it.id })
        assertTrue(list[0].mine)
        assertTrue(list[1].mine)
        assertFalse(list[2].mine)
        assertFalse(list[3].mine)
        // Szinkronkód nélkül mindenki „saját” (nincs tulajdonosjelölő).
        val noCode = Apps.visible(docs, "")
        assertEquals(4, noCode.size)
        assertTrue(noCode.all { it.mine })
    }

    @Test fun metaLineShareTextCountLineAndCardJson() {
        val a = Apps.fromDoc(
            appDoc("szokas-1", "Szokáskövető", mapOf(
                "description" to "Napi szokások", "emoji" to "💧", "accent" to "#0891b2", "screens" to 3L,
                "size" to 12_000L, "publishedAt" to System.currentTimeMillis() - 60_000L, "owner" to Pages.ownerHash("K-1")
            )), "K-1"
        )!!
        val meta = Apps.metaLine(a)
        assertTrue(meta, meta.startsWith("v2 · 3 képernyő · 11.7 KB · közzétéve"))
        assertEquals("💧 Szokáskövető\nNapi szokások\nhttps://treeai-app.web.app/pages/szokas-1", Apps.shareText(a))
        assertEquals("1 app · 1 saját", Apps.countLine(listOf(a), "K-1"))
        assertEquals("1 app", Apps.countLine(listOf(a), ""))
        assertEquals("0 app", Apps.countLine(emptyList(), "K-1"))

        val card = Apps.appCardJson("szokas-1", "Szokáskövető", "💧", "Napi szokások", "#0891b2", 3, "https://treeai-app.web.app/pages/szokas-1", true, 2, 1234L)
        val obj = AppJson.parseToJsonElement(card).jsonObject
        assertEquals("app", obj["type"]!!.jsonPrimitive.content)
        assertEquals("szokas-1", obj["id"]!!.jsonPrimitive.content)
        assertEquals("Szokáskövető", obj["title"]!!.jsonPrimitive.content)
        assertEquals("💧", obj["emoji"]!!.jsonPrimitive.content)
        assertEquals("3", obj["screens"]!!.jsonPrimitive.content)
        assertEquals("true", obj["published"]!!.jsonPrimitive.content)
        assertEquals("2", obj["version"]!!.jsonPrimitive.content)
        assertEquals(3, (obj["platforms"] as kotlinx.serialization.json.JsonArray).size)
        // A chat-kártya visszaolvasása ugyanazt adja.
        val parsed = Cards.parseApp(card)
        assertNotNull(parsed)
        val p = parsed!!
        assertEquals("szokas-1", p.id)
        assertEquals("Szokáskövető", p.title)
        assertEquals("💧", p.emoji)
        assertEquals("Napi szokások", p.description)
        assertEquals("#0891b2", p.accent)
        assertEquals(3, p.screens)
        assertEquals("https://treeai-app.web.app/pages/szokas-1", p.url)
        assertTrue(p.published)
        assertEquals(2, p.version)
        assertEquals(1234L, p.updatedAt)
        assertEquals(listOf("android", "windows", "ios"), p.platforms)
        assertEquals(card, Apps.appCardJson("szokas-1", "Szokáskövető", "💧", "Napi szokások", "#0891b2", 3, "https://treeai-app.web.app/pages/szokas-1", true, 2, 1234L))
        // Hibás szín nem kerül a kártyába.
        assertTrue(Apps.appCardJson("x", "X", "", "", "nem-szin", 0).contains("\"accent\":\"#2563eb\""))
        assertTrue(Apps.appCardJson("x", "X").contains("\"emoji\":\"📱\""))
    }

    /* ------------------------------ chat-kártya ------------------------------ */

    @Test fun cardsParseAppHandlesMissingAndBadValues() {
        // published hiányában az URL dönt.
        val p = Cards.parseApp("""{"type":"app","id":"a-1","title":"App","url":"https://treeai-app.web.app/pages/a-1"}""")!!
        assertTrue(p.published)
        assertEquals("#2563eb", p.accent)
        assertEquals("📱", p.emoji)
        assertFalse(Cards.parseApp("""{"type":"app","id":"a-2","title":"App"}""")!!.published)
        // title nélkül az id lesz a cím; id és cím nélkül nincs kártya.
        assertEquals("b-1", Cards.parseApp("""{"type":"app","id":"b-1"}""")!!.title)
        assertNull(Cards.parseApp("""{"type":"app"}"""))
        // Más típus nem app-kártya.
        assertNull(Cards.parseApp("""{"type":"chart","id":"a","title":"x"}"""))
        assertNull(Cards.parseApp("""{"id":"a","title":"x"}"""))
        assertNull(Cards.parseApp("nem json"))
        // Rossz platformtípus: alapértelmezett lista.
        val q = Cards.parseApp("""{"type":"app","id":"c","title":"C","platforms":["android","web"]}""")!!
        assertEquals(listOf("android", "web"), q.platforms)
        // A platform-feliratok.
        assertEquals("Android", hu.treeai.android.ui.platformLabel("android"))
        assertEquals("Windows", hu.treeai.android.ui.platformLabel("windows"))
        assertEquals("iOS", hu.treeai.android.ui.platformLabel("ios"))
    }

    @Test fun appToolsDefinitionsAreComplete() {
        val defs = hu.treeai.android.agent.AppsTools.definitions()
        assertEquals(16, defs.size)
        assertEquals(
            listOf("create_app", "build_app", "install_app", "list_apps", "publish_app", "unpublish_app", "delete_app", "publish_page", "unpublish_page", "list_pages", "publish_game", "unpublish_game", "tree_docs_publish", "tree_docs_unpublish", "tree_slides_publish", "tree_slides_unpublish"),
            defs.map { it.name }
        )
        assertTrue(defs.all { it.description.isNotBlank() && it.parameters.isNotEmpty() })
        val create = defs.first { it.name == "create_app" }
        val obj: JsonObject = create.parameters
        val props = obj["properties"]!!.jsonObject
        assertTrue(props.containsKey("prompt") && props.containsKey("template"))
    }
}
