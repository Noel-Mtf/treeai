package hu.treeai.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.layout.ContentScale
import coil.compose.AsyncImage
import hu.treeai.android.core.SearchHit
import hu.treeai.android.data.BrowserRules
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalContext
import hu.treeai.android.core.Cards
import hu.treeai.android.core.ChartSpec
import hu.treeai.android.core.WeatherCardData

/**
 * Chat-kártya-diszpécser (1.0.14): a `type` mező szerint választ rajzolót.
 *  - "chart"   → diagram-kártya (vonal / oszlop / kör)
 *  - "weather" → időjárás-kártya (Siri/Gemini stílusú)
 *  - "app"     → TreeApps kártya (1.0.15): megnyitás, link, megosztás, panel
 *  - minden más (type nélkül) → a régi összesítő kosár-kártya (backward-kompatibilis)
 */
@Composable
fun ChatCard(json: String) {
    val type = remember(json) { Cards.typeOf(json) }
    when (type) {
        "chart" -> ChartCard(json)
        "weather" -> WeatherCard(json)
        "app" -> AppChatCard(json)
        "search" -> SearchCard(json)
        else -> BasketCard(json)
    }
}

private val CHART_PALETTE: List<Color> = listOf(
    Pal.accent, Pal.accentStrong, Color(0xFF6AA9FF), Color(0xFFFF8A65),
    Color(0xFFBA68C8), Color(0xFF4DB6AC), Color(0xFFE57373), Color(0xFF9CCC65)
)

/* ------------------------------- diagram-kártya ------------------------------ */
@Composable
fun ChartCard(json: String) {
    val spec = remember(json) { Cards.parseChart(json) } ?: return
    SectionCard(color = Pal.surface, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("📊", fontSize = 15.sp)
            Spacer(Modifier.width(6.dp))
            Text(spec.title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (spec.subtitle.isNotBlank()) Text(spec.subtitle, fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 1.dp), lineHeight = 15.sp)
        if (spec.unit.isNotBlank() && spec.type != "pie") Text(spec.unit, fontSize = 10.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
        if (spec.type == "pie") {
            PieChartBody(spec)
        } else {
            // jelmagyarázat (több adatsor vagy elnevezett sor esetén)
            if (spec.series.size > 1 || spec.series.firstOrNull()?.name?.let { it != "Érték" } == true) {
                Row(Modifier.fillMaxWidth().padding(top = 6.dp).horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    spec.series.forEachIndexed { i, s ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(8.dp).clip(RoundedCornerShape(4.dp)).background(CHART_PALETTE[i % CHART_PALETTE.size]))
                            Spacer(Modifier.width(4.dp))
                            Text(s.name, fontSize = 11.sp, color = Pal.textSoft, maxLines = 1)
                        }
                    }
                }
            }
            AxisChartBody(spec)
        }
        if (spec.source.isNotBlank()) Text("Forrás: ${spec.source}", fontSize = 10.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
    }
}

