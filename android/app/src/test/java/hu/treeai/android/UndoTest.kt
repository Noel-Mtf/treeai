package hu.treeai.android

import hu.treeai.android.undo.Undo
import hu.treeai.android.undo.UndoEntry
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class UndoTest {
    private fun tmpDir(): File = Files.createTempDirectory("treeai-undo-test").toFile()

    private fun entry(id: String, conv: String = "c1", agent: String = "bit", label: String = "jegyzet.txt") =
        UndoEntry(id = id, at = 1000L, kind = "file", tool = "write_file", agentId = agent, conversationId = conv, path = "/tmp/$label", label = label, existed = true)

    @Test fun recordStoresSnapshotAndLog() {
        val dir = tmpDir()
        assertTrue(Undo.load(dir).isEmpty())
        val content = "régi tartalom".toByteArray()
        val e = Undo.record(dir, entry("u1"), content)
        assertEquals("u1", e.id)
        assertEquals(content.size.toLong(), e.size)
        assertFalse(e.tooBig)
        val list = Undo.load(dir)
        assertEquals(1, list.size)
        assertEquals("u1", list[0].id)
        assertArrayEquals(content, Undo.snapshot(dir, list[0]))
        // a napló fájlba is kiíródott
        assertTrue(File(dir, "undo.json").exists())
    }

    @Test fun newestFirstAndLastRevertibleFilters() {
        val dir = tmpDir()
        Undo.record(dir, entry("u1", conv = "c1", agent = "bit"), "a".toByteArray())
        Undo.record(dir, entry("u2", conv = "c2", agent = "byte"), "b".toByteArray())
        Undo.record(dir, entry("u3", conv = "c1", agent = "byte"), "c".toByteArray())
        val list = Undo.load(dir)
        assertEquals(listOf("u3", "u2", "u1"), list.map { it.id })
        // beszélgetés szerinti szűrés
        assertEquals("u3", Undo.lastRevertible(dir, conversationId = "c1")!!.id)
        assertEquals("u2", Undo.lastRevertible(dir, conversationId = "c2")!!.id)
        // ügynök szerinti szűrés
        assertEquals("u3", Undo.lastRevertible(dir, agentId = "byte")!!.id)
        assertNull(Undo.lastRevertible(dir, conversationId = "nincs"))
        assertEquals("u3", Undo.lastRevertible(dir)!!.id)
    }

    @Test fun markRevertedAndDiscard() {
        val dir = tmpDir()
        Undo.record(dir, entry("u1"), "a".toByteArray())
        Undo.record(dir, entry("u2"), "b".toByteArray())
        val rev = Undo.markReverted(dir, "u2", at = 5000L)
        assertNotNull(rev); assertTrue(rev!!.reverted); assertEquals(5000L, rev.revertedAt)
        // a legutóbbi visszavonható most az u1
        assertEquals("u1", Undo.lastRevertible(dir)!!.id)
        // a pillanatkép megmarad (még egyszer visszavonás nem lehetséges, de az adat nem vész el)
        assertNotNull(Undo.snapshot(dir, Undo.load(dir).first { it.id == "u2" }))
        // eldobás: a bejegyzés és a pillanatkép is törlődik
        Undo.discard(dir, "u1")
        assertEquals(listOf("u2"), Undo.load(dir).map { it.id })
        assertNull(Undo.snapshot(dir, entry("u1")))
        // nem létező azonosító: nincs hiba
        assertNull(Undo.markReverted(dir, "nincs"))
    }

    @Test fun tooBigSnapshotIsNotStoredButLogged() {
        val dir = tmpDir()
        val big = ByteArray((Undo.MAX_SNAPSHOT + 10).toInt())
        val e = Undo.record(dir, entry("big1"), big)
        assertTrue(e.tooBig)
        assertEquals(big.size.toLong(), e.size)
        val stored = Undo.load(dir).first { it.id == "big1" }
        assertTrue(stored.tooBig)
        assertNull(Undo.snapshot(dir, stored))
        // a túl nagy bejegyzés nem „visszavonható”
        assertNull(Undo.lastRevertible(dir))
        assertTrue(Undo.format(listOf(stored)).contains("túl nagy"))
    }

    @Test fun missingSnapshotReturnsNullAndNullSnapshotMeansNotExisted() {
        val dir = tmpDir()
        // létező fájl nélküli művelet (pl. új fájl létrehozása): nincs pillanatkép
        val e = Undo.record(dir, entry("new1").copy(existed = false), null)
        assertFalse(e.existed)
        assertFalse(e.tooBig)
        assertNull(Undo.snapshot(dir, e))
        // a bejegyzés így is visszavonható (a fájl törlésével)
        assertEquals("new1", Undo.lastRevertible(dir)!!.id)
    }

    @Test fun maxEntriesTrimsOldestRevertedFirst() {
        val dir = tmpDir()
        for (i in 1..(Undo.MAX_ENTRIES + 5)) Undo.record(dir, entry("u$i"), "x".toByteArray())
        val list = Undo.load(dir)
        assertEquals(Undo.MAX_ENTRIES, list.size)
        assertEquals("u${Undo.MAX_ENTRIES + 5}", list.first().id)
        // a legrégebbiek estek ki
        assertTrue(list.none { it.id == "u1" })
        assertNull(Undo.snapshot(dir, entry("u1")))
        // ha van visszavont bejegyzés, az esik ki előbb
        Undo.markReverted(dir, "u${Undo.MAX_ENTRIES + 5}")
        Undo.record(dir, entry("uj"), "y".toByteArray())
        val after = Undo.load(dir)
        assertEquals(Undo.MAX_ENTRIES, after.size)
        assertTrue(after.none { it.id == "u${Undo.MAX_ENTRIES + 5}" })
        assertTrue(after.any { it.id == "u${Undo.MAX_ENTRIES + 4}" })
    }

    @Test fun formatShowsStatus() {
        assertEquals("Nincs visszavonható művelet.", Undo.format(emptyList()))
        val a = entry("a1", label = "szamla.txt")
        val b = entry("b1").copy(reverted = true)
        val t = Undo.format(listOf(a, b))
        assertTrue(t.contains("[a1] szamla.txt (file, write_file) – visszavonható"))
        assertTrue(t.contains("[b1] jegyzet.txt (file, write_file) – visszavonva"))
    }
}
