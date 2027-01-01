'use strict';
/*
 * TreeAI 0.4.6 – TreeApps (app-stúdió) sablonok és forrásgenerátorok.
 *
 * Egy egyszerű, de valódi "app-leírás" (spec) alapján valódi projekteket készít:
 *   - Android: Kotlin + Jetpack Compose (Gradle projekt, APK-t ad)
 *   - Windows: Electron (JS/HTML/CSS, .exe-t ad electron-builderrel)
 *   - iOS: Expo (React Native, TSX) felhőbeli fordításhoz + SwiftUI forrás Macre
 *   - Előnézet: telefonkeretes HTML (a beépített böngészőben és a stúdióban)
 *
 * A modul nem függ az Electrontól (tesztekből is hívható).
 */

const fs = require('fs');
const path = require('path');

const PREVIEW_TEMPLATE = path.join(__dirname, 'apps-preview.html');

const ACCENTS = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#16a34a', '#0891b2', '#ca8a04', '#dc2626'];

function str(v, max) {
  const s = v == null ? '' : String(v);
  return s.length > (max || 2000) ? s.slice(0, max || 2000) : s;
}

function slug(s, fallback) {
  const out = String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return out || fallback || 'app';
}

function camel(s, fallback) {
  const parts = slug(s, fallback).split('-').filter(Boolean);
  if (!parts.length) return fallback || 'App';
  return parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('');
}

function androidPkg(spec) {
  // Érvényes Kotlin csomagnév: hu.treeai.app.<slug, kötőjel nélkül> (pl. hu.treeai.app.szokaskoveto)
  const tail = slug(spec && spec.name, 'app').replace(/-/g, '');
  return 'hu.treeai.app.' + tail;
}

function normalizeScreen(s, i) {
  const kinds = ['counter', 'checklist', 'notes', 'timer', 'info'];
  const kind = kinds.includes(s && s.kind) ? s.kind : 'info';
  const out = {
    id: slug((s && s.id) || (s && s.title) || ('s' + (i + 1)), 's' + (i + 1)).replace(/-/g, '_'),
    title: str((s && s.title) || 'Képernyő ' + (i + 1), 60),
    icon: str((s && s.icon) || (kind === 'counter' ? '🔢' : kind === 'checklist' ? '✅' : kind === 'notes' ? '📝' : kind === 'timer' ? '⏱' : 'ℹ️'), 8),
    kind,
  };
  if (kind === 'counter') {
    out.unit = str((s && s.unit) || '', 24);
    out.step = Number.isFinite(Number(s && s.step)) && Number(s.step) > 0 ? Math.min(1000, Number(s.step)) : 1;
    out.start = Number.isFinite(Number(s && s.start)) ? Math.trunc(Number(s.start)) : 0;
  } else if (kind === 'checklist') {
    out.items = (Array.isArray(s && s.items) ? s.items : [])
      .map((x) => str(typeof x === 'string' ? x : (x && (x.title || x.name || x.text)) || '', 120))
      .filter(Boolean)
      .slice(0, 60);
    if (!out.items.length) out.items = ['Első teendő', 'Második teendő'];
  } else if (kind === 'notes') {
    out.placeholder = str((s && s.placeholder) || 'Írd ide a jegyzetedet…', 120);
  } else if (kind === 'timer') {
    out.unit = str((s && s.unit) || '', 40);
  } else {
    out.text = str((s && s.text) || '', 1200);
  }
  if (s && s.note) out.note = str(s.note, 400);
  return out;
}

function normalizeSpec(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const name = str(r.name || 'Saját app', 48).trim() || 'Saját app';
  let screens = Array.isArray(r.screens) ? r.screens : [];
  screens = screens.slice(0, 8).map(normalizeScreen);
  if (!screens.length) screens = [normalizeScreen({ title: 'Kezdőképernyő', kind: 'info', text: str(r.tagline || 'Ez az app még készül.', 400) }, 0)];
  const used = new Set();
  screens.forEach((s, i) => { let id = s.id; let n = 2; while (used.has(id)) id = s.id + '_' + n++; used.add(id); s.id = id; });
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(r.accent || '')) ? r.accent : ACCENTS[Math.abs(hash(name)) % ACCENTS.length];
  return {
    name,
    tagline: str(r.tagline || '', 140),
    emoji: str(r.emoji || '📱', 8),
    accent,
    screens,
    platforms: ['android', 'windows', 'ios'],
  };
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < String(s).length; i++) h = ((h << 5) - h + String(s).charCodeAt(i)) | 0;
  return h;
}

/* ---------- Előnézet / Windows ablak HTML ---------- */

function previewHtml(rawSpec, opts) {
  const spec = normalizeSpec(rawSpec);
  const o = opts || {};
  const tpl = fs.readFileSync(PREVIEW_TEMPLATE, 'utf8');
  const json = JSON.stringify(spec).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const caption = o.caption != null ? String(o.caption)
    : 'Élő előnézet – ' + spec.name + ' · ' + spec.screens.length + ' képernyő · a gombok, listák, jegyzetek itt valóban működnek';
  return tpl
    .replace(/\{\{TITLE\}\}/g, escapeHtml(spec.name))
    .replace(/\{\{ACCENT\}\}/g, spec.accent)
    .replace(/\{\{BODY_CLASS\}\}/g, o.window ? 'window' : 'preview')
    .replace(/\{\{CAPTION\}\}/g, escapeHtml(caption))
    .replace(/\{\{SPEC_JSON\}\}/g, json);
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ---------- Android (Kotlin + Jetpack Compose) ---------- */

function ktString(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/\r/g, '').replace(/\n/g, '\\n') + '"';
}

