package hu.treeai.android

import hu.treeai.android.core.AppJson
import hu.treeai.android.mcp.McpOAuth
import hu.treeai.android.mcp.OAuthError
import hu.treeai.android.mcp.OAuthEntry
import hu.treeai.android.mcp.OAuthMetadata
import hu.treeai.android.model.McpServer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class McpOAuthTest {
    @Test fun pkceMatchesRfc7636Vector() {
        // RFC 7636, B. függelék
        val verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", McpOAuth.challengeFor(verifier))
    }

    @Test fun createPkceProducesUrlSafeVerifierAndChallenge() {
        val random = ByteArray(48) { it.toByte() }
        val (verifier, challenge) = McpOAuth.createPkce(random)
        assertEquals(64, verifier.length)
        assertEquals(43, challenge.length) // SHA-256 = 32 bájt → 43 base64url karakter
        assertTrue(Regex("^[A-Za-z0-9_-]+$").matches(verifier))
        assertTrue(Regex("^[A-Za-z0-9_-]+$").matches(challenge))
        assertEquals(McpOAuth.challengeFor(verifier), challenge)
        // a verifier a véletlen bájtok base64url alakja (csonkolás nélkül)
        assertEquals(McpOAuth.b64url(random), verifier)
        // két különböző hívás különböző értéket ad
        assertTrue(McpOAuth.createPkce().first != McpOAuth.createPkce().first)
    }

    @Test fun randomStateIsUrlSafeAndLong() {
        val s = McpOAuth.randomState()
        assertEquals(32, s.length) // 24 bájt
        assertTrue(Regex("^[A-Za-z0-9_-]+$").matches(s))
        assertTrue(s != McpOAuth.randomState())
    }

    @Test fun b64urlHasNoPadding() {
        assertEquals("AQID", McpOAuth.b64url(byteArrayOf(1, 2, 3)))
        assertEquals("-_8", McpOAuth.b64url(byteArrayOf(0xFB.toByte(), 0xFF.toByte())))
        assertFalse(McpOAuth.b64url(byteArrayOf(1)).contains("="))
    }

    @Test fun parseResourceMetadataHeaderFindsQuotedAndBareUrl() {
        val quoted = "Bearer realm=\"mcp\", resource_metadata=\"https://pelda.hu/.well-known/oauth-protected-resource\", error=\"invalid_token\""
        assertEquals("https://pelda.hu/.well-known/oauth-protected-resource", McpOAuth.parseResourceMetadataHeader(quoted))
        assertEquals("https://pelda.hu/meta", McpOAuth.parseResourceMetadataHeader("Bearer resource_metadata=https://pelda.hu/meta, scope=\"x\""))
        assertNull(McpOAuth.parseResourceMetadataHeader(null))
        assertNull(McpOAuth.parseResourceMetadataHeader(""))
        assertNull(McpOAuth.parseResourceMetadataHeader("Bearer realm=\"x\""))
    }

    @Test fun parseRealm() {
        assertEquals("https://auth.pelda.hu", McpOAuth.parseRealm("Bearer realm=\"https://auth.pelda.hu\", error=\"invalid_token\""))
        assertNull(McpOAuth.parseRealm("Bearer"))
    }

    @Test fun originKeepsPort() {
        assertEquals("https://pelda.hu", McpOAuth.originOf("https://pelda.hu/mcp/v1"))
        assertEquals("https://pelda.hu:8443", McpOAuth.originOf("https://pelda.hu:8443/mcp"))
        assertEquals("http://127.0.0.1:5000", McpOAuth.originOf("http://127.0.0.1:5000/callback?x=1"))
    }

    @Test fun wellKnownCandidatesFollowRfc8414() {
        assertEquals(
            listOf(
                "https://auth.pelda.hu/.well-known/oauth-authorization-server/tenant",
                "https://auth.pelda.hu/tenant/.well-known/oauth-authorization-server",
                "https://auth.pelda.hu/.well-known/oauth-authorization-server"
            ),
            McpOAuth.wellKnownCandidates("https://auth.pelda.hu/tenant", "oauth-authorization-server")
        )
        assertEquals(
            listOf("https://auth.pelda.hu/.well-known/openid-configuration"),
            McpOAuth.wellKnownCandidates("https://auth.pelda.hu/", "openid-configuration")
        )
        // záró perjel nélkül is ugyanaz
        assertEquals(
            listOf("https://auth.pelda.hu/.well-known/oauth-authorization-server"),
            McpOAuth.wellKnownCandidates("https://auth.pelda.hu", "oauth-authorization-server")
        )
    }

    @Test fun buildAuthorizationUrlHasAllParameters() {
        val url = McpOAuth.buildAuthorizationUrl(
            "https://auth.pelda.hu/authorize", "client-123", "http://127.0.0.1:4711/callback", "openid email", "státusz", "CHAL", "https://mcp.pelda.hu/mcp"
        )
        assertTrue(url.startsWith("https://auth.pelda.hu/authorize?"))
        assertTrue(url.contains("response_type=code"))
        assertTrue(url.contains("client_id=client-123"))
        assertTrue(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A4711%2Fcallback"))
        assertTrue(url.contains("code_challenge=CHAL"))
        assertTrue(url.contains("code_challenge_method=S256"))
        assertTrue(url.contains("state=st%C3%A1tusz"))
        assertTrue(url.contains("scope=openid%20email"))
        assertTrue(url.contains("resource=https%3A%2F%2Fmcp.pelda.hu%2Fmcp"))
        // scope és resource nélkül nem kerül be
        val plain = McpOAuth.buildAuthorizationUrl("https://auth.pelda.hu/authorize", "c", "http://127.0.0.1:1/callback", "", "s", "x")
        assertFalse(plain.contains("scope="))
        assertFalse(plain.contains("resource="))
        // meglévő lekérdezéshez & jellel fűz
        val withQuery = McpOAuth.buildAuthorizationUrl("https://auth.pelda.hu/authorize?tenant=1", "c", "http://127.0.0.1:1/callback", "", "s", "x")
        assertTrue(withQuery.contains("?tenant=1&response_type=code"))
    }

    @Test fun pickAuthMethod() {
        assertEquals("none", McpOAuth.pickAuthMethod(emptyList()))
        assertEquals("none", McpOAuth.pickAuthMethod(listOf("client_secret_basic", "none")))
        assertEquals("client_secret_post", McpOAuth.pickAuthMethod(listOf("client_secret_basic", "client_secret_post")))
        assertEquals("client_secret_basic", McpOAuth.pickAuthMethod(listOf("client_secret_basic")))
        assertEquals("private_key_jwt", McpOAuth.pickAuthMethod(listOf("private_key_jwt")))
    }

    @Test fun useBasicAuthFollowsSupportedMethods() {
        assertTrue(McpOAuth.useBasicAuth("client_secret_basic", emptyList()))
        assertFalse(McpOAuth.useBasicAuth("client_secret_post", emptyList()))
        assertFalse(McpOAuth.useBasicAuth("client_secret_post", listOf("client_secret_basic", "client_secret_post")))
        assertTrue(McpOAuth.useBasicAuth("", listOf("client_secret_basic")))
        assertTrue(McpOAuth.useBasicAuth("none", listOf("client_secret_basic")))
        assertFalse(McpOAuth.useBasicAuth("", listOf("client_secret_basic", "client_secret_post")))
    }

    @Test fun basicAuthHeaderEncodesIdAndSecret() {
        val h = McpOAuth.basicAuthHeader("abc-123", "s3cr3t")
        assertTrue(h.startsWith("Basic "))
        val decoded = String(Base64.getDecoder().decode(h.removePrefix("Basic ")), Charsets.UTF_8)
        assertEquals("abc-123:s3cr3t", decoded)
        // az URL-kódolt alakot használja (mint a laptopos app)
        val h2 = McpOAuth.basicAuthHeader("a b", "x&y")
        val d2 = String(Base64.getDecoder().decode(h2.removePrefix("Basic ")), Charsets.UTF_8)
        assertEquals("a%20b:x%26y", d2)
    }

    @Test fun tokenRecordComputesExpiryAndKeepsRefreshToken() {
        val now = 1_700_000_000_000L
        val j = Json.parseToJsonElement("""{"access_token":"at-1","token_type":"Bearer","refresh_token":"rt-1","expires_in":3600,"scope":"read write"}""").let { it as JsonObject }
        val rec = McpOAuth.tokenRecord(j, now)
        assertEquals("at-1", rec.accessToken)
        assertEquals("Bearer", rec.tokenType)
        assertEquals("rt-1", rec.refreshToken)
        assertEquals("read write", rec.scope)
        assertEquals(now + 3_600_000L, rec.expiresAt)
        assertEquals(now, rec.obtainedAt)

        // a frissítés válasza nem tartalmaz refresh_token-t → az előző megmarad
        val j2 = Json.parseToJsonElement("""{"access_token":"at-2"}""").let { it as JsonObject }
        val rec2 = McpOAuth.tokenRecord(j2, now + 1000, rec)
        assertEquals("at-2", rec2.accessToken)
        assertEquals("rt-1", rec2.refreshToken)
        assertEquals("read write", rec2.scope)
        assertEquals("Bearer", rec2.tokenType)
        assertEquals(0L, rec2.expiresAt) // nincs expires_in → nem jár le
        assertEquals(now + 1000, rec2.obtainedAt)

        // expires_in szövegként (egyes szerverek így adják)
        val j3 = Json.parseToJsonElement("""{"access_token":"at-3","expires_in":"120"}""").let { it as JsonObject }
        assertEquals(now + 120_000L, McpOAuth.tokenRecord(j3, now).expiresAt)
    }

    @Test fun formEncodeAndParseQuery() {
        assertEquals("a=1&b=hello%20world", McpOAuth.formEncode(listOf("a" to "1", "b" to "hello world")))
        assertEquals("x=a%26b", McpOAuth.formEncode(listOf("x" to "a&b")))
        val q = McpOAuth.parseQuery("code=abc%2F123&state=xy&empty=")
        assertEquals("abc/123", q["code"])
        assertEquals("xy", q["state"])
        assertEquals("", q["empty"])
        assertTrue(McpOAuth.parseQuery("").isEmpty())
    }

    @Test fun oauthEntryRoundTripsThroughJson() {
        val e = OAuthEntry(
            clientId = "cid", clientSecret = "csec", tokenEndpointAuthMethod = "client_secret_post", useDcr = false,
            issuer = "https://auth.pelda.hu", authorizationEndpoint = "https://auth.pelda.hu/authorize",
            tokenEndpoint = "https://auth.pelda.hu/token", resource = "https://mcp.pelda.hu/mcp", scope = "read",
            redirectUri = "http://127.0.0.1:4711/callback", accessToken = "at", refreshToken = "rt",
            tokenScope = "read write", expiresAt = 123L, obtainedAt = 456L
        )
        val raw = AppJson.encodeToString(OAuthEntry.serializer(), e)
        val back = AppJson.decodeFromString(OAuthEntry.serializer(), raw)
        assertEquals(e, back)
        assertTrue(raw.contains("clientSecret"))
    }

    @Test fun clientSecretAndApiKeyPrefixes() {
        assertEquals("mcp:mcp-gmail:oauth", McpOAuth.entryKey("mcp-gmail"))
        assertEquals("mcp:mcp-gmail:clientSecret", McpOAuth.clientSecretKey("mcp-gmail"))
        assertEquals("mcp:mcp-gmail:apikey", McpOAuth.apiKeyKey("mcp-gmail"))
    }

    /* ------------------- 1.0.6 – beépített Google OAuth kliens ------------------- */

    private val googleMeta = OAuthMetadata(
        issuer = "https://accounts.google.com",
        authorizationEndpoint = "https://accounts.google.com/o/oauth2/v2/auth",
        tokenEndpoint = "https://oauth2.googleapis.com/token"
    )
    private val plainMeta = OAuthMetadata(
        issuer = "https://auth.pelda.hu",
        authorizationEndpoint = "https://auth.pelda.hu/authorize",
        tokenEndpoint = "https://auth.pelda.hu/token"
    )
    private fun googleServer(
        id: String = "mcp-google-docs",
        useOwnClient: Boolean = false,
        clientId: String = "",
        builtinClient: String = "google",
        useDcr: Boolean = false,
        scope: String = "https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/drive.readonly"
    ) = McpServer(
        id = id, name = "Google Docs", url = "https://docsmcp.googleapis.com/mcp/v1", authType = "oauth",
        connectorId = "google-docs", issuer = "https://accounts.google.com", scope = scope,
        useDcr = useDcr, clientId = clientId, builtinClient = builtinClient, useOwnClient = useOwnClient
    )

    @Test fun isGoogleOAuthRecognisesGoogleEndpointsAndIssuer() {
        assertTrue(McpOAuth.isGoogleOAuth(googleMeta))
        assertTrue(McpOAuth.isGoogleOAuth(plainMeta.copy(authorizationEndpoint = "https://accounts.google.com/o/oauth2/v2/auth")))
        assertTrue(McpOAuth.isGoogleOAuth(plainMeta.copy(tokenEndpoint = "https://oauth2.googleapis.com/token")))
        assertTrue(McpOAuth.isGoogleOAuth(plainMeta, issuer = "https://accounts.google.com"))
        assertTrue(McpOAuth.isGoogleOAuth(plainMeta, issuer = "https://accounts.google.com/"))
        assertFalse(McpOAuth.isGoogleOAuth(plainMeta))
        assertFalse(McpOAuth.isGoogleOAuth(plainMeta, issuer = "https://github.com/login/oauth"))
        // a hasonló, de nem Google hoszt nem téveszt meg
        assertFalse(McpOAuth.isGoogleOAuth(plainMeta.copy(authorizationEndpoint = "https://accounts.google.com.evil.hu/auth")))
    }

    @Test fun googleAuthParamsRequireOfflineAndConsent() {
        val p = McpOAuth.googleAuthParams().toMap()
        assertEquals("offline", p["access_type"])
        assertEquals("consent", p["prompt"])
        assertEquals("true", p["include_granted_scopes"])
    }

    @Test fun googleAuthorizationUrlHasOfflineConsentNoResourceAndCatalogScopes() {
        val scope = "https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file"
        val url = McpOAuth.buildAuthorizationUrl(
            googleMeta.authorizationEndpoint, "beepitett-kliens.apps.googleusercontent.com",
            "http://127.0.0.1:4711/callback", scope, "state-1", "challenge-1",
            resource = "", extraParams = McpOAuth.googleAuthParams()
        )
        val q = McpOAuth.parseQuery(url.substringAfter("?"))
        assertEquals("https://accounts.google.com/o/oauth2/v2/auth", url.substringBefore("?"))
        assertEquals("code", q["response_type"])
        assertEquals("beepitett-kliens.apps.googleusercontent.com", q["client_id"])
        assertEquals("http://127.0.0.1:4711/callback", q["redirect_uri"])
        assertEquals("S256", q["code_challenge_method"])
        assertEquals("state-1", q["state"])
        assertEquals(scope, q["scope"])
        assertEquals("offline", q["access_type"])
        assertEquals("consent", q["prompt"])
        assertEquals("true", q["include_granted_scopes"])
        assertNull("Google-nál nincs resource paraméter", q["resource"])
        assertTrue(q["redirect_uri"]!!.matches(Regex("^http://127\\.0\\.0\\.1:\\d+/callback$")))
        // nem Google szervernél nincs access_type/prompt, és a resource megmarad
        val other = McpOAuth.buildAuthorizationUrl(
            plainMeta.authorizationEndpoint, "cid", "http://127.0.0.1:4711/callback", "read", "s", "c",
            resource = "https://mcp.pelda.hu/mcp", extraParams = emptyList()
        )
        val oq = McpOAuth.parseQuery(other.substringAfter("?"))
        assertEquals("https://mcp.pelda.hu/mcp", oq["resource"])
        assertNull(oq["access_type"])
        assertNull(oq["prompt"])
    }

    @Test fun builtinGoogleClientNeedsSecretAndFallsBackToDefaultId() {
        assertEquals(
            "958604521538-ipjgq0kl3ghflueo0tbf9u8a1bja0fpe.apps.googleusercontent.com",
            McpOAuth.DEFAULT_GOOGLE_MCP_CLIENT_ID
        )
        // titok nélkül nincs beépített kliens (ilyenkor a régi út: saját kliens űrlap)
        assertNull(McpOAuth.builtinGoogleClient(secret = "", id = ""))
        assertNull(McpOAuth.builtinGoogleClient(secret = "   ", id = McpOAuth.DEFAULT_GOOGLE_MCP_CLIENT_ID))
        // csak titokkal: az alapértelmezett kliens-azonosító megy
        val onlySecret = McpOAuth.builtinGoogleClient(secret = "titok-123", id = "")
        assertEquals(McpOAuth.DEFAULT_GOOGLE_MCP_CLIENT_ID, onlySecret!!.clientId)
        assertEquals("titok-123", onlySecret.clientSecret)
        // megadott azonosítóval az megy
        val custom = McpOAuth.builtinGoogleClient(secret = "titok-456", id = "sajat-google-kliens-999")
        assertEquals("sajat-google-kliens-999", custom!!.clientId)
        assertEquals("titok-456", custom.clientSecret)
        // a build-ben lévő titok nem kerül a kliens-azonosítóba
        assertFalse(McpOAuth.DEFAULT_GOOGLE_MCP_CLIENT_ID.contains("titok"))
    }

    @Test fun builtinKindIsDerivedForOlderSavedServers() {
        // 1.0.5-ös mentés: nincs builtinClient mező, de a végpont Google-os
        assertEquals("google", McpOAuth.builtinKindOf(googleServer(builtinClient = "")))
        assertEquals("google", McpOAuth.builtinKindOf(googleServer(builtinClient = "").copy(url = "https://gmailmcp.googleapis.com/mcp/v1")))
        assertEquals("", McpOAuth.builtinKindOf(googleServer(builtinClient = "").copy(url = "https://api.githubcopilot.com/mcp/")))
        assertEquals("", McpOAuth.builtinKindOf(googleServer(builtinClient = "").copy(authType = "apikey")))
        assertEquals("", McpOAuth.builtinKindOf(googleServer(builtinClient = "").copy(url = "https://notgoogleapis.com/mcp")))
        // a tárolt jelölő elsőbbséget élvez
        assertEquals("google", McpOAuth.builtinKindOf(googleServer(builtinClient = "google")))
    }

    @Test fun chooseClientPrefersBuiltinThenOwnThenDcr() {
        val builtin = McpOAuth.BuiltinGoogleClient("beepitett-kliens.apps.googleusercontent.com", "beepitett-titok")
        // 1) beépített Google kliens: automatikus, nincs DCR, nincs saját űrlap
        val c1 = McpOAuth.chooseClient(googleServer(), builtin = builtin)
        assertEquals("beepitett-kliens.apps.googleusercontent.com", c1.clientId)
        assertEquals("beepitett-titok", c1.clientSecret)
        assertEquals("client_secret_post", c1.authMethod)
        assertTrue(c1.usedBuiltin)
        assertFalse(c1.useDcr)
        // 1b) régi (1.0.5-ös) mentésnél is a végpontból felismert beépített kliens megy
        val c1b = McpOAuth.chooseClient(googleServer(builtinClient = ""), builtin = builtin)
        assertTrue(c1b.usedBuiltin)
        assertEquals("beepitett-kliens.apps.googleusercontent.com", c1b.clientId)
        // 2) a felhasználó sajátot kér: a megadott kliens-azonosító és a titkos tárolóban lévő titok
        val c2 = McpOAuth.chooseClient(
            googleServer(useOwnClient = true, clientId = "sajat-kliens-777"), builtin = builtin,
            manualSecret = "sajat-titok-888", prevSecret = "regi-titok"
        )
        assertEquals("sajat-kliens-777", c2.clientId)
        assertEquals("sajat-titok-888", c2.clientSecret)
        assertEquals("client_secret_post", c2.authMethod)
        assertFalse(c2.usedBuiltin)
        assertFalse(c2.useDcr)
        // 2b) ha nincs új titok, a korábbi bejegyzés titka marad
        val c2b = McpOAuth.chooseClient(googleServer(useOwnClient = true, clientId = "sajat-kliens-777"), builtin = builtin, prevSecret = "regi-titok")
        assertEquals("regi-titok", c2b.clientSecret)
        // 2c) titok nélküli saját kliens: PKCE, none hitelesítés
        val c2c = McpOAuth.chooseClient(googleServer(useOwnClient = true, clientId = "sajat-kliens-777"), builtin = builtin)
        assertEquals("none", c2c.authMethod)
        assertEquals("", c2c.clientSecret)
        // 3) titok nélküli build (nincs beépített kliens): a régi út – saját kliens-azonosító kell
        val err = assertThrows(OAuthError::class.java) { McpOAuth.chooseClient(googleServer(), builtin = null) }
        assertEquals("no-client", err.code)
        assertTrue(err.message!!.contains("saját kliens-azonosító"))
        // 3b) titok nélkül, de megadott kliens-azonosítóval azzal megy
        val c3 = McpOAuth.chooseClient(googleServer(clientId = "sajat-kliens-777"), builtin = null, manualSecret = "sajat-titok")
        assertEquals("sajat-kliens-777", c3.clientId)
        assertFalse(c3.usedBuiltin)
        // 4) nem Google szerver + beépített kliens elérhető: nem a Google klienst használja
        val gh = googleServer(builtinClient = "").copy(url = "https://api.githubcopilot.com/mcp/", useDcr = true, scope = "")
        val c4 = McpOAuth.chooseClient(gh, builtin = builtin)
        assertTrue("DCR", c4.useDcr)
        assertFalse(c4.usedBuiltin)
        assertEquals("", c4.clientId)
        // 5) DCR engedélyezett szerver kliens-azonosító nélkül
        val c5 = McpOAuth.chooseClient(gh.copy(useDcr = true), builtin = null)
        assertTrue(c5.useDcr)
    }

    @Test fun oauthEntryStoresGoogleAndBuiltinFlags() {
        val e = OAuthEntry(
            clientId = "beepitett-kliens.apps.googleusercontent.com", tokenEndpointAuthMethod = "client_secret_post",
            useDcr = false, issuer = "https://accounts.google.com", tokenEndpoint = "https://oauth2.googleapis.com/token",
            resource = "", scope = "https://www.googleapis.com/auth/documents", accessToken = "at", refreshToken = "rt",
            google = true, builtinClient = true
        )
        val back = AppJson.decodeFromString(OAuthEntry.serializer(), AppJson.encodeToString(OAuthEntry.serializer(), e))
        assertEquals(e, back)
        assertTrue(back.google)
        assertTrue(back.builtinClient)
        // a régi (1.0.5-ös) bejegyzés alapértékei: nem Google, nem beépített kliens
        val old = AppJson.decodeFromString(OAuthEntry.serializer(), """{"clientId":"cid","accessToken":"at"}""")
        assertFalse(old.google)
        assertFalse(old.builtinClient)
    }
}
