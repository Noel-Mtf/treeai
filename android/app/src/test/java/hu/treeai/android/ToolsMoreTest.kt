package hu.treeai.android

import hu.treeai.android.agent.MoreTools
import hu.treeai.android.agent.ToolCtx
import hu.treeai.android.data.BrowserSecrets
import hu.treeai.android.data.BrowserStore
import hu.treeai.android.data.Db
import hu.treeai.android.model.Macro
import hu.treeai.android.model.Settings
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 1.0.20 – Android-pótlás: az új eszközök (makró törlés, böngésző, szinkron) JVM tesztje. */
class ToolsMoreTest {
    private class MemSecrets : BrowserSecrets {
        private val m = HashMap<String, String>()
        override fun get(key: String): String = m[key] ?: ""
        override fun set(key: String, value: String) { m[key] = value }
        override fun remove(key: String) { m.remove(key) }
    }
    private fun tmp(name: String): File = File(System.getProperty("java.io.tmpdir"), "treeai-more-" + name + "-" + System.nanoTime()).apply { mkdirs() }
    private fun args(vararg kv: Pair<String, String>): JsonObject = buildJsonObject { for ((k, v) in kv) put(k, v) }

    @Test fun definitionsContainTheFiveNewTools() {
        val names = MoreTools.definitions().map { it.name }.toSet()
        assertEquals(setOf("macro_delete", "browser_history", "browser_bookmarks", "sync_now", "sync_status"), names)
        // az ismeretlen névre a többi eszközcsoport lánca veszi át (null)
        assertTrue(runBlocking { MoreTools.run("valami_mas", args(), "bit", ToolCtx("")) } == null)
    }

    @Test fun macroDeleteRemovesByNameAndById() = runBlocking {
        Db.root = tmp("macro")
        Db.saveMacro(Macro(id = "m1", name = "Reggeli rutin", steps = listOf("időjárás", "naptár")))
        Db.saveMacro(Macro(id = "m2", name = "Heti riport", steps = listOf("statisztika")))
        val r1 = MoreTools.run("macro_delete", args("ref" to "reggeli"), "bit", ToolCtx(""))!!
        assertTrue(r1.contains("Reggeli rutin"))
        assertTrue(Db.macros.none { it.id == "m1" })
        val r2 = MoreTools.run("macro_delete", args("ref" to "m2"), "bit", ToolCtx(""))!!
        assertTrue(r2.contains("Heti riport"))
        assertTrue(Db.macros.isEmpty())
        val r3 = MoreTools.run("macro_delete", args("ref" to "nincs ilyen"), "bit", ToolCtx(""))!!
        assertTrue(r3.contains("Nincs ilyen makró"))
        val r4 = MoreTools.run("macro_delete", args(), "bit", ToolCtx(""))!!
        assertTrue(r4.contains("Add meg"))
    }

    @Test fun browserBookmarksAndHistoryWorkOnTheLocalStore() = runBlocking {
        BrowserStore.init(tmp("browser"), MemSecrets())
        BrowserStore.addHistory("https://hu.wikipedia.org/wiki/Budapest", "Budapest – Wikipédia")
        BrowserStore.addHistory("https://treeai-app.web.app/", "TreeAI")
        val add = MoreTools.run("browser_bookmarks", args("action" to "add", "url" to "https://www.google.com/", "title" to "Google"), "bit", ToolCtx(""))!!
        assertTrue(add.contains("Felvettem"))
        val dup = MoreTools.run("browser_bookmarks", args("action" to "add", "url" to "https://www.google.com/"), "bit", ToolCtx(""))!!
        assertTrue(dup.contains("nem lehet"))
        val list = MoreTools.run("browser_bookmarks", args("action" to "list"), "bit", ToolCtx(""))!!
        assertTrue(list.contains("Google"))
        val h = MoreTools.run("browser_history", args("query" to "budapest"), "bit", ToolCtx(""))!!
        assertTrue(h.contains("Budapest"))
        assertFalse(h.contains("treeai-app"))
        val all = MoreTools.run("browser_history", args(), "bit", ToolCtx(""))!!
        assertTrue(all.contains("TreeAI") && all.contains("Budapest"))
        val rem = MoreTools.run("browser_bookmarks", args("action" to "remove", "ref" to "google"), "bit", ToolCtx(""))!!
        assertTrue(rem.contains("Töröltem"))
        assertTrue(BrowserStore.data.bookmarks.none { it.url.contains("google") })
        val empty = MoreTools.run("browser_history", args("query" to "nincsilyen"), "bit", ToolCtx(""))!!
        assertTrue(empty.contains("Nincs találat"))
    }

    @Test fun syncNowWithoutCodeExplainsWhatIsMissing() = runBlocking {
        Db.root = tmp("sync")
        Db.settings.value = Settings(syncCode = "", syncMore = true)
        val r = MoreTools.run("sync_now", args(), "bit", ToolCtx(""))!!
        assertTrue(r.contains("Nincs megadva szinkronkód"))
        val st = MoreTools.run("sync_status", args(), "bit", ToolCtx(""))!!
        assertTrue(st.contains("Szinkronkód: nincs megadva"))
        assertTrue(st.contains("Többi adat"))
        assertNotNull(st)
    }

    @Test fun syncStatusListsEveryChannel() = runBlocking {
        Db.root = tmp("status")
        Db.settings.value = Settings(syncCode = "TESZT-KOD-1234", syncEnabled = true, syncChats = true, syncSettings = true, memorySync = true, browserSync = true, syncMore = true, syncMoreAt = 1700000000000L, syncMorePushed = 3, syncMorePulled = 2, syncMoreError = "")
        val st = MoreTools.run("sync_status", args(), "bit", ToolCtx(""))!!
        assertTrue(st.contains("megadva (14 karakter)"))
        assertTrue(st.contains("Jegyzetek: be"))
        assertTrue(st.contains("Beszélgetések: be"))
        assertTrue(st.contains("Beállítások és API-kulcsok: be"))
        assertTrue(st.contains("Memória: be"))
        assertTrue(st.contains("Böngésző: be"))
        assertTrue(st.contains("fel 3, le 2"))
    }
}
