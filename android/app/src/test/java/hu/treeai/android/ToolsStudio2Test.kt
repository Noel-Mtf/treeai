package hu.treeai.android

import hu.treeai.android.agent.Tools
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ToolsStudio2Test {
    private val names = listOf(
        "create_page", "update_page", "list_pages",
        "create_game", "update_game", "list_games", "rebuild_game",
        "create_3d", "update_3d", "list_3d", "export_3d",
        "tree_docs_create", "tree_docs_list", "tree_docs_export", "tree_docs_template",
        "tree_slides_create", "tree_slides_list", "tree_slides_export", "tree_slides_template",
        "pdf_edit", "request_secret", "fill_secret",
        "delete_page", "delete_game", "delete_3d", "delete_app", "preview_game", "preview_3d",
        "tree_docs_publish", "tree_docs_unpublish", "tree_slides_publish", "tree_slides_unpublish"
    )

    @Test fun everyStudio2ToolIsRegisteredWithObjectSchema() {
        val tools = Tools.definitions().associateBy { it.name }
        names.forEach { name ->
            val tool = tools[name]
            assertNotNull("Hiányzó eszköz: $name", tool)
            val schema = tool!!.parameters.jsonObject
            assertEquals("object", schema["type"]?.jsonPrimitive?.content)
            assertTrue(schema.containsKey("properties"))
        }
    }
}
