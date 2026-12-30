package hu.treeai.android.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Külön, AndroidKeyStore-védett tároló a jegyzetszinkron titkához. */
object SecurePrefs {
    private const val ALIAS = "treeai_sync_code"
    private const val PREF = "secure_sync_code"
    private const val IV_BYTES = 12
    private const val KEY_BITS = 256

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(KEY_BITS)
                .build()
        )
        return generator.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val iv = cipher.iv
        val ciphertext = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(iv, Base64.NO_WRAP or Base64.NO_PADDING) + ":" +
            Base64.encodeToString(ciphertext, Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun decrypt(packed: String): String {
        val parts = packed.split(":")
        require(parts.size == 2) { "Érvénytelen titkosított szinkronkód." }
        val iv = Base64.decode(parts[0], Base64.NO_WRAP or Base64.NO_PADDING)
        require(iv.size == IV_BYTES) { "Érvénytelen titkosítási IV." }
        val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP or Base64.NO_PADDING)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }

    /** Null sikeres olvasást jelent, nem tárolt kódot; hiba esetén a Result sikertelen. */
    fun read(): Result<String?> = runCatching {
        Db.prefs.getString(PREF, null)?.let(::decrypt)
    }

    fun save(code: String): Result<Unit> = runCatching {
        require(code.isNotBlank()) { "Üres szinkronkód nem menthető." }
        Db.prefs.edit().putString(PREF, encrypt(code)).commit()
            .also { require(it) { "A biztonságos szinkronkód mentése sikertelen." } }
        Unit
    }

    fun clear(): Result<Unit> = runCatching {
        require(Db.prefs.edit().remove(PREF).commit()) { "A biztonságos szinkronkód törlése sikertelen." }
        Unit
    }

    /** 16 véletlen bájt, padding nélküli URL-biztos Base64-ben: legalább 128 bit entrópia. */
    fun generateSyncCode(): String {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }
}
