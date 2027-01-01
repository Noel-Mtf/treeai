package hu.treeai.android.ui

import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.data.Db
import hu.treeai.android.llm.Llm
import hu.treeai.android.llm.Providers
import hu.treeai.android.model.Conversation

fun toast(ctx: android.content.Context, msg: String) {
    Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()
}

/* ------------------------------ Markdown ---------------------------------- */

sealed class MdBlock {
    data class Para(val text: String) : MdBlock()
    data class Heading(val level: Int, val text: String) : MdBlock()
    data class Bullet(val text: String, val ordered: Boolean, val num: Int) : MdBlock()
    data class Code(val lang: String, val code: String) : MdBlock()
    data class Quote(val text: String) : MdBlock()
    data class Table(val rows: List<List<String>>) : MdBlock()
    object Hr : MdBlock()
}

object Md {
    private val headingRe = Regex("^(#{1,6})\\s+(.*)$")
    private val bulletRe = Regex("^\\s*[-*+•]\\s+(.*)$")
    private val orderedRe = Regex("^\\s*(\\d+)[.)]\\s+(.*)$")
    private val hrRe = Regex("^\\s*([-*_])\\1{2,}\\s*$")

    fun parse(text: String): List<MdBlock> {
        val out = ArrayList<MdBlock>()
        val lines = text.replace("\r\n", "\n").split("\n")
        var i = 0
        val para = StringBuilder()
        fun flushPara() {
            if (para.isNotBlank()) { out.add(MdBlock.Para(para.toString().trim())); para.clear() }
        }
        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()
            when {
                trimmed.startsWith("```") -> {
                    flushPara()
                    val lang = trimmed.removePrefix("```").trim()
                    val code = StringBuilder()
                    i++
                    while (i < lines.size && !lines[i].trim().startsWith("```")) { code.append(lines[i]).append('\n'); i++ }
                    out.add(MdBlock.Code(lang, code.toString().trimEnd('\n')))
                    i++
                    continue
                }
                trimmed.isEmpty() -> flushPara()
                headingRe.matches(trimmed) -> {
                    flushPara()
                    val m = headingRe.find(trimmed)!!
                    out.add(MdBlock.Heading(m.groupValues[1].length, m.groupValues[2].trim()))
                }
                hrRe.matches(trimmed) && trimmed.length >= 3 -> { flushPara(); out.add(MdBlock.Hr) }
                trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 1 -> {
                    flushPara()
                    val rows = ArrayList<List<String>>()
                    while (i < lines.size && lines[i].trim().startsWith("|") && lines[i].trim().endsWith("|")) {
                        val cells = lines[i].trim().trim('|').split("|").map { it.trim() }
                        if (!cells.all { it.matches(Regex("^:?-{2,}:?$")) }) rows.add(cells)
                        i++
                    }
                    if (rows.isNotEmpty()) out.add(MdBlock.Table(rows))
                    continue
                }
                trimmed.startsWith(">") -> { flushPara(); out.add(MdBlock.Quote(trimmed.trimStart('>', ' '))) }
                bulletRe.matches(line) -> { flushPara(); out.add(MdBlock.Bullet(bulletRe.find(line)!!.groupValues[1], false, 0)) }
                orderedRe.matches(line) -> {
                    flushPara()
                    val m = orderedRe.find(line)!!
                    out.add(MdBlock.Bullet(m.groupValues[2], true, m.groupValues[1].toIntOrNull() ?: 1))
                }
                else -> { if (para.isNotEmpty()) para.append('\n'); para.append(trimmed) }
            }
            i++
        }
        flushPara()
        return out
    }

    /** Inline formázás: **félkövér**, *dőlt*, `kód`, [link](url). A linkeket külön listában adja vissza. */
    fun inline(text: String, base: Color, accent: Color, fontSize: TextUnit = 15.sp): Pair<AnnotatedString, List<Pair<String, String>>> {
        val links = ArrayList<Pair<String, String>>()
        val sb = buildAnnotatedString {
            var i = 0
            val s = text
            while (i < s.length) {
                when {
                    s.startsWith("**", i) || s.startsWith("__", i) -> {
                        val marker = s.substring(i, i + 2)
                        val end = s.indexOf(marker, i + 2)
                        if (end > i + 2) {
                            pushStyle(SpanStyle(fontWeight = FontWeight.Bold, color = base))
                            append(s.substring(i + 2, end))
                            pop()
                            i = end + 2
                        } else { append(s[i]); i++ }
                    }
                    s.startsWith("`", i) -> {
                        val end = s.indexOf('`', i + 1)
                        if (end > i + 1) {
                            pushStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = Pal.surface2, fontSize = fontSize * 0.92f))
                            append(s.substring(i + 1, end))
                            pop()
                            i = end + 1
                        } else { append(s[i]); i++ }
                    }
                    s.startsWith("[", i) -> {
                        val close = s.indexOf(']', i)
                        if (close > i && close + 1 < s.length && s[close + 1] == '(') {
                            val end = s.indexOf(')', close + 2)
                            if (end > close) {
                                val label = s.substring(i + 1, close)
                                val url = s.substring(close + 2, end)
                                links.add(label to url)
                                pushStyle(SpanStyle(color = accent, textDecoration = TextDecoration.Underline))
                                append(label)
                                pop()
                                i = end + 1
                                continue
                            }
                        }
                        append(s[i]); i++
                    }
                    (s[i] == '*' || s[i] == '_') && i + 1 < s.length && s[i + 1] != ' ' && s[i + 1] != s[i] -> {
                        val marker = s[i].toString()
                        val end = s.indexOf(marker, i + 1)
                        if (end > i + 1 && s[end - 1] != ' ') {
                            pushStyle(SpanStyle(fontStyle = FontStyle.Italic))
                            append(s.substring(i + 1, end))
                            pop()
                            i = end + 1
                        } else { append(s[i]); i++ }
                    }
                    else -> { append(s[i]); i++ }
                }
            }
        }
        return sb to links
    }
}

