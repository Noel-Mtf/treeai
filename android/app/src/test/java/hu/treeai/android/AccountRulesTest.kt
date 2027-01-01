package hu.treeai.android

import hu.treeai.android.account.AccountRules
import hu.treeai.android.account.AccountSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 1.0.18 – a Google-bejelentkezés (Firebase bejelentkezés Google ID-tokennel) szabályainak öntesztje. */
class AccountRulesTest {
    private val now = 1_800_000_000_000L

    @Test fun signInBodyCarriesTheGoogleToken() {
        val body = AccountRules.signInWithIdpBody("google-id-token-123")
        assertTrue(body.contains("google-id-token-123"))
        assertTrue(body.contains("google.com"))
        assertTrue(body.contains("http://localhost"))
    }

    @Test fun sessionIsParsedFromFirebaseResponse() {
        val json = """{"idToken":"fb-id-token","refreshToken":"fb-refresh","expiresIn":"3600","localId":"uid-1","email":"noel@example.com","displayName":"Noel","photoUrl":"https://x/p.png"}"""
        val s = AccountRules.parseSession(json, now = now)
        assertNotNull(s)
        assertEquals("fb-id-token", s!!.idToken)
        assertEquals("fb-refresh", s.refreshToken)
        assertEquals("uid-1", s.uid)
        assertEquals("noel@example.com", s.email)
        assertEquals("Noel", s.name)
        assertEquals(now + 3_600_000L, s.expiresAt)
        // a tartalék (Google-fiókból jött) adatok akkor kellenek, ha a Firebase nem adja vissza
        val s2 = AccountRules.parseSession("""{"idToken":"t","localId":"u"}""", fallbackEmail = "g@example.com", fallbackName = "G", fallbackPicture = "https://p", now = now)
        assertEquals("g@example.com", s2!!.email)
        assertEquals("G", s2.name)
        // token nélkül nincs bejelentkezés
        assertNull(AccountRules.parseSession("""{"localId":"u"}"""))
        assertNull(AccountRules.parseSession("nem json"))
    }

    @Test fun sessionRoundTripAndValidity() {
        val s = AccountSession(email = "a@b.hu", name = "A", uid = "u", idToken = "t", refreshToken = "", expiresAt = now + 1000)
        val back = AccountRules.fromJson(AccountRules.toJson(s))
        assertEquals(s, back)
        assertTrue(back != null && AccountRules.usable(back, now))
        assertFalse(back != null && AccountRules.usable(back, now + 5000))
        assertTrue(back != null && AccountRules.usable(back.copy(refreshToken = "r"), now + 5000))
        assertFalse(back != null && AccountRules.usable(back.copy(idToken = ""), now))
        assertFalse(AccountRules.usable(null, now))
        assertEquals("Vendég mód", AccountRules.label(null))
        assertEquals("a@b.hu", AccountRules.label(s))
        assertEquals("A", AccountRules.label(s.copy(email = "")))
        assertEquals("Google-fiók", AccountRules.label(AccountSession()))
    }

    @Test fun firebaseErrorsAreHumanReadable() {
        assertTrue(AccountRules.firebaseError("""{"error":{"message":"INVALID_IDP_RESPONSE : bad token"}}""").contains("nem fogadta el"))
        assertTrue(AccountRules.firebaseError("""{"error":{"message":"OPERATION_NOT_ALLOWED"}}""").contains("nincs engedélyezve"))
        assertTrue(AccountRules.firebaseError("""{"error":{"message":"TOO_MANY_ATTEMPTS_TRY_LATER"}}""").contains("Túl sok"))
        assertTrue(AccountRules.firebaseError("""{"error":{"message":"WEIRD_CODE"}}""").contains("WEIRD_CODE"))
        assertTrue(AccountRules.firebaseError("nem json").contains("nem válaszolt"))
    }

    @Test fun credentialErrorsExplainWhatToDo() {
        assertTrue(AccountRules.credentialError("GetCredentialCancellationException").contains("megszakítottad"))
        val noCred = AccountRules.credentialError("NoCredentialException")
        assertTrue(noCred.contains("nincs Google-fiók"))
        assertTrue(AccountRules.credentialError("NoCredentialException", "Google Play services not available").contains("Play Services"))
        assertTrue(AccountRules.credentialError("UnsupportedDeviceException").contains("Android-verzió"))
        val dev = AccountRules.credentialError("GetCredentialProviderConfigurationException")
        assertTrue(dev.contains("hu.treeai.android"))
        assertTrue(dev.contains("SHA-1"))
        assertTrue(AccountRules.credentialError("GetCredentialInterruptedException").contains("félbeszakadt"))
        val other = AccountRules.credentialError("ValamiException", "részlet")
        assertTrue(other.contains("részlet"))
    }
}
