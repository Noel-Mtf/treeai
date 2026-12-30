package hu.treeai.android

import hu.treeai.android.update.Updater
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdaterTest {
    @Test fun cleanVersion() {
        assertEquals("1.2.3", Updater.cleanVersion("v1.2.3"))
        assertEquals("1.2.3", Updater.cleanVersion(" 1.2.3-beta "))
        assertEquals("1.2.3", Updater.cleanVersion("v1.2.3+build5"))
        assertEquals("1.0.0", Updater.cleanVersion("1.0.0"))
    }

    @Test fun parseAssetVersion() {
        assertEquals("1.2.3", Updater.parseAssetVersion("TreeAI-Android-1.2.3.apk"))
        assertEquals("1.0.0", Updater.parseAssetVersion("TreeAI-Android-1.0.0.apk"))
        assertEquals("2.0", Updater.parseAssetVersion("TreeAI-Android-2.0.apk"))
        // a laptop telepítője és a hibakereső APK nem számít kiadásnak
        assertNull(Updater.parseAssetVersion("TreeAI-Setup-0.3.2.exe"))
        assertNull(Updater.parseAssetVersion("TreeAI-Android-1.0.0-debug.apk"))
        assertNull(Updater.parseAssetVersion("TreeAI-Android-1.0.0.apk.sha256"))
        assertNull(Updater.parseAssetVersion("app-release.apk"))
        assertNull(Updater.parseAssetVersion("TreeAI-Android-.apk"))
        assertNull(Updater.parseAssetVersion("TreeAI-Android-v1.0.0.apk"))
    }

    @Test fun parseAssetVersionMatchesBuildConfigPrefix() {
        assertEquals("9.8.7", Updater.parseAssetVersion("${BuildConfig.UPDATE_ASSET_PREFIX}9.8.7.apk"))
        // a hibakereső build verzióneve "-debug" végű; a tisztított verzió a build.gradle.kts-ben
        // megadott appVersionName (egy helyen), ezért a teszt nem kötődik egy konkrét verziószámhoz
        val clean = Updater.cleanVersion(BuildConfig.VERSION_NAME)
        assertEquals(BuildConfig.VERSION_NAME.substringBefore("-"), clean)
        assertTrue(Regex("^\\d+\\.\\d+\\.\\d+$").matches(clean))
        assertEquals("Noel-Mtf/treeai", BuildConfig.UPDATE_REPO)
    }

    @Test fun compareVersions() {
        assertTrue(Updater.compareVersions("1.0.0", "1.0.0") == 0)
        assertTrue(Updater.compareVersions("1.0.1", "1.0.0") > 0)
        assertTrue(Updater.compareVersions("1.0.0", "1.0.1") < 0)
        assertTrue(Updater.compareVersions("1.10.0", "1.9.9") > 0)
        assertTrue(Updater.compareVersions("2.0", "1.99.99") > 0)
        assertTrue(Updater.compareVersions("1.0", "1.0.0") == 0)
        assertTrue(Updater.compareVersions("v1.2.0-beta", "1.2.0") == 0)
        assertTrue(Updater.compareVersions("1.0.0", "1.0.0.1") < 0)
    }
}
