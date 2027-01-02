package hu.treeai.android.model

import kotlinx.serialization.Serializable

/* ------------------------------- ügynökök ------------------------------- */

@Serializable
data class Agent(
    val id: String,
    val kind: String = "byte",              // "bit" | "byte"
    val name: String,
    val emoji: String = "🤖",
    val tagline: String = "",
    val systemPrompt: String = "",
    val memory: List<String> = emptyList(),
    val createdAt: Long = 0L,
    val model: String = "",                 // üres = a beállításban megadott modell
    val temperature: Double? = null,
    val toolsEnabled: Boolean = true,
    val builtIn: Boolean = false
)

/* ------------------------------ beszélgetés ----------------------------- */

@Serializable
data class Attachment(
    val name: String,
    val path: String = "",                  // helyi fájl (filesDir alatt)
    val kind: String = "file",              // image | file | audio
    val size: Long = 0L,
    val mime: String = ""
)

@Serializable
data class PlanStep(
    val title: String,
    val detail: String = "",
    val done: Boolean = false,
    val tools: List<String> = emptyList()   // 1.0.16: becsült eszközök (pl. web_search, write_file)
)

@Serializable
data class Plan(
    val id: String,
    val title: String,
    val steps: List<PlanStep> = emptyList(),
    val status: String = "pending",         // pending | approved | rejected
    val progress: Int = 0                   // 1.0.16: hány lépés készült el (a lépések pipálásához)
)

@Serializable
data class ToolTrace(
    val name: String, val args: String = "", val result: String = "", val ms: Long = 0L,
    val undoId: String = "",                // ha a művelet visszavonható, a pillanatkép azonosítója
    val reverted: Boolean = false,          // már visszavonták-e
    val card: String = ""                   // strukturált kártya a chathez (pl. kosár-összesítő JSON)
)

@Serializable
data class Message(
    val id: String,
    val role: String,                       // user | assistant | plan | system | info
    val content: String = "",
    val createdAt: Long = 0L,
    val attachments: List<Attachment> = emptyList(),
    val plan: Plan? = null,
    val error: String = "",
    val model: String = "",
    val tokensIn: Int = 0,
    val tokensOut: Int = 0,
    val costUsd: Double = 0.0,
    val tools: List<ToolTrace> = emptyList(),
    val shared: Boolean = false,
    val streaming: Boolean = false,
    val senderName: String = "",
    val senderId: String = "",
    val reasoning: String = "",             // 1.0.8: a modell gondolatmenete
    val via: String = ""                    // 1.0.23: chat | live
)

@Serializable
data class Conversation(
    val id: String,
    val agentId: String,
    val title: String = "Új beszélgetés",
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
    val messages: List<Message> = emptyList(),
    val planMode: Boolean? = null,          // null = a beállítás szerinti alapérték
    val pinned: Boolean = false,
    val basket: List<BasketItem> = emptyList(),   // a beszélgetés bevásárlókosara
    val branchedFrom: String = "",                // ha elágazásból készült: az eredeti beszélgetés azonosítója
    val model: String = "",                       // üres = ügynök, majd globális modell
    val kind: String = "local",                   // local | group
    val groupCode: String = "",
    val groupId: String = "",
    val memberId: String = "",
    val groupOwner: Boolean = false,
    val titleAuto: Boolean = false,            // 1.0.7: a címet a TreeAI generálta (szinkronban is átjön)
    val reasoning: String = "",                // 1.0.8: chatenkénti gondolkodási szint ("" = alap, off | low | medium | high)
    val group: GroupChatInfo? = null           // 1.0.10: csoportos chat adatai (kód, tagok, állapot)
)

/* ------------------------------ csoportos chat --------------------------- */

/** Egy csoporttag a laptopos formátum szerint (role: owner | member). */
@Serializable
data class GroupMember(val id: String, val name: String, val joinedAt: Long = 0L, val role: String = "member")

/** Csoportos beszélgetés állapota: a meghívókód, a saját tagazonosító, a tagok és a szinkron állapota. */
@Serializable
data class GroupChatInfo(
    val code: String = "",
    val groupId: String = "",
    val memberId: String = "",
    val owner: Boolean = false,
    val name: String = "",
    val myName: String = "",
    val joinedAt: Long = 0L,
    val members: List<GroupMember> = emptyList(),
    val lastSyncAt: Long = 0L,
    val error: String = "",
    val removed: Boolean = false,
    val left: Boolean = false
)