const KOTLIN_MAIN = `package __PKG__

import android.content.Context
import android.content.SharedPreferences
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

// A TreeAI TreeApps stúdió által generált app-leírás (könnyen szerkeszthető).
private const val APP_SPEC = __SPEC__

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("treeapps", Context.MODE_PRIVATE)
        setContent {
            val spec = JSONObject(APP_SPEC)
            val accent = parseColor(spec.optString("accent", "#2563eb"))
            MaterialTheme(colorScheme = lightColorScheme(primary = accent)) {
                AppRoot(spec, prefs)
            }
        }
    }
}

fun parseColor(hex: String): Color = try {
    Color(android.graphics.Color.parseColor(hex))
} catch (e: Exception) {
    Color(0xFF2563EB)
}

@Composable
fun AppRoot(spec: JSONObject, prefs: SharedPreferences) {
    val screens = spec.optJSONArray("screens") ?: JSONArray()
    var active by remember { mutableStateOf(0) }
    val name = spec.optString("name", "App")
    val tagline = spec.optString("tagline", "")
    val emoji = spec.optString("emoji", "📱")
    val safeIndex = if (screens.length() == 0) 0 else active.coerceIn(0, screens.length() - 1)
    Scaffold(
        bottomBar = {
            if (screens.length() > 1) {
                NavigationBar {
                    for (i in 0 until screens.length()) {
                        val s = screens.getJSONObject(i)
                        NavigationBarItem(
                            selected = safeIndex == i,
                            onClick = { active = i },
                            icon = { Text(s.optString("icon", "•"), fontSize = 18.sp) },
                            label = { Text(s.optString("title", "Oldal"), fontSize = 11.sp) }
                        )
                    }
                }
            }
        }
    ) { pad ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(pad)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
        ) {
            Spacer(Modifier.height(10.dp))
            Text("$emoji $name", fontSize = 22.sp, fontWeight = FontWeight.Bold)
            if (tagline.isNotBlank()) {
                Text(tagline, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.height(12.dp))
            if (screens.length() == 0) {
                Text("Ez az app még nem tartalmaz képernyőt.")
            } else {
                ScreenView(screens.getJSONObject(safeIndex), prefs)
            }
            Spacer(Modifier.height(28.dp))
        }
    }
}

@Composable
fun Panel(title: String, content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Column(Modifier.padding(16.dp)) {
            if (title.isNotBlank()) {
                Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(8.dp))
            }
            content()
        }
    }
}

@Composable
fun ScreenView(sc: JSONObject, prefs: SharedPreferences) {
    val id = sc.optString("id", "s")
    val title = sc.optString("title", "")
    when (sc.optString("kind", "info")) {
        "counter" -> CounterCard(id, title, sc, prefs)
        "checklist" -> ChecklistCard(id, title, sc, prefs)
        "notes" -> NotesCard(id, title, sc, prefs)
        "timer" -> TimerCard(id, title, sc, prefs)
        else -> InfoCard(title, sc.optString("text", ""))
    }
}

@Composable
fun CounterCard(id: String, title: String, sc: JSONObject, prefs: SharedPreferences) {
    val step = sc.optInt("step", 1)
    val unit = sc.optString("unit", "")
    var value by remember { mutableStateOf(prefs.getInt("c_$id", sc.optInt("start", 0))) }
    Panel(title) {
        Text(value.toString(), modifier = Modifier.fillMaxWidth(), fontSize = 54.sp, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center)
        if (unit.isNotBlank()) {
            Text(unit, modifier = Modifier.fillMaxWidth(), fontSize = 13.sp, textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(
                onClick = { value -= step; prefs.edit().putInt("c_$id", value).apply() },
                modifier = Modifier.weight(1f)
            ) { Text("-" + step) }
            Button(
                onClick = { value += step; prefs.edit().putInt("c_$id", value).apply() },
                modifier = Modifier.weight(1f)
            ) { Text("+" + step) }
        }
    }
}

@Composable
fun ChecklistCard(id: String, title: String, sc: JSONObject, prefs: SharedPreferences) {
    val items = sc.optJSONArray("items") ?: JSONArray()
    var done by remember { mutableStateOf(prefs.getString("l_$id", "") ?: "") }
    Panel(title) {
        for (i in 0 until items.length()) {
            val label = items.optString(i, "")
            val on = done.split(",").contains(i.toString())
            Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = on, onCheckedChange = { checked ->
                    val cur = done.split(",").filter { it.isNotEmpty() }.toMutableList()
                    if (checked) {
                        if (!cur.contains(i.toString())) cur.add(i.toString())
                    } else {
                        cur.remove(i.toString())
                    }
                    done = cur.joinToString(",")
                    prefs.edit().putString("l_$id", done).apply()
                })
                Text(label, Modifier.padding(start = 6.dp))
            }
        }
    }
}

@Composable
fun NotesCard(id: String, title: String, sc: JSONObject, prefs: SharedPreferences) {
    var text by remember { mutableStateOf(prefs.getString("n_$id", "") ?: "") }
    Panel(title) {
        TextField(
            value = text,
            onValueChange = { text = it; prefs.edit().putString("n_$id", it).apply() },
            modifier = Modifier.fillMaxWidth().height(170.dp),
            placeholder = { Text(sc.optString("placeholder", "Írd ide…")) }
        )
    }
}

@Composable
fun TimerCard(id: String, title: String, sc: JSONObject, prefs: SharedPreferences) {
    var secs by remember { mutableStateOf(prefs.getInt("t_$id", 0)) }
    var running by remember { mutableStateOf(false) }
    LaunchedEffect(running) {
        while (running) {
            delay(1000)
            secs += 1
            prefs.edit().putInt("t_$id", secs).apply()
        }
    }
    Panel(title) {
        val m = secs / 60
        val s = secs % 60
        val label = (if (m < 10) "0" else "") + m + ":" + (if (s < 10) "0" else "") + s
        Text(label, modifier = Modifier.fillMaxWidth(), fontSize = 54.sp, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(onClick = { running = !running }, modifier = Modifier.weight(1f)) { Text(if (running) "Szünet" else "Indítás") }
            OutlinedButton(
                onClick = { running = false; secs = 0; prefs.edit().putInt("t_$id", 0).apply() },
                modifier = Modifier.weight(1f)
            ) { Text("Nullázás") }
        }
    }
}

@Composable
fun InfoCard(title: String, text: String) {
    Panel(title) {
        Text(text, fontSize = 15.sp, lineHeight = 22.sp)
    }
}
`;

