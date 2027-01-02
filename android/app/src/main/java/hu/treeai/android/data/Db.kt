package hu.treeai.android.data

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import hu.treeai.android.core.AppJson
import hu.treeai.android.core.newId
import hu.treeai.android.model.*
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * A teljes app helyi adattára. Minden gyűjtemény Compose-dal figyelt lista, a módosítások
 * pedig JSON fájlokba mentődnek (filesDir/db) egy háttérszálon, összevont írásokkal.
 */
object Db {
    lateinit var root: File
    lateinit var prefs: SharedPreferences
    lateinit var appContext: Context

    val agents = mutableStateListOf<Agent>()
    val chats = mutableStateListOf<Conversation>()
    val notes = mutableStateListOf<Note>()
    val knowledge = mutableStateListOf<KnowledgeFile>()
    val memory = mutableStateListOf<MemoryItem>()
    val tasks = mutableStateListOf<TaskItem>()
    val schedules = mutableStateListOf<ScheduleItem>()
    val macros = mutableStateListOf<Macro>()
    val usage = mutableStateListOf<UsageRecord>()
    val mcp = mutableStateListOf<McpServer>()
    val hosts = mutableStateListOf<RemoteHost>()
    val watchers = mutableStateListOf<FolderWatcher>()
    val team = mutableStateListOf<TeamTask>()
    val logs = mutableStateListOf<LogLine>()
    val settings = mutableStateOf(Settings())
    val securePrefsError = mutableStateOf("")

    private val saver = Executors.newSingleThreadExecutor { r -> Thread(r, "treeai-db").apply { isDaemon = true } }
    private val dirty = ConcurrentHashMap.newKeySet<String>()
    private val scheduled = AtomicBoolean(false)

    @Synchronized
    fun init(ctx: Context) {
        appContext = ctx.applicationContext
        prefs = appContext.getSharedPreferences("treeai", Context.MODE_PRIVATE)
        root = File(appContext.filesDir, "db").apply { mkdirs() }
        agents.clear(); agents.addAll(load("agents", Agent.serializer()))
        chats.clear(); chats.addAll(load("chats", Conversation.serializer()))
        notes.clear(); notes.addAll(load("notes", Note.serializer()))
        knowledge.clear(); knowledge.addAll(load("knowledge", KnowledgeFile.serializer()))
        memory.clear(); memory.addAll(load("memory", MemoryItem.serializer()))
        tasks.clear(); tasks.addAll(load("tasks", TaskItem.serializer()))
        schedules.clear(); schedules.addAll(load("schedules", ScheduleItem.serializer()))
        macros.clear(); macros.addAll(load("macros", Macro.serializer()))
        usage.clear(); usage.addAll(load("usage", UsageRecord.serializer()))
        mcp.clear(); mcp.addAll(load("mcp", McpServer.serializer()))
        hosts.clear(); hosts.addAll(load("hosts", RemoteHost.serializer()))
        watchers.clear(); watchers.addAll(load("watchers", FolderWatcher.serializer()))
        team.clear(); team.addAll(load("team", TeamTask.serializer()))
        logs.clear()
        val s = readText("settings")
        if (s != null) runCatching {
            val decoded = AppJson.decodeFromString(Settings.serializer(), s)
            val legacyCode = decoded.syncCode
            SecurePrefs.read().fold(
                onSuccess = { storedCode ->
                    if (storedCode != null) {
                        settings.value = decoded.copy(syncCode = storedCode)
                        if (legacyCode.isNotBlank()) writeNow("settings")
                    } else if (legacyCode.isNotBlank()) {
                        SecurePrefs.save(legacyCode).fold(
                            onSuccess = {
                                settings.value = decoded.copy(syncCode = legacyCode)
                                // Csak a sikeres migráció után távolítjuk el a régi plaintextet.
                                writeNow("settings")
                            },
                            onFailure = {
                                settings.value = decoded
                                securePrefsError.value = "A régi szinkronkód biztonságos mentése nem sikerült: ${it.message}"
                            }
                        )
                    } else {
                        settings.value = decoded.copy(syncCode = "")
                    }
                },
                onFailure = {
                    settings.value = decoded
                    securePrefsError.value = "A szinkronkód biztonságos tárolója nem olvasható: ${it.message}"
                }
            )
        }
        ensureBuiltIns()
    }

