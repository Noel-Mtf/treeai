package hu.treeai.android

import hu.treeai.android.core.b64urlDecode
import hu.treeai.android.sync.CloudNotes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CloudNotesTest {
    @Test fun crossLanguageVectorDecryptsAndEncryptsWithFixedIv() {
        val code = "árvíztűrő tükörfúrógép"
        val iv = b64urlDecode("AAECAwQFBgcICQoL")
        val expected = "AAECAwQFBgcICQoLgai9VncZwwql7J1dzra3qpDJjfYudq-uCLsx0P2LhwFFzJOLGWEoccXV3VFMcf0_hMbQGAQ"
        assertEquals("Próba" to "Szia 🌳", CloudNotes.decrypt(code, expected))
        assertEquals(expected, CloudNotes.encrypt(code, "Próba", "Szia 🌳", iv))
    }

    @Test fun plaintextJsonIsExactAndLwwRulesAreDeterministic() {
        assertEquals("{\"title\":\"Próba\",\"body\":\"Szia 🌳\"}", CloudNotes.plaintext("Próba", "Szia 🌳"))
        assertTrue(CloudNotes.compare(10, true, "android", 10, false, "desktop") > 0)
        assertTrue(CloudNotes.compare(10, false, "desktop", 10, false, "android") > 0)
        assertEquals(0, CloudNotes.compare(10, false, "android", 10, false, "android"))
    }
}