@Composable
fun MarkdownText(text: String, modifier: Modifier = Modifier, color: Color = Pal.text, fontSize: TextUnit = 15.sp, onLink: (String) -> Unit = {}) {
    val blocks = remember(text) { Md.parse(text) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (b in blocks) {
            when (b) {
                is MdBlock.Para -> {
                    val (ann, links) = remember(b.text, color, fontSize) { Md.inline(b.text, color, Pal.accent, fontSize) }
                    Text(ann, fontSize = fontSize, lineHeight = fontSize * 1.45f, color = color)
                    if (links.isNotEmpty()) LinkChips(links, onLink)
                }
                is MdBlock.Heading -> {
                    val size = when (b.level) { 1 -> 21.sp; 2 -> 18.sp; 3 -> 16.sp; else -> 15.sp }
                    val (ann, links) = remember(b.text, color) { Md.inline(b.text, color, Pal.accent, size) }
                    Text(ann, fontSize = size, fontWeight = FontWeight.Bold, color = color, modifier = Modifier.padding(top = 4.dp))
                    if (links.isNotEmpty()) LinkChips(links, onLink)
                }
                is MdBlock.Bullet -> {
                    val (ann, _) = remember(b.text, color, fontSize) { Md.inline(b.text, color, Pal.accent, fontSize) }
                    Row(Modifier.padding(start = if (b.ordered) 2.dp else 4.dp)) {
                        Text(if (b.ordered) "${b.num}." else "•", fontSize = fontSize, color = Pal.accent, fontWeight = FontWeight.Bold, modifier = Modifier.width(if (b.ordered) 24.dp else 14.dp))
                        Text(ann, fontSize = fontSize, lineHeight = fontSize * 1.4f, color = color, modifier = Modifier.weight(1f))
                    }
                }
                is MdBlock.Code -> {
                    Surface(color = Pal.surface2, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, Pal.border)) {
                        Text(b.code, fontFamily = FontFamily.Monospace, fontSize = 12.5.sp, lineHeight = 18.sp, color = Pal.text,
                            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(10.dp))
                    }
                }
                is MdBlock.Quote -> {
                    val (ann, _) = remember(b.text, color) { Md.inline(b.text, color, Pal.accent, fontSize) }
                    Row(Modifier.height(IntrinsicSize.Min)) {
                        Box(Modifier.width(3.dp).fillMaxHeight().background(Pal.accent.copy(alpha = 0.5f), RoundedCornerShape(2.dp)))
                        Text(ann, fontSize = fontSize, lineHeight = fontSize * 1.4f, color = Pal.textSoft, modifier = Modifier.padding(start = 8.dp))
                    }
                }
                is MdBlock.Table -> {
                    val cols = b.rows.maxOf { it.size }.coerceAtLeast(1)
                    val widths = IntArray(cols) { c -> b.rows.maxOf { it.getOrElse(c) { "" }.length }.coerceIn(4, 28) }
                    Surface(color = Pal.surface2, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, Pal.border)) {
                        Column(Modifier.padding(8.dp).horizontalScroll(rememberScrollState())) {
                            for ((ri, row) in b.rows.withIndex()) {
                                Row {
                                    for (c in 0 until cols) {
                                        val cell = row.getOrElse(c) { "" }
                                        Text(cell.padEnd(widths[c]).take(widths[c]), fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = if (ri == 0) Pal.accentStrong else Pal.text, fontWeight = if (ri == 0) FontWeight.Bold else FontWeight.Normal, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 4.dp, vertical = 2.dp))
                                    }
                                }
                                if (ri == 0) Box(Modifier.fillMaxWidth().height(1.dp).background(Pal.border))
                            }
                        }
                    }
                }
                MdBlock.Hr -> Box(Modifier.fillMaxWidth().height(1.dp).background(Pal.border))
            }
        }
    }
}

