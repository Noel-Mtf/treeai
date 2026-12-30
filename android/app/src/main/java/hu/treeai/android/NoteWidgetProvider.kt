package hu.treeai.android

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/**
 * Kezdőképernyős „+ Note” widget: egy koppintással megnyitja a gyorsjegyzetet.
 * A jegyzet a TreeAI jegyzetei közé kerül, és szinkronnál a Firestore-ba is felmegy,
 * így a laptopon is elérhető.
 */
class NoteWidgetProvider : AppWidgetProvider() {
    companion object {
        fun refresh(ctx: Context) {
            runCatching {
                val mgr = AppWidgetManager.getInstance(ctx)
                val ids = mgr.getAppWidgetIds(ComponentName(ctx, NoteWidgetProvider::class.java))
                for (id in ids) update(ctx, mgr, id)
            }
        }

        private fun update(ctx: Context, mgr: AppWidgetManager, id: Int) {
            val rv = RemoteViews(ctx.packageName, R.layout.note_widget)
            val i = Intent(ctx, NoteQuickActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pi = PendingIntent.getActivity(ctx, 9100, i, flags)
            rv.setOnClickPendingIntent(R.id.widget_root, pi)
            mgr.updateAppWidget(id, rv)
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) update(context, appWidgetManager, id)
    }
}
