package hu.treeai.android.ui

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.media.AudioManager
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.CallEnd
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Cameraswitch
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MicOff
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.VolumeOff
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import hu.treeai.android.agent.Engine
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.live.*
import hu.treeai.android.model.Attachment
import hu.treeai.android.model.Message
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.File
import kotlin.coroutines.resume

/* --------------------------- kis segédek a híváshoz --------------------------- */

private fun Context.liveActivity(): Activity? {
    var c: Context? = this
    while (c is ContextWrapper) {
        if (c is Activity) return c
        c = c.baseContext
    }
    return null
}

private suspend fun liveCameraProvider(ctx: Context): ProcessCameraProvider = suspendCancellableCoroutine { cont ->
    val future = ProcessCameraProvider.getInstance(ctx)
    future.addListener({
        try { cont.resume(future.get()) } catch (t: Throwable) { if (cont.isActive) cont.resumeWithException(t) }
    }, ContextCompat.getMainExecutor(ctx))
}

private suspend fun captureLiveSnapshot(ctx: Context, cap: ImageCapture?): File? {
    if (cap == null) return null
    val dir = File(ctx.filesDir, "live").apply { runCatching { mkdirs() } }
    val file = File(dir, "live-${System.currentTimeMillis()}.jpg")
    return suspendCancellableCoroutine { cont ->
        val opts = ImageCapture.OutputFileOptions.Builder(file).build()
        try {
            cap.takePicture(opts, ContextCompat.getMainExecutor(ctx), object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(outputFileResults: ImageCapture.OutputFileResults) { if (cont.isActive) cont.resume(file) }
                override fun onError(exception: ImageCaptureException) { if (cont.isActive) cont.resume(null) }
            })
        } catch (t: Throwable) { if (cont.isActive) cont.resume(null) }
    }
}

/** A hívás naplóüzenete a chatben (ugyanaz, mint a laptopon: „📞 TreeAI Live hívás indult/vége”). */
private fun appendLiveInfo(chatId: String?, text: String) {
    if (chatId == null || text.isBlank()) return
    val c = Db.chat(chatId) ?: return
    Db.saveChat(c.copy(messages = c.messages + Message(id = newId("m"), role = "info", content = text, createdAt = System.currentTimeMillis())))
}

@Composable
private fun LiveChip(a: Attachment, onRemove: () -> Unit) {
    Surface(color = Pal.accentSoft, shape = RoundedCornerShape(10.dp), border = androidx.compose.foundation.BorderStroke(1.dp, Pal.border)) {
        Row(Modifier.padding(start = 8.dp, end = 2.dp, top = 2.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(if (a.kind == "image") "🖼 " else "📎 ", fontSize = 11.sp)
            Text(a.name, fontSize = 11.5.sp, color = Pal.accentStrong, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 140.dp))
            IconButton(onClick = onRemove, modifier = Modifier.size(24.dp)) {
                Icon(Icons.Rounded.Close, contentDescription = "Eltávolítás", tint = Pal.muted, modifier = Modifier.size(12.dp))
            }
        }
    }
}

/**
 * TreeAI Live – teljes képernyős hanghívás (1.0.23).
 * A beszélgetés ugyanabban a chatben folyik (a napló és az üzenetek is ott maradnak, „TreeAI Live” jelöléssel).
 */