/* ------------------------------- bevásárlókosár --------------------------- */

@Serializable
data class BasketItem(
    val id: String,
    val url: String = "",
    val name: String,
    val brand: String = "",
    val price: Double? = null,
    val currency: String = "HUF",
    val qty: Int = 1,
    val image: String = "",
    val storeId: String = "web:unknown",
    val storeName: String = "Ismeretlen áruház",
    val storeDomain: String = "",
    val storeKnown: Boolean = false,
    val inStock: Boolean? = null,
    val source: String = "",
    val addedAt: Long = 0L
)

/* ------------------------------ mappafigyelő ------------------------------ */

@Serializable
data class WatchRun(
    val at: Long = 0L,
    val name: String = "",
    val taskId: String = "",
    val error: String = ""
)

@Serializable
data class FolderWatcher(
    val id: String,
    val folderUri: String,                  // SAF fa-URI (content://…/tree/…)
    val folderName: String = "",
    val agentId: String = "byte",
    val instruction: String = "",
    val patterns: List<String> = emptyList(),   // pl. ["*.pdf", "szamla*"]
    val enabled: Boolean = true,
    val createdAt: Long = 0L,
    val lastScanAt: Long = 0L,
    val lastTriggerAt: Long = 0L,
    val lastError: String = "",
    val seen: Map<String, Long> = emptyMap(),   // dokumentum-azonosító → utolsó módosítás
    val runs: List<WatchRun> = emptyList()
)

/* -------------------------------- jegyzetek ------------------------------ */

@Serializable
data class Note(
    val id: String,
    val title: String = "",
    val body: String = "",
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
    val folderId: String? = null,
    val rev: Long = 0L,                     // felhő-szinkron verzió (növekvő)
    val dirty: Boolean = false,             // helyi változás, még nincs feltöltve
    val deleted: Boolean = false,           // törölt (tombstone a szinkronhoz)
    val cloudAt: Long = 0L,                 // utolsó felhőbeli módosítás
    val legacyCloud: Boolean = false        // plaintext felhő-dokumentum, következő sync migrálja
)

/* ------------------------------ fájltudás -------------------------------- */

@Serializable
data class KnowledgeFile(
    val id: String,
    val name: String,
    val text: String = "",
    val size: Long = 0L,
    val addedAt: Long = 0L,
    val enabled: Boolean = true
)

@Serializable
data class MemoryItem(
    val id: String,
    val text: String,
    val createdAt: Long = 0L,
    val agentId: String = "",               // "" = minden ügynöknek (közös memória)
    val updatedAt: Long = 0L,               // 1.0.16: utolsó módosítás (szinkron LWW)
    val deleted: Boolean = false,           // 1.0.16: törölt (tombstone a szinkronhoz)
    val source: String = "user",            // 1.0.16: user | auto (automatikusan kinyert tény)
    val rev: Long = 1L                      // 1.0.16: szinkron verzió
)

/* ------------------------------- Byte-csapat ------------------------------ */

/** Egy feladat a csapat-táblán (1.0.16): ki min dolgozik, mi az állapota és az eredménye. */
@Serializable
data class TeamTask(
    val id: String,
    val title: String,
    val brief: String = "",
    val assignee: String = "",              // TreeByte azonosító (üres = a legkevésbé terhelt Byte kapja)
    val status: String = "todo",            // todo | doing | done | error
    val result: String = "",
    val error: String = "",
    val createdBy: String = "user",         // user | bit | byte:<id>
    val conversationId: String = "",
    val createdAt: Long = 0L,
    val startedAt: Long = 0L,
    val finishedAt: Long = 0L,
    val updatedAt: Long = 0L
)

/* --------------------------------- fájlok -------------------------------- */

@Serializable
data class WorkspaceFile(
    val name: String,
    val rel: String,
    val size: Long = 0L,
    val modified: Long = 0L,
    val kind: String = "file"               // text | image | other
)

/* -------------------------------- feladatok ------------------------------ */

@Serializable
data class TaskItem(
    val id: String,
    val agentId: String,
    val prompt: String,
    val title: String = "",
    val status: String = "queued",          // queued | running | done | failed | cancelled
    val createdAt: Long = 0L,
    val startedAt: Long = 0L,
    val finishedAt: Long = 0L,
    val result: String = "",
    val error: String = "",
    val conversationId: String = ""
)