@Composable
private fun AxisChartBody(spec: ChartSpec) {
    val (lo, hi) = remember(spec) { Cards.axisBounds(spec) }
    val n = spec.labels.size
    Row(Modifier.fillMaxWidth().height(172.dp).padding(top = 8.dp)) {
        Column(Modifier.width(44.dp).fillMaxHeight().padding(end = 4.dp), verticalArrangement = Arrangement.SpaceBetween, horizontalAlignment = Alignment.End) {
            Text(Cards.fmtAxis(hi, hi - lo), fontSize = 9.5.sp, color = Pal.muted, maxLines = 1)
            Text(Cards.fmtAxis((hi + lo) / 2.0, hi - lo), fontSize = 9.5.sp, color = Pal.muted, maxLines = 1)
            Text(Cards.fmtAxis(lo, hi - lo), fontSize = 9.5.sp, color = Pal.muted, maxLines = 1)
        }
        Canvas(Modifier.weight(1f).fillMaxHeight().padding(vertical = 4.dp)) {
            val w = size.width
            val h = size.height
            if (w <= 0f || h <= 0f) return@Canvas
            val span = (hi - lo).let { if (it == 0.0) 1.0 else it }
            fun yOf(v: Double): Float = (h * (1.0 - (v - lo) / span)).toFloat().coerceIn(0f, h)
            // vízszintes rács
            for (i in 0..3) {
                val y = h * i / 3f
                drawLine(Pal.border, Offset(0f, y), Offset(w, y), strokeWidth = 1.4f)
            }
            if (n <= 0) return@Canvas
            if (spec.type == "bar") {
                val groupW = w / n
                val m = spec.series.size.coerceAtLeast(1)
                val inner = groupW * 0.72f
                val bw = inner / m
                val zeroIn = lo <= 0.0 && hi >= 0.0
                val baseY = if (zeroIn) yOf(0.0) else yOf(lo)
                spec.series.forEachIndexed { si, s ->
                    val color = CHART_PALETTE[si % CHART_PALETTE.size]
                    s.values.forEachIndexed { i, v ->
                        if (v != null) {
                            val x = groupW * i + (groupW - inner) / 2f + bw * si
                            val y = yOf(v)
                            val top = minOf(y, baseY)
                            val bh = kotlin.math.max(kotlin.math.abs(baseY - y), 2f)
                            drawRoundRect(color = color, topLeft = Offset(x + bw * 0.08f, top), size = Size(bw * 0.84f, bh), cornerRadius = CornerRadius(5f, 5f))
                        }
                    }
                }
            } else {
                val step = if (n > 1) w / (n - 1) else 0f
                fun xOf(i: Int): Float = if (n > 1) step * i else w / 2f
                spec.series.forEachIndexed { si, s ->
                    val color = CHART_PALETTE[si % CHART_PALETTE.size]
                    val path = Path()
                    var started = false
                    var points = 0
                    s.values.forEachIndexed { i, v ->
                        if (v == null || i >= n) { started = false; return@forEachIndexed }
                        val p = Offset(xOf(i), yOf(v))
                        points++
                        if (!started) { path.moveTo(p.x, p.y); started = true } else path.lineTo(p.x, p.y)
                    }
                    if (points >= 2) drawPath(path, color = color, style = Stroke(width = 6f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                    if (n <= 24 || points == 1) {
                        s.values.forEachIndexed { i, v ->
                            if (v != null && i < n) drawCircle(color = color, radius = if (points == 1) 8f else 5f, center = Offset(xOf(i), yOf(v)))
                        }
                    }
                }
            }
        }
    }
    // x-tengely címkék: legfeljebb 4 kiválasztott címke, egyenletesen elosztva
    if (n > 0) {
        val idx = if (n <= 4) (0 until n).toList() else listOf(0, n / 3, (2 * n) / 3, n - 1).distinct()
        Row(Modifier.fillMaxWidth().padding(start = 44.dp, top = 2.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            idx.forEach { i -> Text(spec.labels.getOrElse(i) { "" }, fontSize = 9.5.sp, color = Pal.muted, maxLines = 1) }
        }
    }
}

@Composable
private fun PieChartBody(spec: ChartSpec) {
    val s = spec.series.firstOrNull() ?: return
    val vals = s.values.map { it ?: 0.0 }
    val total = vals.sum().let { if (it <= 0.0) 1.0 else it }
    Canvas(Modifier.fillMaxWidth().height(170.dp).padding(top = 8.dp)) {
        val w = size.width
        val h = size.height
        val r = minOf(w, h) * 0.46f
        var a0 = -90f
        vals.forEachIndexed { i, v ->
            val sweep = (360.0 * (v / total)).toFloat()
            drawArc(color = CHART_PALETTE[i % CHART_PALETTE.size], startAngle = a0, sweepAngle = (sweep - 1.2f).coerceAtLeast(0.4f), useCenter = true, topLeft = Offset(w / 2 - r, h / 2 - r), size = Size(r * 2, r * 2))
            a0 += sweep
        }
    }
    Spacer(Modifier.height(6.dp))
    vals.forEachIndexed { i, v ->
        Row(Modifier.fillMaxWidth().padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(9.dp).clip(RoundedCornerShape(4.dp)).background(CHART_PALETTE[i % CHART_PALETTE.size]))
            Spacer(Modifier.width(6.dp))
            Text(spec.labels.getOrElse(i) { "Érték ${i + 1}" }, fontSize = 12.sp, color = Pal.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("${Cards.fmtValue(v)}${if (spec.unit.isNotBlank()) " ${spec.unit}" else ""} · ${String.format(java.util.Locale.US, "%.1f", 100.0 * v / total)}%", fontSize = 11.5.sp, color = Pal.textSoft)
        }
    }
}

/* ------------------------------- időjárás-kártya ------------------------------ */
@Composable
fun WeatherCard(json: String) {
    val w = remember(json) { Cards.parseWeather(json) } ?: return
    SectionCard(color = Pal.surface, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp)) {
        // fejléc: hely + frissítés
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("📍", fontSize = 13.sp)
            Spacer(Modifier.width(4.dp))
            Text(w.place, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (w.demo) Tag("minta adat", color = Color(0xFFF6E7C8), textColor = Pal.amber)
        }
        val c = w.current
        if (c != null) {
            Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${kotlin.math.round(c.temp).toInt()}°", fontSize = 46.sp, fontWeight = FontWeight.Light, color = Pal.text)
                        Spacer(Modifier.width(8.dp))
                        Text(c.emoji, fontSize = 38.sp)
                    }
                    Text(c.desc, fontSize = 14.sp, color = Pal.textSoft, modifier = Modifier.padding(top = 2.dp))
                    val range = when {
                        w.todayMin != null && w.todayMax != null -> "Ma ${kotlin.math.round(w.todayMin).toInt()}° / ${kotlin.math.round(w.todayMax).toInt()}°"
                        w.todayMax != null -> "Ma ${kotlin.math.round(w.todayMax).toInt()}°"
                        else -> ""
                    }
                    if (range.isNotBlank()) Text(range, fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 1.dp))
                }
                Column(horizontalAlignment = Alignment.End) {
                    c.feels?.let { Text("Érzésre ${kotlin.math.round(it).toInt()}°", fontSize = 12.sp, color = Pal.textSoft) }
                    c.humidity?.let { Text("Pára $it%", fontSize = 12.sp, color = Pal.textSoft) }
                    c.wind?.let { Text("Szél ${kotlin.math.round(it).toInt()} km/h", fontSize = 12.sp, color = Pal.textSoft) }
                    c.precip?.let { if (it > 0.0) Text("Csapadék ${Cards.fmtValue(it)} mm", fontSize = 12.sp, color = Pal.textSoft) }
                }
            }
            val extras = buildList {
                w.pop?.let { add("Csapadék esélye $it%") }
                if (w.sunrise.isNotBlank()) add("🌅 ${w.sunrise.takeLast(5)}")
                if (w.sunset.isNotBlank()) add("🌇 ${w.sunset.takeLast(5)}")
            }
            if (extras.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    extras.forEach { Tag(it, color = Pal.surface2, textColor = Pal.textSoft) }
                }
            }
        }
        if (w.daily.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            DividerLine()
            Spacer(Modifier.height(4.dp))
            w.daily.forEachIndexed { i, d ->
                Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(if (i == 0) "Ma" else d.long.take(4), fontSize = 12.5.sp, color = Pal.text, modifier = Modifier.width(46.dp), maxLines = 1)
                    Text(d.emoji, fontSize = 15.sp)
                    Spacer(Modifier.width(6.dp))
                    Text(d.desc, fontSize = 12.sp, color = Pal.textSoft, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    d.pop?.let { if (it > 0) Text("💧$it% ", fontSize = 11.sp, color = Pal.muted) }
                    val mn = d.min?.let { "${kotlin.math.round(it).toInt()}°" } ?: "–"
                    val mx = d.max?.let { "${kotlin.math.round(it).toInt()}°" } ?: "–"
                    Text("$mn / $mx", fontSize = 12.5.sp, color = Pal.text, fontWeight = FontWeight.Medium)
                }
            }
        }
        Text(
            buildString {
                append("Forrás: ${w.source.ifBlank { "Open-Meteo" }}")
                if (w.updatedAt.isNotBlank()) append(" · frissítve ${w.updatedAt.substringAfter('T', w.updatedAt).take(5)}")
            },
            fontSize = 10.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 8.dp)
        )
    }
}