@Composable
private fun LinkChips(links: List<Pair<String, String>>, onLink: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for ((label, url) in links) {
            Surface(color = Pal.accentSoft, shape = RoundedCornerShape(20.dp), modifier = Modifier.clickable { onLink(url) }) {
                Text("🔗 " + (url.substringAfter("://").substringBefore('/').ifBlank { label }).take(28), fontSize = 11.5.sp, color = Pal.accentStrong, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp), maxLines = 1)
            }
        }
    }
}

/* ------------------------------ alap elemek -------------------------------- */

@Composable
fun SectionCard(modifier: Modifier = Modifier, color: Color = Pal.surface, padding: Dp = 12.dp, onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val cardMod = if (onClick != null) modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { onClick() } else modifier.fillMaxWidth()
    Surface(modifier = cardMod, color = color, shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, Pal.border)) {
        Column(Modifier.padding(padding), content = content)
    }
}

@Composable
fun PillButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, selected: Boolean = false, enabled: Boolean = true) {
    Surface(
        modifier = modifier.clickable(enabled = enabled) { onClick() },
        color = if (selected) Pal.accent else Pal.surface,
        shape = RoundedCornerShape(22.dp),
        border = BorderStroke(1.dp, if (selected) Pal.accent else Pal.border)
    ) {
        Text(text, color = if (selected) Color.White else Pal.textSoft, fontSize = 13.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp), maxLines = 1)
    }
}

@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, color: Color = Pal.accent) {
    Button(onClick = onClick, enabled = enabled, modifier = modifier, shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = color, contentColor = Color.White, disabledContainerColor = Pal.border, disabledContentColor = Pal.muted)) {
        Text(text, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun GhostButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = Pal.textSoft) {
    TextButton(onClick = onClick, modifier = modifier) { Text(text, color = color, fontWeight = FontWeight.Medium) }
}

@Composable
fun IconBtn(icon: androidx.compose.ui.graphics.vector.ImageVector, desc: String, onClick: () -> Unit, tint: Color = Pal.textSoft, size: Dp = 40.dp) {
    IconButton(onClick = onClick, modifier = Modifier.size(size)) {
        Icon(icon, contentDescription = desc, tint = tint, modifier = Modifier.size(size * 0.55f))
    }
}

@Composable
fun SwitchRow(title: String, checked: Boolean, onChange: (Boolean) -> Unit, subtitle: String? = null) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 14.5.sp, color = Pal.text, fontWeight = FontWeight.Medium)
            if (subtitle != null) Text(subtitle, fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp)
        }
        Switch(checked = checked, onCheckedChange = onChange, colors = SwitchDefaults.colors(checkedThumbColor = Color.White, checkedTrackColor = Pal.accent, uncheckedTrackColor = Pal.border, uncheckedThumbColor = Pal.surface))
    }
}

