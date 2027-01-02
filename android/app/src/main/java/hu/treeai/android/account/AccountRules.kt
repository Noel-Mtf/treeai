package hu.treeai.android.account

import hu.treeai.android.core.AppJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * A TreeAI-fiók (Google-bejelentkezés) tiszta szabályai (1.0.18): a Firebase REST
 * `accounts:signInWithIdp` kérés/ válasz alakja és a magyar hibaüzenetek.
 * Ez a fájl nem használ Android-osztályokat, így JVM tesztből közvetlenül hívható.
 */
@Serializable
data class AccountSession(
    val email: String = "",
    val name: String = "",
    val picture: String = "",
    val uid: String = "",
    val idToken: String = "",
    val refreshToken: String = "",
    val expiresAt: Long = 0L,
    val provider: String = "google.com"
)

object AccountRules {
    const val PROVIDER = "google.com"
    const val REQUEST_URI = "http://localhost"

    /** A Firebase Identity Toolkit `accounts:signInWithIdp` kérés törzse. */
    fun signInWithIdpBody(googleIdToken: String): String = buildJsonObject {
        put("postBody", "id_token=$googleIdToken&providerId=$PROVIDER")
        put("requestUri", REQUEST_URI)
        put("returnIdpCredential", true)
        put("returnSecureToken", true)
    }.toString()

    /** A válasz beolvasása. Hiányzó Firebase idToken esetén null. */
    fun parseSession(json: String, fallbackEmail: String = "", fallbackName: String = "", fallbackPicture: String = "", now: Long = System.currentTimeMillis()): AccountSession? {
        val o = runCatching { AppJson.parseToJsonElement(json).jsonObject }.getOrNull() ?: return null
        val idToken = o["idToken"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
        val expiresIn = o["expiresIn"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 3600L
        return AccountSession(
            email = o["email"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: fallbackEmail,
            name = o["displayName"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: fallbackName,
            picture = o["photoUrl"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: fallbackPicture,
            uid = o["localId"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            idToken = idToken,
            refreshToken = o["refreshToken"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            expiresAt = now + expiresIn * 1000L
        )
    }

    /** A Firebase hibaüzenetéből (JSON `error.message`) emberi szöveg. */
    fun firebaseError(json: String): String {
        val code = runCatching { AppJson.parseToJsonElement(json).jsonObject["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull }.getOrNull().orEmpty()
        return when {
            code.startsWith("INVALID_IDP_RESPONSE") || code.startsWith("INVALID_CREDENTIAL") -> "A Google-fiók tokenjét a Firebase nem fogadta el. Próbáld újra, vagy jelentkezz be a laptopon."
            code.startsWith("OPERATION_NOT_ALLOWED") -> "A Google-bejelentkezés nincs engedélyezve a treeai-app Firebase projektben."
            code.startsWith("TOO_MANY_ATTEMPTS") -> "Túl sok próbálkozás, várj egy kicsit, majd próbáld újra."
            code.isNotBlank() -> "Firebase hiba: $code"
            else -> "A Firebase most nem válaszolt."
        }
    }

    /** A Credential Manager kivételének osztályneve → magyar magyarázat. */
    fun credentialError(className: String, message: String = ""): String {
        val c = className.lowercase()
        val m = message.lowercase()
        return when {
            c.contains("cancellation") -> "A bejelentkezést megszakítottad."
            c.contains("nocredential") || c.contains("no_credential") ->
                if (m.contains("play") || m.contains("gms")) "Ezen a telefonon nincs Google Play Services, ezért a Google-fiók bejelentkeztetője nem érhető el."
                else "Ezen a telefonon nincs Google-fiók bejelentkezve. Add hozzá a Beállítások → Fiókok alatt, vagy lépj be a Chrome-ban, majd próbáld újra."
            c.contains("unsupported") -> "Ez az Android-verzió nem támogatja a Google-bejelentkeztetőt."
            c.contains("providerconfiguration") || m.contains("10:") || m.contains("developer_error") || m.contains("developer error") ->
                "A Google-bejelentkezéshez a treeai-app Google Cloud projektben regisztrálni kell ezt az Android-alkalmazást (hu.treeai.android és a tároló SHA-1 ujjlenyomata). Amíg ez nincs meg, a Google-fiók bejelentkeztetője nem indul el; a TreeAI többi funkciója vendég módban működik."
            c.contains("getcredentialinterrupted") -> "A bejelentkezés félbeszakadt. Próbáld újra."
            else -> "A Google-bejelentkezés nem sikerült" + if (message.isNotBlank()) ": ${message.take(160)}" else "."
        }
    }

    /** A bejelentkezett fiók rövid leírása a felülethez. */
    fun label(s: AccountSession?): String = if (s == null) "Vendég mód" else (s.email.ifBlank { s.name }.ifBlank { "Google-fiók" })

    /** A Firestore-nak átadható Firebase token (ha még érvényes, vagy van refresh token). */
    fun usable(s: AccountSession?, now: Long = System.currentTimeMillis()): Boolean = s != null && s.idToken.isNotBlank() && (s.expiresAt > now || s.refreshToken.isNotBlank())

    fun toJson(s: AccountSession): String = AppJson.encodeToString(AccountSession.serializer(), s)
    fun fromJson(raw: String): AccountSession? = runCatching { AppJson.decodeFromString(AccountSession.serializer(), raw) }.getOrNull()

    private fun JsonObject.str(k: String): String = (this[k] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull.orEmpty()
}