/* ------------------------------- TreeApps kártya ------------------------------ */
/**
 * TreeApps chat-kártya (1.0.15): a telefonon (vagy az AI-val) készült TreeApp.
 * Megnyitás böngészőben (ha közzé van téve), link másolása, megosztás, és a TreeApps panel.
 */
@Composable
fun AppChatCard(json: String) {
    val ctx = LocalContext.current
    val app = remember(json) { Cards.parseApp(json) } ?: return
    val accent = appAccent(app.accent)
    SectionCard(color = Pal.surface, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(accent.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center
            ) { Text(app.emoji, fontSize = 18.sp) }
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(app.title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (app.description.isNotBlank()) Text(app.description, fontSize = 11.5.sp, color = Pal.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 15.sp)
            }
            if (app.published) Tag("közzétéve", color = accent.copy(alpha = 0.18f), textColor = accent) else Tag("piszkozat", color = Pal.surface2, textColor = Pal.textSoft)
        }
        val info = buildList {
            if (app.screens > 0) add("${app.screens} képernyő")
            if (app.version > 0) add("v${app.version}")
            if (app.platforms.isNotEmpty()) add(app.platforms.joinToString(" · ") { platformLabel(it) })
        }
        if (info.isNotEmpty()) Text(info.joinToString(" · "), fontSize = 11.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
        if (app.url.isNotBlank()) {
            Text(app.url, fontSize = 11.sp, color = accent, modifier = Modifier.padding(top = 4.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (app.url.isNotBlank()) PillButton("Megnyitás", { openUrl(ctx, app.url) }, selected = true)
            if (app.url.isNotBlank()) PillButton("Link másolása", { copyText(ctx, "TreeApp link", app.url) })
            if (app.url.isNotBlank()) PillButton("Megosztás", { shareText(ctx, "📱 ${app.title} – ${app.url}", "TreeApp megosztása") })
            PillButton("TreeApps", { UiState.openPanel("apps") })
        }
        if (app.url.isBlank()) {
            Text(
                "A telefonon készült webes app a TreeApps panelen nyitható meg és tehető közzé; a natív Android APK, Windows .exe és iOS build a laptopon készül.",
                fontSize = 10.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp), lineHeight = 14.sp
            )
        }
    }
}

/** Platform-azonosító magyar felirata (a kártyán és a panelen). */
fun platformLabel(p: String): String = when (p.lowercase()) {
    "android" -> "Android"
    "windows" -> "Windows"
    "ios" -> "iOS"
    "web" -> "Web"
    else -> p
}

/* --------------------------- keresőtalálat kártya (1.0.18) --------------------------- */
/**
 * Chrome-szerű találatkártya: a keresés szövege felül, alatta a találatok faviconnal, címmel,
 * URL-lel és összefoglalóval. Koppintásra a [LinkChooser] dönt (beépített vagy külső böngésző).
 */
@Composable
fun SearchCard(json: String) {
    val data = remember(json) { Cards.parseSearch(json) } ?: return
    Surface(color = Pal.surface, shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, Pal.border), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Search, null, tint = Pal.accent, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text(data.query.ifBlank { "Keresés" }, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (data.provider.isNotBlank()) Text(data.provider, fontSize = 11.sp, color = Pal.muted, maxLines = 1)
            }
            if (data.note.isNotBlank()) Text(data.note, fontSize = 11.5.sp, color = Pal.muted, lineHeight = 15.sp, modifier = Modifier.padding(top = 2.dp))
            if (data.hits.isEmpty()) {
                Text("Nincs találat.", fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 8.dp))
            }
            data.hits.forEachIndexed { i, h ->
                if (i > 0) DividerLine(Modifier.padding(vertical = 2.dp))
                SearchHitRow(h)
            }
        }
    }
}
@Composable
private fun SearchHitRow(h: SearchHit) {
    val host = h.host.ifBlank { Cards.searchHost(h.url) }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { LinkChooser.open(h.url) }.padding(vertical = 7.dp)) {
        Box(Modifier.size(28.dp).clip(RoundedCornerShape(14.dp)).background(Pal.surface2).border(1.dp, Pal.border, RoundedCornerShape(14.dp)), contentAlignment = Alignment.Center) {
            if (host.isNotBlank()) {
                AsyncImage(
                    model = BrowserRules.faviconUrl(host),
                    contentDescription = null,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.size(17.dp)
                )
            } else Icon(Icons.Rounded.Language, null, tint = Pal.muted, modifier = Modifier.size(16.dp))
        }
        Spacer(Modifier.width(9.dp))
        Column(Modifier.weight(1f)) {
            Text(h.title, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Pal.accentStrong, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 18.sp)
            Text(if (host.isNotBlank()) host else h.url, fontSize = 11.5.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 1.dp))
            if (h.snippet.isNotBlank()) Text(h.snippet, fontSize = 12.5.sp, color = Pal.textSoft, maxLines = 3, overflow = TextOverflow.Ellipsis, lineHeight = 17.sp, modifier = Modifier.padding(top = 3.dp))
        }
    }
}
