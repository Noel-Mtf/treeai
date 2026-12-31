package hu.treeai.android.remote

import android.app.*
import android.content.*
import android.os.*
import androidx.core.content.ContextCompat
import hu.treeai.android.R
import hu.treeai.android.core.Notify
import hu.treeai.android.data.Db
import kotlinx.serialization.json.*
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Háttérben is futó, titkosított k/f relay-fogyasztó. */
class RelayControlService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val seq = ConcurrentHashMap<String, Long>()
    private val pending = ConcurrentHashMap<String, PendingRequest>()
    @Volatile private var running = false
    data class PendingRequest(val host: hu.treeai.android.model.RemoteHost, val rid: String, val from: String)
    override fun onCreate() { super.onCreate(); Notify.ensureChannels(this); current = this; startForeground(ID, notification()); running = true; handler.post(loop) }
    private fun notification(): Notification = Notification.Builder(this, Notify.CHANNEL_REMOTE).setSmallIcon(R.drawable.ic_stat_treeai).setContentTitle("TreeAI – távoli vezérlés figyelő").setContentText("A párosított laptop kéréseit figyelem").setOngoing(true).build()
    private val loop = object : Runnable { override fun run() { if (!running) return; if (Db.settings.value.remoteControlReceiving) pollAll(); handler.postDelayed(this, 1500L) } }
    private fun pollAll() { for (host in Db.hosts.toList()) if (host.secret.isNotBlank()) try { poll(host) } catch (_: Throwable) {} }
    private fun poll(host: hu.treeai.android.model.RemoteHost) {
        val fs = FirestoreClient(); val room = RelayCrypto.room(host.secret); val docs = fs.list(room, "k", "seq", 50); if (docs.isEmpty()) return
        val (complete, incomplete) = RelayCrypto.collect(docs); val key = RelayCrypto.key(host.secret)
        for (g in incomplete) if (System.currentTimeMillis() - g.at > 180000) g.docs.forEach { runCatching { fs.remove(room, "k", it) } }
        for (g in complete) { g.docs.forEach { runCatching { fs.remove(room, "k", it) } }; val obj = runCatching { Json.parseToJsonElement(RelayCrypto.open(g.joined(), key)).jsonObject }.getOrNull() ?: continue; handle(host, obj) }
    }
    private fun write(host: hu.treeai.android.model.RemoteHost, obj: JsonObject) {
        val fs = FirestoreClient(); val room = RelayCrypto.room(host.secret); val (eid, parts) = RelayCrypto.pack(obj.toString(), RelayCrypto.key(host.secret)); var n = seq[host.id] ?: System.currentTimeMillis() * 1000L
        parts.forEachIndexed { i, part -> n++; fs.write(room, "f", "${eid}_$i", mapOf("seq" to n, "eid" to eid, "p" to i, "n" to parts.size, "ct" to part, "at" to System.currentTimeMillis())) }; seq[host.id] = n
    }
    private fun handle(host: hu.treeai.android.model.RemoteHost, o: JsonObject) {
        when (o["t"]?.jsonPrimitive?.contentOrNull) {
            "ctl_req" -> { val rid = o["rid"]?.jsonPrimitive?.contentOrNull.orEmpty(); if (!Db.settings.value.remoteControlReceiving) { write(host, buildJsonObject { put("t", "ctl_deny"); put("rid", rid); put("reason", "Letiltva a telefonon.") }) } else { val p = PendingRequest(host, rid, o["from"]?.jsonPrimitive?.contentOrNull ?: "laptop"); pending[rid] = p; ApprovalUi.show(this, rid, host.name) } }
            "ctl_cmd" -> handleCommand(host, o)
            "ctl_end" -> { val sid = o["sid"]?.jsonPrimitive?.contentOrNull.orEmpty(); write(host, buildJsonObject { put("t", "ctl_end"); put("sid", sid) }); PhoneControlService.stop(this) }
        }
    }
    private fun handleCommand(host: hu.treeai.android.model.RemoteHost, o: JsonObject) {
        val sid = o["sid"]?.jsonPrimitive?.contentOrNull.orEmpty(); val cid = o["cid"]?.jsonPrimitive?.contentOrNull ?: ""; val cmd = o["cmd"] as? JsonObject ?: buildJsonObject {}
        if (sid != PhoneControlService.sessionId) return
        val type = cmd["t"]?.jsonPrimitive?.contentOrNull.orEmpty()
        if (type == "frame") { PhoneControlService.requestFrame(cid); write(host, buildJsonObject { put("t", "ctl_res"); put("sid", sid); put("cid", cid); put("ok", true) }); return }
        if (type == "stop") { write(host, buildJsonObject { put("t", "ctl_end"); put("sid", sid) }); PhoneControlService.stop(this); return }
        val svc = TreeAiAccessibilityService.instance
        val result = runCatching { execute(type, cmd, svc) }
        val value = result.getOrNull()
        write(host, buildJsonObject { put("t", "ctl_res"); put("sid", sid); put("cid", cid); put("ok", result.isSuccess && value != false); if (result.isSuccess) put("result", toJson(value)) else put("error", result.exceptionOrNull()?.message ?: "A művelet nem hajtható végre.") })
    }
    private fun toJson(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is JsonElement -> value
        is Boolean -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        is String -> JsonPrimitive(value)
        is List<*> -> JsonArray(value.map { toJson(it) })
        is Map<*, *> -> buildJsonObject { value.forEach { (k, v) -> put(k.toString(), toJson(v)) } }
        else -> JsonPrimitive(value.toString())
    }
    private fun execute(t: String, c: JsonObject, s: TreeAiAccessibilityService?): Any {
        if (s == null) throw IllegalStateException("A TreeAI kisegítő szolgáltatás nincs bekapcsolva. Beállítások → Kisegítő lehetőségek.")
        val n = { k: String -> c[k]?.jsonPrimitive?.intOrNull ?: 0 }.let { it }
        return when (t) {
            "tap" -> s.tap(n("x").toFloat(), n("y").toFloat())
            "long" -> s.longTap(n("x").toFloat(), n("y").toFloat(), c["ms"]?.jsonPrimitive?.longOrNull ?: 800L)
            "swipe" -> s.swipe(n("x1").toFloat(), n("y1").toFloat(), n("x2").toFloat(), n("y2").toFloat(), c["dur"]?.jsonPrimitive?.longOrNull ?: 400L)
            "scroll" -> s.swipe(n("x").toFloat(), n("y").toFloat(), n("x").toFloat(), n("y").toFloat() + (resources.displayMetrics.heightPixels * .30f * if ((c["dy"]?.jsonPrimitive?.intOrNull ?: 0) >= 0) 1 else -1), 400L)
            "text" -> s.setText(c["text"]?.jsonPrimitive?.contentOrNull.orEmpty())
            "key" -> s.key(c["key"]?.jsonPrimitive?.contentOrNull.orEmpty())
            "app" -> s.launchPackage(c["pkg"]?.jsonPrimitive?.contentOrNull.orEmpty())
            "apps" -> s.apps()
            "push" -> PhoneControlService.saveDownload(c["name"]?.jsonPrimitive?.contentOrNull.orEmpty(), c["mime"]?.jsonPrimitive?.contentOrNull, c["data"]?.jsonPrimitive?.contentOrNull.orEmpty())
            "pull" -> PhoneControlService.readDownload(c["path"]?.jsonPrimitive?.contentOrNull.orEmpty())
            else -> throw IllegalArgumentException("Ismeretlen parancs: $t")
        }
    }
    fun approve(rid: String, allow: Boolean, projectionResult: Int = 0, projectionData: Intent? = null) { val p = pending.remove(rid) ?: return; if (!allow) { write(p.host, buildJsonObject { put("t", "ctl_deny"); put("rid", rid); put("reason", "A telefon felhasználója elutasította.") }); return }; val sid = "s${UUID.randomUUID()}"; write(p.host, buildJsonObject { put("t", "ctl_grant"); put("rid", rid); put("sid", sid) }); PhoneControlService.start(this, sid, p.host, projectionResult, projectionData) }
    override fun onDestroy() { running = false; handler.removeCallbacksAndMessages(null); current = null; super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
    companion object { const val ID = 41; fun start(ctx: Context) { ContextCompat.startForegroundService(ctx, Intent(ctx, RelayControlService::class.java)) }; fun stop(ctx: Context) { ctx.stopService(Intent(ctx, RelayControlService::class.java)) }; @Volatile var current: RelayControlService? = null }
}
object ApprovalUi { fun show(ctx: Context, rid: String, host: String) { val i = Intent(ctx, RemoteApprovalActivity::class.java).putExtra("rid", rid).putExtra("host", host).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP); ctx.startActivity(i) } }