function androidFiles(rawSpec) {
  const spec = normalizeSpec(rawSpec);
  const pkg = androidPkg(spec);
  const appName = spec.name.replace(/["\\]/g, '');
  const files = {};
  files['settings.gradle.kts'] = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "${appName.replace(/"/g, '')}"
include(":app")
`;
  files['build.gradle.kts'] = `plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}
`;
  files['gradle.properties'] = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`;
  files['app/build.gradle.kts'] = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "${pkg}"
    compileSdk = 35

    defaultConfig {
        applicationId = "${pkg}"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
`;
  files['app/src/main/AndroidManifest.xml'] = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:allowBackup="true"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.TreeApps">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:label="@string/app_name">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;
  files['app/src/main/res/values/strings.xml'] = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escapeXml(spec.name)}</string>
</resources>
`;
  files['app/src/main/res/values/themes.xml'] = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.TreeApps" parent="android:Theme.Material.Light.NoActionBar" />
</resources>
`;
  files['app/src/main/java/' + pkg.replace(/\./g, '/') + '/MainActivity.kt'] =
    KOTLIN_MAIN.replace(/__PKG__/g, pkg).replace('__SPEC__', ktString(JSON.stringify(spec)));
  files['README.md'] = `# ${spec.name} (Android)

A TreeAI TreeApps stúdió által generált Android app (Kotlin + Jetpack Compose).

## Fordítás

\`\`\`bash
# Android Studio: Open -> a mappa kiválasztása -> Run
# vagy parancssorból (Android SDK szükséges):
gradle assembleDebug
# az elkészült APK: app/build/outputs/apk/debug/app-debug.apk
\`\`\`

Az app forrása egyetlen fájl: \`app/src/main/java/${pkg.replace(/\./g, '/')}/MainActivity.kt\`.
A képernyők leírása a fájl elején, az \`APP_SPEC\` konstansban van (JSON).
`;
  return files;
}

function escapeXml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/* ---------- Windows (Electron) ---------- */

function windowsFiles(rawSpec) {
  const spec = normalizeSpec(rawSpec);
  const id = slug(spec.name, 'app');
  const files = {};
  files['package.json'] = JSON.stringify({
    name: id,
    productName: spec.name,
    version: '1.0.0',
    description: spec.tagline || (spec.name + ' – TreeAI TreeApps app'),
    main: 'main.js',
    author: 'TreeAI TreeApps',
    scripts: { start: 'electron .', dist: 'electron-builder --win portable' },
    devDependencies: { electron: '^33.2.0', 'electron-builder': '^25.1.8' },
    build: {
      appId: 'hu.treeai.apps.' + id,
      productName: spec.name,
      files: ['main.js', 'index.html', 'package.json'],
      win: { target: ['portable'] },
      portable: { artifactName: spec.name.replace(/[^\w.-]+/g, '-') + '-${version}.exe' },
    },
  }, null, 2) + '\n';
  files['main.js'] = `'use strict';
// ${spec.name} – Electron asztali app (TreeAI TreeApps)
const { app, BrowserWindow } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 440,
    height: 820,
    minWidth: 360,
    minHeight: 560,
    title: ${JSON.stringify(spec.name)},
    backgroundColor: '#0b1220',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
`;
  files['index.html'] = previewHtml(spec, { window: true });
  files['build-windows.bat'] = `@echo off
rem ${spec.name} - Windows .exe keszitese (Node.js szukseges: https://nodejs.org)
cd /d "%~dp0"
if not exist node_modules (
  call npm install
)
call npm run dist
echo.
echo Az elkeszult .exe a "dist" mappaban van.
pause
`;
  files['build-windows.sh'] = `#!/usr/bin/env bash
# ${spec.name} – Windows .exe készítése (Node.js szükséges)
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
npm run dist
echo "Az elkészült .exe a dist/ mappában van."
`;
  files['README.md'] = `# ${spec.name} (Windows)

A TreeAI TreeApps stúdió által generált Electron asztali app.

## Indítás fejlesztés közben

\`\`\`bash
npm install
npm start
\`\`\`

## .exe készítése

- Windowson: \`build-windows.bat\` dupla kattintás (Node.js kell hozzá: https://nodejs.org)
- vagy: \`npm run dist\` → a \`dist/\` mappában megjelenik a portable .exe.

A felület a \`index.html\` fájlban van (a képernyők leírása az elején, a \`window.__APP_SPEC__\` objektumban).
`;
  return files;
}

