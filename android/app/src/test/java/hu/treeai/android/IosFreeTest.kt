package hu.treeai.android

import hu.treeai.android.apps.IosFree
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * iOS – ingyenes utak (1.0.17): a kártya négy ingyenes útja és linkjei, a magyarázatok, valamint
 * a fizetős rész csak jelzés (soha nem kér kártyaadatot) – hálózat és Android nélkül.
 */
class IosFreeTest {
    @Test
    fun fourFreePathsWithPublicLinks() {
        assertEquals(listOf("expo", "xtool", "codemagic", "github"), IosFree.links.map { it.id })
        assertEquals(
            listOf(
                "https://expo.dev/signup",
                "https://xtool.sh",
                "https://codemagic.io/signup",
                "https://docs.github.com/actions"
            ),
            IosFree.links.map { it.url }
        )
        assertTrue(IosFree.links.all { it.label.isNotBlank() && it.note.isNotBlank() })
    }

    @Test
    fun explanationsAreHungarianAndFree() {
        assertTrue(IosFree.TITLE.contains("iOS"))
        assertTrue(IosFree.TITLE.contains("ingyenes"))
        val all = IosFree.INTRO + " " + IosFree.lines().joinToString(" ")
        assertTrue(all.contains("ingyenes Expo fiók"))
        assertTrue(all.contains("15 iOS"))
        assertTrue(all.contains("kártya és telefonszám nélkül"))
        assertTrue(all.contains("7 napig"))
        assertTrue(all.contains("250 ingyenes macOS"))
        assertTrue(all.contains("aláírás nélküli"))
        assertTrue(IosFree.INTRO.contains("laptop"))
    }

    @Test
    fun paidPartIsOnlyANotice() {
        assertTrue(IosFree.PAID_NOTE.contains("99 USD/év"))
        assertTrue(IosFree.PAID_NOTE.contains("csak jelzés"))
        assertTrue(IosFree.PAID_NOTE.contains("soha nem kér bankkártyaadatot"))
        assertTrue(IosFree.APPLE_DEV_URL.startsWith("https://developer.apple.com/"))
        assertFalse(IosFree.links.any { it.url.contains("buy") || it.url.contains("checkout") })
    }

    @Test
    fun linesMatchLinks() {
        assertEquals(IosFree.links.size, IosFree.lines().size)
        IosFree.links.zip(IosFree.lines()).forEach { (link, line) ->
            assertTrue(line.startsWith(link.label + ":"))
            assertTrue(line.contains(link.note))
        }
    }
}