/* -------------------------------- ütemezés ------------------------------- */

@Serializable
data class ScheduleItem(
    val id: String,
    val title: String,
    val prompt: String,
    val agentId: String = "bit",
    val hour: Int = 9,
    val minute: Int = 0,
    val days: List<Int> = listOf(1, 2, 3, 4, 5, 6, 7),   // 1 = hétfő … 7 = vasárnap
    val enabled: Boolean = true,
    val lastRunAt: Long = 0L,
    val lastResult: String = "",
    /* 1.0.16 – feltételes figyelő futás: csak akkor szól, ha a feltétel teljesül */
    val condition: String = "always",       // always | changed | contains | not_contains
    val conditionText: String = "",         // a keresett/kizárt szöveg (contains / not_contains)
    val lastHash: String = "",              // az utolsó eredmény ujjlenyomata (changed módhoz)
    val lastSkipped: Boolean = false,       // az utolsó futás feltétel nélkül kimaradt
    val lastConditionMet: Boolean = true
)

/* -------------------------------- makrók --------------------------------- */

@Serializable
data class Macro(
    val id: String,
    val name: String,
    val agentId: String = "bit",
    val steps: List<String> = emptyList(),
    val createdAt: Long = 0L,
    val lastRunAt: Long = 0L
)

/* ------------------------------- statisztika ----------------------------- */

@Serializable
data class UsageRecord(
    val ts: Long,
    val model: String,
    val agentId: String = "",
    val tokensIn: Int = 0,
    val tokensOut: Int = 0,
    val costUsd: Double = 0.0,
    val kind: String = "chat"               // chat | task | schedule | macro
)

/* --------------------------------- MCP ----------------------------------- */

@Serializable
data class McpServer(
    val id: String,
    val name: String,
    val url: String,
    val token: String = "",
    val enabled: Boolean = true,
    val toolCount: Int = 0,
    val lastError: String = "",
    /* 1.0.5 – Connectors (távoli MCP-alkalmazások) */
    val authType: String = "",              // "" = a régi viselkedés (token, ha van) | oauth | apikey | none
    val connectorId: String = "",           // a katalógus bejegyzés azonosítója (pl. "gmail")
    val website: String = "",
    val issuer: String = "",                // OAuth engedélyező szerver (ha a felfedezés nem menne)
    val scope: String = "",
    val useDcr: Boolean = true,             // dinamikus kliensregisztráció engedélyezett
    val clientId: String = "",
    val tokenEndpointAuthMethod: String = "",
    val apiKeyHeader: String = "Authorization",
    val apiKeyPrefix: String = "Bearer ",
    val account: String = "",               // bejelentkezett fiók / kapcsolat neve (megjelenítéshez)
    /* 1.0.6 – beépített Google OAuth kliens a Google Workspace Connectorokhoz */
    val builtinClient: String = "",         // melyik beépített klienssel tud bejelentkezni ("google" vagy "")
    val useOwnClient: Boolean = false       // a felhasználó mégis a saját (kézi) kliensét akarja használni
)

/* ------------------------------- távoli elérés --------------------------- */

@Serializable
data class RemoteHost(
    val id: String,
    val name: String,
    val url: String = "",                   // helyi hálózati cím, pl. http://192.168.1.5:47800
    val token: String = "",
    val secret: String = "",                // átjáró titka (base64url, 32 bájt)
    val deviceId: String = "",
    val relay: Boolean = true,
    val lastSeen: Long = 0L,
    val version: String = "",
    val mac: String = ""
)

/* -------------------------------- beállítások ---------------------------- */