/* ---------- iOS (Expo React Native + SwiftUI forrás) ---------- */

function tsxString(s) {
  return JSON.stringify(String(s));
}

function iosFiles(rawSpec) {
  const spec = normalizeSpec(rawSpec);
  const id = slug(spec.name, 'app').replace(/-/g, '');
  const name = camel(spec.name, 'TreeApp');
  const files = {};
  files['package.json'] = JSON.stringify({
    name: id,
    version: '1.0.0',
    main: 'node_modules/expo/AppEntry.js',
    private: true,
    scripts: {
      start: 'expo start',
      android: 'expo start --android',
      ios: 'expo start --ios',
      'build:ios': 'eas build -p ios --profile preview',
      'build:ios:sim': 'eas build -p ios --profile simulator',
      'build:android': 'eas build -p android --profile preview',
    },
    dependencies: {
      expo: '~52.0.0',
      'expo-status-bar': '~2.0.0',
      react: '18.3.1',
      'react-native': '0.76.5',
    },
    devDependencies: {
      '@babel/core': '^7.25.2',
      '@types/react': '~18.3.12',
      typescript: '^5.3.3',
    },
  }, null, 2) + '\n';
  files['app.json'] = JSON.stringify({
    expo: {
      name: spec.name,
      slug: id,
      version: '1.0.0',
      orientation: 'portrait',
      userInterfaceStyle: 'dark',
      backgroundColor: '#0b1220',
      ios: { supportsTablet: true, bundleIdentifier: 'hu.treeai.apps.' + id },
      android: { package: 'hu.treeai.apps.' + id },
      extra: { treeai: { generator: 'TreeAI TreeApps', spec: spec } },
    },
  }, null, 2) + '\n';
  files['eas.json'] = JSON.stringify({
    cli: { version: '>= 12.0.0', appVersionSource: 'remote' },
    build: {
      development: { developmentClient: true, distribution: 'internal' },
      /* preview: eszközre szóló .ipa – az EAS-nál Apple Developer fiók kell hozzá (fizetős). */
      preview: { distribution: 'internal', ios: { simulator: false }, android: { buildType: 'apk' } },
      /* 0.4.8 – simulator: INGYENES szimulátor build Apple fiók nélkül (a .app a böngészős iOS szimulátorban próbálható). */
      simulator: { distribution: 'internal', ios: { simulator: true } },
      production: { autoIncrement: true },
    },
    submit: { production: {} },
  }, null, 2) + '\n';
  files['babel.config.js'] = `module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};
`;
  files['App.tsx'] = buildExpoApp(spec, name);
  /* 0.4.8 – a SwiftUI forrás xtool-kompatibilis SwiftPM csomag (xtool new szerkezete):
   * Package.swift, xtool.yml, Sources/<Név>/<Név>App.swift és ContentView.swift.
   * Így a Mac nélkül, ingyenes Apple ID-val is telepíthető a saját iPhone-ra (xtool dev), 7 naponta újraírva. */
  files['swiftui/Package.swift'] = `// swift-tools-version: 5.9
// ${spec.name} – SwiftUI forrás xtool SwiftPM csomagként (TreeAI TreeApps).
// Mac + Xcode: nyisd meg a Package.swift-t; Windows/Linux: xtool dev (ingyenes Apple ID).
import PackageDescription

let package = Package(
    name: "${name}",
    platforms: [.iOS(.v16)],
    products: [
        .executable(name: "${name}", targets: ["${name}"])
    ],
    targets: [
        .executableTarget(name: "${name}", path: "Sources/${name}")
    ]
)
`;
  files['swiftui/xtool.yml'] = `version: 1
bundleID: hu.treeai.apps.${id}
`;
  files['swiftui/Sources/' + name + '/' + name + 'App.swift'] = `import SwiftUI

@main
struct ${name}App: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}
`;
  files['swiftui/Sources/' + name + '/ContentView.swift'] = buildSwiftUi(spec, name);
  files['README-IOS.md'] = `# ${spec.name} (iOS) – ingyenes utak

A TreeAI TreeApps stúdió által generált iOS app. Két változat van, és mindkettő **ingyenesen** fordítható
(kártya és telefonszám nélkül):

## 1. Expo (React Native) – a felhőben fordul, Mac nélkül

\`\`\`bash
npm install
npx expo start                                  # előnézet (Expo Go a telefonon / böngészős iOS szimulátor)
npx eas build -p ios --profile simulator        # INGYENES szimulátor build (nincs Apple fiók hozzá)
npx eas build -p ios --profile preview          # eszközre szóló .ipa (ehhez Apple Developer fiók kell az EAS-nál)
\`\`\`

A TreeAI TreeApps panelén az \`ios/\` mappában lévő \`eas.json\` kész: a \`preview\` profil belső terjesztésű
.ipa-t kér (fizetős Apple Developer fiókkal), a \`simulator\` profil **ingyenes**, Apple fiók nélkül fordul.
Az ingyenes Expo/EAS csomag havi 15 iOS + 15 Android buildet ad. A bejelentkezés a TreeApps panelen
böngészőben történik (expo.dev fiók e-maillel vagy GitHubbal).

## 2. SwiftUI forrás – ingyenes Apple ID-val a saját iPhone-ra (xtool)

A \`swiftui/\` mappa egy **xtool-kompatibilis SwiftPM csomag** (\`Package.swift\`, \`xtool.yml\`,
\`Sources/${name}/${name}App.swift\`, \`Sources/${name}/ContentView.swift\`).

- **Mac + Xcode:** nyisd meg a \`swiftui/Package.swift\` fájlt, és futtasd iPhone szimulátoron vagy eszközön.
- **Windows / WSL / Linux, Mac nélkül:** telepítsd az [xtool](https://xtool.sh) programot (ingyenes, nyílt forráskódú),
  egyszer állítsd be ingyenes Apple ID-val (\`xtool setup\` → 1: Password, majd az \`Xcode.xip\` útvonala),
  csatlakoztasd az iPhone-t USB-n (Trust + Fejlesztői mód), majd a \`swiftui/\` mappában:

\`\`\`bash
xtool dev        # fordít és telepít a saját iPhone-ra (a TreeAI panelén: „Telepítés iPhone-ra”)
\`\`\`

A telepítés **7 napig érvényes** – 7 naponta újra kell telepíteni (a TreeAI emlékeztet).

## 3. További ingyenes utak

- **Codemagic:** GitHub fiókkal, kártya nélkül, havi 250 ingyenes macOS M2 perc (codemagic.io).
- **GitHub Actions macOS runner:** nyilvános repónál ingyenes és korlátlan, aláírás nélküli .ipa készül
  (a TreeAI panelén a „GitHub workflow” gomb elkészíti az \`.github/workflows/ios-unsigned.yml\` fájlt és a
  \`GITHUB-IOS.md\` útmutatót). Az aláírás a saját gépen ingyenes Apple ID-val történik (Sideloadly / AltStore / xtool),
  7 naponta újraírva, legfeljebb 3 app egyszerre.

## Ami fizetős (csak jelzés)

Az Apple Developer Program (99 USD/év) kell a TestFlighthez, az App Store-hoz és a tartós, 7 napnál hosszabb
telepítéshez. A TreeAI soha nem kér kártyaadatot és nem indít fizetős regisztrációt.
`;
  return files;
}

