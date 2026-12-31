package hu.treeai.android.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.GroupChatInfo
import hu.treeai.android.model.GroupMember
import hu.treeai.android.sync.GroupChat
import hu.treeai.android.sync.GroupHub
import hu.treeai.android.sync.GroupRooms
import kotlinx.coroutines.launch

/* ------------------------------ 1.0.10: csoportos chat felület ------------------------------ */

/** Szöveg megosztása a rendszer megosztó lapjával (meghívókód, link). */
fun shareText(ctx: Context, text: String, title: String = "Megosztás") {
    runCatching {
        val i = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, text) }
        ctx.startActivity(Intent.createChooser(i, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }.onFailure { toast(ctx, "Nem sikerült megosztani.") }
}

/** A meghívó szövege (a meghívókód másolható és megosztható). */
fun groupInviteText(name: String, code: String): String =
    "Csatlakozz a(z) „${name.ifBlank { "TreeAI" }}” TreeAI-csoporthoz! Meghívókód: ${GroupChat.displayCode(code)} – a TreeAI appban: ☰ → Csoportok → Csatlakozás kóddal."

private fun lastPreview(c: Conversation): String {
    val m = c.messages.lastOrNull { it.role == "user" || it.role == "assistant" } ?: return "Még nincs üzenet"
    val who = m.senderName.ifBlank { if (m.role == "assistant") "TreeAI" else "Valaki" }
    return "$who: ${m.content.replace(Regex("\\s+"), " ").trim()}"
}

@Composable
private fun CodeBox(code: String, size: Int = 26) {
    Surface(color = Pal.accentSoft, shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, Pal.accent.copy(alpha = 0.35f)), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Meghívókód", fontSize = 11.5.sp, color = Pal.accentStrong, fontWeight = FontWeight.Medium)
            Text(
                GroupChat.displayCode(code), fontSize = size.sp, fontWeight = FontWeight.Bold, color = Pal.accentStrong,
                fontFamily = FontFamily.Monospace, letterSpacing = 1.5.sp, maxLines = 1
            )
        }
    }
}

@Composable
fun GroupPanel() {
    var createOpen by remember { mutableStateOf(false) }
    var joinOpen by remember { mutableStateOf(false) }
    val groups = Db.chats.filter { it.kind == "group" }.sortedByDescending { it.updatedAt }
    PanelScaffold("Csoportok", trailing = { IconBtn(Icons.Rounded.Add, "Új csoport", { createOpen = true }) }) {
        Text(
            "Titkosított csoportos chat: ugyanaz a csoport működik a laptopos és az androidos appban, a meghívókóddal bárki csatlakozhat. Az AI akkor válaszol, ha megszólítod (@Bit, @Byte vagy @ai).",
            fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton("Új csoport", { createOpen = true })
            PillButton("Csatlakozás kóddal", { joinOpen = true })
        }
        if (groups.isEmpty()) {
            EmptyState("👥", "Még nincs csoport", "Hozz létre egy csoportot, oszd meg a meghívókódot, vagy csatlakozz egy kóddal.")
        }
        groups.forEach { c ->
            val g = c.group ?: GroupChatInfo()
            RowCard(onClick = { UiState.openChat(c.id) }) {
                Box(Modifier.size(40.dp).clip(CircleShape).background(Pal.accentSoft), contentAlignment = Alignment.Center) { Text("👥", fontSize = 19.sp) }
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(c.title.ifBlank { g.name.ifBlank { "Csoport" } }, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        Spacer(Modifier.width(6.dp))
                        when {
                            g.removed -> Tag("Eltávolítva", color = Pal.surface2, textColor = Pal.muted)
                            g.left -> Tag("Kilépve", color = Pal.surface2, textColor = Pal.muted)
                            else -> Tag("Csoport")
                        }
                    }
                    Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("${g.members.size} tag", fontSize = 11.5.sp, color = Pal.muted)
                        Text(" · ", fontSize = 11.5.sp, color = Pal.muted)
                        Text(GroupChat.displayCode(g.code), fontSize = 11.5.sp, color = Pal.accentStrong, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium)
                    }
                    Text(lastPreview(c), fontSize = 12.sp, color = Pal.textSoft, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                    Text(fmtRelative(c.updatedAt), fontSize = 11.sp, color = Pal.muted)
                }
            }
        }
    }
    if (createOpen) GroupCreateDialog(onDismiss = { createOpen = false })
    if (joinOpen) GroupJoinDialog(onDismiss = { joinOpen = false })
}