    private fun <T> load(name: String, ser: KSerializer<T>): List<T> {
        val t = readText(name) ?: return emptyList()
        return runCatching { AppJson.decodeFromString(ListSerializer(ser), t) }.getOrElse { emptyList() }
    }

    private fun readText(name: String): String? {
        val f = File(root, "$name.json")
        if (!f.exists()) return null
        return runCatching { f.readText() }.getOrNull()
    }

    private fun writeNow(name: String) {
        val text: String = when (name) {
            "agents" -> AppJson.encodeToString(ListSerializer(Agent.serializer()), agents.toList())
            "chats" -> AppJson.encodeToString(ListSerializer(Conversation.serializer()), chats.toList())
            "notes" -> AppJson.encodeToString(ListSerializer(Note.serializer()), notes.toList())
            "knowledge" -> AppJson.encodeToString(ListSerializer(KnowledgeFile.serializer()), knowledge.toList())
            "memory" -> AppJson.encodeToString(ListSerializer(MemoryItem.serializer()), memory.toList())
            "tasks" -> AppJson.encodeToString(ListSerializer(TaskItem.serializer()), tasks.toList())
            "schedules" -> AppJson.encodeToString(ListSerializer(ScheduleItem.serializer()), schedules.toList())
            "macros" -> AppJson.encodeToString(ListSerializer(Macro.serializer()), macros.toList())
            "usage" -> AppJson.encodeToString(ListSerializer(UsageRecord.serializer()), usage.toList())
            "mcp" -> AppJson.encodeToString(ListSerializer(McpServer.serializer()), mcp.toList())
            "hosts" -> AppJson.encodeToString(ListSerializer(RemoteHost.serializer()), hosts.toList())
            "watchers" -> AppJson.encodeToString(ListSerializer(FolderWatcher.serializer()), watchers.toList())
            "team" -> AppJson.encodeToString(ListSerializer(TeamTask.serializer()), team.toList())
            // A syncCode soha nem kerülhet vissza a közös settings JSON-ba.
            "settings" -> AppJson.encodeToString(Settings.serializer(), settings.value.copy(syncCode = ""))
            else -> return
        }
        val f = File(root, "$name.json")
        val tmp = File(root, "$name.json.tmp")
        tmp.writeText(text)
        if (!tmp.renameTo(f)) { f.writeText(text); tmp.delete() }
    }

    /** Összevont, háttérszálas mentés. */
    fun save(vararg names: String) {
        for (n in names) dirty.add(n)
        if (scheduled.compareAndSet(false, true)) {
            saver.execute {
                scheduled.set(false)
                val it = dirty.iterator()
                while (it.hasNext()) {
                    val n = it.next()
                    it.remove()
                    runCatching { writeNow(n) }
                }
            }
        }
    }

    /** Azonnali, szinkron mentés (kilépéskor, háttérfeladat végén). */
    fun flush(vararg names: String) {
        val list = if (names.isEmpty()) listOf("agents", "chats", "notes", "knowledge", "memory", "tasks", "schedules", "macros", "usage", "mcp", "hosts", "watchers", "team", "settings") else names.toList()
        for (n in list) runCatching { writeNow(n) }
    }

    /* ------------------------------ beépített ügynökök ------------------------------ */

    const val BIT_ID = "bit"
    const val BYTE_ID = "byte"

    fun ensureBuiltIns() {
        var changed = false
        if (agents.none { it.id == BIT_ID }) {
            agents.add(
                Agent(
                    id = BIT_ID, kind = "bit", name = "Bit", emoji = "🐦", builtIn = true,
                    tagline = "Mindenes asszisztens",
                    systemPrompt = "Te Bit vagy, a TreeAI mindenes asszisztense. Segítőkész, pontos és tömör. " +
                        "Ha egy kérés több lépést igényel, előbb rövid tervet adsz, majd végrehajtod. " +
                        "Mindig magyarul válaszolj, hacsak a felhasználó más nyelvet nem kér."
                )
            )
            changed = true
        }
        if (agents.none { it.id == BYTE_ID }) {
            agents.add(
                Agent(
                    id = BYTE_ID, kind = "byte", name = "Byte", emoji = "🤖", builtIn = true,
                    tagline = "Önálló ügynök",
                    systemPrompt = "Te Byte vagy, a TreeAI önálló ügynöke. Célratörően, lépésről lépésre dolgozol, " +
                        "használod az eszközeidet, és mindig megmondod, éppen mit csinálsz. Magyarul válaszolj."
                )
            )
            changed = true
        }
        if (changed) save("agents")
        // 1.0.5: a régi (csak provider + baseUrl) beállítások átvezetése a szolgáltatói presetre.
        val norm = hu.treeai.android.llm.Providers.normalize(settings.value)
        if (norm != settings.value) { settings.value = norm; writeNow("settings") }
    }

