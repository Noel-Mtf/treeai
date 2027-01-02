package hu.treeai.android
import hu.treeai.android.model.MemoryItem
import hu.treeai.android.sync.CloudMemory
import hu.treeai.android.sync.CloudNotes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
class CloudMemoryTest {
    @Test fun scopeRoundTrip() {
        assertEquals("global", CloudMemory.scopeOf(""))
        assertEquals("agent:bit", CloudMemory.scopeOf("bit"))
        assertEquals("", CloudMemory.agentIdOfScope("global"))
        assertEquals("bit", CloudMemory.agentIdOfScope("agent:bit"))
    }
    @Test fun pathUsesNotesSyncIdAndMemoryCollection() {
        val code = "árvíztűrő tükörfúrógép"
        val p = CloudMemory.path(code)
        assertEquals("treeaiNotes/${CloudNotes.syncId(code)}/memory", p)
        assertEquals(p, CloudMemory.path("  $code  "))
        assertTrue(CloudMemory.syncId(code).isNotBlank())
    }
    @Test fun encryptDecryptRoundTrip() {
        val code = "titkos kód 42"
        val m = MemoryItem(id = "m1", text = "A nevem Noel 🌳", agentId = "bit", createdAt = 1000L, updatedAt = 2000L, source = "auto")
        val payload = CloudMemory.payloadOf(m)
        val ct = CloudMemory.encrypt(code, payload)
        assertTrue(ct.isNotBlank())
        assertTrue("a titkosított szöveg nem tartalmazhatja a nyílt szöveget", !ct.contains("Noel"))
        val back = CloudMemory.decrypt(code, ct)
        assertEquals(payload, back)
        val item = CloudMemory.itemFromPayload(back, "m1")
        assertEquals(m.text, item.text)
        assertEquals("bit", item.agentId)
        assertEquals(2000L, item.updatedAt)
        assertEquals("auto", item.source)
        assertNotEquals("minden titkosítás új IV-vel készül", ct, CloudMemory.encrypt(code, payload))
    }
    @Test fun itemFromPayloadDefaults() {
        val p = hu.treeai.android.core.AppJson.parseToJsonElement("""{"text":"Szia","scope":"global","createdAt":5}""") as kotlinx.serialization.json.JsonObject
        val it = CloudMemory.itemFromPayload(p, "x1")
        assertEquals("x1", it.id)
        assertEquals("Szia", it.text)
        assertEquals("", it.agentId)
        assertEquals(5L, it.updatedAt)
        assertEquals("user", it.source)
    }
}
