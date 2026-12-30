package hu.treeai.android.remote

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.util.Locale

class TreeAiAccessibilityService : AccessibilityService() {
    override fun onServiceConnected() { instance = this }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) { instance = this }
    override fun onInterrupt() = Unit
    fun tap(x: Float, y: Float, duration: Long = 40L): Boolean = gesture(x, y, x, y, duration)
    fun longTap(x: Float, y: Float, ms: Long): Boolean = gesture(x, y, x, y, ms.coerceIn(250L, 5000L))
    fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, duration: Long): Boolean = gesture(x1, y1, x2, y2, duration.coerceAtLeast(80L))
    private fun gesture(x1: Float, y1: Float, x2: Float, y2: Float, duration: Long): Boolean {
        val p = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        return dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, duration)).build(), null, null)
    }
    fun setText(text: String): Boolean {
        val node = focused() ?: return false
        if (!node.isEditable) return false
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args) || paste(text, node)
    }
    private fun paste(text: String, node: AccessibilityNodeInfo): Boolean {
        val cb = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        cb.setPrimaryClip(ClipData.newPlainText("TreeAI", text))
        return node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
    }
    fun key(key: String): Boolean {
        val k = RemoteControlProtocol.normalizeKey(key)
        return when (k) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "enter" -> focused()?.let { if (Build.VERSION.SDK_INT >= 30) it.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) else false } ?: false
            "del", "backspace" -> deleteOne()
            else -> false
        }
    }
    private fun deleteOne(): Boolean {
        val n = focused() ?: return false
        val text = n.text?.toString() ?: return false
        if (text.isEmpty()) return true
        val a = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text.dropLast(1)) }
        return n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, a)
    }
    fun focused(): AccessibilityNodeInfo? = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
    fun launchPackage(packageName: String): String {
        val intent = packageManager.getLaunchIntentForPackage(packageName) ?: return "Ez az app nem indítható: $packageName"
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(intent); return "Az app elindult: $packageName"
    }
    fun visibleTexts(limit: Int = 120): List<String> {
        val out = ArrayList<String>(); fun walk(n: AccessibilityNodeInfo?) { if (n == null || out.size >= limit) return; n.text?.toString()?.trim()?.takeIf { it.isNotBlank() }?.let { out.add(it) }; for (i in 0 until n.childCount) walk(n.getChild(i)) }
        walk(rootInActiveWindow); return out.distinct()
    }
    fun apps(limit: Int = 80): List<Map<String, String>> = packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0).map { r -> mapOf("name" to r.loadLabel(packageManager).toString(), "pkg" to r.activityInfo.packageName) }.distinctBy { it["pkg"] }.sortedBy { it["name"]!!.lowercase(Locale.getDefault()) }.take(limit)
    companion object { @Volatile var instance: TreeAiAccessibilityService? = null }
}