    /* --------------------------------- ügynökök --------------------------------- */

    fun agent(id: String): Agent? = agents.firstOrNull { it.id == id }
    fun bit(): Agent = agent(BIT_ID) ?: agents.firstOrNull { it.kind == "bit" } ?: agents.first()
    fun byte(): Agent = agent(BYTE_ID) ?: agents.firstOrNull { it.kind == "byte" } ?: agents.first()

    fun upsertAgent(a: Agent) {
        val i = agents.indexOfFirst { it.id == a.id }
        if (i >= 0) agents[i] = a else agents.add(a)
        save("agents")
    }

    fun deleteAgent(id: String) {
        if (id == BIT_ID || id == BYTE_ID) return
        agents.removeAll { it.id == id }
        val removedChats = chats.filter { it.agentId == id }.map { it.id }.toSet()
        chats.removeAll { it.agentId == id }
        memory.removeAll { it.agentId == id }
        save("agents", "chats", "memory")
        if (removedChats.isNotEmpty()) {
            runCatching { File(root, "workspace/$id").deleteRecursively() }
        }
    }

    /* ------------------------------ beszélgetések ------------------------------ */

    fun chat(id: String): Conversation? = chats.firstOrNull { it.id == id }

    fun newChat(agentId: String, title: String = "Új beszélgetés"): Conversation {
        val now = System.currentTimeMillis()
        val c = Conversation(id = newId("c"), agentId = agentId, title = title, createdAt = now, updatedAt = now)
        chats.add(0, c)
        save("chats")
        return c
    }

    fun saveChat(c: Conversation) {
        val i = chats.indexOfFirst { it.id == c.id }
        if (i >= 0) chats[i] = c else chats.add(0, c)
        save("chats")
    }

    fun deleteChat(id: String) {
        chats.removeAll { it.id == id }
        save("chats")
    }

    fun chatsOf(agentId: String): List<Conversation> =
        chats.filter { it.agentId == agentId }.sortedWith(compareByDescending<Conversation> { it.pinned }.thenByDescending { it.updatedAt })

    /* --------------------------------- jegyzetek -------------------------------- */

    fun saveNote(n: Note) {
        val i = notes.indexOfFirst { it.id == n.id }
        if (i >= 0) notes[i] = n else notes.add(0, n)
        save("notes")
    }

    fun note(id: String): Note? = notes.firstOrNull { it.id == id }

    fun deleteNote(id: String) {
        val n = note(id) ?: return
        if (settings.value.syncEnabled) {
            saveNote(n.copy(deleted = true, dirty = true, updatedAt = System.currentTimeMillis(), rev = n.rev + 1))
        } else {
            notes.removeAll { it.id == id }
            save("notes")
        }
    }

    /* -------------------------------- fájltudás --------------------------------- */

    fun saveKnowledge(k: KnowledgeFile) {
        val i = knowledge.indexOfFirst { it.id == k.id }
        if (i >= 0) knowledge[i] = k else knowledge.add(k)
        save("knowledge")
    }

    fun deleteKnowledge(id: String) {
        knowledge.removeAll { it.id == id }
        save("knowledge")
    }

    /* ---------------------------------- memória --------------------------------- */

    /** 1.0.16: memória hozzáadása (duplikátum kiszűrése, max 300 karakter, forrás: user | auto). */
    fun addMemory(text: String, agentId: String = "", source: String = "user"): MemoryItem? {
        val t = text.trim().take(300)
        if (t.length < 3) return null
        val dup = memory.firstOrNull { !it.deleted && it.agentId == agentId && it.text.trim().equals(t, ignoreCase = true) }
        if (dup != null) return dup
        val now = System.currentTimeMillis()
        val item = MemoryItem(id = newId("m"), text = t, createdAt = now, agentId = agentId, updatedAt = now, source = source)
        memory.add(item)
        save("memory")
        return item
    }

