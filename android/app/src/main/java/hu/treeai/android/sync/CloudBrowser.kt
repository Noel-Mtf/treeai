package hu.treeai.android.sync

import hu.treeai.android.core.AppJson
import hu.treeai.android.data.BrowserStore
import hu.treeai.android.data.Db
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.RelayCrypto
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.nio.charset.StandardCharsets

/**
 * A beépített böngésző adatainak titkosított szinkronja (1.0.18) – a laptopos
 * src/main/browser-sync.js párja, ugyanazzal a szobával, kulccsal és formátummal:
 *   treeaiNotes/{syncId}/browser/{history,bookmarks,settings,passwords}, encVersion 2, ct = AES-256-GCM(JSON)
 * A jelszavak a borítékon belül nyíltak, kívül titkosítottak: a szerver és az AI sem látja őket.
 */
object CloudBrowser {
    const val ENC_VERSION = 2L
    const val DIR = "browser"
    private const val STATE_FILE = "browser-sync-state.json"
    val ITEMS = listOf("history", "bookmarks", "settings", "passwords")

    data class SyncResult(val pushed: Int = 0, val pulled: Int = 0, val changed: List<String> = emptyList(), val error: String = "")
    data class Entry(val at: Long = 0L, val sig: String = "", val raw: String = "")

    private data class Remote(val at: Long, val rev: Long, val device: String, val updateTime: String?, val payload: JsonObject)

    fun syncId(code: String): String = CloudNotes.syncId(code)
    fun path(code: String): String = "treeaiNotes/${syncId(code)}/$DIR"
    fun key(code: String): ByteArray = CloudNotes.key(code)

    private fun stateFile(): File = File(Db.root, STATE_FILE)

    fun loadState(): Map<String, Entry> {
        return runCatching {
            val f = stateFile()
            if (!f.exists()) return emptyMap()
            val o = AppJson.parseToJsonElement(f.readText(StandardCharsets.UTF_8)).jsonObject
            val items = o["items"] as? JsonObject ?: return emptyMap()
            items.mapNotNull { (k, v) ->
                val e = v as? JsonObject ?: return@mapNotNull null
                k to Entry(
                    e["at"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0L,
                    e["sig"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                    e["raw"]?.jsonPrimitive?.contentOrNull.orEmpty()
                )
            }.toMap()
        }.getOrDefault(emptyMap())
    }

    fun saveState(map: Map<String, Entry>) {
        runCatching {
            val o = buildJsonObject {
                put("items", buildJsonObject { for ((k, e) in map) put(k, buildJsonObject { put("at", e.at); put("sig", e.sig); put("raw", e.raw) }) })
            }
            stateFile().parentFile?.mkdirs()
            stateFile().writeText(o.toString(), StandardCharsets.UTF_8)
        }
    }

    fun resetState() { runCatching { stateFile().delete() } }

    private fun sigOf(p: JsonObject): String = CloudChats.hashOf(p)

    /** A távoli dokumentumok feloldása (az ismeretlen encVersion vagy hiányzó ct hibát jelez, ahogy a laptopon). */
    fun decodeRemote(docId: String, ct: String, code: String): JsonObject {
        return AppJson.parseToJsonElement(RelayCrypto.open(ct, key(code))).jsonObject
    }

    private fun fields(payload: JsonObject, at: Long, rev: Long, code: String, device: String): Map<String, Any?> = mapOf(
        "id" to "", "updatedAt" to at, "rev" to rev, "deleted" to false,
        "device" to device, "encVersion" to ENC_VERSION, "ct" to RelayCrypto.seal(payload.toString(), key(code))
    )

    /**
     * Szinkron egy kóddal: mind a négy elemet (előzmény, könyvjelző, beállítás, jelszó) átnézi.
     * A laptopos szabály: ha helyben nem változott semmi, a távolit hozzuk; ha változott és
     * frissebb, feltoljuk; különben a távolit olvasztjuk be.
     */
    fun sync(fs: FirestoreClient = FirestoreClient(), code: String, device: String = "android"): SyncResult {
        if (code.isBlank()) return SyncResult(error = "Nincs megadva szinkronkód.")
        return try {
            val p = path(code)
            val state = loadState().toMutableMap()
            val docs = fs.listPath(p, pageSize = 20, maxPages = 1).associateBy { it.str("id") ?: it.id }
            var pushed = 0; var pulled = 0
            val changed = ArrayList<String>()
            for (item in ITEMS) {
                val local = BrowserStore.buildSyncItem(item)
                val localSig = sigOf(local)
                val st = state[item] ?: Entry()
                val doc = docs[item]
                val remote: Remote? = if (doc != null) {
                    val ct = doc.str("ct") ?: ""
                    if (ct.isBlank()) throw IllegalStateException("A böngésző-szinkron dokumentum ($item) titkosított tartalma hiányzik.")
                    val enc = doc.long("encVersion") ?: 0L
                    if (enc != ENC_VERSION) throw IllegalStateException("Ismeretlen browser-sync encVersion: $enc")
                    val payload = decodeRemote(item, ct, code)
                    Remote(doc.long("updatedAt") ?: 0L, doc.long("rev") ?: 0L, doc.str("device") ?: "", doc.updateTime, payload)
                } else null
                val now = System.currentTimeMillis()
                if (remote == null) {
                    fs.setPath(p, item, fields(local, now, 1, code, device), null)
                    state[item] = Entry(now, localSig, local.toString()); pushed++
                    continue
                }
                val remoteSig = sigOf(remote.payload)
                if (st.sig.isNotBlank() && st.sig == localSig) {
                    if (remoteSig == localSig) continue
                    val n = BrowserStore.applySyncItem(item, remote.payload)
                    state[item] = Entry(remote.at, remoteSig, remote.payload.toString())
                    if (n > 0 || remoteSig != localSig) { pulled++; changed.add(item) }
                    continue
                }
                if (remote.at > st.at) {
                    val n = BrowserStore.applySyncItem(item, remote.payload)
                    state[item] = Entry(remote.at, remoteSig, remote.payload.toString())
                    if (n > 0) { pulled++; changed.add(item) }
                    continue
                }
                val at = maxOf(now, remote.at + 1)
                fs.setPath(p, item, fields(local, at, remote.rev + 1, code, device), remote.updateTime?.let { mapOf("updateTime" to it) })
                state[item] = Entry(at, localSig, local.toString()); pushed++
            }
            saveState(state)
            SyncResult(pushed = pushed, pulled = pulled, changed = changed)
        } catch (e: Exception) {
            SyncResult(error = e.message ?: e.javaClass.simpleName)
        }
    }
}