function buildExpoApp(spec, name) {
  const screens = spec.screens;
  return `// ${spec.name} – Expo (React Native) app, a TreeAI TreeApps stúdió által generálva.
import React, { useEffect, useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, StatusBar } from 'react-native';

type Screen = {
  id: string;
  title: string;
  icon: string;
  kind: 'counter' | 'checklist' | 'notes' | 'timer' | 'info';
  unit?: string;
  step?: number;
  start?: number;
  items?: string[];
  text?: string;
  placeholder?: string;
};

const SPEC = ${JSON.stringify({ name: spec.name, tagline: spec.tagline, emoji: spec.emoji, accent: spec.accent })} as const;
const SCREENS: Screen[] = ${JSON.stringify(screens)};

function CounterCard({ sc, state, setState }: { sc: Screen; state: any; setState: (k: string, v: any) => void }) {
  const value = Number(state['c_' + sc.id] ?? sc.start ?? 0);
  const step = sc.step || 1;
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{sc.title}</Text>
      <Text style={styles.big}>{value}</Text>
      {!!sc.unit && <Text style={styles.unit}>{sc.unit}</Text>}
      <View style={styles.row}>
        <TouchableOpacity style={[styles.btn, styles.btnGhost]} onPress={() => setState('c_' + sc.id, value - step)}>
          <Text style={styles.btnText}>-{step}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.btn, { backgroundColor: SPEC.accent }]} onPress={() => setState('c_' + sc.id, value + step)}>
          <Text style={styles.btnText}>+{step}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function ChecklistCard({ sc, state, setState }: { sc: Screen; state: any; setState: (k: string, v: any) => void }) {
  const done: string[] = String(state['l_' + sc.id] ?? '').split(',').filter(Boolean);
  const toggle = (i: number) => {
    const key = String(i);
    const next = done.includes(key) ? done.filter((x) => x !== key) : [...done, key];
    setState('l_' + sc.id, next.join(','));
  };
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{sc.title}</Text>
      {(sc.items || []).map((it, i) => {
        const on = done.includes(String(i));
        return (
          <TouchableOpacity key={i} style={styles.item} onPress={() => toggle(i)}>
            <View style={[styles.box, on && { backgroundColor: SPEC.accent, borderColor: SPEC.accent }]}>{on && <Text style={styles.tick}>✓</Text>}</View>
            <Text style={[styles.itemText, on && styles.itemDone]}>{it}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function NotesCard({ sc, state, setState }: { sc: Screen; state: any; setState: (k: string, v: any) => void }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{sc.title}</Text>
      <TextInput
        style={styles.input}
        multiline
        placeholder={sc.placeholder || 'Írd ide…'}
        placeholderTextColor="#93a4c3"
        value={String(state['n_' + sc.id] ?? '')}
        onChangeText={(t) => setState('n_' + sc.id, t)}
      />
    </View>
  );
}

function TimerCard({ sc, state, setState }: { sc: Screen; state: any; setState: (k: string, v: any) => void }) {
  const secs = Number(state['t_' + sc.id] ?? 0);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setState('t_' + sc.id, Number(state['t_' + sc.id] ?? 0) + 1), 1000);
    return () => clearInterval(t);
  }, [running, state]);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{sc.title}</Text>
      <Text style={styles.big}>{(m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s}</Text>
      <View style={styles.row}>
        <TouchableOpacity style={[styles.btn, { backgroundColor: SPEC.accent }]} onPress={() => setRunning(!running)}>
          <Text style={styles.btnText}>{running ? 'Szünet' : 'Indítás'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.btn, styles.btnGhost]} onPress={() => { setRunning(false); setState('t_' + sc.id, 0); }}>
          <Text style={styles.btnText}>Nullázás</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export default function App() {
  const [active, setActive] = useState(0);
  const [state, setState] = useState<Record<string, any>>({});
  const setKey = (k: string, v: any) => setState((prev) => ({ ...prev, [k]: v }));
  const sc = SCREENS[Math.min(active, SCREENS.length - 1)];
  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" />
      <View style={styles.top}>
        <Text style={styles.title}>{SPEC.emoji} {SPEC.name}</Text>
        {!!SPEC.tagline && <Text style={styles.tagline}>{SPEC.tagline}</Text>}
      </View>
      <ScrollView style={styles.body} contentContainerStyle={{ paddingBottom: 24 }}>
        {sc && sc.kind === 'counter' && <CounterCard sc={sc} state={state} setState={setKey} />}
        {sc && sc.kind === 'checklist' && <ChecklistCard sc={sc} state={state} setState={setKey} />}
        {sc && sc.kind === 'notes' && <NotesCard sc={sc} state={state} setState={setKey} />}
        {sc && sc.kind === 'timer' && <TimerCard sc={sc} state={state} setState={setKey} />}
        {sc && sc.kind === 'info' && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{sc.title}</Text>
            <Text style={styles.info}>{sc.text}</Text>
          </View>
        )}
      </ScrollView>
      {SCREENS.length > 1 && (
        <View style={styles.tabs}>
          {SCREENS.map((s, i) => (
            <TouchableOpacity key={s.id} style={[styles.tab, i === active && { backgroundColor: SPEC.accent + '44' }]} onPress={() => setActive(i)}>
              <Text style={styles.tabIcon}>{s.icon}</Text>
              <Text style={styles.tabText} numberOfLines={1}>{s.title}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b1220' },
  top: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6 },
  title: { color: '#e8eefc', fontSize: 22, fontWeight: '800' },
  tagline: { color: '#93a4c3', fontSize: 13, marginTop: 3 },
  body: { flex: 1, paddingHorizontal: 16 },
  card: { backgroundColor: '#131c2e', borderColor: '#24314a', borderWidth: 1, borderRadius: 18, padding: 16, marginTop: 12 },
  cardTitle: { color: '#93a4c3', fontSize: 13, fontWeight: '600', marginBottom: 8 },
  big: { color: '#e8eefc', fontSize: 54, fontWeight: '800', textAlign: 'center' },
  unit: { color: '#93a4c3', fontSize: 13, textAlign: 'center', marginBottom: 8 },
  row: { flexDirection: 'row', gap: 10, justifyContent: 'center', marginTop: 8 },
  btn: { flex: 1, paddingVertical: 12, borderRadius: 14, alignItems: 'center' },
  btnGhost: { backgroundColor: '#1b2740', borderColor: '#24314a', borderWidth: 1 },
  btnText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomColor: '#24314a', borderBottomWidth: 1 },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 2, borderColor: '#93a4c3', alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  tick: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  itemText: { color: '#e8eefc', fontSize: 15, flex: 1 },
  itemDone: { color: '#93a4c3', textDecorationLine: 'line-through' },
  input: { minHeight: 140, backgroundColor: '#0e1626', color: '#e8eefc', borderColor: '#24314a', borderWidth: 1, borderRadius: 14, padding: 12, fontSize: 14, textAlignVertical: 'top' },
  info: { color: '#93a4c3', fontSize: 15, lineHeight: 22 },
  tabs: { flexDirection: 'row', borderTopColor: '#24314a', borderTopWidth: 1, padding: 8, gap: 6, backgroundColor: '#0a0f1a' },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 14 },
  tabIcon: { fontSize: 19 },
  tabText: { color: '#e8eefc', fontSize: 11, marginTop: 2 },
});
`;
}

