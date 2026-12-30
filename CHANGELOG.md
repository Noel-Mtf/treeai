# TreeAI változáslista

A legfrissebb kiadás szakasza van legfelül. A GitHub-kiadás megjegyzése ebből a fájlból készül (a `scripts/release-notes.js` szedi ki az adott verzió szakaszát).
## 0.3.5 – 2026. december 30.
### Firebase-zár: csak a treeai-app projekt
- A TreeAI kizárólag a beépített `treeai-app` Firebase projekttel működik. A Beállítások → Fiók fülön a Firebase mezők eltűntek, helyettük egy zárt jelvény áll: „Firebase projekt: treeai-app – beépített, nem módosítható”.
- Ha egy korábbi verzióban vagy a beállításfájlban mégis egyéni Firebase projekt adatai maradtak (apiKey, authDomain, projectId, appId stb.), azokat az app mentéskor és indításkor a beépített értékekre írja felül; a felület sem kapja meg őket.
- A Google OAuth kliens-titok továbbra sem kerül a felületre: a Fiók fülön csak egy üres, írásra való mező van („Google OAuth kliens-titok mentése”), ami új titkot ment a titkos tárolóba.
- Ugyanez a zár az Android 1.0.4-ben is: a telefon a beépített `treeai-app` projektet használja, egyéni projekt nem adható meg.
### Chatenként választható AI-modell
- Minden beszélgetésnek saját modellje lehet: a chat fejlécében a modell gomb („Modell: …”) nyitja a választót, benne 11 beépített előbeállítás (OpenAI, Anthropic, Google Gemini, DeepSeek, Llama, Mistral és xAI Grok modellek), valamint egy szabad mező bármilyen más modellnévhez.
- A választás a beszélgetéshez mentődik és felülírja az ügynök, illetve a globális alapértelmezett modellt; üresen hagyva a beszélgetés ismét a globális alapértelmezettet használja (a felület ezt ki is írja).
- A bal oldali beszélgetéslistában a saját modellű beszélgetés mellett kis modell-jelvény (chip) látszik.
- A Quick Chatben is van modellválasztó (legördülő + saját modell); a választás az adott Quick Chat beszélgetésre érvényes.
- Az ügynök motor a válasz készítésekor a beszélgetés modelljét használja (a tervkészítés és a válasz is), az Android 1.0.4 ugyanígy a fő chatben és a gyors chatben.
### Kétirányú távoli vezérlés – a laptop vezérli a telefont
- A Távoli panelen a párosított telefon mellett megjelenik a „Vezérlés” gomb. A vezérlés a telefon jóváhagyásával indul (a telefonon megjelenő kérésre kell rábökni), csak párosított eszköz kérheti, és bármikor leállítható („Leállítás”).
- Élő kép a telefon képernyőjéről (JPEG kockák az átjárón vagy a helyi hálózaton át, „Kép frissítése” gombbal), a képre koppintva a telefon megkoppintja ugyanazt a pontot, húzással swipe, görgetéssel lapozás, a gombokkal Back / Home / Legutóbbi appok, szövegbevitel, app megnyitása név alapján, fájl küldése a telefonra és fájl lehúzása a telefonról.
- A telefon lehet alvó (sötét, zárt képernyő) de bekapcsolt állapotban: a képernyőkép és a vezérlés ilyenkor is megy. Teljesen kikapcsolt telefon esetén a panel Wake-on-LAN ébresztést kínál, de ezt a legtöbb Android nem támogatja – a panel ezt ki is írja.
### Kétirányú távoli vezérlés – a telefon vezérli a laptopot
- A telefon Távoli vezérlés paneljén a laptop képe jelenik meg, koppintással egérkattintás a koppintás helyére (a kép levélkeretét is beszámítva), hosszú nyomással jobb klikk, húzással görgetés, szövegmezővel gépelés és billentyűk, app megnyitása, fájl küldése a laptopra és fájl kérése a laptopról (a laptop `Downloads/TreeAI` mappájába, illetve onnan).
- A laptop lehet alvó állapotban: a telefon a laptop MAC-címére Wake-on-LAN csomagot küld (az átjárón keresztül is, ha a laptop a párosítás óta nem jelentkezett), majd megvárja, míg felébred és válaszol. A WoL-hoz a laptop BIOS-ában és Windows hálózati beállításaiban engedélyezett ébresztés kell.
- A laptopon a vezérlés a telefon jóváhagyásával indul, a `/ctl/*` végpontok csak párosított tokennel és engedélyezett vezérléssel működnek; a fájlok csak az engedélyezett mappákba kerülnek (a `Downloads/TreeAI` alá), onnan kifelé nem lehet olvasni.
### Az AI is tudja – mindkét irányban
- A laptop AI-ja 10 új eszközzel vezérli a telefont: `remote_screen`, `remote_click`, `remote_swipe`, `remote_key`, `remote_type`, `remote_app`, `remote_push_file`, `remote_pull_file`, `remote_ctl_start`, `remote_ctl_stop`. Az eszközkészlet így 86 eszköz (a 0.3.4-es 76 helyett).
- Az Android AI-ja ugyanígy vezérli a laptopot (képernyőkép, kattintás, görgetés, gépelés, app, fájlok), az engedélykérés és a jóváhagyás ugyanaz.
- A vezérlés minden lépése megjelenik a chatben mint művelet-kártya, és a naplóban is látszik.
### Csoportos chat meghívókóddal
- Egy beszélgetésből a fejléc „Meghívás” gombjával csoport hozható létre: a csoport neve, a saját név és az AI (Bit vagy Byte) megadásával. A csoport létrejöttéről szóló üzenet kiírja a meghívókódot (XXXXX-XXXXX alak).
- Aki a kódot megkapja, a „Csatlakozás kóddal” mezőbe írja (kisbetűvel, kötőjel nélkül is jó) és megadja a nevét: onnantól ugyanabban a csoportban van, látja a többiek és az AI üzeneteit, és írni is tud.
- A csoport a közös `treeaiGroups/{groupId}` Firestore-szerkezetet használja (a laptop és az Android ugyanazt): a csoport neve és taglistája titkosítva, az üzenetek AES-256-GCM-mel titkosítva mennek fel, a kulcs a meghívókódból származik (PBKDF2-HMAC-SHA256). A felhő csak a szobát és a titkosított tartalmat látja.
- Az AI a csoportban is válaszol, ha a neve vagy az „@ai” / „@bit” / „@byte” szerepel az üzenetben (vagy rákérdeznek); a csoport teljes előzményét kontextusként látja, és a nevében szól. A terv mód a csoportban kikapcsol (nem kér jóváhagyást minden tag nevében).
- A csoportlistában a csoportok „Csoport” jelvényt kapnak; a csoport tagjai a meghívó ablakban látszanak.
- A tulajdonos (aki létrehozta) eltávolíthat tagot, új kódot generálhat (a régi kód érvénytelen lesz, a tagok a következő szinkronnál automatikusan átállnak, az előzmények megmaradnak), a tag kiléphet; a csoport elhagyása után az eszköz nem ír bele többet.
- Androidon ugyanez a csoportos chat ugyanazzal a Firestore-szerkezettel, titkosítással és kódformátummal működik (1.0.4).
### Tesztek
- `npm test`: 46 önteszt zöld, köztük az új `scripts/groupchat-selftest.js` (kód, kulcs, titkosítás, létrehozás, csatlakozás, üzenet, AI-válasz, új kód, tag eltávolítása, kilépés, hibák) és a bővített `scripts/remote-selftest.js` (a telefon vezérlése laptopról az átjárón át, a laptop vezérlése telefonról HTTP-n, a 401/403 esetek, a fájlátvitel és a „nem engedélyezett útvonal”, a kép fejlécei, a leállítás). A `scripts/runner-selftest.js` 86 eszközt és a 10 új `remote_*` eszközt ellenőrzi.
- Felületi teszt: 118 lépés (3 új: modellválasztó, csoportos chat meghívókóddal és szinkronnal, távoli vezérlés panel) – mind sikeres.
- Android 1.0.4: 132 JVM egységteszt zöld; az APK elkészül (`assembleDebug`).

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
