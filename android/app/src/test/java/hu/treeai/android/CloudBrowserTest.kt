package hu.treeai.android

import hu.treeai.android.remote.RelayCrypto
import hu.treeai.android.sync.CloudBrowser
import hu.treeai.android.sync.CloudNotes
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 1.0.18 – a beépített böngésző titkosított szinkronjának öntesztje (JVM, hálózat nélkül). */
class CloudBrowserTest {
    private val code = "browser-szinkron-kód-018"

    @Test fun sameRoomAndKeyAsNotes() {
        assertEquals(CloudNotes.syncId(code), CloudBrowser.syncId(code))
        assertEquals(CloudBrowser.syncId(code), CloudBrowser.syncId("  $code  "))
        assertEquals("treeaiNotes/${CloudNotes.syncId(code)}/browser", CloudBrowser.path(code))
        assertArrayEquals(CloudNotes.key(code), CloudBrowser.key(code))
        assertEquals(listOf("history", "bookmarks", "settings", "passwords"), CloudBrowser.ITEMS)
        assertEquals(2L, CloudBrowser.ENC_VERSION)
    }

    @Test fun remotePayloadDecryptsWithTheSameKey() {
        val payload = JsonObject(
            mapOf(
                "items" to kotlinx.serialization.json.JsonPrimitive("x"),
                "device" to kotlinx.serialization.json.JsonPrimitive("android"),
                "history" to kotlinx.serialization.json.JsonPrimitive("[]")
            )
        )
        val ct = RelayCrypto.seal(payload.toString(), CloudBrowser.key(code))
        val back = CloudBrowser.decodeRemote("browser", ct, code)
        assertEquals("android", back["device"]?.jsonPrimitive?.content)
        assertEquals("[]", back["history"]?.jsonPrimitive?.content)
        assertEquals(payload, back.jsonObject)
        // más kóddal nem nyitható meg
        val failed = runCatching { CloudBrowser.decodeRemote("browser", ct, "masik-kod") }.isFailure
        assertTrue("idegen kóddal a visszafejtés nem sikerülhet", failed)
    }
}
