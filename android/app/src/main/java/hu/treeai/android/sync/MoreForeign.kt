package hu.treeai.android.sync

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Kv
import kotlinx.serialization.json.*

/**
 * 0.5.1 – a másik eszközről (laptopról) szinkronizált adatok tárolója: projektek nyilvántartása,
 * megnyitott fájlok, szerkesztő-dokumentumok, visszavonás-napló, statisztika, WebPages / Játékok /
 * TreeD / TreeApps nyilvántartás. Ezek a telefonon csak megjelenítésre vannak (a helyi adatokat nem
 * írják felül), és változtatás nélkül, ugyanazzal a tartalommal kerülnek vissza a felhőbe – így nem
 * indul felesleges oda-vissza írás (nincs ping-pong).
 *
 * Tárolás: SharedPreferences (Kv) egyetlen JSON értékben, hogy a szinkron ne veszítsen adatot.
 * A tesztek a [readFn]/[writeFn] hookokkal memóriabeli tárolót adhatnak.
 */
object MoreForeign {
    const val KEY = "moreForeign.v1"
    private var cache: MutableMap<String, MutableMap<String, CloudMore.Local>>? = null
    /** Csak a teszthez: a Kv helyett ezt a két függvényt használja. */
    internal var readFn: (String) -> String = { Kv.get(KEY, "") }
    internal var writeFn: (String) -> Unit = { Kv.put(KEY, it) }
    /** Változásszámláló: a felület ezt figyelve frissíti a „Más eszközről” blokkot. */
    var rev by mutableStateOf(0L); private set

    private fun load(): MutableMap<String, MutableMap<String, CloudMore.Local>> {
        cache?.let { return it }
        val out = LinkedHashMap<String, MutableMap<String, CloudMore.Local>>()
        val raw = runCatching { readFn(KEY) }.getOrDefault("")
        if (raw.isNotBlank()) {
            runCatching {
                val root = AppJson.parseToJsonElement(raw).jsonObject
                val items = root["items"]?.jsonObject ?: buildJsonObject { }
                for ((item, rows) in items) {
                    val m = LinkedHashMap<String, CloudMore.Local>()
                    for ((id, v) in (rows as? JsonObject) ?: buildJsonObject { }) {
                        val o = v as? JsonObject ?: continue
                        val at = o["updatedAt"]?.jsonPrimitive?.longOrNull ?: 0L
                        val data = (o["data"] as? JsonObject) ?: buildJsonObject { }
                        m[id] = CloudMore.Local(id, at, data)
                    }
                    if (m.isNotEmpty()) out[item] = m
                }
            }
        }
        cache = out
        return out
    }

    private fun persist() {
        val items = load()
        val root = buildJsonObject {
            put("version", 1)
            put("items", buildJsonObject {
                for ((item, rows) in items) put(item, buildJsonObject {
                    for ((id, r) in rows) put(id, buildJsonObject { put("updatedAt", r.updatedAt); put("data", r.data) })
                })
            })
        }
        runCatching { writeFn(root.toString()) }
        rev++
    }

    /** A másik eszköz rekordjai az adott típusból (a szinkron „helyi” listájába is ezek mennek). */
    fun list(item: String): List<CloudMore.Local> = load()[item]?.values?.toList() ?: emptyList()

    fun all(): Map<String, List<CloudMore.Local>> = load().mapValues { (_, m) -> m.values.toList() }

    /** Eltesz egy rekordot a másik eszközről. Ha semmi nem változott, hamisat ad (nincs felesleges írás). */
    fun put(item: String, id: String, data: JsonObject, updatedAt: Long): Boolean {
        if (item.isBlank() || id.isBlank()) return false
        val rows = load().getOrPut(item) { LinkedHashMap() }
        val cur = rows[id]
        if (cur != null && cur.updatedAt == updatedAt && cur.data == data) return false
        rows[id] = CloudMore.Local(id, updatedAt, data)
        persist()
        return true
    }

    fun del(item: String, id: String): Boolean {
        val rows = load()[item] ?: return false
        if (!rows.containsKey(id)) return false
        rows.remove(id)
        if (rows.isEmpty()) load().remove(item)
        persist()
        return true
    }

    /** Törlés a felületről (a helyi adatokat nem érinti). */
    fun clear() { cache = LinkedHashMap(); persist() }

    /** Teszthez: a gyorsítótár eldobása (a következő hívás újraolvas). */
    internal fun reset() { cache = null; rev = 0L }
}
