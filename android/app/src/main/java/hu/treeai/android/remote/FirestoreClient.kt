package hu.treeai.android.remote

import hu.treeai.android.core.AppJson
import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder

/** Egy Firestore dokumentum: azonosító + egyszerű kulcs-érték mezők. */
data class FsDoc(val id: String, val fields: Map<String, Any?>, val updateTime: String? = null) {
    fun str(k: String): String? = fields[k] as? String
    fun long(k: String): Long? = (fields[k] as? Number)?.toLong()
    fun bool(k: String): Boolean? = fields[k] as? Boolean
}

class FirestoreException(val status: Int, message: String) : Exception(message)

/**
 * Firestore REST kliens anonim (névtelen) Firebase bejelentkezéssel – nem kell hozzá
 * Firebase SDK és google-services.json. A desktop relay.js ugyanígy működik.
 */
class FirestoreClient(
    val projectId: String = PROJECT_ID,
    val apiKey: String = FIREBASE_API_KEY,
    val firestoreBase: String = FIRESTORE_BASE,
    val identityBase: String = IDENTITY_BASE,
    val tokenBase: String = TOKEN_BASE,
    val collection: String = COLLECTION,
    private val http: OkHttpClient = hu.treeai.android.llm.Llm.http
) {
    companion object {
        // Nyilvános Firebase webes konfig (nem titok – ugyanaz, ami a desktop appban is benne van).
        const val PROJECT_ID = "treeai-app"
        const val FIREBASE_API_KEY = "AIzaSyCw4vUbs9KDT4wMwtfyEK5zjB9XGe2Xqys"
        const val FIRESTORE_BASE = "https://firestore.googleapis.com"
        const val IDENTITY_BASE = "https://identitytoolkit.googleapis.com"
        const val TOKEN_BASE = "https://securetoken.googleapis.com"
        const val COLLECTION = "treeaiRelay"
        private val jsonMedia = "application/json; charset=utf-8".toMediaType()
        private val formMedia = "application/x-www-form-urlencoded".toMediaType()
    }

    @Volatile private var idToken: String? = null
    @Volatile private var refreshTok: String? = null
    @Volatile private var expiresAt: Long = 0L
    @Volatile private var uidVal: String = ""

    /** A bejelentkezett (névtelen) Firebase-fiók azonosítója – a közzétételi dokumentum `uid` mezőjéhez. */
    val currentUid: String get() = uidVal

    fun docsUrl(path: String): String =
        "$firestoreBase/v1/projects/$projectId/databases/(default)/documents/" + path.split("/").joinToString("/") { enc(it) }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    /* ------------------------------- hitelesítés ------------------------------ */

    @Volatile private var tokenSource: String = ""

    /**
     * 1.0.18: ha a felhasználó be van jelentkezve a TreeAI-fiókba Google-fiókkal, a Firestore is az ő
     * (névtelen helyett a Google-hoz kötött) Firebase-munkamenetével megy – így a saját szinkron- és
     * közzétételi adatai az ő Firebase-uid-jéhez tartoznak. Kijelentkezéskor automatikusan visszaáll
     * a névtelen mód. JVM-teszten (nincs Android SecretStore) csendben a névtelen utat használja.
     */
    @Synchronized
    fun ensureToken(force: Boolean = false) {
        val g = googleSession()
        val desired = if (g != null) "google" else "anon"
        val otherAccount = g != null && g.uid.isNotBlank() && uidVal.isNotBlank() && g.uid != uidVal && tokenSource == "google"
        if (tokenSource != desired || otherAccount) {
            idToken = null; refreshTok = null; expiresAt = 0L; tokenSource = desired
        }
        if (g != null) {
            if (!force && idToken != null && System.currentTimeMillis() < expiresAt - 60_000L) return
            val now = System.currentTimeMillis()
            if (idToken == null && g.idToken.isNotBlank() && g.expiresAt > now + 60_000L) {
                idToken = g.idToken
                if (g.uid.isNotBlank()) uidVal = g.uid
                expiresAt = g.expiresAt
                if (g.refreshToken.isNotBlank()) refreshTok = g.refreshToken
                return
            }
            if (refreshTok == null && g.refreshToken.isNotBlank()) refreshTok = g.refreshToken
            if (refreshTok != null) {
                try { refresh(); return } catch (e: Exception) { refreshTok = null }
            }
        }
        if (!force && idToken != null && System.currentTimeMillis() < expiresAt - 60_000L) return
        if (refreshTok != null) {
            try { refresh(); return } catch (e: Exception) { refreshTok = null }
        }
        signUpAnon()
    }

    /** A bejelentkezett Google-fiók munkamenete, ha van és használható (különben null). */
    private fun googleSession(): hu.treeai.android.account.AccountSession? = runCatching {
        hu.treeai.android.account.GoogleAccount.session()?.takeIf { hu.treeai.android.account.AccountRules.usable(it) }
    }.getOrNull()

    private fun signUpAnon() {
        val body = """{"returnSecureToken":true}""".toRequestBody(jsonMedia)
        val req = Request.Builder().url("$identityBase/v1/accounts:signUp?key=$apiKey").post(body).build()
        http.newCall(req).execute().use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) throw FirestoreException(r.code, "Anonim bejelentkezés hiba: ${text.take(200)}")
            val j = Json.parseToJsonElement(text).jsonObject
            idToken = j["idToken"]?.jsonPrimitive?.contentOrNull ?: throw FirestoreException(r.code, "Nincs idToken a válaszban.")
            refreshTok = j["refreshToken"]?.jsonPrimitive?.contentOrNull
            uidVal = j["localId"]?.jsonPrimitive?.contentOrNull ?: uidVal
            expiresAt = System.currentTimeMillis() + (j["expiresIn"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 3600L) * 1000L
        }
    }

    private fun refresh() {
        val rt = refreshTok ?: throw FirestoreException(401, "Nincs refresh token.")
        val body = "grant_type=refresh_token&refresh_token=${enc(rt)}".toRequestBody(formMedia)
        val req = Request.Builder().url("$tokenBase/v1/token?key=$apiKey").post(body).build()
        http.newCall(req).execute().use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) throw FirestoreException(r.code, "Token frissítés hiba: ${text.take(200)}")
            val j = Json.parseToJsonElement(text).jsonObject
            idToken = j["id_token"]?.jsonPrimitive?.contentOrNull ?: throw FirestoreException(r.code, "Nincs id_token a válaszban.")
            refreshTok = j["refresh_token"]?.jsonPrimitive?.contentOrNull ?: rt
            uidVal = j["user_id"]?.jsonPrimitive?.contentOrNull ?: uidVal
            expiresAt = System.currentTimeMillis() + (j["expires_in"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 3600L) * 1000L
        }
    }

    /* ------------------------------- HTTP mag -------------------------------- */

    private fun call(method: String, url: String, body: String? = null, contentType: okhttp3.MediaType = jsonMedia): Pair<Int, String> {
        ensureToken()
        var attempt = 0
        while (true) {
            attempt++
            val b = Request.Builder().url(url).header("Authorization", "Bearer ${idToken.orEmpty()}")
            if (body != null) {
                b.method(method, body.toRequestBody(contentType))
            } else {
                b.method(method, if (method == "GET" || method == "DELETE") null else "".toRequestBody(contentType))
            }
            http.newCall(b.build()).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (r.code == 401 && attempt == 1) {
                    try { ensureToken(true) } catch (e: Exception) { throw FirestoreException(401, "Hitelesítés sikertelen: ${e.message}") }
                } else {
                    return r.code to text
                }
            }
        }
    }

    /* ------------------------- átjáró (treeaiRelay) --------------------------- */

    fun list(room: String, dir: String, orderBy: String = "seq", pageSize: Int = 20): List<FsDoc> =
        listPath("$collection/${enc(room)}/${enc(dir)}", orderBy, pageSize)

    fun write(room: String, dir: String, docId: String, fields: Map<String, Any?>) =
        setPath("$collection/${enc(room)}/${enc(dir)}", docId, fields)

    fun remove(room: String, dir: String, docId: String) = deletePath("$collection/${enc(room)}/${enc(dir)}", docId)

    /* --------------------------- általános műveletek -------------------------- */

    /** path pl. "treeaiNotes/abc123/notes" (már kódolt részekkel vagy nyersen). */
    fun listPath(path: String, orderBy: String? = null, pageSize: Int = 100, maxPages: Int = 10): List<FsDoc> {
        val out = ArrayList<FsDoc>()
        var pageToken: String? = null
        var pages = 0
        do {
            val sb = StringBuilder("${docsUrl(path)}?pageSize=$pageSize")
            if (!orderBy.isNullOrBlank()) sb.append("&orderBy=${enc(orderBy)}")
            if (pageToken != null) sb.append("&pageToken=${enc(pageToken!!)}")
            val (code, text) = call("GET", sb.toString())
            if (code == 404) return out      // még nincs ilyen gyűjtemény
            if (code != 200) throw FirestoreException(code, "Firestore lista hiba ($code): ${text.take(200)}")
            val j = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull() ?: break
            (j["documents"] as? JsonArray)?.forEach { d ->
                val o = d as? JsonObject ?: return@forEach
                val name = o["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val fields = (o["fields"] as? JsonObject)?.mapValues { fromFs(it.value) } ?: emptyMap()
                out.add(FsDoc(name.substringAfterLast('/'), fields, o["updateTime"]?.jsonPrimitive?.contentOrNull))
            }
            pageToken = j["nextPageToken"]?.jsonPrimitive?.contentOrNull
            pages++
        } while (pageToken != null && pages < maxPages)
        return out
    }

    fun setPath(path: String, docId: String, fields: Map<String, Any?>, precondition: Map<String, String>? = null) {
        val body = buildJsonObject { put("fields", buildJsonObject { for ((k, v) in fields) put(k, toFs(v)) }) }.toString()
        val suffix = precondition?.entries?.joinToString("&", prefix = "?") { "currentDocument.${enc(it.key)}=${enc(it.value)}" } ?: ""
        val (code, text) = call("PATCH", "${docsUrl(path)}/${enc(docId)}$suffix", body)
        if (code != 200) throw FirestoreException(code, "Firestore írás hiba ($code): ${text.take(200)}")
    }

    fun deletePath(path: String, docId: String) {
        val (code, text) = call("DELETE", "${docsUrl(path)}/${enc(docId)}")
        if (code != 200 && code != 404) throw FirestoreException(code, "Firestore törlés hiba ($code): ${text.take(200)}")
    }

    /* ------------------------------ mező-konverzió ---------------------------- */

    fun toFs(v: Any?): JsonObject = when (v) {
        null -> buildJsonObject { put("nullValue", JsonNull) }
        is Boolean -> buildJsonObject { put("booleanValue", v) }
        is Int -> buildJsonObject { put("integerValue", v.toString()) }
        is Long -> buildJsonObject { put("integerValue", v.toString()) }
        is Double -> buildJsonObject { put("doubleValue", v) }
        is String -> buildJsonObject { put("stringValue", v) }
        is List<*> -> buildJsonObject { putJsonObject("arrayValue") { put("values", JsonArray(v.map { toFs(it) })) } }
        is Map<*, *> -> buildJsonObject {
            putJsonObject("mapValue") {
                put("fields", buildJsonObject { for ((k, vv) in v) put(k.toString(), toFs(vv)) })
            }
        }
        else -> buildJsonObject { put("stringValue", v.toString()) }
    }

    fun fromFs(el: JsonElement?): Any? {
        val o = el as? JsonObject ?: return null
        if (o.containsKey("nullValue")) return null
        (o["stringValue"] as? JsonPrimitive)?.let { return it.content }
        (o["integerValue"] as? JsonPrimitive)?.let { return it.content.toLongOrNull() }
        (o["doubleValue"] as? JsonPrimitive)?.let { return it.doubleOrNull }
        (o["booleanValue"] as? JsonPrimitive)?.let { return it.booleanOrNull }
        (o["timestampValue"] as? JsonPrimitive)?.let { return it.content }
        (o["arrayValue"] as? JsonObject)?.get("values")?.let { arr ->
            if (arr is JsonArray) return arr.map { fromFs(it) }
            return emptyList<Any?>()
        }
        (o["mapValue"] as? JsonObject)?.get("fields")?.let { f ->
            if (f is JsonObject) return f.mapValues { fromFs(it.value) }
            return emptyMap<String, Any?>()
        }
        return null
    }

    /** Segéd: JSON szövegként írja le a dokumentumot (naplózáshoz, tesztekhez). */
    fun debug(doc: FsDoc): String = AppJson.encodeToString(JsonElement.serializer(), buildJsonObject { for ((k, v) in doc.fields) put(k, toFs(v)) })
}
