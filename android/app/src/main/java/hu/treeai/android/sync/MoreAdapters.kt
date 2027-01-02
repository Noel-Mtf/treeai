package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.fileio.FileProjects
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.mcp.McpOAuth
import hu.treeai.android.model.*
import hu.treeai.android.shop.ShopProfile
import hu.treeai.android.undo.UndoActions
import kotlinx.serialization.json.*
import java.io.File
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * A több adat titkosított szinkronjának típusai a telefonon (0.5.0 – 1.0.20).
 *
 * Az [apply] negyedik argumentuma a küldő eszköz (0.5.1): ha a rekord a laptopról jött, az
 * eszközönkénti típusok (projektek, megnyitott fájlok, szerkesztő-dokumentumok, visszavonás-napló,
 * statisztika) a [MoreForeign] tárolóba kerülnek – csak megjelenítésre, a helyi adatokat nem írják
 * felül, és változtatás nélkül kerülnek vissza a felhőbe (nincs ping-pong).
 */
data class MoreAdapter(val id: String, val title: String, val single: Boolean = false, val list: () -> List<CloudMore.Local>, val apply: (String, JsonObject, Long, String) -> Boolean, val remove: (String) -> Boolean)

private inline fun <reified T> enc(v: T): JsonObject = AppJson.encodeToJsonElement(v).jsonObject
private inline fun <reified T> dec(v: JsonObject): T = AppJson.decodeFromJsonElement(v)
private fun withId(o: JsonObject, id: String) = JsonObject(o.toMutableMap().apply { put("id", JsonPrimitive(id)) })
private fun time(o: JsonObject) = o["updatedAt"]?.jsonPrimitive?.longOrNull ?: o["createdAt"]?.jsonPrimitive?.longOrNull ?: o["addedAt"]?.jsonPrimitive?.longOrNull ?: 0L
private fun row(o: JsonObject): CloudMore.Local = CloudMore.Local(o["id"]!!.jsonPrimitive.content, time(o), JsonObject(o.filterKeys { it != "updatedAt" }))
private fun records(id: String, title: String, read: () -> List<JsonObject>, put: (String, JsonObject, Long) -> Boolean, del: (String) -> Boolean) =
    MoreAdapter(id, title, list = { read().map(::row) }, apply = { rid, o, at, _ -> put(rid, o, at) }, remove = del)

private fun isoOf(ms: Long): String {
    if (ms <= 0) return ""
    val f = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US); f.timeZone = TimeZone.getTimeZone("UTC")
    return f.format(Date(ms))
}
private fun dayOf(ms: Long): String { val f = SimpleDateFormat("yyyy-MM-dd", Locale.US); return f.format(Date(ms)) }
private fun monthOf(ms: Long): String { val f = SimpleDateFormat("yyyy-MM", Locale.US); return f.format(Date(ms)) }

/**
 * Eszközönkénti típus: a saját rekordok a helyi listában, a másik eszközé a [MoreForeign] tárolóban.
 * A [put] csak akkor kell, ha a saját eszközről visszaérkező rekordot vissza lehet állítani.
 */
private fun deviceRecords(
    id: String, title: String,
    read: () -> List<CloudMore.Local>,
    put: ((String, JsonObject, Long) -> Boolean)? = null,
    del: ((String) -> Boolean)? = null
) = MoreAdapter(id, title,
    list = { read() + MoreForeign.list(id) },
    apply = { rid, o, at, sender ->
        val dev = sender.ifBlank { o["device"]?.jsonPrimitive?.contentOrNull ?: "" }
        if (dev.isBlank() || dev == CloudMore.DEVICE) { if (put == null) false else put(rid, o, at) }
        else MoreForeign.put(id, rid, o, at)
    },
    remove = { rid -> if (MoreForeign.del(id, rid)) true else (del?.invoke(rid) ?: false) })

/** Csak megjelenítésre tartott típus (a laptop nyilvántartása a telefonon): a saját lista üres. */
private fun foreignOnly(id: String, title: String) = MoreAdapter(id, title,
    list = { MoreForeign.list(id) },
    apply = { rid, o, at, sender ->
        val dev = sender.ifBlank { o["device"]?.jsonPrimitive?.contentOrNull ?: "" }
        if (dev.isBlank() || dev == CloudMore.DEVICE) false else MoreForeign.put(id, rid, o, at)
    },
    remove = { rid -> MoreForeign.del(id, rid) })

