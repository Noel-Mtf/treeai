# TreeAI változáslista

A legfrissebb kiadás szakasza van legfelül. A GitHub-kiadás megjegyzése ebből a fájlból készül (a `scripts/release-notes.js` szedi ki az adott verzió szakaszát).
## 0.3.4 – 2026. december 30.
### Fájlmegnyitó: bármilyen fájl megnyílik a TreeAI-val
- A Fájlok panelen új „Fájl megnyitása…” gomb nyitja meg a számítógép bármely fájlját (több fájl is kijelölhető), és a megnyitott fájlok a panel tetején listázódnak; kattintásra előjön a saját nézetük, az × bezárja.
- A Windows a telepítés után a TreeAI-t is felajánlja a fájlokhoz („Megnyitás ezzel: TreeAI”): szövegek, kódok, képek, PDF, Word/RTF/ODT, Excel/CSV, PowerPoint, hang, videó és archívumok (zip, rar, 7z) – összesen 39 fájltípus.
- A már futó TreeAI-ba egy másik programból megnyitott fájl is bekerül (másodpéldány-indítás átadása).
### Formátumonkénti nézetek
- Szöveg és kód: a beépített Fájlszerkesztőben nyílik, szerkeszthető és menthető (Ctrl+S), az SVG szövegként szerkeszthető.
- Kép: nagyítható néző (plusz/mínusz, a kép méretére igazítás); a HEIC/ICO is megjelenik (átalakítással).
- PDF: beépített néző oldalléptetéssel és nagyítással, a szöveg oldalanként kinyerhető; szkennelt PDF-nél OCR (magyar felismerés is) indítható.
- Word (docx, doc), RTF, ODT: dokumentumnézet; a docx, RTF és ODT szerkeszthető és visszamenthető az eredeti formátumba (a docx stílusai megmaradnak).
- Excel (xlsx, xls) és CSV/TSV: táblázatnézet cellaszerkesztéssel, munkalapok közötti váltással, mentéssel; a cella szövegként is szerkeszthető.
- PowerPoint (pptx): diánkénti nézet a diák szövegével; a dia szövege szerkeszthető és menthető.
- Hang és videó: beépített lejátszó (mp3, wav, mp4, mov, avi, mkv, webm).
- Archívum (zip, rar, 7z): tartalomjegyzék mappákkal, fájlmérettel; a kijelölt fájlok vagy a teljes archívum kijelölt mappába kibontható, a kibontott fájlok azonnal megnyithatók, a kibontott zip elmenthető. A kicsomagolás véd a mappán kívülre mutató („zip slip”) bejegyzések ellen.
### Az AI és a megnyitott fájlok
- A megnyitott fájl a chat mellett is látszik: a fejlécben „megnyitott fájl” jelvények, a chatben a fájlhoz tartozó kártya a megnyitás nézetére visz.
- Az AI a megnyitott fájlt ugyanazokkal az eszközökkel olvassa és szerkeszti, mint a szerkesztő dokumentumait (editor_list, editor_read, editor_edit, editor_write, editor_save), formátumtól függően: szöveg, kód, CSV, táblázat cellák, munkalap, dia, docx/rtf/odt bekezdések.
- Hang- és videófájl szövegátirata a media_transcribe eszközzel készül; a PDF, kép és Office-fájlok szövege az AI olvasásához kinyerhető.
- A chatből a „Szerkesztés az AI-val” gomb előkészíti a kérést a megnyitott fájlra.
### Android 1.0.3
- A TreeAI Android 1.0.3 szintén megnyitja a fájlokat („Megnyitás ezzel: TreeAI”, megosztás más appból, Fájlok panel), a szöveg/kód/SVG szerkeszthető és menthető, az AI a megnyitott fájlt a saját eszközeivel olvassa és írja, a zip archívum mappákkal listázható és kibontható.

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
