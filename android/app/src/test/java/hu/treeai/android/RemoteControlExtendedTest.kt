package hu.treeai.android

import hu.treeai.android.remote.ControlApproval
import hu.treeai.android.remote.ControlApprovalState
import hu.treeai.android.remote.RemoteControlProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteControlExtendedTest {
    @Test fun fitPointMapsTapsInsideLetterboxedImage() {
        // 1000x500-as kép egy 1000x1000-es mezőben: felül és alul 250 px levélkeret, a kép 1000x500.
        assertEquals(960 to 270, RemoteControlProtocol.fitPoint(500f, 375f, 1000, 1000, 1000, 500, 1920, 1080))
        // a levélkeretbe koppintás a kép szélére esik (nem negatív, nem a mező széle)
        assertEquals(19 to 0, RemoteControlProtocol.fitPoint(10f, 10f, 1000, 1000, 1000, 500, 1920, 1080))
        assertEquals(1901 to 1079, RemoteControlProtocol.fitPoint(990f, 990f, 1000, 1000, 1000, 500, 1920, 1080))
        // azonos képarány: a pont a mező arányában számolódik
        assertEquals(960 to 540, RemoteControlProtocol.fitPoint(500f, 500f, 1000, 1000, 1000, 1000, 1920, 1080))
        // hibás méretek: 0, 0
        assertEquals(0 to 0, RemoteControlProtocol.fitPoint(1f, 1f, 0, 100, 100, 100, 1920, 1080))
    }
    @Test fun jpegMaxWidthKeepsAspectRatio() {
        assertEquals(720 to 405, RemoteControlProtocol.jpegScale(1920, 1080))
        assertEquals(640 to 480, RemoteControlProtocol.jpegScale(640, 480))
    }
    @Test fun approvalPendingGrantedDeniedTimeout() {
        val a = ControlApproval("r1", "Laptop")
        assertEquals("granted", ControlApprovalState.transition(a, "grant", "s1").state)
        assertEquals("s1", ControlApprovalState.transition(a, "grant", "s1").sid)
        assertEquals("denied", ControlApprovalState.transition(a, "deny").state)
        assertEquals("timeout", ControlApprovalState.transition(a, "timeout").state)
        assertEquals("granted", ControlApprovalState.transition(ControlApprovalState.transition(a, "grant", "s"), "timeout").state)
    }
    @Test fun safeFileNameRemovesTraversalAndControlChars() {
        val n = RemoteControlProtocol.safeFileName("../a:b\n.txt")
        assertTrue(!n.contains("/")); assertTrue(!n.contains("\n")); assertEquals("a_b_.txt", n)
    }
}