/** Időbélyeg-pillanatképekhez (statisztika): csak akkor lép előre, ha a tartalom tényleg változott. */
internal object MoreStamp {
    private var cache: MutableMap<String, Pair<String, Long>>? = null
    internal var readFn: (String) -> String = { Kv.get("moreStamps.v1", "") }
    internal var writeFn: (String) -> Unit = { Kv.put("moreStamps.v1", it) }
    internal fun reset() { cache = null }
    private fun load(): MutableMap<String, Pair<String, Long>> {
        cache?.let { return it }
        val out = HashMap<String, Pair<String, Long>>()
        runCatching {
            val raw = readFn("moreStamps.v1")
            if (raw.isNotBlank()) for ((k, v) in AppJson.parseToJsonElement(raw).jsonObject) {
                val o = v as? JsonObject ?: continue
                out[k] = (o["hash"]?.jsonPrimitive?.contentOrNull ?: "") to (o["at"]?.jsonPrimitive?.longOrNull ?: 0L)
            }
        }
        cache = out
        return out
    }
    private fun hash(text: String): String = MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
    fun forKey(key: String, value: JsonElement): Long {
        val h = hash(value.toString()); val m = load(); val cur = m[key]
        if (cur != null && cur.first == h && cur.second > 0) return cur.second
        val at = System.currentTimeMillis(); m[key] = h to at
        runCatching { writeFn(buildJsonObject { for ((k, v) in m) put(k, buildJsonObject { put("hash", v.first); put("at", v.second) }) }.toString()) }
        return at
    }
}

/* ------------------------------- statisztika ------------------------------- */
/** A telefon saját statisztikája (ugyanaz a szerkezet, mint a laptopé – eszközönként külön jelenik meg). */
internal fun statsSnapshot(): JsonObject {
    val chats = runCatching { Db.chats.toList() }.getOrDefault(emptyList())
    val agents = runCatching { Db.agents.toList() }.getOrDefault(emptyList())
    val msgs = chats.flatMap { it.messages }
    val user = msgs.count { it.role == "user" }
    val assistant = msgs.count { it.role == "assistant" }
    val toolCalls = msgs.sumOf { it.tools.size }
    val tin = msgs.sumOf { it.tokensIn.toLong() }
    val tout = msgs.sumOf { it.tokensOut.toLong() }
    val now = System.currentTimeMillis()
    val dayStart = now - 13L * 86_400_000L
    val daily = msgs.filter { it.createdAt >= dayStart }.groupBy { dayOf(it.createdAt) }.map { (d, list) ->
        buildJsonObject { put("date", d); put("messages", list.size); put("tokens", list.sumOf { (it.tokensIn + it.tokensOut).toLong() }); put("toolCalls", list.sumOf { it.tools.size }) }
    }.sortedBy { it["date"]?.jsonPrimitive?.contentOrNull ?: "" }
    val usage = runCatching { Db.usage.toList() }.getOrDefault(emptyList())
    val byMonth = usage.groupBy { monthOf(it.ts) }.map { (m, list) ->
        buildJsonObject { put("month", m); put("usd", list.sumOf { it.costUsd }); put("tokens", list.sumOf { (it.tokensIn + it.tokensOut).toLong() }) }
    }.sortedBy { it["month"]?.jsonPrimitive?.contentOrNull ?: "" }.takeLast(12)
    val thisMonth = monthOf(now)
    val body = buildJsonObject {
        put("device", CloudMore.DEVICE)
        put("agents", buildJsonObject { put("total", agents.size); put("bit", agents.count { it.kind == "bit" }); put("byte", agents.count { it.kind == "byte" }) })
        put("conversations", chats.count { it.kind == "local" })
        put("messages", buildJsonObject { put("total", msgs.size); put("user", user); put("assistant", assistant); put("tool", toolCalls) })
        put("toolCalls", toolCalls)
        put("tokens", buildJsonObject { put("prompt", tin); put("completion", tout); put("total", tin + tout) })
        put("daily", JsonArray(daily))
        put("cost", buildJsonObject { put("month", thisMonth); put("spentUsd", usage.filter { monthOf(it.ts) == thisMonth }.sumOf { it.costUsd }); put("byMonth", JsonArray(byMonth)) })
    }
    val at = MoreStamp.forKey("stats", body)
    return JsonObject(body.toMutableMap().apply { put("at", JsonPrimitive(isoOf(at))) })
}

