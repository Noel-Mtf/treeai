package hu.treeai.android.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.agent.Team
import hu.treeai.android.data.Db
import hu.treeai.android.model.TeamTask

/* ----------------------------- csapat (közös tábla) ------------------------- */
@Composable
fun TeamPanel() {
    val ctx = LocalContext.current
    var creating by remember { mutableStateOf(false) }
    var assignFor by remember { mutableStateOf<TeamTask?>(null) }
    val stats = Team.stats()
    val bytes = Team.bytes()
    PanelScaffold("Csapat", trailing = {
        IconBtn(Icons.Rounded.Add, "Új feladat", { creating = true })
    }) {
        Text("A közös tábla a TreeBit és a TreeByte munkalistája: ide írhatsz feladatot, a TreeBit is tehet rá, és a TreeByte-ok elvégzik. A kész feladat eredménye a saját beszélgetésükben is megjelenik. A „Futtasd mind” egyszerre három feladatot indít.", fontSize = 13.sp, color = Pal.muted, lineHeight = 18.sp)
        SectionCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("${stats.todo} nyitott · ${stats.doing} folyamatban · ${stats.done} kész · ${stats.error} hiba", fontSize = 13.sp, color = Pal.text, fontWeight = FontWeight.Medium)
                    Text("Összesen ${stats.total} feladat", fontSize = 11.5.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                }
            }
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                PillButton("Futtasd mind", {
                    val n = Team.runBoard()
                    toast(ctx, if (n > 0) "$n feladat elindítva" else "Nincs futtatható feladat")
                }, enabled = stats.todo > 0 || stats.error > 0)
                PillButton("Kész törlése", {
                    val n = Team.clearDone()
                    toast(ctx, if (n > 0) "$n kész feladat törölve" else "Nincs kész feladat")
                }, enabled = stats.done > 0)
            }
        }
        if (Db.team.isEmpty()) EmptyState("🤝", "Üres a tábla", "Pl. „Nézd át a munkaterületem fájljait, és készíts összefoglalót” – a TreeBit vagy te is feltehetsz feladatot.")
        Db.team.sortedByDescending { it.createdAt }.forEach { t ->
            val a = Team.byteById(t.assignee)
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(t.title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Pal.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("${a?.emoji ?: "🤖"} ${Team.assigneeName(t)} · ${Team.statusLabel(t.status)}", fontSize = 12.sp, color = Pal.muted, modifier = Modifier.padding(top = 2.dp))
                    }
                    Tag(Team.statusLabel(t.status), color = if (t.status == "done") Pal.accentSoft else Pal.surface2, textColor = when (t.status) {
                        "done" -> Pal.accentStrong; "error" -> Pal.danger; "doing" -> Pal.amber; else -> Pal.textSoft
                    })
                }
                if (t.brief.isNotBlank()) Text(t.brief, fontSize = 13.sp, color = Pal.textSoft, lineHeight = 18.sp, modifier = Modifier.padding(top = 4.dp))
                if (t.result.isNotBlank()) Text("Eredmény: ${t.result.take(240)}", fontSize = 12.sp, color = Pal.muted, lineHeight = 16.sp, modifier = Modifier.padding(top = 4.dp))
                if (t.error.isNotBlank()) Text("Hiba: ${t.error.take(200)}", fontSize = 12.sp, color = Pal.danger, modifier = Modifier.padding(top = 4.dp))
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                    PillButton("Kiosztás", { assignFor = t }, enabled = bytes.isNotEmpty())
                    PillButton("Futtatás", {
                        val r = Team.runTask(t.id)
                        toast(ctx, if (r != null) "Elindítva: ${r.title}" else "Ez a feladat nem futtatható")
                    }, enabled = t.status != "doing" && t.status != "done")
                    IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { Team.removeTask(t.id) }, tint = Pal.muted, size = 34.dp)
                }
            }
        }
    }

    if (creating) {
        var title by remember { mutableStateOf("") }
        var brief by remember { mutableStateOf("") }
        var assignee by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { creating = false }, containerColor = Pal.surface,
            title = { Text("Új csapatfeladat", fontWeight = FontWeight.SemiBold, color = Pal.text) },
            text = {
                Column {
                    Field("Feladat címe", title, { title = it }, placeholder = "pl. Heti összefoglaló a munkaterületről")
                    Spacer(Modifier.height(8.dp))
                    MultiField("Részletek (opcionális)", brief, { brief = it }, minLines = 3, placeholder = "Mit nézzen át, mit készítsen?")
                    Spacer(Modifier.height(8.dp))
                    Text("Kiosztás", fontSize = 12.5.sp, color = Pal.muted)
                    Spacer(Modifier.height(4.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        PillButton("Automatikus", { assignee = "" }, selected = assignee.isBlank())
                        bytes.forEach { b -> PillButton("${b.emoji} ${b.name}", { assignee = b.id }, selected = assignee == b.id) }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (title.isBlank() && brief.isBlank()) { toast(ctx, "Írd be a feladatot."); return@TextButton }
                    val t = Team.addTask(title.trim().ifBlank { brief.trim().take(60) }, brief.trim(), assignee)
                    if (t == null) { toast(ctx, "Nem sikerült felvenni a feladatot."); return@TextButton }
                    creating = false
                    toast(ctx, "Feladat felvéve a táblára")
                }) { Text("Felvétel", color = Pal.accent, fontWeight = FontWeight.SemiBold) }
            },
            dismissButton = { TextButton(onClick = { creating = false }) { Text("Mégse", color = Pal.muted) } }
        )
    }

    assignFor?.let { t ->
        AlertDialog(
            onDismissRequest = { assignFor = null }, containerColor = Pal.surface,
            title = { Text("Kiosztás – ${t.title.take(40)}", fontWeight = FontWeight.SemiBold, color = Pal.text) },
            text = {
                Column {
                    Text("Melyik TreeByte végezze el?", fontSize = 12.5.sp, color = Pal.muted)
                    Spacer(Modifier.height(6.dp))
                    bytes.forEach { b ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("${b.emoji} ${b.name}", fontSize = 14.sp, color = Pal.text, modifier = Modifier.weight(1f))
                            PillButton("Kiosztás", {
                                val msg = Team.assignTask(t.id, b.id)
                                assignFor = null
                                toast(ctx, msg.ifBlank { "Kiosztva: ${b.name}" })
                            }, selected = t.assignee == b.id)
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { assignFor = null }) { Text("Mégse", color = Pal.muted) } }
        )
    }
}
