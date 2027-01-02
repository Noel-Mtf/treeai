package hu.treeai.android

import hu.treeai.android.live.*
import org.junit.Assert.*
import org.junit.Test

class LiveTest {
    @Test fun defaultStateIsIdle() = assertEquals(LiveState.IDLE, LiveSession().state)
    @Test fun labelsAreHungarian() { assertEquals("Hallgat…", LiveState.LISTENING.label()); assertEquals("Gondolkodik…", LiveState.THINKING.label()); assertEquals("Beszél…", LiveState.SPEAKING.label()) }
    @Test fun endpointStartsAfterVoice() { val e=Endpointer(); assertEquals(Endpointer.Event.SPEECH_START,e.feed(.2f,0)) }
    @Test fun endpointEndsAfterSilence() { val e=Endpointer(100,10); e.feed(.2f,0); assertEquals(Endpointer.Event.SPEECH_END,e.feed(0f,150)) }
    @Test fun endpointIgnoresNoise() { val e=Endpointer(); repeat(10){ assertNull(e.feed(.005f,it*100L)) } }
    @Test fun endpointReset() { val e=Endpointer(); e.feed(.2f,0); e.reset(); assertEquals(Endpointer.Event.SPEECH_START,e.feed(.2f,1)) }
    @Test fun huLanguage() = assertEquals("hu-HU", LiveLogic.detectLanguage("Szia, köszönöm a segítséget"))
    @Test fun enLanguage() = assertEquals("en-US", LiveLogic.detectLanguage("hello what is the weather today"))
    @Test fun deLanguage() = assertEquals("de-DE", LiveLogic.detectLanguage("Hallo, danke und guten Morgen"))
    @Test fun esLanguage() = assertEquals("es-ES", LiveLogic.detectLanguage("¿Cómo estás? Gracias"))
    @Test fun frLanguage() = assertEquals("fr-FR", LiveLogic.detectLanguage("Bonjour, merci beaucoup"))
    @Test fun ptLanguage() = assertEquals("pt-BR", LiveLogic.detectLanguage("Olá, obrigado"))
    @Test fun plLanguage() = assertEquals("pl-PL", LiveLogic.detectLanguage("Dziękuję, proszę"))
    @Test fun fallbackLanguage() = assertEquals("en-US", LiveLogic.detectLanguage("xyz", "en-US"))
    @Test fun emptyLanguageDefaultsHungarian() = assertEquals("hu-HU", LiveLogic.detectLanguage("", "auto"))
    @Test fun huFarewell() = assertTrue(LiveLogic.isFarewell("viszlát"))
    @Test fun thanksFarewell() = assertTrue(LiveLogic.isFarewell("köszönöm, ennyi"))
    @Test fun englishFarewell() = assertTrue(LiveLogic.isFarewell("goodbye"))
    @Test fun seeYouFarewell() = assertTrue(LiveLogic.isFarewell("see you later"))
    @Test fun greetingIsNotFarewell() = assertFalse(LiveLogic.isFarewell("szia, hogy vagy?"))
    @Test fun longFarewellIsNotFarewell() = assertFalse(LiveLogic.isFarewell("szia, szeretnék még sok mindenről beszélni veled"))
    @Test fun questionIsNotFarewell() = assertFalse(LiveLogic.isFarewell("bye, can you help?"))
    @Test fun silenceClamp() = assertTrue(LiveLogic.shouldHangUpAfterSilence(75, 10))
    @Test fun silenceDoesNotHangUpEarly() = assertFalse(LiveLogic.shouldHangUpAfterSilence(59, 75))
    @Test fun farewellHangupUsesUserSignal() = assertTrue(LiveLogic.shouldHangUpAfterFarewell("Rendben.", true))
    @Test fun aiShortFarewellAloneDoesNotHangUp() = assertFalse(LiveLogic.shouldHangUpAfterFarewell("Goodbye!", false))
    @Test fun aiQuestionKeepsCallAlive() = assertFalse(LiveLogic.shouldHangUpAfterFarewell("Biztosan el akarsz menni? Van még valami?", true))
    @Test fun logTextStart() { val t = LiveLogic.logText("start", 0); assertTrue(t.contains("TreeAI Live") && t.contains("indult") && t.contains("00:00")) }
    @Test fun logTextEndReasons() { assertTrue(LiveLogic.logText("end", 65, "user").contains("lerakva")); assertTrue(LiveLogic.logText("end", 12, "farewell").contains("elköszönés")); assertTrue(LiveLogic.logText("end", 90, "silence").contains("hosszú csend")); assertTrue(LiveLogic.logText("end", 65, "user").contains("01:05")) }
    @Test fun levelZero() = assertEquals(0, LiveLogic.levelPercent(0f))
    @Test fun levelIsBounded() { assertTrue(LiveLogic.levelPercent(.0001f) in 0..100); assertEquals(100, LiveLogic.levelPercent(1f)) }
    @Test fun durationMinutes() = assertEquals("01:05", LiveLogic.formatDuration(65))
    @Test fun durationHours() = assertEquals("1:01:05", LiveLogic.formatDuration(3665))
    @Test fun markdownRemovesCode() = assertFalse(LiveLogic.plainForSpeech("```kotlin\nval x=1\n```").contains("val x"))
    @Test fun markdownKeepsLinkText() = assertEquals("Nézd meg ezt", LiveLogic.plainForSpeech("[Nézd meg ezt](https://example.com)"))
    @Test fun markdownRemovesHeadingAndBold() = assertEquals("Cím fontos", LiveLogic.plainForSpeech("# Cím **fontos**"))
    @Test fun markdownTruncates() = assertTrue(LiveLogic.plainForSpeech("x ".repeat(1000)).length <= 1501)
    @Test fun huGreeting() = assertTrue(LiveLogic.greeting("hu-HU").startsWith("Szia"))
    @Test fun englishGoodbye() = assertEquals("Goodbye!", LiveLogic.goodbye("en-US"))
    @Test fun sessionStartsListening() { val s=LiveSession(); s.start(100); assertEquals(LiveState.LISTENING,s.state); assertEquals(0,s.durationSec(100)) }
    @Test fun sessionSendsFinalText() { val s=LiveSession(); s.start(0); val a=s.onUserFinalText("hello",100); assertTrue(a is LiveAction.SendToAi); assertEquals(LiveState.THINKING,s.state) }
    @Test fun sessionSpeaksReply() { val s=LiveSession(); s.start(0); s.onUserFinalText("hello",1); val a=s.onAiFinished("Sure",2); assertTrue(a is LiveAction.Speak); assertEquals(LiveState.SPEAKING,s.state) }
    @Test fun sessionFarewellSpeaksThenHangupFlag() { val s=LiveSession(); s.start(0); s.onUserFinalText("bye",1); val a=s.onAiFinished("Goodbye!",2) as LiveAction.Speak; assertTrue(a.hangUpAfter) }
    @Test fun sessionHangup() { val s=LiveSession(); s.start(0); s.onHangUp(); assertEquals(LiveState.ENDED,s.state) }
    @Test fun sessionSilencePrompts() { val s=LiveSession(75); s.start(0); assertTrue(s.onSilenceTick(60_000,true) is LiveAction.PromptGoodbye) }
    @Test fun sessionSilenceEnds() { val s=LiveSession(60); s.start(0); assertTrue(s.onSilenceTick(60_001,true) is LiveAction.HangUp) }
    @Test fun sessionClamp() { assertEquals(60,LiveSession(1).autoHangupSec); assertEquals(120,LiveSession(999).autoHangupSec) }
}
