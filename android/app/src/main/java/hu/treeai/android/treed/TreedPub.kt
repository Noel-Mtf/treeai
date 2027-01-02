package hu.treeai.android.treed

import android.content.Context
import hu.treeai.android.data.Db

/**
 * TreeD közzétevő a telefonon (1.0.22): a helyi scene.js-ből egyetlen, önmagában működő
 * Three.js néző HTML készül (a laptopos treed-viewer.html és a TreeD runtime ugyanaz),
 * ami a WebPages közzétevővel (treeaiPages/<id>, kind = "treed") kerül fel a netre.
 */
object TreedPub {
    private val LABELS = mapOf("web" to "3D Web", "model" to "3D modell", "print" to "3D nyomtatás")

    private fun esc(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")
    private fun color(v: String, dflt: String): String = if (Regex("^#[0-9a-fA-F]{3,8}$").matches(v)) v else dflt
    /** Beágyazott script vége ne zárja le idő előtt a script blokkot. */
    private fun safeScript(js: String): String = js.replace("</script", "<\\/script").replace("</SCRIPT", "<\\/SCRIPT")

    private fun asset(ctx: Context, name: String): String = ctx.assets.open("treed/$name").bufferedReader(Charsets.UTF_8).use { it.readText() }

    fun html(sceneJs: String, title: String, type: String = "model", emoji: String = "🧊", accent: String = "#1a1050", accent2: String = "#b28bff", ctx: Context = Db.appContext): String {
        val t = title.trim().ifBlank { "TreeD modell" }.take(90)
        val ty = if (type in LABELS) type else "model"
        val jsonTitle = "\"" + t.replace("\\", "\\\\").replace("\"", "\\\"").replace("<", "\\u003c").replace(">", "\\u003e") + "\""
        var html = asset(ctx, "viewer.html")
        html = html.replace("{{TITLE_JSON}}", jsonTitle)
            .replace("{{TITLE}}", esc(t))
            .replace("{{TYPE_LABEL}}", esc(LABELS[ty] ?: LABELS["model"]!!))
            .replace("{{TYPE}}", ty)
            .replace("{{EMOJI}}", esc(emoji.trim().take(8).ifBlank { "🧊" }))
            .replace("{{ACCENT2}}", color(accent2, "#b28bff"))
            .replace("{{ACCENT}}", color(accent, "#1a1050"))
        html = html.replace("<script src=\"three.min.js\"></script>", "<script>" + safeScript(asset(ctx, "three.min.js")) + "</script>")
        html = html.replace("<script src=\"treed-runtime.js\"></script>", "<script>" + safeScript(asset(ctx, "treed-runtime.js")) + "</script>")
        html = html.replace("<script src=\"scene.js\"></script>", "<script>" + safeScript(sceneJs) + "</script>")
        return html
    }
}
