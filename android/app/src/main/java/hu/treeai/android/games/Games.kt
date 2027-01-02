package hu.treeai.android.games
import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.pages.Pages
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.FirestoreClient

/**
 * TreeAI Android – Játékok stúdió (0.4.3 / 1.0.12).
 *
 * A játékokat a laptopon építi az AI a Játékok stúdióval (2D HTML5 vagy 3D Three.js), külön
 * munkamappában, és a laptopos `publish_game` teszi közzé ugyanabba a Firestore gyűjteménybe,
 * mint a weboldalakat: `treeaiPages/<id>` leíró dokumentum `kind = "game"` mezővel (plusz
 * genre, mode, emoji, accent, accent2, gameId) + `treeaiPages/<id>/chunks/<i>` darabok.
 * A megjelenítést a Hostingon lévő statikus betöltő végzi: https://treeai-app.web.app/pages/<id>
 *
 * A telefon itt OLVAS: a közzétett játékokat listázza, és teljes képernyős WebView-ban
 * játssza (érintésre is). A játék készítése és szerkesztése a laptopon (vagy távoli elérésen át).
 */
data class Game(
    val id: String,
    val title: String,
    val description: String,
    val url: String,
    val genre: String,
    /** "3d" vagy "2d" */
    val mode: String,
    val emoji: String,
    /** "#rrggbb" – a borító színátmenetének két vége */
    val accent: String,
    val accent2: String,
    val version: Int,
    val updatedAt: Long,
    val publishedAt: Long,
    val size: Long,
    val owner: String,
    val uid: String,
    /** Igaz, ha a saját (a szinkronkódból számolt) tulajdonosjelölőhöz tartozik, vagy nincs megadva szinkronkód. */
    val mine: Boolean = true
) {
    val is3d: Boolean get() = mode == "3d"
}

object Games {
    const val COLLECTION = Pages.COLLECTION
    const val KIND = "game"
    const val DEFAULT_ACCENT = "#0b1d4d"
    const val DEFAULT_ACCENT2 = "#7ff0ff"

    /** A játék nyilvános címe – ugyanaz a Hosting betöltő, mint a weboldalaknál. */
    fun playUrl(id: String): String = Pages.publicUrl(id)

    /** Egy Firestore dokumentumból játék lesz – csak a közzétett, kind = "game" dokumentumok. */
    fun fromDoc(d: FsDoc, syncCode: String = ""): Game? {
        val p = Pages.fromDoc(d, syncCode) ?: return null
        if (!p.isGame) return null
        val id = p.id
        return Game(
            id = id,
            title = p.title.ifBlank { id },
            description = p.description,
            url = playUrl(id),
            genre = p.genre.ifBlank { "Játék" },
            mode = if (p.mode == "3d") "3d" else "2d",
            emoji = p.emoji.ifBlank { if (p.mode == "3d") "🧊" else "🎮" }.take(4),
            accent = if (isHex(p.accent)) p.accent else DEFAULT_ACCENT,
            accent2 = if (isHex(p.accent2)) p.accent2 else DEFAULT_ACCENT2,
            version = p.version,
            updatedAt = p.updatedAt,
            publishedAt = p.publishedAt,
            size = p.size,
            owner = p.owner,
            uid = p.uid,
            mine = p.mine
        )
    }

    /**
     * A látható játékok: a közzétettek. Sorrend: a sajátok (a szinkronkódból számolt
     * tulajdonosjelölő egyezik, vagy nincs szinkronkód), utána a jelölés nélkül közzétettek,
     * végül az idegen tulajdonosúak – csoporton belül a legutóbb frissített elöl.
     */
    fun visible(docs: List<FsDoc>, syncCode: String = ""): List<Game> {
        val hash = Pages.ownerHash(syncCode)
        val games = docs.mapNotNull { fromDoc(it, syncCode) }
        fun rank(g: Game): Int = when {
            hash.isEmpty() || g.owner == hash -> 0
            g.owner.isEmpty() -> 1
            else -> 2
        }
        return games.sortedWith(
            compareBy<Game> { rank(it) }.thenByDescending { maxOf(it.updatedAt, it.publishedAt) }
        )
    }

    /** Közzétett játékok lekérése a Firestore-ból (a treeaiPages kollekcióból, kind = "game" szűréssel). */
    fun list(client: FirestoreClient, syncCode: String = ""): List<Game> =
        visible(client.listPath(COLLECTION, pageSize = 100), syncCode)

    /** Keresés a címben, a műfajban és a leírásban (kis-nagybetűtől független). */
    fun search(games: List<Game>, query: String): List<Game> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return games
        return games.filter {
            it.title.lowercase().contains(q) || it.genre.lowercase().contains(q) || it.description.lowercase().contains(q)
        }
    }

    /** Emberi összefoglaló a kártyához: „v3 · 148 kB · közzétéve 2 perce”. */
    fun metaLine(g: Game): String {
        val parts = ArrayList<String>()
        if (g.version > 0) parts.add("v${g.version}")
        if (g.size > 0) parts.add(fmtBytes(g.size))
        if (g.publishedAt > 0) parts.add("közzétéve " + fmtRelative(g.publishedAt))
        else if (g.updatedAt > 0) parts.add("frissítve " + fmtRelative(g.updatedAt))
        return parts.joinToString(" · ")
    }

    /** A műfaj és a technológia jelvénye: „3D · Three.js” vagy „2D · HTML5”. */
    fun modeBadge(g: Game): String = if (g.is3d) "3D · Three.js" else "2D · HTML5"

    /** A megosztandó szöveg: cím + műfaj + URL. */
    fun shareText(g: Game): String =
        if (g.description.isNotBlank()) "${g.title} (${g.genre})\n${g.description}\n${g.url}"
        else "${g.title} (${g.genre})\n${g.url}"

    /** A lista feletti összegzés: „3 játék · 2 saját · 1 3D”. */
    fun countLine(games: List<Game>, syncCode: String = ""): String {
        if (games.isEmpty()) return "0 játék"
        val d3 = games.count { it.is3d }
        val mine = games.count { it.mine }
        val sb = StringBuilder("${games.size} játék")
        if (syncCode.isNotBlank() && mine > 0) sb.append(" · $mine saját")
        if (d3 > 0) sb.append(" · $d3 3D")
        return sb.toString()
    }

    private fun isHex(s: String): Boolean = Regex("^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$").matches(s)

    /**
     * "#rrggbb" (vagy "#rgb") -> 0xFFRRGGBB ARGB szín, érvénytelen értéknél a megadott tartalék.
     * A Compose Color(...) és az Android Color.parseColor egyaránt ezt várja.
     */
    fun argb(hex: String, fallback: Long = 0xFF0B1D4D): Long {
        if (!isHex(hex)) return fallback
        val h = hex.substring(1)
        val full = when (h.length) {
            3 -> "" + h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
            6 -> h
            else -> h.substring(0, 6)
        }
        val v = full.toLong(16)
        return 0xFF000000L or v
    }
}