function buildSwiftUi(spec, name) {
  const sc = spec.screens;
  const tabs = sc.map((s, i) => `                ScreenView(index: ${i})`).join('\n');
  return `// ${spec.name} – natív SwiftUI változat (Mac + Xcode), a TreeAI TreeApps stúdió által generálva.
import SwiftUI

struct ScreenSpec: Identifiable {
    let id: Int
    let title: String
    let icon: String
    let kind: String
    let unit: String
    let step: Int
    let start: Int
    let items: [String]
    let text: String
}

let appName = ${JSON.stringify(spec.name)}
let appEmoji = ${JSON.stringify(spec.emoji)}
let appTagline = ${JSON.stringify(spec.tagline)}
let appAccent = Color(red: ${hexRgb(spec.accent).join(', ')})
let screens: [ScreenSpec] = [
${sc.map((s, i) => `    ScreenSpec(id: ${i}, title: ${JSON.stringify(s.title)}, icon: ${JSON.stringify(s.icon)}, kind: ${JSON.stringify(s.kind)}, unit: ${JSON.stringify(s.unit || '')}, step: ${s.step || 1}, start: ${s.start || 0}, items: ${JSON.stringify(s.items || [])}, text: ${JSON.stringify(s.text || '')})`).join(',\n')}
]

struct ContentView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(appEmoji + " " + appName).font(.title.bold()).padding(.horizontal)
            if !appTagline.isEmpty { Text(appTagline).font(.footnote).foregroundColor(.secondary).padding(.horizontal) }
            TabView {
${tabs}
            }
            .tabViewStyle(.page(indexDisplayMode: screens.count > 1 ? .automatic : .never))
        }
        .background(Color(red: 0.04, green: 0.07, blue: 0.13).ignoresSafeArea())
        .preferredColorScheme(.dark)
    }
}

struct ScreenView: View {
    let index: Int
    var body: some View {
        let s = screens[index]
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if s.kind == "counter" { CounterCard(spec: s) }
                else if s.kind == "checklist" { ChecklistCard(spec: s) }
                else if s.kind == "notes" { NotesCard(spec: s) }
                else if s.kind == "timer" { TimerCard(spec: s) }
                else { CardBox(title: s.title) { Text(s.text).font(.body) } }
            }
            .padding()
        }
    }
}

struct CardBox<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !title.isEmpty { Text(title).font(.footnote.weight(.semibold)).foregroundColor(.secondary) }
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(Color(red: 0.07, green: 0.11, blue: 0.18))
        .cornerRadius(18)
    }
}

struct CounterCard: View {
    let spec: ScreenSpec
    @AppStorage private var stored: Int
    init(spec: ScreenSpec) { self.spec = spec; _stored = AppStorage(wrappedValue: spec.start, "c_\\(spec.id)") }
    var body: some View {
        CardBox(title: spec.title) {
            Text("\\(stored)").font(.system(size: 54, weight: .heavy)).frame(maxWidth: .infinity)
            if !spec.unit.isEmpty { Text(spec.unit).font(.footnote).foregroundColor(.secondary).frame(maxWidth: .infinity) }
            HStack {
                Button("-" + String(spec.step)) { stored -= spec.step }.buttonStyle(.bordered).frame(maxWidth: .infinity)
                Button("+" + String(spec.step)) { stored += spec.step }.buttonStyle(.borderedProminent).tint(appAccent).frame(maxWidth: .infinity)
            }
        }
    }
}

struct ChecklistCard: View {
    let spec: ScreenSpec
    @AppStorage private var doneRaw: String = ""
    init(spec: ScreenSpec) { self.spec = spec; _doneRaw = AppStorage(wrappedValue: "", "l_\\(spec.id)") }
    func isOn(_ i: Int) -> Bool { doneRaw.split(separator: ",").map(String.init).contains(String(i)) }
    func toggle(_ i: Int) {
        var cur = doneRaw.split(separator: ",").map(String.init).filter { $0 != String(i) }
        if !isOn(i) { cur.append(String(i)) }
        doneRaw = cur.joined(separator: ",")
    }
    var body: some View {
        CardBox(title: spec.title) {
            ForEach(Array(spec.items.enumerated()), id: \\.offset) { i, item in
                Button { toggle(i) } label: {
                    HStack {
                        Image(systemName: isOn(i) ? "checkmark.square.fill" : "square").foregroundColor(appAccent)
                        Text(item).strikethrough(isOn(i)).foregroundColor(isOn(i) ? .secondary : .primary)
                        Spacer()
                    }
                }.buttonStyle(.plain)
            }
        }
    }
}

struct NotesCard: View {
    let spec: ScreenSpec
    @AppStorage private var text: String = ""
    init(spec: ScreenSpec) { self.spec = spec; _text = AppStorage(wrappedValue: "", "n_\\(spec.id)") }
    var body: some View {
        CardBox(title: spec.title) {
            TextEditor(text: $text).frame(minHeight: 160)
        }
    }
}

struct TimerCard: View {
    let spec: ScreenSpec
    @AppStorage private var secs: Int = 0
    @State private var running = false
    init(spec: ScreenSpec) { self.spec = spec; _secs = AppStorage(wrappedValue: 0, "t_\\(spec.id)") }
    var body: some View {
        CardBox(title: spec.title) {
            Text(String(format: "%02d:%02d", secs / 60, secs % 60)).font(.system(size: 54, weight: .heavy)).frame(maxWidth: .infinity)
            HStack {
                Button(running ? "Szünet" : "Indítás") { running.toggle() }.buttonStyle(.borderedProminent).tint(appAccent)
                Button("Nullázás") { running = false; secs = 0 }.buttonStyle(.bordered)
            }
            .frame(maxWidth: .infinity)
        }
        .onReceive(Timer.publish(every: 1, on: .main, in: .common).autoconnect()) { _ in
            if running { secs += 1 }
        }
    }
}
`;
}

