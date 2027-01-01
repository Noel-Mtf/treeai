package hu.treeai.android

import hu.treeai.android.sync.CloudCollab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CloudCollabTest {
    @Test fun codeNormalisationMatchesDesktop() {
        assertEquals("ABCDEF", CloudCollab.normalizeCode(" abcd-ef  "))
        assertEquals("ABCD2345", CloudCollab.normalizeCode(" abcd-23 45 "))
        assertEquals("", CloudCollab.normalizeCode("abc"))
        assertEquals("", CloudCollab.normalizeCode("---"))
    }

    @Test fun roomIdMatchesDesktopDerivation() {
        // crypto.createHash('sha256').update('treeai-collab|' + code.trim()).digest('base64url').slice(0, 32)
        assertEquals("-mWznesjObYd_VyYcVVCPOmt2bz-qrPb", CloudCollab.roomId(" ABCD-EFGH "))
    }

    @Test fun rawEnvelopeRoundTripWorksForPayloadAndComment() {
        val code = "ABCD-EFGH"
        val payload = "{\"kind\":\"docs\",\"payload\":\"zip-base64\",\"rev\":2}"
        val comment = CloudCollab.encryptComment(code, "Megjegyzés", "Anna", "2. oldal", 1234L)
        assertEquals(payload, CloudCollab.decryptRaw(code, CloudCollab.encryptRaw(code, payload)))
        val opened = CloudCollab.decryptRaw(code, comment)
        assertTrue(opened.contains("Megjegyzés"))
        assertTrue(opened.contains("2. oldal"))
    }

    @Test fun conflictDetectionUsesExpectedRevision() {
        assertFalse(CloudCollab.isConflict(4L, null))
        assertFalse(CloudCollab.isConflict(4L, 4L))
        assertTrue(CloudCollab.isConflict(5L, 4L))
        assertFalse(CloudCollab.isConflict(3L, 4L))
    }

    @Test fun memberFilteringDropsOnlyExpiredPresence() {
        val now = 1_000_000L
        val members = CloudCollab.filterMembersByAge(
            listOf("Anna" to (now - 119_999L), "Béla" to (now - 120_001L), "Csilla" to now), now, 120_000L
        )
        assertEquals(listOf("Anna", "Csilla"), members)
    }
}
