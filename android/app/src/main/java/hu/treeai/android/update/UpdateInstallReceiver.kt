package hu.treeai.android.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import hu.treeai.android.core.Notify
import hu.treeai.android.ui.toast

/**
 * Az automatikus frissítés értesítésére koppintva ez a vevő indítja a letöltött APK telepítését.
 * Nem indít Activity-t: a rendszer telepítőjét nyitja meg a letöltött fájllal.
 */
class UpdateInstallReceiver : BroadcastReceiver() {
    companion object {
        const val EXTRA_VERSION = "version"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val ver = intent.getStringExtra(EXTRA_VERSION) ?: return
        val f = Updater.apkFile(context, ver)
        if (!f.exists() || f.length() == 0L) {
            toast(context, "A letöltött frissítés nem található.")
            return
        }
        val ok = runCatching { Updater.install(context, f) }.getOrDefault(false)
        if (!ok) {
            Notify.post(context, "Telepítés nem indult el", "Nyisd meg a TreeAI-t, és a Beállítások → Frissítés alatt telepítsd a letöltött verziót.", id = 8802)
        }
    }
}