@Composable
fun Field(label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, placeholder: String = "", singleLine: Boolean = true, secret: Boolean = false, numeric: Boolean = false) {
    var show by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth()) {
        if (label.isNotEmpty()) Text(label, fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(bottom = 4.dp))
        OutlinedTextField(
            value = value, onValueChange = onChange,
            placeholder = { if (placeholder.isNotEmpty()) Text(placeholder, color = Pal.muted.copy(alpha = 0.7f), fontSize = 14.sp) },
            singleLine = singleLine,
            visualTransformation = if (secret && !show) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (numeric) KeyboardType.Decimal else KeyboardType.Text),
            trailingIcon = if (secret) { { TextButton(onClick = { show = !show }) { Text(if (show) "Rejtés" else "Mutat", fontSize = 12.sp, color = Pal.accent) } } } else null,
            textStyle = TextStyle(fontSize = 14.5.sp, color = Pal.text),
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
fun MultiField(label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, placeholder: String = "", minLines: Int = 3) {
    Column(modifier.fillMaxWidth()) {
        if (label.isNotEmpty()) Text(label, fontSize = 12.5.sp, color = Pal.muted, modifier = Modifier.padding(bottom = 4.dp))
        OutlinedTextField(
            value = value, onValueChange = onChange,
            placeholder = { if (placeholder.isNotEmpty()) Text(placeholder, color = Pal.muted.copy(alpha = 0.7f), fontSize = 14.sp) },
            minLines = minLines,
            textStyle = TextStyle(fontSize = 14.5.sp, color = Pal.text),
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
fun EmptyState(icon: String, title: String, hint: String = "") {
    Column(Modifier.fillMaxWidth().padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(icon, fontSize = 34.sp)
        Spacer(Modifier.height(8.dp))
        Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.textSoft)
        if (hint.isNotEmpty()) Text(hint, fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp), lineHeight = 18.sp)
    }
}

@Composable
fun ConfirmDialog(title: String, text: String, confirmLabel: String = "Törlés", onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Pal.surface,
        title = { Text(title, fontWeight = FontWeight.SemiBold, color = Pal.text) },
        text = { Text(text, color = Pal.textSoft) },
        confirmButton = { TextButton(onClick = { onConfirm(); onDismiss() }) { Text(confirmLabel, color = Pal.danger, fontWeight = FontWeight.SemiBold) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Mégse", color = Pal.textSoft) } }
    )
}

/** Egyszerű beviteli párbeszéd egy vagy két mezővel. */
@Composable
fun InputDialog(title: String, label: String, initial: String = "", confirmLabel: String = "Mentés", multiline: Boolean = false, onOk: (String) -> Unit, onDismiss: () -> Unit) {
    var v by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Pal.surface,
        title = { Text(title, fontWeight = FontWeight.SemiBold, color = Pal.text) },
        text = {
            if (multiline) MultiField(label, v, { v = it }, minLines = 5) else Field(label, v, { v = it })
        },
        confirmButton = { TextButton(onClick = { onOk(v); onDismiss() }) { Text(confirmLabel, color = Pal.accent, fontWeight = FontWeight.SemiBold) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Mégse", color = Pal.textSoft) } }
    )
}

@Composable
fun Tag(text: String, color: Color = Pal.accentSoft, textColor: Color = Pal.accentStrong) {
    Surface(color = color, shape = RoundedCornerShape(6.dp)) {
        Text(text, fontSize = 11.sp, color = textColor, fontWeight = FontWeight.Medium, modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp))
    }
}

@Composable
fun Dot(color: Color, size: Dp = 8.dp) {
    Box(Modifier.size(size).clip(CircleShape).background(color))
}

@Composable
fun TopClose(title: String, onClose: () -> Unit, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 10.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        trailing()
        IconButton(onClick = onClose, modifier = Modifier.size(40.dp)) { Icon(Icons.Rounded.Close, contentDescription = "Bezárás", tint = Pal.textSoft) }
    }
}

@Composable
fun DividerLine(modifier: Modifier = Modifier) { Box(modifier.fillMaxWidth().height(1.dp).background(Pal.border)) }

fun borderModifier(color: Color = Pal.border, shape: androidx.compose.ui.graphics.Shape = RoundedCornerShape(14.dp)): Modifier =
    Modifier.border(1.dp, color, shape)

/**
 * Beszélgetésenkénti modellválasztó (1.0.5). Minden szolgáltató kész modelllistáját kínálja
 * „szolgáltató|modell” hivatkozással: a kiválasztott modell a beszélgetéshez mentődik, és a
 * hívást a saját szolgáltatójának végpontjára és kulcsával váltja. A zöld pötty azt jelzi,
 * hogy a szolgáltatóhoz van mentett API-kulcs.
 */
@Composable
fun ChatModelPickerDialog(chat: Conversation, title: String = "Beszélgetés modellje", onDismiss: () -> Unit) {
    var custom by remember(chat.id) { mutableStateOf(chat.model) }
    val gs = Db.settings.value
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, color = Pal.text) },
        text = {
            Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState())) {
                Text("Az üres érték a globális modell, utána az ügynök modellje érvényes. A zöld pötty = van API-kulcs a szolgáltatóhoz.", fontSize = 12.sp, color = Pal.muted)
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = { Db.saveChat(chat.copy(model = "")); onDismiss() }) { Text("Alapértelmezett (globális): ${Providers.labelFor("", gs)}") }
                TextButton(onClick = { Db.saveChat(chat.copy(model = Providers.modelRef(gs.preset.ifBlank { Providers.presetOf(gs).id }, gs.model))); onDismiss() }) { Text("A beállított globális modell: ${Providers.labelFor("", gs)}") }
                Providers.presets.forEach { p ->
                    if (p.models.isNotEmpty()) {
                        val hasKey = !Providers.needsKey(p.id) || Providers.keyFor(gs, p.id).isNotBlank()
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 10.dp, bottom = 2.dp)) {
                            Dot(if (hasKey) Pal.accent else Pal.muted, 7.dp)
                            Spacer(Modifier.width(6.dp))
                            Text(p.name + if (hasKey) "" else " (nincs kulcs)", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = if (hasKey) Pal.text else Pal.muted)
                        }
                        p.models.forEach { m ->
                            val ref = Providers.modelRef(p.id, m)
                            val selected = chat.model == ref
                            TextButton(onClick = { Db.saveChat(chat.copy(model = ref)); onDismiss() }, contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)) {
                                Text((if (selected) "✓ " else "") + m, fontSize = 13.sp, color = if (selected) Pal.accentStrong else Pal.textSoft)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                TextField(value = custom, onValueChange = { custom = it }, label = { Text("Kézzel megadott modell („szolgáltató|modell” is lehet)") }, singleLine = true)
            }
        },
        confirmButton = { TextButton(onClick = { if (custom.isNotBlank()) Db.saveChat(chat.copy(model = custom.trim())); onDismiss() }) { Text("Mentés") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Mégse") } }
    )
}

