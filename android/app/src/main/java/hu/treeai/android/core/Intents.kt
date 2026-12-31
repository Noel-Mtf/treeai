package hu.treeai.android.core

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import hu.treeai.android.MainActivity

object IntentFactory {
    const val EXTRA_CHAT_ID = "chatId"
    const val EXTRA_AGENT_ID = "agentId"
    const val EXTRA_PANEL = "panel"
    const val EXTRA_TEXT = "text"
    const val EXTRA_QUICK = "quick"

    fun openChat(ctx: Context, chatId: String): Intent =
        Intent(ctx, MainActivity::class.java).apply {
            putExtra(EXTRA_CHAT_ID, chatId)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }

    fun openAgent(ctx: Context, agentId: String): Intent =
        Intent(ctx, MainActivity::class.java).apply {
            putExtra(EXTRA_AGENT_ID, agentId)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }

    fun openPanel(ctx: Context, panel: String): Intent =
        Intent(ctx, MainActivity::class.java).apply {
            putExtra(EXTRA_PANEL, panel)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }

    fun pending(ctx: Context, intent: Intent, requestCode: Int): PendingIntent {
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(ctx, requestCode, intent, flags)
    }
}
