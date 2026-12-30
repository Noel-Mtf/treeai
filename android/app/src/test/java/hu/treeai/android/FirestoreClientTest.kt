package hu.treeai.android

import hu.treeai.android.core.b64url
import hu.treeai.android.core.sha256
import hu.treeai.android.remote.FirestoreClient
import hu.treeai.android.remote.FirestoreException
import hu.treeai.android.sync.CloudNotes
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.BufferedInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import java.util.concurrent.Executors

/**
 * A Firestore REST klienst helyi HTTP szerverrel próbáljuk ki: anonim bejelentkezés,
 * token-frissítés 401 után, lapozás nextPageToken-nel, írás (PATCH) és törlés (DELETE).
 *
 * A teszt-szerver szándékosan csak `java.net.ServerSocket`-et használ (a `com.sun.net.httpserver`
 * nincs benne az Android teszt-osztályútvonalában), és HTTP/1.1-et beszél `Connection: close`-szal.
 */
class FirestoreClientTest {

    /** Apró HTTP/1.1 szerver egy szálonként egy kéréssel. */
    private class MiniHttp(private val handler: (method: String, target: String, headers: Map<String, String>, body: String) -> Pair<Int, String>) {
        private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        private val pool = Executors.newCachedThreadPool()
        @Volatile private var running = true
        val port: Int get() = server.localPort

        init {
            pool.execute {
                while (running) {
                    val s: Socket = try { server.accept() } catch (e: Exception) { break }
                    pool.execute { runCatching { handle(s) } }
                }
            }
        }

        private fun readLine(input: BufferedInputStream): String? {
            val sb = StringBuilder()
            while (true) {
                val b = input.read()
                if (b < 0) return if (sb.isEmpty()) null else sb.toString()
                if (b == '\n'.code) break
                if (b != '\r'.code) sb.append(b.toChar())
            }
            return sb.toString()
        }

        private fun handle(sock: Socket) {
            sock.use { s ->
                s.soTimeout = 5000
                val input = BufferedInputStream(s.getInputStream())
                val out = s.getOutputStream()
                val reqLine = readLine(input) ?: return
                val parts = reqLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0]
                val target = parts[1]
                val headers = HashMap<String, String>()
                while (true) {
                    val line = readLine(input) ?: break
                    if (line.isEmpty()) break
                    val i = line.indexOf(':')
                    if (i > 0) headers[line.substring(0, i).trim().lowercase()] = line.substring(i + 1).trim()
                }
                val len = headers["content-length"]?.toIntOrNull() ?: 0
                val buf = ByteArray(len)
                var read = 0
                while (read < len) {
                    val n = input.read(buf, read, len - read)
                    if (n < 0) break
                    read += n
                }
                val body = String(buf, 0, read, Charsets.UTF_8)
                val (code, resp) = handler(method, target, headers, body)
                val bytes = resp.toByteArray(Charsets.UTF_8)
                val head = "HTTP/1.1 $code ${if (code == 200) "OK" else "ERR"}\r\n" +
                    "Content-Type: application/json; charset=utf-8\r\n" +
                    "Content-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
                out.write(head.toByteArray(Charsets.US_ASCII))
                out.write(bytes)
                out.flush()
            }
        }

