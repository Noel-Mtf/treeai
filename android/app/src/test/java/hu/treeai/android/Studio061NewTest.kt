package hu.treeai.android

import hu.treeai.android.agent.Tools
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 1.0.22: a 0.6.1-es körben pótolt 22 Android-eszköz (ToolsStudio3) regisztrációja és sémája.
 */
class Studio061NewTest {
    private val names = listOf(
        "tree_docs_get", "tree_docs_edit", "tree_docs_ai", "tree_docs_spell", "tree_docs_insert",
        "tree_slides_get", "tree_slides_edit", "tree_slides_ai", "tree_slides_video_export",
        "pdf_rewrite_text", "pdf_protect", "pdf_unprotect", "pdf_permissions", "pdf_batch",
        "publish_3d", "unpublish_3d", "media_transcribe",
        "collab_create", "collab_join", "collab_push", "collab_pull", "collab_comment"
    )

    @Test fun everyStudio3ToolIsRegisteredWithObjectSchema() {
        val tools = Tools.definitions().associateBy { it.name }
        names.forEach { name ->
            val tool = tools[name]
            assertNotNull("Hiányzó eszköz: $name", tool)
            val schema = tool!!.parameters.jsonObject
            assertEquals("object", schema["type"]?.jsonPrimitive?.content)
            assertTrue("A(z) $name sémájából hiányzik a properties", schema.containsKey("properties"))
            assertTrue("A(z) $name leírása üres", tool.description.isNotBlank())
        }
    }

    @Test fun toolNamesAreUniqueAcrossAllProviders() {
        val all = Tools.definitions().map { it.name }
        val dups = all.groupingBy { it }.eachCount().filter { it.value > 1 }.keys
        assertTrue("Ismétlődő eszköznevek: $dups", dups.isEmpty())
        assertTrue("Legalább 22 új eszköz kell", names.all { all.contains(it) })
    }

    @Test fun collabAndSpellToolsHaveTheirKeyFields() {
        val tools = Tools.definitions().associateBy { it.name }
        fun props(name: String) = tools[name]!!.parameters.jsonObject["properties"]!!.jsonObject
        assertTrue(props("collab_create").containsKey("kind"))
        assertTrue(props("collab_join").containsKey("code"))
        assertTrue(props("collab_push").containsKey("content"))
        assertTrue(props("collab_comment").containsKey("text"))
        assertTrue(props("tree_docs_spell").containsKey("action"))
        assertTrue(props("tree_docs_insert").containsKey("type"))
        assertTrue(props("pdf_protect").containsKey("userPassword"))
        assertTrue(props("pdf_batch").containsKey("op"))
    }
}
