package hu.treeai.android

import hu.treeai.android.data.BrowserHistoryEntry
import hu.treeai.android.data.BrowserPassword
import hu.treeai.android.data.BrowserRules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone

/** 1.0.18 – a beépített böngésző adatrétegének és szabályainak öntesztje (JVM, hálózat nélkül). */
class BrowserDataTest {
    @Test fun normalizeHandlesQueryUrlAndInternal() {
        val q = BrowserRules.normalize("időjárás budapest", "google", "https://www.google.com/")
        assertTrue(q.startsWith("https://www.google.com/search?q="))
        assertTrue(q.contains("id%C5%91j%C3%A1r%C3%A1s+budapest"))
        assertEquals("https://example.com", BrowserRules.normalize("example.com"))
        assertEquals("https://example.com/ut", BrowserRules.normalize("https://example.com/ut"))
        assertEquals("http://localhost:3000", BrowserRules.normalize("localhost:3000"))
        assertEquals("treeai://history", BrowserRules.normalize("treeai://history"))
        assertEquals("https://www.google.com/", BrowserRules.normalize("   ", "google", "https://www.google.com/"))
        val ddg = BrowserRules.normalize("treeai", "duckduckgo")
        assertTrue(ddg.startsWith("https://duckduckgo.com/?q="))
    }

    @Test fun internalPagesAreRecognised() {
        assertEquals("history", BrowserRules.internalPage("treeai://history"))
        assertEquals("history", BrowserRules.internalPage("treeai:history"))
        assertEquals("history", BrowserRules.internalPage("treeai://history/?q=1"))
        assertEquals("password", BrowserRules.internalPage("treeai://password/"))
        assertEquals("account", BrowserRules.internalPage("treeai://account"))
        assertEquals("home", BrowserRules.internalPage("treeai://"))
        assertNull(BrowserRules.internalPage("treeai://nope"))
        assertNull(BrowserRules.internalPage("https://example.com"))
        assertTrue(BrowserRules.isInternal("treeai://bookmarks"))
        assertFalse(BrowserRules.isInternal("https://example.com"))
        assertTrue(BrowserRules.isWebUrl("https://example.com"))
        assertFalse(BrowserRules.isWebUrl("treeai://history"))
        assertTrue(BrowserRules.validUrl("treeai://history"))
        assertFalse(BrowserRules.validUrl("javascript:alert(1)"))
    }

    @Test fun hostsAndFavicons() {
        assertEquals("example.com", BrowserRules.hostOf("https://www.example.com/a/b"))
        assertEquals("", BrowserRules.hostOf("not a url"))
        assertEquals("", BrowserRules.faviconUrl(""))
        assertTrue(BrowserRules.faviconUrl("example.com").contains("domain=example.com"))
        assertEquals(7, BrowserRules.ENGINES.size)
        assertEquals("google", BrowserRules.engine("nincs-ilyen").id)
    }

    @Test fun historyGroupsByDay() {
        val tz = TimeZone.getTimeZone("UTC")
        val now = 1_800_000_000_000L
        val items = listOf(
            BrowserHistoryEntry(id = "a", url = "https://a.hu", title = "A", at = now),
            BrowserHistoryEntry(id = "b", url = "https://b.hu", title = "B", at = now - 24 * 3600 * 1000L),
            BrowserHistoryEntry(id = "c", url = "https://c.hu", title = "C", at = now - 10 * 24 * 3600 * 1000L)
        )
        val g = BrowserRules.groupByDay(items, now, tz)
        assertEquals(3, g.size)
        assertEquals("Ma", g[0].label)
        assertEquals("Tegnap", g[1].label)
        assertTrue(g[2].label.contains("."))
        assertEquals("a", g[0].items.first().id)
    }

    @Test fun csvParsingHandlesQuotesAndNewlines() {
        val rows = BrowserRules.parseCsv("\uFEFFname,url,username,password,note\n\"Fiók, egy\",https://a.hu,u,p,\"sor1\nsor2 \"\"idézet\"\"\"\n")
        assertEquals(2, rows.size)
        assertEquals(5, rows[1].size)
        assertEquals("Fiók, egy", rows[1][0])
        assertTrue(rows[1][4].contains("\n"))
        assertTrue(rows[1][4].contains("\"idézet\""))
        assertEquals("\"a,b\"", BrowserRules.csvCell("a,b"))
        assertEquals("sima", BrowserRules.csvCell("sima"))
    }

    @Test fun passwordCsvRoundTrip() {
        val now = 1_800_000_000_000L
        val list = listOf(
            BrowserPassword(id = "p1", site = "Példa, Kft", url = "https://pelda.hu", username = "noel", password = "tit kos, \"x\"", note = "sor1\nsor2", createdAt = now, updatedAt = now),
            BrowserPassword(id = "p2", site = "Másik", url = "https://masik.hu", username = "u2", password = "p2", note = "", createdAt = now, updatedAt = now)
        )
        val csv = BrowserRules.passwordsToCsv(list)
        assertTrue(csv.startsWith("name,url,username,password,note\n"))
        val back = BrowserRules.parsePasswordCsv(csv, now)
        assertEquals(2, back.size)
        assertEquals("Példa, Kft", back[0].site)
        assertEquals("tit kos, \"x\"", back[0].password)
        assertEquals("sor1\nsor2", back[0].note)
        assertEquals("noel", back[0].username)
        assertEquals("https://masik.hu", back[1].url)
        // Bitwarden-oszlopok és hiányzó jelszó-oszlop
        val bw = BrowserRules.parsePasswordCsv("folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password\n,,login,Bank,,,0,https://bank.hu,user,pw123\n")
        assertEquals(1, bw.size)
        assertEquals("pw123", bw[0].password)
        assertEquals("Bank", bw[0].site)
        assertTrue(BrowserRules.parsePasswordCsv("name,url\nA,https://a.hu\n").isEmpty())
        // jelszó nélküli sor kimarad
        assertTrue(BrowserRules.parsePasswordCsv("name,url,username,password\nA,https://a.hu,u,\n").isEmpty())
    }

    @Test fun exportsAreEscaped() {
        val items = listOf(BrowserHistoryEntry(id = "x", url = "https://a.hu/?a=1&b=2", title = "<script>alert(1)</script>", at = 1_800_000_000_000L))
        val html = BrowserRules.historyToHtml(items)
        assertTrue(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"))
        assertFalse(html.contains("<script>alert(1)"))
        assertTrue(html.contains("https://a.hu/?a=1&amp;b=2"))
        val json = BrowserRules.historyToJson(items)
        assertTrue(json.contains("\"title\""))
        val csv = BrowserRules.historyToCsv(items)
        assertTrue(csv.contains("https://a.hu/?a=1&b=2"))
        val jsonPw = BrowserRules.passwordsToJson(listOf(BrowserPassword(id = "p", site = "A", password = "titok")))
        assertNotNull(jsonPw)
        assertTrue(jsonPw.contains("titok"))
    }
}
