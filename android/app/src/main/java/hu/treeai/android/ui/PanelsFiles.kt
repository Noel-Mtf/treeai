package hu.treeai.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.FileProjects
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.fileio.Preview
import hu.treeai.android.fileio.TreeNode
import hu.treeai.android.model.WorkspaceFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * TreeAI Android – Fájlok panel (1.0.8): igazi mappafa, több projekt, kereső, típus szerinti megnyitás.
 *
 * Projektek: a mindenkori ügynök munkaterülete, valamint a telefonról hozzáadott mappák
 * („＋ Projekt”, Storage Access Framework). Egy fájlra koppintva a típusának megfelelő nézet nyílik:
 *  - szöveg/kód (txt, md, json, html, css, kt, js, …) → Szövegszerkesztő (File panel),
 *  - kép, PDF, Word/dokumentum, táblázat, bemutató, hang, videó, csomag → a saját nézete a
 *    fájlmegnyitóban (képnéző, PDF nézet, dokumentum, táblázat, diák, lejátszó, csomag),
 *  - ismeretlen/bináris → egyértelmű üzenet.
 * A HTML/Markdown/SVG fájlok a nézetükben beépített WebView előnézetet is kapnak.
 */
@Composable
fun FilesPanel() {
    val ctx = LocalContext.current
    val agent = Db.agent(UiState.agentId) ?: Db.bit()
    val scope = rememberCoroutineScope()
    var refresh by remember { mutableStateOf(0) }
    var del by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    var selProj by remember { mutableStateOf("workspace") }
    val expanded = remember { mutableStateMapOf<String, Boolean>() }

    FileProjects.ensureLoaded()
    val projectsRev = FileProjects.rev
    val projects = FileProjects.list.toList()
    if (selProj != "workspace" && projects.none { it.id == selProj }) selProj = "workspace"

    val wsFiles = remember(refresh, agent.id, Db.chats.size) { Db.listWorkspace(agent.id) }
    var projTree by remember(selProj) { mutableStateOf<List<TreeNode>?>(null) }
    var projErr by remember(selProj) { mutableStateOf("") }
    var projLoading by remember(selProj) { mutableStateOf(false) }

    LaunchedEffect(selProj, projectsRev, refresh) {
        if (selProj == "workspace") { projTree = null; projErr = ""; return@LaunchedEffect }
        val p = FileProjects.find(selProj) ?: return@LaunchedEffect
        projLoading = true
        val res = withContext(Dispatchers.IO) { runCatching { FileProjects.tree(ctx, p) } }
        projLoading = false
        res.onSuccess { projTree = it }.onFailure { projErr = it.message ?: "A projekt nem olvasható."; projTree = emptyList() }
    }

    val wsTree = remember(refresh, agent.id, Db.chats.size) { FileProjects.workspaceTree(wsFiles.map { it.rel to it.size }) }
    val roots: List<TreeNode> = if (selProj == "workspace") wsTree else (projTree ?: emptyList())
    val projKey = selProj

    // A látható sorok: kibontott mappák, illetve keresésnél lapos találati lista.
    val rows = ArrayList<Pair<TreeNode, Int>>()
    fun flatten(nodes: List<TreeNode>, depth: Int) {
        for (n in nodes) {
            val key = "$projKey|${n.path}"
            if (query.isNotBlank()) {
                if (n.dir) flatten(n.children, depth)
                else if (n.name.contains(query.trim(), true) || n.path.contains(query.trim(), true)) rows.add(n to 0)
            } else {
                rows.add(n to depth)
                if (n.dir && expanded[key] == true) flatten(n.children, depth + 1)
            }
        }
    }
    flatten(roots, 0)

    fun openWorkspaceFile(f: WorkspaceFile) {
        val file = Db.resolveInWorkspace(agent.id, f.rel) ?: run { toast(ctx, "A fájl nem érhető el: ${f.rel}"); return }
        val kind = Db.fileKind(f.rel)
        when (kind) {
            "text" -> { UiState.editorRel = f.rel; UiState.openPanel("editor", f.rel) }
            "image", "media", "archive", "spreadsheet", "presentation", "document" -> {
                val doc = OpenedFiles.openWorkspace(ctx, agent.id, f.rel, file)
                if (doc == null) toast(ctx, "A fájl megnyitása nem sikerült: ${f.rel}")
            }
            else -> {
                // Ismeretlen/bináris: egyértelmű üzenet a fájlmegnyitóban (ott a nézet is magyarázatot ad).
                if (FileOpenSupport.kind(f.rel) == FileOpenSupport.Kind.OTHER) {
                    val doc = OpenedFiles.openWorkspace(ctx, agent.id, f.rel, file)
                    if (doc == null) toast(ctx, FileOpenSupport.unsupportedHint(f.rel))
                } else {
                    val doc = OpenedFiles.openWorkspace(ctx, agent.id, f.rel, file)
                    if (doc == null) toast(ctx, FileOpenSupport.unsupportedHint(f.rel))
                }
            }
        }
    }

    PanelScaffold("Fájlok · ${agent.emoji} ${agent.name}", trailing = {
        IconBtn(Icons.Rounded.Add, "Fájl importálása", {
            Picker.onPicked = { _, file ->
                scope.launch {
                    val ok = withContext(Dispatchers.IO) {
                        runCatching {
                            val dir = Db.workspaceDir(agent.id)
                            var dest = File(dir, file.name)
                            var i = 2
                            while (dest.exists()) { dest = File(dir, "${file.nameWithoutExtension} ($i).${file.name.substringAfterLast('.', "")}"); i++ }
                            file.copyTo(dest, overwrite = true)
                        }.isSuccess
                    }
                    toast(ctx, if (ok) "Fájl a munkaterületre mentve" else "Nem sikerült a mentés")
                    refresh++
                }
            }
            AppHost.pickFile?.invoke("files") ?: toast(ctx, "A fájlválasztó most nem érhető el.")
        })
    }) {
        Text("Válassz projektet (a munkaterület vagy egy telefonról hozzáadott mappa), nyiss mappákat, és koppints egy fájlra: típusa szerinti nézetben nyílik meg (szöveg → szerkesztő, kép → képnéző, PDF → PDF nézet, tömörített csomag → csomag nézet, …).", fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton("Fájl megnyitása a TreeAI-val", { AppHost.pickFile?.invoke("open") ?: toast(ctx, "A fájlválasztó most nem érhető el.") })
            PillButton("Megnyitott fájlok", { UiState.openPanel("opened") })
        }

        // Projektsáv: munkaterület + hozzáadott mappák + új projekt.
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PillButton("🗂 ${agent.name} munkaterülete", { selProj = "workspace"; query = "" }, selected = selProj == "workspace")
            projects.forEach { p ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    PillButton("📁 ${p.name}", { selProj = p.id; query = "" }, selected = selProj == p.id)
                    if (selProj == p.id) IconBtn(Icons.Rounded.DeleteOutline, "Projekt eltávolítása", {
                        FileProjects.remove(p)
                        selProj = "workspace"
                        toast(ctx, "A projekt eltávolítva a listából (a mappa érintetlen).")
                    }, tint = Pal.muted, size = 32.dp)
                }
            }
            PillButton("＋ Projekt", {
                AppHost.pickFolder?.invoke("filesproj") ?: toast(ctx, "A mappaválasztó most nem érhető el.")
            })
        }

        // Kereső
        OutlinedTextField(
            value = query, onValueChange = { query = it },
            placeholder = { Text("Keresés a fájlok között…", color = Pal.muted.copy(alpha = 0.7f), fontSize = 13.5.sp) },
            singleLine = true,
            textStyle = TextStyle(fontSize = 13.5.sp, color = Pal.text),
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pal.accent, unfocusedBorderColor = Pal.border, focusedContainerColor = Pal.surface, unfocusedContainerColor = Pal.surface, cursorColor = Pal.accent),
            shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()
        )

        if (selProj != "workspace" && projLoading) Text("A projekt betöltése…", fontSize = 13.sp, color = Pal.muted)
        if (projErr.isNotBlank()) Text(projErr, fontSize = 13.sp, color = Pal.danger)
        if (rows.isEmpty() && !projLoading) {
            if (query.isNotBlank()) EmptyState("🔎", "Nincs találat", "Próbálj más nevet vagy részletet.")
            else if (selProj == "workspace") EmptyState("📁", "A munkaterület üres", "Kérd meg az ügynököt, hogy készítsen fájlt, vagy importálj egyet a jobb felső + gombbal.")
            else EmptyState("📁", "A projekt üres", "Ebben a mappában nincsenek megjeleníthető fájlok.")
        }

        // Mappafa sorok
        Column(Modifier.fillMaxWidth().background(Pal.surface, RoundedCornerShape(14.dp)).padding(vertical = 4.dp)) {
            rows.forEach { (n, depth) ->
                val key = "$projKey|${n.path}"
                val open = expanded[key] == true
                Row(
                    Modifier.fillMaxWidth().clickable {
                        if (n.dir) expanded[key] = !open
                        else if (n.file != null) {
                            val wf = wsFiles.firstOrNull { it.rel == n.path }
                            if (wf != null) openWorkspaceFile(wf) else {
                                val doc = OpenedFiles.openWorkspace(ctx, agent.id, n.path, n.file)
                                if (doc == null) toast(ctx, "A fájl megnyitása nem sikerült: ${n.path}")
                            }
                        } else if (n.uri != null) {
                            val doc = OpenedFiles.openUri(ctx, android.net.Uri.parse(n.uri), "project")
                            if (doc == null) toast(ctx, "A fájl megnyitása nem sikerült: ${n.name}")
                        }
                    }.padding(start = (10 + depth * 16).dp, end = 8.dp, top = 7.dp, bottom = 7.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (n.dir) {
                        Text(if (open) "▾" else "▸", fontSize = 13.sp, color = Pal.muted, modifier = Modifier.width(16.dp))
                        Text(if (open) "📂" else "📁", fontSize = 16.sp)
                    } else {
                        Spacer(Modifier.width(16.dp))
                        Text(FileProjects.fileEmoji(n.name), fontSize = 16.sp)
                    }
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f)) {
                        Text(n.name, fontSize = 14.sp, fontWeight = if (n.dir) FontWeight.Medium else FontWeight.Normal, color = Pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val sub = when {
                            n.dir -> {
                                val cnt = n.children.count { !it.dir }
                                "${cnt} fájl" + (if (n.children.any { it.dir }) " · ${n.children.count { it.dir }} mappa" else "") + (if (query.isNotBlank()) " · ${n.path}" else "")
                            }
                            else -> {
                                val ext = FileOpenSupport.extension(n.name).uppercase().ifBlank { "FÁJL" }
                                "$ext · ${fmtBytes(n.size)}" + (if (Preview.isPreviewable(n.name)) " · előnézet" else "") + (if (query.isNotBlank()) " · ${n.path}" else "")
                            }
                        }
                        Text(sub, fontSize = 11.sp, color = Pal.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (!n.dir && n.file != null) IconBtn(Icons.Rounded.DeleteOutline, "Törlés", { del = n.path }, tint = Pal.muted, size = 30.dp)
                }
            }
        }
    }

    del?.let { rel ->
        ConfirmDialog("Fájl törlése", "Törlöd a(z) „$rel” fájlt a munkaterületről?", onConfirm = {
            Db.resolveInWorkspace(agent.id, rel)?.delete()
            del = null
            refresh++
        }, onDismiss = { del = null })
    }
}