/** Új csoport létrehozása: név + a saját név; utána a meghívókódot a chat és a csoport adatai mutatják. */
@Composable
fun GroupCreateDialog(onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var myName by remember { mutableStateOf(Kv.get("groupMyName", "").ifBlank { "Tulajdonos" }) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = Pal.surface,
        title = { Text("Új csoport", color = Pal.text, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("A csoport neve és a te neved, ahogy a többiek látják. Létrehozás után meghívókódot kapsz, amivel a többiek csatlakozhatnak.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
                Spacer(Modifier.height(10.dp))
                Field("Csoport neve", name, { name = it; error = "" }, placeholder = "pl. Család, Kerti projekt")
                Spacer(Modifier.height(8.dp))
                Field("A te neved", myName, { myName = it; error = "" }, placeholder = "pl. Noel")
                if (error.isNotBlank()) {
                    Spacer(Modifier.height(8.dp))
                    Text(error, fontSize = 12.5.sp, color = Pal.danger)
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy && name.isNotBlank() && myName.isNotBlank(),
                onClick = {
                    busy = true; error = ""
                    scope.launch {
                        val res = runCatching { GroupHub.create(name.trim(), myName.trim(), UiState.agentId) }
                        busy = false
                        res.onSuccess { c ->
                            Kv.put("groupMyName", myName.trim())
                            onDismiss()
                            UiState.openChat(c.id)
                            toast(ctx, "Csoport létrehozva – oszd meg a meghívókódot: ${GroupChat.displayCode(c.groupCode)}")
                        }.onFailure { error = GroupRooms.errorText(it) }
                    }
                }
            ) { Text(if (busy) "Létrehozás…" else "Létrehozás", color = if (busy) Pal.muted else Pal.accent, fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = { TextButton(onClick = { if (!busy) onDismiss() }) { Text("Mégse", color = Pal.textSoft) } }
    )
}

/** Csatlakozás meghívókóddal (a kötőjel és a kis-nagybetű nem számít). */
@Composable
fun GroupJoinDialog(onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf("") }
    var myName by remember { mutableStateOf(Kv.get("groupMyName", "").ifBlank { "" }) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val clean = GroupChat.normalizeCode(code)
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = Pal.surface,
        title = { Text("Csatlakozás kóddal", color = Pal.text, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("Írd be a meghívókódot (10 karakter, pl. ABCDE-FGHJK) és a neved. A kötőjel és a kis-nagybetű nem számít.", fontSize = 12.sp, color = Pal.muted, lineHeight = 17.sp)
                Spacer(Modifier.height(10.dp))
                Field("Meghívókód", code, { code = it.uppercase(); error = "" }, placeholder = "ABCDE-FGHJK")
                Spacer(Modifier.height(4.dp))
                Text(
                    if (clean.isEmpty()) " " else "${clean.length} / ${GroupChat.CODE_LEN} karakter" + if (clean.length == GroupChat.CODE_LEN) " · ${GroupChat.displayCode(clean)}" else "",
                    fontSize = 11.5.sp, color = if (clean.length == GroupChat.CODE_LEN) Pal.accentStrong else Pal.muted
                )
                Spacer(Modifier.height(4.dp))
                Field("A te neved", myName, { myName = it; error = "" }, placeholder = "pl. Anna")
                if (error.isNotBlank()) {
                    Spacer(Modifier.height(8.dp))
                    Text(error, fontSize = 12.5.sp, color = Pal.danger)
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy && clean.length == GroupChat.CODE_LEN && myName.isNotBlank(),
                onClick = {
                    busy = true; error = ""
                    scope.launch {
                        val res = runCatching { GroupHub.join(clean, myName.trim(), UiState.agentId) }
                        busy = false
                        res.onSuccess { c ->
                            Kv.put("groupMyName", myName.trim())
                            onDismiss()
                            UiState.openChat(c.id)
                            toast(ctx, "Csatlakoztál: ${c.title}")
                        }.onFailure { error = GroupRooms.errorText(it) }
                    }
                }
            ) { Text(if (busy) "Csatlakozás…" else "Csatlakozás", color = if (busy) Pal.muted else Pal.accent, fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = { TextButton(onClick = { if (!busy) onDismiss() }) { Text("Mégse", color = Pal.textSoft) } }
    )
}

/** A csoport adatai: meghívókód (másolás/megosztás), tagok, új kód, eltávolítás, kilépés, frissítés. */
@Composable
fun GroupInfoDialog(chat: Conversation, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val live = Db.chat(chat.id) ?: chat
    val g = live.group ?: return
    var confirmLeave by remember { mutableStateOf(false) }
    var confirmRotate by remember { mutableStateOf(false) }
    var removeTarget by remember { mutableStateOf<GroupMember?>(null) }
    val codeText = GroupChat.displayCode(g.code)
    val name = g.name.ifBlank { live.title.ifBlank { "Csoport" } }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Pal.surface,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("👥", fontSize = 20.sp)
                Spacer(Modifier.width(8.dp))
                Text(name, color = Pal.text, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (g.owner) { Spacer(Modifier.width(6.dp)); Tag("Tulajdonos") }
            }
        },
        text = {
            Column(Modifier.heightIn(max = 470.dp).verticalScroll(rememberScrollState())) {
                CodeBox(g.code)
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton("Kód másolása", { copyText(ctx, "Meghívókód", codeText) })
                    PillButton("Megosztás", { shareText(ctx, groupInviteText(name, g.code), "Meghívókód megosztása") })
                }
                Spacer(Modifier.height(6.dp))
                Text("A kóddal mások is csatlakozhatnak: ☰ → Csoportok → Csatlakozás kóddal. A kód nyitja a titkosított beszélgetést, ezért csak a csoport tagjainak add.", fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp)
                Spacer(Modifier.height(10.dp))
                when {
                    g.removed -> Surface(color = Pal.danger.copy(alpha = 0.10f), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                        Text("Eltávolítottak a csoportból. A beszélgetés helyben megmarad, de új üzeneteket nem kapsz, és nem is írhatsz. Újra csatlakozni a csoport aktuális meghívókódjával lehet.", fontSize = 12.5.sp, color = Pal.danger, lineHeight = 17.sp, modifier = Modifier.padding(10.dp))
                    }
                    g.left -> Surface(color = Pal.surface2, shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                        Text("Kiléptél a csoportból. A beszélgetés helyben megmarad. Visszatérni a csoport aktuális meghívókódjával lehet.", fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp, modifier = Modifier.padding(10.dp))
                    }
                    g.error.isNotBlank() -> Text(g.error, fontSize = 12.5.sp, color = Pal.danger)
                }
                if (!g.left && !g.removed) {
                    SubHeader("Tagok (${g.members.size})")
                    g.members.forEach { m ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(28.dp).clip(CircleShape).background(if (m.role == "owner") Pal.accentSoft else Pal.surface2), contentAlignment = Alignment.Center) {
                                Text(m.name.take(1).uppercase(), fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = if (m.role == "owner") Pal.accentStrong else Pal.textSoft)
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(m.name + if (m.id == g.memberId) " (te)" else "", fontSize = 13.5.sp, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                            if (m.role == "owner") { Spacer(Modifier.width(6.dp)); Tag("Tulajdonos") }
                            Spacer(Modifier.weight(1f))
                            if (g.owner && m.id != g.memberId) {
                                IconBtn(Icons.Rounded.DeleteOutline, "Tag eltávolítása", { removeTarget = m }, tint = Pal.danger, size = 32.dp)
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PillButton("Frissítés most", {
                            GroupHub.refresh(scope, live.id) { err ->
                                toast(ctx, err ?: "Frissítve: ${fmtRelative(System.currentTimeMillis())}")
                            }
                        })
                        if (g.owner) PillButton("Új meghívókód", { confirmRotate = true })
                    }
                    if (g.lastSyncAt > 0) Text("Utolsó szinkron: ${fmtRelative(g.lastSyncAt)}", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 6.dp))
                    Spacer(Modifier.height(4.dp))
                    TextButton(onClick = { confirmLeave = true }) { Text("Kilépés a csoportból", color = Pal.danger, fontWeight = FontWeight.Medium) }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Bezárás", color = Pal.accent, fontWeight = FontWeight.SemiBold) } }
    )
    if (confirmLeave) ConfirmDialog(
        title = "Kilépés a csoportból",
        text = "Biztosan kilépsz a(z) „$name” csoportból? A csoport eltűnik a beszélgetéslistából, a beszélgetés helyben megmarad.",
        confirmLabel = "Kilépés",
        onConfirm = { GroupHub.leave(scope, live.id) { err -> toast(ctx, err ?: "Kiléptél a csoportból.") } },
        onDismiss = { confirmLeave = false }
    )
    if (confirmRotate) ConfirmDialog(
        title = "Új meghívókód",
        text = "Új kód és új titkosítási kulcs készül. A mostani kóddal már nem lehet belépni, a tagok appja automatikusan átáll az új kódra, a legutóbbi üzenetek átkerülnek. A régi kódot megosztottad valakivel? Ezzel visszavonod.",
        confirmLabel = "Új kód",
        onConfirm = {
            GroupHub.rotate(scope, live.id) { err ->
                val nc = Db.chat(live.id)?.group?.code.orEmpty()
                toast(ctx, err ?: "Új meghívókód: ${GroupChat.displayCode(nc)}")
            }
        },
        onDismiss = { confirmRotate = false }
    )
    val target = removeTarget
    if (target != null) ConfirmDialog(
        title = "Tag eltávolítása",
        text = "Biztosan eltávolítod ${target.name} tagot a csoportból? Utána nem kapja meg az új üzeneteket, és nem tud írni a csoportba (a kódújítással a régi kódja is érvénytelenné válik).",
        confirmLabel = "Eltávolítás",
        onConfirm = {
            GroupHub.removeMember(scope, live.id, target.id) { err ->
                toast(ctx, err ?: "${target.name} eltávolítva")
            }
        },
        onDismiss = { removeTarget = null }
    )
}

/** Üres csoport nézete a chatben: meghívókód, másolás/megosztás, tippek. */
@Composable
fun GroupWelcome(chat: Conversation) {
    val ctx = LocalContext.current
    val g = chat.group ?: return
    val codeText = GroupChat.displayCode(g.code)
    val name = g.name.ifBlank { chat.title.ifBlank { "Csoport" } }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(14.dp))
        Box(Modifier.size(76.dp).clip(CircleShape).background(Pal.accentSoft), contentAlignment = Alignment.Center) { Text("👥", fontSize = 34.sp) }
        Spacer(Modifier.height(12.dp))
        Text(name, fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
        Text("Csoportos chat · ${g.members.size} tag", fontSize = 13.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 4.dp))
        Spacer(Modifier.height(16.dp))
        SectionCard(color = Pal.accentSoft) {
            Text("Hívd meg a tagokat ezzel a kóddal", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Pal.accentStrong)
            Spacer(Modifier.height(8.dp))
            CodeBox(g.code, 24)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                PrimaryButton("Kód másolása", { copyText(ctx, "Meghívókód", codeText) })
                PillButton("Megosztás", { shareText(ctx, groupInviteText(name, g.code), "Meghívókód megosztása") })
            }
            Text("A kóddal mások is csatlakozhatnak: ☰ → Csoportok → Csatlakozás kóddal. Ugyanez a csoport a laptopos appban is működik.", fontSize = 11.5.sp, color = Pal.textSoft, lineHeight = 16.sp, modifier = Modifier.padding(top = 8.dp))
        }
        Spacer(Modifier.height(14.dp))
        Text("Próbáld ki", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.padding(bottom = 8.dp))
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(
                "Szia csoport! 👋",
                "@Bit Szia! Mit tudsz segíteni ebben a csoportban?",
                "@Byte Foglald össze, miről szólt eddig a beszélgetés."
            ).forEach { idea ->
                Surface(
                    shape = RoundedCornerShape(14.dp), color = Pal.surface, border = BorderStroke(1.dp, Pal.border),
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { UiState.composer = idea }
                ) {
                    Text(idea, fontSize = 14.sp, color = Pal.textSoft, modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp))
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        Text(
            "Az AI akkor válaszol, ha megszólítod: @Bit, @Byte vagy @ai (a /ai is jó) – és mindig az az app válaszol, amelyik a megszólító üzenetet küldte. A többiek üzenetei valós időben jelennek meg (a nyitott csoport 3, a háttérben lévő 20 másodpercenként frissül).",
            fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp
        )
        if (g.removed || g.left) {
            Spacer(Modifier.height(10.dp))
            Text(
                if (g.removed) "Eltávolítottak a csoportból – a beszélgetés helyben megmarad, de nem tudsz írni." else "Kiléptél a csoportból – a beszélgetés helyben megmarad.",
                fontSize = 12.5.sp, color = Pal.danger
            )
        }
    }
}