@Composable
fun LiveScreen() {
    val ctx = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val chatId = UiState.currentChatId
    val chat = chatId?.let { Db.chat(it) }
    val settings = Db.settings.value
    val session = remember { LiveSession(settings.liveAutoHangupSec) }
    val tts = remember { LiveTts(ctx) }
    val mic = remember { MicMonitor() }
    val scope = rememberCoroutineScope()
    val audio = remember { runCatching { ctx.getSystemService(AudioManager::class.java) }.getOrNull() }
    val previewView = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }

    var state by remember { mutableStateOf(LiveState.IDLE) }
    var partial by remember { mutableStateOf("") }
    var lastReply by remember { mutableStateOf("") }
    var level by remember { mutableStateOf(0) }
    var micRms by remember { mutableStateOf(0f) }
    var muted by remember { mutableStateOf(false) }
    var speaker by remember { mutableStateOf(settings.liveSpeakerDefault) }
    var camera by remember { mutableStateOf(settings.liveCameraDefault) }
    var lensFacing by remember { mutableStateOf(CameraSelector.LENS_FACING_FRONT) }
    var camError by remember { mutableStateOf("") }
    var imageCapture by remember { mutableStateOf<ImageCapture?>(null) }
    var providerRef by remember { mutableStateOf<ProcessCameraProvider?>(null) }
    var text by remember { mutableStateOf("") }
    var elapsed by remember { mutableStateOf(0L) }
    var speechAvailable by remember { mutableStateOf(runCatching { Voice.isAvailable(ctx) }.getOrDefault(true)) }
    var recognizerActive by remember { mutableStateOf(false) }
    var userFarewell by remember { mutableStateOf(false) }
    var paused by remember { mutableStateOf(false) }
    var loudTicks by remember { mutableStateOf(0) }
    var idleTicks by remember { mutableStateOf(0) }
    var ended by remember { mutableStateOf(false) }
    val langSetting = settings.liveLang
    val listenLang = if (langSetting.isBlank() || langSetting == "auto") "hu-HU" else langSetting

    fun finish(reason: String = "user") {
        if (ended) { UiState.closePanel(); return }
        ended = true
        val now = System.currentTimeMillis()
        session.onHangUp(reason)
        state = LiveState.ENDED
        runCatching { tts.stop() }
        runCatching { Voice.cancel() }
        runCatching { mic.stop() }
        appendLiveInfo(chatId, LiveLogic.logText("end", session.durationSec(now), reason))
        if (reason == "silence") toast(ctx, "A hívás hosszú csend miatt véget ért.")
        else if (reason == "error") toast(ctx, "A hívás hiba miatt véget ért.")
        UiState.pending.clear()
        UiState.closePanel()
    }

    fun sendToAi(t: String) {
        val clean = t.trim()
        if (clean.isBlank()) return
        val cid = chatId ?: UiState.ensureChat().id
        state = LiveState.THINKING
        lastReply = ""
        idleTicks = 0
        scope.launch {
            // Ha a kamera be van kapcsolva, a látottakból egy pillanatkép a válasz kontextusába kerül.
            if (camera) {
                val shot = captureLiveSnapshot(ctx, imageCapture)
                if (shot != null) UiState.pending.add(Attachment(shot.name, shot.absolutePath, "image", shot.length(), "image/jpeg"))
            }
            val atts = UiState.pending.toList()
            UiState.pending.clear()
            Engine.send(AppScope, cid, clean, atts, "live")
        }
    }

    fun handleUserText(t: String) {
        val clean = t.trim()
        if (clean.isBlank() || ended) return
        if (state == LiveState.THINKING || state == LiveState.SPEAKING) return
        val act = session.onUserFinalText(clean, System.currentTimeMillis())
        if (act is LiveAction.SendToAi) {
            userFarewell = act.farewell
            sendToAi(act.text)
        }
    }

    fun listenAgain() {
        if (ended || muted || paused || !speechAvailable || recognizerActive) return
        if (state == LiveState.SPEAKING || state == LiveState.THINKING) return
        recognizerActive = true
        state = LiveState.LISTENING
        Voice.listen(
            ctx,
            onPartial = { p -> if (state == LiveState.LISTENING) partial = p },
            onResult = { result ->
                recognizerActive = false
                partial = ""
                handleUserText(result)
            },
            onError = { msg ->
                if (msg.contains("nem érhető el")) speechAvailable = false
                recognizerActive = false
            },
            onEnd = { recognizerActive = false },
            lang = listenLang,
            onLevel = { db ->
                if (state == LiveState.LISTENING) {
                    val p = (((db + 2f) / 12f) * 100f).toInt().coerceIn(0, 100)
                    if (kotlin.math.abs(p - level) > 3) level = p
                }
            }
        )
    }

    BackHandler { finish("user") }

    // Képernyő bekapcsolva a hívás alatt
    DisposableEffect(Unit) {
        val win = ctx.liveActivity()?.window
        runCatching { win?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        onDispose { runCatching { win?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } }
    }

    // Háttérbe kerülés: a mikrofon és a felolvasás leáll, visszatéréskor folytatódik a hallgatás
    DisposableEffect(lifecycleOwner) {
        val obs = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> {
                    paused = true
                    recognizerActive = false
                    partial = ""
                    runCatching { Voice.cancel() }
                    runCatching { mic.stop() }
                    micRms = 0f
                    runCatching { if (state == LiveState.SPEAKING) tts.stop() }
                }
                Lifecycle.Event.ON_START -> { paused = false }
                else -> {}
            }
        }
        lifecycleOwner.lifecycle.addObserver(obs)
        onDispose { lifecycleOwner.lifecycle.removeObserver(obs) }
    }

    // Kamera: CameraX előnézet + képkészítés (előlapi / hátlapi)
    LaunchedEffect(camera, lensFacing) {
        if (!camera) {
            imageCapture = null
            camError = ""
            runCatching { providerRef?.unbindAll() }
            return@LaunchedEffect
        }
        val ok = runCatching { AppHost.requestPermission?.invoke(Manifest.permission.CAMERA) ?: true }.getOrDefault(true)
        if (!ok) {
            toast(ctx, "Kameraengedély nélkül a kamera nem kapcsolható be.")
            camera = false
            return@LaunchedEffect
        }
        runCatching {
            val provider = providerRef ?: liveCameraProvider(ctx).also { providerRef = it }
            val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
            val cap = ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).build()
            val selector = if (lensFacing == CameraSelector.LENS_FACING_FRONT) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
            provider.unbindAll()
            provider.bindToLifecycle(lifecycleOwner, selector, preview, cap)
            imageCapture = cap
            camError = ""
        }.onFailure { camError = "A kamera nem indítható: ${it.message ?: "ismeretlen hiba"}" }
    }

    // A hívás életciklusa: napló, engedély, állapotfigyelés, válasz felolvasása, csendfigyelés, közbeszólás
    LaunchedEffect(Unit) {
        appendLiveInfo(chatId, LiveLogic.logText("start", 0))
        val ok = runCatching { AppHost.requestMicPermission?.invoke() ?: true }.getOrDefault(true)
        if (!ok) {
            toast(ctx, "Mikrofonengedély nélkül a TreeAI Live nem indítható.")
            finish("error")
            return@LaunchedEffect
        }
        tts.init { }
        session.start(System.currentTimeMillis())
        state = LiveState.LISTENING
        if (speaker) runCatching { audio?.isSpeakerphoneOn = true }
        while (!ended) {
            delay(200)
            val now = System.currentTimeMillis()
            elapsed = session.durationSec(now)
            val cid = chatId
            val running = cid?.let { Engine.isRunning(it) } == true
            if (state == LiveState.THINKING && !running) {
                val reply = cid?.let { Db.chat(it)?.messages?.lastOrNull { m -> m.role == "assistant" && m.via == "live" && !m.streaming }?.content }.orEmpty()
                if (reply.isNotBlank() && reply != lastReply) {
                    if (paused) {
                        // háttérben nem olvasunk fel: a válasz a chatben megjelenik, visszatéréskor folytatjuk a hívást
                    } else {
                        lastReply = reply
                        val hang = LiveLogic.shouldHangUpAfterFarewell(reply, userFarewell)
                        state = LiveState.SPEAKING
                        val lang = LiveLogic.detectLanguage(reply, listenLang)
                        loudTicks = 0
                        micRms = 0f
                        runCatching { mic.start { rms -> micRms = rms; if (state == LiveState.SPEAKING) level = LiveLogic.levelPercent(rms) } }
                        val done: () -> Unit = {
                            scope.launch {
                                runCatching { mic.stop() }
                                micRms = 0f
                                loudTicks = 0
                                level = 0
                                if (ended) return@launch
                                if (hang) finish("farewell") else { state = LiveState.LISTENING; listenAgain() }
                            }
                        }
                        tts.speak(reply, lang, settings.liveVoice, 1f, onDone = { done() }, onError = { done() })
                    }
                } else {
                    idleTicks++
                    if (idleTicks > 10) { idleTicks = 0; state = LiveState.LISTENING; listenAgain() }
                }
            }
            if (state == LiveState.LISTENING) {
                if (!recognizerActive && !muted && !paused && speechAvailable) listenAgain()
                when (session.onSilenceTick(now, !muted && !paused)) {
                    is LiveAction.HangUp -> finish("silence")
                    is LiveAction.PromptGoodbye -> runCatching { tts.speak(LiveLogic.goodbye(listenLang), listenLang, settings.liveVoice) }
                    else -> Unit
                }
            }
            if (state == LiveState.SPEAKING) {
                // Közbeszólás: ha a felhasználó hangosan beszélni kezd, a felolvasás elhallgat
                if (micRms > 0.12f) loudTicks++ else loudTicks = 0
                if (loudTicks >= 3) {
                    loudTicks = 0
                    runCatching { tts.stop() }
                    runCatching { mic.stop() }
                    micRms = 0f
                    level = 0
                    state = LiveState.LISTENING
                    listenAgain()
                }
            }
        }
    }

    DisposableEffect(Unit) {
        Picker.onPicked = { purpose, file ->
            if (purpose == "live") {
                val kind = if (file.extension.lowercase() in listOf("jpg", "jpeg", "png", "webp", "gif", "heic")) "image" else "file"
                UiState.pending.add(Attachment(file.name, file.absolutePath, kind, file.length(), ""))
            }
        }
        onDispose {
            Picker.onPicked = null
            runCatching { tts.shutdown() }
            runCatching { Voice.cancel() }
            runCatching { mic.stop() }
            runCatching { providerRef?.unbindAll() }
            runCatching { audio?.isSpeakerphoneOn = settings.liveSpeakerDefault }
        }
    }

    val activeTool = chatId?.let { Engine.activeTool[it] }
    val agent = chat?.let { Db.agent(it.agentId) }
    val modelLabel = chat?.model?.ifBlank { "" }?.ifBlank { settings.model } ?: settings.model

    Surface(Modifier.fillMaxSize(), color = Pal.bg) {
        Column(Modifier.fillMaxSize().systemBarsPadding().padding(horizontal = 14.dp, vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            // Fejléc: TreeAI Live + időtartam + lerakás
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("TreeAI Live", fontSize = 21.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    Text("${agent?.name ?: "TreeAI"}${if (modelLabel.isNotBlank()) " · $modelLabel" else ""}", fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Surface(color = Pal.surface2, shape = RoundedCornerShape(10.dp)) {
                    Text(LiveLogic.formatDuration(elapsed), fontSize = 13.sp, color = Pal.textSoft, modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp))
                }
                Spacer(Modifier.width(6.dp))
                IconButton(onClick = { finish("user") }) { Icon(Icons.Rounded.CallEnd, contentDescription = "Lerakás", tint = Pal.danger) }
            }
            Spacer(Modifier.height(8.dp))

            // Állapot + kamera előnézet + átirat
            Box(Modifier.weight(1f).fillMaxWidth()) {
                Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        Modifier.size(if (state == LiveState.SPEAKING) 96.dp else 84.dp).background(
                            if (state == LiveState.SPEAKING) Pal.accentSoft else Pal.surface2, CircleShape
                        ).border(2.dp, if (state == LiveState.LISTENING) Pal.accent else Pal.border, CircleShape),
                        contentAlignment = Alignment.Center
                    ) { Text(agent?.emoji?.ifBlank { "🤖" } ?: "🤖", fontSize = 38.sp) }
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Dot(if (state == LiveState.SPEAKING) Pal.accent else if (state == LiveState.THINKING) Pal.amber else Pal.muted)
                        Spacer(Modifier.width(7.dp))
                        Text(if (muted) "Némítva" else state.label(), color = Pal.textSoft, fontSize = 14.5.sp)
                    }
                    if (activeTool != null) Text("Eszköz: $activeTool", color = Pal.accentStrong, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp))
                    Spacer(Modifier.height(8.dp))
                    SectionCard(Modifier.weight(1f).fillMaxWidth(), color = Pal.surface) {
                        if (partial.isNotBlank()) Text(partial, color = Pal.muted, fontSize = 14.sp, modifier = Modifier.padding(bottom = 8.dp))
                        if (lastReply.isNotBlank()) MarkdownText(lastReply) else if (partial.isBlank()) Text(
                            if (state == LiveState.LISTENING) "Beszélj nyugodtan, végighallgatlak." else "…",
                            color = Pal.muted, fontSize = 13.5.sp
                        )
                        if (!speechAvailable) Text(
                            "A rendszer beszédfelismerése nem érhető el ezen az eszközön – írd be a szöveget lent.",
                            color = Pal.amber, fontSize = 12.5.sp, modifier = Modifier.padding(top = 8.dp)
                        )
                        if (camError.isNotBlank()) Text(camError, color = Pal.amber, fontSize = 12.5.sp, modifier = Modifier.padding(top = 8.dp))
                    }
                }
                // Kamera képe a hívásnézetben (jobb felső sarok)
                if (camera) {
                    Column(Modifier.align(Alignment.TopEnd).padding(top = 2.dp), horizontalAlignment = Alignment.End) {
                        Box(Modifier.size(width = 104.dp, height = 142.dp).clip(RoundedCornerShape(14.dp)).background(Color.Black)) {
                            AndroidView(factory = { previewView }, modifier = Modifier.fillMaxSize())
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            IconBtn(Icons.Rounded.Cameraswitch, "Kamera váltása (előlapi/hátlapi)", { lensFacing = if (lensFacing == CameraSelector.LENS_FACING_FRONT) CameraSelector.LENS_FACING_BACK else CameraSelector.LENS_FACING_FRONT }, tint = Pal.accentStrong, size = 34.dp)
                            IconBtn(Icons.Rounded.PhotoCamera, "Pillanatkép csatolása", {
                                scope.launch {
                                    val shot = captureLiveSnapshot(ctx, imageCapture)
                                    if (shot != null) { UiState.pending.add(Attachment(shot.name, shot.absolutePath, "image", shot.length(), "image/jpeg")); toast(ctx, "Pillanatkép csatolva a következő üzenethez.") }
                                    else toast(ctx, "Nem sikerült a pillanatkép.")
                                }
                            }, tint = Pal.accentStrong, size = 34.dp)
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))

            // Szintjelző
            Box(Modifier.fillMaxWidth().height(6.dp).background(Pal.surface2, RoundedCornerShape(4.dp))) {
                Box(Modifier.fillMaxWidth((level.coerceIn(0, 100)) / 100f).height(6.dp).background(if (state == LiveState.SPEAKING) Pal.accentStrong else Pal.accent, RoundedCornerShape(4.dp)))
            }
            Spacer(Modifier.height(6.dp))

            // Csatolmányok
            if (UiState.pending.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    UiState.pending.take(3).forEach { a -> LiveChip(a) { UiState.pending.remove(a) } }
                    if (UiState.pending.size > 3) Text("+${UiState.pending.size - 3}", fontSize = 11.5.sp, color = Pal.muted)
                }
            }

            // Vezérlők
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                IconBtn(if (speaker) Icons.Rounded.VolumeUp else Icons.Rounded.VolumeOff, if (speaker) "Kihangosítás kikapcsolása" else "Kihangosítás", {
                    speaker = !speaker
                    runCatching { audio?.isSpeakerphoneOn = speaker }
                }, tint = if (speaker) Pal.accent else Pal.muted)
                IconBtn(if (muted) Icons.Rounded.MicOff else Icons.Rounded.Mic, if (muted) "Mikrofon némítás feloldása" else "Mikrofon némítása", {
                    muted = !muted
                    if (muted) { runCatching { Voice.cancel() }; recognizerActive = false; partial = "" }
                    else listenAgain()
                }, tint = if (muted) Pal.danger else Pal.accent)
                IconBtn(Icons.Rounded.CameraAlt, if (camera) "Kamera kikapcsolása" else "Kamera bekapcsolása", { camera = !camera }, tint = if (camera) Pal.accent else Pal.muted)
                IconBtn(Icons.Rounded.AttachFile, "Kép vagy fájl csatolása", { AppHost.pickFile?.invoke("live") }, tint = Pal.textSoft)
            }

            // Írás a hívás közben
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    text, { text = it },
                    placeholder = { Text("Írj a hívás közben…", fontSize = 14.sp) },
                    singleLine = true,
                    textStyle = TextStyle(color = Pal.text),
                    keyboardOptions = KeyboardOptions.Default,
                    modifier = Modifier.weight(1f)
                )
                IconButton(onClick = {
                    val t = text.trim()
                    if (t.isNotBlank() && !ended) {
                        text = ""
                        if (state == LiveState.SPEAKING) { runCatching { tts.stop() }; runCatching { mic.stop() }; micRms = 0f; loudTicks = 0 }
                        val act = session.onUserFinalText(t, System.currentTimeMillis())
                        if (act is LiveAction.SendToAi) { userFarewell = act.farewell; sendToAi(act.text) }
                        else sendToAi(t)
                    }
                }) { Icon(Icons.Rounded.Send, contentDescription = "Küldés", tint = Pal.accent) }
            }
        }
    }
}
