package hu.treeai.android.live

import kotlin.math.log10
import kotlin.math.roundToInt

/** A TreeAI Live hívás tiszta Kotlin állapotai. */
enum class LiveState { IDLE, LISTENING, THINKING, SPEAKING, ENDED }
fun LiveState.label(): String = when (this) {
    LiveState.IDLE -> "Kész"
    LiveState.LISTENING -> "Hallgat…"
    LiveState.THINKING -> "Gondolkodik…"
    LiveState.SPEAKING -> "Beszél…"
    LiveState.ENDED -> "Kész"
}

class Endpointer(private val silenceMs: Int = 900, private val minSpeechMs: Int = 250, private val threshold: Float = 0.02f) {
    enum class Event { SPEECH_START, SPEECH_END }
    private var speaking = false
    private var startedAt = 0L
    private var lastVoiceAt = 0L
    private var noise = 0.008f
    fun feed(rms: Float, nowMs: Long): Event? {
        val v = rms.coerceAtLeast(0f)
        if (!speaking) noise = (noise * .97f + v * .03f).coerceAtMost(.2f)
        val startLevel = maxOf(threshold, noise * 2.2f)
        val endLevel = maxOf(threshold * .55f, noise * 1.35f)
        if (!speaking && v >= startLevel) { speaking = true; startedAt = nowMs; lastVoiceAt = nowMs; return Event.SPEECH_START }
        if (speaking) {
            if (v >= endLevel) lastVoiceAt = nowMs
            if (nowMs - startedAt >= minSpeechMs && nowMs - lastVoiceAt >= silenceMs) { speaking = false; return Event.SPEECH_END }
        }
        return null
    }
    fun reset() { speaking = false; startedAt = 0L; lastVoiceAt = 0L; noise = 0.008f }
}

object LiveLogic {
    private val words = mapOf(
        "hu-HU" to "a az és hogy nem igen van mi ez meg egy kérem szia köszönöm holnap időjárás ma most szeretném tudnál nézd",
        "en-US" to "the is are what how please thanks hello weather tomorrow can you would could today",
        "de-DE" to "der die das und ist wie bitte danke hallo wetter morgen",
        "fr-FR" to "le la les et est comment merci bonjour météo demain vous",
        "es-ES" to "el la los y es como cómo estás por favor gracias hola tiempo mañana",
        "it-IT" to "il la e è come per favore grazie ciao tempo domani",
        "pt-BR" to "o a e é como por favor obrigado olá tempo amanhã",
        "nl-NL" to "de het en is hoe alsjeblieft dank hallo weer morgen",
        "pl-PL" to "i jest jak proszę dziękuję cześć pogoda jutro",
        "sk-SK" to "a je ako prosím ďakujem ahoj počasie zajtra",
        "ro-RO" to "și este cum vă rog mulțumesc salut vreme mâine",
        "cs-CZ" to "a je jak prosím děkuji ahoj počasí zítra",
        "ru-RU" to "и это как пожалуйста спасибо привет погода завтра",
        "uk-UA" to "і це як будь ласка дякую привіт погода завтра",
        "tr-TR" to "ve nasıl lütfen teşekkür merhaba hava yarın",
        "ja-JP" to "です ます 何 ありがとう こんにちは 天気 明日",
        "ko-KR" to "입니다 어떻게 감사합니다 안녕하세요 날씨 내일",
        "zh-CN" to "的 是 怎么 谢谢 你好 天气 明天"
    )
    fun detectLanguage(text: String, fallback: String = "hu-HU"): String {
        val t = text.lowercase()
        if (t.isBlank()) return fallback.takeUnless { it.isBlank() || it == "auto" } ?: "hu-HU"
        val marks = listOf("hu-HU" to Regex("[őűáéíóöúü]"), "de-DE" to Regex("[ßä]"), "es-ES" to Regex("[ñ¿¡]"), "fr-FR" to Regex("[çàèêù]"), "pt-BR" to Regex("[ãõ]"), "pl-PL" to Regex("[ąćęłńóśźż]"), "cs-CZ" to Regex("[ěščřžýďťňů]"), "sk-SK" to Regex("[äčďľňŕšťž]"), "ro-RO" to Regex("[ăâîșț]"))
        val tokens = Regex("[\\p{L}']+").findAll(t).map { it.value }.toSet()
        val scores = words.mapValues { (_, list) -> list.split(' ').count { it in tokens } }
        scores.maxByOrNull { it.value }?.takeIf { it.value > 0 }?.key?.let { return it }
        marks.firstOrNull { it.second.containsMatchIn(t) }?.let { return it.first }
        return fallback.takeUnless { it.isBlank() || it == "auto" }?.ifBlank { "hu-HU" } ?: "hu-HU"
    }
    private val farewellPhrases = listOf("viszlát", "viszontlátásra", "szia szia", "helló viszlát", "köszönöm ennyi", "ennyi volt", "köszönöm szépen ennyi", "jó éjt", "jó éjszakát", "további szép napot", "szép napot", "bye", "goodbye", "good bye", "bye bye", "see you", "see you later", "that's all", "that's it", "thanks bye", "thank you bye", "good night", "have a nice day", "tschüss", "auf wiedersehen", "au revoir", "bonne journée", "salut", "adiós", "hasta luego", "buenas noches", "ciao", "arrivederci", "пока", "до свидания", "pa", "do widzenia", "ahoj", "na shledanou", "la revedere", "doei", "tot ziens", "tchau", "até logo", "hoşça kal", "görüşürüz")
    fun isFarewell(text: String): Boolean {
        val n = text.lowercase().replace(Regex("[^\\p{L}\\p{N}?' ]"), " ").replace(Regex("\\s+"), " ").trim()
        if (n.isBlank() || n.contains('?')) return false
        val count = n.split(' ').size
        if (count > 5) return false
        return farewellPhrases.any { n == it || n.contains(it) }
    }
    fun shouldHangUpAfterSilence(silenceSec: Int, autoHangupSec: Int): Boolean = silenceSec >= autoHangupSec.coerceIn(60, 120)
    /** A válasz felolvasása után bontsuk-e a vonalat: csak ha a felhasználó elköszönt, és az AI nem kérdez vissza. */
    fun shouldHangUpAfterFarewell(aiReplyText: String, userSaidFarewell: Boolean): Boolean {
        if (!userSaidFarewell) return false
        val t = aiReplyText.trim()
        if (t.isNotEmpty() && (t.endsWith("?") || t.endsWith("？"))) return false
        return true
    }
    /** A hívás naplószövege a chatben (ugyanaz, mint a laptopon). */
    fun logText(kind: String, sec: Long, reason: String = ""): String {
        val t = formatDuration(sec)
        if (kind == "start") return "📞 TreeAI Live hívás indult · $t"
        if (kind == "end") {
            val why = when (reason) { "farewell" -> "elköszönés"; "silence" -> "hosszú csend"; "user" -> "lerakva"; "error" -> "hiba miatt"; else -> "" }
            return "📞 TreeAI Live hívás vége · $t" + if (why.isNotEmpty()) " ($why)" else ""
        }
        return "📞 TreeAI Live · $t"
    }
    fun levelPercent(rms: Float): Int { if (rms <= 0f) return 0; return ((20 * log10(rms.toDouble()) + 60) / 60 * 100).roundToInt().coerceIn(0, 100) }
    fun formatDuration(totalSec: Long): String { val s = totalSec.coerceAtLeast(0); return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, (s % 3600) / 60, s % 60) else "%02d:%02d".format(s / 60, s % 60) }
    fun plainForSpeech(markdown: String): String {
        var s = markdown.replace(Regex("```[\\s\\S]*?```"), " (kódblokk kihagyva) ")
            .replace(Regex("\\[([^]]+)]\\([^)]*\\)"), "$1")
            .replace(Regex("^\\s*\\|?[-: ]+\\|[-:| ]+\\|?\\s*$", RegexOption.MULTILINE), "")
            .replace(Regex("^\\s*\\|?"), "")
            .replace(Regex("^\\s*#{1,6}\\s*"), "")
            .replace(Regex("^\\s*[-*+]\\s+"), "")
            .replace(Regex("\\*\\*|__|[*_]|`"), "")
            .replace(Regex("<[^>]+>"), " ").replace(Regex("\\s+"), " ").trim()
        if (s.length <= 1500) return s
        val cut = s.substring(0, 1500); return cut.substringBeforeLast('.', cut).trimEnd() + "."
    }
    fun greeting(lang: String): String = when (lang.substringBefore('-')) { "en" -> "Hi! I'm listening."; "de" -> "Hallo! Ich höre zu."; "fr" -> "Bonjour ! Je vous écoute."; "es" -> "¡Hola! Te escucho."; else -> "Szia! Hallgatom." }
    fun goodbye(lang: String): String = when (lang.substringBefore('-')) { "en" -> "Goodbye!"; "de" -> "Auf Wiedersehen!"; "fr" -> "Au revoir !"; "es" -> "¡Adiós!"; else -> "Viszlát!" }
}

