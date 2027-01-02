package hu.treeai.android.schedule

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import hu.treeai.android.agent.Engine
import hu.treeai.android.agent.TaskRunner
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.model.ScheduleItem
import hu.treeai.android.model.TaskItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.util.Calendar

/**
 * Feltételes (figyelő) ütemezett futás (1.0.16): a feladat mindig lefut, de csak akkor szól
 * (értesítés + „Kész”), ha a feltétel teljesül. Feltételek:
 *  - always: mindig szól
 *  - changed: csak ha az eredmény ujjlenyomata eltér az előző futásétól
 *  - contains / not_contains: ha az eredmény tartalmazza / nem tartalmazza a megadott szöveget
 */
object ScheduleCondition {
    fun normalize(condition: String, text: String = ""): String {
        val c = condition.trim().lowercase().replace('-', '_').replace(' ', '_')
        val out = when (c) {
            "changed", "change", "diff", "different", "valtozott", "változott", "valtozas", "változás" -> "changed"
            "contains", "contain", "tartalmaz", "tartalmazza" -> "contains"
            "not_contains", "notcontains", "excludes", "without", "nem_tartalmaz", "nem_tartalmazza" -> "not_contains"
            else -> "always"
        }
        if ((out == "contains" || out == "not_contains") && text.trim().isEmpty()) return "always"
        return out
    }
    fun cleanText(condition: String, text: String): String {
        val c = normalize(condition, text)
        return if (c == "contains" || c == "not_contains") text.trim() else ""
    }
    fun describe(s: ScheduleItem): String {
        val c = normalize(s.condition, s.conditionText)
        return when (c) {
            "changed" -> "Ha az eredmény változott"
            "contains" -> "Ha tartalmazza: „${s.conditionText.trim()}”"
            "not_contains" -> "Ha nem tartalmazza: „${s.conditionText.trim()}”"
            else -> "Mindig"
        }
    }
    fun hashText(text: String): String {
        val d = MessageDigest.getInstance("SHA-256").digest(text.trim().toByteArray(Charsets.UTF_8))
        return d.joinToString("") { "%02x".format(it) }.take(16)
    }
    /** Eredmény: (teljesült-e a feltétel, az új ujjlenyomat). */
    fun evaluate(s: ScheduleItem, result: String): Pair<Boolean, String> {
        val c = normalize(s.condition, s.conditionText)
        val hash = hashText(result)
        return when (c) {
            "changed" -> (s.lastHash.isEmpty() || s.lastHash != hash) to hash
            "contains" -> result.contains(s.conditionText.trim(), ignoreCase = true) to hash
            "not_contains" -> !result.contains(s.conditionText.trim(), ignoreCase = true) to hash
            else -> true to hash
        }
    }
}

/**
 * Az ütemezett feladatok ébresztése AlarmManagerrel. Egyetlen ébresztést tartunk életben,
 * ami a legközelebbi esedékes feladatra szól; lefutáskor újraszámoljuk a következőt.
 */
object Scheduler {
    const val ACTION_RUN = "hu.treeai.android.action.SCHEDULE_RUN"
    private const val REQ = 4201

    private fun pendingIntent(ctx: Context): PendingIntent {
        val i = Intent(ctx, ScheduleReceiver::class.java).setAction(ACTION_RUN)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(ctx, REQ, i, flags)
    }

    /** Java Calendar szerinti nap (1 = vasárnap … 7 = szombat) → a mi napjaink (1 = hétfő … 7 = vasárnap). */
    private fun ourDow(cal: Calendar): Int {
        val d = cal.get(Calendar.DAY_OF_WEEK)
        return if (d == Calendar.SUNDAY) 7 else d - 1
    }

    /** A legközelebbi esedékes időpont és a hozzá tartozó ütemezés. */
    fun nextTrigger(items: List<ScheduleItem>, now: Long): Pair<Long, ScheduleItem>? {
        var best: Pair<Long, ScheduleItem>? = null
        for (s in items) {
            if (!s.enabled) continue
            val days = if (s.days.isEmpty()) (1..7).toList() else s.days
            for (offset in 0..7) {
                val c = Calendar.getInstance().apply {
                    timeInMillis = now
                    add(Calendar.DAY_OF_YEAR, offset)
                    set(Calendar.HOUR_OF_DAY, s.hour.coerceIn(0, 23))
                    set(Calendar.MINUTE, s.minute.coerceIn(0, 59))
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }
                if (ourDow(c) !in days) continue
                val t = c.timeInMillis
                if (t <= now) continue
                if (best == null || t < best!!.first) best = t to s
                break
            }
        }
        return best
    }

    fun reschedule(ctx: Context) {
        runCatching {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pi = pendingIntent(ctx)
            am.cancel(pi)
            val next = nextTrigger(Db.schedules.filter { it.enabled }, System.currentTimeMillis()) ?: return
            val canExact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
            if (canExact) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.first, pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.first, pi)
            }
        }
    }

    /** Esedékes-e most az ütemezés (az elmúlt 10 percben kellett volna futnia, és azóta nem futott). */
    fun isDue(s: ScheduleItem, now: Long): Boolean {
        if (!s.enabled) return false
        val days = if (s.days.isEmpty()) (1..7).toList() else s.days
        val c = Calendar.getInstance().apply {
            timeInMillis = now
            set(Calendar.HOUR_OF_DAY, s.hour.coerceIn(0, 23))
            set(Calendar.MINUTE, s.minute.coerceIn(0, 59))
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        if (ourDow(c) !in days) return false
        val due = c.timeInMillis
        return now >= due && now - due < 10 * 60_000L && s.lastRunAt < due
    }
}

class ScheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val pending = goAsync()
        val appCtx = context.applicationContext
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val now = System.currentTimeMillis()
                val due = Db.schedules.filter { Scheduler.isDue(it, now) }
                for (s in due) {
                    val task = TaskItem(
                        id = newId("t"), agentId = s.agentId, prompt = s.prompt, title = s.title,
                        createdAt = now, status = "queued"
                    )
                    Db.saveTask(task)
                    val done = Engine.runTask(task.id, notify = false)
                    val res = done?.result ?: done?.error ?: ""
                    val (met, hash) = ScheduleCondition.evaluate(s, res)
                    val updated = s.copy(
                        lastRunAt = now, lastResult = res.take(500), lastHash = hash,
                        lastConditionMet = met, lastSkipped = !met
                    )
                    Db.saveSchedule(updated)
                    if (met && done != null) {
                        val name = Db.agents.firstOrNull { it.id == s.agentId }?.name ?: "TreeBit"
                        Engine.notifyTaskDone(done, name)
                    }
                }
                Scheduler.reschedule(appCtx)
            } catch (e: Exception) {
                Db.log("Ütemezés hiba: ${e.message}", "error")
            } finally {
                pending.finish()
            }
        }
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        Scheduler.reschedule(context.applicationContext)
        TaskRunner.resumePending()
    }
}
