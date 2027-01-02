package hu.treeai.android

import hu.treeai.android.studio.Spell
import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SpellTest {
    @Before
    fun setUp() {
        Spell.setBaseDir(File("src/main/assets/dict"))
    }

    @Test
    fun magyarSzavakEsJavaslatok() {
        assertTrue(Spell.check("magyar", "hu"))
        assertTrue(Spell.check("számítógép", "hu"))
        assertTrue(Spell.check("elválasztás", "hu"))
        assertFalse(Spell.check("magyra", "hu"))
        assertFalse(Spell.check("számítógépp", "hu"))
        assertTrue(Spell.suggest("magyra", "hu").isNotEmpty())
        assertTrue(Spell.suggest("számítógépp", "hu").isNotEmpty())
    }

    @Test
    fun angolSzavak() {
        assertTrue(Spell.check("computer", "en"))
        assertFalse(Spell.check("computre", "en"))
        assertTrue(Spell.suggest("computre", "en").isNotEmpty())
    }

    @Test
    fun szovegEllenorzesOffsetekkel() {
        val text = "Ez egy magyra szöveg. computer."
        val issues = Spell.spellCheckText(text, "hu")
        val issue = issues.single { it.word == "magyra" }
        assertTrue(issue.start == text.indexOf("magyra"))
        assertTrue(issue.end == issue.start + "magyra".length)
    }

    @Test
    fun magyarHyphenation() {
        val value = Spell.hyphenate("elválasztás", "hu")
        assertTrue(value.count { it == '\u00AD' } >= 2)
        assertFalse(value.startsWith('\u00AD'))
        assertFalse(value.endsWith('\u00AD'))
    }

    @Test
    fun htmlTagEsAttributumMegmarad() {
        val html = "<p class=\"x\">elválasztás</p><a href=\"x-y\">computer</a>"
        val result = Spell.hyphenateHtml(html, "hu")
        assertTrue(result.startsWith("<p class=\"x\">") && result.contains("</p><a href=\"x-y\">") && result.endsWith("</a>"))
        assertTrue(result.substringAfter('>').substringBefore("</p>").contains('\u00AD'))
        assertFalse(result.substringAfter("href=\"").substringBefore('"').contains('\u00AD'))
    }
}
