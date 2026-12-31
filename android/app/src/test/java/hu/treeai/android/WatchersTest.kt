package hu.treeai.android

import hu.treeai.android.model.FolderWatcher
import hu.treeai.android.model.WatchRun
import hu.treeai.android.watch.FsEntry
import hu.treeai.android.watch.Watchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchersTest {
    private val now = 1_700_000_000_000L
    private fun w(seen: Map<String, Long> = emptyMap(), patterns: List<String> = emptyList(), enabled: Boolean = true) =
        FolderWatcher(id = "w1", folderUri = "content://com.android.externalstorage.documents/tree/primary%3ADownload%2FTreeAI", folderName = "TreeAI", patterns = patterns, enabled = enabled, seen = seen)

    @Test fun tempFiles() {
        assertTrue(Watchers.isTempFile("~\$szamla.docx"))
        assertTrue(Watchers.isTempFile(".rejtett"))
        assertTrue(Watchers.isTempFile("letoltes.crdownload"))
        assertTrue(Watchers.isTempFile("kep.jpg.part"))
        assertTrue(Watchers.isTempFile("valami.tmp"))
        assertTrue(Watchers.isTempFile(""))
        assertFalse(Watchers.isTempFile("szamla.pdf"))
        assertFalse(Watchers.isTempFile("jegyzet.txt"))
    }

    @Test fun patterns() {
        assertTrue(Watchers.matchPattern("szamla_2026.pdf", "*.pdf"))
        assertTrue(Watchers.matchPattern("SZAMLA.PDF", "*.pdf"))
        assertFalse(Watchers.matchPattern("kep.jpg", "*.pdf"))
        // wildcard nélküli minta: névrészlet is elég
        assertTrue(Watchers.matchPattern("szamla_2026.pdf", "szamla"))
        assertFalse(Watchers.matchPattern("jegyzet.txt", "szamla"))
        assertTrue(Watchers.matchPattern("barmi.bin", "*"))
        assertTrue(Watchers.matchPattern("barmi.bin", ""))
        assertTrue(Watchers.matchPattern("a1.pdf", "a?.pdf"))
        assertFalse(Watchers.matchPattern("a12.pdf", "a?.pdf"))
        assertTrue(Watchers.matchPatterns("x.pdf", listOf("*.docx", "*.pdf")))
        assertFalse(Watchers.matchPatterns("x.jpg", listOf("*.docx", "*.pdf")))
        // üres lista: mindenre illeszkedik
        assertTrue(Watchers.matchPatterns("x.jpg", emptyList()))
        assertEquals(listOf("*.pdf", "szamla*", "*.jpg"), Watchers.parsePatterns("*.pdf, szamla*; *.jpg\n"))
        assertTrue(Watchers.parsePatterns(" , ; \n ").isEmpty())
    }

    @Test fun renderInstructionPlaceholders() {
        val f = FsEntry(id = "d1", name = "szamla.pdf", size = 2048, modified = now)
        val out = Watchers.renderInstruction("Nézd meg: {{name}} ({{size}}) a {{folder}} mappában. {{file}}", f, "TreeAI")
        assertTrue(out.contains("szamla.pdf"))
        assertTrue(out.contains("2.0 KB"))
        assertTrue(out.contains("TreeAI"))
        assertTrue(out.contains("„szamla.pdf” (a figyelt mappában: TreeAI)"))
        // üres sablon → az alapértelmezett utasítás
        val def = Watchers.renderInstruction("", f, "TreeAI")
        assertTrue(def.contains("szamla.pdf"))
        assertFalse(def.contains("{{"))
    }

    @Test fun applyTriggersOnlyNewStableFiles() {
        val watcher = w(seen = mapOf("old" to 100L))
        val entries = listOf(
            FsEntry("old", "regi.txt", 10, 100L),                    // látott, változatlan
            FsEntry("new1", "uj.pdf", 1000, now - 60_000),           // új, stabil → feladat
            FsEntry("new2", "eppen_irodik.pdf", 10, now - 1000),     // új, de még friss → később
            FsEntry("dir1", "mappa", 0, now - 60_000, isDir = true), // mappa: nem fájl
            FsEntry("tmp1", "x.tmp", 5, now - 60_000)                // ideiglenes: kihagyva
        )
        val (updated, triggered) = Watchers.apply(watcher, entries, now)
        assertEquals(listOf("new1"), triggered.map { it.id })
        assertEquals(now, updated.lastScanAt)
        // a látott-lista a fájlokat tartalmazza (a frisset is, hogy ne induljon kétszer), a mappát és a tempet nem
        assertEquals(setOf("old", "new1", "new2"), updated.seen.keys)
        assertEquals(now - 1000, updated.seen["new2"])
        // második ellenőrzés: semmi új
        val (again, second) = Watchers.apply(updated, entries, now + 5000)
        assertTrue(second.isEmpty())
        assertEquals(updated.seen, again.seen)
    }

    @Test fun applyPatternFilterAndCap() {
        val pdfOnly = w(patterns = listOf("*.pdf"))
        val entries = listOf(FsEntry("a", "kep.jpg", 1, now - 10_000), FsEntry("b", "szamla.pdf", 1, now - 10_000))
        val (upd, trig) = Watchers.apply(pdfOnly, entries, now)
        assertEquals(listOf("b"), trig.map { it.id })
        // a nem illeszkedő fájl is látottnak számít
        assertEquals(setOf("a", "b"), upd.seen.keys)

        // módosított fájl (frissebb mtime) újra feladatot indít
        val (upd2, trig2) = Watchers.apply(upd, listOf(FsEntry("b", "szamla.pdf", 2, now + 1000)), now + 10_000)
        assertEquals(listOf("b"), trig2.map { it.id })
        assertTrue(upd2.seen["b"] == now + 1000)

        // legfeljebb MAX_TRIGGERS_PER_SCAN fájl indít feladatot egyszerre
        val many = (1..15).map { FsEntry("n$it", "fajl$it.pdf", 1, now - 10_000) }
        val (_, capped) = Watchers.apply(w(patterns = listOf("*.pdf")), many, now)
        assertEquals(Watchers.MAX_TRIGGERS_PER_SCAN, capped.size)
    }

    @Test fun baselineAndRuns() {
        val base = Watchers.baseline(listOf(
            FsEntry("a", "a.pdf", 1, 100),
            FsEntry("d", "dir", 0, 100, isDir = true),
            FsEntry("t", "t.tmp", 1, 100)
        ))
        assertEquals(mapOf("a" to 100L), base)

        var watcher = w()
        watcher = Watchers.addRun(watcher, WatchRun(at = 111, name = "elso.pdf", taskId = "t1"))
        assertEquals(111L, watcher.lastTriggerAt)
        watcher = Watchers.addRun(watcher, WatchRun(at = 222, name = "hibas.pdf", error = "nem sikerült"))
        // hiba esetén a lastTriggerAt nem változik, a bejegyzés mégis bekerül
        assertEquals(111L, watcher.lastTriggerAt)
        assertEquals(2, watcher.runs.size)
        assertEquals("hibas.pdf", watcher.runs.first().name)
        // a lista legfeljebb MAX_RUNS elemű, a legújabb elöl
        repeat(40) { watcher = Watchers.addRun(watcher, WatchRun(at = 1000L + it, name = "f$it.pdf")) }
        assertEquals(Watchers.MAX_RUNS, watcher.runs.size)
        assertEquals("f39.pdf", watcher.runs.first().name)
    }

    @Test fun folderNameAndStatus() {
        assertEquals("TreeAI", Watchers.folderNameFromUri("content://com.android.externalstorage.documents/tree/primary%3ADownload%2FTreeAI"))
        assertEquals("TreeAI", Watchers.folderNameFromUri("content://com.android.externalstorage.documents/tree/primary%3ADownload%2FTreeAI/"))
        assertEquals("Mappa", Watchers.folderNameFromUri(""))
        val on = w(seen = mapOf("a" to 1L, "b" to 2L), patterns = listOf("*.pdf"))
        val s1 = Watchers.statusText(on.copy(lastScanAt = now, lastError = "hozzáférés megszűnt"))
        assertTrue(s1.startsWith("Figyeli: TreeAI"))
        assertTrue(s1.contains("2 látott fájl"))
        assertTrue(s1.contains("minta: *.pdf"))
        assertTrue(s1.contains("utolsó ellenőrzés"))
        assertTrue(s1.contains("hiba: hozzáférés megszűnt"))
        val off = Watchers.statusText(w(enabled = false))
        assertTrue(off.startsWith("Szüneteltetve:"))
    }
}
