package hu.treeai.android

import hu.treeai.android.agent.Engine
import hu.treeai.android.model.Agent
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.Settings
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.sync.GroupChat
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GroupChatTest {
    @Test fun codeNormalizalasEsMegjelenites() {
        assertEquals("ABCDEFGHJK", GroupChat.normalizeCode("abcde-fghjk"))
        assertEquals("ABCDE-FGHJK", GroupChat.displayCode("abcde-fghjk"))
        assertEquals(10, GroupChat.newCode().length)
        assertTrue(GroupChat.newCode().all { it in GroupChat.CODE_ALPHABET })
    }

    @Test fun groupIdEsKulcsDeterministic() {
        val a = GroupChat.groupId("ABCDE-FGHJK")
        assertEquals("yg4Dw7NXb_3mB0IYuhVz5ybCeohaqPpG", a)
        assertEquals(a, GroupChat.groupId("abcdefghjk"))
        assertEquals(32, a.length)
        assertArrayEquals(GroupChat.key("ABCDE-FGHJK"), GroupChat.key("ABCDE-FGHJK"))
        assertNotEquals(a, GroupChat.groupId("ABCDE-FGHJM"))
    }

    @Test fun firebaseProjektBeepitettEsSettingsNemTartalmazFirebaseMezot() {
        assertEquals("treeai-app", FirestoreClient.PROJECT_ID)
        val names = (0 until Settings.serializer().descriptor.elementsCount).map { Settings.serializer().descriptor.getElementName(it) }
        assertFalse(names.any { it.lowercase().contains("firebase") || it.lowercase().contains("project") })
    }

    @Test fun titkositasVisszafejtes() {
        val ct = GroupChat.encrypt("ABCDE-FGHJK", "titkos csoportüzenet")
        assertEquals("titkos csoportüzenet", GroupChat.decrypt("ABCDE-FGHJK", ct))
    }

    @Test fun uzenetekOsszefesulnekEsNemDuplikalodnak() {
        val a = GroupChat.RemoteMessage("1", "a", "Anna", "user", "m1", 1)
        val b = GroupChat.RemoteMessage("2", "b", "Béla", "user", "m2", 2)
        assertEquals(listOf("1", "2"), GroupChat.mergeMessages(listOf(a), listOf(a, b)).map { it.id })
    }

    @Test fun aiTriggerSzabaly() {
        assertTrue(GroupChat.aiTrigger("@ai segíts"))
        assertTrue(GroupChat.aiTrigger("@Bit foglald össze"))
        assertTrue(GroupChat.aiTrigger("/ai válaszolj"))
        assertFalse(GroupChat.aiTrigger("szia"))
        assertFalse(GroupChat.aiTrigger("email@airbnb.com"))
    }

    @Test fun eltavolitottTagFelismerese() {
        val member = GroupChat.Member("Anna", 1, "m1")
        assertFalse(GroupChat.removed("m1", listOf(member)))
        assertTrue(GroupChat.removed("m2", listOf(member)))
    }

    @Test fun perChatModellPrecedencia() {
        val agent = Agent("a", name = "A", model = "agent-model")
        val settings = Settings(model = "global-model")
        assertEquals("conv-model", Engine.selectedModel(Conversation("c", "a", model = "conv-model"), agent, settings))
        assertEquals("agent-model", Engine.selectedModel(Conversation("c", "a"), agent, settings))
        assertEquals("global-model", Engine.selectedModel(Conversation("c", "a"), agent.copy(model = ""), settings))
    }
}