function hexRgb(hex) {
  const h = String(hex || '#2563eb').replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const f = (x) => Math.round(x * 1000) / 1000;
  return [f(r), f(g), f(b)];
}

/* ---------- Inspirációk és kész sablonok ---------- */

const IDEAS = [
  { emoji: '💧', title: 'Szokáskövető', prompt: 'Készíts egy szokáskövető appot: vízivás számláló (+250 ml gombokkal), napi lépésszám és egy heti teendőlista.' },
  { emoji: '🛒', title: 'Bevásárlólista', prompt: 'Készíts egy bevásárlólista appot pipálható tételekkel és egy jegyzettel a heti menühöz.' },
  { emoji: '📚', title: 'Tanulókártyák', prompt: 'Készíts egy tanulókártya appot: kártyalista pipával és jegyzet a magyarázatokhoz.' },
  { emoji: '🏋️', title: 'Edzésnapló', prompt: 'Készíts egy edzésnapló appot: ismétlésszámláló, gyakorlat-lista és jegyzet az edzésekről.' },
  { emoji: '🍅', title: 'Pomodoro időzítő', prompt: 'Készíts egy pomodoro időzítő appot: időzítő és feladatlista.' },
  { emoji: '💰', title: 'Kiadásnapló', prompt: 'Készíts egy kiadáskövető appot: összeg-számláló és jegyzet, hova ment a pénz.' },
  { emoji: '📖', title: 'Olvasónapló', prompt: 'Készíts egy olvasónapló appot: elolvasott könyvek listája és jegyzet a kedvenc idézetekkel.' },
  { emoji: '🌱', title: 'Növénygondozó', prompt: 'Készíts egy növénygondozó appot: öntözési lista és jegyzet a növényekről.' },
  { emoji: '🎯', title: 'Célkövető', prompt: 'Készíts egy célkövető appot: számláló a haladáshoz és teendőlista.' },
  { emoji: '🎵', title: 'Zenei napló', prompt: 'Készíts egy zenei napló appot: hallgatott albumok listája és jegyzet.' },
];

