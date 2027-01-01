package hu.treeai.android.mcp

import hu.treeai.android.BuildConfig
import hu.treeai.android.core.AppJson
import hu.treeai.android.data.SecretStore
import hu.treeai.android.llm.Llm
import hu.treeai.android.model.McpServer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit

/** OAuth-hiba gépi kóddal (a felület ezt fordítja magyar üzenetre). */
class OAuthError(val code: String, message: String) : RuntimeException(message)

data class OAuthMetadata(
    val issuer: String = "",
    val authorizationEndpoint: String = "",
    val tokenEndpoint: String = "",
    val registrationEndpoint: String = "",
    val scopesSupported: List<String> = emptyList(),
    val tokenEndpointAuthMethodsSupported: List<String> = emptyList()
)

data class Discovery(
    val resource: String,
    val issuer: String,
    val metadata: OAuthMetadata,
    val scopesSupported: List<String> = emptyList()
)

data class ClientRegistration(
    val clientId: String,
    val clientSecret: String = "",
    val tokenEndpointAuthMethod: String = "none"
)

/** Token kérés eredménye (még a kiszolgálóhoz kötés előtt). */
data class TokenRecord(
    val accessToken: String,
    val tokenType: String = "Bearer",
    val refreshToken: String = "",
    val scope: String = "",
    val expiresAt: Long = 0L,
    val obtainedAt: Long = 0L
)

/** A titkos tárolóban („mcp:<serverId>:oauth”) JSON-ként tartott OAuth-állapot. */
@Serializable
data class OAuthEntry(
    val clientId: String = "",
    val clientSecret: String = "",
    val tokenEndpointAuthMethod: String = "none",
    val useDcr: Boolean = true,
    val issuer: String = "",
    val authorizationEndpoint: String = "",
    val tokenEndpoint: String = "",
    val registrationEndpoint: String = "",
    val resource: String = "",
    val scope: String = "",
    val redirectUri: String = "",
    val accessToken: String = "",
    val tokenType: String = "Bearer",
    val refreshToken: String = "",
    val tokenScope: String = "",
    val expiresAt: Long = 0L,
    val obtainedAt: Long = 0L,
    // 1.0.6 – Google Workspace: Google-os bejelentkezés (access_type=offline, prompt=consent, nincs resource)
    // és hogy a beépített Google OAuth klienssel történt-e a bejelentkezés
    val google: Boolean = false,
    val builtinClient: Boolean = false
)

/**
 * Távoli MCP-kiszolgálók OAuth 2.1 bejelentkezése a telefonon (ugyanaz a folyamat, mint a
 * laptopos appban): védett erőforrás + engedélyező szerver felfedezése, dinamikus
 * kliensregisztráció (DCR) vagy saját kliens-azonosító, PKCE S256, a böngészőből érkező
 * átirányítás fogadása egy helyi (127.0.0.1) callback kiszolgálón, token csere és frissítés.
 * A tokenek és a kliens-titkok csak a SecretStore-ba (AndroidKeyStore-védett) kerülnek.
 */
object McpOAuth {
    const val CLIENT_NAME = "TreeAI"
    const val REFRESH_MARGIN_MS = 90_000L
    const val CALLBACK_TIMEOUT_MS = 5 * 60 * 1000L
    /**
     * A beépített Google OAuth kliens azonosítója (nem titok): a treeai-connectors projekté.
     * A titok a build időpontjában (GitHub Secrets → GOOGLE_MCP_CLIENT_SECRET) kerül a
     * BuildConfigba; titok nélkül nincs beépített kliens, és a régi út (saját kliens űrlap) marad.
     */
    const val DEFAULT_GOOGLE_MCP_CLIENT_ID = "958604521538-ipjgq0kl3ghflueo0tbf9u8a1bja0fpe.apps.googleusercontent.com"

    fun entryKey(serverId: String) = "mcp:$serverId:oauth"
    fun clientSecretKey(serverId: String) = "mcp:$serverId:clientSecret"
    fun apiKeyKey(serverId: String) = "mcp:$serverId:apikey"

    /* ------------------------------ tiszta segédek ------------------------------ */

    fun b64url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun b64url(text: String): String = b64url(text.toByteArray(Charsets.UTF_8))

    fun randomBytes(n: Int): ByteArray {
        val b = ByteArray(n)
        SecureRandom().nextBytes(b)
        return b
    }

