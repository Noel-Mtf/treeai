package hu.treeai.android.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import hu.treeai.android.core.AppJson
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Titkosított kulcs-érték tároló (1.0.5): a szolgáltatói API-kulcsok, az MCP OAuth tokenek és
 * kliens-titkok itt vannak, AndroidKeyStore-védett AES-256-GCM kulccsal titkosítva, egyetlen
 * SharedPreferences bejegyzésben (nem olvasható ki a telefonról, és nem kerül felhőbe).
 * A szinkronkód külön tárolóban van (SecurePrefs) – az nem változott.
 */
object SecretStore {
    private const val ALIAS = "treeai_secrets"
    private const val PREF = "secure_vault_v1"
    private const val IV_BYTES = 12

    /** Memóriabeli másolat; csak a sikeresen feloldott térkép kerül bele. */
    @Volatile private var cache: MutableMap<String, String>? = null

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val iv = cipher.iv
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(iv, Base64.NO_WRAP or Base64.NO_PADDING) + ":" +
            Base64.encodeToString(ct, Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun decrypt(packed: String): String {
        val parts = packed.split(":")
        require(parts.size == 2) { "Érvénytelen titkosított tár." }
        val iv = Base64.decode(parts[0], Base64.NO_WRAP or Base64.NO_PADDING)
        require(iv.size == IV_BYTES) { "Érvénytelen titkosítási IV." }
        val ct = Base64.decode(parts[1], Base64.NO_WRAP or Base64.NO_PADDING)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(ct), Charsets.UTF_8)
    }

    /* A térkép JSON-kódolása tiszta függvény (JVM teszttel ellenőrizhető). */
    fun encode(map: Map<String, String>): String =
        AppJson.encodeToString(MapSerializer(String.serializer(), String.serializer()), map.toSortedMap())

    fun decode(raw: String): Map<String, String> =
        runCatching { AppJson.decodeFromString(MapSerializer(String.serializer(), String.serializer()), raw) }.getOrDefault(emptyMap())

    @Synchronized
    private fun load(): MutableMap<String, String> {
        cache?.let { return it }
        val m = LinkedHashMap<String, String>()
        runCatching {
            Db.prefs.getString(PREF, null)?.let { packed -> m.putAll(decode(decrypt(packed))) }
        }
        cache = m
        return m
    }

    @Synchronized
    private fun persist(m: Map<String, String>) {
        cache = LinkedHashMap(m)
        runCatching {
            Db.prefs.edit().putString(PREF, encrypt(encode(m))).commit()
        }.onFailure { Db.securePrefsError.value = "A titkos tároló mentése nem sikerült: ${it.message}" }
    }

    /** Üres vagy hiányzó kulcs → "". */
    fun get(key: String): String = load()[key].orEmpty()

    fun has(key: String): Boolean = get(key).isNotBlank()

    /** Üres érték törli a bejegyzést. */
    fun set(key: String, value: String) {
        val m = LinkedHashMap(load())
        val v = value.trim()
        if (v.isEmpty()) m.remove(key) else m[key] = v
        persist(m)
    }

    fun remove(key: String) {
        val m = LinkedHashMap(load())
        if (m.remove(key) != null) persist(m)
    }

    /** Egy előtaggal kezdődő bejegyzések (pl. "provider:"). */
    fun withPrefix(prefix: String): Map<String, String> = load().filterKeys { it.startsWith(prefix) }

    /** Előtag szerinti törlés (pl. egy MCP szerver összes titka). */
    fun removePrefix(prefix: String) {
        val m = LinkedHashMap(load())
        val before = m.size
        m.keys.removeAll { it.startsWith(prefix) }
        if (m.size != before) persist(m)
    }

    /** 32 véletlen bájt URL-biztos Base64-ben (PKCE verifier, state, stb.). */
    fun randomUrlSafe(bytes: Int = 32): String {
        val b = ByteArray(bytes)
        SecureRandom().nextBytes(b)
        return Base64.encodeToString(b, Base64.NO_WRAP or Base64.NO_PADDING or Base64.URL_SAFE)
    }

    /* Szolgáltatói kulcsok */
    fun providerKey(preset: String): String = get("provider:$preset")
    fun setProviderKey(preset: String, key: String) = set("provider:$preset", key)
    fun providerKeys(): Map<String, String> = withPrefix("provider:").mapKeys { it.key.removePrefix("provider:") }
}