const TEMPLATES = [
  {
    id: 'szokas', emoji: '💧', title: 'Szokáskövető', desc: 'Vízivás + lépések + heti lista',
    spec: {
      name: 'Szokáskövető', emoji: '💧', tagline: 'Napi szokások egy helyen', accent: '#0891b2',
      screens: [
        { id: 'water', title: 'Víz', icon: '💧', kind: 'counter', unit: 'ml', step: 250, start: 0 },
        { id: 'steps', title: 'Lépések', icon: '👟', kind: 'counter', unit: 'lépés', step: 500, start: 0 },
        { id: 'week', title: 'Heti lista', icon: '✅', kind: 'checklist', items: ['Hétfő: 20 perc séta', 'Kedd: nyújtás', 'Szerda: edzés', 'Csütörtök: korai alvás', 'Péntek: vízivás 2 l', 'Hétvége: pihenés'] },
      ],
    },
  },
  {
    id: 'bevasarlolista', emoji: '🛒', title: 'Bevásárlólista', desc: 'Pipálható lista + menü-jegyzet',
    spec: {
      name: 'Bevásárlólista', emoji: '🛒', tagline: 'Ami kell, az bekerül', accent: '#16a34a',
      screens: [
        { id: 'list', title: 'Lista', icon: '🛒', kind: 'checklist', items: ['Kenyér', 'Tej', 'Tojás', 'Sajt', 'Alma', 'Paradicsom', 'Tészta', 'Olívaolaj'] },
        { id: 'menu', title: 'Menü', icon: '📝', kind: 'notes', placeholder: 'Mit főzünk a héten?' },
      ],
    },
  },
  {
    id: 'jegyzet', emoji: '📝', title: 'Jegyzetfüzet', desc: 'Két jegyzetoldal + teendők',
    spec: {
      name: 'Jegyzetfüzet', emoji: '📝', tagline: 'Gyors jegyzetek', accent: '#7c3aed',
      screens: [
        { id: 'note1', title: 'Jegyzet', icon: '📝', kind: 'notes', placeholder: 'Írd ide a jegyzetedet…' },
        { id: 'todo', title: 'Teendők', icon: '✅', kind: 'checklist', items: ['Első teendő', 'Második teendő', 'Harmadik teendő'] },
      ],
    },
  },
  {
    id: 'edzes', emoji: '🏋️', title: 'Edzésnapló', desc: 'Ismétlésszámláló + gyakorlatok + jegyzet',
    spec: {
      name: 'Edzésnapló', emoji: '🏋️', tagline: 'Minden ismétlés számít', accent: '#ea580c',
      screens: [
        { id: 'reps', title: 'Ismétlés', icon: '🔢', kind: 'counter', unit: 'ismétlés', step: 1, start: 0 },
        { id: 'ex', title: 'Gyakorlatok', icon: '✅', kind: 'checklist', items: ['Fekvőtámasz', 'Guggolás', 'Plank', 'Kitörés', 'Hason fekvés', 'Nyújtás'] },
        { id: 'log', title: 'Napló', icon: '📝', kind: 'notes', placeholder: 'Hogy ment az edzés?' },
      ],
    },
  },
  {
    id: 'tanulokartya', emoji: '📚', title: 'Tanulókártyák', desc: 'Kártyalista + magyarázat',
    spec: {
      name: 'Tanulókártyák', emoji: '📚', tagline: 'Ismétlés három perc alatt', accent: '#2563eb',
      screens: [
        { id: 'cards', title: 'Kártyák', icon: '🃏', kind: 'checklist', items: ['Fővárosok', 'Szorzótábla', 'Angol szavak', 'Fontos dátumok', 'Képletek'] },
        { id: 'expl', title: 'Magyarázat', icon: '📝', kind: 'notes', placeholder: 'Írd ide a magyarázatot…' },
      ],
    },
  },
  {
    id: 'pomodoro', emoji: '🍅', title: 'Pomodoro', desc: 'Időzítő + feladatok',
    spec: {
      name: 'Pomodoro', emoji: '🍅', tagline: '25 perc fókusz, 5 perc szünet', accent: '#dc2626',
      screens: [
        { id: 'timer', title: 'Időzítő', icon: '⏱', kind: 'timer', unit: '25 perces fókusz' },
        { id: 'tasks', title: 'Feladatok', icon: '✅', kind: 'checklist', items: ['Első fókusz', 'Második fókusz', 'Harmadik fókusz'] },
      ],
    },
  },
];

function templateFiles(id) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  return t.spec;
}

module.exports = {
  ACCENTS, IDEAS, TEMPLATES,
  slug, camel, androidPkg, normalizeSpec, previewHtml, escapeHtml,
  androidFiles, windowsFiles, iosFiles, templateFiles, hexRgb,
};
