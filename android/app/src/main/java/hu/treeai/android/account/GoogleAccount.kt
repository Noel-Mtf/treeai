package hu.treeai.android.account

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import hu.treeai.android.BuildConfig
import hu.treeai.android.data.SecretStore
import hu.treeai.android.llm.Llm
import hu.treeai.android.remote.FirestoreClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * TreeAI-fiók Google-bejelentkezéssel a telefonon (1.0.18) – a laptopos Google-belépés párja.
 * Ugyanaz a treeai-app Firebase projekt és a beépített Google webes kliens-azonosító.
 * A fiók megnyitása az Android saját fiókválasztójával történik (Credential Manager, ingyenes,
 * kártya és telefonszám nélkül), majd a Google ID-tokenből a Firebase REST
 * `accounts:signInWithIdp` adja a Firebase munkamenetet. A munkamenet a titkos tárolóban
 * (SecretStore, AndroidKeyStore) van, és a Firestore/kiadási hívások ezt használják.
 */
object GoogleAccount {
    private const val K_SESSION = "account:google"
    private const val IDENTITY_BASE = "https://identitytoolkit.googleapis.com"
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    /** A beépített webes kliens-azonosító (a treeai-app Firebase projekté; nem titok). */
    val webClientId: String get() = BuildConfig.GOOGLE_ACCOUNT_CLIENT_ID

    fun session(): AccountSession? {
        val raw = runCatching { SecretStore.get(K_SESSION) }.getOrDefault("")
        if (raw.isBlank()) return null
        return AccountRules.fromJson(raw)
    }

    fun isSignedIn(): Boolean = session() != null

    fun signOut() { runCatching { SecretStore.remove(K_SESSION) } }

    private fun save(s: AccountSession) {
        runCatching { SecretStore.set(K_SESSION, AccountRules.toJson(s)) }
    }

    /**
     * Bejelentkezés a telefon saját Google-fiók választójával. Hálózat nélkül vagy hiányzó
     * Play Services / hiányzó Android OAuth kliens esetén érthető magyar üzenettel tér vissza.
     */
    suspend fun signIn(context: Context): Result<AccountSession> = withContext(Dispatchers.IO) {
        try {
            val option = GetGoogleIdOption.Builder()
                .setServerClientId(webClientId)
                .setFilterByAuthorizedAccounts(false)
                .setAutoSelectEnabled(false)
                .build()
            val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
            val manager = CredentialManager.create(context)
            val response = manager.getCredential(context, request)
            val cred = response.credential
            if (cred !is CustomCredential || cred.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                return@withContext Result.failure(AccountException("A telefon nem Google-fiókot adott vissza, hanem másféle hitelesítőt. Próbáld újra a Google-fiókkal."))
            }
            val g = GoogleIdTokenCredential.createFrom(cred.data)
            val idToken = g.idToken
            if (idToken.isBlank()) return@withContext Result.failure(AccountException("A Google nem adott érvényes tokent. Próbáld újra."))
            val email = g.id.takeIf { it.contains("@") } ?: ""
            val picture = runCatching { g.profilePictureUri?.toString() ?: "" }.getOrDefault("")
            val fb = exchangeWithFirebase(idToken, email, g.displayName.orEmpty(), picture)
            fb.onSuccess { save(it) }
            fb
        } catch (e: GetCredentialException) {
            val msg = AccountRules.credentialError(e.javaClass.simpleName, e.errorMessage?.toString().orEmpty())
            Result.failure(AccountException(msg))
        } catch (e: Exception) {
            Result.failure(AccountException("A Google-bejelentkezés nem sikerült: ${e.message ?: e.javaClass.simpleName}"))
        }
    }

    /** Google ID-token → Firebase munkamenet (accounts:signInWithIdp). */
    fun exchangeWithFirebase(googleIdToken: String, email: String = "", name: String = "", picture: String = ""): Result<AccountSession> {
        return try {
            val req = Request.Builder()
                .url("$IDENTITY_BASE/v1/accounts:signInWithIdp?key=${FirestoreClient.FIREBASE_API_KEY}")
                .header("User-Agent", "TreeAI-Android/${BuildConfig.VERSION_NAME}")
                .post(AccountRules.signInWithIdpBody(googleIdToken).toRequestBody(jsonMedia))
                .build()
            Llm.http.newCall(req).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (!r.isSuccessful) {
                    val mapped = AccountRules.firebaseError(text)
                    val detail = runCatching { hu.treeai.android.core.AppJson.parseToJsonElement(text).toString() }.getOrNull()
                    if (detail != null && detail.contains("INVALID_IDP_RESPONSE") && !mapped.contains("nem fogadta el")) Result.failure(AccountException(mapped + " (" + detail.take(120) + ")"))
                    else Result.failure(AccountException(mapped))
                } else {
                    val s = AccountRules.parseSession(text, email, name, picture)
                    if (s == null) Result.failure(AccountException("A Firebase nem adott vissza munkamenetet."))
                    else Result.success(s)
                }
            }
        } catch (e: Exception) {
            Result.failure(AccountException("Nincs hálózat vagy a Firebase nem érhető el: ${e.message ?: e.javaClass.simpleName}"))
        }
    }
}

class AccountException(message: String) : Exception(message)
