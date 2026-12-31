package hu.treeai.android

import hu.treeai.android.imageedit.ImageEdit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Az Android AI képszerkesztő tiszta segédfüggvényei és az eszköz regisztrációja (1.0.7). */
class ImageEditTest {
    @Test fun hexSzinek() {
        assertEquals(0xFFFF0000.toInt(), ImageEdit.hexColor("#ff0000"))
        assertEquals(0xFF00FF00.toInt(), ImageEdit.hexColor("00ff00"))
        assertEquals(0xFF0000FF.toInt(), ImageEdit.hexColor("#0000ff"))
        assertEquals(0x80FF0000.toInt(), ImageEdit.hexColor("#80ff0000"))
        assertEquals(0xFF000000.toInt(), ImageEdit.hexColor("nem-szin"))
    }

    @Test fun ekezetekLecsupaszitasa() {
        assertEquals("Arvizturo tukorfurogep", ImageEdit.plainText("Árvíztűrő tükörfúrógép"))
        assertEquals("Szia, vilag!", ImageEdit.plainText("Szia, világ!"))
        assertEquals("TreeAI 1.0.7", ImageEdit.plainText("TreeAI 1.0.7"))
    }

    @Test fun szerkeszthetoKiterjesztesek() {
        assertTrue("png" in ImageEdit.editableExt)
        assertTrue("jpg" in ImageEdit.editableExt)
        assertTrue("jpeg" in ImageEdit.editableExt)
        assertTrue("webp" !in ImageEdit.editableExt)
    }

    @Test fun eszkozRegisztralva() {
        val names = hu.treeai.android.agent.Tools.definitions().map { it.name }
        assertTrue("az image_edit eszköz szerepel az Android eszközlistában", names.contains("image_edit"))
        val t = hu.treeai.android.agent.Tools.definitions().first { it.name == "image_edit" }
        assertTrue("van path és ops paramétere", t.parameters.toString().contains("path") && t.parameters.toString().contains("ops"))
    }
}