/* ------------------------------ ütemezések ------------------------------ */
private fun scheduleOut(s: ScheduleItem): JsonObject { val o = enc(s).toMutableMap(); listOf("lastRunAt","lastResult","condition","conditionText","lastHash","lastSkipped","lastConditionMet").forEach(o::remove); val days = s.days.distinct().sorted(); o["frequency"] = buildJsonObject { put("type", if (days.size == 1) "weekly" else "daily"); put("time", "%02d:%02d".format(s.hour, s.minute)); put("weekday", ((days.firstOrNull() ?: 1) - 1).coerceIn(0, 6)) }; return JsonObject(o) }
private fun scheduleIn(id: String, o: JsonObject): ScheduleItem { val f = o["frequency"] as? JsonObject; val parts = f?.get("time")?.jsonPrimitive?.contentOrNull.orEmpty().split(":"); val d = ((f?.get("weekday")?.jsonPrimitive?.intOrNull ?: 0) + 1).coerceIn(1, 7); return ScheduleItem(id, o["title"]?.jsonPrimitive?.contentOrNull ?: "", o["prompt"]?.jsonPrimitive?.contentOrNull ?: "", o["agentId"]?.jsonPrimitive?.contentOrNull ?: "bit", parts.getOrNull(0)?.toIntOrNull() ?: 9, parts.getOrNull(1)?.toIntOrNull() ?: 0, if (f?.get("type")?.jsonPrimitive?.contentOrNull == "weekly") listOf(d) else listOf(1,2,3,4,5,6,7), o["enabled"]?.jsonPrimitive?.booleanOrNull ?: true) }

