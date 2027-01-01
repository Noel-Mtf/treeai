package hu.treeai.android.agent

import hu.treeai.android.data.BrowserStore
import hu.treeai.android.data.Db
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.sync.CloudBrowser
import hu.treeai.android.sync.CloudChats
import hu.treeai.android.sync.CloudDocs
import hu.treeai.android.sync.CloudMemory
import hu.treeai.android.sync.CloudMore
import hu.treeai.android.sync.CloudNotes
import hu.treeai.android.sync.CloudPdf
import hu.treeai.android.sync.CloudSettings
import hu.treeai.android.sync.MoreForeign
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
/**
 * 1.0.20 – Android-pótlás: olyan laptopos eszközök, amelyek a telefonon is működnek,
 * de eddig hiányoztak: makró törlése, beépített böngésző előzményei és könyvjelzői,
 * valamint a szinkron indítása és állapota (a Beállítások „Szinkron most” gombjának párja).
 */
object MoreTools {
    private fun fmt(ms: Long): String = if (ms <= 0L) "még nem" else SimpleDateFormat("yyyy.MM.dd. HH:mm", Locale("hu", "HU")).format(Date(ms))

    fun definitions(): List<LlmTool> = listOf(
        LlmTool("macro_delete", "Töröl egy mentett makrót (felvett műveletsort) név vagy azonosító alapján.", schema(mapOf("ref" to tStr("A makró neve vagy azonosítója")), listOf("ref"))),
        LlmTool("browser_history", "Keres a beépített böngésző előzményeiben (cím, webcím, domain szerint), vagy kilistázza a legutóbbi oldalakat.", schema(mapOf("query" to tStr("Keresett szó (üresen az összes legutóbbi oldal)"), "limit" to tInt("Hány találatot adjon vissza (1–50, alapértelmezés 15)")))),
        LlmTool("browser_bookmarks", "A beépített böngésző könyvjelzői: kilistázás, új könyvjelző felvétele vagy törlése.", schema(mapOf("action" to tStr("\"list\" (alapértelmezés), \"add\" vagy \"remove\""), "url" to tStr("A webcím (add)"), "title" to tStr("A könyvjelző címe (add, opcionális)"), "ref" to tStr("A törlendő könyvjelző azonosítója, webcíme vagy címe (remove)")))),
        LlmTool("sync_now", "Azonnal szinkronizál a felhővel a beállított szinkronkóddal: jegyzetek, beszélgetések, beállítások, memória, böngésző, dokumentumok és a többi adat – amelyik szinkron be van kapcsolva.", schema(emptyMap())),
        LlmTool("sync_status", "Megmutatja, mi a helyzet a felhőszinkronnal: mely szinkronok vannak bekapcsolva, mikor volt az utolsó sikeres szinkron, volt-e hiba, és mennyi adat érkezett a másik eszközről.", schema(emptyMap()))
    )

    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "macro_delete" -> macroDelete(args)
        "browser_history" -> browserHistory(args)
        "browser_bookmarks" -> browserBookmarks(args)
        "sync_now" -> syncNow()
        "sync_status" -> syncStatus()
        else -> null
    }

    private fun macroDelete(args: JsonObject): String {
        val ref = args.s("ref").trim()
        if (ref.isBlank()) return "Add meg a törölni kívánt makró nevét vagy azonosítóját (ref)."
        val m = Db.macros.firstOrNull { it.id == ref } ?: Db.macros.firstOrNull { it.name.equals(ref, true) } ?: Db.macros.firstOrNull { it.name.contains(ref, true) }
            ?: return "Nincs ilyen makró: $ref. Makrók: " + Db.macros.joinToString("; ") { it.name }.ifBlank { "nincs egy sem" }
        Db.deleteMacro(m.id)
        return "Töröltem a(z) „${m.name}” makrót."
    }

    private fun browserHistory(args: JsonObject): String {
        val q = args.s("query").trim()
        val limit = args.i("limit", 15).coerceIn(1, 50)
        val all = runCatching { if (q.isBlank()) BrowserStore.data.history else BrowserStore.searchHistory(q) }.getOrDefault(emptyList())
        val list = all.sortedByDescending { it.at }.take(limit)
        if (list.isEmpty()) return if (q.isBlank()) "A beépített böngésző előzményei üresek." else "Nincs találat az előzményekben: $q"
        val total = all.size
        return "Előzmények" + (if (q.isNotBlank()) " ($q)" else "") + " – $total találat, a legutóbbi ${list.size}:\n" +
            list.joinToString("\n") { "- ${fmt(it.at)} · ${it.title.ifBlank { it.host.ifBlank { it.url } }} · ${it.url}" }
    }

    private fun browserBookmarks(args: JsonObject): String {
        val action = args.s("action", "list").trim().lowercase().ifBlank { "list" }
        return when (action) {
            "add" -> {
                val url = args.s("url").trim()
                if (url.isBlank()) return "Add meg a webcímet (url)."
                val full = if (url.startsWith("http://", true) || url.startsWith("https://", true)) url else "https://$url"
                val b = runCatching { BrowserStore.addBookmark(full, args.s("title")) }.getOrNull()
                if (b == null) "Ezt a webcímet nem lehet könyvjelzőként felvenni (hibás cím, vagy már szerepel a könyvjelzők között): $full"
                else "Felvettem a könyvjelzők közé: ${b.title} · ${b.url}"
            }
            "remove" -> {
                val ref = args.s("ref").trim().ifBlank { args.s("url").trim() }
                if (ref.isBlank()) return "Add meg a törlendő könyvjelző azonosítóját, webcímét vagy címét (ref)."
                val b = BrowserStore.data.bookmarks.firstOrNull { it.id == ref } ?: BrowserStore.data.bookmarks.firstOrNull { it.url == ref } ?: BrowserStore.data.bookmarks.firstOrNull { it.url.contains(ref, true) || it.title.contains(ref, true) }
                    ?: return "Nincs ilyen könyvjelző: $ref"
                BrowserStore.removeBookmark(b.id)
                "Töröltem a könyvjelzőt: ${b.title} · ${b.url}"
            }
            else -> {
                val list = BrowserStore.data.bookmarks
                if (list.isEmpty()) "Nincsenek könyvjelzők."
                else "Könyvjelzők (${list.size}):\n" + list.joinToString("\n") { "- [${it.id}] ${it.title} · ${it.url}" }
            }
        }
    }

    /** A telefonon az app által kezelt PDF-ek (megnyitott munkapéldányok és a pdf mappa) a felhőszinkronhoz. */
    private fun pdfFilesForSync(): List<CloudPdf.PdfFile> {
        val roots = listOf(File(Db.appContext.filesDir, "opened"), File(Db.appContext.filesDir, "pdf"))
        val out = LinkedHashMap<String, CloudPdf.PdfFile>()
        for (r in roots) {
            if (!r.exists()) continue
            r.walkTopDown().maxDepth(3).filter { it.isFile && it.extension.equals("pdf", true) && it.length() in 1..(40L * 1024 * 1024) }.forEach { f ->
                val id = CloudPdf.idFor(f)
                if (!out.containsKey(id)) out[id] = CloudPdf.PdfFile(id, f)
            }
        }
        return out.values.toList()
    }
    private suspend fun syncNow(): String = withContext(Dispatchers.IO) {
        val s = Db.settings.value
        if (s.syncCode.isBlank()) return@withContext "Nincs megadva szinkronkód a Beállításokban, ezért nincs mit szinkronizálni. A Beállítások → Szinkron részben add meg ugyanazt a kódot, mint a laptopon."
        val out = ArrayList<String>()
        fun line(label: String, pushed: Int, pulled: Int, err: String) {
            out += if (err.isBlank()) "• $label: felküldve $pushed, letöltve $pulled" else "• $label: $err"
        }
        fun errOf(t: Throwable): String = t.message ?: t.javaClass.simpleName
        if (s.syncEnabled) {
            runCatching { CloudNotes.sync() }.fold({ line("Jegyzetek", it.pushed, it.pulled, it.error) }, { line("Jegyzetek", 0, 0, errOf(it)) })
            runCatching { CloudDocs.sync() }.fold({ line("TreeDocs / TreeSlides", it.pushed, it.pulled, it.error) }, { line("TreeDocs / TreeSlides", 0, 0, errOf(it)) })
            // 1.0.22: PDF-ek fájlonként, darabonként, titkosítva (csak a változott darabok mennek fel).
            runCatching { CloudPdf.syncAll(pdfFilesForSync()) }.fold({ line("PDF-ek", it.pushed, it.pulled, it.error) }, { line("PDF-ek", 0, 0, errOf(it)) })
        }
        if (s.syncChats) runCatching { CloudChats.sync() }.fold({ line("Beszélgetések", it.pushed, it.pulled, it.error) }, { line("Beszélgetések", 0, 0, errOf(it)) })
        if (s.syncSettings) runCatching { CloudSettings.sync() }.fold({ line("Beállítások és API-kulcsok", it.pushed, it.pulled, it.error) }, { line("Beállítások és API-kulcsok", 0, 0, errOf(it)) })
        if (s.memorySync) runCatching { CloudMemory.sync() }.fold({ line("Memória", it.pushed, it.pulled, it.error) }, { line("Memória", 0, 0, errOf(it)) })
        if (s.browserSync) runCatching { CloudBrowser.sync(code = s.syncCode.trim()) }.fold({ line("Böngésző", it.pushed, it.pulled, it.error) }, { line("Böngésző", 0, 0, errOf(it)) })
        if (s.syncMore) runCatching { CloudMore.syncNow() }.fold({
            line("Többi adat (ügynökök, projektek, statisztika, bevásárlási profil stb.)", it.pushed, it.pulled, it.error.ifBlank { if (!it.ok) "nem sikerült" else "" })
        }, { line("Többi adat", 0, 0, errOf(it)) })
        if (out.isEmpty()) "Minden felhőszinkron ki van kapcsolva a Beállításokban – nincs mit szinkronizálni."
        else "Szinkron kész:\n" + out.joinToString("\n")
    }

    private fun syncStatus(): String {
        val s = Db.settings.value
        val on = { b: Boolean -> if (b) "be" else "ki" }
        val lines = ArrayList<String>()
        lines += "Szinkronkód: " + if (s.syncCode.isBlank()) "nincs megadva" else "megadva (${s.syncCode.trim().length} karakter)"
        lines += "• Jegyzetek: ${on(s.syncEnabled)}"
        lines += "• Beszélgetések: ${on(s.syncChats)} · utolsó: ${fmt(s.chatSyncAt)}" + if (s.chatSyncError.isNotBlank()) " · hiba: ${s.chatSyncError}" else ""
        lines += "• Beállítások és API-kulcsok: ${on(s.syncSettings)} · utolsó: ${fmt(s.settingsSyncAt)}" + if (s.settingsSyncError.isNotBlank()) " · hiba: ${s.settingsSyncError}" else ""
        lines += "• Memória: ${on(s.memorySync)} · utolsó: ${fmt(s.memorySyncAt)}" + if (s.memorySyncError.isNotBlank()) " · hiba: ${s.memorySyncError}" else ""
        lines += "• Böngésző: ${on(s.browserSync)} · utolsó: ${fmt(s.browserSyncAt)}" + if (s.browserSyncError.isNotBlank()) " · hiba: ${s.browserSyncError}" else ""
        lines += "• TreeDocs / TreeSlides: utolsó: ${fmt(s.docsSyncAt)}" + if (s.docsSyncError.isNotBlank()) " · hiba: ${s.docsSyncError}" else ""
        lines += "• Többi adat: ${on(s.syncMore)}" + (if (s.syncMoreDisabled.isNotEmpty()) " (kikapcsolva: ${s.syncMoreDisabled.joinToString(", ")})" else "") +
            " · utolsó: ${fmt(s.syncMoreAt)} (fel ${s.syncMorePushed}, le ${s.syncMorePulled}, törölve ${s.syncMoreRemoved})" + if (s.syncMoreError.isNotBlank()) " · hiba: ${s.syncMoreError}" else ""
        val foreign = runCatching { MoreForeign.all() }.getOrDefault(emptyMap()).filter { it.value.isNotEmpty() }
        lines += if (foreign.isEmpty()) "Más eszközről érkezett adat: nincs." else "Más eszközről érkezett adat: " + foreign.entries.joinToString(", ") { "${it.key} (${it.value.size})" }
        return lines.joinToString("\n")
    }
}
