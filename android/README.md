# TreeAI Android 1.0.24

A TreeAI telefonos appja: **külön kódbázis, saját verziózással** (1.0.0-tól), a laptopos TreeAI 0.3.2
távoli eléréséhez csatlakozva. Nem demó: a laptop app minden funkciója benne van, ami telefonon
értelmes, a csak gépen működő dolgok (asztali kisállat, tálca, helyi Node/Python futtatás) pedig a
**Távoli elérés** panelen át érhetők el, amikor a telefon a laptopra csatlakozik.

- Csomagnév: `hu.treeai.android` (a hibakereső build `hu.treeai.android.debug`)
- Nyelv: magyar felület, natív Android (Kotlin + Jetpack Compose, Material 3)
- Android 8.0 (API 26) és újabb, cél: API 35
- Körülbelül 39 100 sor Kotlin (145 forrásfájl), 63 egységteszt-fájl (501 teszt)
- **App ikon**: a laptopos TreeAI logója (zöld, lekerekített négyzet, fehér fa, sárga csillagok) – lásd
  lent az „App ikon és logó” részt

---

## Mit tud?

### 1.0.24 – beépített beszédleírás-kulcs (Cloudflare Workers AI + Groq tartalék) és a saját kulcs
- **Beépített, ingyenes beszédleírás**: a hang → szöveg átirat (a `media_transcribe` eszköz és a hangfájlok átirata) mostantól külön beállítás nélkül is működik, ha a buildbe bekerült a beépített kulcs: először a **Cloudflare Workers AI** Whisper (`@cf/openai/whisper-large-v3-turbo`, OpenAI-kompatibilis végpont: `https://api.cloudflare.com/client/v4/accounts/<CF_ACCOUNT_ID>/ai/v1/audio/transcriptions`), ha az nem érhető el vagy elfogyott a napi ingyenes kerete (10 000 neuron/nap, kb. 214 perc), akkor a **Groq** Whisper tartalék (`whisper-large-v3-turbo`, `https://api.groq.com/openai/v1`, ingyenes keret: óránként 30 perc, naponta kb. 2 óra).
- **Sorrend** (`llm/SpeechStt.kt`, új fájl): saját kulcs → beépített Cloudflare → beépített Groq → a Modell fül szolgáltatójának kulcsa (csak OpenAI-kompatibilis szolgáltatónál, vagy helyi végpontnál kulcs nélkül). Ha egy útvonal hibázik, a következő veszi át; csak akkor kapsz hibát, ha mindegyik elbukott. A hibaüzenetek érthetőek: Cloudflare keret kifutásakor „Holnap újra működik, vagy a saját kulccsal azonnal”, Groq keretnél „óránként 30 perc, naponta kb. 2 óra”, ha mindkettő elfogyott, egy összesített üzenet; ha pedig egyáltalán nincs kulcs (pl. fejlesztői build titkok nélkül), megmondja, hol lehet saját kulcsot megadni.
- **Saját kulcs** (a beépítettet mindig felülírja): Beállítások → „Beszédleírás (hang → szöveg)” szakasz (`ui/PanelsSettings.kt`, mindkét beállítás-panelben látszik) – állapotsor („Beszédleírás: Beépített kulcs” / „Beépített kulcs (Groq)” / „Saját kulcs” / „Saját kulcs (a Modell fül szolgáltatója)” / „Nincs kulcs”), magyarázó sor, egy mező a kulcsnak (titkosított tároló: `SecretStore`, `speech:stt`), opcionális végpont és modell, „Saját kulcs mentése” és „Saját kulcs törlése” gomb. A kulcsot a felület soha nem mutatja vissza, az AI-eszközök nem adják ki, és a státusz sem tartalmazza.
- **A beépített kulcs nem kerül a szinkronba és a naplókba**: a `WORKERS_AI_TOKEN`, `CF_ACCOUNT_ID` és `GROQ_API_KEY` a `app/build.gradle.kts` `buildConfigField` mezőiből (GitHub Secretekből, `System.getenv`) kerül a `BuildConfig`-ba; a `SpeechStt.status()` és a `speech:status` megfelelője csak azt mondja meg, hogy van-e beépített út, az értékét nem adja ki. A beállítás-szinkron (`sync/CloudSettings.kt`) csak a felhasználó saját kulcsát (`speechApiKey`), a saját végpontot (`speechBaseUrl`) és a saját modellt (`speechModel`) viszi át a laptop és a telefon között, a beépített kulcsokat nem.
- **Hol használja**: `agent/ToolsStudio3.kt` `media_transcribe` (a válasz fejlécében ott van, melyik útvonal készítette az átiratot), és minden más hely, amely a `SpeechStt.transcribe`-ot hívja. A **TreeAI Live** hívás és a folyamatos diktálás továbbra is a rendszer `SpeechRecognizer`-ét használja (`ui/Voice.kt`) – az kulcs nélkül, ingyen működik, és nem igényel hálózatot.
- **Tesztek**: `app/src/test/java/hu/treeai/android/SpeechSttTest.kt` – 19 új JVM teszt (nincs kulcs → érthető hiba; az útvonalak sorrendje és modelljei; saját végpont és modell; státusz-zászlók és a kulcsérték hiánya a státuszban; saját kulcs bukása → beépített; a saját kulcs nyer; Cloudflare 429/500 → Groq; mindkét keret → összesített üzenet; Cloudflare keret egyedül → „Holnap újra működik”; Cloudflare 503 → „hibát ad (HTTP 503)”; Groq keret → „óránként 30 perc”; saját 401 + kvóták → részletes tartaléklista; időtúllépés és hálózati hiba; a szolgáltatói útvonal csak OpenAI-kompatibilis szolgáltatónál; végpont-normalizálás és helyi végpont felismerése; a beállítások szinkronja a providers payloadban; a `BuildConfig` forrása felülírható; a saját kulcs a `SecretStore`-ban). A teljes Android készlet: 63 tesztosztály, 501 JVM teszt, 0 bukott (3 kihagyva: pdfbox-android `AssetManager`), és az `assembleDebug` zöld.
- **Amit a Sandboxon nem lehetett élesben próbálni**: valódi Cloudflare Workers AI és Groq hívás éles kulccsal (a Sandboxon nincsenek benne a titkok, és nincs internet a shellből) – az útvonalakat, a tartalékokat és a hibaüzeneteket JVM tesztek fedik, a valódi HTTP-hívás a `httpTranscribe` OkHttp multipart kódjában van. Az első éles próba a GitHub Actions APK-jával, a titkokkal épült változattal történik.

### 1.0.23 – TreeAI Live: hanghívás a TreeAI-jal
- **Hívás gomb a chatben** (`ui/Home.kt`): a fejlécben jobb felül a zöld telefon ikon („Hívás – TreeAI Live”) nyitja a teljes képernyős hívásnézetet (`UiState.openPanel("live")` → `ui/App.kt` `"live" -> LiveScreen()`), abban a beszélgetésben, amelyikben állsz. Csoportos chatben nem jelenik meg.
- **Teljes képernyős Compose nézet** (`ui/LiveScreen.kt`, 504 sor): „TreeAI Live” felirat, az ügynök neve és a modell, a hívás hossza (`mm:ss`), az állapot (Hallgat / Gondolkodik / Beszél / Némítva), szintjelző a mikrofon hangerejéből, a részleges beszéd és a legutóbbi válasz, „Eszköz: …” jelzés ha az AI épp eszközt használ, a hívás közben küldött mellékletek chipjei („Eltávolítás” gombbal), a kamera előnézete és a vezérlősor. A képernyő hívás közben nem alszik el (`FLAG_KEEP_SCREEN_ON`), és `ON_STOP`/`ON_START` esetén szünetel, illetve visszaáll.
- **Folyamatos beszédleírás** (`ui/Voice.kt`, 82 sor): a rendszer `SpeechRecognizer`-je folyamatos üzemmódban (a `listen()` újraindul, ha a rendszer lezárja), részleges és végleges szöveggel, a felismert nyelvnek megfelelő `lang` kóddal (hu-HU / en-US / de-DE … a beállított nyelv, vagy automatikus esetén a beszéd nyelve szerint). A `LiveLogic.kt` (133 sor) adja a tiszta állapotgépet: `LiveSession` (`onUserText`, `onAssistantReply`, `onSpoken`, `onSilenceTick`, `onHangUp`, `durationSec`), `Endpointer` (végpontfelismerés csend után), `detectLanguage`, `isFarewell`, `shouldHangUpAfterFarewell`, `logText`, `formatDuration`.
- **Nem vág közbe, végighallgat; barge-in**: amíg beszélsz, a hívás gyűjti a szöveget, és csak a végpontnál küldi el; ha az AI épp beszél és te közbe szólsz, a `LiveAudio` (29 sor) hangszintje alapján elhallgat, végighallgat, és az új mondanivalóval együtt válaszol. A válasz a beszélt nyelveden szólal meg, és a rendszer `TextToSpeech`-e olvassa fel (`live/LiveTts.kt`, 28 sor; a rendszer TTS-e a beszélt nyelv területi beállításával, a beállított hangnévvel, `plainForSpeech`-csel megtisztított szöveggel).
- **Kamera** (CameraX 1.3.4, `PreviewView` + `ImageCapture`): a hívásnézetben kis előnézet, előlapi/hátlapi váltás, pillanatkép gomb („Pillanatkép csatolása”); kamera bekapcsolva küldéskor automatikusan pillanatképet is küld az AI-nak (a kép a válasz kontextusába kerül). A kamera kikapcsolása után a hanghívás folytatódik. Kameraengedély nélkül érthető üzenet.
- **Vezérlők**: kihangosítás (`AudioManager.isSpeakerphoneOn`), mikrofon némítása, kamera be/ki, melléklet (kép vagy fájl a hívásban), piros **Lerakás**, és szövegbeíró mező („Írj a hívás közben…”) – hívás közben is lehet gépelni és küldeni.
- **Az AI is lerakhatja**: ha tényleg elköszöntök („viszlát”, „szia”, „köszönöm, ennyi”), vagy ha 60–120 mp-ig (beállítás szerint, alapból 75 mp) senki nem beszél; a csend vége előtt figyelmeztető választ ad. A napló a chatbe kerül („📞 TreeAI Live hívás indult · mm:ss” / „📞 TreeAI Live hívás vége · mm:ss (lerakva / elköszönés / hosszú csend / hiba miatt)”).
- **Ugyanaz, mint egy átlagos chatben**: a hívásban elhangzott vagy beírt üzenet a megnyitott beszélgetésbe kerül (`Message.via = "live"`, a „TreeAI Live” címkével), ugyanúgy mentődik és szinkronizálódik; ugyanaz a modell, rendszerprompt, memória, tudáskészlet és eszközkészlet; az `agent/Engine.kt` a `via = "live"` üzeneteknél nem tesz tervkártyát. Hívás közben is írhatsz, és több közbeszólásnál az újjal együtt dolgozik.
- **Beállítások** (`ui/PanelsSettings.kt` → „TreeAI Live” szakasz, `model/Models.kt` `Settings` `live*` mezők): a hívás nyelve (Automatikus / Magyar / English / Deutsch / Français / Español), a felolvasás hangja (a rendszer TTS hangjának neve, üresen az alapértelmezett), a lerakás hosszú csend után (csúszka 60–120 mp, alapból 75, gyorsgombok 60/75/90 mp), a kamera alapállapota és a kihangosítás.
- **Jogosultságok** (`AndroidManifest.xml`): `RECORD_AUDIO` (mikrofon), `CAMERA` (a `android.hardware.camera` nem kötelező, `required=false`), futásidejű engedélykérés a hívás indításakor, illetve a kamera bekapcsolásakor.
- **Tesztek**: `app/src/test/java/hu/treeai/android/LiveTest.kt` – 47 JVM teszt (állapotgép, végpontfelismerés, elköszönés, nyelvfelismerés, naplószövegek, időtartam, beállítások). A teljes Android készlet: 62 tesztosztály, 482 JVM teszt, 0 bukott (3 kihagyva: pdfbox-android `AssetManager`), és az `assembleDebug` zöld.
- **Amit a Sandboxon nem lehetett élesben próbálni**: valódi mikrofon és hangszóró, a rendszer `SpeechRecognizer`-ének folyamatos működése és nyelvfelismerése valódi készüléken, a `TextToSpeech` magyar hangja, a CameraX `PreviewView` képe és a pillanatkép valódi kamerával, valamint az `AudioManager` kihangosítás tényleges hangereje. Ezek a kódban engedélykezeléssel és érthető hibaüzenetekkel vannak megoldva, a logika JVM tesztekkel, a fordítás és a csomagolás `assembleDebug`-dzsel ellenőrzött.
### 1.0.22 – a három szerkesztő teljessége + maradt Android-eszközök
- **PDF eszközök** (`studio/PdfPro.kt`, 231 sor, pdfbox-android 2.0.27.0 – Apache-2.0, ingyenes; `ui/PdfToolsPanel.kt`, 260 sor): a Hub „PDF eszközök” csempéje nyitja. Három fül:
  - *Szöveg átírása*: a PDF egy oldalának szövegsorai (`PDFTextStripper`, `textItems`), egy sor kiválasztása, az új szöveg beírása → a régi sor letakarása és az új szöveg a helyére, ugyanazzal a betűmérettel, a beágyazott DejaVuSans betűtípussal (az ékezetek is helyesen). Az eredmény `filesDir/pdfout` alá kerül, az eredeti érintetlen, a kész PDF azonnal megnyitható.
  - *Jelszó és jogosultságok*: jelszavas védelem (felhasználói és tulajdonosi jelszó, AES-256 titkosítás), jogosultsági zászlók (nyomtatás, másolás, szerkesztés, megjegyzés, űrlap, átrendezés), feloldás tulajdonosi jelszóval, a jogosultságok listázása.
  - *Kötegelt feldolgozás*: több PDF-re egyszerre vízjel, oldalszámozás, forgatás, metaadat-törlés, jelszavas védelem vagy konvertálás (Word/Excel/PPTX/kép). Alul a felhőből letöltött PDF-ek listája (Megnyitás, Törlés, Lista frissítése).
- **PDF-felhőszinkron mindkét irányban** (`sync/CloudPdf.kt`, `agent/ToolsMore.kt`): a „Szinkron most” és az AI `sync_now` eszköze feltölt (az app által kezelt PDF-eket, fájlonként, darabonként, titkosítva, csak a változott darabokat) ÉS le is tölt (körönként legfeljebb 8 új PDF a laptopról, csak a hiányzó darabokkal); a letöltöttek a `pdf-sync` mappában, `index.json`-nal követve.
- **TreeDocs szinkron ütközés** (`sync/CloudDocs.kt`): ütközésnél a távoli változat lesz az eredeti, a helyi „(ütközés – másik eszköz)” néven új dokumentumként megmarad (`StudioDocs.saveConflictCopy`); ha a másik eszköz törölte, a helyi változat ütközési másolatként marad.
- **TreeDocs új eszközök** (`studio/Spell.kt`, 277 sor; `studio/DocsExtra.kt`, 123 sor; `ui/DocsPanel.kt`):
  - helyesírás-ellenőrzés magyar és angol beágyazott Hunspell-szótárral (`assets/dict/hu_HU.*`, `en_US.*`, elválasztási minták), javaslatokkal, „Kijavítás” gombbal (a szót a látható szövegben cseréli, nem címkében) és elválasztással az egész dokumentumra;
  - szövegdoboz, alakzat (téglalap, ellipszis, vonal, nyíl, csillag), diagram (oszlop, vonal, kör – SVG), SmartArt-szerű folyamatábra, egyenlet (tört, gyök, alsó és felső index, görög betűk) és dokumentum-összehasonlítás (szavankénti törlés/beszúrás jelöléssel, egybefüggő csoportokkal).
  - A dokumentum fejlécében új gombok: „Helyesírás”, „Elem”, „Közös”.
- **TreeSlides új eszközök** (`studio/SlideVideo.kt`, 138 sor; `remote/SlideRemote.kt`, 117 sor; `ui/SlideRemotePanel.kt`, 123 sor): helyi videófájl beillesztése a diára (fájlválasztó, a fájl az app `filesDir/video` mappájába másolva), videó export (MP4 a MediaCodec + MediaMuxerrel: 1280×720, 12 képkocka/mp, 2 mp diánként, a diák a vászonra rajzolva; ha az eszköz nem támogatja, magyar hibaüzenet), érintéses elem-húzás a Compose dia nézetben (a húzás a modellbe is beíródik, így mentéskor is megmarad), távvezérlő panel a laptopos vetítéshez (a cím a Beállításokban, `slideRemoteUrl`; aktuális és következő dia a jegyzetekkel, léptetés előre/hátra/első/utolsó/adott diára, csatlakozott nézők száma).
- **Közös szerkesztés a telefonon** (`sync/CloudCollab.kt`, 201 sor; `ui/CollabPanel.kt`, 360 sor): a Hub „Közös szerkesztés” csempéje. Szoba létrehozása (TreeDocs, TreeSlides vagy PDF) kóddal, csatlakozás kóddal (kis- és nagybetűtől, kötőjeltől független), a kód megosztása, tartalom feltöltése és letöltése (a letöltött dokumentum vagy diasor a telefonon megnyitható), megjegyzések, jelenlét (15 mp-enként frissülő taglista), kilépés. Ugyanaz a `treeaiCollab` gyűjtemény és titkosítási formátum, mint a laptopon.
- **Új AI-eszközök** (`agent/ToolsStudio3.kt`, 624 sor, 22 db): `tree_docs_get`, `tree_docs_edit`, `tree_docs_ai`, `tree_docs_spell`, `tree_docs_insert`, `tree_slides_get`, `tree_slides_edit`, `tree_slides_ai`, `tree_slides_video_export`, `pdf_rewrite_text`, `pdf_protect`, `pdf_unprotect`, `pdf_permissions`, `pdf_batch`, `publish_3d`, `unpublish_3d`, `media_transcribe`, `collab_create`, `collab_join`, `collab_push`, `collab_pull`, `collab_comment`. Ismétlődő eszköznevek javítva: a `list_pages`, `tree_docs_list`, `tree_slides_list`, `tree_docs_comment` másodpéldányát a `ToolsStudio2`-ből töröltük (a korábbi szolgáltatók nyernek), így a modellnek küldött eszközlista név szerint egyedi.
- **Tesztek**: 61 tesztosztály, 435 JVM teszt, 0 bukott (3 kihagyva: a pdfbox-android a betűkészleteit és AFM-erőforrásait az Android AssetManageréből tölti, ezért tiszta JVM-en nem indul el). Új: `Studio061NewTest` (22 eszköz regisztrációja, sémája, egyediség), `DocsExtraTest` (diagram SVG, alakzat, szövegdoboz, egyenlet, összehasonlítás, magyar ékezetek), `SpellTest` (magyar és angol szavak, javaslatok, offsetek, elválasztás), `SlideVideoTest`, `PdfProTest`, `CloudCollabTest`; bővült a `CloudPdfTest` és a `DocsTest`.
- **Ami csak eszközön próbálható**: a PDFBox-os PDF-műveletek (szöveg átírása, jelszó, jogosultságok, metaadat), a videó export valódi kódolása, a távvezérlő LAN-kapcsolata, a közös szerkesztés éles Firestore-szobája, a helyesírás-szótár valódi készüléken (a szótárfeldolgozás JVM-tesztben ellenőrzött).
### 1.0.21 – a három szerkesztő nagyon jóra fejlesztése (PDF, TreeDocs, TreeSlides) + konvertálás
- **TreeDocs / TreeSlides új lehetőségek** (`studio/StudioDocs.kt`): `PageSetup` (oldalméret A4/Letter/A5, tájolás, margók), `DocComment` megjegyzések, `DocModel.watermark`, `SlideModel.transition` / `anim` / `bg`, `DeckModel.showNumbers`. A dokumentum- és dia-HTML (nyomtatás, export) rajzolja a vízjelet, az oldalbeállítást, a dia hátterét és a diaszámot.
- **Felület** (`ui/DocsPanel.kt`): a TreeDocs nézőben „Oldal és vízjel” (`DocSetupDialog`) és „Megjegyzések (N)” (`DocCommentsDialog`) gomb, a TreeSlides diáknál „Dia effektjei” (`SlideFxDialog`: áttűnés, animáció, háttér, diaszám); a dia nézet hátteret és diaszámot rajzol.
- **PDF Szerkesztő motor** (`studio/PdfEdit.kt`): tiszta oldaltervezés (`buildPages`: forgatás összeadódik, törlés, átrendezés, duplikálás, az utolsó oldal nem törölhető) és raszteres PDF-szerkesztés (`apply`: forgatás, törlés, átrendezés, duplikálás, szöveg, vízjel, oldalszám, kitakarás; 2× nagyítás), oldal képpé renderelése.
- **Univerzális konvertáló** (`studio/Convert.kt`): kép → png/jpg/webp, PDF → png (első oldal) / txt / html (OCR), docx/doc/rtf/odt/treedocs → txt/html/md, treeslides → html/txt/md, pptx → szöveg, xlsx/csv/tsv → csv/txt/html/json, md/html/txt/json/xml/yaml → html/txt. A konvertált fájl új néven jön létre (ütközésnél „-2” utótag), az eredeti megmarad; magyar hibaüzenetek.
- **9 új AI-eszköz** (`agent/ToolsStudio.kt`, a `Tools.kt`-ba bekötve): `convert_file`, `convert_targets`, `pdf_open`, `pdf_edit_file`, `pdf_search`, `pdf_convert`, `tree_docs_style`, `tree_docs_comment`, `tree_slides_fx`.
- **Teszt**: új JVM teszt `StudioToolsTest` (Convert minden célformátumra és hibaágra, tényleges fájlkonverziók, PdfEdit.buildPages, StudioDocs oldalbeállítás/megjegyzés/vízjel/dia-effektus és HTML-render, ismeretlen azonosítók).
- **Ami telefonon nem megoldható**: PDF → Word/Excel/PPTX (nincs natív író), jelszavas PDF-védelem (a motor nem ír titkosítást), valódi nyomtatás és diktálás (a rendszer szolgáltatásától függ), a PDF-szerkesztés raszteres (szöveg ráírással, nem a helyén szerkesztve), az OCR legfeljebb 8 oldalt olvas be.

### 1.0.20 – a szinkronkör maradéka és Android-pótlás
- **Bevásárlási profil szinkron** (`shop/ShopProfile.kt`): a mentett szállítási cím és bankkártya a közös, titkosított szinkronkóddal utazik (a felhő csak a titkosított `ct` mezőt látja). A Bevásárlás panelen és a bevásárlási profil panelen egy sor jelzi a szinkron állapotát (`shopSyncNote`).
- **Új szinkron-típusok** (`sync/MoreAdapters.kt`, 19 adapter): a 7 régi mellett `mcpauth` (MCP OAuth-állapot a laptopos formátumban, `mcp-<connectorId>` kulcs), `projects` (a telefon projektjei és a laptop projektjei), `pages`, `games`, `treed`, `apps`, `editordocs` (csak a másik eszközről érkező adatok), `openfiles` (megnyitott fájlok), `undolog` (visszavonás-napló), `stats` (token/költség statisztika), `shop` (bevásárlási profil). A telefon a saját nyomait tölti fel (projektek, megnyitott fájlok, visszavonás, statisztika), a laptopét a **`MoreForeign`** tárolóba (`more-foreign.json`) teszi – így nem írja felül egyik a másikat.
- **„Más eszközről érdekezett adatok” blokk** a Beállítások → Több adat szinkronja alatt: projektek, WebPages oldalak, Játékok, TreeD munkák, TreeApps alkalmazások, szerkesztő-dokumentumok, megnyitott fájlok, visszavonás-napló, statisztika – típusonként legfeljebb 6 sor, egy gombbal elrejthető.
- **Android-pótlás – öt új AI-eszköz** (`agent/ToolsMore.kt`): `macro_delete` (makró törlése név vagy azonosító alapján), `browser_history` (keresés a beépített böngésző előzményeiben), `browser_bookmarks` (list / add / remove), `sync_now` (minden bekapcsolt szinkron azonnali futtatása) és `sync_status` (szinkronkód, kapcsolók, utolsó szinkronok, hibák, más eszközről érkezett adatok).
- **Teszt**: `CloudMoreTest` 17 teszt (7 új) és `ToolsMoreTest` (5 teszt).
### 1.0.19 – több adat szinkronja
- **Több adat szinkronja** (`sync/CloudMore.kt`, `sync/MoreAdapters.kt`): a közös, titkosított szinkronkóddal oda-vissza egyezteti az ügynököket, a csapattábla feladatait, az ütemezéseket, a mappafigyelőket, a makrókat, a tudásbázis dokumentumait, a háttérfeladatokat és a Quick Chat/panel beállításait. Típusonként külön kapcsolható, a Beállításokban van „Mindent szinkronizál”, „Szinkron most” és részletes állapotsor; indulás után automatikusan is fut.
- **Ami nem kerül át**: bankkártya- és szállítási címadat, gépi mappaútvonal, valamint a WebPages, Játékok, TreeD és TreeApps munkamappái. A laptop-only típusok és az ismeretlen mezők érintetlenek maradnak.