val MORE_ADAPTERS = listOf(
    records("agents", "Ügynökök", { Db.agents.map { enc(it) } }, { id, o, _ -> Db.upsertAgent(dec(withId(o, id))); true }, { Db.deleteAgent(it); true }),
    records("team", "Csapattábla", { Db.team.map { enc(it) } }, { id, o, _ -> Db.saveTeam(dec(withId(o, id))); true }, { Db.deleteTeam(it); true }),
    MoreAdapter("schedules", "Ütemezések", list = { Db.schedules.map { row(scheduleOut(it)) } }, apply = { id, o, _, _ -> Db.saveSchedule(scheduleIn(id, o)); true }, remove = { Db.deleteSchedule(it); true }),
    records("watchers", "Mappafigyelők", { Db.watchers.map { val o = enc(it).toMutableMap(); o["folder"] = JsonPrimitive(it.folderName); JsonObject(o) } }, { id, o, _ -> Db.saveWatcher(dec(withId(o, id))); true }, { Db.deleteWatcher(it); true }),
    records("macros", "Makrók", { Db.macros.map { m -> val o = enc(m).toMutableMap(); o["steps"] = JsonArray(m.steps.map { buildJsonObject { put("tool", it); put("args", buildJsonObject {}) } }); JsonObject(o) } }, { id, o, _ -> val steps = (o["steps"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.get("tool")?.jsonPrimitive?.contentOrNull } ?: emptyList(); Db.saveMacro(dec(withId(JsonObject(o.toMutableMap().apply { put("steps", JsonArray(steps.map(::JsonPrimitive))) }), id))); true }, { Db.deleteMacro(it); true }),
    records("knowledge", "Tudásbázis", { Db.knowledge.map { enc(it) } }, { id, o, _ -> Db.saveKnowledge(dec(withId(o, id))); true }, { Db.deleteKnowledge(it); true }),
    records("tasks", "Háttérfeladatok", { Db.tasks.map { val o = enc(it).toMutableMap(); o["instruction"] = JsonPrimitive(it.prompt); JsonObject(o) } }, { id, o, _ -> val p = o["prompt"] ?: o["instruction"] ?: JsonPrimitive(""); Db.saveTask(dec(withId(JsonObject(o.toMutableMap().apply { put("prompt", p) }), id))); true }, { rid -> Db.tasks.removeAll { it.id == rid }; Db.save("tasks"); true }),
    /* 1.0.20 – MCP OAuth-állapot: a tokenek és a kliens titka a titkosított borítékban utaznak. */
    MoreAdapter("mcpauth", "MCP OAuth-állapot (tokenek)",
        list = { runCatching { McpOAuth.listSync() }.getOrDefault(emptyList()).map { (k, at, data) -> CloudMore.Local(k, at, data) } },
        apply = { key, o, at, _ -> runCatching { McpOAuth.importEntry(key, o, at) }.getOrDefault(false) },
        remove = { key -> runCatching { McpOAuth.removeEntry(key) }.getOrDefault(false) }),
    /* 1.0.20 – projektek nyilvántartása (a munkamappák fájljai nem mennek fel, csak a lista). */
    deviceRecords("projects", "Projektek",
        read = { runCatching { FileProjects.list.toList() }.getOrDefault(emptyList()).map { p ->
            CloudMore.Local(p.id, maxOf(1L, p.addedAt), buildJsonObject { put("name", p.name); put("path", p.uri); put("addedAt", isoOf(p.addedAt)); put("device", CloudMore.DEVICE); put("active", false) })
        } }),
    /* 1.0.20 – a négy nagy funkció nyilvántartása a laptopról (a telefon saját oldalai a dokumentum-szinkronnal jönnek). */
    foreignOnly("pages", "WebPages oldalak (laptop)"),
    foreignOnly("games", "Játékok (laptop)"),
    foreignOnly("treed", "TreeD munkák (laptop)"),
    foreignOnly("apps", "TreeApps alkalmazások (laptop)"),
    /* 1.0.20 – eszközönkénti típusok. */
    foreignOnly("editordocs", "Szerkesztő-dokumentumok"),
    deviceRecords("openfiles", "Megnyitott fájlok",
        read = { runCatching { OpenedFiles.docs.toList() }.getOrDefault(emptyList()).map { d ->
            CloudMore.Local(d.id, maxOf(1L, d.addedAt), buildJsonObject { put("device", CloudMore.DEVICE); put("name", d.name.take(200)); put("ext", d.ext); put("kind", d.kind); put("size", d.size) })
        } }),
    deviceRecords("undolog", "Visszavonás-napló",
        read = { runCatching { UndoActions.list() }.getOrDefault(emptyList()).map { e ->
            CloudMore.Local(e.id, maxOf(1L, maxOf(e.at, e.revertedAt)), buildJsonObject {
                put("device", CloudMore.DEVICE); put("kind", e.kind); put("tool", e.tool); put("label", e.label.take(200))
                put("name", File(e.path).name); put("reverted", e.reverted); if (e.revertedAt > 0) put("revertedAt", e.revertedAt); put("size", e.size)
            })
        } }),
    MoreAdapter("stats", "Token- és költségstatisztika",
        list = { runCatching { listOf(CloudMore.Local(CloudMore.DEVICE, MoreStamp.forKey("stats", statsSnapshot()), statsSnapshot())) }.getOrDefault(emptyList()) },
        apply = { rid, o, at, sender -> val dev = sender.ifBlank { o["device"]?.jsonPrimitive?.contentOrNull ?: "" }; if (dev.isBlank() || dev == CloudMore.DEVICE) false else MoreForeign.put("stats", rid, o, at) },
        remove = { rid -> MoreForeign.del("stats", rid) }),
    /* 1.0.20 – bevásárlási profil (szállítási cím + bankkártya): csak a titkosított borítékban. */
    MoreAdapter("shop", "Bevásárlási profil", single = true,
        list = { runCatching { val p = ShopProfile.load(); listOf(CloudMore.Local("shop", p?.updatedAt ?: 0L, ShopProfile.exportData(p))) }.getOrDefault(emptyList()) },
        apply = { _, o, at, _ -> runCatching { ShopProfile.importData(o, at) }.getOrDefault(false) },
        remove = { false }),
    MoreAdapter("prefs", "Quick Chat és panelbeállítások", single = true, list = { val s = Db.settings.value; listOf(CloudMore.Local("prefs", s.prefsUpdatedAt, buildJsonObject { put("quickChat", buildJsonObject { put("enabled", s.quickBubble); put("opacity", s.quickBubbleOpacity); put("size", s.quickBubbleSize); put("agentId", s.quickChatAgentId) }); put("panels", buildJsonObject {}) })) }, apply = { _, o, stamp, _ -> val q = o["quickChat"] as? JsonObject ?: buildJsonObject {}; Db.updateSettings { it.copy(quickBubble = q["enabled"]?.jsonPrimitive?.booleanOrNull ?: it.quickBubble, quickBubbleOpacity = q["opacity"]?.jsonPrimitive?.doubleOrNull ?: it.quickBubbleOpacity, quickBubbleSize = q["size"]?.jsonPrimitive?.intOrNull ?: it.quickBubbleSize, quickChatAgentId = q["agentId"]?.jsonPrimitive?.contentOrNull ?: it.quickChatAgentId, prefsUpdatedAt = stamp) }; true }, remove = { false })
)
