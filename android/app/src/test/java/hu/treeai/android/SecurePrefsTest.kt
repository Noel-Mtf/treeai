package hu.treeai.android

import hu.treeai.android.data.SecurePrefs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SecurePrefsTest {
    @Test fun generatedCodeHas128BitsAndIsBase64UrlWithoutPadding() {
        val first = SecurePrefs.generateSyncCode()
        val second = SecurePrefs.generateSyncCode()

        assertNotEquals(first, second)
        assertEquals(16, java.util.Base64.getUrlDecoder().decode(first).size)
        assertEquals(22, first.length)
        assertFalse(first.contains("="))
        assertTrue(first.matches(Regex("[A-Za-z0-9_-]+")))
    }
}
