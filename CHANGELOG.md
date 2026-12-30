# TreeAI változáslista

A legfrissebb kiadás szakasza van legfelül. A GitHub-kiadás megjegyzése ebből a fájlból készül (a `scripts/release-notes.js` szedi ki az adott verzió szakaszát).

## 0.3.3 – 2026. december 30.

### Jegyzet-felhőszinkron a telefonnal

- A laptop jegyzetei ugyanazzal a szinkronkóddal és ugyanabban a Firestore-formátumban szinkronizálnak, mint a TreeAI Android 1.0.2 (`treeaiNotes/{syncId}/notes`).
- A jegyzetek címe és szövege végponttól végpontig titkosítva megy fel (AES-256-GCM, a szinkronkódból PBKDF2-HMAC-SHA256-tal származó kulccsal). A felhőben csak a szoba azonosítója és a titkosított tartalom látszik.
- A korábban nyílt szövegként felkerült jegyzeteket a szinkron beolvassa, és a következő szinkronnál titkosítva írja vissza.
- Kétirányú szinkron: a legutóbbi módosítás nyer, a törlés mindkét eszközön érvényesül; egyidejű módosításnál nem ír felül vakon egyik fél sem.
- A szinkronkód a Beállítások → Adat fülön adható meg (a titkos tárolóban marad), az állapot (utolsó szinkron, felküldött/letöltött/törölt jegyzetek, hibaüzenet) a Beállításokban és a jegyzetpanelen is látszik.
- Csak a jegyzetek mennek a felhőbe; AI-kulcsok, jelszavak és más titkok soha.
- Az Android 1.0.2 szükséges a titkosított szinkronhoz: a korábbi 1.0.1 nem tudja olvasni az új formátumot, ezért előbb a telefont kell frissíteni. Androidon a szinkronkód a Keystore-ban védve tárolódik, és a generált kód már hosszú, véletlen.

### Letöltő oldal

- A webes letöltő oldal (https://treeai-app.web.app/treeai/) az asztali `.exe` mellé jól látható „Android app letöltése” szekciót kapott a legfrissebb APK-val (verzió, fájlnév, letöltő gomb, közvetlen link).
- Az Android gomb a legutóbbi kiadás APK-jára mutat; a kiadási workflow a legfrissebb APK-t átveszi az új kiadásba, így a link mindig működik.
- A `version.json` szerkezete változatlan (ugyanaz a 8 kulcs), így az asztali automatikus frissítő nem törik el. Az Android adat külön `android.json` fájlba kerül.

### Kiadás és karbantartás

- A GitHub-kiadás megjegyzése ebből a változáslistából készül (`CHANGELOG.md`, `--notes-file`); ha egy verzióhoz nincs szakasz, az egysoros megjegyzésre esik vissza. Meglévő kiadás újrafuttatásakor a megjegyzés is frissül.
- Javítva: piszkozat (draft) vagy előzetes kiadás APK-ja nem nyomhatja el a legújabb nyilvános APK-t; APK-átvételi hiba esetén a workflow megáll a Hosting feltöltése előtt, hogy ne kerüljön ki törött link.
- Az Android kiadási workflow (`android.yml`) feltöltés után törli a kiadás korábbi `TreeAI-Android-*.apk` fájljait, így mindig csak a legfrissebb APK marad ott; a laptopos `.exe`-hez, `latest.yml`-hez és `.blockmap`hez nem nyúl.
- Android 1.0.2: a telefonos jegyzet-szinkron ugyanezt a titkosított formátumot használja (a szinkronkód az Android Keystore-ban védve tárolódik), a régi plaintext jegyzeteket beolvassa és migrálja.
- Tesztek: 41 önteszt (köztük az új jegyzet-felhőszinkron önteszt) és a felületi teszt a titkosított szinkronra, migrációra és a letöltő oldalra is kiterjed.