/* ---------------------- 1.0.8: chatenkénti gondolkodási szint ---------------------- */

/** A gondolkodási szintek feliratai (a mentett érték: "" = alap, off, low, medium, high). */
val REASONING_LABELS: List<Pair<String, String>> = listOf(
    "" to "Alap (a modell dönti el)",
    "off" to "Ki",
    "low" to "Alacsony",
    "medium" to "Közepes",
    "high" to "Magas"
)

fun reasoningLabel(level: String): String = REASONING_LABELS.firstOrNull { it.first == Llm.normReasoning(level) }?.second ?: "Alap"

/** Az aktuális (beszélgetés vagy globális) modell támogatja-e a gondolkodási szintet. */
fun chatSupportsReasoning(chat: Conversation?): Boolean {
    if (chat == null) return false
    val gs = Db.settings.value
    val agent = Db.agent(chat.agentId)
    val ref = hu.treeai.android.agent.Engine.selectedModel(chat, agent ?: Db.bit(), gs)
    val t = Providers.resolveChat(gs, ref)
    return Llm.supportsReasoning(t.type, t.model)
}

/**
 * Chatenkénti gondolkodási szint választó. A szint a beszélgetéshez mentődik (és a
 * chat-szinkronnal átmegy a másik eszközre). Ha az aktuális modell nem támogatja, szürkén
 * jelzi, de nem hibázik: a választás akkor is mentődik, és a támogató modellre váltva él.
 */