    /** PKCE S256 challenge egy adott verifierhez (RFC 7636). */
    fun challengeFor(verifier: String): String =
        b64url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.UTF_8)))

    /** PKCE S256 (RFC 7636): 64 karakteres verifier és a belőle számolt challenge. */
    fun createPkce(random: ByteArray = randomBytes(48)): Pair<String, String> {
        val verifier = b64url(random)
        return verifier to challengeFor(verifier)
    }

    fun randomState(): String = b64url(randomBytes(24))

    /** A WWW-Authenticate fejlécből a resource_metadata URL-je (ha van). */
    fun parseResourceMetadataHeader(header: String?): String? {
        if (header.isNullOrBlank()) return null
        val quoted = Regex("resource_metadata\\s*=\\s*\"([^\"]+)\"", RegexOption.IGNORE_CASE).find(header)
        if (quoted != null) return quoted.groupValues[1]
        val bare = Regex("resource_metadata\\s*=\\s*([^\\s,]+)", RegexOption.IGNORE_CASE).find(header)
        return bare?.groupValues?.get(1)
    }

    /** A WWW-Authenticate fejléc realm értéke (ha van). */
    fun parseRealm(header: String?): String? {
        if (header.isNullOrBlank()) return null
        return Regex("realm\\s*=\\s*\"([^\"]+)\"", RegexOption.IGNORE_CASE).find(header)?.groupValues?.get(1)
    }

    fun originOf(url: String): String {
        val u = URI(url)
        val port = if (u.port > 0) ":${u.port}" else ""
        return "${u.scheme}://${u.host}$port"
    }

    /** RFC 8414 szerinti jól ismert útvonalak (először az útvonallal bővített). */
    fun wellKnownCandidates(issuer: String, suffix: String): List<String> {
        val u = URI(issuer)
        val base = issuer.trimEnd('/')
        val origin = originOf(issuer)
        val out = LinkedHashSet<String>()
        val path = u.path.orEmpty()
        if (path.isNotEmpty() && path != "/") out.add("$origin/.well-known/$suffix${path.trimEnd('/')}")
        out.add("$base/.well-known/$suffix")
        if (path.isNotEmpty() && path != "/") out.add("$origin/.well-known/$suffix")
        return out.toList()
    }

    fun enc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    fun buildAuthorizationUrl(
        authorizationEndpoint: String,
        clientId: String,
        redirectUri: String,
        scope: String,
        state: String,
        codeChallenge: String,
        resource: String = "",
        extraParams: List<Pair<String, String>> = emptyList()
    ): String {
        val params = ArrayList<Pair<String, String>>()
        params.add("response_type" to "code")
        params.add("client_id" to clientId)
        params.add("redirect_uri" to redirectUri)
        params.add("code_challenge" to codeChallenge)
        params.add("code_challenge_method" to "S256")
        params.add("state" to state)
        if (scope.isNotBlank()) params.add("scope" to scope)
        if (resource.isNotBlank()) params.add("resource" to resource)
        for (p in extraParams) if (params.none { it.first == p.first }) params.add(p.first to p.second)
        val sep = if (authorizationEndpoint.contains("?")) "&" else "?"
        return authorizationEndpoint + sep + params.joinToString("&") { enc(it.first) + "=" + enc(it.second) }
    }

    /* ---------------------- Google Workspace (1.0.6) segédek ---------------------- */

    private fun hostOf(url: String): String = runCatching { URI(url).host }.getOrNull()?.lowercase().orEmpty()

    /**
     * Google OAuth engedélyező szerver-e: az engedélyező végpont az accounts.google.com-on, a
     * token végpont az oauth2.googleapis.com-on van, vagy az issuer maga a Google.
     */
    fun isGoogleOAuth(metadata: OAuthMetadata, issuer: String = ""): Boolean {
        if (hostOf(metadata.authorizationEndpoint) == "accounts.google.com") return true
        if (hostOf(metadata.tokenEndpoint) == "oauth2.googleapis.com") return true
        return issuer.trim().trimEnd('/') == "https://accounts.google.com"
    }

    /**
     * Google-nál kötelező paraméterek: offline hozzáférés (hogy legyen frissítő token) és a
     * jóváhagyó képernyő kérése (prompt=consent), valamint a korábban megadott jogosultságok.
     */
    fun googleAuthParams(): List<Pair<String, String>> = listOf(
        "access_type" to "offline",
        "prompt" to "consent",
        "include_granted_scopes" to "true"
    )

    /** A buildbe épített Google OAuth kliens (kliens-azonosító + titok). */
    data class BuiltinGoogleClient(val clientId: String, val clientSecret: String)

    /**
     * A beépített Google kliens, ha a buildbe bekerült a titok (GOOGLE_MCP_CLIENT_SECRET).
     * A kliens-azonosító alapértéke a DEFAULT_GOOGLE_MCP_CLIENT_ID; titok nélkül null.
     */
    fun builtinGoogleClient(
        secret: String = BuildConfig.GOOGLE_MCP_CLIENT_SECRET,
        id: String = BuildConfig.GOOGLE_MCP_CLIENT_ID
    ): BuiltinGoogleClient? {
        val sec = secret.trim()
        if (sec.isEmpty()) return null
        return BuiltinGoogleClient(id.trim().ifEmpty { DEFAULT_GOOGLE_MCP_CLIENT_ID }, sec)
    }

    fun hasBuiltinGoogleClient(): Boolean = builtinGoogleClient() != null

    /**
     * Melyik beépített klienssel tud bejelentkezni a szerver: a tárolt jelölő, vagy – ha az
     * régi (1.0.5-ös) mentésből hiányzik – a Google hivatalos végpontjából következtetve.
     */
    fun builtinKindOf(server: McpServer): String {
        if (server.builtinClient.isNotBlank()) return server.builtinClient
        if (server.authType != "oauth") return ""
        val host = hostOf(server.url)
        return if (host == "googleapis.com" || host.endsWith(".googleapis.com")) "google" else ""
    }

    /** A bejelentkezéshez választott kliens. */
    data class ClientChoice(
        val clientId: String,
        val clientSecret: String,
        val authMethod: String,
        val usedBuiltin: Boolean,
        val useDcr: Boolean
    )

    /**
     * Kliensválasztás: 1) a beépített Google kliens, ha a szerver Google-os és a felhasználó nem
     * kért sajátot; 2) a kézzel megadott (saját) kliens; 3) ha a szerver engedi, automatikus
     * kliensregisztráció (DCR); különben hiba (saját kliens-azonosító kell).
     */
    fun chooseClient(
        server: McpServer,
        builtin: BuiltinGoogleClient? = null,
        manualSecret: String = "",
        prevSecret: String = ""
    ): ClientChoice {
        if (builtin != null && builtinKindOf(server) == "google" && !server.useOwnClient) {
            return ClientChoice(builtin.clientId, builtin.clientSecret, "client_secret_post", true, false)
        }
        val cid = server.clientId.trim()
        if (cid.isNotBlank()) {
            val sec = manualSecret.ifBlank { prevSecret }
            val method = server.tokenEndpointAuthMethod.ifBlank { if (sec.isNotBlank()) "client_secret_post" else "none" }
            return ClientChoice(cid, sec, method, false, false)
        }
        if (!server.useDcr) {
            throw OAuthError("no-client", "Ehhez a szolgáltatáshoz saját kliens-azonosító kell. Hozz létre egy ingyenes OAuth alkalmazást a szolgáltatás fejlesztői oldalán, majd add meg a kliens-azonosítót (és ha van, a kliens-titkot).")
        }
        return ClientChoice("", "", "", false, true)
    }

    /** DCR-nél használt kliens-hitelesítési mód a szerver által támogatottak közül. */
    fun pickAuthMethod(methods: List<String>): String =
        if (methods.isEmpty() || methods.contains("none")) "none"
        else if (methods.contains("client_secret_post")) "client_secret_post"
        else methods[0]

    /** A token kérésnél Basic fejlécet kell-e használni (különben a törzsbe kerül a titok). */
    fun useBasicAuth(method: String, methodsSupported: List<String>): Boolean =
        method == "client_secret_basic" ||
            (methodsSupported.contains("client_secret_basic") && !methodsSupported.contains("client_secret_post") && method != "client_secret_post")

    fun basicAuthHeader(id: String, secret: String): String =
        "Basic " + Base64.getEncoder().encodeToString("${enc(id)}:${enc(secret)}".toByteArray(Charsets.UTF_8))

    /** Token válaszból a tárolt rekord (a régi refresh_token megmarad, ha az új válasz nem hoz újat). */
    fun tokenRecord(json: JsonObject, now: Long, previous: TokenRecord? = null): TokenRecord {
        val access = json["access_token"]?.jsonPrimitive?.contentOrNull ?: ""
        val expiresIn = json["expires_in"]?.jsonPrimitive?.doubleOrNull ?: 0.0
        return TokenRecord(
            accessToken = access,
            tokenType = json["token_type"]?.jsonPrimitive?.contentOrNull?.ifBlank { "Bearer" } ?: "Bearer",
            refreshToken = json["refresh_token"]?.jsonPrimitive?.contentOrNull?.ifBlank { null } ?: previous?.refreshToken.orEmpty(),
            scope = json["scope"]?.jsonPrimitive?.contentOrNull?.ifBlank { null } ?: previous?.scope.orEmpty(),
            expiresAt = if (expiresIn > 0) now + (expiresIn * 1000).toLong() else 0L,
            obtainedAt = now
        )
    }

    fun formEncode(params: List<Pair<String, String>>): String = params.joinToString("&") { enc(it.first) + "=" + enc(it.second) }

    /* --------------------------------- hálózat --------------------------------- */

    private data class HttpResult(val code: Int, val body: String, val headers: Map<String, String>) {
        val ok: Boolean get() = code in 200..299
        fun header(name: String): String? = headers[name.lowercase()]
    }

    private fun http(request: Request, timeoutSec: Long = 20): HttpResult {
        val client = Llm.http.newBuilder().callTimeout(timeoutSec, TimeUnit.SECONDS).build()
        client.newCall(request).execute().use { r ->
            val body = r.body?.string().orEmpty()
            val headers = HashMap<String, String>()
            for (n in r.headers.names()) headers[n.lowercase()] = r.headers.values(n).joinToString(", ")
            return HttpResult(r.code, body, headers)
        }
    }

    private fun getJson(url: String, timeoutSec: Long = 15): HttpResult = http(
        Request.Builder().url(url).header("Accept", "application/json").header("User-Agent", "TreeAI-Android/${hu.treeai.android.BuildConfig.VERSION_NAME}").get().build(), timeoutSec
    )

    private fun parseJson(text: String): JsonObject? = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull()

    data class Probe(val status: Int, val hint: String?, val wwwAuthenticate: String)

    /** A szerver 401-es válaszából kiolvassuk a védett erőforrás metaadatának helyét. */
    fun probeResourceMetadataHint(serverUrl: String): Probe {
        val init = buildString {
            append("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"clientInfo\":{\"name\":\"$CLIENT_NAME\",\"version\":\"${hu.treeai.android.BuildConfig.VERSION_NAME}\"}}}")
        }
        val attempts = listOf(
            Request.Builder().url(serverUrl).header("Content-Type", "application/json").header("Accept", "application/json, text/event-stream")
                .header("User-Agent", "TreeAI-Android/${hu.treeai.android.BuildConfig.VERSION_NAME}")
                .post(init.toRequestBody("application/json; charset=utf-8".toMediaType())).build(),
            Request.Builder().url(serverUrl).header("Accept", "application/json, text/event-stream")
                .header("User-Agent", "TreeAI-Android/${hu.treeai.android.BuildConfig.VERSION_NAME}").get().build()
        )
        for (req in attempts) {
            try {
                val res = http(req, 15)
                val h = res.header("www-authenticate").orEmpty()
                val hint = parseResourceMetadataHeader(h)
                if (res.code == 401 || hint != null) return Probe(res.code, hint, h)
            } catch (_: Exception) { /* a következő próbát használjuk */ }
        }
        return Probe(0, null, "")
    }

    private fun metadataFrom(json: JsonObject): OAuthMetadata? {
        val auth = json["authorization_endpoint"]?.jsonPrimitive?.contentOrNull ?: return null
        val token = json["token_endpoint"]?.jsonPrimitive?.contentOrNull ?: return null
        fun strList(key: String): List<String> = (json[key] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull } ?: emptyList()
        return OAuthMetadata(
            issuer = json["issuer"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            authorizationEndpoint = auth,
            tokenEndpoint = token,
            registrationEndpoint = json["registration_endpoint"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            scopesSupported = strList("scopes_supported"),
            tokenEndpointAuthMethodsSupported = strList("token_endpoint_auth_methods_supported")
        )
    }

    /** 1–2. lépés: védett erőforrás + engedélyező szerver felfedezése. */
    fun discover(serverUrl: String, issuerHint: String = ""): Discovery {
        val trimmed = serverUrl.trim()
        val uri = runCatching { URI(trimmed) }.getOrNull()
        if (uri == null || uri.scheme.isNullOrBlank() || uri.host.isNullOrBlank()) throw OAuthError("bad-url", "Érvénytelen MCP szerver URL.")
        val origin = originOf(trimmed)
        val probe = probeResourceMetadataHint(trimmed)
        val candidates = LinkedHashSet<String>()
        probe.hint?.let { h -> runCatching { URI(trimmed).resolve(h).toString() }.getOrNull()?.let { candidates.add(it) } }
        val path = uri.path.orEmpty()
        val pathSuffix = if (path.isNotEmpty() && path != "/") path.trimEnd('/') else ""
        if (pathSuffix.isNotEmpty()) candidates.add("$origin/.well-known/oauth-protected-resource$pathSuffix")
        candidates.add("$origin/.well-known/oauth-protected-resource")
        var resourceMetadata: JsonObject? = null
        for (cand in candidates) {
            val r = runCatching { getJson(cand) }.getOrNull() ?: continue
            if (!r.ok) continue
            val j = parseJson(r.body) ?: continue
            if (j["authorization_servers"] != null || j["resource"] != null) { resourceMetadata = j; break }
        }
        val issuers = ArrayList<String>()
        (resourceMetadata?.get("authorization_servers") as? JsonArray)?.forEach { e -> e.jsonPrimitive.contentOrNull?.let { issuers.add(it) } }
        if (issuers.isEmpty()) parseRealm(probe.wwwAuthenticate)?.let { issuers.add(it) }
        if (issuers.isEmpty()) issuers.add(origin)
        if (issuerHint.isNotBlank() && issuers.none { it.trimEnd('/') == issuerHint.trim().trimEnd('/') }) issuers.add(issuerHint.trim())
        var issuer = ""
        var meta: OAuthMetadata? = null
        outer@ for (cand in issuers) {
            val wks = wellKnownCandidates(cand, "oauth-authorization-server") + wellKnownCandidates(cand, "openid-configuration")
            for (wk in wks) {
                val r = runCatching { getJson(wk) }.getOrNull() ?: continue
                if (!r.ok) continue
                val j = parseJson(r.body) ?: continue
                val m = metadataFrom(j) ?: continue
                meta = m
                issuer = m.issuer.ifBlank { cand }
                break@outer
            }
        }
        val metadata = meta ?: run {
            val hint = if (probe.status == 401) "" else " (a szerver ${if (probe.status != 0) "${probe.status}-as kóddal" else "nem"} válaszolt)"
            throw OAuthError("no-metadata", "A szerver nem tette közzé az OAuth-bejelentkezés adatait$hint. Ellenőrizd az URL-t, vagy add meg kézzel a kliens-azonosítót.")
        }
        val resource = resourceMetadata?.get("resource")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: trimmed
        val scopes = if (metadata.scopesSupported.isNotEmpty()) metadata.scopesSupported
            else (resourceMetadata?.get("scopes_supported") as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull } ?: emptyList()
        return Discovery(resource = resource, issuer = issuer, metadata = metadata, scopesSupported = scopes)
    }

    /** 3. lépés: dinamikus kliensregisztráció. */
    fun registerClient(metadata: OAuthMetadata, redirectUri: String, clientName: String = CLIENT_NAME, scope: String = ""): ClientRegistration {
        if (metadata.registrationEndpoint.isBlank()) {
            throw OAuthError("no-dcr", "A szerver nem támogatja az automatikus kliensregisztrációt. Add meg saját kliens-azonosítót (és ha kell, titkot).")
        }
        val authMethod = pickAuthMethod(metadata.tokenEndpointAuthMethodsSupported)
        val body = buildString {
            append("{\"client_name\":\"").append(escJson(clientName)).append("\"")
            append(",\"redirect_uris\":[\"").append(escJson(redirectUri)).append("\"]")
            append(",\"grant_types\":[\"authorization_code\",\"refresh_token\"]")
            append(",\"response_types\":[\"code\"]")
            append(",\"token_endpoint_auth_method\":\"").append(escJson(authMethod)).append("\"")
            if (scope.isNotBlank()) append(",\"scope\":\"").append(escJson(scope)).append("\"")
            append("}")
        }
        val res = try {
            http(
                Request.Builder().url(metadata.registrationEndpoint).header("Content-Type", "application/json").header("Accept", "application/json")
                    .header("User-Agent", "TreeAI-Android/${hu.treeai.android.BuildConfig.VERSION_NAME}")
                    .post(body.toRequestBody("application/json; charset=utf-8".toMediaType())).build(), 20
            )
        } catch (e: Exception) {
            throw OAuthError("dcr-failed", "A kliensregisztráció nem sikerült: ${e.message ?: e.javaClass.simpleName}")
        }
        val j = parseJson(res.body)
        val clientId = j?.get("client_id")?.jsonPrimitive?.contentOrNull
        if (!res.ok || clientId.isNullOrBlank()) {
            val detail = j?.let { it["error_description"]?.jsonPrimitive?.contentOrNull ?: it["error"]?.jsonPrimitive?.contentOrNull } ?: "HTTP ${res.code}"
            throw OAuthError("dcr-failed", "A szerver elutasította az automatikus kliensregisztrációt ($detail). Adj meg saját kliens-azonosítót.")
        }
        return ClientRegistration(
            clientId = clientId,
            clientSecret = j["client_secret"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            tokenEndpointAuthMethod = j["token_endpoint_auth_method"]?.jsonPrimitive?.contentOrNull?.ifBlank { authMethod } ?: authMethod
        )
    }

    private fun escJson(s: String): String = s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "")

    private fun tokenRequest(
        tokenEndpoint: String,
        clientId: String,
        clientSecret: String,
        tokenEndpointAuthMethod: String,
        methodsSupported: List<String>,
        params: List<Pair<String, String>>
    ): JsonObject {
        val form = ArrayList(params)
        var authorization: String? = null
        if (clientSecret.isNotBlank()) {
            if (useBasicAuth(tokenEndpointAuthMethod, methodsSupported)) authorization = basicAuthHeader(clientId, clientSecret)
            else {
                if (form.none { it.first == "client_id" }) form.add("client_id" to clientId)
                form.add("client_secret" to clientSecret)
            }
        } else if (form.none { it.first == "client_id" }) form.add("client_id" to clientId)
        val fb = FormBody.Builder()
        for ((k, v) in form) fb.add(k, v)
        val rb = Request.Builder().url(tokenEndpoint).header("Accept", "application/json")
            .header("User-Agent", "TreeAI-Android/${hu.treeai.android.BuildConfig.VERSION_NAME}")
        if (authorization != null) rb.header("Authorization", authorization)
        rb.post(fb.build())
        val res = try { http(rb.build(), 25) } catch (e: Exception) {
            throw OAuthError("token-network", "A token kérése nem sikerült: ${e.message ?: e.javaClass.simpleName}")
        }
        val j = parseJson(res.body)
        val access = j?.get("access_token")?.jsonPrimitive?.contentOrNull
        if (!res.ok || access.isNullOrBlank()) {
            val desc = j?.let { it["error_description"]?.jsonPrimitive?.contentOrNull ?: it["error"]?.jsonPrimitive?.contentOrNull } ?: "HTTP ${res.code}"
            throw OAuthError("token-failed", "A bejelentkezés nem fejeződött be: $desc")
        }
        return j
    }

    fun exchangeCode(
        discovery: Discovery, clientId: String, clientSecret: String, authMethod: String,
        code: String, codeVerifier: String, redirectUri: String, now: Long = System.currentTimeMillis()
    ): TokenRecord {
        val params = ArrayList<Pair<String, String>>()
        params.add("grant_type" to "authorization_code")
        params.add("code" to code)
        params.add("redirect_uri" to redirectUri)
        params.add("code_verifier" to codeVerifier)
        if (discovery.resource.isNotBlank()) params.add("resource" to discovery.resource)
        val j = tokenRequest(
            discovery.metadata.tokenEndpoint, clientId, clientSecret, authMethod,
            discovery.metadata.tokenEndpointAuthMethodsSupported, params
        )
        return tokenRecord(j, now)
    }

    fun refresh(entry: OAuthEntry, now: Long = System.currentTimeMillis()): TokenRecord {
        val params = ArrayList<Pair<String, String>>()
        params.add("grant_type" to "refresh_token")
        params.add("refresh_token" to entry.refreshToken)
        if (entry.resource.isNotBlank()) params.add("resource" to entry.resource)
        val methods = if (entry.tokenEndpointAuthMethod.isNotBlank()) listOf(entry.tokenEndpointAuthMethod) else emptyList()
        val j = tokenRequest(entry.tokenEndpoint, entry.clientId, entry.clientSecret, entry.tokenEndpointAuthMethod, methods, params)
        val prev = TokenRecord(entry.accessToken, entry.tokenType, entry.refreshToken, entry.tokenScope, entry.expiresAt, entry.obtainedAt)
        return tokenRecord(j, now, prev)
    }

    /* --------------------------- helyi callback kiszolgáló --------------------------- */

    /**
     * A böngészőből érkező átirányítást fogadja a http://127.0.0.1:<port>/callback címen.
     * A portot az operációs rendszer adja (0), így nem ütközik más alkalmazással.
     */
    class CallbackServer(private val timeoutMs: Long = CALLBACK_TIMEOUT_MS) : AutoCloseable {
        private val server = ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"))
        val port: Int get() = server.localPort
        val redirectUri: String get() = "http://127.0.0.1:$port/callback"

        private fun respond(socket: java.net.Socket, status: String, title: String, message: String) {
            val html = "<!doctype html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
                "<title>$title</title></head><body style=\"font-family:system-ui,sans-serif;background:#111;color:#eee;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\">" +
                "<div style=\"text-align:center;padding:24px\"><h1 style=\"font-size:20px;font-weight:600\">$title</h1><p style=\"color:#aaa\">$message</p>" +
                "<p style=\"color:#888;font-size:13px\">Visszatérhetsz a TreeAI apphoz.</p></div></body></html>"
            val bytes = html.toByteArray(Charsets.UTF_8)
            val head = "HTTP/1.1 $status\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${bytes.size}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
            runCatching {
                socket.getOutputStream().write(head.toByteArray(Charsets.US_ASCII))
                socket.getOutputStream().write(bytes)
                socket.getOutputStream().flush()
            }
        }

        /** Vár a böngésző átirányítására, és visszaadja az engedélyezési kódot. */
        fun awaitCode(expectedState: String): String {
            val deadline = System.currentTimeMillis() + timeoutMs
            while (true) {
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 0) throw OAuthError("timeout", "A bejelentkezés nem fejeződött be (lejárt az idő). Próbáld újra.")
                server.soTimeout = remaining.toInt().coerceAtLeast(1)
                val socket = try { server.accept() } catch (e: SocketTimeoutException) {
                    throw OAuthError("timeout", "A bejelentkezés nem fejeződött be (lejárt az idő). Próbáld újra.")
                } catch (e: Exception) {
                    throw OAuthError("cancelled", "A bejelentkezés megszakadt.")
                }
                socket.use { s ->
                    val line = try {
                        BufferedReader(InputStreamReader(s.getInputStream(), Charsets.UTF_8)).readLine().orEmpty()
                    } catch (_: Exception) { "" }
                    val target = line.split(" ").getOrNull(1).orEmpty()
                    val path = target.substringBefore("?")
                    if (path != "/callback") {
                        respond(s, "404 Not Found", "Nincs ilyen oldal", "Ez a cím csak a bejelentkezés fogadására szolgál.")
                        return@use
                    }
                    val query = parseQuery(target.substringAfter("?", ""))
                    val error = query["error"]
                    if (!error.isNullOrBlank()) {
                        respond(s, "200 OK", "A bejelentkezés megszakadt", "A szolgáltatás nem engedélyezte a hozzáférést (${escHtml(error)}).")
                        throw OAuthError("access-denied", "A bejelentkezés megszakadt: ${query["error_description"] ?: error}")
                    }
                    if (query["state"] != expectedState) {
                        respond(s, "400 Bad Request", "Érvénytelen munkamenet", "A bejelentkezési kérés nem ehhez az apphoz tartozik.")
                        return@use
                    }
                    val code = query["code"]
                    if (code.isNullOrBlank()) {
                        respond(s, "400 Bad Request", "Hiányzó engedélyezési kód", "A szolgáltatás nem küldte vissza a jóváhagyást.")
                        return@use
                    }
                    respond(s, "200 OK", "Sikeres bejelentkezés", "A TreeAI most már használhatja a csatlakoztatott alkalmazást.")
                    return code
                }
            }
        }

        private fun escHtml(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

        override fun close() { runCatching { server.close() } }
    }

    fun parseQuery(q: String): Map<String, String> {
        if (q.isBlank()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (part in q.split("&")) {
            if (part.isBlank()) continue
            val k = part.substringBefore("=")
            val v = part.substringAfter("=", "")
            out[runCatching { URLDecoder.decode(k, "UTF-8") }.getOrDefault(k)] = runCatching { URLDecoder.decode(v, "UTF-8") }.getOrDefault(v)
        }
        return out
    }

    /* ------------------------------ tárolt állapot ------------------------------ */

    fun readEntry(serverId: String): OAuthEntry? {
        val raw = SecretStore.get(entryKey(serverId))
        if (raw.isBlank()) return null
        return runCatching { AppJson.decodeFromString(OAuthEntry.serializer(), raw) }.getOrNull()
    }

    fun saveEntry(serverId: String, entry: OAuthEntry) {
        SecretStore.set(entryKey(serverId), AppJson.encodeToString(OAuthEntry.serializer(), entry))
        runCatching { val s = hu.treeai.android.data.Db.mcp.firstOrNull { it.id == serverId }; if (s != null) { val st = stamps(); st[syncKey(s)] = System.currentTimeMillis(); saveStamps(st) } }
    }

    fun hasToken(server: McpServer): Boolean = readEntry(server.id)?.accessToken?.isNotBlank() == true

    fun logout(serverId: String) {
        SecretStore.remove(entryKey(serverId))
    }

    /* --------------------- 0.5.1 – OAuth-állapot szinkronja --------------------- */
    /**
     * A tárolt bejegyzés exportja a laptopos formában (meta + token), hogy a két app
     * ugyanazt a szerkezetet használja: a laptop a sajátját küldi, a telefon ezt a formát
     * állítja elő, és a laptop ezt közvetlenül be tudja tölteni. A tokenek csak a
     * szinkronkóddal titkosított borítékban utaznak.
     */
    fun exportEntry(e: OAuthEntry): JsonObject = buildJsonObject {
        put("clientId", e.clientId); put("clientSecret", e.clientSecret); put("tokenEndpointAuthMethod", e.tokenEndpointAuthMethod)
        put("useDcr", e.useDcr); put("builtinClient", e.builtinClient)
        put("meta", buildJsonObject {
            put("issuer", e.issuer); put("authorization_endpoint", e.authorizationEndpoint); put("token_endpoint", e.tokenEndpoint)
            put("registration_endpoint", e.registrationEndpoint); put("resource", e.resource); put("google", e.google)
            put("scope", e.scope); put("redirect_uri", e.redirectUri)
        })
        put("token", buildJsonObject {
            put("access_token", e.accessToken); put("token_type", e.tokenType); put("refresh_token", e.refreshToken)
            put("expires_at", e.expiresAt); put("scope", e.tokenScope); put("obtained_at", e.obtainedAt)
        })
    }
    /** A laptopos (vagy a saját) formájú bejegyzés visszaolvasása. */
    fun parseEntry(o: JsonObject): OAuthEntry? {
        fun str(x: JsonElement?, k: String): String = ((x as? JsonObject)?.get(k) as? JsonPrimitive)?.contentOrNull.orEmpty()
        fun num(x: JsonElement?, k: String): Long = ((x as? JsonObject)?.get(k) as? JsonPrimitive)?.longOrNull ?: 0L
        val meta = o["meta"] as? JsonObject
        val tok = o["token"] as? JsonObject
        val flat = o["accessToken"] != null || o["refreshToken"] != null
        val e = if (flat) OAuthEntry(
            clientId = str(o, "clientId"), clientSecret = str(o, "clientSecret"), tokenEndpointAuthMethod = str(o, "tokenEndpointAuthMethod"),
            useDcr = (o["useDcr"] as? JsonPrimitive)?.booleanOrNull ?: true, issuer = str(o, "issuer"),
            authorizationEndpoint = str(o, "authorizationEndpoint"), tokenEndpoint = str(o, "tokenEndpoint"),
            registrationEndpoint = str(o, "registrationEndpoint"), resource = str(o, "resource"), scope = str(o, "scope"),
            redirectUri = str(o, "redirectUri"), accessToken = str(o, "accessToken"), tokenType = str(o, "tokenType").ifBlank { "Bearer" },
            refreshToken = str(o, "refreshToken"), tokenScope = str(o, "tokenScope"), expiresAt = num(o, "expiresAt"), obtainedAt = num(o, "obtainedAt"),
            google = (o["google"] as? JsonPrimitive)?.booleanOrNull ?: false, builtinClient = (o["builtinClient"] as? JsonPrimitive)?.booleanOrNull ?: false
        ) else OAuthEntry(
            clientId = str(o, "clientId"), clientSecret = str(o, "clientSecret"), tokenEndpointAuthMethod = str(o, "tokenEndpointAuthMethod"),
            useDcr = (o["useDcr"] as? JsonPrimitive)?.booleanOrNull ?: true, issuer = str(meta, "issuer"),
            authorizationEndpoint = str(meta, "authorization_endpoint"), tokenEndpoint = str(meta, "token_endpoint"),
            registrationEndpoint = str(meta, "registration_endpoint"), resource = str(meta, "resource"), scope = str(meta, "scope"),
            redirectUri = str(meta, "redirect_uri"), accessToken = str(tok, "access_token"), tokenType = str(tok, "token_type").ifBlank { "Bearer" },
            refreshToken = str(tok, "refresh_token"), tokenScope = str(tok, "scope"), expiresAt = num(tok, "expires_at"), obtainedAt = num(tok, "obtained_at"),
            google = (meta?.get("google") as? JsonPrimitive)?.booleanOrNull ?: false,
            builtinClient = (o["builtinClient"] as? JsonPrimitive)?.booleanOrNull ?: false
        )
        return if (e.clientId.isBlank() && e.accessToken.isBlank()) null else e
    }
    /** A szinkron kulcsa: connectornál „mcp-<connectorId>”, egyébként a szerver azonosítója. */
    fun syncKey(s: McpServer): String = if (s.connectorId.isNotBlank()) "mcp-" + s.connectorId else s.id
    private fun stamps(): MutableMap<String, Long> = runCatching {
        val raw = hu.treeai.android.data.Kv.get("mcpOauthStamps.v1", "")
        if (raw.isBlank()) mutableMapOf() else AppJson.parseToJsonElement(raw).jsonObject.mapValues { it.value.jsonPrimitive.longOrNull ?: 0L }.toMutableMap()
    }.getOrDefault(mutableMapOf())
    private fun saveStamps(m: Map<String, Long>) { runCatching { hu.treeai.android.data.Kv.put("mcpOauthStamps.v1", buildJsonObject { for ((k, v) in m) put(k, v) }.toString()) } }
    /** A szinkronhoz: a bejegyzések kulccsal és időbélyeggel (a tartalom a laptopos formájú). */
    fun listSync(): List<Triple<String, Long, JsonObject>> {
        val st = stamps(); val out = ArrayList<Triple<String, Long, JsonObject>>()
        for (s in runCatching { hu.treeai.android.data.Db.mcp.toList() }.getOrDefault(emptyList())) {
            val e = readEntry(s.id) ?: continue
            val key = syncKey(s)
            val at = st[key] ?: e.obtainedAt.takeIf { it > 0 } ?: System.currentTimeMillis()
            out += Triple(key, at, exportEntry(e))
        }
        return out
    }
    /** Bejegyzés átvétele a másik eszközről; csak akkor, ha a szerver létezik a telefonon. */
    fun importEntry(key: String, data: JsonObject, updatedAt: Long): Boolean {
        val e = parseEntry(data) ?: return false
        val servers = runCatching { hu.treeai.android.data.Db.mcp.toList() }.getOrDefault(emptyList())
        val s = servers.firstOrNull { it.id == key || syncKey(it) == key } ?: return false
        saveEntry(s.id, e)
        val st = stamps(); st[key] = if (updatedAt > 0) updatedAt else System.currentTimeMillis(); saveStamps(st)
        return true
    }
    fun removeEntry(key: String): Boolean {
        val servers = runCatching { hu.treeai.android.data.Db.mcp.toList() }.getOrDefault(emptyList())
        val s = servers.firstOrNull { it.id == key || syncKey(it) == key } ?: return false
        if (readEntry(s.id) == null) return false
        logout(s.id)
        val st = stamps(); st.remove(key); saveStamps(st)
        return true
    }
    /** Emberi összefoglaló a kártyához (soha nem tartalmaz tokent). */
    fun describe(server: McpServer): String {
        val e = readEntry(server.id) ?: return "Nincs bejelentkezve"
        if (e.accessToken.isBlank()) return "Nincs bejelentkezve"
        val whenTxt = if (e.obtainedAt > 0) java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.SHORT, java.text.DateFormat.SHORT).format(java.util.Date(e.obtainedAt)) else ""
        return if (whenTxt.isNotBlank()) "Bejelentkezve · $whenTxt" else "Bejelentkezve"
    }

    /* ------------------------------ frissítés / token ------------------------------ */

    /**
     * Érvényes hozzáférési token (szükség esetén frissítve). Visszaad null-t, ha nincs
     * bejelentkezés vagy a frissítés sikertelen (force esetén); különben a régi tokent.
     */
    fun accessToken(server: McpServer, force: Boolean = false): String? {
        val entry = readEntry(server.id) ?: return null
        if (entry.accessToken.isBlank()) return null
        val now = System.currentTimeMillis()
        val fresh = entry.expiresAt > 0 && entry.expiresAt - REFRESH_MARGIN_MS > now
        if (fresh && !force) return entry.accessToken
        if (entry.refreshToken.isBlank() || entry.tokenEndpoint.isBlank()) return if (force) entry.accessToken.ifBlank { null } else entry.accessToken
        return try {
            val rec = refresh(entry, now)
            val next = entry.copy(
                accessToken = rec.accessToken, tokenType = rec.tokenType, refreshToken = rec.refreshToken,
                tokenScope = rec.scope, expiresAt = rec.expiresAt, obtainedAt = rec.obtainedAt
            )
            saveEntry(server.id, next)
            next.accessToken
        } catch (e: Exception) {
            // Lejárt / visszavont frissítő token (pl. a Google Testing állapotú OAuth consent
            // képernyőjén a frissítő token 7 nap után lejár): a tárolt tokent töröljük, így a
            // kártya „Bejelentkezés szükséges” állapotot mutat, és egy kattintással újra lehet
            // bejelentkezni (access_type=offline, prompt=consent új frissítő tokent ad).
            val msg = (e.message ?: "").lowercase()
            val dead = listOf("invalid_grant", "invalid_client", "unauthorized_client", "expired", "revoked").any { msg.contains(it) }
            if (dead) {
                saveEntry(server.id, entry.copy(accessToken = "", refreshToken = "", expiresAt = 0L))
                return null
            }
            if (force) null else entry.accessToken
        }
    }

    /* --------------------------------- bejelentkezés -------------------------------- */

    /**
     * Teljes OAuth 2.1 bejelentkezés: felfedezés → (DCR vagy saját kliens) → böngésző →
     * helyi callback → token csere → mentés a titkos tárolóba. A böngészőt az openBrowser
     * nyitja meg (a hívó adja: Intent ACTION_VIEW).
     */
    fun login(server: McpServer, openBrowser: (String) -> Unit, timeoutMs: Long = CALLBACK_TIMEOUT_MS): OAuthEntry {
        val prev = readEntry(server.id)
        val manualSecret = SecretStore.get(clientSecretKey(server.id))
        val discovery = discover(server.url, server.issuer)
        // Google-os bejelentkezés: nincs resource paraméter, access_type=offline + prompt=consent kell.
        val google = isGoogleOAuth(discovery.metadata, server.issuer.ifBlank { discovery.issuer })
        val disc = if (google) discovery.copy(resource = "") else discovery
        CallbackServer(timeoutMs).use { cb ->
            val redirectUri = cb.redirectUri
            // Kliensválasztás: beépített Google kliens → saját (kézi) kliens → DCR.
            val choice = chooseClient(server, builtinGoogleClient(), manualSecret, prev?.clientSecret.orEmpty())
            var clientId = choice.clientId
            var clientSecret = choice.clientSecret
            var authMethod = choice.authMethod
            if (choice.useDcr) {
                val reg = registerClient(disc.metadata, redirectUri, CLIENT_NAME, server.scope)
                clientId = reg.clientId
                clientSecret = reg.clientSecret
                authMethod = reg.tokenEndpointAuthMethod
            }
            val (verifier, challenge) = createPkce()
            val state = randomState()
            val url = buildAuthorizationUrl(
                disc.metadata.authorizationEndpoint, clientId, redirectUri, server.scope, state, challenge,
                disc.resource, if (google) googleAuthParams() else emptyList()
            )
            openBrowser(url)
            val code = cb.awaitCode(state)
            val rec = exchangeCode(disc, clientId, clientSecret, authMethod, code, verifier, redirectUri)
            val entry = OAuthEntry(
                clientId = clientId, clientSecret = clientSecret, tokenEndpointAuthMethod = authMethod,
                useDcr = choice.useDcr,
                issuer = disc.issuer, authorizationEndpoint = disc.metadata.authorizationEndpoint,
                tokenEndpoint = disc.metadata.tokenEndpoint, registrationEndpoint = disc.metadata.registrationEndpoint,
                resource = disc.resource, scope = server.scope, redirectUri = redirectUri,
                accessToken = rec.accessToken, tokenType = rec.tokenType, refreshToken = rec.refreshToken,
                tokenScope = rec.scope, expiresAt = rec.expiresAt, obtainedAt = rec.obtainedAt,
                google = google, builtinClient = choice.usedBuiltin
            )
            saveEntry(server.id, entry)
            return entry
        }
    }
}
