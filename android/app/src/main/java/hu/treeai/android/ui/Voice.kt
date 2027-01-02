package hu.treeai.android.ui

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Beszédleírás az Android beépített SpeechRecognizerével (magyar nyelv, részleges találatokkal).
 * A hívásokat a főszálról kell indítani.
 */
object Voice {
    private var recognizer: SpeechRecognizer? = null

    fun isAvailable(ctx: Context): Boolean = runCatching { SpeechRecognizer.isRecognitionAvailable(ctx) }.getOrDefault(false)

    fun listen(ctx: Context, onPartial: (String) -> Unit = {}, onResult: (String) -> Unit, onError: (String) -> Unit = {}, onEnd: () -> Unit = {}, lang: String = "hu-HU", onLevel: (Float) -> Unit = {}) {
        if (!isAvailable(ctx)) {
            onError("A beszédleírás nem érhető el ezen az eszközön (Google alkalmazás szükséges hozzá).")
            onEnd()
            return
        }
        runCatching {
            recognizer?.destroy()
            val r = SpeechRecognizer.createSpeechRecognizer(ctx.applicationContext)
            recognizer = r
            r.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) { runCatching { onLevel(rmsdB) } }
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onError(error: Int) {
                    onError(errorText(error))
                    onEnd()
                }
                override fun onResults(results: Bundle?) {
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    if (text.isNotBlank()) onResult(text)
                    onEnd()
                }
                override fun onPartialResults(partialResults: Bundle?) {
                    val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    if (text.isNotBlank()) onPartial(text)
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (lang.isBlank() || lang == "auto") "hu-HU" else lang)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_PROMPT, "Beszélj…")
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            r.startListening(intent)
        }.onFailure {
            onError("Beszédleírás hiba: ${it.message}")
            onEnd()
        }
    }

    fun stop() {
        runCatching { recognizer?.stopListening() }
    }

    fun cancel() {
        runCatching { recognizer?.cancel(); recognizer?.destroy() }
        recognizer = null
    }

    private fun errorText(code: Int): String = when (code) {
        SpeechRecognizer.ERROR_AUDIO -> "Hangfelvételi hiba."
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Nincs mikrofonengedély."
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Nincs hálózat a beszédleíráshoz."
        SpeechRecognizer.ERROR_NO_MATCH -> "Nem értettem – próbáld újra."
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "A beszédleíró éppen foglalt."
        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Nem hallottam beszédet."
        else -> "Beszédleírás hiba ($code)."
    }
}
