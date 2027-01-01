package hu.treeai.android.pages

import hu.treeai.android.core.sha256
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.FirestoreClient

/**
 * TreeAI Android – WebPages (1.0.10).
 *
 * A weboldalakat a laptopon építi az AI (Documents/TreeAI/Pages/<id>/), és a laptopos
 * `publish_page` tölti fel a Firebase Firestore-ba: `treeaiPages/<id>` leíró dokumentum
 * (cím, leírás, verzió, darabszám, állapot) + `treeaiPages/<id>/chunks/<i>` darabok.
 * A megjelenítést a Hostingon lévő statikus betöltő végzi: https://treeai-app.web.app/pages/<id>
 *
 * A telefon itt csak OLVAS: a közzétett oldalakat listázza, megnyitja a böngészőben vagy
 * a beépített előnézetben. A szerkesztés a laptopon (vagy távoli elérésen át) történik.
 *
 * 1.0.15: a telefonról is lehet közzétenni (lásd Publish.kt + PhonePub.kt) – weboldalt, játékot
 * és TreeAppot (kind = "app"). A közzététel ugyanabba a gyűjteménybe és ugyanabban a formátumban megy.
 */
data class WebPage(
    val id: String,
    val title: String,
    val description: String,
    val url: String,
    val version: Int,
    val published: Boolean,
    val updatedAt: Long,
    val publishedAt: Long,
    val size: Long,
    val chunks: Int,
    val owner: String,
    val uid: String,
    /** Igaz, ha a saját (a szinkronkódból számolt) tulajdonosjelölőhöz tartozik, vagy nincs megadva szinkronkód. */
    val mine: Boolean = true,
    /** 0.4.3 / 1.0.12: a Játékok stúdió közzétett játékai ugyanebben a gyűjteményben vannak, kind = "game". */
    val kind: String = "",
    val genre: String = "",
    val mode: String = "",
    val emoji: String = "",
    val accent: String = "",
    val accent2: String = "",
    val gameId: String = "",
    /** 0.4.4 / 1.0.13: a TreeD stúdió közzétett 3D modelljei is itt vannak, kind = "treed". */
    val tdType: String = "",
    val treedId: String = "",
    val triangles: Int = 0,
    /** 0.4.6 / 1.0.15: a TreeApps stúdió közzétett appjai, kind = "app". */
    val appId: String = "",
    val appName: String = "",
    val screens: Int = 0
) {
    /** Igaz, ha ez egy közzétett játék (a Játékok stúdióból), nem weboldal. */
    val isGame: Boolean get() = kind == "game"
    /** Igaz, ha ez egy közzétett 3D modell (a TreeD stúdióból), nem weboldal. */
    val isTreed: Boolean get() = kind == "treed"
    /** Igaz, ha ez egy közzétett TreeApp (a TreeApps stúdióból), nem weboldal. */
    val isApp: Boolean get() = kind == "app"
}

object Pages {
    const val COLLECTION = "treeaiPages"
    const val SITE_BASE = "https://treeai-app.web.app"
    const val PAGES_ROUTE = "/pages/"

    fun publicUrl(id: String): String = "$SITE_BASE$PAGES_ROUTE$id"

    private fun hex(b: ByteArray): String {
        val sb = StringBuilder(b.size * 2)
        for (x in b) sb.append(String.format("%02x", x.toInt() and 0xff))
        return sb.toString()
    }

    /**
     * A laptopos pages.js `ownerTag()`-jával pontosan egyező tulajdonosjelölő:
     * sha256("treeai-pages|" + szinkronkód) első 24 hex karaktere. Üres kódnál üres.
     */
    fun ownerHash(syncCode: String): String {
        val code = syncCode.trim()
        if (code.isEmpty()) return ""
        return hex(sha256("treeai-pages|$code")).take(24)
    }

