package hu.treeai.android.apps

/**
 * TreeAI Android 1.0.17 – az iOS app ingyenes útjai (a laptopos `src/main/ios.js` párja).
 *
 * A telefonon a TreeApps stúdió a webes változatot építi; a natív iPhone-os app fordítása a laptopon
 * készül a TreeApps stúdióval (Expo/EAS felhőbeli build, xtool, Codemagic, GitHub Actions). Ez a
 * kártya a telefonon is elmagyarázza az ingyenes utakat, és egy koppintással megnyitja a hozzájuk
 * tartozó oldalakat. Fizetős (Apple Developer Program 99 USD/év, TestFlight, App Store) csak jelzés:
 * a TreeAI soha nem kér bankkártyaadatot és nem indít fizetős regisztrációt.
 */
object IosFree {
    data class Link(val id: String, val label: String, val url: String, val note: String)

    /** A négy ingyenes út, a hozzá tartozó nyilvános oldallal. */
    val links: List<Link> = listOf(
        Link(
            "expo", "Expo regisztráció", "https://expo.dev/signup",
            "Ingyenes Expo fiók e-maillel vagy GitHubbal, kártya és telefonszám nélkül. Havi 15 iOS + 15 Android build ingyen; a TreeAI a böngészős belépést és a buildet is elintézi."
        ),
        Link(
            "xtool", "xtool", "https://xtool.sh",
            "Nyílt forráskódú, Mac nélkül (Linux / WSL / Windows): ingyenes Apple ID-val telepíti a SwiftUI forrást a saját iPhone-ra. A telepítés 7 napig érvényes, utána újra kell írni."
        ),
        Link(
            "codemagic", "Codemagic", "https://codemagic.io/signup",
            "GitHub fiókkal, kártya nélkül: havi 250 ingyenes macOS M2 perc a személyes fiókon."
        ),
        Link(
            "github", "GitHub Actions útmutató", "https://docs.github.com/actions",
            "Nyilvános repónál ingyenes macOS runner: aláírás nélküli .ipa készül, amit a saját gépeden Apple ID-val írsz alá (Sideloadly / AltStore / xtool)."
        )
    )

    const val TITLE: String = "🍎 iOS – ingyenes utak"

    const val INTRO: String =
        "Az iPhone-os app fordítása a laptop TreeAI-jának TreeApps stúdiójában történik (iOS – ingyenes utak panel): " +
            "bejelentkezés ingyenes Expo fiókkal a böngészőben, felhőbeli build állapotának követése, a kész .ipa letöltése " +
            "a projekt mappájába, xtool-os telepítés ingyenes Apple ID-val (7 naponta újraírva)."

    /** Ami fizetős – csak jelzés, kártyaadatot a TreeAI soha nem kér. */
    const val PAID_NOTE: String =
        "Ami fizetős – csak jelzés: Apple Developer Program (99 USD/év) kell a TestFlighthez, az App Store-hoz és a 7 napnál " +
            "hosszabb telepítéshez. A TreeAI soha nem kér bankkártyaadatot és nem indít fizetős regisztrációt."

    const val APPLE_DEV_URL: String = "https://developer.apple.com/programs/"

    /** A kártyán megjelenő sorok (link + magyarázat), a linkek sorrendjében. */
    fun lines(): List<String> = links.map { "${it.label}: ${it.note}" }
}