sealed class LiveAction {
    object None : LiveAction()
    data class SendToAi(val text: String, val farewell: Boolean) : LiveAction()
    data class Speak(val text: String, val hangUpAfter: Boolean = false) : LiveAction()
    object PromptGoodbye : LiveAction()
    object HangUp : LiveAction()
}

class LiveSession(autoHangupSec: Int = 75) {
    val autoHangupSec = autoHangupSec.coerceIn(60, 120)
    var state: LiveState = LiveState.IDLE; private set
    var startedAtMs: Long = 0L; private set
    private var userFarewell = false; private var prompted = false; private var lastActivity = 0L
    fun start(nowMs: Long) { startedAtMs = nowMs; lastActivity = nowMs; state = LiveState.LISTENING }
    fun onUserSpeechStart(nowMs: Long) { if (startedAtMs == 0L) start(nowMs); lastActivity = nowMs; state = LiveState.LISTENING }
    fun onUserFinalText(text: String, nowMs: Long): LiveAction { lastActivity = nowMs; if (text.isBlank()) return LiveAction.None; userFarewell = LiveLogic.isFarewell(text); state = LiveState.THINKING; return LiveAction.SendToAi(text.trim(), userFarewell) }
    fun onAiStarted() { state = LiveState.THINKING }
    fun onAiFinished(replyText: String, nowMs: Long): LiveAction { lastActivity = nowMs; val hang = LiveLogic.shouldHangUpAfterFarewell(replyText, userFarewell); userFarewell = false; state = LiveState.SPEAKING; return LiveAction.Speak(replyText, hang) }
    fun onSilenceTick(nowMs: Long, listening: Boolean): LiveAction { if (state == LiveState.ENDED || state == LiveState.IDLE || !listening) return LiveAction.None; val sec = ((nowMs - lastActivity).coerceAtLeast(0) / 1000).toInt(); if (LiveLogic.shouldHangUpAfterSilence(sec, autoHangupSec)) { state = LiveState.ENDED; return LiveAction.HangUp }; if (!prompted && sec >= (autoHangupSec - 15).coerceAtLeast(45)) { prompted = true; return LiveAction.PromptGoodbye }; return LiveAction.None }
    fun onHangUp(reason: String = "user") { state = LiveState.ENDED }
    fun durationSec(nowMs: Long): Long = if (startedAtMs == 0L) 0 else ((nowMs - startedAtMs).coerceAtLeast(0) / 1000)
}