    /** Egy Firestore dokumentumból oldal lesz – csak a közzétett oldalak láthatók a telefonon. */
    fun fromDoc(d: FsDoc, syncCode: String = ""): WebPage? {
        val id = d.id.ifBlank { d.str("id") ?: "" }
        if (id.isBlank()) return null
        if (d.bool("published") != true) return null
        val hash = ownerHash(syncCode)
        val owner = d.str("owner") ?: ""
        val mine = hash.isEmpty() || owner == hash
        return WebPage(
            id = id,
            title = (d.str("title") ?: "").ifBlank { id },
            description = d.str("description") ?: "",
            url = publicUrl(id),
            version = d.long("version")?.toInt() ?: 0,
            published = true,
            updatedAt = d.long("updatedAt") ?: 0L,
            publishedAt = d.long("publishedAt") ?: 0L,
            size = d.long("size") ?: 0L,
            chunks = d.long("chunks")?.toInt() ?: 0,
            owner = owner,
            uid = d.str("uid") ?: "",
            mine = mine,
            kind = d.str("kind") ?: "",
            genre = d.str("genre") ?: "",
            mode = d.str("mode") ?: "",
            emoji = d.str("emoji") ?: "",
            accent = d.str("accent") ?: "",
            accent2 = d.str("accent2") ?: "",
            gameId = d.str("gameId") ?: "",
            tdType = d.str("tdType") ?: "",
            treedId = d.str("treedId") ?: "",
            triangles = d.long("triangles")?.toInt() ?: 0,
            appId = d.str("appId") ?: "",
            appName = d.str("appName") ?: "",
            screens = d.long("screens")?.toInt() ?: 0
        )
    }

    /**
     * A látható oldalak: a közzétettek. Sorrend: a sajátok (a szinkronkódból számolt
     * tulajdonosjelölő egyezik, vagy nincs szinkronkód), utána a jelölés nélkül közzétettek,
     * végül az idegen tulajdonosúak – csoporton belül a legutóbb frissített elöl.
     */
    fun visible(docs: List<FsDoc>, syncCode: String = ""): List<WebPage> {
        val hash = ownerHash(syncCode)
        // 0.4.3: a közzétett játékok (kind = "game") a Játékok panelen látszanak, nem a WebPages listában.
        // 0.4.4: ugyanígy a TreeD 3D modelljei (kind = "treed") a TreeD panelen.
        // 0.4.6: és a TreeApps appok (kind = "app") a TreeApps panelen.
        val pages = docs.mapNotNull { fromDoc(it, syncCode) }.filter { !it.isGame && !it.isTreed && !it.isApp }
        fun rank(p: WebPage): Int = when {
            hash.isEmpty() || p.owner == hash -> 0
            p.owner.isEmpty() -> 1
            else -> 2
        }
        return pages.sortedWith(
            compareBy<WebPage> { rank(it) }.thenByDescending { maxOf(it.updatedAt, it.publishedAt) }
        )
    }

    /** Közzétett oldalak lekérése a Firestore-ból (nyilvános olvasás, anonim bejelentkezéssel). */
    fun list(client: FirestoreClient, syncCode: String = ""): List<WebPage> =
        visible(client.listPath(COLLECTION, pageSize = 100), syncCode)

    /** Emberi összefoglaló a kártyához: „v3 · 2 darab · 148 kB”. */
    fun metaLine(p: WebPage): String {
        val parts = ArrayList<String>()
        if (p.version > 0) parts.add("v${p.version}")
        if (p.size > 0) parts.add(hu.treeai.android.core.fmtBytes(p.size))
        if (p.publishedAt > 0) parts.add("közzétéve " + hu.treeai.android.core.fmtRelative(p.publishedAt))
        else if (p.updatedAt > 0) parts.add("frissítve " + hu.treeai.android.core.fmtRelative(p.updatedAt))
        return parts.joinToString(" · ")
    }

    /** A megosztandó szöveg: cím + URL. */
    fun shareText(p: WebPage): String = if (p.description.isNotBlank()) "${p.title}\n${p.description}\n${p.url}" else "${p.title}\n${p.url}"
}
