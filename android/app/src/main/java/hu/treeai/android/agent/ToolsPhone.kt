package hu.treeai.android.agent
import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.StatFs
import android.provider.CalendarContract
import android.provider.Settings
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.NotifStore
import hu.treeai.android.data.Db
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.mcp.Mcp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.JsonPrimitive
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
/**
 * „A telefon mint agent” eszközök (1.0.16): akkumulátor, készülékinfó, értesítések olvasása,
 * SMS küldés, naptár írás/törlés, e-mail összefoglaló (Gmail Connectorral) és piszkozat.
 * Minden érzékeny műveletnél a rendszer engedélyét kérjük (első használatkor felugrik a kérdés).
 */
object ToolsPhone {
    fun definitions(): List<LlmTool> = listOf(
        LlmTool("battery_status", "A telefon akkumulátorának állapota: töltöttség, töltés, hőmérséklet.", schema(emptyMap())),
        LlmTool("device_info", "A telefon adatai: típus, Android-verzió, szabad tárhely, kijelző.", schema(emptyMap())),
        LlmTool("read_notifications", "A legutóbbi értesítések olvasása a telefonról (ki küldte, cím, szöveg). A felhasználó értesítés-hozzáférési engedélye kell hozzá.", schema(mapOf(
            "limit" to tInt("Hány legutóbbi értesítés (alapértelmezés 15, legfeljebb 40)")
        ))),
        LlmTool("send_sms", "SMS küldése egy telefonszámra. Első használatkor a rendszer engedélyt kér; engedély nélkül az SMS app nyílik meg a kész szöveggel.", schema(mapOf(
            "number" to tStr("A címzett telefonszáma"),
            "text" to tStr("Az SMS szövege")
        ), listOf("number", "text"))),
        LlmTool("calendar_update_event", "Meglévő naptáresemény módosítása (cím, kezdés, hossz, helyszín, leírás). Naptár-írási engedély kell hozzá.", schema(mapOf(
            "id" to tStr("Az esemény azonosítója"),
            "title" to tStr("Új cím"),
            "start" to tStr("Új kezdés: \"YYYY-MM-DD HH:MM\" vagy \"HH:MM\" (ma)"),
            "minutes" to tInt("Hossz percben"),
            "location" to tStr("Helyszín"),
            "description" to tStr("Leírás")
        ), listOf("id"))),
        LlmTool("calendar_delete_event", "Naptáresemény törlése. Naptár-írási engedély kell hozzá.", schema(mapOf(
            "id" to tStr("Az esemény azonosítója")
        ), listOf("id"))),
        LlmTool("email_summary", "A legutóbbi e-mailek összefoglalója a csatlakoztatott Gmail Connectorral. Ha nincs Gmail Connector, megmondja, hogyan lehet csatlakoztatni.", schema(mapOf(
            "query" to tStr("Gmail keresés, pl. \"is:unread newer_than:1d\" (alapértelmezés: az elmúlt nap olvasatlanjai)"),
            "limit" to tInt("Hány levelet kérjen le (alapértelmezés 8)")
        ))),
        LlmTool("email_draft", "E-mail piszkozat megnyitása a levelező appban (címzett, tárgy, szöveg).", schema(mapOf(
            "to" to tStr("Címzett"),
            "subject" to tStr("Tárgy"),
            "body" to tStr("A levél szövege")
        ), listOf("to", "subject")))
    )
    private suspend fun granted(perm: String): Boolean {
        val ctx = AppHost.ctx()
        if (ContextCompat.checkSelfPermission(ctx, perm) == PackageManager.PERMISSION_GRANTED) return true
        return AppHost.requestPermission?.invoke(perm) ?: false
    }
    private fun parseStart(raw: String): Long? {
        val t = raw.trim()
        if (t.isEmpty()) return null
        val now = java.util.Calendar.getInstance()
        val fmts = listOf("yyyy-MM-dd HH:mm", "yyyy-MM-dd HH.mm", "yyyy.MM.dd HH:mm", "MM-dd HH:mm", "HH:mm", "HH.mm")
        for (f in fmts) {
            try {
                val df = SimpleDateFormat(f, Locale.US)
                if (f == "HH:mm" || f == "HH.mm") {
                    val p = df.parse(t) ?: continue
                    val c = java.util.Calendar.getInstance().apply { time = p }
                    now.set(java.util.Calendar.HOUR_OF_DAY, c.get(java.util.Calendar.HOUR_OF_DAY)); now.set(java.util.Calendar.MINUTE, c.get(java.util.Calendar.MINUTE)); now.set(java.util.Calendar.SECOND, 0); now.set(java.util.Calendar.MILLISECOND, 0)
                    return now.timeInMillis
                }
                df.isLenient = false
                val d = df.parse(t) ?: continue
                if (f.startsWith("MM")) { // év nélkül: az aktuális év
                    val c = java.util.Calendar.getInstance().apply { time = d }
                    val cur = java.util.Calendar.getInstance()
                    cur.set(java.util.Calendar.MONTH, c.get(java.util.Calendar.MONTH)); cur.set(java.util.Calendar.DAY_OF_MONTH, c.get(java.util.Calendar.DAY_OF_MONTH))
                    cur.set(java.util.Calendar.HOUR_OF_DAY, c.get(java.util.Calendar.HOUR_OF_DAY)); cur.set(java.util.Calendar.MINUTE, c.get(java.util.Calendar.MINUTE)); cur.set(java.util.Calendar.SECOND, 0); cur.set(java.util.Calendar.MILLISECOND, 0)
                    return cur.timeInMillis
                }
                return d.time
            } catch (_: Exception) { }
        }
        return null
    }
    private fun battery(): String {
        val ctx = AppHost.ctx()
        val i = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        if (i == null) return "Az akkumulátor állapota most nem olvasható."
        val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100).takeIf { it > 0 } ?: 100
        val pct = if (level >= 0) Math.round(level * 100f / scale) else -1
        val status = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        val plugged = i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0)
        val temp = i.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
        val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
        val cap = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
        return buildString {
            append("🔋 Akkumulátor: ").append(if (pct >= 0) "$pct%" else if (cap >= 0) "$cap%" else "?")
            append(if (charging) " – tölt" else " – nem tölt")
            if (plugged != 0) append(" (töltőn)")
            if (temp != Int.MIN_VALUE) append(", hőmérséklet: ").append(String.format(Locale.US, "%.1f °C", temp / 10f))
        }
    }
    private fun deviceInfo(): String {
        val ctx = AppHost.ctx()
        val st = StatFs(Db.root.absolutePath)
        val freeGb = st.availableBytes / (1024.0 * 1024.0 * 1024.0)
        val totalGb = st.totalBytes / (1024.0 * 1024.0 * 1024.0)
        val dm = ctx.resources.displayMetrics
        return buildString {
            append("📱 ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append('\n')
            append("Android ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT).append(")\n")
            append("Kijelző: ").append(dm.widthPixels).append("×").append(dm.heightPixels).append(" px\n")
            append("Tárhely: ").append(String.format(Locale.US, "%.1f GB szabad / %.1f GB", freeGb, totalGb)).append('\n')
            append(battery())
        }
    }
    private fun openNotificationAccess(ctx: Context) {
        runCatching {
            ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
    private fun readNotifications(limit: Int): String {
        val ctx = AppHost.ctx()
        if (!NotifStore.isEnabled(ctx)) {
            openNotificationAccess(ctx)
            return "Engedély szükséges: Állítsd be a Beállítások → Értesítés-hozzáférésben a TreeAI-t (megnyitottam a beállítást). Utána újra kérheted az értesítések olvasását."
        }
        val list = NotifStore.recent(limit)
        if (list.isEmpty()) return "Most nincs olvasható értesítés (az értesítés-hozzáférés be van kapcsolva, de az app még nem látott újat)."
        val fmt = SimpleDateFormat("HH:mm", Locale("hu", "HU"))
        return buildString {
            append("A legutóbbi ").append(list.size).append(" értesítés:\n")
            for (n in list) {
                append("- ").append(fmt.format(Date(n.time))).append(" · ").append(n.app)
                if (n.title.isNotBlank()) append(" · ").append(n.title)
                if (n.text.isNotBlank()) append(": ").append(n.text)
                append('\n')
            }
        }.trim()
    }
    private suspend fun sendSms(number: String, text: String): String {
        val ctx = AppHost.ctx()
        val num = number.trim()
        if (num.isEmpty() || text.isBlank()) return "Adj meg egy telefonszámot és egy szöveget."
        if (granted(Manifest.permission.SEND_SMS)) {
            return withContext(Dispatchers.IO) {
                runCatching {
                    @Suppress("DEPRECATION")
                    val sm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) ctx.getSystemService(SmsManager::class.java) else SmsManager.getDefault()
                    val parts = sm.divideMessage(text)
                    if (parts.size > 1) sm.sendMultipartTextMessage(num, null, parts, null, null) else sm.sendTextMessage(num, null, text, null, null)
                    "SMS elküldve: $num (${parts.size} rész, ${text.length} karakter)."
                }.getOrElse { "Az SMS küldése nem sikerült: ${it.message ?: it.javaClass.simpleName}" }
            }
        }
        // engedély nélkül az SMS app nyílik meg a kész szöveggel – a felhasználó küldi el
        runCatching {
            val i = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(num))).apply {
                putExtra("sms_body", text)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(i)
        }.onFailure { return "Nem sikerült megnyitni az SMS appot: ${it.message}" }
        return "SMS-küldési engedély nincs meg, ezért megnyitottam az SMS appot a kész szöveggel – a felhasználónak csak el kell küldenie. Ha az AI küldhet közvetlenül, engedélyezze az SMS engedélyt (Beállítások → Engedélyek)."
    }
    private suspend fun updateEvent(args: JsonObject): String {
        val ctx = AppHost.ctx()
        val id = args.s("id").toLongOrNull() ?: return "Hiányzik az esemény azonosítója (szám)."
        if (!granted(Manifest.permission.WRITE_CALENDAR)) return "Engedély szükséges: naptár-írási engedély. A felhasználó a Beállítások → Engedélyek menüpontban adhatja meg."
        val start = args.s("start").let { if (it.isBlank()) null else parseStart(it) }
        if (args.s("start").isNotBlank() && start == null) return "Nem értem a kezdés idejét: \"${args.s("start")}\"."
        val mins = args.i("minutes", 0)
        val cv = ContentValues()
        if (args.s("title").isNotBlank()) cv.put(CalendarContract.Events.TITLE, args.s("title"))
        if (args.s("location").isNotBlank()) cv.put(CalendarContract.Events.EVENT_LOCATION, args.s("location"))
        if (args.s("description").isNotBlank()) cv.put(CalendarContract.Events.DESCRIPTION, args.s("description"))
        if (start != null) {
            cv.put(CalendarContract.Events.DTSTART, start)
            val dur = if (mins > 0) mins.coerceIn(5, 24 * 60) * 60_000L else 60 * 60_000L
            cv.put(CalendarContract.Events.DTEND, start + dur)
            cv.put(CalendarContract.Events.ALL_DAY, 0)
        }
        if (cv.size() == 0) return "Nem adtál meg semmit, amit módosítani kellene."
        val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)
        return withContext(Dispatchers.IO) {
            runCatching {
                val n = ctx.contentResolver.update(uri, cv, null, null)
                if (n > 0) "A naptáresemény módosítva (id: $id)." else "Nem találtam módosítható eseményt ezzel az azonosítóval: $id."
            }.getOrElse { "A naptáresemény módosítása nem sikerült: ${it.message ?: it.javaClass.simpleName}" }
        }
    }
    private suspend fun deleteEvent(args: JsonObject): String {
        val ctx = AppHost.ctx()
        val id = args.s("id").toLongOrNull() ?: return "Hiányzik az esemény azonosítója (szám)."
        if (!granted(Manifest.permission.WRITE_CALENDAR)) return "Engedély szükséges: naptár-írási engedély. A felhasználó a Beállítások → Engedélyek menüpontban adhatja meg."
        val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)
        return withContext(Dispatchers.IO) {
            runCatching {
                val n = ctx.contentResolver.delete(uri, null, null)
                if (n > 0) "A naptáresemény törölve (id: $id)." else "Nem találtam eseményt ezzel az azonosítóval: $id."
            }.getOrElse { "A naptáresemény törlése nem sikerült: ${it.message ?: it.javaClass.simpleName}" }
        }
    }
    /** Gmail Connector keresése: a csatlakoztatott szerverek közül az, amelyik Gmail. */
    private fun gmailServer(): hu.treeai.android.model.McpServer? {
        val list = Db.mcp.toList()
        return list.firstOrNull { it.connectorId.equals("gmail", true) || it.name.contains("gmail", true) }
    }
    private suspend fun emailSummary(args: JsonObject): String {
        val limit = args.i("limit", 8).coerceIn(1, 30)
        val query = args.s("query").ifBlank { "is:unread newer_than:1d" }
        val s = gmailServer()
            ?: return "Nincs csatlakoztatott Gmail Connector. A Beállítások → Connectorok menüpontban keresd meg a Gmail-t (a katalógusban „gmail” keresésre), és csatlakoztasd a Google-fiókoddal – utána összefoglalom a leveleket. (A laptopos TreeAI Connectorai ugyanazok, ott is csatlakoztatható.)"
        if (!Mcp.isConnected(s)) return "A Gmail Connector (${s.name}) még nincs bejelentkezve. A Beállítások → Connectorok menüpontban fejezd be a csatlakozást (Google-bejelentkezés), utána újra próbálom."
        val tools = Mcp.toolsOf(s.id)
        val pick = tools.firstOrNull { Regex("search.*(mail|message)|list.*(mail|message)|fetch.*(mail|message)|get.*(mail|message)", RegexOption.IGNORE_CASE).containsMatchIn(it.name) }
            ?: tools.firstOrNull { Regex("search|list", RegexOption.IGNORE_CASE).containsMatchIn(it.name) }
            ?: return "A Gmail Connector nem kínál kereső eszközt (${tools.take(6).joinToString(", ") { it.name }})."
        val res = runCatching {
            Mcp.call(s.id, pick.name, buildJsonObject {
                put("query", JsonPrimitive(query))
                put("maxResults", JsonPrimitive(limit))
                put("max_results", JsonPrimitive(limit))
                put("limit", JsonPrimitive(limit))
            })
        }.getOrElse { e -> return "A Gmail lekérdezése nem sikerült: ${e.message ?: e.javaClass.simpleName}" }
        return "Gmail találatok („$query”):\n" + res.take(6000)
    }
    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "battery_status" -> battery()
        "device_info" -> deviceInfo()
        "read_notifications" -> readNotifications(args.i("limit", 15))
        "send_sms" -> sendSms(args.s("number"), args.s("text"))
        "calendar_update_event" -> updateEvent(args)
        "calendar_delete_event" -> deleteEvent(args)
        "email_summary" -> emailSummary(args)
        "email_draft" -> Tools.execute("send_email", args, agentId, tc)
        else -> null
    }
}