    /** 1.0.16: memória szerkesztése (üres szöveg nem mentődik). */
    fun updateMemory(id: String, text: String): Boolean {
        val i = memory.indexOfFirst { it.id == id && !it.deleted }
        if (i < 0) return false
        val t = text.trim().take(300)
        if (t.length < 3) return false
        val cur = memory[i]
        memory[i] = cur.copy(text = t, updatedAt = maxOf(System.currentTimeMillis(), cur.updatedAt + 1), rev = cur.rev + 1)
        save("memory")
        return true
    }

    /** 1.0.16: törlés – szinkronnál sírkő (deleted), különben azonnal eltűnik. */
    fun deleteMemory(id: String) {
        val i = memory.indexOfFirst { it.id == id }
        if (i < 0) return
        if (settings.value.memorySync || settings.value.syncEnabled) {
            val cur = memory[i]
            memory[i] = cur.copy(deleted = true, text = "", updatedAt = maxOf(System.currentTimeMillis(), cur.updatedAt + 1), rev = cur.rev + 1)
        } else {
            memory.removeAll { it.id == id }
        }
        save("memory")
    }

    /* --------------------------------- feladatok -------------------------------- */

    fun saveTask(t: TaskItem) {
        val i = tasks.indexOfFirst { it.id == t.id }
        if (i >= 0) tasks[i] = t else tasks.add(0, t)
        save("tasks")
    }

    fun task(id: String): TaskItem? = tasks.firstOrNull { it.id == id }

    /* -------------------------------- ütemezés ---------------------------------- */

    fun saveSchedule(s: ScheduleItem) {
        val i = schedules.indexOfFirst { it.id == s.id }
        if (i >= 0) schedules[i] = s else schedules.add(s)
        save("schedules")
    }

    fun deleteSchedule(id: String) {
        schedules.removeAll { it.id == id }
        save("schedules")
    }

    /* ---------------------------------- makrók ---------------------------------- */

    fun saveMacro(m: Macro) {
        val i = macros.indexOfFirst { it.id == m.id }
        if (i >= 0) macros[i] = m else macros.add(m)
        save("macros")
    }

    fun deleteMacro(id: String) {
        macros.removeAll { it.id == id }
        save("macros")
    }

    /* ------------------------------ mappafigyelő -------------------------------- */

    fun saveWatcher(w: FolderWatcher) {
        val i = watchers.indexOfFirst { it.id == w.id }
        if (i >= 0) watchers[i] = w else watchers.add(w)
        save("watchers")
    }

    fun deleteWatcher(id: String) {
        watchers.removeAll { it.id == id }
        save("watchers")
    }

    fun watcher(id: String): FolderWatcher? = watchers.firstOrNull { it.id == id }

    /* ------------------------------- Byte-csapat -------------------------------- */

    fun saveTeam(t: TeamTask) {
        val i = team.indexOfFirst { it.id == t.id }
        if (i >= 0) team[i] = t else team.add(t)
        save("team")
    }

    fun deleteTeam(id: String) {
        team.removeAll { it.id == id }
        save("team")
    }

    fun teamTask(id: String): TeamTask? = team.firstOrNull { it.id == id }

    /* ------------------------------- statisztika -------------------------------- */

    fun addUsage(r: UsageRecord) {
        usage.add(r)
        // csak az utolsó 12 hónapot tartjuk meg
        val cutoff = System.currentTimeMillis() - 370L * 86_400_000L
        while (usage.isNotEmpty() && usage.first().ts < cutoff) usage.removeAt(0)
        save("usage")
    }

    /* ----------------------------------- MCP ------------------------------------ */

    fun saveMcp(m: McpServer) {
        val i = mcp.indexOfFirst { it.id == m.id }
        if (i >= 0) mcp[i] = m else mcp.add(m)
        save("mcp")
    }

    fun deleteMcp(id: String) {
        mcp.removeAll { it.id == id }
        save("mcp")
    }

    /* ----------------------------- távoli elérés ------------------------------- */

    fun host(id: String): RemoteHost? = hosts.firstOrNull { it.id == id }

    fun saveHost(h: RemoteHost) {
        val i = hosts.indexOfFirst { it.id == h.id }
        if (i >= 0) hosts[i] = h else hosts.add(h)
        save("hosts")
    }

