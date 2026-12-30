package hu.treeai.android

import hu.treeai.android.mcp.Mcp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class McpTest {
    @Test fun exposeNameBasic() {
        assertEquals("mcp_filesystem_read_file", Mcp.exposeName("filesystem", "read_file"))
        assertEquals("mcp_github_create-issue", Mcp.exposeName("github", "create-issue"))
    }

    @Test fun exposeNameSanitizes() {
        val n = Mcp.exposeName("My Server!", "do.thing/now")
        assertTrue(n.startsWith("mcp_MyServer_"))
        assertTrue(Regex("^[a-zA-Z0-9_-]+$").matches(n))
        assertFalse(n.contains(" "))
        assertFalse(n.contains("."))
        assertEquals("mcp_srv_do_thing_now", Mcp.exposeName("srv", "do.thing/now"))
    }

    @Test fun exposeNameServerPartShortened() {
        // a szerver-azonosítóból legfeljebb 16 karakter kerül a névbe
        val n = Mcp.exposeName("nagyonhosszuszerver", "tool")
        assertEquals("mcp_nagyonhosszuszer_tool", n)
    }

    @Test fun exposeNameCappedAt64() {
        val longTool = "t".repeat(100)
        val n = Mcp.exposeName("server", longTool)
        assertEquals(64, n.length)
        assertTrue(n.startsWith("mcp_server_"))
    }

    @Test fun parseToolNameWithoutCacheIsNull() {
        assertNull(Mcp.parseToolName("mcp_valami_tool"))
        assertNull(Mcp.parseToolName(""))
        assertNull(Mcp.parseToolName("not_prefixed"))
    }
}
