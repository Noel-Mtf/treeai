package hu.treeai.android.fileio

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.documentfile.provider.DocumentFile
import hu.treeai.android.core.newId
import hu.treeai.android.data.Kv
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File

/**
 * TreeAI Android – Fájlok panel: több projekt (1.0.8).
 *
 * A munkaterület mellett a telefonról (Storage Access Framework, mappaválasztóval) hozzáadott
 * mappák is megjelennek projektként, mappafával. A hozzáadott mappák tartós olvasási/írási
 * engedéllyel maradnak elérhetők az app újraindítása után is.
 */
@Serializable
data class FileProject(val id: String, val name: String, val uri: String, val addedAt: Long = 0)

/** Egy csomópont a mappafában: munkaterületi fájl (file) vagy telefonos projekt dokumentuma (uri). */
data class TreeNode(
    val name: String,
    val path: String,
    val dir: Boolean,
    val size: Long = 0,
    val file: File? = null,
    val uri: String? = null,
    val children: List<TreeNode> = emptyList()
)

object FileProjects {
    private const val KEY = "fileProjects.v1"
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    val list = mutableStateListOf<FileProject>()
    var rev by mutableStateOf(0)
    private var loaded = false

    fun ensureLoaded() {
        if (loaded) return
        loaded = true
        runCatching {
            val raw = Kv.get(KEY, "[]")
            val arr = json.decodeFromString(ListSerializer(FileProject.serializer()), raw)
            list.clear()
            list.addAll(arr)
        }
    }
    private fun persist() = runCatching { Kv.put(KEY, json.encodeToString(ListSerializer(FileProject.serializer()), list.toList())) }
    fun find(id: String?): FileProject? = list.firstOrNull { it.id == id }

    /** Mappa hozzáadása projektként (a mappaválasztó URI-jával). */
    fun add(ctx: Context, uri: Uri): FileProject? {
        ensureLoaded()
        val u = uri.toString()
        list.firstOrNull { it.uri == u }?.let { return it }
        val root = runCatching { DocumentFile.fromTreeUri(ctx, uri) }.getOrNull() ?: return null
        val name = root.name?.takeIf { it.isNotBlank() } ?: "Projekt"
        val p = FileProject(newId("p"), name, u, System.currentTimeMillis())
        list.add(p)
        persist(); rev++
        return p
    }
    fun remove(p: FileProject) {
        list.removeAll { it.id == p.id }
        persist(); rev++
    }

    /** A projekt mappafája (DocumentFile-fa), korlátozott mélységgel és darabszámmal. */
    fun tree(ctx: Context, p: FileProject, maxDepth: Int = 8, maxNodes: Int = 900): List<TreeNode> {
        val root = runCatching { DocumentFile.fromTreeUri(ctx, Uri.parse(p.uri)) }.getOrNull() ?: return emptyList()
        var count = 0
        fun walk(dir: DocumentFile, prefix: String, depth: Int): List<TreeNode> {
            if (depth > maxDepth || count >= maxNodes) return emptyList()
            val kids = runCatching { dir.listFiles().toList() }.getOrDefault(emptyList())
                .filter { !(it.name ?: "").startsWith(".") }
                .sortedWith(compareBy({ !it.isDirectory }, { (it.name ?: "").lowercase() }))
            val out = ArrayList<TreeNode>()
            for (k in kids) {
                if (count >= maxNodes) break
                count++
                val n = k.name ?: continue
                val path = if (prefix.isEmpty()) n else "$prefix/$n"
                if (k.isDirectory) out.add(TreeNode(n, path, true, 0, children = walk(k, path, depth + 1)))
                else out.add(TreeNode(n, path, false, k.length(), uri = k.uri.toString()))
            }
            return out
        }
        return walk(root, "", 0)
    }

    /** A munkaterület fájljaiból mappafa (a relatív utak mappákra bontva). */
    fun workspaceTree(files: List<Pair<String, Long>>): List<TreeNode> {
        class Builder(val name: String, val path: String) {
            val dirs = LinkedHashMap<String, Builder>()
            val files = ArrayList<TreeNode>()
        }
        val root = Builder("", "")
        for ((rel, size) in files) {
            val parts = rel.split('/').filter { it.isNotBlank() }
            if (parts.isEmpty()) continue
            var cur = root
            for (i in 0 until parts.size - 1) {
                val d = cur.dirs.getOrPut(parts[i]) { Builder(parts[i], parts.subList(0, i + 1).joinToString("/")) }
                cur = d
            }
            cur.files.add(TreeNode(parts.last(), rel, false, size))
        }
        fun build(b: Builder): List<TreeNode> {
            val out = ArrayList<TreeNode>()
            b.dirs.values.sortedBy { it.name.lowercase() }.forEach { d -> out.add(TreeNode(d.name, d.path, true, 0, children = build(d))) }
            b.files.sortedBy { it.name.lowercase() }.forEach { out.add(it) }
            return out
        }
        return build(root)
    }

    /** Fájlnév szerinti ikon (kiterjesztés alapján). */
    fun fileEmoji(name: String): String = when (FileOpenSupport.extension(name)) {
        "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "ico", "avif", "tif", "tiff", "svg" -> "🖼"
        "mp4", "mov", "avi", "mkv", "webm", "3gp", "m4v", "wmv" -> "🎬"
        "mp3", "wav", "ogg", "m4a", "flac", "aac", "opus", "wma" -> "🎵"
        "pdf" -> "📕"
        "docx", "doc", "odt", "rtf" -> "📑"
        "xlsx", "xls", "csv", "tsv" -> "📊"
        "pptx" -> "📽"
        "zip", "rar", "7z" -> "🗜"
        "html", "htm", "xhtml" -> "🌐"
        "md", "markdown" -> "📝"
        "json", "xml", "yaml", "yml", "toml", "ini" -> "🧾"
        "js", "mjs", "cjs", "jsx", "ts", "tsx", "kt", "kts", "java", "py", "c", "cpp", "h", "cs", "go", "rs", "php", "rb", "swift", "sh", "css", "scss" -> "🧩"
        else -> "📄"
    }
}