    fun deleteHost(id: String) {
        hosts.removeAll { it.id == id }
        save("hosts")
    }

    /* -------------------------------- beállítások ------------------------------- */

    fun updateSettings(block: (Settings) -> Settings) {
        val current = settings.value
        val next = block(current)
        if (next.syncCode != current.syncCode) {
            val result = if (next.syncCode.isBlank()) SecurePrefs.clear() else SecurePrefs.save(next.syncCode.trim())
            if (result.isFailure) {
                securePrefsError.value = "A szinkronkód biztonságos mentése nem sikerült: ${result.exceptionOrNull()?.message}"
                return
            }
            securePrefsError.value = ""
        }
        settings.value = hu.treeai.android.llm.Providers.normalize(next.copy(syncCode = next.syncCode.trim()))
        save("settings")
    }

    /* ----------------------------------- napló ---------------------------------- */

    fun log(text: String, level: String = "info") {
        logs.add(LogLine(System.currentTimeMillis(), text, level))
        while (logs.size > 300) logs.removeAt(0)
    }

    /* ------------------------------- munkaterület ------------------------------- */

    fun workspaceDir(agentId: String): File = File(appContext.filesDir, "workspace/$agentId").apply { mkdirs() }

    fun attachmentsDir(): File = File(appContext.filesDir, "attachments").apply { mkdirs() }

    fun paintDir(): File = File(appContext.filesDir, "paint").apply { mkdirs() }

    fun listWorkspace(agentId: String): List<WorkspaceFile> {
        val dir = workspaceDir(agentId)
        val out = ArrayList<WorkspaceFile>()
        fun walk(d: File, prefix: String) {
            val fs = d.listFiles() ?: return
            for (f in fs.sortedBy { it.name.lowercase() }) {
                if (f.isDirectory) walk(f, if (prefix.isEmpty()) f.name + "/" else prefix + f.name + "/")
                else out.add(WorkspaceFile(f.name, prefix + f.name, f.length(), f.lastModified(), fileKind(f.name)))
            }
        }
        walk(dir, "")
        return out
    }

    fun fileKind(name: String): String {
        val n = name.lowercase()
        return when {
            listOf("png", "jpg", "jpeg", "webp", "gif", "heic", "ico").any { n.endsWith(".$it") } -> "image"
            listOf("txt", "md", "json", "csv", "html", "htm", "xml", "kt", "kotlin", "js", "py", "css", "yml", "yaml", "svg", "rtf").any { n.endsWith(".$it") } -> "text"
            listOf("pdf", "docx", "doc", "odt").any { n.endsWith(".$it") } -> "document"
            listOf("xlsx", "xls").any { n.endsWith(".$it") } -> "spreadsheet"
            n.endsWith(".pptx") -> "presentation"
            listOf("mp3", "wav", "mp4", "mov", "avi", "mkv").any { n.endsWith(".$it") } -> "media"
            listOf("zip", "rar", "7z").any { n.endsWith(".$it") } -> "archive"
            else -> "other"
        }
    }

    /** Biztonságos útvonal a munkaterületen belül (nem lehet kilépni a mappából). */
    fun resolveInWorkspace(agentId: String, rel: String): File? {
        val base = workspaceDir(agentId).canonicalFile
        val f = File(base, rel).canonicalFile
        return if (f.path == base.path || f.path.startsWith(base.path + File.separator)) f else null
    }
}

/** Egyszerű kulcs-érték tároló a nem JSON adatoknak (pl. átjáró azonosítók, ablakállapot). */
object Kv {
    fun get(key: String, def: String = ""): String = Db.prefs.getString(key, def) ?: def
    fun put(key: String, value: String) { Db.prefs.edit().putString(key, value).apply() }
    fun remove(key: String) { Db.prefs.edit().remove(key).apply() }
    fun getBool(key: String, def: Boolean = false): Boolean = Db.prefs.getBoolean(key, def)
    fun putBool(key: String, value: Boolean) { Db.prefs.edit().putBoolean(key, value).apply() }
    fun getLong(key: String, def: Long = 0L): Long = Db.prefs.getLong(key, def)
    fun putLong(key: String, value: Long) { Db.prefs.edit().putLong(key, value).apply() }
}