@Composable
fun ChatReasoningDialog(chat: Conversation, onDismiss: () -> Unit) {
    val supported = chatSupportsReasoning(chat)
    val cur = Llm.normReasoning(chat.reasoning)
    val gs = Db.settings.value
    val ref = hu.treeai.android.agent.Engine.selectedModel(chat, Db.agent(chat.agentId) ?: Db.bit(), gs)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Gondolkodási szint", color = Pal.text) },
        text = {
            Column(Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState())) {
                Text("A gondolkodási szint csak ehhez a beszélgetéshez érvényes. A beállítás a beszélgetéssel együtt szinkronizálódik a laptop és a telefon között.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
                Spacer(Modifier.height(8.dp))
                Surface(color = Pal.surface2, shape = RoundedCornerShape(10.dp)) {
                    Row(Modifier.padding(horizontal = 10.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                        Dot(if (supported) Pal.accent else Pal.muted, 7.dp)
                        Spacer(Modifier.width(6.dp))
                        Text(
                            "Modell: ${Providers.labelFor(ref, gs)}" + if (supported) " – támogatja a gondolkodási szintet" else " – nem támogatja (a szintet kihagyjuk)",
                            fontSize = 12.sp, color = if (supported) Pal.textSoft else Pal.muted
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                REASONING_LABELS.forEach { (value, label) ->
                    val selected = cur == value
                    TextButton(
                        onClick = { Db.saveChat(chat.copy(reasoning = value)); onDismiss() },
                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)
                    ) {
                        Text(
                            (if (selected) "✓ " else "") + label,
                            fontSize = 14.sp,
                            color = if (selected) Pal.accentStrong else if (value.isEmpty() || supported) Pal.textSoft else Pal.muted
                        )
                    }
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    "Ki = nincs gondolkodás (a lehető leggyorsabb válasz). Alacsony / Közepes / Magas = egyre hosszabb gondolatmenet. A részletes gondolatmenet a válasz fölött, összecsukható „Gondolatmenet” blokkban jelenik meg, ha a szolgáltató adja.",
                    fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp
                )
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Bezárás") } }
    )
}

/**
 * Összecsukható gondolatmenet blokk (a válasz fölött). Nyitva: a gondolatmenet szövege;
 * zárva: csak a „Gondolatmenet” felirat. A streamelés alatt automatikusan nyitva van.
 */
@Composable
fun ReasoningBlock(text: String, live: Boolean = false, modifier: Modifier = Modifier) {
    if (text.isBlank()) return
    var open by remember(live) { mutableStateOf(live) }
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier.clip(RoundedCornerShape(8.dp)).clickable { open = !open }.padding(vertical = 3.dp, horizontal = 2.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(if (open) "▾" else "▸", fontSize = 12.sp, color = Pal.muted)
            Spacer(Modifier.width(5.dp))
            Text(
                if (live) "Gondolkodom…" else "Gondolatmenet",
                fontSize = 12.sp, color = Pal.muted, fontWeight = FontWeight.Medium
            )
        }
        if (open) {
            Surface(color = Pal.surface2, shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth().padding(top = 2.dp)) {
                Text(
                    text.trim(), fontSize = 12.5.sp, color = Pal.muted, lineHeight = 18.sp,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)
                )
            }
        }
    }
}
