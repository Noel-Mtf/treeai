package hu.treeai.android.live

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlin.math.sqrt

class MicMonitor(private val onError: (String) -> Unit = {}) {
    private var record: AudioRecord? = null
    @Volatile private var active = false
    private var thread: Thread? = null
    fun start(onLevel: (Float) -> Unit) {
        if (active) return
        runCatching {
            val min = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (min <= 0) error("A mikrofon nem érhető el.")
            record = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, min * 2)
            record!!.startRecording(); active = true
            thread = Thread {
                val buf = ShortArray(min.coerceAtLeast(512)); var smooth = 0f
                while (active) {
                    val n = record?.read(buf, 0, buf.size) ?: 0
                    if (n > 0) { var sum = 0.0; for (i in 0 until n) sum += buf[i].toDouble() * buf[i]; val rms = (sqrt(sum / n) / 32768.0).toFloat(); smooth = smooth * .7f + rms * .3f; onLevel(smooth) }
                }
            }.also { it.start() }
        }.onFailure { stop(); onError(it.message ?: "A mikrofon nem indítható.") }
    }
    fun stop() { active = false; runCatching { record?.stop() }; runCatching { record?.release() }; record = null; thread = null }
}
