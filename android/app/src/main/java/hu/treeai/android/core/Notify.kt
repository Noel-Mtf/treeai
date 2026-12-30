package hu.treeai.android.core

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import hu.treeai.android.R

object Notify {
    const val CHANNEL_GENERAL = "treeai_general"
    const val CHANNEL_TASKS = "treeai_tasks"
    const val CHANNEL_REMOTE = "treeai_remote"

    fun ensureChannels(ctx: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_GENERAL, "Általános", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Válaszok, emlékeztetők, ütemezett feladatok"
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_TASKS, "Háttérfeladatok", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Háttérfeladatok állapota"
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_REMOTE, "Távoli elérés", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "A laptop értesítései"
                }
            )
        }
    }

    fun post(ctx: Context, title: String, body: String, id: Int = (System.currentTimeMillis() and 0x7fffffff).toInt(), channel: String = CHANNEL_GENERAL, intent: Intent? = null) {
        val pending = if (intent != null) {
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
            PendingIntent.getActivity(ctx, id, intent, flags)
        } else null
        postWithPending(ctx, title, body, id, channel, pending)
    }
    /** Értesítés előre elkészített PendingIntenttel (pl. broadcast vevőnek, ami telepíti a frissítést). */
    fun postWithPending(ctx: Context, title: String, body: String, id: Int = (System.currentTimeMillis() and 0x7fffffff).toInt(), channel: String = CHANNEL_GENERAL, pending: PendingIntent? = null) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val b = Notification.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_stat_treeai)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
        if (pending != null) b.setContentIntent(pending)
        runCatching { nm.notify(id, b.build()) }
    }
}
