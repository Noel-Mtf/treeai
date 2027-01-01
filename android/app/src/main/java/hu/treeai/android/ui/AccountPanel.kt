package hu.treeai.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hu.treeai.android.BuildConfig
import hu.treeai.android.account.AccountRules
import hu.treeai.android.account.GoogleAccount
import kotlinx.coroutines.launch

/**
 * TreeAI fiók (1.0.18): Google-bejelentkezés a telefonon is, ugyanazzal a beépített
 * treeai-app Firebase projekttel és Google klienssel, mint a laptopon.
 * Ingyenes, bankkártya és telefonszám nélkül; a fiók a saját adataidhoz köti a szinkront
 * és a közzétett oldalakat. Bejelentkezés nélkül is minden működik (vendég mód).
 */
@Composable
fun AccountPanel() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var session by remember { mutableStateOf(GoogleAccount.session()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }

    PanelScaffold("Fiók") {
        SectionCard {
            Text("TreeAI fiók", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Text(
                "A Google-fiókkal bejelentkezve a szinkron és a közzétett oldalak a saját fiókodhoz tartoznak. " +
                    "A bejelentkezés ingyenes, nem kér bankkártyát és telefonszámot. A beépített treeai-app " +
                    "Firebase projektet és Google klienst használja – ugyanazt, mint a laptopos TreeAI.",
                fontSize = 12.5.sp, color = Pal.muted, lineHeight = 17.sp, modifier = Modifier.padding(top = 2.dp)
            )
            Spacer(Modifier.height(10.dp))
            val s = session
            if (s != null && AccountRules.usable(s)) {
                Column(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Pal.surface2).padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Text("Bejelentkezve", fontSize = 12.sp, color = Pal.accentStrong, fontWeight = FontWeight.SemiBold)
                    Text(s.name.ifBlank { "Google-fiók" }, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    if (s.email.isNotBlank()) Text(s.email, fontSize = 13.sp, color = Pal.textSoft)
                    if (s.uid.isNotBlank()) Text("Firebase azonosító: ${s.uid.take(12)}…", fontSize = 11.sp, color = Pal.muted)
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton("Kijelentkezés", {
                        GoogleAccount.signOut(); session = null; error = ""
                        toast(ctx, "Kijelentkezve – vendég mód.")
                    })
                }
            } else {
                Column(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Pal.surface2).padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Text("Vendég mód", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
                    Text(
                        "Bejelentkezés nélkül is minden működik; a szinkron ilyenkor névtelen fiókkal megy. " +
                            "Google-fiókkal a saját fiókodhoz kötve tárolódnak az adataid.",
                        fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 17.sp
                    )
                }
                Spacer(Modifier.height(8.dp))
                PrimaryButton(if (busy) "Bejelentkezés…" else "Bejelentkezés Google-fiókkal", {
                    if (busy) return@PrimaryButton
                    busy = true; error = ""
                    scope.launch {
                        val r = GoogleAccount.signIn(ctx)
                        busy = false
                        r.onSuccess { session = it; toast(ctx, "Sikeres bejelentkezés: ${AccountRules.label(it)}") }
                        r.onFailure { error = it.message ?: "A bejelentkezés nem sikerült." }
                    }
                }, enabled = !busy)
                if (error.isNotBlank()) Text(error, fontSize = 12.5.sp, color = Pal.danger, lineHeight = 17.sp, modifier = Modifier.padding(top = 6.dp))
            }
        }

        SectionCard {
            Text("Mihez jó a fiók?", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Pal.text)
            Spacer(Modifier.height(4.dp))
            Text("• A titkosított szinkron (jegyzetek, beszélgetések, beállítások, böngésző) a saját fiókodhoz kötve tárolódik.", fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 18.sp)
            Text("• A WebPages, TreeDocs, TreeSlides, Játékok és TreeApps közzétett oldalai a fiókod nevéhez tartoznak.", fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 18.sp)
            Text("• A beépített böngésző treeai://account oldala ugyanezt a bejelentkezést mutatja.", fontSize = 12.5.sp, color = Pal.textSoft, lineHeight = 18.sp)
            Spacer(Modifier.height(8.dp))
            Text(
                "A Google bejelentkezés az Android saját fiókválasztójával (Credential Manager) történik; " +
                    "ha a telefonon nincs Google-fiók, előbb a Rendszerbeállítások → Fiókok alatt vedd fel.",
                fontSize = 11.5.sp, color = Pal.muted, lineHeight = 16.sp
            )
            Spacer(Modifier.height(6.dp))
            Text("TreeAI Android ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) · Firebase projekt: treeai-app (beépített)", fontSize = 11.5.sp, color = Pal.muted)
        }
    }
}
