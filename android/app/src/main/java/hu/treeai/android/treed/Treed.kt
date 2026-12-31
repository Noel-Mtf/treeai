package hu.treeai.android.treed

import hu.treeai.android.core.fmtBytes
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.pages.Pages
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.FirestoreClient

/**
 * TreeAI Android – TreeD 3D stúdió (0.4.4 / 1.0.13).
 *
 * A 3D modelleket a laptopon építi az AI a TreeD stúdióval (Three.js jelenet, saját forgatható
 * néző), külön munkamappában, és a laptopos `publish_3d` teszi közzé ugyanabba a Firestore
 * gyűjteménybe, mint a weboldalakat: `treeaiPages/<id>` leíró dokumentum `kind = "treed"` mezővel
 * (plusz tdType, treedId, triangles, emoji, accent, accent2) + `treeaiPages/<id>/chunks/<i>`
 * darabok. A megjelenítést a Hostingon lévő statikus betöltő végzi:
 * https://treeai-app.web.app/pages/<id> – a néző érintéssel is forgatható.
 *
 * A telefon itt OLVAS: a közzétett 3D modelleket listázza, és a beépített 3D nézőben
 * (WebView) megmutatja. A készítés, az export (GLB/STL/3MF/OBJ) és a nyomtatás-ellenőrzés a laptopon.
 */
data class TreedModel(
    val id: String,
    val title: String,
    val description: String,
    val url: String,
    /** "web" (3D Web), "model" (3D modell) vagy "print" (3D nyomtatás) */
    val tdType: String,
    val emoji: String,
    /** "#rrggbb" – a borító színátmenetének két vége */
    val accent: String,
    val accent2: String,
    val triangles: Int,
    val version: Int,
    val updatedAt: Long,
    val publishedAt: Long,
    val size: Long,
    val owner: String,
    val uid: String,
    /** Igaz, ha a saját (a szinkronkódból számolt) tulajdonosjelölőhöz tartozik, vagy nincs megadva szinkronkód. */
    val mine: Boolean = true
) {
    val isWeb: Boolean get() = tdType == "web"
    val isPrint: Boolean get() = tdType == "print"
}

object Treed {
    const val COLLECTION = Pages.COLLECTION
    const val KIND = "treed"
    const val TYPE_WEB = "web"
    const val TYPE_MODEL = "model"
    const val TYPE_PRINT = "print"
    const val DEFAULT_ACCENT = "#1a1050"
    const val DEFAULT_ACCENT2 = "#b28bff"

    /** A típus rövid jelvénye a kártyán: „3D Web”, „3D modell”, „3D nyomtatás”. */
    fun typeLabel(t: String): String = when (t) {
        TYPE_WEB -> "3D Web"
        TYPE_PRINT -> "3D nyomtatás"
        else -> "3D modell"
    }

    /** A típus hosszabb leírása (a laptopos TreeD stúdióval egyezően). */
    fun typeLine(t: String): String = when (t) {
        TYPE_WEB -> "3D Web – interaktív oldal"
        TYPE_PRINT -> "3D Nyomtatás – STL / 3MF"
        else -> "3D Modell – forgatható tárgy"
    }

    /** A típushoz tartozó alap emoji és színpár (a laptopos treed.js TYPE_EMOJI / TYPE_ACCENT értékei). */
    fun defaultEmoji(t: String): String = when (t) {
        TYPE_WEB -> "🌐"
        TYPE_PRINT -> "🖨️"
        else -> "🧊"
    }

    fun defaultAccent(t: String): String = when (t) {
        TYPE_WEB -> "#0b2a4d"
        TYPE_PRINT -> "#0e3a2c"
        else -> "#1a1050"
    }

    fun defaultAccent2(t: String): String = when (t) {
        TYPE_WEB -> "#5cd6ff"
        TYPE_PRINT -> "#5cffb0"
        else -> "#b28bff"
    }

    /** A modell nyilvános címe – ugyanaz a Hosting betöltő (3D néző), mint a weboldalaknál. */
    fun viewUrl(id: String): String = Pages.publicUrl(id)

    private fun normType(t: String): String = when (t) {
        TYPE_WEB, TYPE_MODEL, TYPE_PRINT -> t
        else -> TYPE_MODEL
    }