### 1.0.18 – 2027. január 1.
- **Google-bejelentkezés a TreeAI appba** (`account/GoogleAccount.kt`, `account/AccountRules.kt`, `ui/AccountPanel.kt`; a laptopos Google-belépés párja): a kezdőképernyő új **Fiók** csempéje (👤, „Google-bejelentkezés”) nyitja a fiók panelt. A **Bejelentkezés Google-fiókkal** gomb az Android Credential Managerét kéri (a beépített treeai-app webes klienssel, `GetGoogleIdOption(serverClientId = BuildConfig.GOOGLE_ACCOUNT_CLIENT_ID)`), a kapott Google idTokent a Firebase `accounts:signInWithIdp` végpontjával váltja be (ugyanaz a treeai-app projekt, `AccountRules.signInWithIdpBody`), és a munkamenetet (e-mail, név, kép, uid, idToken, refreshToken, lejárat) titkosítva a titkos tárolóba teszi (`account:google`). Bejelentkezve: név, e-mail, „Kijelentkezés”; kijelentkezve: vendég mód, és egy magyar kártya elmondja, hogy ingyenes, kártya és telefonszám nélkül működik, és hogy a beépített treeai-app Firebase projektet használja. Ha a telefonon nincs Google-fiók vagy Play Szolgáltatás, magyar hibaüzenet jelenik meg (`AccountRules.credentialError`). A Firestore is a bejelentkezett felhasználó tokenjével dolgozik, ha van (`FirestoreClient`).
- **Beépített böngésző** (`ui/BrowserPanel.kt`, új, 816 sor; `data/BrowserData.kt`, új, 579 sor; a laptopos 0.4.9 böngésző párja): vissza / előre / újratöltés / kezdőlap gombok, URL-mező (a beírt `treeai://history`, `treeai://password`, `treeai://account`, `treeai://settings`, `treeai://downloads`, `treeai://bookmarks` címek a belső oldalakat nyitják meg, a sima szöveg a választott keresőmotorral keres, a cím a `https://`-t is kiegészíti), **⋮** függőleges menü (Előzmények, Jelszavak, Fiók, Beállítások, Letöltések, Könyvjelzők, Kezdőlap, Könyvjelző hozzáadása/törlése, Oldal mentése az előzményekbe, Megnyitás külső böngészőben, Nagyítás − / + / 100%), WebView nagyítás, sütik (engedélyez / csak a munkamenet / tilt), JavaScript és felugró ablakok a beállítások szerint, letöltések (`DownloadListener` → a Letöltések oldal, megnyitás / megosztás), könyvjelzők, a WebView `shouldOverrideUrlLoading` link-választója.
- **`treeai://` oldalak Compose-ban** (`BrowserPanel.kt`): `InternalHistory` (keresőmező, Ma / Tegnap / dátum szerint csoportosított lista, bejegyzés törlése, összes törlése megerősítéssel, export JSON / HTML / CSV a megosztólapon), `InternalPasswords` (lista oldal, felhasználónév, maszkolt jelszó; **Mutat**, **Másolás**, szerkesztés, törlés, új jelszó, CSV-import Chrome/Edge és Bitwarden formátumból, export CSV / JSON; a jelszavak a titkos tárolóban, a `browser:passwords` kulcson, a fájlban soha), `InternalAccount` (a bejelentkezett fiók vagy vendég mód), `InternalSettings` (kezdőlap, keresőmotor – 7 kereső –, letöltések helye, előzmények mentése, jelszókezelő, sütik, nagyítás, téma, felugró ablakok, JavaScript, linkek megnyitása), `InternalDownloads`, `InternalBookmarks`.
- **Böngésző-szinkron** (`sync/CloudBrowser.kt`, új, 137 sor): `ENC_VERSION=2`, `DIR="browser"`, `ITEMS=[history, bookmarks, settings, passwords]`, `treeaiNotes/{syncId}/browser` – pontosan ugyanaz a formátum és kulcs, mint a laptopos `src/main/browser-sync.js`-ben (`CloudNotes.syncId`, `CloudNotes.key`, `RelayCrypto.seal`), így a laptop és a telefon közösen szinkronizál. A Beállításokban a **Böngésző szinkronja** kapcsoló és állapotsor (utolsó szinkron, hibaüzenet); a szinkron a „Szinkron most” gombbal és a háttér-szinkronnal is fut.
- **Quick Chat összecsukása – lebegő kör** (`FloatingBubbleService.kt`, új, 259 sor; `QuickChatActivity.kt`): a Quick Chat tetején a **–** gomb összecsukja az ablakot, és egy kis kerek TreeAI-logó jelenik meg a képernyő fölött (`TYPE_APPLICATION_OVERLAY`, előtér-szolgáltatás `specialUse` altípussal). A kör húzható, kattintásra visszanyílik a Quick Chat (ugyanazzal a beszélgetéssel). A Beállítások → **Quick Chat buborék** kártyán: be/ki, méret (40–84 px), átlátszóság (30–100%), **Alaphelyzet** (56 px, 92%), **Engedély** (a „Más alkalmazások fölötti megjelenítés” beállítást nyitja meg); engedély nélkül a bekapcsolás magyar üzenetet ad. Az app újraindulásakor (`onResume`, `TreeApp`) a kör visszaáll, ha be volt kapcsolva.
- **Telefonos képernyő-vezérlő AI-eszközök** (`agent/ToolsScreen.kt`, új, 189 sor; a `TreeAiAccessibilityService`-re építve, a `Tools.definitions()` / `Tools.execute` else-ágába bekötve): `phone_screen_status`, `phone_screen_text` (a látható szövegek), `phone_screen_tap`, `phone_screen_long_press`, `phone_screen_swipe`, `phone_screen_click_text`, `phone_screen_type`, `phone_screen_key`, `phone_screen_open_app`, `phone_screen_screenshot` (API 30+, a képernyőkép a munkaterületre kerül csatolmányként). Ha a Kisegítő szolgáltatás nincs engedélyezve, az eszközök magyar üzenetet adnak; a Beállítások → Engedélyek kártyán látszik az állapot („Kisegítő szolgáltatás: bekapcsolva / kikapcsolva”), és a **Beállítások megnyitása** gomb az Android Kisegítő lehetőségek oldalára visz.
- **Keresőtalálat kártya** (`core/Cards.kt`, `ui/ChatCards.kt`, `agent/Tools.kt`): a `web_search` találatai `SearchCard` kártyán jelennek meg a chatben (favicon, cím, URL, kivonat, „Megnyitás” gomb; legfeljebb 8 találat).
- **Link-választó** (`ui/LinkChooser.kt`, új, 108 sor): a chat, a Quick Chat és az asszisztens linkjeinél felugró választó: **Beépített böngészőben** / **Külső böngészőben** / **Mindig így** (a `linkOpen` beállítás szerint; ha már ki van választva, nem kérdez).
- **Teljes képernyős panelek**: a panelek teljes képernyőn nyílnak, az X-szel kilépve az állapotuk (megnyitott fájl, böngésző URL-je, panel-argumentum) megmarad, visszalépve ugyanazt kapod.
- **Tesztek**: 4 új JVM tesztfájl – `BrowserDataTest` (URL-normalizálás, keresőmotorok, `treeai://` oldalak, dátum szerinti csoportosítás, CSV, jelszó-CSV Chrome/Edge/Bitwarden, export-escape), `SearchCardTest` (kártya roundtrip, 8 találat limit, hibás JSON), `CloudBrowserTest` (szoba-azonosító és kulcs egyezése a jegyzet-szinkronnal, `ENC_VERSION=2`, `decodeRemote` a `RelayCrypto.seal`-lel és rossz kóddal bukik), `AccountRulesTest` (`signInWithIdpBody`, `parseSession`, `usable`/`label`, hibaüzenetek); összesen **47 tesztfájl, 362 JVM teszt**, mind zöld; `assembleDebug` zöld.
- **Amit a Sandboxon nem próbálható**: a valódi Google-bejelentkezés (Credential Manager, Google-fiók, Play Szolgáltatás – valódi fiókkal még nem próbált; a Firebase-csere és a kérés/parse logika JVM tesztben ellenőrzött), a lebegő kör valódi overlay ablakként készüléken, a valódi Kisegítő szolgáltatás engedély és a `phone_screen_*` eszközök valódi képernyőn, a valódi Firestore böngésző-szinkron a `treeai-app` projekttel, a valódi WebView-letöltés és a valódi Google-fiók tokenje. **A koordinátornak**: a Google Cloud konzolban a treeai-app projektnél az Android OAuth klienshez fel kell venni a `hu.treeai.android` csomagnevet és a kiadási kulcs SHA-1 ujjlenyomatát, különben a Credential Manager `DEVELOPER_ERROR`-t ad (a webes kliens azonosítója már be van építve: `GOOGLE_ACCOUNT_CLIENT_ID`).

### 1.0.17 – 2026. december 31.
- **iOS – ingyenes utak kártya a TreeApps panelen** (`ui/AppsPanel.kt`, `apps/IosFree.kt`; a laptopos 0.4.8 párja): a TreeApps panelen az „Új létrehozás” kártya alatt megjelenik a **🍎 iOS – ingyenes utak** kártya. Elmagyarázza, hogy az iPhone-os app fordítása a laptop TreeAI-jának TreeApps stúdiójában történik (iOS – ingyenes utak panel: böngészős Expo-belépés, felhőbeli build állapotának követése, a kész .ipa letöltése a projekt mappájába, xtool-os telepítés ingyenes Apple ID-val, 7 naponta újraírva), és felsorolja a négy ingyenes utat, mindegyikhez koppintható sorral és gombbal (a böngésző nyílik meg):
  - **Expo regisztráció** – https://expo.dev/signup (ingyenes Expo fiók e-maillel vagy GitHubbal, kártya és telefonszám nélkül; havi 15 iOS + 15 Android build ingyen),
  - **xtool** – https://xtool.sh (nyílt forráskódú, Mac nélkül: ingyenes Apple ID-val telepít a saját iPhone-ra, a telepítés 7 napig érvényes),
  - **Codemagic** – https://codemagic.io/signup (GitHub fiókkal, kártya nélkül, havi 250 ingyenes macOS M2 perc),
  - **GitHub Actions útmutató** – https://docs.github.com/actions (nyilvános repónál ingyenes macOS runner, aláírás nélküli .ipa, az aláírás helyben ingyenes Apple ID-val).
- **Ami fizetős – csak jelzés**: a kártya alján ott a magyarázat, hogy az Apple Developer Program (99 USD/év) kell a TestFlighthez, az App Store-hoz és a 7 napnál hosszabb telepítéshez; a TreeAI soha nem kér bankkártyaadatot és nem indít fizetős regisztrációt (az „Apple Developer Program” gomb csak a hivatalos oldalt nyitja meg).
- A kártya szövegei és linkjei egy helyen (`apps/IosFree.kt`) vannak, a JVM teszt (`IosFreeTest.kt`) ellenőrzi a négy utat, a linkeket, a magyar magyarázatokat és a fizetős rész „csak jelzés” voltát. A JVM tesztek 344-en (44 fájl), mind zöldek; `assembleDebug` zöld.

