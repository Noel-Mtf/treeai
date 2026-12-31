package hu.treeai.android.update

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.FileProvider
import hu.treeai.android.BuildConfig
import hu.treeai.android.llm.Llm
import kotlinx.serialization.json.*
import okhttp3.Request
import java.io.File

data class UpdateInfo(val version: String, val url: String, val size: Long, val notes: String, val publishedAt: String)

/**
 * Az APK frissítése a GitHub Releases-ből: ugyanabban a kiadásban van, mint a laptopos .exe,
 * az Android fájl neve „TreeAI-Android-<verzió>.apk”.
 */
object Updater {
    private const val API = "https://api.github.com"

    fun cleanVersion(v: String): String = v.trim().removePrefix("v").substringBefore("-").substringBefore("+")

    fun parseAssetVersion(name: String): String? {
        if (!name.startsWith(BuildConfig.UPDATE_ASSET_PREFIX) || !name.endsWith(".apk")) return null
        val v = name.removePrefix(BuildConfig.UPDATE_ASSET_PREFIX).removeSuffix(".apk")
        return if (Regex("^\\d+(\\.\\d+)*$").matches(v)) v else null
    }

    /** Összehasonlítás: -1 ha a < b, 0 ha egyenlő, 1 ha a > b. */
    fun compareVersions(a: String, b: String): Int {
        val pa = cleanVersion(a).split(".").map { it.toIntOrNull() ?: 0 }
        val pb = cleanVersion(b).split(".").map { it.toIntOrNull() ?: 0 }
        val n = maxOf(pa.size, pb.size)
        for (i in 0 until n) {
            val x = pa.getOrElse(i) { 0 }
            val y = pb.getOrElse(i) { 0 }
            if (x != y) return if (x < y) -1 else 1
        }
        return 0
    }

    /** A legfrissebb elérhető APK, ha újabb a jelenleginél. */
    fun check(current: String = BuildConfig.VERSION_NAME, repo: String = BuildConfig.UPDATE_REPO): UpdateInfo? {
        val req = Request.Builder().url("$API/repos/$repo/releases?per_page=30")
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "TreeAI-Android/${BuildConfig.VERSION_NAME}")
            .get().build()
        Llm.http.newCall(req).execute().use { r ->
            if (!r.isSuccessful) throw RuntimeException("GitHub API hiba (${r.code})")
            val arr = Json.parseToJsonElement(r.body?.string().orEmpty()) as? JsonArray ?: return null
            var best: UpdateInfo? = null
            for (rel in arr) {
                val o = rel as? JsonObject ?: continue
                if (o["draft"]?.jsonPrimitive?.booleanOrNull == true) continue
                val published = o["published_at"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val body = o["body"]?.jsonPrimitive?.contentOrNull.orEmpty()
                for (a in o["assets"]?.jsonArray ?: JsonArray(emptyList())) {
                    val ao = a as? JsonObject ?: continue
                    val name = ao["name"]?.jsonPrimitive?.contentOrNull ?: continue
                    val v = parseAssetVersion(name) ?: continue
                    val url = ao["browser_download_url"]?.jsonPrimitive?.contentOrNull ?: continue
                    if (best == null || compareVersions(v, best!!.version) > 0) {
                        best = UpdateInfo(v, url, ao["size"]?.jsonPrimitive?.longOrNull ?: 0L, body, published)
                    }
                }
            }
            val b = best ?: return null
            return if (compareVersions(b.version, current) > 0) b else null
        }
    }

    /** Letöltés a DownloadManagerrel; a visszatérési érték a letöltés azonosítója. */
    fun download(ctx: Context, info: UpdateInfo): Long {
        val dm = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        val req = DownloadManager.Request(Uri.parse(info.url))
            .setTitle("TreeAI ${info.version}")
            .setDescription("Az új verzió letöltése…")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setMimeType("application/vnd.android.package-archive")
            .setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, "TreeAI-Android-${info.version}.apk")
            .addRequestHeader("User-Agent", "TreeAI-Android/${BuildConfig.VERSION_NAME}")
        return dm.enqueue(req)
    }

    fun apkFile(ctx: Context, version: String): File =
        File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "TreeAI-Android-$version.apk")

    /** Telepítő felület megnyitása; ha az „ismeretlen forrásból telepítés” nincs engedélyezve, a beállításba visz. */
    fun install(ctx: Context, apk: File): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.packageManager.canRequestPackageInstalls()) {
            val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
            return false
        }
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", apk)
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        ctx.startActivity(i)
        return true
    }
}