        fun stop() {
            running = false
            runCatching { server.close() }
            pool.shutdownNow()
        }
    }

    private lateinit var server: MiniHttp
    private lateinit var base: String
    private val requests = Collections.synchronizedList(mutableListOf<String>())
    private val bodies = Collections.synchronizedList(mutableListOf<String>())
    @Volatile private var failTokenRefresh = false
    @Volatile private var deleteCode = 200
    @Volatile private var validToken = "tok2"

    @Before fun setUp() {
        server = MiniHttp { method, target, headers, body ->
            val path = target.substringBefore('?')
            val q = target.substringAfter('?', "")
            val auth = headers["authorization"] ?: ""
            requests.add("$method $path?$q [$auth]")
            if (body.isNotEmpty()) bodies.add(body)
            var code = 200
            var resp = "{}"
            when {
                path.endsWith("/v1/accounts:signUp") ->
                    resp = """{"idToken":"tok1","refreshToken":"ref1","expiresIn":"3600","localId":"uid1"}"""
                path.endsWith("/v1/token") -> {
                    if (failTokenRefresh) { code = 400; resp = """{"error":{"message":"INVALID_REFRESH_TOKEN"}}""" }
                    else resp = """{"id_token":"tok2","refresh_token":"ref2","expires_in":"3600","user_id":"uid1"}"""
                }
                method == "GET" && path.contains("/documents/treeaiNotes/") -> {
                    when {
                        auth != "Bearer $validToken" -> { code = 401; resp = """{"error":{"code":401,"message":"UNAUTHENTICATED"}}""" }
                        q.contains("pageToken=p2") -> resp = """{"documents":[
                            {"name":"projects/treeai-app/databases/(default)/documents/treeaiNotes/room1/notes/n2",
                             "fields":{"title":{"stringValue":"Második"},"updatedAt":{"integerValue":"2000"}}}]}"""
                        else -> resp = """{"documents":[
                            {"name":"projects/treeai-app/databases/(default)/documents/treeaiNotes/room1/notes/n1",
                             "fields":{"title":{"stringValue":"Első"},"body":{"stringValue":"Szöveg"},"updatedAt":{"integerValue":"1000"},"deleted":{"booleanValue":false},"ratio":{"doubleValue":0.5},"nincs":{"nullValue":null}}}],
                            "nextPageToken":"p2"}"""
                    }
                }
                method == "GET" && path.contains("/documents/treeaiRelay/") -> {
                    code = 404; resp = """{"error":{"code":404,"message":"NOT_FOUND"}}"""
                }
                method == "GET" && path.contains("/documents/forbidden/") -> {
                    code = 403; resp = """{"error":{"code":403,"message":"PERMISSION_DENIED"}}"""
                }
                method == "PATCH" -> resp = "{}"
                method == "DELETE" -> { code = deleteCode; resp = if (code == 200) "{}" else """{"error":{"code":404}}""" }
            }
            code to resp
        }
        base = "http://127.0.0.1:${server.port}"
    }

    @After fun tearDown() { server.stop() }

    private fun client() = FirestoreClient(
        projectId = "treeai-app", apiKey = "test-key",
        firestoreBase = base, identityBase = base, tokenBase = base
    )

    @Test fun signUpAnonymousReturnsTokens() {
        val c = client()
        c.ensureToken()
        // másodszor nem kér új tokent, amíg nem járt le
        c.ensureToken()
        assertEquals(1, requests.count { it.startsWith("POST /v1/accounts:signUp?key=test-key") })
        assertTrue(bodies.any { it.contains("returnSecureToken") })
        assertTrue(requests.none { it.contains("/v1/token") })
    }

    @Test fun listPathPaginatesAndMapsTypes() {
        val c = client()
        val docs = c.listPath("treeaiNotes/room1/notes", orderBy = "updatedAt", pageSize = 1)
        assertEquals(listOf("n1", "n2"), docs.map { it.id })
        assertEquals("Első", docs[0].str("title"))
        assertEquals("Szöveg", docs[0].str("body"))
        assertEquals(1000L, docs[0].long("updatedAt"))
        assertEquals(false, docs[0].bool("deleted"))
        assertEquals(0.5, (docs[0].fields["ratio"] as Number).toDouble(), 0.0001)
        assertEquals(null, docs[0].fields["nincs"])
        assertEquals("Második", docs[1].str("title"))
        // három GET: a lejárt tok1-gyel 401, majd tok2-vel az első oldal és a nextPageToken-es második
        val gets = requests.filter { it.startsWith("GET /v1/projects/treeai-app/databases/(default)/documents/treeaiNotes/") }
        assertEquals(3, gets.size)
        assertTrue(gets[0].contains("[Bearer tok1]"))
        val ok = gets.filter { it.contains("[Bearer tok2]") }
        assertEquals(2, ok.size)
        assertTrue(ok[0].contains("pageSize=1"))
        assertTrue(ok[0].contains("orderBy=updatedAt"))
        assertFalse(ok[0].contains("pageToken="))
        assertTrue(ok[1].contains("pageToken=p2"))
    }

    @Test fun expiredTokenRefreshesAndRetries() {
        val c = client()
        // az első bejelentkezés tok1-et ad, ami a szerver szerint lejárt → 401 → refresh → tok2 → újrapróbál
        val docs = c.listPath("treeaiNotes/room1/notes", pageSize = 100)
        assertEquals(listOf("n1", "n2"), docs.map { it.id })
        val tokens = requests.filter { it.contains("/v1/token") }
        assertEquals(1, tokens.size)
        assertTrue(bodies.any { it.contains("grant_type=refresh_token") && it.contains("refresh_token=ref1") })
        val gets = requests.filter { it.startsWith("GET /v1/projects/treeai-app/databases/(default)/documents/treeaiNotes/") }
        // első GET tok1-gyel (401), majd tok2-vel a két oldal (200)
        assertEquals(3, gets.size)
        assertTrue(gets[0].contains("[Bearer tok1]"))
        assertTrue(gets[1].contains("[Bearer tok2]"))
        assertTrue(gets[2].contains("[Bearer tok2]"))
    }

    @Test fun refreshFailureStillGives401() {
        failTokenRefresh = true
        val c = client()
        var err: FirestoreException? = null
        try { c.listPath("treeaiNotes/room1/notes") } catch (e: FirestoreException) { err = e }
        assertTrue("401 után sikertelen frissítésnél hibát kell dobni", err != null)
        assertEquals(401, err!!.status)
        // megpróbálta a frissítést, majd visszaesett névtelen bejelentkezésre és újrapróbálta
        assertTrue(requests.any { it.contains("/v1/token") })
        assertEquals(2, requests.count { it.startsWith("POST /v1/accounts:signUp") })
    }

    @Test fun missingCollectionIsEmptyList() {
        val c = client()
        val docs = c.list("room1", "events")
        assertTrue(docs.isEmpty())
        assertTrue(requests.any { it.contains("/documents/treeaiRelay/room1/events") })
    }

    @Test fun forbiddenThrows() {
        val c = client()
        var err: FirestoreException? = null
        try { c.listPath("forbidden/x") } catch (e: FirestoreException) { err = e }
        assertTrue(err != null)
        assertEquals(403, err!!.status)
        assertTrue(err!!.message!!.contains("403"))
    }

    @Test fun setPathSendsPatchWithTypedFields() {
        val c = client()
        c.setPath("treeaiNotes/room1/notes", "n9", mapOf("title" to "Új", "updatedAt" to 1234L, "deleted" to false, "ratio" to 0.25))
        val patch = requests.first { it.startsWith("PATCH /v1/projects/treeai-app/databases/(default)/documents/treeaiNotes/room1/notes/n9") }
        assertTrue(patch.contains("[Bearer tok1]"))
        val body = bodies.first { it.contains("\"fields\"") }
        assertTrue(body.contains("\"stringValue\":\"Új\""))
        assertTrue(body.contains("\"integerValue\":\"1234\""))
        assertTrue(body.contains("\"booleanValue\":false"))
        assertTrue(body.contains("\"doubleValue\":0.25"))
    }

    @Test fun writeAndRemoveRelayDocs() {
        val c = client()
        c.write("room1", "events", "e1", mapOf("type" to "req"))
        assertTrue(requests.any { it.startsWith("PATCH /v1/projects/treeai-app/databases/(default)/documents/treeaiRelay/room1/events/e1") })
        c.remove("room1", "events", "e1")
        assertTrue(requests.any { it.startsWith("DELETE /v1/projects/treeai-app/databases/(default)/documents/treeaiRelay/room1/events/e1") })
        // a 404-es törlés is rendben van (már nincs ott)
        deleteCode = 404
        c.remove("room1", "events", "e1")
    }

    @Test fun relayCollectionIsTreeaiRelayByDefault() {
        val c = client()
        assertEquals("treeaiRelay", c.collection)
        assertEquals("treeai-app", c.projectId)
        // a beépített Firebase konfig a treeai-app projekthez tartozik
        assertEquals("treeai-app", FirestoreClient.PROJECT_ID)
    }

    @Test fun cloudNotesSyncIdMatchesDesktopFormula() {
        val id = CloudNotes.syncId("csalad-2026")
        assertEquals(32, id.length)
        assertFalse(id.contains("="))
        // ugyanaz a kód mindig ugyanazt a szobát adja, más kód másikat
        assertEquals(id, CloudNotes.syncId("csalad-2026"))
        assertTrue(id != CloudNotes.syncId("csalad-2027"))
        assertEquals("treeaiNotes/$id/notes", CloudNotes.path("csalad-2026"))
        // a formula a desktopéval egyezik: b64url(sha256("treeai-notes-room|" + code)).take(32)
        assertEquals(b64url(sha256("treeai-notes-room|csalad-2026")).take(32), id)
    }
}
