import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Az aláírás kulcstárát (keystore) a CI a GitHub Secretsből tölti le fájlba, és a
// KEYSTORE_FILE / KEYSTORE_PASSWORD / KEY_ALIAS / KEY_PASSWORD környezeti változókkal adja át.
// Ha ezek nincsenek meg (helyi fejlesztés), a release build a debug kulccsal készül, hogy
// a fordítás és a telepítés így is működjön.
val keystoreFile = System.getenv("KEYSTORE_FILE")?.let { file(it) }?.takeIf { it.exists() }
// A verziószám egyetlen helyen áll: új kiadásnál csak ezt kell átírni.
// A versionCode ebből számolódik (fő*10000 + mellék*100 + javítás), így mindig nő, és az
// Android elfogadja frissítésként (ugyanaz a versionCode nem települ felül).
val appVersionName = "1.0.11"
val appVersionCode = appVersionName.split(".").map { it.toIntOrNull() ?: 0 }
    .let { (it.getOrElse(0) { 0 } * 10000) + (it.getOrElse(1) { 0 } * 100) + it.getOrElse(2) { 0 } }
// Beépített Google OAuth kliens a Google Workspace Connectorokhoz (Gmail, Drive, Naptár, Docs,
// Sheets, Slides, Tasks, Chat, Meet, Keep, Névjegyzék). A kliens-azonosító nem titok, alapértéke
// a treeai-connectors projekté; a titok a build időpontjában a GitHub Secretsből
// (GOOGLE_MCP_CLIENT_SECRET) kerül a BuildConfigba – a forrásba és a felületre nem. Titok nélkül
// a régi út marad: a Google-os Connectoroknál saját kliens-azonosító űrlap jelenik meg.
val googleMcpClientId = (System.getenv("GOOGLE_MCP_CLIENT_ID") ?: "").ifBlank {
    "958604521538-ipjgq0kl3ghflueo0tbf9u8a1bja0fpe.apps.googleusercontent.com"
}
val googleMcpClientSecret = System.getenv("GOOGLE_MCP_CLIENT_SECRET") ?: ""

android {
    namespace = "hu.treeai.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "hu.treeai.android"
        minSdk = 26
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersionName
        resourceConfigurations += listOf("hu", "en")
        buildConfigField("String", "UPDATE_REPO", "\"Noel-Mtf/treeai\"")
        buildConfigField("String", "UPDATE_ASSET_PREFIX", "\"TreeAI-Android-\"")
        buildConfigField("String", "GOOGLE_MCP_CLIENT_ID", "\"$googleMcpClientId\"")
        buildConfigField("String", "GOOGLE_MCP_CLIENT_SECRET", "\"$googleMcpClientSecret\"")
    }

    signingConfigs {
        if (keystoreFile != null) {
            create("release") {
                storeFile = keystoreFile
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KEY_ALIAS")
                keyPassword = System.getenv("KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
        freeCompilerArgs += listOf("-Xjvm-default=all")
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging {
        resources {
            excludes += setOf("META-INF/{AL2.0,LGPL2.1}", "META-INF/DEPENDENCIES", "META-INF/LICENSE*", "META-INF/NOTICE*")
        }
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("io.coil-kt:coil-compose:2.7.0")
    // OCR: beépített, offline latin betűs szövegfelismerő (szkennelt PDF és kép)
    implementation("com.google.mlkit:text-recognition:16.0.1")
    // Mappafigyelő háttérellenőrzés (kb. 15 percenként, WorkManager)
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    // Fájlmegnyitó (1.0.3): 7z és RAR archívumok, valamint SAF mappába kibontás
    implementation("org.apache.commons:commons-compress:1.27.1")
    implementation("org.tukaani:xz:1.10")
    implementation("com.github.junrar:junrar:8.1.2")
    implementation("androidx.documentfile:documentfile:1.0.1")

    testImplementation("junit:junit:4.13.2")
}
