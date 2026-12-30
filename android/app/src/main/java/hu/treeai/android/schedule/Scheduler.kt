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
import java.util.Calendar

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
                    val done = Engine.runTask(task.id)
                    val updated = s.copy(lastRunAt = now, lastResult = (done?.result ?: done?.error ?: "").take(500))
                    Db.saveSchedule(updated)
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
