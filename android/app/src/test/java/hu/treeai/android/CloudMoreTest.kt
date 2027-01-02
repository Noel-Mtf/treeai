package hu.treeai.android

import hu.treeai.android.data.Db
import hu.treeai.android.mcp.McpOAuth
import hu.treeai.android.mcp.OAuthEntry
import hu.treeai.android.model.McpServer
import hu.treeai.android.model.ScheduleItem
import hu.treeai.android.model.Settings
import hu.treeai.android.remote.FirestoreException
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.RelayCrypto
import hu.treeai.android.shop.ShopProfile
import hu.treeai.android.shop.ShopProfileData
import hu.treeai.android.sync.CloudMore
import hu.treeai.android.sync.CloudNotes
import hu.treeai.android.sync.MoreAdapter
import hu.treeai.android.sync.MoreForeign
import hu.treeai.android.sync.MORE_ADAPTERS
import hu.treeai.android.core.AppJson
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class CloudMoreTest {
    private fun local(id: String, at: Long, text: String = "helyi") = CloudMore.Local(id, at, buildJsonObject { put("id", JsonPrimitive(id)); put("name", JsonPrimitive(text)) })
    private fun remote(id: String, at: Long, device: String = "desktop", deleted: Boolean = false, text: String = "távoli") = CloudMore.Remote("agents__$id", id, "agents", at, deleted, device, "ut-$at", CloudMore.payload("agents", id, buildJsonObject { put("id", JsonPrimitive(id)); put("name", JsonPrimitive(text)) }, at, deleted))

    @Test fun syncIdAndPathMatchNotesProtocol() { val c = "árvíztűrő 42"; assertEquals(CloudMore.syncId(c), CloudMore.syncId(" $c ")); assertEquals("treeaiNotes/${CloudMore.syncId(c)}/more", CloudMore.path(c)); assertEquals("agents__a", CloudMore.docIdFor("agents", "a")); assertEquals("prefs", CloudMore.docIdFor("prefs", "prefs", true)) }
    @Test fun parseAndPayloadShape() { assertEquals("agents" to "a", CloudMore.parseDocId("agents__a")); val p = CloudMore.payload("agents", "a", buildJsonObject { put("name", JsonPrimitive("x")) }, 12); assertEquals(2L, p["v"]!!.jsonPrimitive.long); assertEquals("agents", p["item"]!!.jsonPrimitive.content); assertFalse(p.containsKey("deleted")) }
    @Test fun newerRemoteIsApplied() { val p = CloudMore.planItem("agents", listOf(local("a", 10)), mapOf(), listOf(remote("a", 11)), 20); assertTrue(p.ops.any { it.type == "apply" }); assertFalse(p.ops.any { it.type == "push" }) }
    @Test fun newerLocalIsPushed() { val p = CloudMore.planItem("agents", listOf(local("a", 20)), mapOf(), listOf(remote("a", 11)), 30); assertTrue(p.ops.any { it.type == "push" }) }
    @Test fun equalTimeAndroidTakesDesktopValue() { val p = CloudMore.planItem("agents", listOf(local("a", 10, "telefon")), mapOf(), listOf(remote("a", 10, "desktop", false, "laptop")), 20); assertTrue(p.ops.any { it.type == "apply" }); assertFalse(p.ops.any { it.type == "push" }) }
    @Test fun deletedRemoteRemovesLocal() { val p = CloudMore.planItem("agents", listOf(local("a", 10)), mapOf(), listOf(remote("a", 11, deleted = true)), 20); assertTrue(p.ops.any { it.type == "remove" }) }
    @Test fun missingLocalCreatesTombstoneAndRecreatedRecordCanWin() { val p = CloudMore.planItem("agents", emptyList(), mapOf("a" to CloudMore.Entry(20, 0)), emptyList(), 20); assertTrue(p.ops.any { it.type == "push" && it.deleted }); val q = CloudMore.planItem("agents", listOf(local("a", 30, "új")), mapOf("a" to CloudMore.Entry(20, 20)), listOf(remote("a", 20, deleted = true)), 30); assertTrue(q.ops.any { it.type == "push" && !it.deleted }) }
    @Test fun unsupportedTypesAreNotAdaptersAndSizeLimitIsDefined() { assertEquals(setOf("agents","team","schedules","watchers","macros","knowledge","tasks","prefs","mcpauth","projects","pages","games","treed","apps","editordocs","openfiles","undolog","stats","shop"), MORE_ADAPTERS.map(MoreAdapter::id).toSet()); assertEquals(19, MORE_ADAPTERS.size); assertEquals(850000, CloudMore.MAX_CT_CHARS) }
    @Test fun schedulesAdapterUsesFrequencyObject() { val a = MORE_ADAPTERS.first { it.id == "schedules" }; assertFalse(a.single); val s = ScheduleItem("s1", "Cím", "Kérés", hour = 8, minute = 5, days = listOf(2)); val o = AppJson.encodeToJsonElement(ScheduleItem.serializer(), s).jsonObject; assertEquals(2, s.days.single()); assertEquals("Cím", o["title"]!!.jsonPrimitive.content) }
    @Test fun prefsIsSingleAdapter() { assertTrue(MORE_ADAPTERS.first { it.id == "prefs" }.single); assertEquals("prefs", CloudMore.docIdFor("prefs", "prefs", true)) }

    /* ---------------------------- 1.0.20 – új típusok ---------------------------- */

    /** Hamis felhő: a Firestore helyett memóriabeli dokumentumok (ugyanaz a titkosított boríték). */
    private class FakeCloud : CloudMore.MoreCloud {
        val docs = LinkedHashMap<String, MutableMap<String, Any?>>()
        val times = HashMap<String, String>()
        var sets = 0
        override fun list(path: String): List<FsDoc> = docs.map { (id, f) -> FsDoc(id, HashMap(f), times[id]) }
        override fun set(path: String, docId: String, fields: Map<String, Any?>, precondition: Map<String, String>?) {
            val pre = precondition ?: emptyMap()
            if (pre["exists"] == "false" && docs.containsKey(docId)) throw FirestoreException(412, "már létezik")
            val ut = pre["updateTime"]; if (ut != null && times[docId] != ut) throw FirestoreException(412, "elavult")
            sets++; docs[docId] = LinkedHashMap(fields); times[docId] = "ut-$sets"
        }
        fun seed(code: String, docId: String, item: String, id: String, data: JsonObject, at: Long, device: String, deleted: Boolean = false) {
            val p = CloudMore.payload(item, id, data, at, deleted)
            docs[docId] = linkedMapOf("id" to docId, "updatedAt" to at, "rev" to 1L, "deleted" to deleted, "device" to device, "encVersion" to 2L, "ct" to RelayCrypto.seal(p.toString(), CloudNotes.key(code)))
            times[docId] = "seed-$docId"
        }
        fun payload(code: String, docId: String): JsonObject = AppJson.parseToJsonElement(RelayCrypto.open(docs[docId]!!["ct"] as String, CloudNotes.key(code))).jsonObject
    }

    private fun useSettings(code: String) {
        val dir = File(System.getProperty("java.io.tmpdir"), "treeai-more-" + System.nanoTime()).apply { mkdirs() }
        Db.root = dir
        Db.settings.value = Settings(syncCode = code, syncMore = true)
        MoreForeign.reset(); MoreForeign.readFn = { "" }; MoreForeign.writeFn = { }
    }

    private fun memForeign() {
        var store = ""
        MoreForeign.reset(); MoreForeign.readFn = { store }; MoreForeign.writeFn = { store = it }
    }

    private fun proj(id: String, name: String, device: String = "android") = buildJsonObject { put("name", name); put("device", device); put("path", "content://x/$id") }

    @Test fun foreignStoreStoresChangesAndIsIdempotent() {
        memForeign()
        assertEquals(0, MoreForeign.list("projects").size)
        assertTrue(MoreForeign.put("projects", "p1", proj("p1", "Telefonos projekt", "desktop"), 100))
        assertFalse("változatlan rekord nem ír újra", MoreForeign.put("projects", "p1", proj("p1", "Telefonos projekt", "desktop"), 100))
        assertTrue(MoreForeign.put("projects", "p1", proj("p1", "Átnevezve", "desktop"), 200))
        assertEquals("Átnevezve", MoreForeign.list("projects").single().data["name"]!!.jsonPrimitive.content)
        assertEquals(200L, MoreForeign.list("projects").single().updatedAt)
        assertTrue(MoreForeign.del("projects", "p1")); assertFalse(MoreForeign.del("projects", "p1"))
        assertEquals(0, MoreForeign.all().values.sumOf { it.size })
    }

    @Test fun laptopRecordGoesToForeignAndPhoneOwnStaysLocal() {
        memForeign()
        val a = MORE_ADAPTERS.first { it.id == "projects" }
        val lap = proj("lap1", "Laptop projekt", "desktop")
        assertTrue("a laptop rekordja a foreign tárolóba kerül", a.apply("lap1", lap, 500, "desktop"))
        assertFalse("ugyanaz még egyszer: nincs változás", a.apply("lap1", lap, 500, "desktop"))
        assertTrue(a.list().any { it.id == "lap1" && it.data["name"]!!.jsonPrimitive.content == "Laptop projekt" })
        // a saját (androidos) rekord a telefonon nem írható vissza: a saját listát a helyi fájlkezelő adja
        assertFalse(a.apply("saj1", proj("saj1", "Telefon projekt"), 600, "android"))
        assertTrue("a másik eszköz törlése eltünteti a foreign rekordot", a.remove("lap1"))
        assertTrue(a.list().none { it.id == "lap1" })
        // a pages/games/treed/apps/editordocs csak megjelenítésre vannak
        val pages = MORE_ADAPTERS.first { it.id == "pages" }
        assertTrue(pages.apply("pg1", buildJsonObject { put("name", "Kertinapló"); put("device", "desktop"); put("url", "https://treeai-app.web.app/pages/kertinaplo-a3f9") }, 700, "desktop"))
        assertEquals("Kertinapló", pages.list().single().data["name"]!!.jsonPrimitive.content)
        assertTrue(pages.remove("pg1"))
    }

    @Test fun fullSyncPushesOwnPullsLaptopIntoForeignAndDoesNotPingPong() {
        val code = "szinkron-0520-teszt"
        useSettings(code); memForeign()
        val cloud = FakeCloud()
        cloud.seed(code, "projects__lap1", "projects", "lap1", proj("lap1", "Laptop projekt", "desktop"), 2000, "desktop")
        val locals = mutableListOf(CloudMore.Local("tel1", 1000, proj("tel1", "Telefon projekt")))
        val removed = ArrayList<String>()
        val a = MoreAdapter("projects", "Projektek", false,
            list = { locals.toList() + MoreForeign.list("projects") },
            apply = { id, o, at, sender -> if (sender == "desktop") MoreForeign.put("projects", id, o, at) else { locals.removeAll { it.id == id }; locals.add(CloudMore.Local(id, at, o)); true } },
            remove = { id -> removed += id; MoreForeign.del("projects", id).also { locals.removeAll { x -> x.id == id } } })

        val r1 = CloudMore.sync(cloud, device = "android", adapters = listOf(a))
        assertTrue(r1.ok); assertEquals("egy saját rekord felmegy", 1, r1.pushed); assertEquals("a laptop rekordja lejön", 1, r1.pulled)
        assertEquals(1, cloud.sets)
        val pushed = cloud.payload(code, "projects__tel1")
        assertEquals("projects", pushed["item"]!!.jsonPrimitive.content); assertEquals("tel1", pushed["id"]!!.jsonPrimitive.content)
        assertEquals("Telefon projekt", (pushed["data"] as JsonObject)["name"]!!.jsonPrimitive.content)
        // a felhő csak a titkosított borítékot látja: a nyílt név sehol nem szerepel
        assertFalse((cloud.docs["projects__tel1"]!!["ct"] as String).contains("Telefon"))
        assertFalse(cloud.docs["projects__tel1"]!!.values.any { it.toString().contains("Telefon projekt") })
        // a laptop rekordja változtatás nélkül, ugyanazzal az időbélyeggel került a foreign tárolóba
        val f = MoreForeign.list("projects").single()
        assertEquals("lap1", f.id); assertEquals(2000L, f.updatedAt); assertEquals(proj("lap1", "Laptop projekt", "desktop"), f.data)
        assertEquals("a laptop dokumentumához nem nyúltunk", "seed-projects__lap1", cloud.times["projects__lap1"])

        // második szinkron: semmi nem megy fel, a foreign rekord nem íródik vissza (nincs ping-pong)
        val r2 = CloudMore.sync(cloud, device = "android", adapters = listOf(a))
        assertTrue(r2.ok); assertEquals(0, r2.pushed); assertEquals(0, r2.pulled); assertEquals(1, cloud.sets)
        assertEquals("seed-projects__lap1", cloud.times["projects__lap1"])

        // a laptopon törlik: a törlés a telefonon is átmegy (a foreign rekord eltűnik), de nem írunk vissza semmit
        cloud.seed(code, "projects__lap1", "projects", "lap1", buildJsonObject { }, 3000, "desktop", deleted = true)
        val r3 = CloudMore.sync(cloud, device = "android", adapters = listOf(a))
        assertTrue(r3.ok); assertEquals(0, r3.pushed); assertEquals(0, r3.pulled); assertEquals("törlés átmegy", 1, r3.removed)
        assertEquals(1, cloud.sets); assertTrue(MoreForeign.list("projects").isEmpty()); assertEquals(1, locals.size)

        // a telefonon törölt saját rekord: a következő szinkron törlés-jelölőt küld
        locals.clear()
        val r4 = CloudMore.sync(cloud, device = "android", adapters = listOf(a))
        assertTrue(r4.ok); assertTrue(r4.pushed >= 1); assertTrue(cloud.payload(code, "projects__tel1")["deleted"]!!.jsonPrimitive.boolean)
    }

    @Test fun wrongCodeFailsWithoutWriting() {
        val good = "jó-szinkronkód-0520"
        useSettings(good); memForeign()
        val cloud = FakeCloud()
        cloud.seed(good, "projects__lap1", "projects", "lap1", proj("lap1", "Laptop projekt", "desktop"), 2000, "desktop")
        Db.settings.value = Settings(syncCode = "másik-kód-0520", syncMore = true)
        val a = MORE_ADAPTERS.first { it.id == "projects" }
        val r = CloudMore.sync(cloud, device = "android", adapters = listOf(a))
        assertFalse(r.ok); assertTrue(r.error.isNotBlank()); assertEquals(0, cloud.sets); assertEquals(0, r.pushed); assertTrue(MoreForeign.list("projects").isEmpty())
        // a jó kóddal ugyanez sikerül
        Db.settings.value = Settings(syncCode = good, syncMore = true)
        val ok = CloudMore.sync(cloud, device = "android", adapters = listOf(a))
        assertTrue(ok.ok); assertEquals(1, ok.pulled)
    }

    @Test fun allAdaptersListInPlainJvmWithoutThrowing() {
        // a telefon saját listái (üres adatbázissal) hibátlanul előállnak
        val lists = MORE_ADAPTERS.associate { it.id to it.list() }
        assertEquals(19, lists.size)
        assertTrue(lists.getValue("shop").all { it.data["card"] == JsonNull || it.data["card"] is JsonObject })
        assertTrue(lists.getValue("stats").single().data.containsKey("messages"))
    }

    @Test fun mcpOAuthEntryTravelsInDesktopShape() {
        val e = OAuthEntry(clientId = "cid", clientSecret = "sec", tokenEndpointAuthMethod = "client_secret_post", useDcr = false, issuer = "https://issuer", authorizationEndpoint = "https://issuer/auth", tokenEndpoint = "https://issuer/token", registrationEndpoint = "https://issuer/reg", resource = "https://api", scope = "read write", redirectUri = "http://127.0.0.1:8765/cb", accessToken = "AT", tokenType = "Bearer", refreshToken = "RT", tokenScope = "read", expiresAt = 1234L, obtainedAt = 999L, google = true, builtinClient = true)
        val o = McpOAuth.exportEntry(e)
        assertEquals("AT", (o["token"] as JsonObject)["access_token"]!!.jsonPrimitive.content)
        assertEquals("RT", (o["token"] as JsonObject)["refresh_token"]!!.jsonPrimitive.content)
        assertEquals("https://issuer", (o["meta"] as JsonObject)["issuer"]!!.jsonPrimitive.content)
        assertEquals("https://issuer/token", (o["meta"] as JsonObject)["token_endpoint"]!!.jsonPrimitive.content)
        assertTrue((o["meta"] as JsonObject)["google"]!!.jsonPrimitive.boolean)
        assertEquals(e, McpOAuth.parseEntry(o))
        // a régi, lapos alak is visszaolvasható
        val flat = AppJson.encodeToJsonElement(OAuthEntry.serializer(), e).jsonObject
        assertEquals("AT", McpOAuth.parseEntry(flat)!!.accessToken)
        assertNull(McpOAuth.parseEntry(buildJsonObject { put("semmi", "x") }))
        // a szinkron kulcsa: connectornál „mcp-<connectorId>” (ugyanaz, mint a laptopon), különben a szerver id-ja
        assertEquals("mcp-gmail", McpOAuth.syncKey(McpServer(id = "srv-1", name = "Gmail", url = "https://x", connectorId = "gmail")))
        assertEquals("srv-2", McpOAuth.syncKey(McpServer(id = "srv-2", name = "Saját", url = "https://x")))
    }

    @Test fun shopProfileExportHasAddressAndCardWithoutPlainUpdatedAt() {
        val d = ShopProfileData(cardNumber = "4111 1111 1111 1111", cardName = "KOVÁCS JÁNOS", expiry = "12/28", cvc = "123", fullName = "Kovács János", phone = "+36 30 123 4567", email = "nev@example.com", postalCode = "1052", city = "Budapest", street = "Deák Ferenc tér 1.", note = "csengő 12", updatedAt = 777L)
        val o = ShopProfile.exportData(d)
        val a = o["address"] as JsonObject; val c = o["card"] as JsonObject
        assertEquals("Kovács János", a["fullName"]!!.jsonPrimitive.content); assertEquals("1052", a["postalCode"]!!.jsonPrimitive.content)
        assertEquals("4111 1111 1111 1111", c["cardNumber"]!!.jsonPrimitive.content); assertEquals("123", c["cvc"]!!.jsonPrimitive.content)
        assertFalse(o.containsKey("updatedAt"))
        // üres profil: mindkét rész null (a másik eszközön ez törli a részt)
        val empty = ShopProfile.exportData(null)
        assertEquals(JsonNull, empty["address"]); assertEquals(JsonNull, empty["card"])
    }
}