    /** Egy Firestore dokumentumból 3D modell lesz – csak a közzétett, kind = "treed" dokumentumok. */
    fun fromDoc(d: FsDoc, syncCode: String = ""): TreedModel? {
        val p = Pages.fromDoc(d, syncCode) ?: return null
        if (!p.isTreed) return null
        val id = p.id
        val type = normType(p.tdType)
        return TreedModel(
            id = id,
            title = p.title.ifBlank { id },
            description = p.description,
            url = viewUrl(id),
            tdType = type,
            emoji = p.emoji.ifBlank { defaultEmoji(type) }.take(4),
            accent = if (isHex(p.accent)) p.accent else defaultAccent(type),
            accent2 = if (isHex(p.accent2)) p.accent2 else defaultAccent2(type),
            triangles = if (p.triangles > 0) p.triangles else 0,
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
     * A látható 3D modellek: a közzétettek. Sorrend: a sajátok (a szinkronkódból számolt
     * tulajdonosjelölő egyezik, vagy nincs szinkronkód), utána a jelölés nélkül közzétettek,
     * végül az idegen tulajdonosúak – csoporton belül a legutóbb frissített elöl.
     */
    fun visible(docs: List<FsDoc>, syncCode: String = ""): List<TreedModel> {
        val hash = Pages.ownerHash(syncCode)
        val models = docs.mapNotNull { fromDoc(it, syncCode) }
        fun rank(m: TreedModel): Int = when {
            hash.isEmpty() || m.owner == hash -> 0
            m.owner.isEmpty() -> 1
            else -> 2
        }
        return models.sortedWith(
            compareBy<TreedModel> { rank(it) }.thenByDescending { maxOf(it.updatedAt, it.publishedAt) }
        )
    }

    /** Közzétett 3D modellek lekérése a Firestore-ból (a treeaiPages kollekcióból, kind = "treed" szűréssel). */
    fun list(client: FirestoreClient, syncCode: String = ""): List<TreedModel> =
        visible(client.listPath(COLLECTION, pageSize = 100), syncCode)

    /** Keresés a címben, a típusban és a leírásban (kis-nagybetűtől független). */
    fun search(models: List<TreedModel>, query: String): List<TreedModel> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return models
        return models.filter {
            it.title.lowercase().contains(q) || typeLabel(it.tdType).lowercase().contains(q) ||
                it.description.lowercase().contains(q)
        }
    }

    /** Ezres csoportosítás szóközzel: 12345 -> „12 345”. */
    fun fmtInt(n: Int): String {
        if (n < 0) return "-" + fmtInt(-n)
        val s = n.toString()
        val sb = StringBuilder()
        for ((i, c) in s.withIndex()) {
            if (i > 0 && (s.length - i) % 3 == 0) sb.append(' ')
            sb.append(c)
        }
        return sb.toString()
    }

    /** Emberi összefoglaló a kártyához: „v3 · 2.4 MB · 12 345 háromszög · közzétéve 2 perce”. */
    fun metaLine(m: TreedModel): String {
        val parts = ArrayList<String>()
        if (m.version > 0) parts.add("v${m.version}")
        if (m.size > 0) parts.add(fmtBytes(m.size))
        if (m.triangles > 0) parts.add("${fmtInt(m.triangles)} háromszög")
        if (m.publishedAt > 0) parts.add("közzétéve " + fmtRelative(m.publishedAt))
        else if (m.updatedAt > 0) parts.add("frissítve " + fmtRelative(m.updatedAt))
        return parts.joinToString(" · ")
    }

    /** A megosztandó szöveg: cím + típus + leírás + URL. */
    fun shareText(m: TreedModel): String {
        val head = "${m.title} (${typeLabel(m.tdType)})"
        return if (m.description.isNotBlank()) "$head\n${m.description}\n${m.url}" else "$head\n${m.url}"
    }

    /** A lista feletti összegzés: „4 modell · 3 saját · 1 nyomtatható”. */
    fun countLine(models: List<TreedModel>, syncCode: String = ""): String {
        if (models.isEmpty()) return "0 modell"
        val print = models.count { it.isPrint }
        val mine = models.count { it.mine }
        val sb = StringBuilder("${models.size} modell")
        if (syncCode.isNotBlank() && mine > 0) sb.append(" · $mine saját")
        if (print > 0) sb.append(" · $print nyomtatható")
        return sb.toString()
    }

    private fun isHex(s: String): Boolean = Regex("^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$").matches(s)

    /**
     * "#rrggbb" (vagy "#rgb") -> 0xFFRRGGBB ARGB szín, érvénytelen értéknél a megadott tartalék.
     * A Compose Color(...) és az Android Color.parseColor egyaránt ezt várja.
     */
    fun argb(hex: String, fallback: Long = 0xFF1A1050L): Long {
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
