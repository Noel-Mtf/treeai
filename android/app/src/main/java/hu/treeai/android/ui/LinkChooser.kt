package hu.treeai.android.ui
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.AppHost
import hu.treeai.android.data.BrowserRules
import hu.treeai.android.data.BrowserStore
/**
 * TreeAI 1.0.18 – linkkattintás az appban (a laptopos 0.4.9 párja).
 *
 * A chatben, a keresőtalálat-kártyán vagy bárhol az appban egy linkre koppintva:
 *  - a `treeai://` címek a beépített böngésző saját oldalára visznek,
 *  - webcímnél a Beállítások → Böngésző „Külső linkek megnyitása” szerint döntünk
 *    (Kérdezzen / Beépített böngésző / Külső böngésző),
 *  - „Kérdezzen” esetén ez a felugró választó jelenik meg, egy „Mindig így nyissam meg”
 *    jelölővel (ami a böngésző beállításába mentődik, és szinkronizál a laptopra is).
 */
object LinkChooser {
    /** Az éppen felugró választóra váró cím (null = nincs). */
    var pending by mutableStateOf<String?>(null)
    /** A link megnyitása a beállítás szerint; `forceAsk` = mindig kérdezzen. */
    fun open(url: String, forceAsk: Boolean = false) {
        val u = url.trim()
        if (u.isBlank()) return
        if (BrowserRules.isInternal(u)) { openInternal(u); return }
        if (!BrowserRules.isWebUrl(u)) { openExternal(u); return }
        val mode = if (forceAsk) "ask" else BrowserStore.data.settings.linkOpen
        when (mode) {
            "internal" -> openInternal(u)
            "external" -> openExternal(u)
            else -> pending = u
        }
    }
    /** A beépített böngésző megnyitása a megadott címen. */
    fun openInternal(url: String) {
        UiState.browserUrl = url
        UiState.openPanel("browser", url)
    }
    /** A rendszer böngészője (vagy az adott sémát kezelő app: mailto, tel, sms…). */
    fun openExternal(url: String) {
        val ctx = AppHost.ctx()
        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { toast(ctx, "Nem sikerült megnyitni: $url") }
    }
    /** A választó bezárása. */
    fun dismiss() { pending = null }
}
/** A felugró link-választó. Az app gyökér-felületén (és a Quick Chatben, az asszisztensben) kell egyszer szerepelnie. */
@Composable
fun LinkChooserHost() {
    val url = LinkChooser.pending ?: return
    var rememberChoice by remember(url) { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { LinkChooser.dismiss() },
        containerColor = Pal.surface,
        title = { Text("Hova nyissuk a linket?", color = Pal.text, fontWeight = FontWeight.SemiBold) },
        text = {
            Column {
                Text(url, fontSize = 12.5.sp, color = Pal.muted, maxLines = 3, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(10.dp))
                Row(Modifier.clickable { rememberChoice = !rememberChoice }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = rememberChoice, onCheckedChange = { rememberChoice = it })
                    Spacer(Modifier.width(4.dp))
                    Text("Mindig így nyissam meg", fontSize = 13.sp, color = Pal.textSoft)
                }
                Text("Ez a böngésző beállításaiba kerül (később a Böngésző → Beállítások oldalon módosítható).", fontSize = 11.5.sp, color = Pal.muted, lineHeight = 15.sp, modifier = Modifier.padding(start = 4.dp))
            }
        },
        confirmButton = {
            TextButton(onClick = {
                if (rememberChoice) BrowserStore.updateSettings { it.copy(linkOpen = "internal") }
                LinkChooser.dismiss()
                LinkChooser.openInternal(url)
            }) { Text("Beépített böngésző", color = Pal.accent, fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = {
            Row {
                TextButton(onClick = {
                    if (rememberChoice) BrowserStore.updateSettings { it.copy(linkOpen = "external") }
                    LinkChooser.dismiss()
                    LinkChooser.openExternal(url)
                }) { Text("Külső böngésző", color = Pal.textSoft) }
                TextButton(onClick = { LinkChooser.dismiss() }) { Text("Mégse", color = Pal.muted) }
            }
        }
    )
}