### 1.0.16 – 2026. december 31.
- **Terv, aztán végrehajtás** (`agent/Engine.kt`, `agent/Prompt.kt`, `ui/Home.kt`, `model/Models.kt`; a laptopos 0.4.7 párja): nagyobb kérésnél a TreeBit/TreeByte előbb **tervkártyát** mutat a chatben (cím, számozott lépések, lépésenként az eszközök cimkéi). A függőben lévő tervnél három gomb: **Terv jóváhagyása** (`Engine.decidePlan`), **Átírás** (megjegyzést írhatsz, pl. „a 2. lépés legyen más” – `Engine.revisePlan` készíti az új tervet), **Elutasítom**. Jóváhagyás után a kártyán felül a „X / Y lépés” jelvény és egy folyamatsáv, a lépések a munka közben pipát kapnak (✓ zöld körben, az aktuális lépésnél szám), a végén „Kész” jelvény. A terv a modelltől JSON-ban jön: `{"title","steps":[{"text","tools"}]}`.
- **„Ne kérdezz, csak csináld”** (`Settings.justDo`): a beírómező alatt új **Csak csináld** chip (beszélgetésenként kapcsolható), a Beállítások → Ügynök viselkedés szakaszban pedig a **Ne kérdezz, csak csináld** kapcsoló. Ilyenkor a tervkártya kimarad, az ügynök azonnal dolgozik; fizetés, bankkártya, titkos adat előtt ilyenkor is engedélyt kér.
- **Hosszú távú memória** (`agent/Memory.kt`, `data/Db.kt`, `ui/PanelsCore.kt`): a Hubon a **🧠 Memória** csempe nyitja a Memória panelt. Két szakasz: **Közös memória** (minden TreeBit és TreeByte látja) és az adott ügynök **saját memóriája**; a bejegyzések szerkeszthetők (ceruza ikon → párbeszéd), törölhetők (kuka), újak adhatók hozzá; az automatikusan kinyert tények „automatikus” címkével jelennek meg. Az **Automatikus memória** (alapból be, a Beállítások → Ügynök viselkedés szakaszban is kapcsolható) a beszélgetésből kiemeli a tartós tényeket (név, lakóhely, kedvenc, e-mail, „jegyezd meg…” – `Memory.extractFacts`), és a chatben egy rövid sor szól róla. A bejegyzés `updatedAt` / `rev` / `deleted` (tombstone) mezőt kapott a szinkronhoz.
- **Memória-szinkron** (`sync/CloudMemory.kt`, új): a Beállítások → Szinkron **Memória szinkronja** kapcsolóval és a Memória panel **Szinkron most** gombjával a memória a közös szinkronkóddal titkosítva (ugyanaz a kulcslevezetés és AES-256-GCM, mint a jegyzeteknél) a `treeaiNotes/<szinkronkód-szoba>/memory` Firestore-gyűjteménybe kerül; a frissebb módosítás nyer, a törlés tombstone-nal megy át, a szinkron gomb a jegyzetekkel, chattekkel, beállításokkal és dokumentumokkal együtt viszi. Az utolsó szinkron ideje és a hibaüzenet a szinkron kártyán látszik.
- **Byte-csapat – közös tábla** (`agent/Team.kt`, `ui/TeamPanel.kt`, `agent/ToolsTeam.kt`, új): a Hubon új **🤝 Csapat** csempe. Felül a tábla állása („X nyitott · Y folyamatban · Z kész · W hiba”), **Futtasd mind** (`Team.runBoard`) és **Kész törlése**; a kártyákon cím, kiosztott TreeByte, állapotcímke (Nyitott / Folyamatban / Kész / Hiba), részletek, eredmény, hibaüzenet, és a **Kiosztás** (TreeByte választó párbeszéd), **Futtatás**, törlés gombok. Új feladat a fejléc + gombjával: cím, részletek, kiosztás (Automatikus vagy egy TreeByte). Az AI is dolgozik a táblán: `team_board`, `team_add_task`, `team_assign`, `team_run`, `team_remove_task`.
- **Ütemezett és feltételes figyelő feladatok** (`schedule/Scheduler.kt`, `ui/PanelsCore.kt`, `model/Models.kt`): az ütemezés-szerkesztőben **Feltétel** választó: *Mindig*, *Ha változott* (csak akkor értesít, ha az eredmény más, mint legutóbb – `ScheduleCondition.hashText`), *Ha tartalmazza* / *Ha nem tartalmazza* + szöveg. A feladat mindig lefut (a meglévő AlarmManager-alapú ütemezővel), az eredmény elmentődik (`lastResult`, `lastRunAt`, `lastHash`, `lastConditionMet`, `lastSkipped`), és **értesítés csak akkor megy, ha a feltétel teljesül** (`Engine.notifyTaskDone`); a kártyán látszik a feltétel leírása („Feltétel: csak ha változott”) és kihagyás esetén a „A legutóbbi futásnál a feltétel nem teljesült – az eredmény elmentve, értesítés nélkül.” sor. Az `add_schedule` eszköz is elfogad `condition` és `conditionText` paramétert.
- **Önellenőrzés és újrapróbálás** (`agent/Verify.kt`, új; `Settings.selfVerify`, `Settings.verifyRetries`): a Beállítások → Ügynök viselkedés **Önellenőrzés és újrapróbálás** kapcsolóval minden eszközlépés után ellenőrzi, hogy az eredmény valóban elkészült-e (a fájl létezik-e, az oldal betöltött-e), és hiba esetén újrapróbálja (a modell a találat végén megjegyzést kap).
- **A telefon mint agent** (`agent/ToolsPhone.kt`, `core/NotifStore.kt`, `agent/ToolsJob.kt`, új): 8 telefon-eszköz – `battery_status`, `device_info`, `read_notifications` (az engedélyezett értesítésfigyelő szolgáltatáson át), `send_sms`, `calendar_update_event`, `calendar_delete_event`, `email_summary`, `email_draft`; háttérfeladatok – `job_start`, `job_list`, `job_status`, `job_cancel`, `job_resume`; makrófelvétel – `macro_record_start`, `macro_record_stop`; projekt- és fájleszközök – `list_projects`, `list_project_files`, `open_project`, `import_file`, `preview_file`, `preview_project`; TreeDocs/TreeSlides tartalom – `tree_docs_list`, `tree_docs_read`, `tree_docs_write`, `tree_slides_list`, `tree_slides_read`, `tree_slides_write`. Az SMS és a naptár írása futásidejű engedélyt kér (`AppHost.requestPermission`), az értesítésfigyelő szolgáltatást a rendszer engedélyező képernyőjén kell bekapcsolni (az eszköz erre emlékeztet).
- **Költségkeret-figyelmeztetés**: a havi keret 80%-ánál és 100%-ánál a chatben is megjelenik egy figyelmeztető kártya a becsült költséggel és a kerettel.
- **Javítás**: a memória-kinyerő e-mail mintája most a „Az e-mail címem: x@y” formát is felismeri (a szóköz miatt korábban kimaradt).
- **Amit a telefon nem tud**: a terv valódi LLM-mel való generálása és átírása, az automatikus memória-kinyerés valódi beszélgetésből, a memória-szinkron a valódi `treeai-app` Firestore ellen (helyi utánzattal és memória-sinkkel tesztelt), valamint az értesítésfigyelő szolgáltatás és az SMS/naptár engedélyek valódi készüléken – ezek a Sandboxon nem próbálhatók. Az ütemezett futás a meglévő AlarmManager-alapú ütemezővel megy (nem WorkManagerrel).
- **Tesztek**: öt új tesztfájl – `MemoryExtractTest` (8), `CloudMemoryTest` (4), `ScheduleConditionTest` (7), `VerifyTest` (6), `TeamTest` (1); összesen **43 tesztfájl, 340 JVM teszt**, mind zöld; `assembleDebug` zöld.
### 1.0.15 – 2026. december 31.
- **TreeApps – app-stúdió a telefonon** (`apps/Apps.kt`, `ui/AppsPanel.kt`, `assets/apps-preview.html`, új; a laptopos 0.4.6 párja): a kezdőképernyő csempéi között a **TreeApps** (📱) nyitja a stúdiót. Bevezető, majd **Új létrehozás** kártya: „Mit építsen?” leírás, név és emoji, **6 sablon** (Szokáskövető, Bevásárlólista, Jegyzet, Edzésnapló, Tanulókártyák, Pomodoro – koppintásra kiválasztja, újabb koppintásra leveszi), **10 ötlet** (koppintásra beírja a promptot, a nevet és az emojit), **Létrehozás a telefonon** (a telefonon azonnal összeáll a működő HTML5 app: számláló, pipálható lista, jegyzet, időzítő képernyők, mentés a telefonra – az előnézet azonnal megnyílik), **Prompt a chatbe** (a kész prompt a beírómezőbe kerül és a panel bezárul, így a laptopos TreeAI-jal natív app is készülhet belőle), **Vágólapra**, **Mezők törlése**. Ha a prompt nem illik egyik sablonra sem, kulcsszó alapján választ (pomodoro/időzítő, bevásárlólista, edzés, tanulókártya, szokás, különben jegyzet).
- **Saját appok a telefonon**: a `phonepub.json` nyilvántartás TreeAppjai (színcsík az app színével, emoji, név, leírás, verzió/piszkozat jelvény, állapotsor, URL) gombokkal: **Megnyitás** (előnézet a beépített WebView-ban), **Közzététel / Újraközzététel**, **Visszavonás**, **Link másolása**, **Megosztás**, **Telepítés** (utasítás a kezdőképernyőre), **Törlés** (megerősítéssel).
- **Közzétett TreeApps** a netről (`Apps.list`, a `treeaiPages` gyűjtemény `kind = app` dokumentumai): kereső (név, leírás, azonosító) 3-nál több találatnál, darabszám („1 app · 1 saját”), kártyák verziójelvénnyel, állapotsorral („v2 · 3 képernyő · 11.7 KB · közzétéve …”), URL-lel és gombokkal: **Megnyitás** (előnézet), **Böngészőben**, **Link másolása**, **Megosztás**, **Telepítés**. A saját appok (a szinkronkódból számolt tulajdonos-azonosító vagy üres tulajdonos) elöl vannak, utána a többiek.
- **TreeApp-kártya a chatben** (`core/Cards.kt` `AppCardData`/`parseApp`, `ui/ChatCards.kt` `AppChatCard`): a `create_app`/`publish_app` után a chatben kártya jelenik meg – színes emoji, név, leírás, „közzétéve”/„piszkozat” jelvény, „N képernyő · vN · Android · Windows · iOS” sor, URL, és gombok: **Megnyitás**, **Link másolása**, **Megosztás**, **TreeApps** (a stúdióhoz ugrik). A kártya a hibás vagy hiányzó mezőket is értelmesen kezeli.
- **11 új AI-eszköz** (`agent/ToolsApps.kt`, új; az eszközök száma 105): `create_app` (app készítése a telefonon: spec a promptból/sablonból, HTML, mentés a `phonepub.json`-ba és a `publish` mappába, kártya), `build_app` (web: azonnal kész; android/windows/ios: őszinte üzenet, hogy a natív build a laptopon készül), `install_app` (link + „Hozzáadás a kezdőképernyőhöz” útmutató platform szerint), `list_apps` (helyi + közzétett), `publish_app`/`unpublish_app` (közzététel és visszavonás a `treeaiPages` gyűjteménybe, a kártya frissül), `publish_page`/`unpublish_page`/`list_pages` (weboldalak), `publish_game`/`unpublish_game` (játékok). Mind a 11 folyamatjelzést is kapott („📱 TreeApp készítése…”, „🎮 Játék közzététele…” stb.).
- **WebPages és Játékok közzététele a telefonról** (`pages/Publish.kt`, `pages/PhonePub.kt`, `ui/PublishUi.kt`, új): a Weboldalak és a Játékok panel alján a **„Közzététel a telefonról”** kártya. HTML-fájl választása a telefonról (ellenőrzés: valóban HTML-e), cím és leírás, játéknál műfaj, 2D/3D, emoji és két szín; **Közzététel** → a HTML UTF-8 szerint 650 000 bájtos darabokban a `treeaiPages/<id>/chunks` alá, utána a leíró dokumentum a `treeaiPages/<id>`-ra (`url = https://treeai-app.web.app/pages/<id>`, `version`, `chunks`, `size`, `sha`, `published`, `publishedAt`, `updatedAt`, `uid`, `owner`, és fajtánként: `kind` page/game/app, játéknál `genre`, `mode`, `emoji`, `accent`, `accent2`, `gameId`, appnál `appId`, `appName`, `screens`). Az azonosító olvasható: `kerti-naplo-a3f9` (a címből ékezet nélküli slug + 4 hex). A darabok a dokumentum ELŐTT íródnak, így félkész oldal nem látszik; újraközzétételnél a verzió eggyel nő, a `publishedAt` megmarad, a már nem kellő régi darabok törlődnek. **Visszavonás** (a darabok törlődnek, `published = false`, a jelölések megmaradnak), **Törlés** (darabok + dokumentum). A „Saját közzétételek a telefonról” lista a közzétett elemeket mutatja: **Megnyitás** (teljes képernyős WebView-előnézet), **Újraközzététel** (ha a HTML-fájl megvan), **Visszavonás**, **Közzététel**, **Link**, **Megosztás**, **Törlés** – a törlés és a visszavonás megerősítő ablakkal. A magyar hibaüzenetek megkülönböztetik a Firestore-szabályok elutasítását, az internetkapcsolat hiányát és a névtelen Firebase-bejelentkezés hibáját.
- **„Csomag” név**: a fájlmegnyitóban a zip/rar/7z típus felirata és az AI folyamatjelzései mostantól „csomag”/„Csomag” szóval jelennek meg („🗜️ Csomag kibontása…”, „Csomag frissítve: …”); a belső típus (`Kind.ARCHIVE`) és minden művelet változatlan.
- **Új kártyák, útvonalak**: a kezdőképernyő új csempéje a TreeApps; az `open_panel` leírása és a panelútvonal (`apps`) is bővült. Az `Apps.previewHtml` a `apps-preview.html` assetet tölti ki (ugyanaz a fájl, mint a laptopon); teszt környezetben, asset nélkül egy beépített minimális sablonra esik vissza.
- **Amit a telefon nem tud**: natív Android APK, Windows .exe és iOS build (Expo/EAS bejelentkezés, xtool, .ipa letöltés) – ezek a laptop TreeAI-jában készülnek, a telefon a „Prompt a chatbe” gombbal küldi át a kérést, és a `build_app` eszköz is ezt mondja meg őszintén. A telefonos TreeApp egy működő HTML5 app, amely a WebView-ban fut és a WebPages alatt közzétehető.
- **Tesztek**: új `AppsTest.kt` (14 teszt: a 6 sablon és a 10 ötlet, a spec normalizálása, kulcsszavas sablonválasztás, a promptból készült spec, a JSON-escape, a valódi asset kitöltése és a beágyazott spec érvényes JSON, az asset nélküli tartalék, `escapeHtml`/`slug`/`hash`, az új azonosító, a `fromDoc`/`visible` sorrend, a `metaLine`/`shareText`/`countLine`/`appCardJson`, a kártya JSON hibás értékekkel, a 11 eszköz definíciója) és `PublishTest.kt` (14 teszt: a darabolás ékezettel és 😀 surrogate párral, `slug`/`newId`/`looksLikeHtml`, `remoteFields`, `publish` darabokkal és dokumentummal, újraközzététel verzióval és régi darabok törlésével, `unpublish`/`remove`, magyar hibaüzenetek, `PhonePub` kódolás/dekódolás/upsert/find/byKind/extra mezők/állapotsor, `publishWith`/`unpublishWith`/`deleteWith` memória-sinkkel). JVM tesztek: **314, 38 fájl, mind zöld**; `assembleDebug` zöld (65 MB hibakereső APK).
- **Ami a Sandboxon nem próbálható**: a valódi írás a `treeai-app` Firestore-ba a telefonról (a kérés- és mezőfelépítés memória-sinkkel tesztelt; a hálózati rész ugyanaz a `FirestoreClient`, mint a jegyzet-szinkronnál), a WebView valódi megjelenítése, a rendszerböngésző és a megosztás, valamint a telefonos app valódi telepítése a kezdőképernyőre. A `treeaiPages` gyűjtemény szabályai már a laptopos 0.4.1 óta engedik a bejelentkezett felhasználónak a saját oldal írását – a telefon ugyanabba a gyűjteménybe ír, ugyanazzal a szinkronkódból számolt tulajdonos-azonosítóval.
### 1.0.14 – 2026. december 31.
- **Hibakeresés, javítás, Android-pótlás és fejlesztés** (a laptopos 0.4.5 párja): nincs új nagy stúdió – a laptopon meglévő funkciók átvitele a telefonra, ahol lehet, és néhány fejlesztés a meglévőkhöz. A TreeApps (app-stúdió) egy körrel későbbre, az 1.0.15-re került.
- **Időjárás-kártya** (`core/Cards.kt`, `ui/ChatCards.kt`): a `get_weather` után a chatben Siri/Gemini stílusú kártya jelenik meg – nagy hőmérséklet, időjárás-emoji és magyar leírás („Derült”, „Könnyű eső”, „Zivatar”…), „érzésre”, pára, szél, csapadék, mai min/max, csapadék-esély, napkelte/napnyugta, 5 napos előrejelzés napnevekkel és 💧%-kal, forrás és frissítési idő. Az adatok az Open-Meteo ingyenes API-jából jönnek (nincs kulcs); ha a telefon nem érte el, a kártya „minta adat” jelzést kap. A kártya a `ChatCard` diszpécseren át rajzolódik, a kosár-kártya változatlanul működik.
- **Diagram-kártyák a chatben** (`make_chart` eszköz, `ChartCard`): vonal, oszlop, kör és terület diagram, több adatsorral, mértékegységgel, címmel, alcímmel és forrással. A kártya tengelyfeliratokkal, jelmagyarázattal, kör diagramnál százalékos listával jelenik meg; a tengelyfeliratok a tartományhoz igazodnak (szűk árfolyamtartományban tizedeseket is mutat, pl. 365,60). Az adatokat a `make_chart` a `series`/`labels`/`values` alakban fogadja, a `"series":[3,7]` egyszerű számsort is érti.
- **Árfolyamok táblázattal és diagrammal** (`fx_rates`): az Európai Központi Bank árfolyamait (frankfurter.dev, ingyenes, kulcs nélkül) kéri le, Markdown-táblázatot ad, és a kiválasztott időszak (alapértelmezés 30 nap, 1–365) árfolyam-idősorát diagram-kártyaként is megjeleníti; ha ez nem érhető el, a korábbi open.er-api.com szolgáltatásra vált (kártya nélkül).
- **Archívum-eszközök a telefonon is** (`agent/ToolsArchive.kt`, új): `list_archive` (tartalom mappákkal, méretekkel), `extract_archive` (kibontás a munkaterületre; egy kijelölt fájl vagy mappa is), `edit_in_archive` (szöveges fájl tartalmának cseréje az archívumban), `add_to_archive`, `delete_from_archive`. A **zip** helyben frissül (visszavonható, `undo_last`), a **rar/7z** módosítása ZIP-ként készül el, mert ezekbe a telefonon nem lehet visszaírni – ezt a válasz jelzi. A megnyitott archívumot a `path` elhagyásával is eléri.
- **Eszközpótlás ugyanazokkal a nevekkel, mint a laptopon** (`agent/ToolsAlias.kt`, új): `note_create`, `note_search`, `kb_search` (Fájltudás-keresés), `memory_add`, `memory_update`, `editor_list`, `editor_read`, `editor_write`, `editor_edit` (célzott keresés-csere, visszavonható), `editor_save`, `web_fetch`, `weather_forecast`, `shop_checkout`, `delegate_task` – így a laptopon megszokott kérések a telefonon is működnek.
- **Folyamatjelzések**: a diagram és az archívum-eszközök is kiírják a chatbe, épp mit tesz a TreeBit/TreeByte („📊 Diagram készítése…”, „🗜️ Archívum kibontása…” stb.).
- **Tesztek**: új `CardsTest.kt` (15 teszt: diagram- és időjárás-adatok értelmezése, a kártya JSON-je, tengelyszámítás és felirat-formázás – 366, 365,6, 365,60, 0,00251 –, pénznemnevek és zászlók, árfolyam-idősor és táblázat). JVM tesztek: 286, 36 fájl, `assembleDebug` zöld.
- **Amit szándékosan nem vittünk át**: Windows-specifikus dolgok (tálca, egér-injektálás, beállításjegyzék, helyi Node/Python shell, fájltársítások, böngésző-kiterjesztés, Google-fiók bejelentkezés, WebDAV, MCP-szerver mód), a stúdiók (TreeDocs/TreeSlides/Játékok/TreeD/WebPages) szerkesztése és közzététele a telefonon (a telefon listázza és megnyitja őket), valamint a hangátírás (`media_transcribe`).
### 1.0.13 – 2026. december 31.
- **TreeD panel (3D stúdió a telefonon)** (`treed/Treed.kt`, `ui/TreedPanel.kt`): a laptopos 0.4.4 TreeD párja. A Kezdőképernyő csempéi között új „🧊 TreeD” csempe („Közzétett 3D modellek, 3D néző”), a bal felső menüből is nyílik. A panel a `treeaiPages` gyűjtemény közzétett 3D modelljeit (`kind: treed`) kártyákon listázza: borító (a modell színvilágából számolt színátmenet és nagy emoji), cím, típusjelvény („3D Web – interaktív oldal”, „3D Modell – forgatható tárgy”, „3D Nyomtatás – STL / 3MF”), a verzió és a „▶ 3D néző” jelvény, a leírás, a nyilvános cím és az állapotsor (méret, háromszögszám, közzététel ideje).
- **Saját modellek előre**: ha a telefon szinkronkódja be van állítva, a saját modellek (a kártya `owner` mezője = a szinkronkódból számolt azonosító) a lista elejére kerülnek, utána a legújabbak; a weboldalak (`kind` nélküli), a játékok és a piszkozatok nem keverednek a 3D modellek közé, és a WebPages / Játékok panel sem mutatja a 3D modelleket (`Treed.visible` / `Pages` szűrés).
- **Kereső és számláló**: a lista fölötti mező a címben, a típusban és a leírásban keres, kis- és nagybetűtől függetlenül; a számláló sora összegzi a könyvtárat („3 modell · 1 saját · 1 nyomtatható”).
- **3D néző WebView-ban**: a „▶ 3D néző” gombra teljes képernyős WebView indul a modell nyilvános címével (`treeai-app.web.app/pages/<id>`), JavaScript, DOM-tárhely és WebGL engedélyezve, érintéssel forgatható és nagyítható; a fejlécben a cím, a bezárás és a „↻ Újraindítás”, betöltési folyamatsáv, majd a forgatható néző (Forgás / Drót / Közép / PNG / Videó gombokkal, ha a közzétett néző tartalmazza). Hálózati hiba, HTTP-hiba és WebView-összeomlás (pl. WebGL hiánya vagy kevés memória) esetén érthető magyar üzenet, „Újrapróbálom” és „Böngészőben” gombbal, nem összeomlás.
- **Megosztás és link**: a kártyán a „Megosztás” a modell címét, típusát, leírását és linkjét a rendszer megosztólapjára teszi, a „Link másolása” a vágólapra, a „Böngészőben” a rendszer böngészőjében nyitja meg.
- **Új létrehozás és ötletek**: a panel tetején „Új létrehozás” kártya „Mit készítsen?” mezővel, **Prompt a chatbe** (a kész utasítás a nyitott chat beírómezőjébe kerül: „Készíts egy 3D modellt a TreeD stúdióval: …”, a típus megjelölésével, és a panel bezárul), **Vágólapra** gombbal, típusválasztó chipekkel (Automatikus, 3D Web, 3D modell, 3D nyomtatás) és 8 koppintható ötlettel (Kerámia váza, Kulcstartó névvel, Kávésbögre, Felhőkarcoló, DNS hélix, Naprendszer 3D Web, Fogaskerék nyomtatható, Kocka-kattintó 3D Web).
- **Tesztek**: `TreedTest.kt` (9 teszt: a közzétett 3D modell teljes mezői, mindhárom típus és az alapértékek, a weboldalak/játékok/piszkozatok kiszűrése, a saját-előre rendezés, a WebPages/Játékok/TreeD listák szétválasztása, a kereső a címben-típusban-leírásban, a számláló sora, a háromezres tagolás, a hex színek értelmezése). JVM tesztek: 272, 35 fájl, `assembleDebug` zöld.
- **Amit a telefon nem tud (szándékosan)**: a 3D modell készítése, AI-s módosítása és közzététele a laptopon történik (vagy távoli elérésen át a laptopon); a telefon a kész, közzétett modelleket listázza, forgatja és megosztja. A 3D néző WebGL-t igényel, ezt a telefon WebView-ja adja, ha a GPU támogatja.
### 1.0.12 – 2026. december 31.
- **Játékok panel (játékstúdió a telefonon)** (`games/Games.kt`, `ui/GamesPanel.kt`): a laptopos 0.4.3 Játékok párja. A Kezdőképernyő csempéi között új „🎮 Játékok” csempe („Közzétett játékok, játék WebView-ban”), a bal felső menüből is nyílik. A panel a `treeaiPages` gyűjtemény közzétett játékait (`kind: game`) kártyákon listázza: borító (a játék színvilágából számolt színátmenet és nagy emoji), cím, verzió, 2D/3D jelvény („2D · HTML5” / „3D · Three.js”), műfaj, leírás, nyilvános cím és állapotsor.
- **Saját játékok előre**: ha a telefon szinkronkódja be van állítva, a saját játékok (a kártya `owner` mezője = a szinkronkódból számolt azonosító) a lista elejére kerülnek, utána a legújabbak; a weboldalak (`kind` nélküli) és a piszkozatok nem keverednek a játékok közé, és a WebPages panel sem mutatja a játékokat (`Games.visible` / `Pages` szűrés).
- **Kereső**: a lista fölötti mező a címben, a műfajban és a leírásban keres, kis- és nagybetűtől függetlenül; a számláló sora összegzi a könyvtárat („3 játék · 1 saját · 1 3D”).
- **Játék WebView-ban**: a „Játék” gombra teljes képernyős WebView indul a játék nyilvános címével (`treeai-app.web.app/pages/<id>`), JavaScript, DOM-tárhely és WebAudio engedélyezve, érintésre és egérre is; betöltési folyamatsáv, majd a játék. A vissza gomb kilép; hálózati hiba, HTTP-hiba és WebView-összeomlás (pl. WebGL hiánya vagy kevés memória) esetén érthető magyar üzenet és „Újrapróbálom” gomb jelenik meg, nem összeomlás.
- **Megosztás**: a kártyán lévő gombbal a játék címe és linkje a rendszer megosztólapjára kerül.
- **Új létrehozás és ötletek**: a panel tetején „Új létrehozás” kártya „Mit építsen?” mezővel, **Prompt a chatbe** (a kész utasítás a nyitott chat beírómezőjébe kerül: „Készíts egy játékot a Játékok stúdióval: …”), **Vágólapra** gombbal, és 8 koppintható ötlettel (Űrlövők, Ugráló kaland, Neon kígyó, Végtelen futós, Kristályvadász 3D, Neon golyó, Űrpakli, Buborék pukkasztó).
- **Tesztek**: `GamesTest.kt` (8 teszt: a közzétett játék teljes mezői, a 3D jelvény és az alapértékek, a weboldalak és piszkozatok kiszűrése, a saját-játékok sorrendje, a WebPages/Játékok lista szétválasztása, a kereső, a számláló sora, a hex színek értelmezése). JVM tesztek: 263, 34 fájl, `assembleDebug` zöld.
- **Amit a telefon nem tud (szándékosan)**: a játék készítése, AI-s módosítása és közzététele a laptopon történik (vagy távoli elérésen át a laptopon); a telefon a kész, közzétett játékokat listázza és játssza. A 3D játékok WebGL-t igényelnek, ezt a telefon WebView-ja adja, ha a GPU támogatja.
### 1.0.11 – 2026. december 31.
- **TreeDocs és TreeSlides a telefonon** (`studio/StudioDocs.kt`, `sync/CloudDocs.kt`, `ui/DocsPanel.kt`): a Kezdőképernyő csempéi között két új elem – **📄 TreeDocs** („Dokumentumok, WYSIWYG”) és **📊 TreeSlides** („Diasorok, lejátszás”) –, a bal felső menüből nyílnak. Mindkettő ugyanazt a natív formátumot olvassa és írja, mint a laptop: zip, benne `document.json` (TreeDocs) vagy `presentation.json` (TreeSlides), valamint az `assets/` mappában a beágyazott képek; a HTML-ben a képekre `asset:<név>` hivatkozás mutat, betöltéskor data URI lesz belőle. A fájlok a telefon saját tárában vannak: `studios/docs/<id>/<id>.treedocs`, `studios/slides/<id>/<id>.treeslides`.
- **TreeDocs**: új dokumentum létrehozása üresen vagy kész ötletből (Használati útmutató, Hivatalos levél, Mese gyereknek, Kutatási vázlat stb.), a lista kártyáin cím, módosítás ideje, méret, szövegrészlet; **Megnyitás** után a dokumentum WebView-ban, a témájával jelenik meg. **Szerkesztés**: a formázott oldalba közvetlenül írhatsz (WYSIWYG), a gombsorral félkövér, dőlt, aláhúzás, címsor 1–3, bekezdés, felsorolás, számozott lista, idézet, kód, táblázat, oldaltörés és visszavonás; **Mentés** (a mentés után „Mentve” jelzés), átnevezés, törlés megerősítéssel. **Nyomtatás / PDF** a rendszer nyomtatójával (innen PDF-be is menthető), **Megosztás** .treedocs fájlként (a rendszer megosztólapján), **Importálás** fájlból.
- **TreeSlides**: új diasor kész témából (Iskolai előadás, Cégbemutató, Edzésterv, Utazási terv, Köszöntő, Termékbevezető, Kutatási eredmények), a diákon előre-hátra lapozás „i / n” számlálóval és bélyegkép-sávval, **Lejátszás** teljes képernyős nézetben. Dia szerkesztése: cím, alcím, felsorolás (soronként egy pont), előadói jegyzet, valamint dia hozzáadása, törlése, fel-le mozgatása. A diák a laptopos témákkal és elrendezésekkel rajzolódnak ki: cím, felsorolás, kép a beágyazott képből, diagram saját Canvas-rajzolással (oszlop, vonal, kör), idézet, kód, táblázat, két oszlop. **Nyomtatás / PDF**, **Megosztás** .treeslides fájlként, **Importálás**.
- **Szinkron a laptoppal** (`sync/CloudDocs.kt`): a dokumentumok és diasorok a jegyzeteknél megszokott titkosított úton utaznak – a szinkronkódból számolt szobában (`treeaiNotes/{syncId}/docs`), AES-256-GCM borítékkal (PBKDF2 210 000 iteráció, ugyanaz a formátum, mint a laptop `docs-sync.js`-ében: `{kind, title, updatedAt, zip}`). A frissebb módosítás nyer, a törlés jelölővel megy át, egyezésnél a laptopé a nyerő. A 780 000 karakternél nagyobb (képes) boríték darabokra bontva megy fel – a fő dokumentum csak a boríték (`chunked: true`, `chunks`, `size`), a darabok a `treeaiNotes/{syncId}/docchunks/{id}~c<i>` dokumentumokban (egyenként legfeljebb 700 000 karakter, legfeljebb 14 darab); a visszatöltés a darabokat összefűzi, a felesleges darabok frissítéskor/törléskor törlődnek, és a szinkronhatárnál (~7 MB-os csomag) nagyobb elem kihagyva (ugyanaz a formátum, mint a laptopon). A **Szinkron a laptoppal** / **Szinkron most** gomb a panelen, és a Beállítások **Minden szinkronizálása** gombja is szinkronizálja (az eredmény ott is látszik: „dokumentum: x fel, y le, z törölve”). A kulcslevezetés gyorsítótárazva van (`CloudNotes.key`), így a szinkron nem lassítja a felületet.
- **Prompt a chatbe**: mindkét panel tetején van egy „Miről szóljon a dokumentum / diasor?” mező, és egy gomb, ami a kész utasítást („Készíts egy dokumentumot a TreeDocs stúdióval: …”) a nyitott chat beírómezőjébe teszi.
- **Tesztek**: `DocsTest.kt` (12 teszt: zip-körutazás, data URI-k csomagolása és visszafejtése, MIME-típusok, dokumentum létrehozása-mentése-betöltése-listázása, dia szerkesztése – szöveg, hozzáadás, mozgatás, törlés, átnevezés –, importálás és távoli példány alkalmazása, a boríték titkosítása és rossz kóddal nem nyílik, a szinkron döntési szabályai); JVM tesztek: 254, 32 fájl, `assembleDebug` zöld.
- **Amit a telefon nem tud (szándékosan)**: a diasor szerkesztése a telefonon a szövegmezőkre korlátozódik (téma-, elrendezés- és képszerkesztés, AI-segéd és a .docx/.pptx export a laptopon van); a dokumentum és a diasor megnyitása, szerkesztése, nyomtatása és megosztása viszont telefonon is működik.
### 1.0.10 – 2026. december 31.
- **Weboldalak panel (WebPages)** (`pages/Pages.kt`, `ui/PagesPanel.kt`): a laptopos 0.4.1 WebPages párja a telefonon. A Kezdőképernyő csempéi között új „Weboldalak” csempe („Közzétett oldalak, előnézet”) nyitja meg a panelt. A panel a `treeaiPages` Firestore-gyűjteményből olvassa a **közzétett** oldalakat (a piszkozatok és a visszavont oldalak nem látszanak), és kártyánként mutatja a címet, a verziót (`v3`), a leírást, a nyilvános címet (`treeai-app.web.app/pages/<id>`), valamint az állapotsort („v3 · 148.0 KB · közzétéve …”).
- **Saját oldalak előre**: ha a telefon szinkronkódja be van állítva, a saját oldalak (a kártya `owner` mezője = a szinkronkódból számolt `sha256("treeai-pages|" + kód)` első 24 hex karaktere) a lista elejére kerülnek; a mások által közzétett oldalak is látszanak, „közzétett” jelvénnyel. Szinkronkód nélkül minden közzétett oldal látszik, mind sajátként. A kártyán: **Megnyitás** (a rendszer böngészőjében), **Előnézet** (beépített WebView a `treeai-app.web.app/pages/<id>` címmel, JavaScript és DOM-tároló engedélyezve, nagyítással), **Link másolása** (vágólap) és **Megosztás** (Android megosztó lap, a címmel és egy rövid leírással). A panel fejlécében **Frissítés** gomb; betöltés közben „Oldalak betöltése…”, hibánál magyar hibaüzenet „Ellenőrizd az internetkapcsolatot, majd koppints a Frissítés gombra.” szöveggel, üres listánál „Még nincs közzétett oldal” magyarázat.
- **Új létrehozás és ötletek a Weboldalak panelen** (a közös elv szerint): a panel tetején „Új létrehozás” kártya van „Mit építsen?” mezővel, **Prompt a chatbe** és **Vágólapra** gombbal, valamint 6 koppintható ötlettel (Kertinapló, Névjegykártya, Esküvői meghívó, Receptgyűjtemény, Portfólió, Szülinapi meghívó – a koppintás a mezőbe teszi a leírást). A **Prompt a chatbe** a beírómezőbe teszi a kész utasítást („Készíts egy weboldalt a WebPages stúdióval: … a laptopos TreeAI építse meg … és tegye közzé a treeai-app.web.app/pages/ címen”), és a panel bezárul; a szinkronizált beszélgetés a laptopra is átmegy, ahol a TreeAI meg tudja építeni és közzétenni az oldalt. A kártya szövege őszintén kiírja, hogy a telefon AI-ja nem tud oldalt építeni és közzétenni – ehhez a laptop kell.
- **Amit a telefon nem tud (szándékosan)**: az oldalak **készítése és szerkesztése a laptopon** történik (a munkamappa a gépen van, az AI a laptopon építi és közzéteszi); a telefon a közzétett oldalakat listázza, megnyitja, előnézetben mutatja és megosztja, valamint a promptot a chatbe teszi. A törlés, a visszavonás és az újraközzététel is laptopos művelet (a Távoli elérésen át a telefonról is elindítható).
- **Csoportos chat a telefonon** (`sync/GroupRooms.kt`, `sync/GroupHub.kt`, `agent/GroupAi.kt`, `ui/GroupUi.kt`, `ui/Home.kt`, `TreeApp.kt`): ugyanaz a titkosított protokoll, mint a laptopon (`treeaiGroups` gyűjtemény, a meghívókódból PBKDF2-vel származtatott kulccsal AES-256-GCM-mel titkosítva), így a laptopos és az androidos tagok ugyanabban a csoportban beszélgetnek. A Kezdőképernyő csempéi között új „Csoportok” csempe („Titkosított csoportos chat”), és az Előzmények fejlécében is van csoport ikon. A Csoportok panelen **Új csoport** (csoportnév + a te neved → azonnal kész a meghívókód, ami a chatben és a csoport adatainál másolható és a rendszer megosztó lapjával megosztható) és **Csatlakozás kóddal** (a kötőjel és a kis-/nagybetű nem számít, a mező kiírja a „8 / 10 karakter” állapotot) van; a lista kártyánként mutatja a csoport nevét, a tagok számát, a meghívókódot, az utolsó üzenet előnézetét és a „Csoport” / „Kilépve” / „Eltávolítva” jelvényt.
- **A csoport a beszélgetések között**: a csoportos beszélgetés a meglévő chat felületen nyílik (a chat fejlécében „Csoport” jelvény és csoport ikon). A csoport ikonra koppintva: meghívókód (másolás, megosztás), tagok listája (tulajdonos jelöléssel, „(te)” a saját névnél), **Frissítés most**, a tulajdonosnak **Új meghívókód** (új kód, új kulcs, a legutóbbi 150 üzenet átkerül, a régi kód érvénytelenné válik, a többi tag appja automatikusan átáll) és a tagok mellett **Tag eltávolítása** (csak a tulajdonosnak, megerősítő kérdéssel), valamint **Kilépés a csoportból**. Kilépés vagy eltávolítás után a beszélgetés helyben megmarad jelöléssel, de nem lehet írni.
- **Üzenetek és AI**: a saját üzenet jobbra, másoké balra, a küldő nevével jelenik meg (a küldő neve a fejlécben és az exportban is látszik); az üzenetek 3 másodpercenként szinkronizálódnak, ha a csoport nyitva van, egyébként 20-onként (a `TreeApp` háttérfigyelője), új üzenetről a szokásos értesítés szól, ha az értesítések be vannak kapcsolva. Az AI (a csoport beszélgetésének ügynöke, Bit vagy Byte) akkor válaszol, ha az üzenet megszólítja: `@Bit`, `@Byte`, `@ai` vagy `/ai` (ugyanaz a szabály, mint a laptopon) – a válasz a csoportba kerül („ai” típusú üzenet), a kiválasztott modell és az ügynök rendszerpromptja szerint, a beszélgetés utolsó 40 üzenetével. Üzenetkeresés (a nagyító gomb a chat fejlécében) és kép/PDF export a csoportos beszélgetésen is működik, a küldő nevével.
- **Tesztek**: új `PagesTest.kt` (5 teszt: a tulajdonos-azonosító a szinkronkód sha256-jának első 24 hex karaktere és a `treeai-pages|` előtag, csak a közzétett oldal látszik, hiányzó cím → az azonosító, az állapotsor olvasható alakja, saját oldalak elöl a szinkronkóddal és a többiek „nem saját” jelölése, más tulajdonos oldala is látszik, de nem sajátként) és `GroupRoomsTest.kt` (8 teszt, memóriabeli Firestore-ral: létrehozás és a titkosított szoba felmenése, rossz kóddal csatlakozás hibája, két „eszköz” üzenetváltása és szinkronja duplázódás nélkül, üres üzenet és AI-válasz, eltávolítás / kilépés / jogosultságok, kódváltás és a tagok automatikus átállása, hálózati hiba kezelése, AI-megszólítás szabályai); a JVM tesztek (243 teszt, 32 fájl) és az `assembleDebug` zöldek.
- **Amit a csoportos chat a telefonon nem tud**: az AI-válasz a csoportban egyszerű LLM-válasz, eszközök (böngésző, fájlok, távoli elérés) nélkül – a laptopon a csoportos AI ugyanígy válaszol; a csoportos beszélgetés nem bontható ágra és nem generálható újra egy üzenete (a kép/PDF export és a keresés viszont igen).
- **Ami a Sandboxon nem próbálható**: a valódi `treeai-app` Firestore olvasása a telefonról (a modell és a rendezés JVM teszttel ellenőrzött, a hálózati rész a `FirestoreClient`-en megy, ami a laptoppal azonos REST-klienst használ), a WebView valódi megjelenítése és a rendszerböngésző megnyitása, valamint a két valódi telefon/laptop közötti csoportos chat – ezek igazi eszközön derülnek ki; a csoportos logika (létrehozás, csatlakozás, üzenetváltás, kódváltás, eltávolítás, kilépés) JVM teszttel fedett.

