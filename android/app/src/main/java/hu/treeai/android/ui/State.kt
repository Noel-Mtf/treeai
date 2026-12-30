package hu.treeai.android.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.mutableStateListOf
import hu.treeai.android.data.Db
import hu.treeai.android.model.Attachment
import hu.treeai.android.model.Conversation
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * Hosszú életű korutin-hatókör: a beszélgetés és a háttérfeladatok akkor is fussanak tovább,
 * ha a felület közben elvált (másik panel, másik képernyő).
 */
val AppScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

/**
 * A felület állapota: melyik fül (TreeBit / TreeByte), melyik ügynök, melyik beszélgetés,
 * nyitva van-e valamelyik panel, és mi van éppen a beírómezőben.
 */
object UiState {
    /** "bit" | "byte" */
    var tab by mutableStateOf("bit")

    /** A kiválasztott ügynök azonosítója. */
    var agentId by mutableStateOf(Db.BIT_ID)

    /** Az aktuális beszélgetés (null = még nincs, az első üzenet hozza létre). */
    var currentChatId by mutableStateOf<String?>(null)

    /** null = főképernyő (chat), "hub" = vezérlőpult, egyébként a panel azonosítója. */
    var panel by mutableStateOf<String?>(null)

    /** A panelnek átadott paraméter (pl. melyik jegyzet vagy melyik fájl). */
    var panelArg by mutableStateOf("")

    /** A beírómező szövege. */
    var composer by mutableStateOf("")

    /** Csatolandó mellékletek (még el nem küldött). */
    val pending: SnapshotStateList<Attachment> = mutableStateListOf()

    /** Terv mód beállítása olyan beszélgetéshez, ami még nincs (az első üzenetnél jön létre). */
    var pendingPlanMode by mutableStateOf<Boolean?>(null)

    /** A globális kereső szövege. */
    var searchQuery by mutableStateOf("")

    /** Ügynök szerkesztése: null = nincs, "" = új ügynök, egyébként a szerkesztett ügynök azonosítója. */
    var editingAgentId by mutableStateOf<String?>(null)

    /** A böngésző panel utolsó címe (megjegyzi a lapot, ha elmész és visszajössz). */
    var browserUrl by mutableStateOf("")

    /** Fájlszerkesztő: melyik fájl van nyitva (relatív út). */
    var editorRel by mutableStateOf("")

    /** Melyik ügynök beszélgetéseit látja a legutóbb: ügynökönként az utolsó beszélgetés. */
    private val lastChat = mutableMapOf<String, String>()

    fun openPanel(id: String, arg: String = "") {
        panelArg = arg
        panel = id
    }

    fun closePanel() {
        panel = null
        panelArg = ""
    }

    /** Fülváltás: a másik fajta első ügynökére (vagy az utolsó használtra) vált. */
    fun selectTab(kind: String) {
        if (tab == kind) return
        tab = kind
        val list = Db.agents.filter { it.kind == kind }
        val target = list.firstOrNull { it.id == agentId } ?: list.firstOrNull()
        if (target != null) selectAgent(target.id) else {
            agentId = if (kind == "bit") Db.BIT_ID else Db.BYTE_ID
            currentChatId = null
        }
    }

    /** Ügynök kiválasztása: az adott ügynök utolsó (vagy legutóbb használt) beszélgetése nyílik meg. */
    fun selectAgent(id: String) {
        val a = Db.agent(id) ?: return
        currentChatId?.let { cid -> Db.chat(cid)?.let { lastChat[it.agentId] = cid } }
        agentId = id
        tab = a.kind
        val remembered = lastChat[id]?.takeIf { Db.chat(it) != null }
        val latest = Db.chatsOf(id).maxByOrNull { it.updatedAt }
        currentChatId = remembered ?: latest?.id
        pendingPlanMode = null
    }

    /** Új beszélgetés a kiválasztott ügynökkel. Ha az aktuális még üres, azt használja. */
    fun newChat() {
        val cur = currentChatId?.let { Db.chat(it) }
        if (cur != null && cur.agentId == agentId && cur.messages.isEmpty()) return
        val c = Db.newChat(agentId)
        if (pendingPlanMode != null) Db.saveChat(c.copy(planMode = pendingPlanMode))
        currentChatId = c.id
    }

    /** Az aktuális beszélgetés, vagy ha még nincs, egy most létrehozott. */
    fun ensureChat(): Conversation {
        val cur = currentChatId?.let { Db.chat(it) }
        if (cur != null) return cur
        var c = Db.newChat(agentId)
        val pm = pendingPlanMode
        if (pm != null) {
            c = c.copy(planMode = pm)
            Db.saveChat(c)
        }
        currentChatId = c.id
        return c
    }

    /** Beszélgetés megnyitása (pl. keresésből, feladatból, értesítésből). */
    fun openChat(chatId: String) {
        val c = Db.chat(chatId) ?: return
        agentId = c.agentId
        tab = Db.agent(c.agentId)?.kind ?: tab
        currentChatId = chatId
        lastChat[c.agentId] = chatId
        panel = null
    }

    /** Beszélgetés törlése után az aktuális mutató igazítása. */
    fun afterDeleteChat(chatId: String) {
        if (currentChatId == chatId) currentChatId = Db.chatsOf(agentId).maxByOrNull { it.updatedAt }?.id
        lastChat.values.removeAll { it == chatId }
    }
}

/**
 * A rendszer fájlválasztójának eredménye. A MainActivity a kiválasztott fájlt a TreeAI saját
 * mappájába másolja, majd a „cél” (purpose) alapján ide adja át: az „attach” a chat mellékletei
 * közé kerül, minden más célt a megfelelő panel tölt fel (pl. „fk” = fájltudás, „files” = munkaterület).
 */
object Picker {
    var onPicked: ((String, java.io.File) -> Unit)? = null
}

/**
 * A rendszer mappaválasztójának (Storage Access Framework) eredménye: a MainActivity a
 * kiválasztott fa-URI-t adja át a célnak (purpose). A mappafigyelő panel ezen keresztül kapja meg.
 */
object FolderPicker {
    var onPicked: ((String, android.net.Uri) -> Unit)? = null
    /** Minden mappaválasztásnál meghívódik (a fájlmegnyitó archívum-kibontása ezt használja). */
    var onAny: ((String, android.net.Uri) -> Unit)? = null
}
/**
 * A rendszer „Mentés másként” választójának eredménye (Storage Access Framework, ACTION_CREATE_DOCUMENT).
 * A cél (purpose) mondja meg, melyik művelet kérte; az URI null, ha a felhasználó mégse nyomta.
 */
object SavePicker {
    var onSaved: ((String, android.net.Uri?) -> Unit)? = null
}
