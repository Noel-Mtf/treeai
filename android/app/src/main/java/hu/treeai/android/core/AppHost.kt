package hu.treeai.android.core

import android.content.Context

/**
 * Hid a háttérréteg (eszközök, engine, háttérfeladatok) és a felület között.
 * A MainActivity regisztrálja be a callbackeket; ha épp nincs felület, a hívások csendben elmaradnak.
 */
object AppHost {
    var requestLocationPermission: (suspend () -> Boolean)? = null
    var requestMicPermission: (suspend () -> Boolean)? = null
    var requestNotificationPermission: (suspend () -> Boolean)? = null
    /** Tetszőleges futásidejű engedély kérése (pl. SEND_SMS, WRITE_CALENDAR) – 1.0.16. */
    var requestPermission: (suspend (String) -> Boolean)? = null
    var openPanel: ((String) -> Unit)? = null
    var openChat: ((String) -> Unit)? = null
    var openAgent: ((String) -> Unit)? = null
    var speak: ((String) -> Unit)? = null
    var stopSpeaking: (() -> Unit)? = null
    var installApk: ((String) -> Unit)? = null
    var pickFile: ((String) -> Unit)? = null
    var pickFolder: ((String) -> Unit)? = null
    /** „Mentés másként” választó: cél (purpose) és javasolt fájlnév. */
    var createDoc: ((String, String) -> Unit)? = null

    fun ctx(): Context = hu.treeai.android.data.Db.appContext
}
