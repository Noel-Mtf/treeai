package hu.treeai.android

import android.app.Application
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import hu.treeai.android.agent.TaskRunner
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.Notify
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.schedule.Scheduler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

/**
 * A TreeAI Android alkalmazás belépési pontja. Itt áll fel minden, ami az Activity-któl
 * függetlenül is kell: az adatbázis betöltése, az értesítési csatornák, az ütemezett feladatok
 * újraütemezése, a félbehagyott háttérfeladatok folytatása, és a szövegfelolvasás (TTS).
 */
class TreeApp : Application() {
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeech: String? = null
    private var speaking = false

    override fun onCreate() {
        super.onCreate()
        Db.init(this)
        runCatching { hu.treeai.android.studio.PdfPro.init(this) }
        runCatching { hu.treeai.android.studio.Spell.init(this) }
        runCatching { hu.treeai.android.data.BrowserStore.init(filesDir) }
        if (Kv.getLong("installedAt", 0L) == 0L) Kv.putLong("installedAt", System.currentTimeMillis())
        runCatching { Notify.ensureChannels(this) }
        runCatching { Scheduler.reschedule(this) }
        runCatching { hu.treeai.android.watch.WatchScan.rescheduleAll(this) }
        runCatching { TaskRunner.resumePending() }
        runCatching { if (Db.settings.value.remoteControlReceiving) hu.treeai.android.remote.RelayControlService.start(this) }
        runCatching { if (Db.settings.value.quickBubble && FloatingBubbleService.canDraw(this)) FloatingBubbleService.start(this) }
        runCatching { hu.treeai.android.sync.CloudMore.startAuto(appScope) }
        initTts()
        AppHost.speak = { text -> speak(text) }
        AppHost.stopSpeaking = { stopSpeak() }
        startGroupTicker()
    }
    /** 1.0.10: a csoportos chat-ok szinkronja – a nyitott csoport 3 másodpercenként, a többi 20-onként. */
    private fun startGroupTicker() {
        if (groupTickerStarted) return
        groupTickerStarted = true
        appScope.launch {
            while (true) {
                delay(1000)
                runCatching { hu.treeai.android.sync.GroupHub.tick() }
            }
        }
    }
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var groupTickerStarted = false

    private fun initTts() {
        runCatching {
            tts = TextToSpeech(this) { status ->
                ttsReady = status == TextToSpeech.SUCCESS
                if (ttsReady) {
                    val t = tts ?: return@TextToSpeech
                    val res = runCatching { t.setLanguage(Locale("hu", "HU")) }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED)
                    if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                        runCatching { t.setLanguage(Locale.getDefault()) }
                    }
                    runCatching { t.setSpeechRate(1.0f) }
                    runCatching {
                        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                            override fun onStart(utteranceId: String?) { speaking = true }
                            override fun onDone(utteranceId: String?) { speaking = false }
                            @Deprecated("Deprecated in Java")
                            override fun onError(utteranceId: String?) { speaking = false }
                        })
                    }
                    pendingSpeech?.let { s -> pendingSpeech = null; speakNow(s) }
                } else {
                    pendingSpeech = null
                }
            }
        }
    }

    private fun speak(text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        if (!ttsReady) { pendingSpeech = clean; return }
        speakNow(clean)
    }

    private fun speakNow(text: String) {
        val t = tts ?: return
        runCatching {
            val mode = if (speaking) TextToSpeech.QUEUE_ADD else TextToSpeech.QUEUE_FLUSH
            t.speak(text.take(4000), mode, null, "treeai-" + System.currentTimeMillis())
        }
    }

    private fun stopSpeak() {
        pendingSpeech = null
        speaking = false
        runCatching { tts?.stop() }
    }

    override fun onTerminate() {
        runCatching { tts?.shutdown() }
        tts = null
        super.onTerminate()
    }
}
