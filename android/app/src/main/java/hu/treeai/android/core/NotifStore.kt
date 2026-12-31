package hu.treeai.android.core
import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
/** Egy olvasott értesítés a telefonról (a read_notifications eszközhöz). */
data class PhoneNotif(val pkg: String, val app: String, val title: String, val text: String, val time: Long)
/**
 * A legutóbbi értesítések gyűjtője (1.0.16 – „a telefon mint agent”). Csak memóriában tárolja
 * a legutóbbi 40 értesítést; a telefon Beállítások → Értesítés-hozzáférés engedélye kell hozzá.
 */
object NotifStore {
    private const val MAX = 40
    private val items = ArrayDeque<PhoneNotif>()
    @Volatile var connected: Boolean = false
    fun add(n: PhoneNotif) {
        synchronized(items) {
            items.addFirst(n)
            while (items.size > MAX) items.removeLast()
        }
    }
    fun recent(limit: Int = 15): List<PhoneNotif> = synchronized(items) { items.take(limit.coerceIn(1, MAX)) }
    fun clear() = synchronized(items) { items.clear() }
    /** Engedélyezte-e a felhasználó az értesítés-hozzáférést ennek az appnak? */
    fun isEnabled(ctx: Context): Boolean {
        val flat = runCatching { Settings.Secure.getString(ctx.contentResolver, "enabled_notification_listeners") }.getOrNull() ?: return false
        val cn = ComponentName(ctx, TreeAiNotificationListener::class.java)
        return flat.split(':').any { it == cn.flattenToString() || it == cn.flattenToShortString() || it.startsWith(ctx.packageName + "/") }
    }
}
/** Az értesítéseket figyelő szolgáltatás (a felhasználó engedélyével, Beállítások → Értesítés-hozzáférés). */
class TreeAiNotificationListener : NotificationListenerService() {
    override fun onListenerConnected() { super.onListenerConnected(); NotifStore.connected = true }
    override fun onListenerDisconnected() { super.onListenerDisconnected(); NotifStore.connected = false }
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val s = sbn ?: return
        val pkg = s.packageName ?: return
        if (pkg == packageName) return
        val n = s.notification ?: return
        if (n.flags and Notification.FLAG_ONGOING_EVENT != 0 && n.flags and Notification.FLAG_FOREGROUND_SERVICE != 0) return
        val ex = n.extras ?: return
        val title = (ex.getCharSequence(Notification.EXTRA_TITLE) ?: ex.getCharSequence(Notification.EXTRA_TITLE_BIG))?.toString()?.trim().orEmpty()
        val text = (ex.getCharSequence(Notification.EXTRA_TEXT) ?: ex.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: ex.getCharSequence(Notification.EXTRA_SUMMARY_TEXT))?.toString()?.trim().orEmpty()
        if (title.isBlank() && text.isBlank()) return
        val label = runCatching {
            val pm = packageManager
            pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
        }.getOrDefault(pkg)
        NotifStore.add(PhoneNotif(pkg, label, title.take(160), text.take(400), s.postTime.takeIf { it > 0 } ?: System.currentTimeMillis()))
    }
}
