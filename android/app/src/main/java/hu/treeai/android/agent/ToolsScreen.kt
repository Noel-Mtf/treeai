package hu.treeai.android.agent

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import hu.treeai.android.core.AppHost
import hu.treeai.android.data.Db
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.model.Attachment
import hu.treeai.android.remote.TreeAiAccessibilityService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.concurrent.Executors
import kotlin.coroutines.resume

/**
 * „Az AI bármit meg tud csinálni a telefonon” (1.0.18): képernyő-vezérlés a TreeAI saját
 * kisegítő szolgáltatásával (AccessibilityService) – koppintás, hosszú nyomás, húzás,
 * gépelés, gombok, szövegre kattintás, app megnyitása, látható szövegek, képernyőkép.
 * Ha a szolgáltatás nincs engedélyezve, érthető magyar üzenetet ad, és megmondja, hol kell
 * bekapcsolni. Semmihez nem kell root, és nem használ kártyát vagy előfizetést.
 */
object ScreenTools {
    private const val NOT_ENABLED =
        "A telefonos képernyő-vezérléshez engedélyezni kell a TreeAI kisegítő szolgáltatását: " +
            "Beállítások → Kisegítő lehetőségek → Letöltött alkalmazások → TreeAI → bekapcsolás. " +
            "Utána azonnal működik, nem kell újraindítani az appot."

    fun definitions(): List<LlmTool> = listOf(
        LlmTool("phone_screen_status", "Megmondja, hogy a telefonos képernyő-vezérlés (kisegítő szolgáltatás) be van-e kapcsolva, és mekkora a képernyő. Ezt érdemes először hívni.", schema(emptyMap())),
        LlmTool("phone_screen_text", "A telefon képernyőjén MOST látható szövegek listája (melyik appban vagy mi látszik). Kisegítő szolgáltatás kell hozzá.", schema(emptyMap())),
        LlmTool("phone_screen_tap", "Koppintás a telefon képernyőjének egy pontjára (képernyő-koordináták képpontban, pl. 540, 1200).", schema(mapOf(
            "x" to tInt("Vízszintes koordináta képpontban"),
            "y" to tInt("Függőleges koordináta képpontban")
        ), listOf("x", "y"))),
        LlmTool("phone_screen_long_press", "Hosszú nyomás a képernyő egy pontján (pl. menü vagy kijelölés előhozásához).", schema(mapOf(
            "x" to tInt("Vízszintes koordináta"),
            "y" to tInt("Függőleges koordináta"),
            "ms" to tInt("Meddig tartsa nyomva, ezredmásodperc (alapértelmezés 700)")
        ), listOf("x", "y"))),
        LlmTool("phone_screen_swipe", "Húzás (görgetés) a képernyőn két pont között. Lefelé húzás: nagyobb y felé (görgetés le); felfelé: kisebb y felé (görgetés fel).", schema(mapOf(
            "x1" to tInt("Kezdő x"), "y1" to tInt("Kezdő y"), "x2" to tInt("Vég x"), "y2" to tInt("Vég y"),
            "ms" to tInt("Mennyi ideig tartson, ezredmásodperc (alapértelmezés 300)")
        ), listOf("x1", "y1", "x2", "y2"))),
        LlmTool("phone_screen_click_text", "Rákattint a képernyőn látható adott szövegre (gomb, link, menüpont). Ez a legbiztonságosabb kattintás, mert nem kell hozzá koordináta.", schema(mapOf(
            "text" to tStr("A keresett szöveg (elég a részlet is, pl. \"Küldés\")")
        ), listOf("text"))),
        LlmTool("phone_screen_type", "Beír egy szöveget a képernyőn most fókuszált beírómezőbe (előbb koppints a mezőre a phone_screen_tap vagy phone_screen_click_text eszközzel).", schema(mapOf(
            "text" to tStr("A beírandó szöveg")
        ), listOf("text"))),
        LlmTool("phone_screen_key", "Rendszergomb megnyomása a telefonon: back (vissza), home (főképernyő), recents (legutóbbi appok), enter, del (törlés).", schema(mapOf(
            "key" to tStr("A gomb: back | home | recents | enter | del")
        ), listOf("key"))),
        LlmTool("phone_screen_open_app", "Megnyit egy appot a telefonon a neve vagy csomagazonosítója alapján (pl. \"Beállítások\", \"Kamera\", \"com.spotify.music\").", schema(mapOf(
            "app" to tStr("Az app neve vagy csomagazonosítója")
        ), listOf("app"))),
        LlmTool("phone_screen_screenshot", "Képernyőképet készít a telefonról, és a képet a chatbe teszi. Kisegítő szolgáltatás és Android 11+ kell hozzá.", schema(emptyMap()))
    )