### 1.0.9 – 2026. december 31.
- **Keresés a beszélgetés üzenetei között** (`core/ChatSearch.kt`, `ui/Home.kt`): a chat fejlécében a nagyító gomb (vagy a chat megnyitása után a keresősáv) kifejezésre keres a megnyitott beszélgetés üzeneteiben. Az ékezetet és a kis-/nagybetűt nem különbözteti meg („idojaras” megtalálja az „időjárás”-t), csoportos beszélgetésnél a küldő nevére is keres (pl. „Meteorológus Byte”). A terv-, rendszer- és info-üzenetek nem találatok. A sávban ott a találat-számláló („2 / 5”, nincs találatnál piros „0 / 0”), az előző/következő nyilak és a bezárás; a találatra a lista odagördül, az üzenet pedig halvány akcentus-kerettel kiemelve látszik. Gépelés közben rövid késleltetéssel frissül.
- **Beszélgetés mentése PDF-be** (`export/ChatPdfLayout.kt`, `export/ChatPdf.kt`): a chat fejlécében a PDF gomb A4-es PDF-et készít a beszélgetésből – címsor (a beszélgetés címe, az ügynök neve, dátum), üzenetenként a küldő neve („Te” / az ügynök neve) és a szöveg, minden oldal alján „TreeAI · dátum · oldalszám / összes oldal”. A szöveg a szavak megtartásával tördelődik, egy üzenet nem szakad ketté, ha a következő üzenethatárig elfér; nagyon hosszú üzenet a lap szélén vágódik. Legfeljebb 60 oldal (ha a végére nem fér minden, az utolsó oldal jelzi). Mentés az Android saját `PdfDocument` osztályával történik (nincs külső függőség): Android 10-től a **Letöltések/TreeAI** mappába (`MediaStore`), régebbi Androidon az app Dokumentumok mappájába, utána magyar visszajelzés („PDF mentve: Letöltések/TreeAI/…”). A PDF szöveges (kereshető, kijelölhető), képeket nem tartalmaz; a beszélgetés képként továbbra is menthető (PNG) a mellette lévő gombbal.
- **Keresés és PDF minden beszélgetésre**: a telefonon nincs külön csoportos chat felület (a csoportos chat protokollja és szinkronja megvan, de a felület laptopon van) – a keresés és a PDF export ezért minden beszélgetésen működik, és ha egy beszélgetés csoportos (több küldő nevével), a kereső a küldők nevére is talál.
- **Tesztek**: új `ChatPdfLayoutTest.kt` (5 teszt: oldalkapacitás, szövegtördelés szavak szerint és hosszú szó darabolása, üzenetek sorokká alakítása, lapozás üzenethatárnál / hosszú üzenet / lapkorlát, lábléc) és `ChatSearchTest.kt` (6 teszt: ékezet- és kisbetű-független keresés, küldőnév csoportos chatben, kizárt üzenettípusok, részlet, körbeforduló léptetés); a JVM tesztek (230 teszt, 30 fájl) és az `assembleDebug` zöldek.
- **Ami nem készült el (1.0.9)**: csoportos chat felület a telefonon (a laptopon van; a keresés/export ettől függetlenül működik); a böngésző-kiterjesztés és az MCP-szerver mód laptopos funkció (a telefon a laptop Távoli elérésén át éri el); a PDF-be nem kerülnek be a képek és a mellékletek képei (csak a szöveg és a küldő neve).

