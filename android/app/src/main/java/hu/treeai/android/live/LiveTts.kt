package hu.treeai.android.live

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

class LiveTts(ctx: Context) {
    private val tts = TextToSpeech(ctx.applicationContext) { code: Int -> isReady = code == TextToSpeech.SUCCESS; if (isReady) { readyCallback?.invoke(); readyCallback = null } }
    var isReady = false; private set
    var isSpeaking = false; private set
    private var readyCallback: (() -> Unit)? = null
    fun init(onReady: () -> Unit) { if (isReady) onReady() else readyCallback = onReady }
    fun speak(text: String, lang: String, voiceName: String = "", rate: Float = 1f, onStart: () -> Unit = {}, onDone: () -> Unit = {}, onError: (String) -> Unit = {}) {
        if (!isReady) { onError("A felolvasó még nem áll készen."); return }
        val locale = runCatching { Locale.forLanguageTag(lang) }.getOrDefault(Locale.getDefault())
        if (tts.setLanguage(locale) == TextToSpeech.LANG_NOT_SUPPORTED) { tts.language = Locale.getDefault() }
        if (voiceName.isNotBlank()) tts.voices.firstOrNull { it.name == voiceName }?.let { tts.voice = it }
        tts.setSpeechRate(rate.coerceIn(.5f, 2f)); val id = "live-${System.nanoTime()}"
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() { override fun onStart(u: String?) { isSpeaking = true; onStart() }; override fun onDone(u: String?) { isSpeaking = false; onDone() }; override fun onError(u: String?) { isSpeaking = false; onError("A felolvasás nem sikerült.") } })
        val result = tts.speak(LiveLogic.plainForSpeech(text), TextToSpeech.QUEUE_FLUSH, Bundle(), id)
        if (result == TextToSpeech.ERROR) onError("A felolvasás nem indítható.")
    }
    fun stop() { tts.stop(); isSpeaking = false }
    fun shutdown() { tts.stop(); tts.shutdown(); isSpeaking = false }
    fun voicesFor(lang: String): List<Pair<String, String>> = tts.voices.orEmpty().filter { it.locale.toLanguageTag().startsWith(lang.substringBefore('-'), true) }.map { it.name to (it.name + " – " + it.locale.displayName) }.distinctBy { it.first }.sortedBy { it.second }
}
