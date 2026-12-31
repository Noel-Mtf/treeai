package hu.treeai.android.remote

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.*
import android.provider.MediaStore
import hu.treeai.android.R
import hu.treeai.android.core.Notify
import hu.treeai.android.data.Db
import kotlinx.serialization.json.*
import android.util.Base64
import java.io.File
import java.io.ByteArrayOutputStream

class PhoneControlService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var projection: MediaProjection? = null
    private var reader: ImageReader? = null
    private var display: VirtualDisplay? = null
    private var host: hu.treeai.android.model.RemoteHost? = null
    private var sid = ""
    private var sw = 0; private var sh = 0
    private val handler = Handler(Looper.getMainLooper())
    override fun onCreate() {
        super.onCreate(); Notify.ensureChannels(this)
        wakeLock = (getSystemService(POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "TreeAI:RemoteControl").apply { setReferenceCounted(false); acquire() }
        current = this
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { stop(this); return START_NOT_STICKY }
        startForeground(ID, notification(), if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0)
        sid = intent?.getStringExtra(EXTRA_SID) ?: sid; sessionId = sid
        host = Db.host(intent?.getStringExtra(EXTRA_HOST_ID).orEmpty())
        val code = intent?.getIntExtra(EXTRA_RESULT_CODE, 0) ?: 0
        val data = if (Build.VERSION.SDK_INT >= 33) intent?.getParcelableExtra(EXTRA_PROJECTION_DATA, Intent::class.java) else @Suppress("DEPRECATION") intent?.getParcelableExtra(EXTRA_PROJECTION_DATA)
        if (code != 0 && data != null) setupProjection(code, data)
        return START_NOT_STICKY
    }
    private fun notification(): Notification = Notification.Builder(this, Notify.CHANNEL_REMOTE).setSmallIcon(R.drawable.ic_stat_treeai).setContentTitle("TreeAI – távoli vezérlés aktív").setContentText("A laptop vezérelheti a telefon képernyőjét").setOngoing(true).addAction(Notification.Action.Builder(null, "Leállítás", PendingIntent.getService(this, 9, Intent(this, PhoneControlService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()).build()
    private fun setupProjection(code: Int, data: Intent) {
        val mgr = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager; projection?.stop(); projection = mgr.getMediaProjection(code, data)
        val dm = resources.displayMetrics; sw = dm.widthPixels; sh = dm.heightPixels; val (w, h) = RemoteControlProtocol.jpegScale(sw, sh)
        reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        display = projection?.createVirtualDisplay("TreeAI remote", w, h, dm.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader?.surface, null, handler)
        reader?.setOnImageAvailableListener({ it.acquireLatestImage()?.use { image -> latest = imageToJpeg(image, w, h) } }, handler); handler.post(frameLoop)
    }
    private var latest: ByteArray? = null
    private val frameLoop = object : Runnable { override fun run() { if (sid.isBlank() || host == null) return; latest?.let { sendFrame(it, "auto") }; handler.postDelayed(this, 1000L) } }
    private fun imageToJpeg(image: android.media.Image, w: Int, h: Int): ByteArray { val buf = image.planes[0].buffer; val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888); bitmap.copyPixelsFromBuffer(buf); val out = ByteArrayOutputStream(); bitmap.compress(Bitmap.CompressFormat.JPEG, 50, out); bitmap.recycle(); return out.toByteArray() }
    fun sendFrame(bytes: ByteArray, cid: String) {
        val hst = host ?: return; val (w, h) = RemoteControlProtocol.jpegScale(sw, sh)
        val obj = buildJsonObject { put("t", "ctl_frame"); put("sid", sid); put("cid", cid); put("jpeg", Base64.encodeToString(bytes, Base64.NO_WRAP)); put("w", w); put("h", h); put("sw", sw); put("sh", sh); put("ts", System.currentTimeMillis()) }
        val (eid, parts) = RelayCrypto.pack(obj.toString(), RelayCrypto.key(hst.secret)); var seq = System.currentTimeMillis() * 1000L
        parts.forEachIndexed { i, p -> seq++; FirestoreClient().write(RelayCrypto.room(hst.secret), "f", "${eid}_$i", mapOf("seq" to seq, "eid" to eid, "p" to i, "n" to parts.size, "ct" to p, "at" to System.currentTimeMillis())) }
    }
    fun requestFrame(cid: String) { latest?.let { sendFrame(it, cid) } }
    override fun onDestroy() { handler.removeCallbacksAndMessages(null); display?.release(); reader?.close(); projection?.stop(); wakeLock?.let { if (it.isHeld) it.release() }; current = null; sessionId = ""; super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
    companion object {
        const val ID = 42; const val EXTRA_SID = "sid"; const val EXTRA_HOST_ID = "host_id"; const val EXTRA_RESULT_CODE = "projection_result_code"; const val EXTRA_PROJECTION_DATA = "projection_data"; const val ACTION_STOP = "hu.treeai.android.remote.STOP"
        @Volatile var current: PhoneControlService? = null; @Volatile var sessionId: String = ""
        fun start(ctx: Context, sid: String, host: hu.treeai.android.model.RemoteHost, code: Int, data: Intent?) { sessionId = sid; ctx.startForegroundService(Intent(ctx, PhoneControlService::class.java).putExtra(EXTRA_SID, sid).putExtra(EXTRA_HOST_ID, host.id).putExtra(EXTRA_RESULT_CODE, code).putExtra(EXTRA_PROJECTION_DATA, data)) }
        fun stop(ctx: Context) { ctx.stopService(Intent(ctx, PhoneControlService::class.java)) }
        fun requestFrame(cid: String) { current?.requestFrame(cid) }
        fun saveDownload(name: String, mime: String?, b64: String): String { val ctx = current ?: throw IllegalStateException("A szolgáltatás nem aktív"); val bytes = Base64.decode(b64, Base64.DEFAULT); val safe = RemoteControlProtocol.safeFileName(name); if (Build.VERSION.SDK_INT >= 29) { val v = android.content.ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, safe); put(MediaStore.Downloads.MIME_TYPE, mime ?: "application/octet-stream"); put(MediaStore.Downloads.RELATIVE_PATH, "Download/TreeAI") }; val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: throw IllegalStateException("Nem sikerült fájlt létrehozni"); ctx.contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }; return uri.toString() }; val d = File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "TreeAI").apply { mkdirs() }; val f = File(d, safe); f.writeBytes(bytes); return f.absolutePath }
        fun readDownload(path: String): Map<String, Any> { val ctx = current ?: throw IllegalStateException("A szolgáltatás nem aktív"); val roots = listOfNotNull(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)?.resolve("TreeAI"), ctx.getExternalFilesDir(null)?.resolve("TreeAI")); val f = File(path); val ok = roots.any { root -> runCatching { f.canonicalPath.startsWith(root.canonicalPath + File.separator) }.getOrDefault(false) }; if (!ok || !f.isFile) throw IllegalArgumentException("Csak a Letöltések/TreeAI mappa olvasható."); val b = f.readBytes(); return mapOf("name" to f.name, "data" to Base64.encodeToString(b, Base64.NO_WRAP), "size" to b.size) }
    }
}