    private fun svc(): TreeAiAccessibilityService? = TreeAiAccessibilityService.instance

    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "phone_screen_status", "phone_screen_text", "phone_screen_tap", "phone_screen_long_press", "phone_screen_swipe",
        "phone_screen_click_text", "phone_screen_type", "phone_screen_key", "phone_screen_open_app", "phone_screen_screenshot" -> withContext(Dispatchers.Main) {
            handle(name, args, agentId, tc)
        }
        else -> null
    }

    private suspend fun handle(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String {
        val ctx = AppHost.ctx()
        val dm = ctx.resources.displayMetrics
        if (name == "phone_screen_status") {
            val s = svc()
            return if (s == null) "A képernyő-vezérlés NINCS bekapcsolva. $NOT_ENABLED A képernyő mérete: ${dm.widthPixels} × ${dm.heightPixels} képpont."
            else "A képernyő-vezérlés be van kapcsolva. Képernyő: ${dm.widthPixels} × ${dm.heightPixels} képpont (x: 0–${dm.widthPixels - 1}, y: 0–${dm.heightPixels - 1}). Android ${Build.VERSION.RELEASE}."
        }
        val s = svc() ?: return NOT_ENABLED
        return when (name) {
            "phone_screen_text" -> {
                val texts = s.visibleTexts(150)
                if (texts.isEmpty()) "A képernyőn most nem találtam olvasható szöveget (talán jelszóképernyő vagy üres oldal)."
                else "A képernyőn látható szövegek (${texts.size}):\n" + texts.joinToString("\n") { "• $it" }
            }
            "phone_screen_tap" -> {
                val x = args.i("x").toFloat(); val y = args.i("y").toFloat()
                if (s.tap(x, y)) "Koppintva: ($x, $y)." else "A koppintás nem sikerült (talán egy másik ablak van fölötte)."
            }
            "phone_screen_long_press" -> {
                val x = args.i("x").toFloat(); val y = args.i("y").toFloat(); val ms = args.i("ms", 700).toLong()
                if (s.longTap(x, y, ms)) "Hosszan nyomva: ($x, $y), ${ms} ms." else "A hosszú nyomás nem sikerült."
            }
            "phone_screen_swipe" -> {
                val ms = args.i("ms", 300).toLong().coerceIn(80L, 3000L)
                if (s.swipe(args.i("x1").toFloat(), args.i("y1").toFloat(), args.i("x2").toFloat(), args.i("y2").toFloat(), ms)) "Elhúzva: (${args.i("x1")}, ${args.i("y1")}) → (${args.i("x2")}, ${args.i("y2")})."
                else "A húzás nem sikerült."
            }
            "phone_screen_click_text" -> clickText(s, args.s("text"))
            "phone_screen_type" -> {
                val text = args.s("text")
                if (text.isEmpty()) "Nem adtál meg szöveget."
                else if (s.setText(text)) "Beírva a fókuszált mezőbe: $text"
                else "Nincs fókuszált beírómező. Koppints előbb a mezőre (phone_screen_tap vagy phone_screen_click_text), majd próbáld újra."
            }
            "phone_screen_key" -> {
                val k = args.s("key")
                if (s.key(k)) "Gomb megnyomva: $k." else "Ezt a gombot most nem lehetett megnyomni: $k (használd: back, home, recents, enter, del)."
            }
            "phone_screen_open_app" -> openApp(args.s("app"))
            "phone_screen_screenshot" -> screenshot(s, agentId, tc)
            else -> "Ismeretlen képernyő-eszköz."
        }
    }

    /** Látható szövegre kattintás: pontos egyezés, majd tartalmazás, végül a legrövidebb találat. */
    private fun clickText(s: TreeAiAccessibilityService, wanted: String): String {
        val q = wanted.trim()
        if (q.isBlank()) return "Nem adtál meg szöveget, amire kattintani kellene."
        val root = runCatching { s.rootInActiveWindow }.getOrNull() ?: return "Nem férek hozzá a képernyőhöz (talán egy védett képernyő van előtérben)."
        val nodes = ArrayList<AccessibilityNodeInfo>()
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 60 || nodes.size > 4000) return
            nodes.add(n)
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        val lower = q.lowercase()
        fun textOf(n: AccessibilityNodeInfo): String = (n.text?.toString().orEmpty() + " " + n.contentDescription?.toString().orEmpty()).trim()
        val exact = nodes.filter { textOf(it).equals(q, true) && it.isClickable }
        val partial = nodes.filter { textOf(it).lowercase().contains(lower) && it.isClickable }
        val anyPartial = nodes.filter { textOf(it).lowercase().contains(lower) }
        val pick = (exact.ifEmpty { partial }.ifEmpty { anyPartial }).minByOrNull { textOf(it).length }
            ?: return "A képernyőn nem találtam ilyen szöveget: \"$q\". A phone_screen_text megmutatja, mi látszik."
        var target: AccessibilityNodeInfo? = pick
        var guard = 0
        while (target != null && !target.isClickable && guard < 6) { target = target.parent; guard++ }
        val ok = target?.performAction(AccessibilityNodeInfo.ACTION_CLICK) ?: false
        return if (ok) "Rákattintva: \"${textOf(pick).take(80)}\"." else "Megvan a szöveg (\"${textOf(pick).take(80)}\"), de nem kattintható. Használd a phone_screen_tap eszközt a képernyőn látható helyére."
    }

    private fun openApp(query: String): String {
        val q = query.trim()
        if (q.isBlank()) return "Nem adtál meg appot."
        val ctx = AppHost.ctx()
        val pm = ctx.packageManager
        val apps = pm.queryIntentActivities(android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_LAUNCHER), 0)
        val hit = apps.firstOrNull { it.activityInfo.packageName.equals(q, true) }
            ?: apps.firstOrNull { it.loadLabel(pm).toString().equals(q, true) }
            ?: apps.firstOrNull { it.loadLabel(pm).toString().lowercase().contains(q.lowercase()) || it.activityInfo.packageName.lowercase().contains(q.lowercase()) }
            ?: return "Nem találok ilyen appot: \"$q\". Próbáld a telefonon látható nevét (pl. Kamera, Naptár, Beállítások)."
        val intent = pm.getLaunchIntentForPackage(hit.activityInfo.packageName) ?: return "Ez az app nem indítható: ${hit.activityInfo.packageName}"
        intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { ctx.startActivity(intent) }.onFailure { return "Az app indítása nem sikerült: ${it.message}" }
        return "Megnyitva: ${hit.loadLabel(pm)} (${hit.activityInfo.packageName})."
    }

    private suspend fun screenshot(s: TreeAiAccessibilityService, agentId: String, tc: ToolCtx): String {
        if (Build.VERSION.SDK_INT < 30) return "A képernyőképhez Android 11 vagy újabb kell (a laptopról a Távoli elérés → Telefon képernyője működik régebbi Androidon is)."
        val bmp: Bitmap? = suspendCancellableCoroutine { cont ->
            runCatching {
                s.takeScreenshot(android.view.Display.DEFAULT_DISPLAY, Executors.newSingleThreadExecutor(), object : AccessibilityService.TakeScreenshotCallback {
                    override fun onSuccess(result: AccessibilityService.ScreenshotResult) {
                        val b = runCatching {
                            val hb = result.hardwareBuffer
                            val wrapped = Bitmap.wrapHardwareBuffer(hb, result.colorSpace)
                            val copy = wrapped?.copy(Bitmap.Config.ARGB_8888, false)
                            hb.close()
                            copy
                        }.getOrNull()
                        if (cont.isActive) cont.resume(b)
                    }
                    override fun onFailure(errorCode: Int) { if (cont.isActive) cont.resume(null) }
                })
            }.onFailure { if (cont.isActive) cont.resume(null) }
        }
        val b = bmp ?: return "A képernyőkép most nem készült el (talán védett képernyő vagy DRM-tartalom van előtérben)."
        return withContext(Dispatchers.IO) {
            val f = File(Db.workspaceDir(agentId), "phone-screen-${System.currentTimeMillis()}.jpg")
            f.parentFile?.mkdirs()
            f.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 82, it) }
            tc.attachment = Attachment(f.name, f.absolutePath, "image", f.length(), "image/jpeg")
            "A telefon képernyőképe elkészült (${b.width} × ${b.height}), a kép a chatben látszik: ${f.name}"
        }
    }
}
