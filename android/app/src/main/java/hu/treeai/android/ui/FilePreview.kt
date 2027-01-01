package hu.treeai.android.ui

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import hu.treeai.android.fileio.Preview
import kotlinx.coroutines.delay
import java.io.File

/**
 * TreeAI Android – beépített WebView előnézet (1.0.8).
 *
 * A HTML forrását, a Markdownból készült HTML oldalt vagy az SVG-t a beépített böngészőmotor
 * jeleníti meg; az alap-URL a fájl mappája, így a relatív css/js/kép hivatkozások is betöltődnek.
 * Szerkesztés közben a [source] változására rövid késleltetéssel élőben frissül (mentés nélkül).
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebPreview(source: String, name: String, baseDir: File, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    var html by remember(name) { mutableStateOf("") }
    var loaded by remember(name) { mutableStateOf("") }
    val base = remember(baseDir.absolutePath) { "file://" + baseDir.absolutePath.trimEnd('/') + "/" }

    LaunchedEffect(source, name, base) {
        delay(420)
        html = Preview.page(source, name)
    }

    AndroidView(
        modifier = modifier,
        factory = { c ->
            WebView(c).apply {
                setBackgroundColor(AndroidColor.WHITE)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.allowFileAccess = true
                settings.builtInZoomControls = true
                settings.displayZoomControls = false
                settings.loadWithOverviewMode = true
                settings.useWideViewPort = true
                @Suppress("DEPRECATION")
                settings.allowFileAccessFromFileURLs = true
                @Suppress("DEPRECATION")
                settings.allowUniversalAccessFromFileURLs = true
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val u = request?.url?.toString() ?: return false
                        if (u.startsWith("file://") || u.startsWith("about:") || u.startsWith("data:") || u.startsWith("javascript:")) return false
                        runCatching { openUrl(ctx, u) }
                        return true
                    }
                }
            }
        },
        update = { w ->
            if (html.isNotEmpty() && html != loaded) {
                loaded = html
                w.loadDataWithBaseURL(base, html, "text/html", "utf-8", null)
            }
        }
    )
}
