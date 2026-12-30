package hu.treeai.android.shop

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import hu.treeai.android.core.AppJson
import hu.treeai.android.data.Db
import kotlinx.serialization.Serializable
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * TreeAI – titkos bevásárlási profil (Android 1.0.1).
 *
 * A bankkártyaadatokat és a szállítási címet a felhasználó EGYSZER adja meg egy titkos űrlapon.
 * Az adatok AndroidKeyStore-ban őrzött AES-256-GCM kulccsal titkosítva, SharedPreferences-ben
 * tárolódnak; az AI soha nem látja őket: csak a maszkolt állapotot és a kitöltő szkriptet kapja.
 * A kártyaszámból legfeljebb az utolsó 4 jegy látszik a felületen.
 */
@Serializable
data class ShopProfileData(
    val cardNumber: String = "",
    val cardName: String = "",
    val expiry: String = "",
    val cvc: String = "",
    val fullName: String = "",
    val phone: String = "",
    val email: String = "",
    val postalCode: String = "",
    val city: String = "",
    val street: String = "",
    val note: String = "",
    val updatedAt: Long = 0L
) {
    fun addressMap(): Map<String, String> = mapOf(
        "fullName" to fullName, "phone" to phone, "email" to email, "postalCode" to postalCode,
        "city" to city, "street" to street, "note" to note
    ).filterValues { it.isNotBlank() }

    fun cardMap(): Map<String, String> = mapOf(
        "cardNumber" to cardNumber, "cardName" to cardName, "expiry" to expiry, "cvc" to cvc
    ).filterValues { it.isNotBlank() }

    fun complete(): Boolean = cardNumber.isNotBlank() && fullName.isNotBlank() && postalCode.isNotBlank() && city.isNotBlank() && street.isNotBlank()
}

object ShopProfile {
    private const val ALIAS = "treeai_shop_profile"
    private const val PREF = "shop_profile_enc"

    /** Maszkolt állapotsor (ez látszódhat a felületen és ezt látja az AI is). */
    fun statusLine(d: ShopProfileData?): String {
        if (d == null || (d.cardNumber.isBlank() && d.fullName.isBlank())) return "Nincs mentett bevásárlási profil."
        val sb = StringBuilder()
        if (d.cardNumber.isNotBlank()) {
            sb.append("Kártya: ${Shop.maskCardNumber(d.cardNumber)} (${Shop.brandOfCard(d.cardNumber)}${if (d.expiry.isNotBlank()) ", lejárat: ${maskExpiry(d.expiry)}" else ""})")
        } else sb.append("Kártya: nincs megadva")
        if (d.fullName.isNotBlank()) sb.append(" · Név: ${d.fullName}")
        if (d.city.isNotBlank() || d.postalCode.isNotBlank() || d.street.isNotBlank()) {
            sb.append(" · Cím: ${listOf(d.postalCode, d.city, d.street).filter { it.isNotBlank() }.joinToString(", ")}")
        }
        if (d.phone.isNotBlank()) sb.append(" · Telefon: ${maskTail(d.phone)}")
        if (d.email.isNotBlank()) sb.append(" · E-mail: ${maskEmail(d.email)}")
        if (!d.complete()) sb.append(" · HIÁNOS: a kártyaszám, a név és a teljes cím kell a fizetéshez")
        return sb.toString()
    }

    fun maskTail(s: String): String {
        val t = s.trim()
        if (t.length <= 4) return "••••"
        return "•••• " + t.takeLast(4)
    }

    fun maskExpiry(s: String): String {
        val v = Shop.prepareCheckoutValues(emptyMap(), mapOf("expiry" to s))["expiry"] ?: s
        return "••/••"
    }

    fun maskEmail(s: String): String {
        val at = s.indexOf('@')
        if (at <= 0) return "••••"
        val name = s.substring(0, at)
        val dom = s.substring(at)
        return if (name.length <= 2) "••$dom" else name.take(1) + "•••" + name.takeLast(1) + dom
    }

    /* ------------------------------ titkosítás ------------------------------ */

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String? = runCatching {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, secretKey())
        val ct = c.doFinal(plain.toByteArray(Charsets.UTF_8))
        Base64.encodeToString(c.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP)
    }.getOrNull()

    private fun decrypt(enc: String): String? = runCatching {
        val parts = enc.split(":")
        if (parts.size != 2) return null
        val iv = Base64.decode(parts[0], Base64.NO_WRAP)
        val ct = Base64.decode(parts[1], Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
        String(c.doFinal(ct), Charsets.UTF_8)
    }.getOrNull()

    fun save(d: ShopProfileData): Boolean {
        val json = AppJson.encodeToString(ShopProfileData.serializer(), d.copy(updatedAt = System.currentTimeMillis()))
        val enc = encrypt(json) ?: return false
        Db.prefs.edit().putString(PREF, enc).apply()
        return true
    }

    /** Csak az app belső kódja hívja (kitöltő szkript összeállításához); a felület és az AI nem kapja meg. */
    fun load(): ShopProfileData? {
        val enc = Db.prefs.getString(PREF, null) ?: return null
        val json = decrypt(enc) ?: return null
        return runCatching { AppJson.decodeFromString(ShopProfileData.serializer(), json) }.getOrNull()
    }

    fun exists(): Boolean = load()?.let { it.cardNumber.isNotBlank() || it.fullName.isNotBlank() } == true

    fun clear() {
        Db.prefs.edit().remove(PREF).apply()
    }

    fun status(): String = statusLine(load())
}
