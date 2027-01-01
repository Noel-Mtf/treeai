package hu.treeai.android

import hu.treeai.android.model.ScheduleItem
import hu.treeai.android.sync.CloudMore
import hu.treeai.android.sync.MoreAdapter
import hu.treeai.android.sync.MORE_ADAPTERS
import hu.treeai.android.core.AppJson
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class CloudMoreTest {
    private fun local(id: String, at: Long, text: String = "helyi") = CloudMore.Local(id, at, buildJsonObject { put("id", JsonPrimitive(id)); put("name", JsonPrimitive(text)) })
    private fun remote(id: String, at: Long, device: String = "desktop", deleted: Boolean = false, text: String = "távoli") = CloudMore.Remote("agents__$id", id, "agents", at, deleted, device, "ut-$at", CloudMore.payload("agents", id, buildJsonObject { put("id", JsonPrimitive(id)); put("name", JsonPrimitive(text)) }, at, deleted))

    @Test fun syncIdAndPathMatchNotesProtocol() { val c = "árvíztűrő 42"; assertEquals(CloudMore.syncId(c), CloudMore.syncId(" $c ")); assertEquals("treeaiNotes/${CloudMore.syncId(c)}/more", CloudMore.path(c)); assertEquals("agents__a", CloudMore.docIdFor("agents", "a")); assertEquals("prefs", CloudMore.docIdFor("prefs", "prefs", true)) }
    @Test fun parseAndPayloadShape() { assertEquals("agents" to "a", CloudMore.parseDocId("agents__a")); val p = CloudMore.payload("agents", "a", buildJsonObject { put("name", JsonPrimitive("x")) }, 12); assertEquals(2L, p["v"]!!.jsonPrimitive.long); assertEquals("agents", p["item"]!!.jsonPrimitive.content); assertFalse(p.containsKey("deleted")) }
    @Test fun newerRemoteIsApplied() { val p = CloudMore.planItem("agents", listOf(local("a", 10)), mapOf(), listOf(remote("a", 11)), 20); assertTrue(p.ops.any { it.type == "apply" }); assertFalse(p.ops.any { it.type == "push" }) }
    @Test fun newerLocalIsPushed() { val p = CloudMore.planItem("agents", listOf(local("a", 20)), mapOf(), listOf(remote("a", 11)), 30); assertTrue(p.ops.any { it.type == "push" }) }
    @Test fun equalTimeAndroidTakesDesktopValue() { val p = CloudMore.planItem("agents", listOf(local("a", 10, "telefon")), mapOf(), listOf(remote("a", 10, "desktop", false, "laptop")), 20); assertTrue(p.ops.any { it.type == "apply" }); assertFalse(p.ops.any { it.type == "push" }) }
    @Test fun deletedRemoteRemovesLocal() { val p = CloudMore.planItem("agents", listOf(local("a", 10)), mapOf(), listOf(remote("a", 11, deleted = true)), 20); assertTrue(p.ops.any { it.type == "remove" }) }
    @Test fun missingLocalCreatesTombstoneAndRecreatedRecordCanWin() { val p = CloudMore.planItem("agents", emptyList(), mapOf("a" to CloudMore.Entry(20, 0)), emptyList(), 20); assertTrue(p.ops.any { it.type == "push" && it.deleted }); val q = CloudMore.planItem("agents", listOf(local("a", 30, "új")), mapOf("a" to CloudMore.Entry(20, 20)), listOf(remote("a", 20, deleted = true)), 30); assertTrue(q.ops.any { it.type == "push" && !it.deleted }) }
    @Test fun unsupportedTypesAreNotAdaptersAndSizeLimitIsDefined() { assertEquals(setOf("agents","team","schedules","watchers","macros","knowledge","tasks","prefs"), MORE_ADAPTERS.map(MoreAdapter::id).toSet()); assertEquals(850000, CloudMore.MAX_CT_CHARS) }
    @Test fun schedulesAdapterUsesFrequencyObject() { val a = MORE_ADAPTERS.first { it.id == "schedules" }; assertFalse(a.single); val s = ScheduleItem("s1", "Cím", "Kérés", hour = 8, minute = 5, days = listOf(2)); val o = AppJson.encodeToJsonElement(ScheduleItem.serializer(), s).jsonObject; assertEquals(2, s.days.single()); assertEquals("Cím", o["title"]!!.jsonPrimitive.content) }
    @Test fun prefsIsSingleAdapter() { assertTrue(MORE_ADAPTERS.first { it.id == "prefs" }.single); assertEquals("prefs", CloudMore.docIdFor("prefs", "prefs", true)) }
}