### 1.0.8 – 2026. december 30.
- **Fájlok panel: igazi mappafa és több projekt** (`fileio/FileProjects.kt`, `ui/PanelsFiles.kt`): a munkaterület mellett a telefonról a mappaválasztóval (Storage Access Framework) hozzáadott mappák is projektként jelennek meg („＋ Projekt”), tartós olvasási/írási engedéllyel, újraindítás után is. A projektsávon válthatsz a munkaterület és a hozzáadott mappák között (a kiválasztott projekt eltávolítható). A fa összecsukható mappákat mutat (ikon, méret), a kereső a fájlnevekben keres, a fájlra koppintva típus szerint nyílik (szöveg → szerkesztő, kép → képnézet, PDF → PDF nézet, táblázat, archívum stb.).
- **Beépített WebView előnézet** (`fileio/Preview.kt`, `ui/FilePreview.kt`): HTML (az eredeti oldal, a relatív css/js/kép a fájl mappájából töltődik), Markdown (saját alakító: címsorok, kóddobozok, táblázatok, listák, idézetek, linkek, képek, félkövér/dőlt/áthúzott, olvasható tipográfiával) és SVG. A fájlmegnyitóban és a szerkesztőben is elérhető, gépelés közben rövid késleltetéssel élőben frissül, mentés nélkül.
- **Kép átgenerálása AI-val** (`regenerate_image` eszköz, `agent/ToolsExtra.kt`): egy meglévő kép és az utasítás alapján új képet készít a beállított képmodellel (a képet referenciaként is átadja, ha a szolgáltató támogatja); a Festő panelen is van rá gomb.
- **Közbeszólás (steering)**: ha az AI válaszol, és közben új üzenetet küldesz, nem lesz külön válasz a régire – a futó munka az új üzenettel együtt folytatódik, külön jelző szöveg nélkül (`agent/Engine.kt` `steer`).
- **Chatenkénti gondolkodási szint**: a chat fejlécében és a Quick Chatben is (Alap / Ki / Alacsony / Közepes / Magas), a beszélgetéshez mentve.
- **Tesztek**: új `PreviewTest.kt` (9 teszt: Markdown alakítás – címsorok, listák, táblázat, kóddoboz, idézet, link/kép –, HTML/SVG oldal, fájltípus-felismerés), `ReasoningSteerTest.kt`; a JVM tesztek (219 teszt, 28 fájl) és az `assembleDebug` zöldek.
- **Ami nem készült el (1.0.8)**: a telefonon nincs PDF-oldalszerkesztő és archívum-szerkesztő (a laptopon van); a React/npm build nem része a telefonos előnézetnek (a HTML/MD/SVG jelenik meg WebView-ban). A Sandboxon a valódi WebView megjelenítés és a valódi SAF projektmappa nem próbálható, ezek logikai részeit JVM tesztek fedik.
### 1.0.7 – 2026. december 30.
- **Teljes szinkron a laptoppal**: beszélgetések (`CloudChats.kt`) és beállítások/API-kulcsok (`CloudSettings.kt`, `providers` elem) titkosítva, a jegyzet-szinkronnal azonos szinkronkóddal és kulccsal; a payload a laptop 0.3.8-cal azonos. Új modellmezők: `syncChats`, `syncSettings`, `chatSyncAt`, `chatSyncError`, `settingsSyncAt`, `settingsSyncError`, valamint a beszélgetésnél `titleAuto`. Két új kapcsoló és állapotsor a Beállítások → Szinkron fülön.
- **Fájltípus-bővítés**: a fájlmegnyitó/szerkesztő szöveglistája ~70 új kiterjesztéssel bővült (C/C++, C#, Java/Kotlin, Go, Rust, Ruby, PHP, Swift, Lua, Perl, R, Scala, Dart, PowerShell, Shell, SQL, Vue, Svelte, SCSS, Dockerfile, Makefile, CMake, Gradle, Racket/Scheme/Lisp, Haskell, OCaml, F#, Elixir, Erlang, Clojure, Zig, Nim, V, Solidity, Objective-C, Julia, Tcl, Awk, Fortran, COBOL, Pascal, Groovy, `.patch`, `.rst`, `.ipynb` stb.); a betűtípus/RAW/tervezőfájlok magyarázó üzenetet kapnak.
- **Tesztek**: `CloudSyncTest.kt` (8 új teszt), a JVM tesztek és az `assembleDebug` zöldek.

- **AI képszerkesztő eszköz (`image_edit`)**: a munkaterület képén átméretezés, kivágás, forgatás, tükrözés, szürkeárnyalat, invertálás, fényerő, kontraszt, valamint rajzolás a képre (téglalap, ellipszis, vonal, szöveg) – ugyanazok a műveletek, mint a laptopos `image_edit`-ben (`imageedit/ImageEdit.kt`, Bitmap/Canvas/ColorMatrix). Mentés az eredetibe PNG/JPEG esetén, más formátumnál (webp, gif, bmp, heic) PNG készül, `out_path`-tal új fájlba is; a szerkesztett kép a chatben mellékletként megjelenik.
- **Intent-szűrők és MIME-ek**: az `AndroidManifest.xml` külön szűrőkkel bővült a szöveg/kód, dokumentum (pdf, doc, docx, rtf, odt), táblázat (xls, xlsx, csv), prezentáció (pptx), kép, hang, videó és archívum (zip, rar, 7z) MIME-ekre, valamint kiterjesztés szerint a `.kts`, `.kt`, `.md`, `.yaml`, `.yml`, `.bat`, `.cmd`, `.json`, `.xml`, `.svg`, `.heic`, `.webp`, `.ico`, `.7z`, `.rar` fájlokra – így a fájltípus-választóban is megjelenik a TreeAI.
- **Ami nem készült el (1.0.7)**: a telefonon nincs PDF-szerkesztő (oldalak forgatása/törlése, vízjel, kép beszúrása) és nincs archívum-szerkesztő (fájl írása zipbe, átnevezés, törlés) – a PDF-nézet, az OCR és a ZIP/7Z/RAR kibontás marad; a `.doc` a telefonon megtekinthető, de nem szerkeszthető.
- **Tesztek**: `CloudSyncTest.kt` (8 új teszt) és `ImageEditTest.kt` (4 teszt: szín- és ékezet-segédek, kiterjesztések, az `image_edit` regisztrációja), a JVM tesztek (202 teszt, 26 fájl) és az `assembleDebug` zöldek.
### 1.0.6 újdonságai

- **Google Workspace Connectors egy gyűjteményben**: a katalógusban a tizenegy hivatalos Google-os
  Connector (Gmail, Google Drive, Google Naptár, Google Docs, Google Sheets, Google Slides, Google Tasks,
  Google Chat, Google Meet, Google Keep, Google Névjegyzék) mind **kiemelt**, és a „**Google Workspace (11)**”
  gyűjtemény-chip egy kattintással egyszerre mutatja mindet. A kártyákon ott a „Google Workspace” címke, a
  kereső a gyűjtemény nevére is talál („workspace”). A hat új szerver a Google hivatalos végpontjával
  került be: Docs `https://docsmcp.googleapis.com/mcp/v1`, Sheets `https://sheetsmcp.googleapis.com/mcp/v1`,
  Slides `https://slidesmcp.googleapis.com/mcp/v1`, Tasks `https://tasksmcp.googleapis.com/mcp/v1`,
  Meet `https://meetmcp.googleapis.com/mcp/v1`, Keep `https://keepmcp.googleapis.com/mcp/v1` (mind
  `manualClient`, vagyis saját/beépített kliens kell hozzá). A katalógus generálásakor mind a 11 végpont
  élő HTTP-próbán 200-at (MCP `initialize`) adott.
- **Beépített Google OAuth kliens**: ha a buildbe bekerül a titok (`GOOGLE_MCP_CLIENT_SECRET`, a GitHub
  Secretsből), a Google-os Connectoroknál a TreeAI **automatikusan** a saját, beépített Google OAuth
  kliensét használja: a kártyán „Csatlakozás Google-fiókkal” gomb jelenik meg, és nincs kliens-azonosító
  űrlap. A kliens-azonosító nem titok, alapértéke a `treeai-connectors` projekté
  (`958604521538-ipjgq0kl3ghflueo0tbf9u8a1bja0fpe.apps.googleusercontent.com`), a titok a buildbe
  (`BuildConfig.GOOGLE_MCP_CLIENT_SECRET`) kerül, a felületre és a beállításfájlba nem. Ha a felhasználó
  mégis a sajátját akarja, a „Saját kliens” gombbal megadhatja (ez `useOwnClient` jelölést kap), és a
  „Beépített Google kliens” gombbal bármikor visszaválthat. Titok nélküli buildben (pl. a Sandboxon) a régi
  viselkedés marad: a „Saját kliens-azonosító kell” / „Kliens megadása és bejelentkezés” űrlap.
- **Google-os bejelentkezés**: `access_type=offline` és `prompt=consent` (hogy legyen frissítő token),
  `include_granted_scopes=true`, `resource` paraméter nélkül; a kért scope-ok a katalógus bejegyzéséből
  jönnek (`oauth.requestScopes`, pl. a Docs-nál `documents` + `drive.readonly` + `drive.file`); a
  visszatérési cím a megszokott `http://127.0.0.1:<port>/callback`. Ha a frissítő token lejárt vagy
  visszavonták (a Google Testing állapotú OAuth consent képernyőjén a frissítő token 7 nap után lejár –
  `invalid_grant`), a tárolt token törlődik, a kártya „Bejelentkezés szükséges” állapotot mutat, és egy
  kattintással újra lehet jelentkezni.
- **Meet és Keep figyelmeztetés**: a Meet MCP API és a Keep MCP API nem szerepelt a Google Cloud
  API-könyvtárában, ezért a két kártya leírása jelzi: a Cloud projektben (APIs & Services → Library)
  külön engedélyezni kell, különben a csatlakozásnál „API nincs engedélyezve” hiba jön; ilyenkor saját
  kliens-azonosító is használható olyan projektből, ahol engedélyezve van.

### 1.0.5 újdonságai

- **Connectors – távoli MCP-alkalmazások**: a Beállítások → MCP fül alapnézete a **Connectors** katalógus,
  3 968 távoli MCP-alkalmazással (Gmail, Google Drive, GitHub, Notion, Slack és a többi), magyar címmel,
  leírással, kategóriával és állapotjelzéssel. A tetején a „Connectors | Helyi szerverek” váltóval a régi,
  kézzel felvett MCP-kiszolgálók és az űrlap érhető el. Kereső (ékezet nélkül is), „★ Kiemeltek”,
  kategória-chipek darabszámmal, „Több megjelenítése” lapozás.
- **Valódi MCP OAuth 2.1 a telefonon**: felfedezés (`/.well-known/oauth-protected-resource` →
  `/.well-known/oauth-authorization-server`), dinamikus ügyfél-regisztráció (DCR), PKCE S256, `state`
  ellenőrzés, helyi `127.0.0.1` visszatérési cím, kód-csere, hozzáférési és frissítő token a titkos
  tárolóban, lejárat előtti frissítés és 401-nál újrapróbálás. A „Bejelentkezés böngészőben” gomb a
  rendszer böngészőjében nyitja meg a szolgáltatás engedélyező oldalát, a visszatérést a telefonos app
  fogadja. Ahol a szolgáltatás nem enged automatikus regisztrációt (jellemzően a Google-végpontok), ott
  a felhasználó adja meg a saját kliens-azonosítót és titkot (a titok a titkos tárolóba kerül, a
  felületre nem kerül vissza). API-kulcsos szervereknél egyetlen mező, kulcs nélkülieknél a
  „Csatlakozás” gomb elég; a kártyán látszik az állapot (Csatlakozva · N eszköz, Bejelentkezés
  szükséges, API-kulcs szükséges, hiba) és a „Leválasztás”.
- **Képszerkesztés a festővel**: a megnyitott képfájlok (png, jpg/jpeg, webp, gif, bmp, heic/heif, ico,
  svg – amit a platform dekódol) a Festés panelen szerkeszthetők: ecset, radír, vonal, téglalap,
  ellipszis, vonalvastagság, színek és egyéni hex szín, visszavonás, törlés. Mentés az eredeti fájlba
  (PNG/JPEG/WEBP), „Mentés másként” a rendszer választójával és „Kép a chatbe”. A megnyitott kép
  nézetéből a „🎨 Szerkesztés a festőben” gomb, a festőpanel képválasztójából pedig a kártya ceruza
  gombja visz át.
- **Generált kép a chatben**: a `generate_image` a beállított kép szolgáltatóval dolgozik; a kész kép
  kártyaként jelenik meg a chatben „🎨 Megnyitás a festőben” gombbal.
- **Több szolgáltató és modell – elég az API-kulcs**: 16 szolgáltató (OpenAI, Anthropic, Google Gemini,
  DeepSeek, Groq, OpenRouter, Mistral, xAI, **NVIDIA NIM**, Together AI, Fireworks, Cerebras, Perplexity,
  Ollama, LM Studio, egyéni végpont) kész végponttal és kész modelllistával; a modellválasztó (globális
  és chatenkénti) a szolgáltatók modelljeit kínálja, a chathez mentett modell a szolgáltatót is váltja
  (`szolgáltató|modell`, pl. `nvidia|meta/llama-3.3-70b-instruct`). A képmodell a Beállításokban és a
  Festés panelen külön választható (OpenAI `gpt-image-1`/`dall-e-3`, Gemini `gemini-2.5-flash-image`,
  NVIDIA NIM FLUX, Together/Fireworks/OpenRouter képmodellek).
- **Tesztek**: 4 új tesztfájl (`ProvidersTest`, `ConnectorsTest`, `McpOAuthTest`, `PaintModelTest`).

### 1.0.4 újdonságai

- **Firebase-zár**: az Android kliens beépített `treeai-app` Firebase-projektet használ, ez nem módosítható; a jegyzet-szinkron szinkronkódja megmaradt.
- **Chatenkénti modell**: a beszélgetés saját modellje felülírhatja az ügynök és a globális modell beállítását; a chatfejlécben és a gyors chatben állítható, a listában jelvény látszik.
- **Csoportos chat meghívókóddal**: közös `treeaiGroups` Firestore-szerkezet, XXXXX-XXXXX kód, PBKDF2-HMAC-SHA256 kulcslevezetés és AES-256-GCM titkosított üzenetek.
- **Kétirányú távoli vezérlés**: a telefon a laptop `/ctl/*` végpontjain keresztül kérhet vezérlést; a laptop jóváhagyása után élő JPEG-képet, koppintást, jobb kattintást, görgetést, gépelést, billentyűket, app-indítást és fájlátvitelt kezel. A telefon vezérlésekor a `k`/`f` relay-csatornákat egy folyamatos foreground figyelő fogyasztja, a `ctl_req` mindig telefonos jóváhagyást kap, a képernyőkép MediaProjection + ImageReader segítségével készül.

### TreeBit és TreeByte

- Két beépített asszisztens: **Bit** (a mindenes TreeBit) és **Byte** (a beépített TreeByte). Mindkettőnek
  saját memóriája, saját rendszerpromptja és saját fájl-munkaterülete van.
- Saját TreeBit és TreeByte hozható létre: név, emoji, rövid leírás, rendszerprompt, memória, modell,
  hőmérséklet, eszközök be/ki. Minden ügynöknek több beszélgetése lehet (mint a Cherry Studióban).
- A fejléc alatt egy kis **Bit | Byte** váltóval lehet a két világ között váltani; a Byte oldal keresője
  kizárólag TreeByte ügynökök és az ő beszélgetéseik/üzeneteik között keres.
- **Több üzenet egymás után**: az AI nem csak egy nagy választ ír, hanem – ahogy egy munkatárs –
  több rövid üzenetet is küldhet egymás után (a válasz akár több üzenetre bomlik, köztük
  eszközhívásokkal). Minden lépésnél kiírja, éppen mit csinál (keresés, oldal olvasása, fájl írása,
  jegyzet, naptár, hívás, emlékezés stb.), és a művelet-kártyára kattintva a megfelelő nézet nyílik meg.
- **Fájlok a chatben**: a létrehozott fájlok nem csak az oldalpanelen, hanem a beszélgetésben is
  megjelennek letölthető/megnyitható kártyaként (Bit és Byte egyaránt).
- **Terv mód**: nagyobb kérésnél előbb tervet mutat (lépések listája), a felhasználó jóváhagyja
  („Terv jóváhagyása” / „Módosítom” / „Mégse”), és csak utána kezd dolgozni. Kapcsolható a beírómező
  mellett és a Beállításokban is.
- **Háttérfeladatok**: a Bit vagy egy Byte a háttérben is dolgozhat, amíg mást csinálsz; kész,
  megszakadt vagy segítséget kérő feladatról értesítés jön, koppintásra a feladat beszélgetése nyílik meg.
- **Bit → Byte delegálás**: a `run_background_task` eszközzel a Bit (vagy bármely ügynök) munkát adhat
  egy TreeByte-nak, a feladat a Feladatok panelen és értesítésben követhető.
- **Makrók** (Automatizálás panel): leírt lépéssor, amit az ügynök végrehajt, és egy koppintásra
  újra lejátszik; **ütemezett feladatok** (Ütemezés panel): ismétlődő feladat adott napokon és időpontban,
  akkor is, ha az app épp nincs nyitva.
- **Globális keresés** a beszélgetésekben, jegyzetekben, fájltudásban, fájlokban és memóriában.
- **Prompt-könyvtár**: mentett utasítások, egy koppintásra a beírómezőbe kerülnek.
- **Statisztika**: tokenhasználat, becsült költség, havi bontás, **havi költségkeret** (USD) figyelmeztetéssel
  80% és 100% felett. Minden válasz mellett látszik a tokenhasználat és a becsült költség; a számításhoz
  beépített árlista (GPT-4o, GPT-4o mini, GPT-4.1, o3/o4-mini, Claude, Gemini, DeepSeek stb.) és a
  Beállításokban megadható egyéni ár (bemenet/kimenet 1M tokenre) szolgál.
- **Értesítések**: ha egy háttérfeladat kész, megszakad vagy segítséget kér (beállítható, hanggal is).
- **Quick Chat**: a Geminire emlékeztető, lapos, ovális lebegő ablak a képernyő alján – ugyanaz a
  TreeBit motor (webes keresés `web_search`-csel, több üzenet, művelet-kártyák). Belépés: a fejléc
  beszélgetés-buborék gombja, a ☰ menü „Gyors chat” csempéje, vagy a launcher ikonjának hosszú nyomása
  utáni „Gyors chat” parancsikon. A kis ablak a képernyő tetejére húzható, koppintással nagyítható
  (megnyílik a fő app a beszélgetéssel). Mellékleteket a fő chat beírómezőjében lehet csatolni.

### Bevásárlás több áruházból (1.0.1)

- **Áruház-semleges**: az AI bármely áruház termékoldalát be tudja olvasni (JSON-LD `Product`, Open
  Graph, microdata, gyakori ár- és névjelölők). Beépített ismert áruházak: Tesco, Auchan, Spar,
  Interspar, Penny, Lidl, Aldi, Rossmann, DM, MediaMarkt, Alza, eMAG, IKEA (és amelyik hiányzik, azt
  az általános útvonal kezeli).
- **Keresés több áruházban egyszerre** (`shop_search`), majd a találatokból `basket_add`-dal kerül a
  tétel a beszélgetés kosarába. Ha egy termék az egyik áruházban nincs vagy drágább, a másikból
  kerül a kosárba – a kosár **áruházanként csoportosít**.
- **Összesítő kosárkártya a chatben** (és a ☰ → **Bevásárlás** panelen): áruházanként a tételek
  (termék, márka, ár, mennyiség), részösszeg, kiszállítás (ha ismert), áruházi végösszeg, végül a
  teljes végösszeg. Több pénznem esetén pénznemenként külön végösszeg látszik. A kártyáról a kosár
  megnyitható az áruház oldalán.
- **Titkos adatűrlap** (☰ → Beállítások / Bevásárlás → „Adatok megadása”): a bankkártya-adatokat és a
  szállítási címet **egyszer** kell megadni. Az adatok az **AndroidKeyStore-ban őrzött AES-256-GCM
  kulccsal titkosítva**, az app saját tárolójában vannak; az AI csak azt látja, hogy „meg vannak adva”
  (maszkolt összegzés), a kártyaszámot és az adatokat soha nem kapja meg.
- **Fizetés előtt megáll**: a `basket_checkout` eszköz áruházanként megnyitja a kosár oldalát a
  beépített böngészőben, és a böngésző panel **„Kosár adatainak kitöltése”** gombjával (kártya ikon)
  a titkos adatokkal kitölti az űrlapmezőket – **soha nem kattint a fizetésre és nem küldi el az
  űrlapot**. A kitöltés végén a felület összegzi, mi sikerült és mi hiányzik; a „Megrendelés” gombot
  a felhasználó nyomja meg, ha jóváhagyja. A kártyaszámot a képernyőn maszkolva mutatja.

### Elágazás és kép-export (1.0.1)

- **Elágazás**: bármely üzenetnél (a felhasználóé és az AI-é is) az „Elágazás innen” gombbal új
  beszélgetés indul a beszélgetés addigi részével (az üzenetig, a tervvel és a kosárral együtt); az
  eredeti beszélgetés változatlanul megmarad. Az új ág címe „… – ág”, és jelölve van, hogy melyik
  beszélgetésből ágazott le.
- **Kép-export**: a beszélgetés fejlécében lévő gombbal a **teljes beszélgetés**, az egyes üzenetek
  mellett lévő gombbal pedig egy **üzenet** menthető PNG-ként a telefon **Képek/TreeAI** mappájába
  (a chat buborékjai és a szereplők neve is belekerül).

### Visszavonás (undo) (1.0.1)

- Minden fájl- és szerkesztési művelet előtt az app pillanatképet ment (a művelet előtti állapotról),
  így az AI munkája **visszavonható**: `write_file`, `delete_file`, `note_update`, `fk_write`, a
  Fájltudásba felvett dokumentumok, valamint a szerkesztő panelen mentett fájlok.
- A chatben a művelet-kártyán **„Visszavonás”** gomb jelenik meg, ha a művelet visszavonható; a
  `undo_list` / `undo_last` eszközzel az AI is listázhatja, illetve visszavonhatja a legutóbbit.
- A pillanatképek a munkaterületen, legfeljebb 80 bejegyzésig és 3 MB-ig tárolódnak; a túl nagy fájl
  visszavonhatatlanként jelenik meg. A már visszavont művelet újra nem vonható vissza.

### OCR és dokumentumok (1.0.1)

- **Szkennelt PDF és kép OCR**: a Fájltudásba felvett PDF-ek (az első 8 oldal) és képek szövegét a
  beépített, offline **ML Kit szövegfelismerő** (latin betűk, magyar ékezetek) olvassa ki; a kiolvasott
  szöveg kerül a tudásbázisba. A munkaterület fájljaira az `ocr_file` eszköz is használható.
- **DOCX**: a Fájltudás a Word `.docx` fájlok szövegét is kiolvassa (a `word/document.xml`-ből,
  bekezdések és tabulátorok megtartásával).
- A szöveges fájlok, PDF-ek, képek, DOCX és HTML mellett a nagy anyagok csonkolva (40 000 karakter)
  kerülnek be. Az `ocr_file`, `read_file`, `fk_list`, `fk_read`, `fk_write`, `note_read`, `note_update`,
  `search_files`, `delete_file`, `memory_list`, `memory_remove`, `task_list`, `task_status`,
  `task_cancel`, `macro_list`, `macro_run` eszközökkel az AI közvetlenül is dolgozhat a fájlokkal,
  jegyzetekkel, emlékekkel, feladatokkal és makrókkal.

### Mappafigyelő (1.0.1)

- A ☰ → **Figyelők** panelen **Storage Access Frameworkkel** kijelölhető egy mappa (pl. Letöltések
  vagy egy külön mappa), kiválasztható, melyik TreeBit/TreeByte dolgozza fel az új fájlokat, és
  megadható egy utasítás (pl. „Dolgozd fel ezt a számlát, és tedd a jegyzeteim közé”) valamint
  fájlminta (`*.pdf, *.jpg` – csillag és kérdőjel is, alapból minden fájl).
- A **WorkManager** 15 percenként (az Android legkisebb periódusa) ellenőrzi a mappát, és az új vagy
  módosított fájlokra háttérfeladatot indít a kiválasztott ügynökkel (a fájl nevével, méretével,
  idejével és az utasítással). A futások listája (fájl, idő, feladat, hiba) a panelen látszik; a
  figyelő ki- és bekapcsolható, törölhető. A rejtett, ideiglenes fájlok (`~$…`, `.…`, `.tmp`,
  `.crdownload`, `.part`) kimaradnak, és csak a legalább 4 másodperce stabil fájlok indulnak el.

### Képgenerálás, árfolyam, útvonalterv (1.0.1)

- **`generate_image`**: képet készít egy OpenAI-kompatibilis képvégponttal (a Beállításokban megadott
  `baseUrl` és API-kulcs, a „Képmodell” mezőben megadható modellnévvel, alapból `gpt-image-1`), és
  a munkaterületre menti; a kép a chatben is megjelenik.
- **`fx_rates`**: devizaárfolyamok az Európai Központi Bank nyilvános, kulcs nélküli API-járól
  (táblázatot is adhat a chatben).
- **`route_plan`**: útvonaltervet nyit a Google Térképen (gyalog, autóval, kerékpárral vagy
  tömegközlekedéssel) a telefon helyéről (vagy megadott kiindulópontból) a célhoz – a `get_location`
  és `get_weather` mellett ez is a helyzethez kötött kérdéseket szolgálja ki.

### Fájlmegnyitás és szerkesztés (1.0.3)

A TreeAI-val megnyitott fájlok a saját nézetükben nyílnak meg, helyben szerkeszthetők és menthetők, és
az AI is látja és módosítja őket a chatből.

- **Megnyitás**: a Fájlok panel „Fájl megnyitása a TreeAI-val” gombja vagy a Kezdőképernyő
  „Megnyitott fájlok” csempéje (📂) – többfájlos választóval. A rendszer „Megnyitás ezzel”, „Megosztás”
  és „Megosztás több fájllal” lapjairól is átvehető (ACTION_VIEW / ACTION_SEND / ACTION_SEND_MULTIPLE).
  A megnyitott fájlok a **Megnyitott fájlok** panelen listázva vannak (típus, méret, × bezárás); az
  aktív fájl a Kezdőképernyőn a beírómező fölötti „📂 Megnyitva: …” jelzéssel is látszik.
- **Támogatott típusok** (a fájlnév kiterjesztése alapján):
  - szöveg és kód: txt, md, html, htm, json, xml, yaml, yml, js, mjs, cjs, jsx, ts, tsx, css, scss,
    less, kt, kts, kotlin, java, py, c, cpp, h, cs, go, rs, php, rb, swift, sh, bash, bat, cmd, ps1,
    sql, ini, cfg, conf, toml, log, env, srt, vtt, tex, vue, svelte, **svg**;
  - kép: png, jpeg, jpg, gif, webp, heic, heif, bmp, ico, avif, tif, tiff;
  - PDF; dokumentum: docx, doc, rtf, odt; táblázat: xlsx, xls, csv, tsv; prezentáció: pptx;
  - hang: mp3, wav, ogg, m4a, flac, aac, opus, wma; videó: mp4, mov, avi, mkv, webm, 3gp, m4v, wmv;
  - archívum: zip, rar, 7z.
- **Nézetek és helyi szerkesztés**:
  - *Szöveg/kód/SVG*: monospace szerkesztő, „Mentés” – visszaírja az eredeti fájlba (tartós SAF
    engedéllyel), ha az nem írható, a munkapéldányba ment és jelzi.
  - *Dokumentum*: docx/odt/rtf bekezdései szerkeszthető szövegként (mentéskor az eredeti fájl
    bekezdései cserélődnek le – a gazdag formázás egyszerűsödik); a régi bináris .doc csak olvasható.
  - *Táblázat*: csv/tsv Táblázat/Szöveg váltóval, cellánként szerkeszthető; xlsx lapfülekkel és
    szerkeszthető cellákkal – mentéskor csak a megváltozott cellák íródnak vissza a lap XML-jébe.
    Az öreg .xls-hez jelzés (alakítsd át xlsx-re).
  - *Prezentáció*: pptx diák szöveggel, lapozva.
  - *Kép*: nagyítás/kicsinyítés gombok, csippentés és húzás.
  - *PDF*: beépített PdfRenderer néző, lapozás, nagyítás.
  - *Hang*: MediaPlayer lejátszó (lejátszás/szünet, ±10 mp). *Videó*: beépített VideoView vezérlővel.
  - *Archívum* (zip/rar/7z): tartalomjegyzék mappákkal (behúzott fa), fájlra koppintva megnyílik;
    „Kibontás mappába…” – SAF mappaválasztó, a mappaszerkezet megmarad, a kibontott fájlok gombként
    jelennek meg és megnyithatók; „Kibontott ZIP mentése…” – a kibontott tartalmat ZIP-ként a
    választott helyre menti (telefon vagy laptop).
- **AI**: a megnyitott fájl a chat kontextusában van (`opened_file`, `read_opened_file`,
  `write_opened_file` eszköz). A read formátum szerint olvas: szöveg/kód, docx/odt/rtf/doc, xlsx/csv/tsv,
  pptx, archívum-lista; PDF és kép esetén OCR. A write szöveget, docx/odt/rtf-et, csv/tsv-t és xlsx-et
  (első lap, tabulátorral tagolt sorok) ír, és mentéskor az eredeti fájlba is visszaír. Az „AI szerkesztés”
  gomb a chatbe visz, előre kitöltött kéréssel („A megnyitott „…“ fájlt szerkeszd: ”); a „A chatbe”
  gomb a kiolvasott szöveget a beírómezőbe teszi.
- **Korlátok** (őszintén): az .xls régi Excel-formátum csak jelzést kap; a docx/odt/rtf szerkesztés a
  bekezdésszöveget cseréli (a stílusok, képek elvesznek); az xlsx-írás a lap XML-jét szerkeszti, valódi
  Excelben nem lett ellenőrizve; a heic/ico megjelenítése a telefon dekóderétől függ; hang/videó
  átirat (transcribe) Androidon nincs – az AI jelezni tudja, hogy ehhez a laptop Távoli elérés kell.

### Eszközök (152 beépített + MCP)

Az AI a következő eszközöket használhatja (mindegyik művelet-kártyaként is látszik a chatben):

**Alap (27):** `open_app`, `open_url`, `open_panel`, `web_search`, `fetch_url`, `get_location`,
`get_weather`, `add_calendar_event`, `list_calendar_events`, `send_email`, `call`, `set_alarm`,
`notify`, `speak`, `share_text`, `take_note`, `search_notes`, `list_files`, `read_file`, `write_file`,
`remember`, `run_background_task`, `add_schedule`, `create_knowledge`, `opened_file`, `read_opened_file`,
`write_opened_file`

**Bővítmények (48):** `shop_search`, `shop_product`, `basket_add`, `basket_update`, `basket_remove`,
`basket_show`, `basket_clear`, `shop_profile`, `shop_setup`, `basket_checkout`, `ocr_file`,
`delete_file`, `search_files`, `note_read`, `note_update`, `fk_list`, `fk_read`, `fk_write`,
`memory_list`, `memory_remove`, `task_list`, `task_status`, `task_cancel`, `macro_list`, `macro_run`,
`undo_last`, `undo_list`, `watch_add`, `watch_list`, `watch_remove`, `watch_toggle`, `watch_scan`,
`fx_rates`, `make_chart`, `route_plan`, `image_edit`, `generate_image`, `regenerate_image`,
`remote_screen`, `remote_click`, `remote_swipe`, `remote_key`, `remote_type`, `remote_app`,
`remote_push_file`, `remote_pull_file`, `remote_ctl_start`, `remote_ctl_stop`
**Archívum (5, 1.0.14):** `list_archive`, `extract_archive`, `edit_in_archive`, `add_to_archive`,
`delete_from_archive`
**Eszközpótlás a laptopos nevekkel (14, 1.0.14):** `note_create`, `note_search`, `kb_search`,
`memory_add`, `memory_update`, `editor_list`, `editor_read`, `editor_write`, `editor_edit`,
`editor_save`, `web_fetch`, `weather_forecast`, `shop_checkout`, `delegate_task`
**TreeApps és közzététel (11, 1.0.15):** `create_app`, `build_app`, `install_app`, `list_apps`,
`publish_app`, `unpublish_app`, `publish_page`, `unpublish_page`, `list_pages`, `publish_game`,
`unpublish_game`
**Háttérfeladatok, makrófelvétel, projektek, TreeDocs/TreeSlides (19, 1.0.16):** `job_start`,
`job_list`, `job_status`, `job_cancel`, `job_resume`, `macro_record_start`, `macro_record_stop`,
`list_projects`, `list_project_files`, `open_project`, `import_file`, `preview_file`,
`preview_project`, `tree_docs_list`, `tree_docs_read`, `tree_docs_write`, `tree_slides_list`,
`tree_slides_read`, `tree_slides_write`
**Csapat (5, 1.0.16):** `team_board`, `team_add_task`, `team_assign`, `team_run`, `team_remove_task`
**Telefon mint agent (8, 1.0.16):** `battery_status`, `device_info`, `read_notifications`, `send_sms`,
`calendar_update_event`, `calendar_delete_event`, `email_summary`, `email_draft`

Plusz **MCP**: a Beállítások → **MCP** fül alapnézete az 1.0.5-től a **Connectors** katalógus (3 974
távoli MCP-alkalmazás, lásd lent), a „Helyi szerverek” váltóval pedig tetszőleges saját MCP szerver
adható meg (Streamable HTTP végpont, opcionális token; a titok a titkos tárolóba kerül). Mindkét fajta
szerver eszközei `mcp_<szerver>_<eszköz>` néven kerülnek az AI eszközei közé, és a TreeBit és a TreeByte
is használhatja őket. Az eszközsémákat a `GeminiSchema` tisztítja a Gemini által elfogadott
részhalmazra (a `propertyNames`, `exclusiveMinimum`, `const`, `$ref`, `oneOf`, `$defs`,
`additionalProperties` stb. kulcsok kimaradnak – ez korábban HTTP 400-at okozott a laptopon).

#### Connectors – távoli MCP-alkalmazások, elég bejelentkezni (1.0.5, bővítve 1.0.6)

- A katalógus a laptopos 0.3.7-tel közös `app/src/main/assets/connectors.json` (3 974 bejegyzés: 234
  kézi, magyar szöveggel + 3 740 a hivatalos MCP Registryből; 1 647 OAuth-os ebből 1 492 automatikus
  ügyfél-regisztrációval és 155 saját kliens-azonosítóval, 225 API-kulcsos, 2 102 kulcs nélküli, 44
  kiemelt, 15 kategória, 1 gyűjtemény: „Google Workspace” 11 bejegyzéssel). A kártyákon ott a kategória,
  a gyűjtemény címkéje (ha van), a hitelesítés módja és a „MCP Registry” jelzés.
- **Keresés és szűrés**: a kereső a címben, névben, gyűjteményben, leírásban, kategóriában, azonosítóban és
  a weboldal címében keres, ékezet és kis-nagybetű nélkül is; „★ Kiemeltek (44)”, „Mind (3974)”,
  kategória- és gyűjtemény-chipek darabszámmal; egyszerre 60 kártya, „Több megjelenítése” gombbal.
- **Csatlakozás** (`mcp/McpOAuth.kt`, `mcp/Connectors.kt`, `mcp/Mcp.kt`):
  - *Bejelentkezés böngészőben* – OAuth 2.1 DCR-rel: semmit nem kell beállítani, a gomb megnyitja a
    böngészőt, bejelentkezel és engedélyezed, a többit az app intézi.
  - *Saját kliens* – a fejlesztői oldalon létrehozott OAuth alkalmazás kliens-azonosítója és titka
    (a titok a `SecretStore`-ba kerül); a felület kiírja a visszatérési címet
    (`http://127.0.0.1:<port>/callback`).
  - *Beépített Google kliens (1.0.6)* – a tizenegy Google Workspace Connectornál, ha a buildbe bekerült
    a titok: „Csatlakozás Google-fiókkal”, kliens-azonosító nélkül; a „Saját kliens” gombbal lehet
    sajátot megadni, a „Beépített Google kliens” gombbal visszaváltani.
  - *API-kulcs* – egyszer beírt kulcs a `SecretStore`-ba (`mcp:<id>:apikey`), utána a szerver azonnal
    használható.
  - *Kulcs nélkül* – a „Csatlakozás” gomb elég.
- A csatlakoztatott szerver bekerül a helyi MCP-listába (`connectorId` jelöléssel), eszközei a
  `tools/list` után azonnal elérhetők; a „Leválasztás” törli a szervert és a hozzá tartozó titkokat és
  tokeneket. A tokenek a `SecretStore`-ban (AndroidKeyStore-kulccsal titkosítva) vannak, naplóba és
  beállításfájlba nem kerülnek.

### Jegyzet, Festés, Fájltudás (mint a Cherry Studióban)

- A jobb oldali (telefonon: hamburgerrel nyíló, teljes képernyős) panelen **Jegyzet**, **Festés** és
  **Fájltudás**, a panel tetején a módok közötti váltógombokkal (AI, Jegyzet, Festés, Fájltudás, …).
- **Jegyzet**: írás közben a Markdown eszköztár a kijelölt szöveget formázza (félkövér, dőlt, címsorok,
  listák, idézet, kód, kódblokk, hivatkozás, táblázat, vonal), a szem gombbal pedig formázott előnézet
  vált (ugyanaz a Markdown-motor, mint a chatben). A Bit és a Byte is hozzáfér a jegyzetekhez
  (`take_note`, `search_notes`, `note_read`, `note_update`), és egy gombbal a jegyzet átküldhető a
  párosított laptopra is.
- **Festés**: ujjal rajzolás, szín (és egyéni hex szín), vastagság, radír, vonal, téglalap, ellipszis,
  visszavonás, törlés, kép mentése a munkaterületre. **Képszerkesztés (1.0.5)**: egy megnyitott vagy
  generált képfájl a festőben nyílik meg (png, jpg/jpeg, webp, gif, bmp, heic/heif, ico, svg – amit a
  platform dekódol), a műveletek a képre kerülnek, és menthetők az eredeti fájlba (PNG/JPEG/WEBP),
  „Mentés másként” a rendszer választójával vagy a chatbe. Nagyon nagy képnél a vászon legfeljebb
  2048 képpontig kicsinyít (`PaintModel.sampleSizeFor`). A képgenerálás a Festés panelről is indítható
  a beállított kép szolgáltatóval.
- **Fájltudás**: feltölthető anyagok (nem azonos a memóriával): szöveg, Markdown, HTML, DOCX, PDF és
  kép (utóbbi kettő OCR-rel), amelyekből a kérdéshez illő részek bekerülnek a promptba (kulcsszavas
  pontozás + karakerkeret). A dokumentumok szerkeszthetők (a szerkesztő panelen), és a módosítás
  visszavonható.
- **Szerkesztő**: a fájlok a helyükön szerkeszthetők (bármely fájltípus), mentés előtt pillanatkép
  készül, így a felülírás visszavonható.

### Távoli elérés (a laptop 0.3.5-tel)

- **Párosítás** a laptopon látható kóddal (a kód és a titok a telefonon tárolva, a titokból származik az
  átjáró szobája és a titkosítás kulcsa – AES-256-GCM, bitre ugyanaz, mint a laptop `relay.js`-ében).
- Két útvonal: **LAN** (ugyanazon a Wi-Fi-n, közvetlen HTTP a laptop `remote.js` végpontjaira) és
  **átjáró** (Firestore-alapú üzenetsor a `treeai-app` projektben, ingyenes Spark csomagon is működik,
  ha nem ugyanazon a hálózaton vannak). A kliens automatikusan a LAN-t próbálja előbb, és átjáróra vált.
- Ami a telefonról elérhető: a laptop ügynökei és beszélgetései (olvasás, írás, új beszélgetés,
  törlés, leállítás), fájlok feltöltése/letöltése, a laptop jegyzetei, és a laptop műveletei
  (pl. megnyitás, futtatás, megosztás a laptop TreeBit/Byte felé).
- Ami csak a laptopon működik (asztali kisállat, tálca, helyi shell) – a távoli elérésen át érhető el.
- **Telefon mint vezérlő**: vezérlési kérés, laptop-jóváhagyás figyelése, képernyőkép-lekérés, koppintás és alap billentyűparancsok; az AI-eszközök között elérhető a `remote_screen`, `remote_click`, `remote_swipe`, `remote_key`, `remote_type`, `remote_app`, `remote_push_file`, `remote_pull_file`, `remote_ctl_start` és `remote_ctl_stop`.
- **Telefon mint vezérelt eszköz**: a `PhoneControlService` foreground szolgáltatás MediaProjection-képernyőmegosztást és wake lockot használ, a `TreeAiAccessibilityService` pedig gesztusokat, globális gombokat, szövegbevitelt és appindítást tud végrehajtani. Ehhez a felhasználónak külön engedélyeznie kell a képernyőmegosztást, a kisegítő szolgáltatást és – Android 13+ rendszeren – az értesítéseket.
- **Korlátok**: teljesen kikapcsolt telefon nem ébreszthető; alvó, de bekapcsolt készüléknél a wake lock és a foreground értesítés segít, de a gyártói akkumulátor-optimalizálás továbbra is megállíthatja a szolgáltatást. A képernyőzár feloldását a felhasználónak kell engedélyeznie.
- **Telefon vezérlésének feltételei**: Beállításokban kapcsold be a „Távoli vezérlés engedélyezése a laptopról” kapcsolót; a rendszer Beállítások → Kisegítő lehetőségek alatt engedélyezd a „TreeAI vezérlés” szolgáltatást; az első munkamenetnél engedélyezd a képernyőfelvételt. A jóváhagyási Activity zárt képernyőn is megjelenhet, de PIN/minta/jelszó feloldását Android-biztonsági okból nem végzi el.
- **Fájlok és biztonság**: a telefonra érkező fájlok a Letöltések/TreeAI mappába kerülnek, a `pull` csak ezt a mappát és az app saját külső TreeAI mappáját olvashatja. A relay minden üzenete AES-256-GCM borítékban és 240 000 karakteres darabokban megy; a fogyasztó a feldolgozott dokumentumokat törli.

### Jegyzet-szinkron és „+ Note” widget

Az 1.0.2-es Android kliens a cím és a törzs helyett csak titkosított `ct` mezőt ír a Firestore-ba: a kulcs PBKDF2-HMAC-SHA256 (210000 iteráció, 32 bájt), az AES-256-GCM boríték pedig base64url formában az IV||tag||ciphertext bájtokat tartalmazza. A szinkronkódot trimeli, a régi plaintext jegyzeteket be tudja olvasni, és migrációs jelzővel a következő szinkronkor titkosított dokumentumra cseréli őket. Ismeretlen titkosítási verzió vagy dekódolási hiba az adott szinkront leállítja helyi módosítás/felülírás nélkül. Az ütközésfeloldás LWW: újabb `updatedAt` nyer, egyezéskor a törlés, élő-élő egyezéskor pedig a desktop nyer az Androiddal szemben. Az Android 1.0.1 az új titkosított dokumentumokat nem tudja olvasni.

- A főképernyőn egy **+ Note** widget: a TreeAI logójával, egy érintéssel új jegyzet, ami azonnal a
  Firestore-ba kerül.
- A jegyzetek a `treeaiNotes/<syncId>/notes` gyűjteményben, titkosítva utaznak; a szinkronkód ugyanaz,
  mint a laptopon (Beállítások → Jegyzet-szinkron). Így a telefonon írt jegyzet a laptopon és fordítva
  is megjelenik.

### Asszisztens, megosztás, értesítések

- **Rendszerasszisztens**: a TreeAI beállítható a telefon alapértelmezett asszisztensévé (hosszan nyomott
  Home/gomb). Az asszisztens felületen a kérés mehet a Bitnek vagy egy Byte-nak, és az AI a telefon
  eszközeit (appok nyitása, naptár, Gmail, hívás, GPS, MCP) is tudja használni – engedéllyel.
- **Megosztás a TreeAI-nak**: bármely appból „Megosztás → TreeAI” szöveget, képet vagy fájlt küld a
  kiválasztott TreeBit/TreeByte beszélgetésébe (a címzettlistában ott van Bit és Byte is), vagy – ha
  párosított laptop van – közvetlenül a laptopra is továbbítható.
- **Hang**: beszédbevitel (magyar felismerés, ha a telefonon elérhető) és szövegfelolvasás (`speak`).
- **Értesítések**: az értesítések kis ikonja a TreeAI logójából készült fehér sziluett (fa).

### App ikon és logó (1.0.1)

Az app ikonja a **laptopos TreeAI logója**, csak a telefonra méretezve (a `treeai/build/icon.png`
512×512-es képéből generálva):

- `res/mipmap-{mdpi..xxxhdpi}/ic_launcher.png` – a logó pontosan (48/72/96/144/192 px), lekerekített
  zöld négyzettel, fehér fával és sárga csillagokkal;
- `ic_launcher_round.png` – ugyanaz kör alakú maszkkal (a gradient zöld háttérrel együtt);
- **adaptív ikon** (API 26+): `mipmap-anydpi-v26/ic_launcher.xml` és `ic_launcher_round.xml` –
  `@drawable/ic_launcher_background` (a logó zöld színátmenete, 432×432) és
  `@drawable/ic_launcher_foreground` (a fa és a csillagok a 66 dp-es biztonságos körön belül, hogy a
  launcher bármilyen maszkja – kör, négyzet, lekerekített négyzet – ne vágja le);
- `res/drawable-nodpi/ic_logo.png` – a widget logója (a „+ Note” widget tetején);
- `res/drawable-{mdpi..xxxhdpi}/ic_stat_treeai.png` – az értesítések kis ikonja (a fa fehér sziluettje).

---

## Első indítás

1. Telepítsd az APK-t (`TreeAI-Android-1.0.6.apk`).
2. Nyisd meg: a főképernyőn a fejlécben „TreeAI”, balra a ☰ (hamburger), alatta a **Bit | Byte** váltó.
3. ☰ → **Beállítások** → **Modell**: válaszd ki a szolgáltatót (OpenAI, Anthropic, Google Gemini,
   DeepSeek, Groq, OpenRouter, Mistral, xAI, NVIDIA NIM, Together, Fireworks, Cerebras, Perplexity,
   Ollama, LM Studio vagy egyéni végpont) – a végpontot és a modelllistát az app hozza –, és csak az
   API-kulcsot írd be, majd válassz modellt. A kép szolgáltató és a képmodell külön is beállítható.
   Kulcs nélkül is működik minden más (jegyzetek, festés, távoli elérés), csak az AI-válaszokhoz kell.
4. ☰ → **Beállítások** → **MCP**: a Connectors katalógusból (3 968 távoli MCP-alkalmazás) a kártyán a
   „Bejelentkezés böngészőben” / „Kliens megadása és bejelentkezés” / „API-kulcs megadása” / „Csatlakozás”
   gombbal lehet csatlakozni; a „Helyi szerverek” váltóval saját MCP-kiszolgáló adható meg.
5. Engedélyek: értesítés (Android 13+), mikrofon (hangbevitel), hely (időjárás, útvonalterv), névjegyzék
   nélkül is megy minden. A helyet a Beállítások → Engedélyek és a `get_location` eszköz kéri.
6. Távoli elérés: a laptopon TreeAI → Beállítások → Távoli elérés → „Párosítás indítása” (kód + titok),
   a telefonon ☰ → **Távoli elérés** → „Párosítás”, és írd be a kódot.
7. Bevásárláshoz: ☰ → **Bevásárlás** → „Adatok megadása” – a kártya- és szállítási adatok egyszeri,
   titkosított megadása (az AI nem látja).

---

## Beállítások

| Szakasz | Mit állít be |
|---|---|
| Modell | szolgáltató-választó 16 kész szolgáltatóval (OpenAI, Anthropic, Gemini, DeepSeek, Groq, OpenRouter, Mistral, xAI, NVIDIA NIM, Together, Fireworks, Cerebras, Perplexity, Ollama, LM Studio, egyéni) – csak az API-kulcsot kell beírni, a végpont és a modelllista kész; `baseUrl`, API-kulcs, modell, hőmérséklet, topP, max token, stream, árak (bemenet/kimenet 1M tokenre); **kép szolgáltató és képmodell** külön (Automatikus, vagy szolgáltató + modell, vagy kézzel `szolgáltató\|modell`), kép végpont felülírása |
| MCP és Connectors | a Connectors katalógus (3 968 távoli MCP-alkalmazás) és a „Helyi szerverek” nézet (saját Streamable HTTP MCP-kiszolgáló token-nel) |
| Költség és keret | havi keret USD-ben, kihasználtság, értesítés 80%/100%-nál |
| Viselkedés | értesítés be/ki, hang, automatikus cím, terv mód, tudásbázis használata, GPS engedély |
| Jegyzet-szinkron | szinkron be/ki, szinkronkód, azonnali szinkron |
| Frissítés | automatikus frissítés be/ki, „Frissítés keresése” |
| Engedélyek | értesítés, mikrofon, hely, naptár, telefon, telepítés |
| Névjegy | verzió, build |

A beállítások (köztük az API-kulcs) az app saját, más appok elől elzárt tárolójában (`filesDir/db`)
vannak, nem a megosztott tárhelyen. A beállításfájl nem kerül mentésbe és nem kerül a repóba. A
bevásárlási kártyaadatok ettől külön, az AndroidKeyStore kulcsával titkosítva tárolódnak
(`ShopProfile`), és a felület csak maszkolva mutatja őket.

---

## Felépítés

```
app/src/main/java/hu/treeai/android/
  TreeApp.kt            Application: adatbázis, csatornák, értesítések, ütemezés, mappafigyelő
  MainActivity.kt       főképernyő, engedélykérés, fájlválasztó, megosztás/intent fogadása, auto-frissítés
  QuickChatActivity.kt  lebegő ovális Quick Chat (átlátszó ablak)
  ShareActivity.kt      „Megosztás → TreeAI” (szöveg, kép, fájl, több fájl)
  AssistantActivity.kt  rendszerasszisztens belépő
  NoteQuickActivity.kt  „+ Note” gyorsjegyzet (widget és parancsikon)
  NoteWidgetProvider.kt a + Note widget (a TreeAI logójával)
  core/                 Core.kt (JSON, base64url, sha256, formázók), Notify.kt, Intents.kt, AppHost.kt
  model/Models.kt       adatmodellek (Agent, Conversation, Message, Note, TaskItem, ScheduleItem,
                        BasketItem, FolderWatcher, WatchRun, Plan, ToolTrace, …)
  data/Db.kt            helyi tároló (JSON fájlok) + StateList-ek, beállítások, KV
  llm/Llm.kt            LLM kliens (Gemini natív, OpenAI-kompatibilis, stream, eszközhívások, árak)
  llm/Providers.kt      a 16 szolgáltató (végpont, kulcs-oldal, modell- és képmodell-lista), modellhivatkozás
                        (`szolgáltató|modell`), kulcs- és végpontfeloldás chatre és képre
  llm/GeminiSchema.kt   az eszközsémák tisztítása a Gemini részhalmazára
  data/SecretStore.kt   titkos tároló (AndroidKeyStore-kulcs + AES-256-GCM): szolgáltatókulcsok, MCP-tokenek
  agent/Prompt.kt       rendszerprompt, tudásbázis-válogatás, terv-JSON olvasása
  agent/Tools.kt        a 27 alap eszköz (a megnyitott fájl eszközeivel)
  agent/ToolsExtra.kt   a 48 bővítmény-eszköz (bevásárlás, OCR, fájl/jegyzet/fk/emlék/feladat/makró,
                        undo, figyelők, árfolyam, diagram, útvonal, kép, távoli vezérlés)
  agent/ToolsArchive.kt archívum-eszközök (1.0.14): list/extract/edit/add/delete a zip/rar/7z fájlokon
  agent/ToolsAlias.kt   eszközpótlás a laptopos nevekkel (1.0.14): note_*, kb_search, memory_*,
                        editor_*, web_fetch, weather_forecast, shop_checkout, delegate_task
  agent/ToolsApps.kt    TreeApps- és közzétételi eszközök (1.0.15): create_app, build_app, install_app,
                        list_apps, publish_app, unpublish_app, publish_page, unpublish_page, list_pages,
                        publish_game, unpublish_game
  apps/Apps.kt          a TreeApps stúdió tiszta logikája (1.0.15): AppSpec és képernyőfajták, 6 sablon,
                        10 ötlet, normalizálás, kulcsszavas sablonválasztás, az előnézet kitöltése, kártya JSON
  pages/Publish.kt      közzététel a Firestore-ba (1.0.15): HTML darabolás UTF-8-ban, sha, slug/azonosító,
                        FsSink, publish/unpublish/remove, magyar hibaüzenetek (tiszta JVM, tesztelt)
  pages/PhonePub.kt     a telefonról közzétett oldalak/játékok/TreeAppok nyilvántartása (phonepub.json,
                        a kész HTML-ek a publish mappában), közzététel/visszavonás/törlés a Firestore-ba
  core/Cards.kt         kártyamodellek és tiszta logika (1.0.14): diagram- és időjárás-adatok, tengelyek,
                        árfolyam-idősor és -táblázat, pénznemnevek (tiszta JVM, tesztelt)
  agent/Memory.kt       hosszú távú memória (1.0.16): kinyerés (extractFacts), automatikus kinyerés,
                        prompt-szöveg, LWW egyeztetés (applyRemote), keresés
  agent/Verify.kt       önellenőrzés (1.0.16): Verdict, check (fájl, Fájltudás, szerkesztő, oldal, parancs)
  agent/Team.kt         Byte-csapat közös táblája (1.0.16): board, stats, addTask, assignTask, runTask,
                        runBoard, removeTask, clearDone, boardText
  agent/ToolsTeam.kt    5 csapat-eszköz (1.0.16): team_board, team_add_task, team_assign, team_run, team_remove_task
  agent/ToolsPhone.kt   8 telefon-eszköz (1.0.16): akkumulátor, eszköz, értesítések, SMS, naptár, e-mail
  agent/ToolsJob.kt     háttérfeladatok, makrófelvétel, projektek és TreeDocs/TreeSlides eszközök (1.0.16)
  core/NotifStore.kt    az értesítésfigyelő szolgáltatás (TreeAiNotificationListener) tárolója (1.0.16)
  sync/CloudMemory.kt   memória-szinkron a Firestore-ba (1.0.16): treeaiNotes/{syncId}/memory, titkosítva
  agent/Engine.kt       az ágensmotor (stream, több üzenet, eszközök, terv, háttérfeladatok, makrók,
                        elágazás, költség)
  agent/Branch.kt       üzenet-elágazás (új beszélgetés a megadott üzenetig)
  shop/Shop.kt          áruházak, termékadat-kinyerés (JSON-LD, OG, microdata), kosár, összegzés,
                        kosárkártya JSON, fizetési űrlap kitöltő szkript (kattintás nélkül)
  shop/ShopProfile.kt   a titkos kártya-/szállítási adatok (AndroidKeyStore + AES-256-GCM)
  undo/Undo.kt          pillanatképek, visszavonás (Undo, UndoActions)
  export/ChatImage.kt   a beszélgetés/üzenet kirajzolása PNG-re, mentés a Képek/TreeAI mappába
  ocr/Ocr.kt            ML Kit szövegfelismerés (PDF első 8 oldala, képek)
  docparse/DocParse.kt  DOCX, HTML és szöveges fájlok kiolvasása a Fájltudásba
  fileio/FileOpenSupport.kt  fájltípus-felismerés, szövegkódolás, zip/rar/7z lista és kibontás,
                        docx/odt/rtf/pptx/xlsx/csv olvasás-írás (tiszta JVM, tesztelhető)
  fileio/OpenedFiles.kt  a megnyitott fájlok állapota, SAF megnyitás/mentés, kibontás mappába
  pricing/Pricing.kt    beépített árlista, költségbecslés, USD formázás
  watch/Watchers.kt     mappafigyelő logika (minták, stabil fájlok, futások, utasítás)
  watch/WatchScan.kt    SAF mappaolvasás, WorkManager (15 perc), háttérfeladat indítása
  mcp/Mcp.kt            MCP kliens (Streamable HTTP + SSE), OAuth- és API-kulcs-fejlécek, 401 után tokenfrissítés
  mcp/McpOAuth.kt       OAuth 2.1 felfedezés, DCR, PKCE, helyi callback-szerver, token-tárolás és -frissítés
  mcp/Connectors.kt     a Connectors katalógus (betöltés, keresés, szűrés, statisztika, szerverré alakítás)
  paint/PaintModel.kt   a festő tiszta logikája (képformátumok, méretezés, színek, alakzatok, mentési név)
  schedule/Scheduler.kt ütemezett feladatok (AlarmManager + BootReceiver) és feltétel-kiértékelés
                        (ScheduleCondition: always / changed / contains / not_contains, hashText) (1.0.16)
  remote/RemoteClient.kt   a laptop végpontjai (LAN + átjáró), titkosított átjáró-csomagok
  remote/RelayCrypto.kt    AES-256-GCM, HKDF, szoba, darabolás (bitre ugyanaz, mint a laptop relay.js)
  remote/FirestoreClient.kt Firestore REST kliens anonim Firebase-bejelentkezéssel
  sync/CloudNotes.kt    jegyzet-szinkron a Firestore-ba
  update/Updater.kt     GitHub Releases frissítő + APK telepítés (FileProvider)
  ui/ChatCards.kt       chat-kártyák (1.0.14): ChartCard (tengely és kör diagram), WeatherCard, a kosár-
                        kártyával együtt a ChatCard diszpécser
  ui/                   Theme, Common, State, Voice, Home, PanelsCore, PanelsNotes (Jegyzet, Festés és
                        képszerkesztő, Fájltudás), PanelsSettings, PanelsConnectors (MCP: Connectors és
                        Helyi szerverek), PanelsRemote, PanelsShop (Bevásárlás, titkos adatűrlap,
                        Figyelők, kosárkártya), PanelsOpener (Megnyitott fájlok, formátumonkénti
                        nézők/szerkesztők), PublishUi (telefonos közzététel kártya, webes előnézet ablak),
                        PagesPanel (Weboldalak), GamesPanel (Játékok), AppsPanel (TreeApps stúdió),
                        TeamPanel (Csapat tábla, 1.0.16), App
app/src/main/assets/connectors.json    a Connectors katalógus (3 968 bejegyzés, a laptopos 0.3.6-tal közös)
app/src/main/assets/apps-preview.html  a TreeApp-előnézet sablonja (a laptopos 0.4.6-tal azonos)
app/src/main/res/       ikonok (mipmap-*, drawable-nodpi/ic_launcher_foreground.png, ic_launcher_background.png,
                        ic_logo.png, drawable-*/ic_stat_treeai.png), layout/note_widget.xml
app/src/test/java/hu/treeai/android/   egységtesztek (JVM; a Firestore-teszt helyi HTTP szerverrel)
docs/firestore-rules.txt               a Firestore biztonsági szabályai
.github/workflows/android.yml          GitHub Actions: teszt + release APK + feltöltés a laptop kiadásába (a régi Android APK-k törlésével)
```

---

## Build és tesztek

Előfeltétel: JDK 17 és Android SDK (platform 35, build-tools 35). A Gradle wrapper (8.11.1) a repóban van.

```bash
# egységtesztek (JVM, gyors)
./gradlew :app:testDebugUnitTest

# hibakereső APK
./gradlew :app:assembleDebug        # app/build/outputs/apk/debug/app-debug.apk

# kiadási APK (aláírás nélkül a debug kulccsal; CI-ben a GitHub Secrets kulcsával)
./gradlew :app:assembleRelease      # app/build/outputs/apk/release/app-release.apk
```

A tesztek a `app/src/test/java/hu/treeai/android/` mappában vannak:

| Teszt | Mit ellenőriz |
|---|---|
| `RelayCryptoTest` | a laptop `relay.js`-ével közös titkosítási vektorok (szoba, kulcs, boríték), körkörös titkosítás, idegen kulcs és módosított boríték elutasítása, darabolás/összerakás sorrend nélkül és hiányosan is |
| `FirestoreClientTest` | anonim bejelentkezés, 401 → token-frissítés → újrapróbálás, lapozás `nextPageToken`-nel, PATCH/DELETE, 404-es gyűjtemény és 404-es törlés, 403-as hiba, a jegyzet-szinkron szoba-azonosítója |
| `GeminiSchemaTest` | a tiltott séma-kulcsok eltávolítása rekurzívan, a megengedettek megmaradása, `type` tömb normalizálása, `const` → `enum` |
| `UpdaterTest` | verzió tisztítása, `TreeAI-Android-<verzió>.apk` felismerése (a `.exe` és a `-debug.apk` nem az), verzió-összehasonlítás |
| `PromptTest` | a terv-JSON olvasása (sima, kódblokkos, szövegbe ágyazott, hibás), a tudásbázis-válogatás pontozása és kerete |
| `CoreTest` | base64url, SHA-256 ismert vektor, automatikus cím, USD/dátum/időtartam formázók, relatív idő |
| `McpTest` | az MCP eszköznevek tisztítása, előtag, 64 karakteres korlát |
| `ShopTest` | áruház-felismerés URL-ből és névből, árfolyam- és ár-olvasás (magyar és európai formátum), JSON-LD és Open Graph termékadat, találati lista, kosár (hozzáadás, összevonás, mennyiség, törlés), áruházankénti és pénznemenkénti összegzés, kosárkártya JSON és szöveg, a kártyaadatok maszkolása és ellenőrzése (Luhn, kártyatípus, lejárat), a fizetési űrlap kitöltő szkriptje (kattintás és űrlapküldés nélkül), a kitöltési jelentés összegzése |
| `PricingTest` | a beépített árlista és a modellnév normalizálása, az egyéni ár felülírása, USD formázás |
| `WatchersTest` | ideiglenes fájlok kiszűrése, fájlminták (`*`, `?`, kis-nagybetű), az utasítás helyettesítései (`{{file}}`, `{{name}}`, `{{folder}}`, `{{size}}`, `{{mtime}}`), új és módosított fájlok felismerése, a 4 másodperces stabilitás, a legfeljebb 10 induló feladat, a futáslista 30 elemes korlátja, az állapotszöveg |
| `UndoTest` | pillanatkép és visszavonás (fájl, jegyzet, Fájltudás), a 80 bejegyzés és 3 MB korlát, a visszavont művelet újra nem vonható vissza, a legutóbbi visszavonható kiválasztása (beszélgetésre és ügynökre szűrve) |
| `DocParseTest` | DOCX szövegkinyerés (bekezdés, tabulátor, sortörés), HTML szöveg, a támogatott kiterjesztések, a 40 000 karakteres csonkolás |
| `ChatImageTest` | a szöveg tördelése, a beszélgetés sorai (csak kész, nem üres üzenetek), az üzenet sorai |
| `BranchTest` | elágazás a megadott üzenetig (üzenetek, azonosítók, cím „– ág” nélkül is egyszer, a terv és a kosár megmarad), ismeretlen üzenet esetén nincs ág |
| `ProvidersTest` (13) | a 16 szolgáltató előre beállított végpontja (köztük az NVIDIA NIM `https://integrate.api.nvidia.com/v1`), modell- és képmodell-listája, a `szolgáltató\|modell` hivatkozás feloldása, a kulcs kiválasztása (szolgáltatónkénti kulcs, majd az aktív beállítás), a helyi szolgáltatók kulcs nélkül, a képmodell feloldása és a feliratok |
| `ConnectorsTest` (14) | a katalógus betöltése (minta JSON + a valódi asset: legalább 200 bejegyzés, magyar cím/leírás/kategória, OAuth-adatok), a statisztika és a `count` egyezése, keresés ékezet és kis-nagybetű nélkül („gmail”, „naptar”), kiemelt szűrő, kategória-szűrés, a szerverré alakítás (`mcp-` előtag, `connectorId`, `useDcr`), a csatlakozás felismerése, a gyűjtemény szerinti pontozás és szűrés, a Google-végpontból számolt beépített kliens, a kért scope-ok és a beépített kliens átadása a szervernek, valamint hogy a valódi assetben mind a 11 Google Workspace Connector benne van a hivatalos végponttal, scope-pal, kiemelten, `Google Workspace` gyűjteményben |
| `McpOAuthTest` (23) | PKCE a RFC 7636 vektorral és a kihívás hossza, `state`, base64url, a `WWW-Authenticate` `resource_metadata` és `realm` olvasása (idézőjellel és nélküle), az origin porttal, a `well-known` útvonalak az RFC 8414 szerint, az engedélyező URL összes paramétere (kódolt visszatérési cím, `code_challenge_method=S256`, scope, resource, meglévő lekérdezéshez `&`), a token-végpont hitelesítési módjának kiválasztása és a Basic fejléc, a token rekord (lejárat, `expires_in` szövegként, a refresh token megmaradása), form-kódolás és lekérdezés-olvasás, az `OAuthEntry` JSON-körkörösítése, a titoktároló kulcsai; a Google-végpontok és a Google issuer felismerése, a `access_type=offline` + `prompt=consent` paraméterek, a Google engedélyező URL (nincs `resource`, a katalógus scope-jai), a beépített kliens (titok nélkül nincs, azonosító nélkül az alapértelmezett azonosító), a régi mentett szerverek Google-felismerése, a kliensválasztás sorrendje (beépített → saját → DCR), valamint a Google és beépített jelölők tárolása |
| `PaintModelTest` (7) | a képkiterjesztések (png, jpg, jpeg, webp, gif, bmp, heic, ico, svg), az eredeti formátum megtartása és a PNG-tartalék, a képpont-méretezés (kettő hatvány, legfeljebb 2048), a hex szín olvasása és kiírása, a téglalap normalizálása, a vonal/téglalap/ellipszis pontjai, a mentési név, a színpaletta |
| `FileOpenSupportTest` (16) | a kért fájltípusok felismerése (kotlin, heic, 7z, mkv, pptx…), írható formátumok, BOM/UTF-8 dekódolás, ZIP körkörös írás-olvasás mappákkal és `only` szűréssel, OOXML bejegyzés-csere, biztonságos bejegyzésnevek (path traversal), szöveg írás-olvasás, docx/odt/rtf körkörös szerkesztés, pptx diák, xlsx cella-olvasás és -írás (cella törlése is), CSV idézőjeles elemzés, 7z lista és kibontás, archívum-lista |
| `MemoryExtractTest` (8) | a memóriából kinyerhető tények (név, „Jegyezd meg…”, szereti/nem szereti, e-mail), üres szöveg, ismétlődés és a 8-as limit, a prompt-szöveg (automatikus címke, törölt és más ügynök kizárása), üres prompt |
| `CloudMemoryTest` (4) | a szoba és az útvonal (`treeaiNotes/<szoba>/memory`), a titkosítás és visszafejtés (új IV, a nyílt szöveg nem szerepel a borítékban), a payload alapértékei |
| `ScheduleConditionTest` (7) | a feltétel-normalizálás (aliasok, szöveggel és anélkül), a szöveg tisztítása, a leírás, a 16 jegyű lenyomat (trim-insensitive), az always / changed / contains / not_contains kiértékelés |
| `VerifyTest` (6) | az önellenőrzés eredménye (sikeres, hiányzó fájl, üres eredmény, hibás eszköz, SOFT eszközök, ok és indok) |
| `TeamTest` (1) | a csapatállapotok magyar címkéje (Nyitott / Folyamatban / Kész / Hiba) |
| `AppsTest` (14) | a 6 TreeApp-sablon és a 10 ötlet, a spec normalizálása (alapértékek, legfeljebb 8 képernyő, egyedi azonosítók, szín, platformok), a sablon felismerése kulcsszavakból, a promptból készült spec, a JSON-escape (`<` → `\u003c`), a valódi `apps-preview.html` kitöltése (cím, szín, `body class="window"`, a beágyazott spec érvényes JSON), az asset nélküli tartalék, az `escapeHtml`/`slug`/`hash`, az új azonosító (`slug-4hex`), a `fromDoc`/`visible` sorrend, a `metaLine`/`shareText`/`countLine`/`appCardJson`, a kártya JSON értelmezése hibás értékekkel is, és a 11 eszköz definíciója |
| `PublishTest` (14) | a HTML UTF-8 szerinti darabolása (ékezet 2 bájt, 😀 surrogate pár nem törik, minden darab a limiten belül, üres szöveg), a `slug`/`newId`/`looksLikeHtml`, a `remoteFields` (extra mezők és a lényeges mezők felülírása), a `publish` (darabok majd dokumentum, verzió, sha, URL), az újraközzététel (verzió + 1, `publishedAt` megmarad, a felesleges régi darabok törlése), az `unpublish` és a `remove`, a magyar hibaüzenetek, valamint a `PhonePub` (kódolás/dekódolás, upsert/remove/find/byKind, extra mezők fajtánként, állapotsor, közzététel/visszavonás/törlés memória-sinkkel) |

---

## Kiadás (GitHub Actions)

A `.github/workflows/android.yml` kézzel indítható (Actions → „Android APK készítése” → Run workflow)
vagy `android-v*` címke feltolásakor fut. Amit csinál:

1. JDK 17 + Android SDK, `./gradlew :app:testDebugUnitTest :app:assembleRelease` (a tesztek bukása esetén megáll);
2. a release APK-t átnevezi `TreeAI-Android-<verzió>.apk`-ra, feltölti a futás mellé letölthető mellékletként;
3. megkeresi a `Noel-Mtf/treeai` **legutóbbi kiadását**, és annak a fájljai közé feltölti az APK-t
   (`gh release upload <címke> --clobber`). **Nem hoz létre új kiadást**, így a „latest” a laptopé marad,
   és a laptop `latest.yml`-alapú frissítője semmit sem vesz észre.
4. ugyanebből a kiadásból törli a korábbi `TreeAI-Android-*.apk` fájlokat (`gh release delete-asset`),
   hogy mindig csak a legfrissebb Android APK legyen ott. A laptopos `.exe`-hez, `latest.yml`-hez és
   `.blockmap`hez nem nyúl.

### Szükséges GitHub Secrets

| Titok | Mit tartalmaz | Hol kell |
|---|---|---|
| `KEYSTORE_BASE64` | a kiadási kulcstár (`.jks`) base64-ben (`base64 -w0 treeai-release.jks`) | Android repó |
| `KEYSTORE_PASSWORD` | a kulcstár jelszava | Android repó |
| `KEY_ALIAS` | a kulcs álneve (pl. `treeai`) | Android repó |
| `KEY_PASSWORD` | a kulcs jelszava | Android repó |
| `TREEAI_RELEASE_TOKEN` | GitHub token, amivel a futás a `Noel-Mtf/treeai` kiadásába tud írni (finomhangolt PAT: „Contents: Read and write” a `Noel-Mtf/treeai` repóra, vagy klasszikus `repo` token) | Android repó |
| `GOOGLE_MCP_CLIENT_ID` | a Google Cloud `treeai-connectors` projekt OAuth kliensének azonosítója (nem titok; ha hiányzik, a beépített alapérték érvényes: `958604521538-ipjgq0kl3ghflueo0tbf9u8a1bja0fpe.apps.googleusercontent.com`) | `Noel-Mtf/treeai` (és az Android repó, ha külön van) |
| `GOOGLE_MCP_CLIENT_SECRET` | ugyanennek a kliensnek a titka (`GOCSPX-…`); ebből lesz a `BuildConfig.GOOGLE_MCP_CLIENT_SECRET`, ezért a Google-os Connectorok beépített klienssel, kliens-azonosító űrlap nélkül csatlakoznak. Ha hiányzik, a régi út marad (saját kliens-azonosító űrlap) | `Noel-Mtf/treeai` (és az Android repó, ha külön van) |
| `WORKERS_AI_TOKEN` | a Cloudflare Workers AI ingyenes fiók API-tokenje (beépített beszédleírás, 1.0.24); ebből lesz a `BuildConfig.WORKERS_AI_TOKEN`. Ha hiányzik, a beépített Cloudflare útvonal nem elérhető (a saját kulcs és a Groq tartalék marad) | `Noel-Mtf/treeai` |
| `CF_ACCOUNT_ID` | a Cloudflare fiók azonosítója (nem titok); ebből lesz a `BuildConfig.CF_ACCOUNT_ID` | `Noel-Mtf/treeai` |
| `GROQ_API_KEY` | a Groq ingyenes API-kulcsa (beépített beszédleírás tartalék, `whisper-large-v3-turbo`); ebből lesz a `BuildConfig.GROQ_API_KEY`. Ha hiányzik, a Groq tartalék nem elérhető | `Noel-Mtf/treeai` |

Ha az Android kód a `Noel-Mtf/treeai` repóban, egy `android/` alkönyvtárban van, akkor a workflow
`APP_DIR` sorát `android`-ra kell állítani, és a `TREEAI_RELEASE_TOKEN` helyett elég a futás saját
`GITHUB_TOKEN`-je (a `permissions: contents: write` miatt írhat a kiadásba).

A kulcstár egyszer készül (a gépen, nem a repóban):

```bash
keytool -genkeypair -v -keystore treeai-release.jks -alias treeai \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storepass <JELSZÓ> -keypass <JELSZÓ> -dname "CN=TreeAI, O=TreeAI, C=HU"
base64 -w0 treeai-release.jks    # ezt kell a KEYSTORE_BASE64 titokba tenni
```

Ha a `KEYSTORE_BASE64` nincs beállítva, a workflow figyelmeztet, és az APK a debug kulccsal készül –
telepíthető és használható, de egy későbbi, rendes kulccsal aláírt verzió nem tudja majd frissíteni
(eltérő aláírás miatt). Éles kiadásnál ezért kell a kulcstár. A kulcstár és a jelszavak **soha** nem
kerülnek a repóba (`.gitignore` védi őket).

### Új verzió kiadása

1. `app/build.gradle.kts`: `val appVersionName = "1.0.7"` (a `versionCode` ebből számolódik:
   `fő*10000 + mellék*100 + javítás`, így mindig nő, és az Android elfogadja frissítésként).
2. `README.md`: verzió és változásnapló frissítése.
3. Commit + push, majd Actions → „Android APK készítése” → Run workflow (vagy `android-v1.0.7` címke).
4. A telefonon a Beállítások → Frissítés (vagy automatikus frissítés) megtalálja az új APK-t.

---

## Teljes szinkron a laptoppal (1.0.7)

Ugyanazzal a szinkronkóddal, mint a jegyzeteknél (Beállítások → Szinkron), mostantól a **beszélgetések** és a **beállítások/API-kulcsok** is átmennek a laptop és a telefon között, titkosítva (PBKDF2 + AES-256-GCM, a jegyzet-szinkronnal azonos kulcs):

- **Beszélgetések** (`treeaiNotes/{syncId}/chats`): a payload a laptopéval azonos kulcsokkal (`v:2, id, title, titleAuto, model, ownerType, ownerId, createdAt, updatedAt, kind, messages[…], branchedFrom?, pinned, planMode, approvedPlan, compareAgents`), az üzenetek `createdAt`-ja ezredmásodperc. Csak a helyi (TreeBit/TreeByte) beszélgetések, csoportos chat nem. Frissebb nyer (LWW), a törlés sírkő (`{v:2, id, deleted:true}` titkosítva) – a laptop ezt megérti. 850 000 karakternél hosszabb beszélgetés levágva (`truncated:true`).
- **Beállítások** (`treeaiNotes/{syncId}/settings`): a telefon csak a `providers` elemet írja és olvassa (a szolgáltató beállításai és API-kulcsai; a kulcsok a `SecretStore`-ba kerülnek, az AndroidKeyStore-ba). A `mcp` elemet (Connectorok) a telefon nem módosítja, de a laptopét átveszi, ha a szinkron megvan.
- **Kapcsolók**: Beállítások → Szinkron: „Beszélgetések szinkronja” és „Beállítások és API-kulcsok szinkronja”, állapotsorokkal (utolsó szinkron, hiba). A „Most szinkronizálok” gomb mindhármat futtatja (jegyzetek + beszélgetések + beállítások).
- **Firestore-szabály**: nem kell új, a meglévő `treeaiNotes/{syncId}/{doc=**}` a `chats` és `settings` alkolekciókat is engedi.
- **Teszt**: `app/src/test/java/hu/treeai/android/CloudSyncTest.kt` (8 teszt) – közös vektor a laptoppal, payload alak, canon/trim idempotencia, round-trip, LWW, providers payload/apply. Éles kéteszközös szinkron a Sandboxon nem próbálható.

### Fájltípusok (1.0.7)

A fájlmegnyitó szöveglistája bővült: `.bat`, `.cmd`, `.md`, `.ps1`, `.sh`/`.bash`/`.zsh`, `.sql`, `.vue`, `.svelte`, `.scss`, `.c`, `.cpp`, `.cxx`, `.hh`, `.hpp`, `.cs`, `.java`, `.kts`, `.go`, `.rs`, `.rb`, `.php`, `.swift`, `.lua`, `.pl`, `.r`, `.scala`, `.dart`, `.vbs`, `.asm`, `.s`, `.f`/`.f90`, `.cob`, `.pas`, `.groovy`, `.gradle`, `.cmake`, `.properties`, `.proto`, `.graphql`, `.tex`, `.ini`, `.toml`, `.conf`, `.env`, `.log`, Racket/Scheme/Lisp (`.rkt`, `.rktl`, `.scm`, `.ss`, `.lisp`, `.cl`, `.el`, `.clj`, `.cljs`, `.edn`), Haskell, OCaml, F#, Elixir, Erlang, Zig, Nim, V, Solidity, Objective-C, Haxe, Crystal, Julia, Tcl, Awk, `.patch`/`.diff`, `.rst`, `.adoc`, `.org`, `.ipynb`, `.lock`, `.gitattributes`, `.editorconfig`, és név szerint a `Dockerfile`, `Makefile`, `CMakeLists.txt` stb. – ezek a fájlszerkesztőben szerkeszthetők és menthetők. A betűtípusok (`.woff2`, `.woff`, `.ttf`, `.otf`, `.eot`), RAW képek (`.dng`, `.cr2`, `.nef`, `.arw` stb.) és tervezőfájlok (`.psd`, `.ai`, `.xcf`, `.sketch`, `.fig` stb.) egyértelmű magyarázó üzenetet kapnak. Az AI képszerkesztő eszköz, a PDF/.doc/archívum-szerkesztés és az intent-szűrők/MIME-ek bővítése ebben a körben nem készült el.

## Firestore szabályok

A `docs/firestore-rules.txt` tartalmazza a teljes szabálykészletet. Lényege:

- `treeaiRelay/{room}/{doc=**}` – olvasás/írás bejelentkezett (anonim) felhasználónak; a tartalom
  végponttól végpontig titkosított, a szoba a titokból származik;
- `treeaiNotes/{syncId}/{doc=**}` – ugyanígy, a jegyzet-szinkronhoz;
- minden más tilos.
- A csoportos beszélgetések a `treeaiGroups` gyűjteményben ugyanazzal a titkosított dokumentumformátummal működnek, mint a laptopos TreeAI.

---

## Amit a Sandboxon nem lehetett élesben kipróbálni

Ezek a részek lefordulnak és a kód logikája tesztelt, de igazi telefonon/emulátoron nem futottak:

- a TreeD 3D néző valódi készüléken: a közzétett 3D modell betöltése a `treeai-app.web.app/pages/…` címről valódi
  Firebase-en és valódi WebView-ban (WebGL, érintéses forgatás és nagyítás, a néző Forgás/Drót/Közép/PNG/Videó
  gombjai) még nem futott; a lista, a szűrés, a keresés, a rendezés és a megosztási szöveg JVM teszttel fedett,
  a panel kódja lefordul.
- a Játékok panel WebView-ja valódi készüléken: a közzétett játék betöltése a `treeai-app.web.app/pages/…` címről valódi
  Firebase-en és valódi WebView-ban (WebGL a 3D játékokhoz, WebAudio hang, érintés, teljes képernyő) még nem futott;
  a lista, a szűrés, a keresés és a rendezés JVM teszttel fedett, a panel kódja lefordul.
- a teljes felület élőben (Compose képernyők, gesztusok, Quick Chat lebegő ablak, widget) – a Sandboxon
  nincs emulátor és képernyő; az APK-t a GitHub Actions építi, az első igazi indítás a telefonon lesz;
- az app ikon megjelenése a launcheren (a különböző maszkokkal) – az ikonok a laptopos logóból
  generált PNG-k, az adaptív ikon rétegei és a sziluett egy előnézeti lapon ellenőrizve lettek, igazi
  launcherben nem;
- a rendszerasszisztens, a megosztás fogadása, a „+ Note” widget és az értesítések a telefon saját
  rendszerfunkciói;
- a valódi LLM-, időjárás-, kereső-, árfolyam- és helyhívások (a felhasználó saját API-kulcsa és
  engedélyei kellenek);
- a valódi áruházak oldalainak letöltése és a kosár-/fizetési űrlap kitöltése (a HTML-elemzés és a
  kitöltő szkript egységteszttel, szimulált oldalakkal ellenőrzött; az áruházak oldalai és a
  bejelentkezés/ cookie-k a telefonon derülnek ki; a kattintás és az űrlapküldés szándékosan nincs
  a szkriptben);
- az ML Kit OCR futásidő (modell letöltés, magyar ékezetek) és a DOCX-olvasás valódi fájlokon;
- a fájlmegnyitó teljes felülete a telefonon: az ACTION_VIEW/SEND intentek, a rendszer fájlválasztója,
  a PdfRenderer/VideoView/MediaPlayer, a SAF visszaírás és mappa-kiválasztás, a heic/ico dekódolás.
  A logika (formátumfelismerés, ZIP/RAR/7z kibontás mappaszerkezettel, docx/odt/rtf/xlsx/csv olvasás
  és írás, cella-szintű xlsx-frissítés) 16 egységteszttel ellenőrzött; az xlsx-írás valódi Excelben
  nem lett kipróbálva;
- a mappafigyelő SAF-mappaválasztása és a WorkManager 15 perces futása (a logika tesztelt, az
  engedélyek és a háttérkorlátok a telefonon);
- a `generate_image` valódi képszolgáltatással és a külső szolgáltatók (OpenAI, Anthropic, Gemini, NVIDIA
  NIM, Together, Fireworks…) valódi hívása API-kulcs nélkül – a szolgáltatóválasztó logikáját, a
  végpontokat, a modell- és képmodell-listákat, a kulcs kiválasztását és a kérés felépítését a
  `ProvidersTest` ellenőrzi; a kép dekódolása/mentése (BitmapFactory, JPEG/WEBP mentés) és a
  festővászon valódi képernyőn nem futott;
- valódi MCP OAuth-bejelentkezés telefonon: a böngésző megnyitása, a visszatérés a
  `http://127.0.0.1:<port>/callback` címre, az Android böngésző és az app közötti váltás, a
  hozzáférési/refres token valódi `AndroidKeyStore`-os tárolása. A teljes folyamat logikája (felfedezés,
  DCR, PKCE, `state`, token-csere, frissítés, a kérés felépítése) JVM-teszttel (`McpOAuthTest`) és a
  katalógus valódi adatain futó `ConnectorsTest`-tel ellenőrzött, de valódi külső MCP-szerverrel
  (pl. Gmail) a telefonon kell kipróbálni;
- a Connectors katalógus `reachable`/`oauth` állapota a laptopos generáláskor mért adat (a telefon
  nem ellenőrzi újra a végpontokat); a Google-végpontok `manualClient` jelzésűek, ezért beépített kliens
  nélküli buildben (pl. itt a Sandboxon) a felhasználónak saját kliens-azonosítót kell megadnia;
- **valódi Google-bejelentkezés a beépített Google klienssel** (a `GOOGLE_MCP_CLIENT_SECRET` a GitHub
  Secretsben van, a Sandboxon nincs, ezért itt csak a titok nélküli ág futott): a Google engedélyező
  képernyő, a `treeai-connectors` kliens engedélyezett API-jai (Gmail, Drive, Calendar, Docs, Sheets,
  Slides, Tasks, Chat, People), a **Meet és Keep MCP API** Cloud-beli engedélyezése (a kártya leírása
  jelzi), a frissítő token 7 napos lejárata (Testing állapotú consent képernyő → `invalid_grant` →
  újra-bejelentkezés), valamint hogy a Docs-nál kért `drive.readonly`/`drive.file` scope-okkal a Google
  valóban kiadja a tokent. A kliensválasztás, az offline/consent paraméterek és a token törlése
  `invalid_grant`-nál JVM-teszttel ellenőrzött;
- az APK aláírása és frissítése (a CI-ben a valódi kulccsal történik, itt csak debug kulccsal készült);
- a távoli elérés a laptop 0.3.5-tel a telefonról (a titkosítás és a protokoll vektorai egyeznek a
  laptopéval, a hálózati útvonalat a telefonon kell látni);
- a kétirányú távvezérlés telefonos oldala igazi telefonon: a MediaProjection képernyőfelvétel
  engedélykérése és JPEG-kockái, a TreeAiAccessibilityService tényleges kattintása/swipe-ja/Back/Home/
  Legutóbbi appok gombja, a zárt képernyőn (alvó telefon) futó vezérlés és a PIN/feloldás, a háttérben
  futó RelayControlService és az értesítésből nyíló jóváhagyó ablak. A logika (parancs-JSON, koordináta-
  átváltás levélkerettel, frissítési ütemezés, WoL-csomag, jóváhagyás állapotgépe) JVM-tesztekkel
  ellenőrzött; a telefon képernyőjén a laptop képe és a koppintás helye a telefonon derül ki;
- a Wake-on-LAN ébresztés a laptopra a telefonról: a csomag felépítése tesztelt, de a legtöbb Android
  nem támogatja a WoL-küldést, és alvó laptopot a Sandboxon nem lehet ébreszteni.

---

## Változásnapló
### 1.0.23
- TreeAI Live hanghívás: hívás gomb a chat fejlécében, teljes képernyős `LiveScreen` (Compose), folyamatos `SpeechRecognizer`, végpontfelismerés és barge-in (`LiveLogic.kt`, `LiveAudio.kt`), válasz a beszélt nyelven, `TextToSpeech` felolvasás (`LiveTts.kt`), CameraX `PreviewView` + `ImageCapture` előlapi/hátlapi váltással és pillanatképpel a válaszba, kép/fájl melléklet, kihangosítás, némítás, az AI is lerakhat elköszönésre vagy hosszú csendre, napló a chatbe, beállítások (nyelv, TTS-hang, csend, kamera, kihangosítás), `LiveTest.kt` 47 JVM teszt.
### 1.0.20
- A szinkronkör maradéka: bevásárlási profil, projektek, megnyitott fájlok, szerkesztő-dokumentumok, visszavonás-napló, statisztika, MCP OAuth-állapot szinkronja (19 adapter, `MoreForeign` tároló, „Más eszközről” blokk).
- Android-pótlás: `macro_delete`, `browser_history`, `browser_bookmarks`, `sync_now`, `sync_status` AI-eszközök.
### 1.0.16
- Agent-kör: tervkártya jóváhagyással, átírással és lépéspipákkal (`agent/Engine.kt`, `agent/Prompt.kt`, `ui/Home.kt`, `PlanStep.tools`, `Plan.progress`), „Ne kérdezz, csak csináld” (`Settings.justDo`, Csak csináld chip + Beállítások kapcsoló).
- Hosszú távú memória (`agent/Memory.kt`, `data/Db.kt`, `ui/PanelsCore.kt` Memória panel, `Settings.memoryAuto`), memória-szinkron (`sync/CloudMemory.kt`, `Settings.memorySync`), Memória csempe a Hubon.
- Byte-csapat (`agent/Team.kt`, `ui/TeamPanel.kt`, `agent/ToolsTeam.kt`, Csapat csempe), önellenőrzés és újrapróbálás (`agent/Verify.kt`, `Settings.selfVerify`, `Settings.verifyRetries`).
- Feltételes ütemezett feladatok (`schedule/Scheduler.kt` `ScheduleCondition`, `ScheduleItem.condition`, `lastHash`, `lastSkipped`, `lastConditionMet`; feltétel-választó az ütemezés-szerkesztőben, „kihagyva” jelzés a kártyán).
- A telefon mint agent: `agent/ToolsPhone.kt` (8 eszköz), `core/NotifStore.kt` + `TreeAiNotificationListener`, `agent/ToolsJob.kt` (19 eszköz: job_*, macro_record_*, projektek, TreeDocs/TreeSlides), SMS- és naptár-engedély (`AppHost.requestPermission`, `MainActivity`), `AndroidManifest.xml` (WRITE_CALENDAR, SEND_SMS, értesítésfigyelő).
- Költségkeret-figyelmeztetés a chatben; a memória-kinyerő e-mail mintájának javítása; összesen 137 beépített eszköz.
- Tesztek: új `MemoryExtractTest` (8), `CloudMemoryTest` (4), `ScheduleConditionTest` (7), `VerifyTest` (6), `TeamTest` (1); JVM tesztek: 340, 43 fájl, `assembleDebug` zöld.
### 1.0.15
- TreeApps (app-stúdió) a telefonon: `apps/Apps.kt`, `ui/AppsPanel.kt`, `assets/apps-preview.html`; a kezdőképernyő új TreeApps csempéje; saját appok a telefonon (megnyitás, közzététel, visszavonás, link, megosztás, telepítés, törlés) és a közzétett TreeApps listája keresővel.
- TreeApp-kártya a chatben (`core/Cards.kt` `AppCardData`/`parseApp`, `ui/ChatCards.kt` `AppChatCard`, `platformLabel`).
- 11 új eszköz (`agent/ToolsApps.kt`): `create_app`, `build_app`, `install_app`, `list_apps`, `publish_app`, `unpublish_app`, `publish_page`, `unpublish_page`, `list_pages`, `publish_game`, `unpublish_game`; összesen 105 eszköz; folyamatjelzések az `agent/Engine.kt`-ben; az `open_panel` leírása bővült.
- Telefonos közzététel: `pages/Publish.kt` (darabolás, publish/unpublish/remove, hibaüzenetek), `pages/PhonePub.kt` (nyilvántartás), `ui/PublishUi.kt` (`PhonePublishCard`, `WebPreviewDialog`); a Weboldalak és a Játékok panel alján a „Közzététel a telefonról” kártya.
- Az archívum felülete „Csomag” néven (fájlmegnyitó típusfelirat, AI folyamatjelzések, eszközüzenetek).
- Tesztek: új `AppsTest.kt` (14) és `PublishTest.kt` (14); JVM tesztek: 314, 38 fájl, `assembleDebug` zöld.
### 1.0.14
- Kártyák: új `core/Cards.kt` (tiszta Kotlin: `ChartSpec`, `ChartSeries`, `WeatherCardData`, `WeatherDay`, `WeatherNow`, `parseChart`, `chartCard`, `axisBounds`, `fmtAxis`, `fmtValue`, `weatherDesc`, `weatherEmoji`, `longDayName`, `weatherCard`, `parseWeather`, `ratesChartSpec`, `ratesMarkdown`) és új `ui/ChatCards.kt` (`ChatCard`, `ChartCard`, `WeatherCard`); a `ui/Home.kt` a kártyát a `ChatCard`-dal jeleníti meg.
- Eszközök: `agent/Tools.kt` (`weather(tc)` kártyával, Open-Meteo), `agent/ToolsExtra.kt` (`make_chart`, `fxRates` frankfurter.dev-del és tartalékkal), új `agent/ToolsArchive.kt`, új `agent/ToolsAlias.kt`, `agent/Engine.kt` folyamatjelzések.
- Tesztek: új `CardsTest.kt` (15 teszt); JVM tesztek: 286, 36 fájl, `assembleDebug` zöld.
### 1.0.13
- TreeD panel: Hub csempe „🧊 TreeD”, a bal felső menüből is nyílik (`ui/TreedPanel.kt`, `ui/PanelsCore.kt`, `ui/App.kt`).
- `treed/Treed.kt`: a laptopossal azonos `treeaiPages` gyűjtemény, `kind: treed` szűrés, mezők (cím, leírás, verzió, típus, emoji, színek, háromszögszám, méret, owner, közzététel ideje), saját-előre rendezés, kereső, számláló sor, megosztási szöveg, típuscímkék, színértelmezés; a `Pages` / `Games` listákból kiszűrve.
- 3D néző WebView-ban: teljes képernyő, JavaScript/DOM-tárhely/WebGL, érintés, folyamatsáv, Újraindítás, hálózati/HTTP/összeomlás-kezelés magyar üzenettel és újrapróbával, „Böngészőben” gomb.
- Új létrehozás (típusválasztó, prompt a chatbe, vágólap, 8 ötlet), megosztás, link másolása, Frissítés, üres és hibaállapot.
- Tesztek: `TreedTest.kt` (9 teszt); JVM tesztek: 272, 35 fájl, `assembleDebug` zöld.
### 1.0.12
- Játékok panel: Hub csempe „🎮 Játékok”, a bal felső menüből is nyílik (`ui/GamesPanel.kt`, `ui/PanelsCore.kt`, `ui/App.kt`).
- `games/Games.kt`: a laptopossal azonos `treeaiPages` gyűjtemény, `kind: game` szűrés, mezők (cím, leírás, verzió, mód, műfaj, emoji, színek, owner, közzététel ideje), saját-előre rendezés, kereső, számláló sor, megosztási szöveg, színértelmezés.
- Játék WebView-ban: teljes képernyő, JavaScript/DOM-tárhely/WebAudio, érintés és egér, folyamatsáv, hálózati/HTTP/összeomlás-kezelés magyar üzenettel és újrapróbával.
- Új létrehozás (prompt a chatbe, vágólap, 8 ötlet), megosztás, Frissítés, üres és hibaállapot.
- Tesztek: `GamesTest.kt` (8 teszt); JVM tesztek: 263, 34 fájl, `assembleDebug` zöld.
### 1.0.11
- TreeDocs és TreeSlides a telefonon: Hub csempe „📄 TreeDocs” és „📊 TreeSlides”, a bal felső menüből nyílnak (`ui/DocsPanel.kt`, `ui/PanelsCore.kt`, `ui/App.kt`).
- Natív TreeDocs/TreeSlides tár (`studio/StudioDocs.kt`): a laptopossal azonos zip+JSON+kép formátum (document.json / presentation.json + assets/), data URI csomagolás, dokumentum és diasor létrehozása/mentése/betöltése/listázása, dia szerkesztése és mozgatása, importálás, távoli példány alkalmazása, titkosított boríték.
- TreeDocs: WYSIWYG szerkesztés WebView-ban gombsorral, mentés, átnevezés, törlés, Nyomtatás / PDF, megosztás fájlként, importálás.
- TreeSlides: diák lapozása, teljes képernyős lejátszás, bélyegképek, dia szerkesztése (cím, alcím, felsorolás, jegyzet), dia hozzáadás/törlés/mozgatás, a laptopos témák és elrendezések (diagram Canvas-rajzzal), Nyomtatás / PDF, megosztás, importálás.
- Titkosított szinkron (`sync/CloudDocs.kt`): `treeaiNotes/{syncId}/docs` (+ `docchunks/{id}~c<i>` a nagy, képes dokumentumok darabjai), AES-256-GCM, frissebb nyer, törlés jelölővel; a Beállítások „Minden szinkronizálása” gombja is szinkronizálja (`docsSyncAt` / `docsSyncError` a beállításokban).
- Gyorsítás: a `CloudNotes.key` PBKDF2 kulcslevezetés gyorsítótárazva.
- Tesztek: `DocsTest.kt` (12 teszt, köztük a nagy boríték darabolása és összefűzése); JVM tesztek: 255, 33 fájl, `assembleDebug` zöld.
### 1.0.10
- Weboldalak panel (WebPages): a `treeaiPages` gyűjtemény közzétett oldalai kártyákon (cím, verzió, leírás, nyilvános cím, állapotsor), Megnyitás / Előnézet (WebView) / Link másolása / Megosztás, Frissítés, magyar hiba- és üres állapot.
- Saját oldalak elöl: a tulajdonos a szinkronkódból számolt azonosító (`sha256("treeai-pages|" + kód)` első 24 hex), a mások oldalai „közzétett” jelvénnyel.
- Új létrehozás a Weboldalak panelen: 6 koppintható ötlet (Kertinapló, Névjegykártya, Esküvői meghívó, Receptgyűjtemény, Portfólió, Szülinapi meghívó), „Mit építsen?” mező, **Prompt a chatbe** (a beírómezőbe teszi a kész utasítást és bezárja a panelt) és **Vágólapra** gomb; a kártya kiírja, hogy az oldalt a laptopos TreeAI építi meg és teszi közzé.
- **Csoportos chat a telefonon** (`sync/GroupRooms.kt`, `sync/GroupHub.kt`, `agent/GroupAi.kt`, `ui/GroupUi.kt`, `ui/Home.kt`, `TreeApp.kt`): a laptopos titkosított protokollal (`treeaiGroups`) működő csoportos chat felület – csoport létrehozása és meghívókód megosztása, csatlakozás kóddal, tagok listája, kódújítás, tag eltávolítása, kilépés, 3/20 másodperces szinkron és értesítés, AI-válasz `@Bit`/`@Byte`/`@ai`/`/ai` megszólításra, keresés és kép/PDF export a csoportos beszélgetésen (a küldő nevével).
- **Tesztek**: `PagesTest.kt` (5 teszt), `GroupRoomsTest.kt` (8 teszt, memóriabeli Firestore-ral); JVM tesztek: 243, 32 fájl, `assembleDebug` zöld.
### 1.0.9
- Keresés a beszélgetés üzenetei között (ékezet- és kisbetű-független, küldő névre is csoportos chatben, találat-számláló, előző/következő, kiemelés és odagördülés).
- Beszélgetés mentése A4-es, szöveges PDF-be (saját `PdfDocument`, Letöltések/TreeAI, legfeljebb 60 oldal); a kép (PNG) export mellé.
- `ChatPdfLayoutTest.kt` (5 teszt), `ChatSearchTest.kt` (6 teszt); JVM tesztek: 230, `assembleDebug` zöld.
### 1.0.8
- Fájlok panel: mappafa, több projekt (SAF mappaválasztóval), kereső, típus szerinti megnyitás.
- WebView előnézet: HTML, Markdown, SVG a fájlmegnyitóban és a szerkesztőben, élő frissítéssel.
- `regenerate_image` AI eszköz, közbeszólás (steering), chatenkénti gondolkodási szint (chat fejléc és Quick Chat).
- `PreviewTest.kt` (9 teszt); JVM tesztek: 219, `assembleDebug` zöld.

### 1.0.6
- **Google Workspace Connectors**: a katalógusba bekerült a hat hiányzó hivatalos Google MCP szerver
  (Docs, Sheets, Slides, Tasks, Meet, Keep) a Google végpontjával és a hirdetett scope-okkal
  (`documents` + `drive.readonly`/`drive.file`, `spreadsheets`, `presentations`, `tasks`, `meetings`,
  `keep`), `manualClient` jelöléssel; a meglévő öt (Gmail, Drive, Naptár, Chat, Névjegyzék) mellett mind
  a tizenegy kiemelt, és a „Google Workspace (11)” gyűjtemény-chip alá került (a kereső a gyűjtemény
  nevére is talál). A katalógus 3 974 bejegyzés (234 kézi + 3 740 registry), 1 647 OAuth-os (1 492 DCR,
  155 saját/beépített kliens), 225 API-kulcsos, 2 102 kulcs nélküli, 44 kiemelt, 15 kategória.
- **Beépített Google OAuth kliens** (`mcp/McpOAuth.kt`, `app/build.gradle.kts`): `GOOGLE_MCP_CLIENT_ID`
  (alapérték a `treeai-connectors` kliensé) és `GOOGLE_MCP_CLIENT_SECRET` a buildbe (`BuildConfig`), a
  titok a GitHub Secretsből; ha megvan, a Google-os Connectorok „Csatlakozás Google-fiókkal” gombbal,
  kliens-azonosító űrlap nélkül indulnak; a „Saját kliens” opció megmarad (`useOwnClient`), és a
  „Beépített Google kliens” gombbal visszaváltható. Titok nélküli buildben a régi űrlap jelenik meg.
- **Google-os bejelentkezés**: `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`,
  `resource` nélkül; a scope-ok a katalógusból (`oauth.requestScopes`); a visszatérési cím a
  `http://127.0.0.1:<port>/callback`. `invalid_grant`/`invalid_client` esetén a tárolt token törlődik és
  újra kell jelentkezni (a Testing consent képernyő miatt 7 nap után lejárhat a frissítő token).
- **Meet és Keep**: a kártyákon figyelmeztetés, hogy a Google Cloud projektben (APIs & Services →
  Library) engedélyezni kell a Meet MCP API-t, illetve a Keep MCP API-t, különben a csatlakozás hibát ad.
- **Tesztek**: `ConnectorsTest` (14, +4), `McpOAuthTest` (23, +7); a teljes JVM készlet 190 teszt.

### 1.0.5
- **Connectors katalógus** a Beállítások → MCP fül alapnézetében: 3 968 távoli MCP-alkalmazás (228 kézi +
  3 740 MCP Registry), magyar cím/leírás/kategória, 15 kategória, 37 kiemelt, kereső ékezet nélkül,
  kategória- és hitelesítés-szűrők, állapotjelzés, „Több megjelenítése” lapozás; a régi kézi MCP-k és az
  űrlap a „Helyi szerverek” nézetben maradt.
- **Valódi MCP OAuth 2.1** (`mcp/McpOAuth.kt`): felfedezés (`oauth-protected-resource` →
  `oauth-authorization-server` / OpenID), dinamikus ügyfél-regisztráció, PKCE S256, `state`, helyi
  `127.0.0.1` callback-szerver (magyar visszajelző oldal), kód-csere, token-tárolás a `SecretStore`-ban,
  lejárat előtti frissítés, 401-nál egyszeri újrapróbálás; saját kliens-azonosító/titok a nem DCR-es
  szolgáltatókhoz; API-kulcsos és kulcs nélküli szerverek.
- **`SecretStore`**: a szolgáltatókulcsok, MCP-tokenek, kliens-titkok és API-kulcsok egységes, titkosított
  tárolója (a régi beállításfájlban lévő kulcsok átköltöznek).
- **Képszerkesztés a festővel** (`paint/PaintModel.kt`, `ui/PanelsNotes.kt`): megnyitott/generált kép
  szerkesztése ecsettel, radírral, vonallal, téglalappal, ellipszissel, színekkel és egyéni hex színnel,
  vastagsággal, visszavonással; mentés az eredeti formátumba (PNG/JPEG/WEBP), „Mentés másként” SAF-fal,
  „Kép a chatbe”; „🎨 Szerkesztés a festőben” a megnyitott képből.
- **Generált kép a chatben**: a kész kép kártyaként jelenik meg „🎨 Megnyitás a festőben” gombbal.
- **Több szolgáltató és modell** (`llm/Providers.kt`): 16 szolgáltató kész végponttal és modelllistával
  (OpenAI, Anthropic, Gemini, DeepSeek, Groq, OpenRouter, Mistral, xAI, NVIDIA NIM, Together, Fireworks,
  Cerebras, Perplexity, Ollama, LM Studio, egyéni), szolgáltatónként tárolt kulcsok, `szolgáltató|modell`
  hivatkozás a globális és a chatenkénti választóban, több szolgáltatós képgenerálás (OpenAI
  `gpt-image-1`/`dall-e-3`, Gemini `gemini-2.5-flash-image`, NVIDIA NIM FLUX, Together/Fireworks/OpenRouter),
  külön választható kép szolgáltató és képmodell a Beállításokban és a Festés panelen.
- **Tesztek**: `ProvidersTest` (13), `ConnectorsTest`, `McpOAuthTest` (16), `PaintModelTest` (7).

### 1.0.4
- Firebase-zár a beépített `treeai-app` projektre.
- Chatenkénti modellválasztás a fő chatben és a gyors chatben, modellprecedencia és válaszmodell-naplózás.
- Csoportos chat meghívókóddal a `treeaiGroups` Firestore-szerkezetben; PBKDF2-HMAC-SHA256 (210 000 iteráció) és AES-256-GCM.
- Teljes kétirányú távoli vezérlés: `k`/`f` relay-fogyasztó foreground service, telefonos jóváhagyó Activity, MediaProjection JPEG-kockák, AccessibilityService parancs-végrehajtás, biztonságos Download/TreeAI fájlátvitel és használható laptop-vezérlő panel.
- A JVM tesztkészlet 132 tesztre bővült; a `RemoteControlTest` és a `RemoteControlExtendedTest` a parancs-JSON-t, a koordináta-átváltást (a levélkeretet is beszámító `fitPoint`), a frissítési ütemezést és a WoL-csomagot ellenőrzi.
- A laptop-vezérlő panelen a koppintás és a hosszú nyomás annak a pontnak a koordinátáját küldi, ahova a felhasználó ért (nem a kép közepét), a képarány miatti fekete sávokat is beszámítva.
- A csoportos protokoll, normalizálás, titkosítás, összefésülés, AI-trigger és modellprecedencia JVM-tesztekkel lefedve.

### 1.0.3
- **Helyi fájlmegnyitás és szerkesztés**: a TreeAI megnyitja a szöveg/kód, kép, PDF, dokumentum
  (docx, doc, rtf, odt), táblázat (xlsx, xls, csv, tsv), prezentáció (pptx), hang, videó és archívum
  (zip, rar, 7z) fájlokat – a Fájlok panel „Fájl megnyitása a TreeAI-val” gombjáról, a Megnyitott
  fájlok panelről, vagy a rendszer „Megnyitás ezzel” / „Megosztás” lapjairól (ACTION_VIEW/SEND).
- **Formátumonkénti nézetek**: szöveg/kód/SVG szerkesztő mentéssel; docx/odt/rtf bekezdés-szerkesztő;
  csv/tsv és xlsx táblázat (lapfülek, cellák szerkesztése, mentéskor csak a módosított cellák íródnak
  vissza); pptx diák; kép nagyítással/csippentéssel; beépített PDF néző (PdfRenderer, lapozás, zoom);
  hang- és videólejátszó; archívum tartalomjegyzék mappákkal, kibontás SAF mappába és a kibontott
  tartalom mentése ZIP-ként.
- **AI**: `opened_file`, `read_opened_file`, `write_opened_file` eszközök; a megnyitott fájl a chat
  kontextusában („📂 Megnyitva: …” jelzés a Kezdőképernyőn, „Megnyitott fájl” szakasz a
  rendszerpromptban); „AI szerkesztés” gomb a megnyitott fájlból a chatbe; OCR képre és PDF-re.
- **Könyvtárak**: Apache Commons Compress 1.27.1 + XZ 1.10 (7z), junrar 8.1.2 (rar),
  androidx.documentfile 1.0.1 (SAF mappák).
- **Tesztek**: `FileOpenSupportTest` (16 teszt), összesen 115 egységteszt.

### 1.0.2
- A CloudNotes szinkron címét és törzsét AES-256-GCM-mel titkosítja, PBKDF2-HMAC-SHA256 kulcsszármaztatással és közös cross-language borítékformátummal; plaintext `title`/`body` mező nem kerül felhőbe.
- A régi 1.0.1-es plaintext jegyzetek visszafelé olvashatók és a következő szinkronkor titkosítva migrálódnak; az 1.0.1 kliens az új formátumot nem olvassa.
- Determinisztikus LWW konfliktusfeloldás és törlés-tombstone kezelés, Firestore updateTime előfeltétellel a vak felülírások elkerülésére.
- A `android.yml` feltöltés után törli a kiadás korábbi `TreeAI-Android-*.apk` fájljait, hogy mindig csak a legfrissebb APK legyen ott (a laptopos `.exe`-hez, `latest.yml`-hez és `.blockmap`hez nem nyúl).
- Android verzió 1.0.2; új CloudNotes cross-language és LWW unit tesztek.

### 1.0.1
- **Bevásárlás több áruházból**: áruház-semleges termékadat-kinyerés (JSON-LD, Open Graph, microdata),
  13 ismert áruház + általános útvonal, keresés több áruházban, kosár, összesítő kosárkártya a chatben
  és a Bevásárlás panelen (áruházanként: termék, márka, ár, mennyiség, részösszeg, kiszállítás,
  végösszeg; pénznemenkénti végösszeg), titkos kártya-/szállítási adatűrlap (AndroidKeyStore +
  AES-256-GCM, az AI nem látja), fizetési űrlap kitöltése a beépített böngészőben kattintás és
  beküldés nélkül – fizetés előtt megáll.
- **Elágazás és kép-export**: új beszélgetés bármely üzenettől (az eredeti megmarad), a beszélgetés
  vagy egy üzenet mentése PNG-ként a Képek/TreeAI mappába.
- **OCR**: szkennelt PDF (első 8 oldal) és kép szövegének kiolvasása az offline ML Kit motorral;
  DOCX-olvasás a Fájltudásba; `ocr_file` eszköz.
- **Mappafigyelő**: SAF-fal kijelölt mappa figyelése (WorkManager, 15 perc), új/módosított fájlokra
  háttérfeladat a kiválasztott ügynökkel, utasítás és fájlminta, futáslista, ki-/bekapcsolás.
- **Visszavonás**: pillanatkép a fájl- és szerkesztési műveletek előtt (`write_file`, `delete_file`,
  `note_update`, `fk_write`, szerkesztő mentés), „Visszavonás” a művelet-kártyán, `undo_list` /
  `undo_last` eszköz.
- **Új eszközök** (35): bevásárlás (10), OCR, fájl/jegyzet/Fájltudás/emlék/feladat/makró műveletek,
  undo, figyelők, `fx_rates` (EKB-árfolyamok), `route_plan` (Google Térkép útvonal), `generate_image`
  (OpenAI-kompatibilis képvégpont, „Képmodell” beállítás).
- **Költség**: beépített árlista és válaszonkénti költségbecslés (a havi keret figyelmeztetéseihez).
- **Új app ikon**: a laptopos TreeAI logója (legacy mipmap, kerek ikon, adaptív ikon gradient zöld
  háttérrel és biztonságos zónás előtérrel), a „+ Note” widget logója és az értesítési kis ikon is a
  logóból készült.
- **Tesztek**: 7 új tesztfájl (Shop, Pricing, Watchers, Undo, DocParse, ChatImage, Branch).

### 1.0.0
- Első kiadás: teljes Android app külön kódbázison, saját verziózással.
- TreeBit/TreeByte (Bit és Byte beépítve), több beszélgetés, saját memória és munkaterület, több üzenet
  egymás után, látható művelet-kártyák, fájlok a chatben, terv mód, háttérfeladatok, Bit → Byte delegálás,
  makrók, ütemezett feladatok, globális keresés, prompt-könyvtár, statisztika és havi keret, MCP.
- Jegyzet (Markdown eszköztár, formázott előnézet), Festés, Fájltudás a jobb oldali panelen.
- Távoli elérés a laptop 0.3.2-höz (LAN + titkosított Firebase átjáró), párosítás kóddal.
- „+ Note” widget és jegyzet-szinkron a Firestore-ba.
- Rendszerasszisztens, megosztás TreeAI-nak, Quick Chat, értesítések, hangbevitel és felolvasás.
- Frissítés a GitHub Releases-ből, APK a laptop kiadásában, GitHub Actions workflow, egységtesztek.
