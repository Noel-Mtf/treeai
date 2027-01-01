package hu.treeai.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import kotlin.math.abs
/**
 * TreeAI 1.0.18 – Quick Chat lebegő buborék (a laptopos 0.4.9 „összecsukás” párja).
 *
 * A Quick Chat ablakban a „–” gombra koppintva az ablak bezárul, és helyette egy kis, kerek
 * AI-jelvény marad a képernyőn (más appok fölött is). A buborék húzható, a helyét megjegyzi;
 * rá koppintva a Quick Chat újra megnyílik ugyanabban a beszélgetésben.
 *
 * Beállítások → Quick Chat buborék: be/ki, méret, átlátszóság. A buborék csak akkor jelenik meg,
 * ha az „Egyéb alkalmazások fölött megjelenítése” engedély megvan (a beállításban egy gombbal
 * kérhető). A buborék a Quick Chat nyitva léte alatt elrejtőzik, így nem takar.
 */
class FloatingBubbleService : Service() {
    private var wm: WindowManager? = null
    private var view: View? = null
    private var params: WindowManager.LayoutParams? = null
    private var downX = 0f
    private var downY = 0f
    private var startX = 0
    private var startY = 0
    private var moved = false
    private var slop = 8f

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        slop = 8f * resources.displayMetrics.density
        runCatching { startForeground(NOTIF_ID, buildNotification()) }
        if (canDraw(this)) show()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { stopSelf(); return START_NOT_STICKY }
            ACTION_REFRESH -> { remove(); if (canDraw(this)) show() }
            else -> if (view == null && canDraw(this)) show()
        }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val p = params ?: return
        val v = view ?: return
        val (sw, sh) = screenSize()
        p.x = p.x.coerceIn(0, (sw - p.width).coerceAtLeast(0))
        p.y = p.y.coerceIn(0, (sh - p.height).coerceAtLeast(0))
        runCatching { wm?.updateViewLayout(v, p) }
    }

    override fun onDestroy() {
        remove()
        if (instance === this) instance = null
        super.onDestroy()
    }

    private fun screenSize(): Pair<Int, Int> {
        val dm = resources.displayMetrics
        return dm.widthPixels to dm.heightPixels
    }

    /** A kerek buborék felépítése és a képernyőre tétele. */
    private fun show() {
        val w = wm ?: return
        if (view != null) return
        val st = Db.settings.value
        val density = resources.displayMetrics.density
        val size = (st.quickBubbleSize.coerceIn(36, 96) * density).toInt()
        val alpha = st.quickBubbleOpacity.coerceIn(0.3, 1.0).toFloat()
        val frame = FrameLayout(this)
        frame.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor("#2F6BFF"))
        }
        frame.alpha = alpha
        frame.elevation = 8f * density
        val icon = ImageView(this)
        icon.setImageResource(R.mipmap.ic_launcher)
        icon.scaleType = ImageView.ScaleType.CENTER_INSIDE
        frame.addView(icon, FrameLayout.LayoutParams((size * 0.72f).toInt(), (size * 0.72f).toInt(), Gravity.CENTER))
        val (sw, sh) = screenSize()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
        val lp = WindowManager.LayoutParams(
            size, size, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            val savedX = Kv.getLong(K_X, Long.MIN_VALUE)
            val savedY = Kv.getLong(K_Y, Long.MIN_VALUE)
            x = if (savedX == Long.MIN_VALUE) (sw - size - (12 * density).toInt()).coerceAtLeast(0) else savedX.toInt().coerceIn(0, (sw - size).coerceAtLeast(0))
            y = if (savedY == Long.MIN_VALUE) (sh * 0.42f).toInt() else savedY.toInt().coerceIn(0, (sh - size).coerceAtLeast(0))
        }
        frame.setOnTouchListener { v, e ->
            val p = params ?: return@setOnTouchListener false
            when (e.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX; downY = e.rawY
                    startX = p.x; startY = p.y
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (!moved && (abs(dx) > slop || abs(dy) > slop)) moved = true
                    if (moved) {
                        val (cw, ch) = screenSize()
                        p.x = (startX + dx).toInt().coerceIn(0, (cw - p.width).coerceAtLeast(0))
                        p.y = (startY + dy).toInt().coerceIn(0, (ch - p.height).coerceAtLeast(0))
                        runCatching { wm?.updateViewLayout(v, p) }
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (!moved) openQuick() else {
                        Kv.putLong(K_X, p.x.toLong())
                        Kv.putLong(K_Y, p.y.toLong())
                    }
                    true
                }
                else -> false
            }
        }
        runCatching { w.addView(frame, lp) }.onSuccess {
            view = frame
            params = lp
            applyVisibility()
        }
    }

    private fun remove() {
        val v = view ?: return
        runCatching { wm?.removeView(v) }
        view = null
        params = null
    }

    /** A Quick Chat megnyitása a buborékról. */
    private fun openQuick() {
        val i = Intent(this, QuickChatActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        }
        runCatching { startActivity(i) }
    }

    /** A buborék láthatósága: a nyitott Quick Chat alatt rejtve van. */
    private fun applyVisibility() {
        val v = view ?: return
        v.visibility = if (quickVisible) View.GONE else View.VISIBLE
    }

    private fun buildNotification(): Notification {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "Quick Chat buborék", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "A lebegő Quick Chat buborék értesítése"
                    setShowBadge(false)
                }
            )
        }
        val pi = PendingIntent.getActivity(
            this, 0, Intent(this, QuickChatActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
        return b
            .setContentTitle("TreeAI Quick Chat")
            .setContentText("Koppints a buborékra a megnyitáshoz")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pi)
            .setOngoing(true)
            .build()
    }

    companion object {
        const val CHANNEL = "quickbubble"
        const val NOTIF_ID = 4718
        const val ACTION_STOP = "hu.treeai.android.bubble.STOP"
        const val ACTION_REFRESH = "hu.treeai.android.bubble.REFRESH"
        private const val K_X = "quickBubbleX"
        private const val K_Y = "quickBubbleY"
        @Volatile private var instance: FloatingBubbleService? = null
        /** Igaz, amíg a Quick Chat ablaka nyitva van (ilyenkor a buborék rejtve van). */
        @Volatile private var quickVisible = false

        /** Megvan-e az „Egyéb alkalmazások fölött megjelenítése” engedély. */
        fun canDraw(ctx: Context): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(ctx)

        /** A buborék megjelenítése (a Beállításokban bekapcsolva). */
        fun start(ctx: Context) {
            if (!canDraw(ctx)) return
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(Intent(ctx, FloatingBubbleService::class.java))
                else ctx.startService(Intent(ctx, FloatingBubbleService::class.java))
            }
        }
        fun stop(ctx: Context) { runCatching { ctx.stopService(Intent(ctx, FloatingBubbleService::class.java)) } }
        /** A beállítások (méret, átlátszóság, be/ki) érvényesítése. */
        fun refresh(ctx: Context) {
            if (Db.settings.value.quickBubble && canDraw(ctx)) {
                if (instance != null) runCatching { ctx.startService(Intent(ctx, FloatingBubbleService::class.java).setAction(ACTION_REFRESH)) }
                else start(ctx)
            } else stop(ctx)
        }
        /**
         * A Quick Chat „–” gombja: a buborék bekapcsolása és megjelenítése.
         * Visszaadja, hogy sikerült-e (ha nincs engedély, a hívó engedélykérést nyit).
         */
        fun collapse(ctx: Context): Boolean {
            if (!canDraw(ctx)) return false
            if (!Db.settings.value.quickBubble) Db.updateSettings { it.copy(quickBubble = true) }
            if (instance != null) runCatching { ctx.startService(Intent(ctx, FloatingBubbleService::class.java).setAction(ACTION_REFRESH)) }
            else start(ctx)
            return true
        }
        /** A Quick Chat ablaka megnyílt / bezárult: a buborék elrejtése, illetve előhozása. */
        fun setQuickVisible(visible: Boolean) {
            quickVisible = visible
            instance?.let { svc -> svc.applyVisibility() }
        }
        /** Az engedélykérő képernyő megnyitása (Beállítások → Egyéb alkalmazások fölött). */
        fun requestPermission(ctx: Context) {
            runCatching {
                val i = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, android.net.Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                else Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(i)
            }.onFailure { android.widget.Toast.makeText(ctx, "Nem sikerült megnyitni az engedélybeállítást.", android.widget.Toast.LENGTH_SHORT).show() }
        }
    }
}