@Serializable
data class Settings(
    val provider: String = "openai",        // openai (OpenAI-kompatibilis) | gemini
    val baseUrl: String = "https://api.openai.com/v1",
    val apiKey: String = "",
    val model: String = "gpt-4o-mini",
    val preset: String = "openai",          // 1.0.5: szolgáltatói előbeállítás (Providers.kt)
    val imagePreset: String = "",           // 1.0.5: a képgenerálás szolgáltatója (üres = a chat szolgáltatója)
    val imageBaseUrl: String = "",          // 1.0.5: a képvégpont felülírása (pl. helyi képkiszolgáló)
    val temperature: Double = 0.7,
    val topP: Double = 1.0,
    val maxTokens: Int = 2048,
    val stream: Boolean = true,
    val systemExtra: String = "",
    val priceIn: Double = 0.0,              // USD / 1M bemeneti token
    val priceOut: Double = 0.0,             // USD / 1M kimeneti token
    val budgetLimitUsd: Double = 0.0,       // 0 = nincs keret
    val notifications: Boolean = true,
    val notifySound: Boolean = true,
    val autoTitle: Boolean = true,
    val planAuto: Boolean = false,          // terv mód automatikusan több lépéses kérésnél
    val useKnowledge: Boolean = true,       // fájltudás és tudás használata a válaszokban
    val syncCode: String = "",              // jegyzet-felhőszinkron szoba (titokból származik)
    val syncEnabled: Boolean = false,
    val syncChats: Boolean = false,          // 1.0.7: beszélgetések titkosított szinkronja
    val syncSettings: Boolean = false,       // 1.0.7: API-kulcsok és szolgáltatói beállítások szinkronja
    val chatSyncAt: Long = 0L,               // utolsó sikeres beszélgetés-szinkron
    val chatSyncError: String = "",
    val settingsSyncAt: Long = 0L,           // utolsó sikeres beállítás-szinkron
    val settingsSyncError: String = "",
    val docsSyncAt: Long = 0L,               // 1.0.11: TreeDocs/TreeSlides szinkron
    val docsSyncError: String = "",
    val autoUpdate: Boolean = true,
    val locationAllowed: Boolean = false,
    val quickChatAgentId: String = "bit",
    val imageModel: String = "gpt-image-1",  // kép generálása (OpenAI-kompatibilis végpont)
    val remoteControlReceiving: Boolean = false,
    /* 1.0.16 – Agent-kör */
    val justDo: Boolean = false,            // „ne kérdezz, csak csináld” mód (nem kér tervet jóváhagyásra)
    val memoryAuto: Boolean = true,         // automatikus memória-kinyerés a beszélgetésekből
    val memorySync: Boolean = false,        // a memória titkosított szinkronja (a közös szinkronkóddal)
    val memorySyncAt: Long = 0L,
    val memorySyncError: String = "",
    val selfVerify: Boolean = true,         // minden eszközlépés után ellenőrzés
    val verifyRetries: Int = 2,             // hány próbát tesz a modell, mielőtt feladja
    /* 1.0.18 – beépített böngésző + Quick Chat */
    val browserSync: Boolean = false,       // a beépített böngésző titkosított szinkronja (előzmények, könyvjelzők, beállítások, jelszavak)
    val browserSyncAt: Long = 0L,           // utolsó sikeres böngésző-szinkron
    val browserSyncError: String = "",
    val quickBubble: Boolean = false,       // Quick Chat lebegő buborék (más appok fölött)
    val quickBubbleOpacity: Double = 0.92,  // a buborék átlátszósága (0.3–1.0)
    val quickBubbleSize: Int = 56,          // a buborék mérete (dp)
    val syncMore: Boolean = true,
    val syncMoreDisabled: List<String> = emptyList(),
    val syncMoreAt: Long = 0L,
    val syncMorePushed: Int = 0,
    val syncMorePulled: Int = 0,
    val syncMoreRemoved: Int = 0,
    val syncMoreSkipped: Int = 0,
    val syncMoreError: String = "",
    val prefsUpdatedAt: Long = 0L,
    /* 1.0.22 */
    val slideRemoteUrl: String = "",         // a laptop TreeSlides távvezérlő címe
    val liveVoice: String = "",
    val liveLang: String = "auto",
    val liveAutoHangupSec: Int = 75,
    val liveCameraDefault: Boolean = false,
    val liveSpeakerDefault: Boolean = true,
    /* 1.0.24 – beszédleírás (a saját kulcs a titkos tárolóban, itt csak a végpont és a modell) */
    val speechBaseUrl: String = "",          // üresen: https://api.openai.com/v1
    val speechModel: String = "whisper-1"    // a saját kulcshoz (pl. whisper-large-v3-turbo Groq-nál)
)

/* ------------------------------- napló (felület) ------------------------- */

@Serializable
data class LogLine(val ts: Long, val text: String, val level: String = "info")
