package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Db
import hu.treeai.android.model.*
import kotlinx.serialization.json.*

data class MoreAdapter(val id: String, val title: String, val single: Boolean = false, val list: () -> List<CloudMore.Local>, val apply: (String, JsonObject, Long) -> Boolean, val remove: (String) -> Boolean)
private inline fun <reified T> enc(v: T): JsonObject = AppJson.encodeToJsonElement(v).jsonObject
private inline fun <reified T> dec(v: JsonObject): T = AppJson.decodeFromJsonElement(v)
private fun withId(o: JsonObject, id: String) = JsonObject(o.toMutableMap().apply { put("id", JsonPrimitive(id)) })
private fun time(o: JsonObject) = o["updatedAt"]?.jsonPrimitive?.longOrNull ?: o["createdAt"]?.jsonPrimitive?.longOrNull ?: o["addedAt"]?.jsonPrimitive?.longOrNull ?: 0L
private fun row(o: JsonObject): CloudMore.Local = CloudMore.Local(o["id"]!!.jsonPrimitive.content, time(o), JsonObject(o.filterKeys { it != "updatedAt" }))
private fun records(id: String, title: String, read: () -> List<JsonObject>, put: (String, JsonObject, Long) -> Boolean, del: (String) -> Boolean) = MoreAdapter(id, title, list = { read().map(::row) }, apply = put, remove = del)

private fun scheduleOut(s: ScheduleItem): JsonObject { val o = enc(s).toMutableMap(); listOf("lastRunAt","lastResult","condition","conditionText","lastHash","lastSkipped","lastConditionMet").forEach(o::remove); val days = s.days.distinct().sorted(); o["frequency"] = buildJsonObject { put("type", if (days.size == 1) "weekly" else "daily"); put("time", "%02d:%02d".format(s.hour, s.minute)); put("weekday", ((days.firstOrNull() ?: 1) - 1).coerceIn(0, 6)) }; return JsonObject(o) }
private fun scheduleIn(id: String, o: JsonObject): ScheduleItem { val f = o["frequency"] as? JsonObject; val parts = f?.get("time")?.jsonPrimitive?.contentOrNull.orEmpty().split(":"); val d = ((f?.get("weekday")?.jsonPrimitive?.intOrNull ?: 0) + 1).coerceIn(1, 7); return ScheduleItem(id, o["title"]?.jsonPrimitive?.contentOrNull ?: "", o["prompt"]?.jsonPrimitive?.contentOrNull ?: "", o["agentId"]?.jsonPrimitive?.contentOrNull ?: "bit", parts.getOrNull(0)?.toIntOrNull() ?: 9, parts.getOrNull(1)?.toIntOrNull() ?: 0, if (f?.get("type")?.jsonPrimitive?.contentOrNull == "weekly") listOf(d) else listOf(1,2,3,4,5,6,7), o["enabled"]?.jsonPrimitive?.booleanOrNull ?: true) }

val MORE_ADAPTERS = listOf(
    records("agents", "Ügynökök", { Db.agents.map { enc(it) } }, { id, o, _ -> Db.upsertAgent(dec(withId(o, id))); true }, { Db.deleteAgent(it); true }),
    records("team", "Csapattábla", { Db.team.map { enc(it) } }, { id, o, _ -> Db.saveTeam(dec(withId(o, id))); true }, { Db.deleteTeam(it); true }),
    MoreAdapter("schedules", "Ütemezések", list = { Db.schedules.map { row(scheduleOut(it)) } }, apply = { id, o, _ -> Db.saveSchedule(scheduleIn(id, o)); true }, remove = { Db.deleteSchedule(it); true }),
    records("watchers", "Mappafigyelők", { Db.watchers.map { val o = enc(it).toMutableMap(); o["folder"] = JsonPrimitive(it.folderName); JsonObject(o) } }, { id, o, _ -> Db.saveWatcher(dec(withId(o, id))); true }, { Db.deleteWatcher(it); true }),
    records("macros", "Makrók", { Db.macros.map { m -> val o = enc(m).toMutableMap(); o["steps"] = JsonArray(m.steps.map { buildJsonObject { put("tool", it); put("args", buildJsonObject {}) } }); JsonObject(o) } }, { id, o, _ -> val steps = (o["steps"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.get("tool")?.jsonPrimitive?.contentOrNull } ?: emptyList(); Db.saveMacro(dec(withId(JsonObject(o.toMutableMap().apply { put("steps", JsonArray(steps.map(::JsonPrimitive))) }), id))); true }, { Db.deleteMacro(it); true }),
    records("knowledge", "Tudásbázis", { Db.knowledge.map { enc(it) } }, { id, o, _ -> Db.saveKnowledge(dec(withId(o, id))); true }, { Db.deleteKnowledge(it); true }),
    records("tasks", "Háttérfeladatok", { Db.tasks.map { val o = enc(it).toMutableMap(); o["instruction"] = JsonPrimitive(it.prompt); JsonObject(o) } }, { id, o, _ -> val p = o["prompt"] ?: o["instruction"] ?: JsonPrimitive(""); Db.saveTask(dec(withId(JsonObject(o.toMutableMap().apply { put("prompt", p) }), id))); true }, { rid -> Db.tasks.removeAll { it.id == rid }; Db.save("tasks"); true }),
    MoreAdapter("prefs", "Quick Chat és panelbeállítások", single = true, list = { val s = Db.settings.value; listOf(CloudMore.Local("prefs", s.prefsUpdatedAt, buildJsonObject { put("quickChat", buildJsonObject { put("enabled", s.quickBubble); put("opacity", s.quickBubbleOpacity); put("size", s.quickBubbleSize); put("agentId", s.quickChatAgentId) }); put("panels", buildJsonObject {}) })) }, apply = { _, o, stamp -> val q = o["quickChat"] as? JsonObject ?: buildJsonObject {}; Db.updateSettings { it.copy(quickBubble = q["enabled"]?.jsonPrimitive?.booleanOrNull ?: it.quickBubble, quickBubbleOpacity = q["opacity"]?.jsonPrimitive?.doubleOrNull ?: it.quickBubbleOpacity, quickBubbleSize = q["size"]?.jsonPrimitive?.intOrNull ?: it.quickBubbleSize, quickChatAgentId = q["agentId"]?.jsonPrimitive?.contentOrNull ?: it.quickChatAgentId, prefsUpdatedAt = stamp) }; true }, remove = { false })
)
