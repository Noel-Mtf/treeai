package hu.treeai.android

import hu.treeai.android.mcp.Connector
import hu.treeai.android.mcp.ConnectorOAuth
import hu.treeai.android.mcp.ConnectorStatus
import hu.treeai.android.mcp.Connectors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ConnectorsTest {
    private val sampleJson = """
    {"version":2,"generatedAt":"2026-12-30T16:00:00.000Z","count":3,"stats":{"total":3},
     "categories":["kommunikáció","produktivitás","pénzügy"],
     "connectors":[
       {"id":"gmail","name":"Gmail","title":"Gmail","description":"Levelek olvasása és küldése.","category":"kommunikáció","url":"https://gmailmcp.googleapis.com/mcp/v1","transport":"http","auth":"oauth","manualClient":true,"website":"https://workspace.google.com/gmail/","featured":true,"source":"curated","status":{"http":401,"reachable":true,"oauth":true,"dcr":false,"checkedAt":"2026-12-30T16:04:01.359Z"},"oauth":{"issuer":"https://accounts.google.com","scopes":["https://www.googleapis.com/auth/gmail.readonly"]}},
       {"id":"github","name":"GitHub","title":"GitHub","description":"Repók, hibajegyek és pull requestek kezelése.","category":"fejlesztés","url":"https://api.githubcopilot.com/mcp/","transport":"http","auth":"oauth","manualClient":false,"website":"https://github.com","featured":true,"source":"curated","status":{"http":401,"reachable":true,"oauth":true,"dcr":true,"checkedAt":"2026-12-30T16:04:01.359Z"},"oauth":{"issuer":"https://github.com/login/oauth","scopes":[]}},
       {"id":"com-pelda-apikey","name":"Példa API","title":"Példa API","description":"Hivatalos MCP Registry-bejegyzés (angol leírás): Example price monitoring with an API key.","category":"pénzügy","url":"https://pelda.example/mcp","transport":"http","auth":"apikey","manualClient":false,"website":"https://pelda.example","featured":false,"source":"registry","status":{"http":401,"reachable":true,"oauth":false,"dcr":false,"checkedAt":"2026-12-30T16:29:51.861Z","oauthNote":"API-kulcs szükséges"}}
     ]}
    """.trimIndent()

    private val all = Connectors.parse(sampleJson).connectors

    @Test fun parseReadsFieldsAndIgnoresUnknown() {
        assertEquals(3, all.size)
        val g = Connectors.get(all, "gmail")!!
        assertEquals("Gmail", g.label)
        assertEquals("oauth", g.auth)
        assertTrue(g.manualClient)
        assertTrue(g.featured)
        assertEquals("https://accounts.google.com", g.oauth.issuer)
        assertTrue(g.status.reachable)
        assertEquals("", g.status.oauthError)
        val p = Connectors.get(all, "com-pelda-apikey")!!
        assertEquals("registry", p.source)
        assertEquals("", p.oauth.issuer)
        assertTrue(p.description.contains("angol leírás"))
    }

    @Test fun normRemovesAccentsAndLowercases() {
        assertEquals("keresese", Connectors.norm("Keresése"))
        assertEquals("arvizturo tukorfurogep", Connectors.norm("Árvíztűrő tükörfúrógép"))
        assertEquals("gmail", Connectors.norm("  GMAIL "))
        assertEquals("", Connectors.norm("   "))
    }

    @Test fun scoreRanksNameBeforeDescription() {
        val g = Connectors.get(all, "gmail")!!
        val p = Connectors.get(all, "com-pelda-apikey")!!
        assertEquals(100, Connectors.score(g, "gmail"))
        assertEquals(80, Connectors.score(g, "gma"))
        assertTrue(Connectors.score(p, "pénzügy") == 30)
        assertTrue(Connectors.score(p, "monitoring") == 20)
        assertTrue(Connectors.score(p, "pelda.example") == 10)
        assertEquals(0, Connectors.score(p, "nincsmeg"))
        assertEquals(1, Connectors.score(p, ""))
    }

    @Test fun filterByQueryCategoryFeaturedAndAuth() {
        assertEquals(listOf("gmail"), Connectors.filter(all, query = "gmail").map { it.id })
        // ékezet nélkül is megtalálja az ékezetes szót („levelek” a leírásban)
        assertEquals(listOf("gmail"), Connectors.filter(all, query = "levelek").map { it.id })
        assertEquals(setOf("gmail", "github"), Connectors.filter(all, featuredOnly = true).map { it.id }.toSet())
        assertEquals(listOf("com-pelda-apikey"), Connectors.filter(all, category = "pénzügy").map { it.id })
        assertEquals(listOf("github", "gmail"), Connectors.filter(all, auth = "oauth").map { it.id })
        assertEquals(listOf("com-pelda-apikey"), Connectors.filter(all, auth = "apikey").map { it.id })
        assertEquals(1, Connectors.filter(all, limit = 1).size)
        assertEquals(3, Connectors.filter(all, limit = 0).size)
        // a kiemeltek előre kerülnek azonos pontszámnál
        val res = Connectors.filter(all, query = "p")
        assertTrue(res.isNotEmpty())
    }

    @Test fun categoriesAndStats() {
        val cats = Connectors.categories(all)
        assertEquals(setOf("kommunikáció", "fejlesztés", "pénzügy"), cats.map { it.first }.toSet())
        val st = Connectors.stats(all)
        assertEquals(3, st.total)
        assertEquals(2, st.oauth)
        assertEquals(1, st.dcr)
        assertEquals(1, st.manualClient)
        assertEquals(1, st.apikey)
        assertEquals(0, st.none)
        assertEquals(2, st.featured)
        assertEquals(1, st.categories["pénzügy"])
    }

    @Test fun unreachableEntriesAreNotCountedInStats() {
        val unreachable = listOf(Connectors.get(all, "gmail")!!.copy(status = ConnectorStatus(http = 0, reachable = false)))
        val st = Connectors.stats(unreachable)
        assertEquals(0, st.total)
    }

    @Test fun authLabels() {
        val g = Connectors.get(all, "gmail")!!
        val gh = Connectors.get(all, "github")!!
        val p = Connectors.get(all, "com-pelda-apikey")!!
        assertEquals("Saját kliens-azonosító", Connectors.authLabel(g))
        assertEquals("Bejelentkezés böngészőben", Connectors.authLabel(gh))
        assertEquals("API-kulcs", Connectors.authLabel(p))
        val none = p.copy(auth = "none")
        assertEquals("Kulcs nélkül", Connectors.authLabel(none))
        assertTrue(Connectors.authHint(g).contains("saját OAuth"))
        assertTrue(Connectors.authHint(gh).contains("automatikus kliensregisztrációval"))
        assertTrue(Connectors.authHint(p).contains("API-kulcs"))
    }

    @Test fun toServerCarriesAuthSettingsButNoSecrets() {
        val g = Connectors.get(all, "gmail")!!
        val s = Connectors.toServer(g)
        assertEquals("mcp-gmail", s.id)
        assertEquals("Gmail", s.name)
        assertEquals("https://gmailmcp.googleapis.com/mcp/v1", s.url)
        assertEquals("oauth", s.authType)
        assertEquals("gmail", s.connectorId)
        assertEquals("https://accounts.google.com", s.issuer)
        assertEquals("https://workspace.google.com/gmail/", s.website)
        assertFalse("saját kliens → nincs DCR", s.useDcr)
        assertEquals("", s.clientId)
        assertTrue(s.enabled)
        assertTrue(Connectors.isConnected(listOf(s), g))
        assertFalse(Connectors.isConnected(emptyList(), g))

        val gh = Connectors.toServer(Connectors.get(all, "github")!!)
        assertTrue("automatikus kliens → DCR", gh.useDcr)
        val p = Connectors.toServer(Connectors.get(all, "com-pelda-apikey")!!)
        assertEquals("apikey", p.authType)
        assertEquals("Authorization", p.apiKeyHeader)
        assertEquals("Bearer ", p.apiKeyPrefix)
    }

    /* ---------------------- 1.0.6 – Google Workspace és gyűjtemények ---------------------- */

    @Test fun familyScoresAndFilters() {
        val g = Connectors.get(all, "gmail")!!.copy(family = "Google Workspace")
        val gh = Connectors.get(all, "github")!!
        val p = Connectors.get(all, "com-pelda-apikey")!!
        assertEquals(50, Connectors.score(g, "workspace"))
        assertEquals(50, Connectors.score(g, "google workspace"))
        assertEquals(0, Connectors.score(gh, "workspace"))
        val list = listOf(g, gh, p)
        assertEquals(listOf("gmail"), Connectors.filter(list, family = "Google Workspace").map { it.id })
        // a szűrő ékezet- és kisbetű-független
        assertEquals(listOf("gmail"), Connectors.filter(list, family = "google workspace").map { it.id })
        assertEquals(3, Connectors.filter(list, family = "").size)
        // a kereső a gyűjtemény nevére is talál
        assertTrue(Connectors.filter(list, query = "workspace").any { it.id == "gmail" })
        assertEquals(listOf("Google Workspace" to 1), Connectors.families(list))
        assertEquals(listOf("Google Workspace" to 1), Connectors.families(list, listOf("Google Workspace")))
        assertEquals(emptyList<Pair<String, Int>>(), Connectors.families(listOf(gh, p)))
    }

    @Test fun builtinClientIsDerivedFromGoogleEndpoint() {
        val g = Connectors.get(all, "gmail")!!
        assertEquals("google", g.builtinClient)
        assertEquals("google", Connectors.builtinClientOf(g.copy(url = "https://docsmcp.googleapis.com/mcp/v1")))
        assertEquals("", Connectors.get(all, "github")!!.builtinClient)             // nem Google végpont
        assertEquals("", Connectors.get(all, "com-pelda-apikey")!!.builtinClient)   // nem OAuth
        assertEquals("", Connectors.builtinClientOf(g.copy(manualClient = false)))  // nincs saját kliens jelölés
        assertEquals("", Connectors.builtinClientOf(g.copy(url = "https://evil-googleapis.com/mcp"))) // nem googleapis.com
        // a kártya címkéje és súgója a beépített klienssel
        assertEquals("Saját kliens-azonosító", Connectors.authLabel(g))
        assertEquals("Beépített Google kliens", Connectors.authLabel(g, builtinAvailable = true))
        assertTrue(Connectors.authHint(g, builtinAvailable = true).contains("beépített Google OAuth kliens"))
        assertTrue(Connectors.authHint(g).contains("saját OAuth"))
    }

    @Test fun toServerCarriesScopeAndBuiltinClient() {
        val g = Connectors.get(all, "gmail")!!.copy(
            family = "Google Workspace",
            oauth = ConnectorOAuth(
                "https://accounts.google.com",
                listOf("https://www.googleapis.com/auth/gmail.readonly"),
                listOf("https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send")
            )
        )
        val s = Connectors.toServer(g)
        assertEquals("https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send", s.scope)
        assertEquals("google", s.builtinClient)
        assertFalse(s.useOwnClient)
        // ha nincs requestScopes, a scopes megy kérésként
        val plain = Connectors.toServer(Connectors.get(all, "gmail")!!)
        assertEquals("https://www.googleapis.com/auth/gmail.readonly", plain.scope)
        assertEquals("google", plain.builtinClient)
        // a saját kliens űrlapon mentett kliens jelölése
        assertTrue(plain.copy(useOwnClient = true, clientId = "sajat-123").useOwnClient)
    }

    /* -------------------------- a valódi, beépített katalógus -------------------------- */

    private fun assetFile(): File {
        val candidates = listOf(
            File("src/main/assets/connectors.json"),
            File("app/src/main/assets/connectors.json"),
            File("../app/src/main/assets/connectors.json")
        )
        return candidates.firstOrNull { it.exists() } ?: error("Nem található az assets/connectors.json (munkahely: ${File(".").absolutePath})")
    }

    @Test fun bundledCatalogHasAtLeast200ValidConnectors() {
        val file = assetFile()
        assertTrue("a katalógus legalább 100 kB", file.length() > 100_000)
        val parsed = Connectors.parse(file.readText())
        val list = parsed.connectors
        assertTrue("legalább 200 bejegyzés (van: ${list.size})", list.size >= 200)
        assertEquals(list.size, list.map { it.id }.distinct().size)
        for (c in list) {
            assertTrue("${c.id}: nincs URL", c.url.startsWith("http"))
            assertTrue("${c.id}: nincs kategória", c.category.isNotBlank())
            assertTrue("${c.id}: ismeretlen auth: ${c.auth}", c.auth in setOf("oauth", "apikey", "none"))
            assertTrue("${c.id}: nincs név", c.label.isNotBlank())
            assertTrue("${c.id}: ismeretlen forrás", c.source in setOf("curated", "registry"))
        }
        val st = Connectors.stats(list)
        assertEquals(list.count { it.status.reachable }, st.total)
        assertEquals(list.count { it.auth == "oauth" && it.status.reachable }, st.oauth)
        assertEquals(list.count { it.auth == "apikey" && it.status.reachable }, st.apikey)
        assertEquals(list.count { it.auth == "none" && it.status.reachable }, st.none)
        assertEquals(st.oauth + st.apikey + st.none, st.total)
        assertTrue("legalább 10 kategória", st.categories.size >= 10)
        assertTrue("legalább 20 kiemelt", st.featured >= 20)
        assertTrue("van Gmail", list.any { it.id == "gmail" })
        assertTrue("van GitHub", list.any { it.id == "github" })
    }

    @Test fun bundledCatalogSearchWorks() {
        val list = Connectors.parse(assetFile().readText()).connectors
        val gmail = Connectors.filter(list, query = "gmail", limit = 5)
        assertTrue(gmail.any { it.id == "gmail" })
        val naptar = Connectors.filter(list, query = "naptar", limit = 20) // ékezet nélkül: naptár
        assertTrue("van találat a naptár szóra", naptar.isNotEmpty())
        val featured = Connectors.filter(list, featuredOnly = true, limit = 0)
        assertTrue(featured.isNotEmpty())
        assertTrue(featured.all { it.featured })
        val fejlesztes = Connectors.filter(list, category = "fejlesztés", limit = 0)
        assertTrue(fejlesztes.isNotEmpty())
        assertTrue(fejlesztes.all { it.category == "fejlesztés" })
        assertTrue(Connectors.filter(list, query = "zzzzzz-nincs-ilyen-xyz", limit = 5).isEmpty())
    }

    @Test fun bundledGoogleWorkspaceFamilyIsComplete() {
        val parsed = Connectors.parse(assetFile().readText())
        val list = parsed.connectors
        assertEquals(mapOf("Google Workspace" to 11), parsed.families)
        val fam = Connectors.families(list, parsed.families.keys.toList())
        assertEquals("Google Workspace" to 11, fam.first()) // a fájlban megadott sorrend: elöl
        val ws = Connectors.filter(list, family = "Google Workspace", limit = 0)
        assertEquals(11, ws.size)
        assertEquals(
            setOf("gmail", "google-drive", "google-calendar", "google-contacts", "google-chat", "google-docs",
                "google-sheets", "google-slides", "google-tasks", "google-meet", "google-keep"),
            ws.map { it.id }.toSet()
        )
        for (c in ws) {
            assertTrue("${c.id}: nincs kiemelve", c.featured)
            assertEquals("oauth", c.auth)
            assertTrue("${c.id}: nem saját kliens", c.manualClient)
            assertEquals("google", c.builtinClient)
            assertTrue("${c.id}: nincs kért scope", c.requestScope.isNotBlank())
            assertEquals("https://accounts.google.com", c.oauth.issuer)
            assertTrue("${c.id}: nem a Google hivatalos végpontja", c.url.startsWith("https://") && c.url.endsWith(".googleapis.com/mcp/v1"))
            val s = Connectors.toServer(c)
            assertEquals(c.requestScope, s.scope)
            assertEquals("google", s.builtinClient)
            assertFalse("${c.id}: nem lehet DCR", s.useDcr)
        }
        // a hat új Google Workspace szerver hivatalos végpontja
        assertEquals("https://docsmcp.googleapis.com/mcp/v1", Connectors.get(list, "google-docs")!!.url)
        assertEquals("https://sheetsmcp.googleapis.com/mcp/v1", Connectors.get(list, "google-sheets")!!.url)
        assertEquals("https://slidesmcp.googleapis.com/mcp/v1", Connectors.get(list, "google-slides")!!.url)
        assertEquals("https://tasksmcp.googleapis.com/mcp/v1", Connectors.get(list, "google-tasks")!!.url)
        assertEquals("https://meetmcp.googleapis.com/mcp/v1", Connectors.get(list, "google-meet")!!.url)
        assertEquals("https://keepmcp.googleapis.com/mcp/v1", Connectors.get(list, "google-keep")!!.url)
        // a Docs a documents + drive jogot kéri (dokumentum létrehozása és olvasása)
        val docsScope = Connectors.get(list, "google-docs")!!.requestScope
        assertTrue(docsScope.contains("https://www.googleapis.com/auth/documents"))
        assertTrue(docsScope.contains("https://www.googleapis.com/auth/drive.readonly") || docsScope.contains("https://www.googleapis.com/auth/drive.file"))
        // a Meet és a Keep leírása figyelmeztet: a Cloud projektben külön engedélyezni kell
        assertTrue(Connectors.get(list, "google-meet")!!.description.contains("engedélyezni kell"))
        assertTrue(Connectors.get(list, "google-keep")!!.description.contains("engedélyezni kell"))
        // keresés a gyűjtemény nevére
        val found = Connectors.filter(list, query = "workspace", limit = 0)
        assertTrue("találat a workspace szóra: ${found.size}", found.size >= 11)
        assertTrue(found.any { it.id == "google-docs" })
        val st = Connectors.stats(list)
        assertTrue("beépített Google klienssel: ${st.builtinGoogle}", st.builtinGoogle >= 11)
        assertEquals(11, st.families["Google Workspace"])
    }
}
