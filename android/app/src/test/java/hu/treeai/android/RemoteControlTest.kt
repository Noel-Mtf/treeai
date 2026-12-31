package hu.treeai.android

import hu.treeai.android.remote.RemoteControlProtocol
import hu.treeai.android.remote.WakeOnLan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteControlTest {
    @Test fun magicPacketHatFFEsTizenhatMac() {
        val p = WakeOnLan.magicPacket("01:23:45:67:89:ab")
        assertEquals(102, p.size)
        assertTrue(p.take(6).all { it == 0xff.toByte() })
        val mac = byteArrayOf(1, 0x23, 0x45, 0x67, 0x89.toByte(), 0xab.toByte())
        repeat(16) { assertArrayEquals(mac, p.copyOfRange(6 + it * 6, 12 + it * 6)) }
    }

    @Test fun coordinateAtvaltasa() {
        assertEquals(640, RemoteControlProtocol.coordinate(320, 640, 1280))
        assertEquals(0, RemoteControlProtocol.coordinate(0, 640, 1280))
        assertEquals(1279, RemoteControlProtocol.coordinate(640, 640, 1280))
    }

    @Test fun keyNormalizalas() {
        assertEquals("backspace", RemoteControlProtocol.normalizeKey("DEL"))
        assertEquals("esc", RemoteControlProtocol.normalizeKey("Escape"))
    }

    @Test fun ctlParancsJson() {
        val c = RemoteControlProtocol.ctlCmd("tap", mapOf("x" to "12", "y" to "34"))
        assertEquals("tap", c["t"]?.toString()?.trim('"'))
        assertEquals("12", c["x"]?.toString()?.trim('"'))
    }

    @Test fun frissitesiVarakozasNemNegativ() {
        assertEquals(0L, RemoteControlProtocol.refreshDelayMs(1000, 0, 500))
        assertEquals(300L, RemoteControlProtocol.refreshDelayMs(1200, 1000, 500))
    }
}
