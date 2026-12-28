# TreeAI

Helyi, asztali AI-munkatársak Windowsra: **TreeBit** mindenes asszisztens és **TreeByte** önálló ügynökök, mindegyiknek saját memóriájával, saját böngészőjével, munkaterületével és eszközeivel. Alapból két beépített ügynök van: **Bit** (TreeBit) és **Byte** (TreeByte). Az adatok a gépeden maradnak, a felület nyugodt, Cherry Studio-s hangulatú (világos, sötét és rendszer témával), jobb szélén függőleges panelsávval.

![TreeAI nyitóképernyő](artifacts/01-start.png)

## Indítás

```bash
npm install
npm start          # Electron app indítása
npm test           # füstteszt + modulönteszetek (nem kell hozzá Electron)
npm run dist       # Windows telepítő (NSIS, x64) készítése – Windows alatt ajánlott
npm run publish:update  # a letöltő oldal (release/: HTML + version.json) és a GitHub Release feltöltési útmutatója a kész dist/ mellé
```

A **telepítő (.exe) és az automatikus frissítés forrása a GitHub Releases** (`https://github.com/Noel-Mtf/treeai/releases`), a **letöltő oldal** pedig a **treeai-app.web.app**-on van (`https://treeai-app.web.app/treeai/` – a `treeai-app` Firebase projekt Hostingja, rajta csak HTML és `version.json`). A Hosting ingyenes (Spark) csomagja nem engedi az `.exe` feltöltését, ezért került a telepítő a GitHub Releases-re. A kiadás lépései – és hogy mit kell tenni a forráscsomaggal, hogy `.exe` legyen belőle – lent, a „Telepítő (.exe) kiadása – GitHub Releases és letöltő oldal a treeai-app.web.app-on” fejezetben vannak.

- Követelmény: Node.js 20+ és npm. A `dist` az `electron-builder`-t használja; az ablakikon `build/icon.png`, a Windows ikon és a telepítő ikonja `build/icon.ico`. A frissítési csatorna beépített beállítása a `package.json` → `build.publish` (provider `github`, owner `Noel-Mtf`, repo `treeai`, `releaseType: release`, `channel: latest`) – ez kerül az `app-update.yml`-be, és a telepített app a GitHub Releases legutóbbi kiadásából frissül (`https://github.com/Noel-Mtf/treeai/releases/latest`). Egyéni (generic) kiszolgáló a Beállítások → Névjegy → „Egyéni frissítési kiszolgáló címe” mezőben adható meg (vagy futásidőben a `TREEAI_UPDATE_URL` környezeti változóval); a `TREEAI_UPDATE_URL` a buildre nincs hatással, csak figyelmeztet.
- **Első indításkor** egy üdvözlő ablak fogadja („Üdvözöl a TreeAI”): mi a Bit és a Byte, hogyan kérdezhető az időjárás a pontos helyzet alapján, hogy API kulcs nélkül is működik minden demó módban, és hogy látszik minden lépés a chatben; innen egy kattintással a Beállítások → Modell fülre is lehet lépni. A „Kezdjük el” gomb után többé nem jelenik meg.
- Első indításkor **demó módban** fut: minden funkció kipróbálható API kulcs nélkül, beépített mintaválaszokkal és generatív demóképekkel. Valódi modellhez a bal alsó fogaskerék → **Beállítások → Modell**: válassz szolgáltatót, add meg az alap URL-t, a modellt és az API kulcsot. A kulcsot a rendszer titkosított tárolója (Electron safeStorage) őrzi.
- **Szolgáltatók**: OpenAI, Anthropic Claude (natív Messages API), Google Gemini (natív Gemini API), DeepSeek, Groq, Mistral, xAI Grok, OpenRouter, Ollama (helyi modellek), és bármilyen OpenAI-kompatibilis egyéni végpont (LM Studio, vLLM…). A „Kapcsolat tesztelése” és a „Modellek lekérése” gomb a megadott kulccsal kérdezi le a szolgáltatót, és a listából választható a modell.
- A képfestőhöz külön **Képmodell** mező tartozik (pl. `gpt-image-1`, `dall-e-3`); ha üres, a `gpt-image-1`-et használja.
- A beszélgetés alján a beírómező **token-becslést** mutat („≈ N token”) – hozzávetőleges, kb. 3,5 karakter/token aránnyal, nem pontos számlálás.

## Mi működik (ellenőrizve)

Minden alábbi pont átment az automatikus felületi teszten (`scripts/uitest.js`, Electron + Playwright, Xvfb alatt) vagy a modulönteszteken (`npm test`). Ahol csak demó módban vagy helyi mock szerverrel lett kipróbálva, azt jelöljük.

### Beszélgetések, ügynökök

- **TreeBit** (mindenes asszisztens) és **TreeByte** (önálló munkatárs) ügynökök; a bal oldali sáv tetején a **TreeBit / TreeByte** váltóval lehet köztük váltani, alatta kereshető lista.
- **Két beépített ügynök**: `Bit` (TreeBit, 🤖) és `Byte` (TreeByte, 🦊). A korábbi példaügynökök (Menta, Bagoly, Hangya, Toll) már nem jönnek létre alapból; a régi adatmappában lévő ilyen azonosítójú ügynökök automatikusan Bitre, illetve Byte-ra kerülnek át (a hozzájuk tartozó beszélgetésekkel együtt). Minden további ügynököt a bal felső **+** gombbal lehet létrehozni.
- Minden ügynöknek és csoportnak **több beszélgetése** lehet, minden beszélgetés helyben, JSON-ban mentődik. Beszélgetés átnevezése, törlése, új beszélgetés (Ctrl+N).
- Ügynök létrehozása és szerkesztése: név, leírás, emoji avatár **emoji választóval**, vagy feltöltött kép, amit az app **négyzetre vág** (vágófelület). Képességek (fájlok, böngésző, parancssor, jegyzetek, titkok, csapatmunka), hozzáférési mód.
- **Memória**: minden ügynöknek saját, szerkeszthető memóriája (hozzáadás, szerkesztés, törlés); a modell beszélgetés közben is bővítheti (`memory_add`).
- **Válasz újragenerálása**: az utolsó válasz alatt „Újra” gomb – ugyanarra a kérdésre új választ készít, a kérdést nem duplikálja.
- **Csoportok**: több Byte közös beszélgetése, vezetővel; a válaszadó `@név` megjelöléssel vagy a vezetővel választható; a csoport tagjai részfeladatot adhatnak egymásnak (`delegate_task`), közös jegyzetet írhatnak.
- **Beszélgetés-keresés az oldalsávon**: a „Beszélgetés keresése…” mező az összes beszélgetés címében és szövegében keres, találati listát mutat (ügynök, üzenetszám, előnézet); kattintásra megnyitja a beszélgetést. Ha nincs találat, azt írja: „Nincs találat”.

### Üzenetek: szerkesztés, újraküldés, összehasonlítás, export, fordítás

- **Szerkesztés és újraküldés**: a saját üzenet alatt „Szerkesztés” – a szöveg módosítható, és a válasz újra elkészül (a módosított üzenet „módosítva” jelzést kap).
- **Összehasonlítás**: a felső sáv „Összehasonlítás” gombjával több ügynök válaszol ugyanarra a kérdésre, egymás után, külön színnel jelölve; a mód csak ahhoz a beszélgetéshez mentődik, amelyikben bekapcsolták (a „Kikapcsolás” gombbal bármikor leállítható), és az új beszélgetés nem örökli – így minden más beszélgetésben pontosan egy ügynök válaszol.
- **Export Markdownba** (Ctrl+Shift+E): a beszélgetés `.md` fájlként az adatmappa `exports` mappájába kerül, az útvonalat a felület kiírja.
- **Fordítás** (Ctrl+Shift+T): külön ablakban, 33 nyelv közül választva, nyelvcsere gombbal; az eredmény másolható vagy a beírómezőbe illeszthető. Valódi fordításhoz valódi modell kell (demó módban jelzi, hogy a Beállításokban kell szolgáltatót választani).

### Tudásbázis

- A **Tudás** fülön tudásbázis hozható létre (név, leírás), és dokumentumok adhatók hozzá: beillesztett szöveg, vagy fájl – `.txt`, `.md`, `.csv`, `.json`, `.pdf`, `.docx` (max. 15 MB). A PDF és a DOCX szövegét az app maga nyeri ki.
- A szöveg kb. 1000 karakteres, átfedő darabokra bomlik, és kereshetően tárolódik. A „Próbakeresés” mező azonnal mutatja a találatokat; a beszélgetésben az ügynökök a `kb_search` eszközzel keresnek, és a válaszban a dokumentum címére hivatkoznak.
- A keresés ékezet nélkül is talál (pl. „paradicsom” megtalálja a „paradicsom”-os szöveget), előtag-egyezéssel.

### Snippetek és parancspaletta

- **Snippetek**: 6 beépített sablon (összefoglalás, javítás, fordítás stb.), saját snippet létrehozása, szerkesztése, törlése; beszúrás a beírómezőbe a snippet gombbal vagy a parancspalettából.
- **Parancspaletta** (Ctrl+K): ügynökök, csapatok, beszélgetések, jegyzetek, snippetek és műveletek (új beszélgetés, beállítások, panelek, export, összehasonlítás, tudásbázis, fordítás) egy helyen, gépelésre szűrve.

### Webes keresés és oldalolvasás

- A **Beállítások → Webes keresés** részben választható kereső: beépített (kulcs nélkül, korlátozott), Tavily, Brave Search, Serper (Google) vagy saját SearXNG – a kulcsot a titkos tároló őrzi.
- Az ügynökök a `web_search` és a `web_fetch` eszközzel keresnek a weben és olvasnak be oldalakat; a válaszban a találatok címe és a forrás linkje is megjelenik. A `web_fetch` a HTML-t szöveggé alakítja, és csak a hasznos részt adja a modellnek.
- Demó módban a beépített kereső és a valódi oldalolvasás is működik (hálózat kell hozzá).

### Több üzenet, lépéskártyák és fájlok a chatben
- **Az AI több üzenetet írhat egymás után**, ahogy egy munkatárs: a `send_message` eszközzel köztes üzeneteket küld (a 48 eszköz között van, minden TreeBit és TreeByte eléri, a Quick Chatben is). A rendszerprompt kéri, hogy munka közben minden lépés előtt rövid mondatban írja le, éppen mit fog tenni, és csak a végén adja a záró választ. A köztes üzenetek a chatben önálló buborékként jelennek meg (nem hoznak létre lépéskártyát), a sorrend: narráció → lépéskártya → következő narráció → … → záró válasz. Demó módban az „Írj több üzenetben!”, „több részletben”, „mint egy munkatárs” kérésekre 3 üzenet érkezik (két `send_message` + záró válasz); valódi modellnél ugyanezt az eszközt hívja, ha a feladat indokolja.
- **Minden lépésnél látszik, mit tesz.** Minden eszközhívás kártyát kap a chatben: állapotjelző ikon (fut / kész / hiba), címke, rövid részlet (pl. fájl neve, minta, parancs). A kártya fejére vagy a „Megnyitás” pirulára kattintva megnyílik a hozzá tartozó nézet: böngésző → Böngésző panel, szerkesztő (`editor_*`) → „+ File”, `fk_*` → Fájltudás, `write_file`/`read_file`/`list_files`/`import_file`/`screen_screenshot` → Fájlok, `note_*` → Jegyzetek, `kb_search` → Tudásbázis, `memory_*` → a kiválasztott ügynök Memóriája, `task_*`/`delegate_task`/`message_agent`/`share_page` → Feladatok. A kártya jobb szélén a nyílra kattintva a részletek (argumentumok, eredmény) nyílnak és záródnak; a `screen_screenshot` kártya a képet is megnyitja a Fájlok panelen.
- **Parancsfuttatás**: a `run_shell` kártya alapból nyitva van, és a terminál ikonnal jelölt sorban mutatja a lefuttatott parancsot, alatta a kimenetet (kilépési kód, stdout/stderr). Futás közben a kimenet élőben töltődik a kártyára (`shell:output` esemény), így nem kell a végére várni.
- **Böngészés közben élő kép**: amíg a `browser` lépés fut, a főfolyamat 800 ms-onként képernyőképet készít az ügynök böngészőjéről (`webContents.capturePage()`, max. 320 px széles JPEG), és a kártya „Élő kép a böngészőből…” helyén megjeleníti; a lépés végén még egy utolsó kép készül. Ugyanez a kép a Quick Chat lépéssorában is látszik. Ha a böngésző panel közben nincs megnyitva (nincs webview), a kártya azt írja: „Ehhez a lépéshez nem készült kép”.
- **Fájlok kiadása a chatben**: ha az ügynök fájlt készít vagy szerkeszt (munkaterületi fájl, Fájltudás fájl, szerkesztő dokumentum, kép), a következő üzenetében fájlkártya jelenik meg: típus ikon, név, típus + méret + útvonal, és három gomb: **Megnyitás** (a megfelelő nézetben: Fájlok / Fájltudás / „+ File”), **Mentés…** (mentési párbeszéd, alapból a Dokumentumok mappába ajánlja fel a nevet), **Mappa** (megjelenítés az intézőben). Ez a főablak chatjében és a Quick Chatben egyaránt működik, TreeBitnél és TreeBytenál is (Bitnél a munkaterületi fájlok és a Fájltudás/szerkesztő, Byte-nál mindez + képernyőképek).
- A `send_message` kivételével minden eszközhívás kártyát kap, tehát a napló teljes: akkor is látod, mit tett, ha a válasz szövege rövid.

### Helyzet, időjárás, útvonal és árfolyam – kártyás válaszok a chatben

- **Helyadat-hozzáférés (GPS) engedélyezése**: a **Beállítások → Hely** fülön kapcsoló (`Helyadat-hozzáférés engedélyezése`), mód (`Kérdezzen engedélyt` / `Azonnal adja meg`), „Helyzet meghatározása most”, „Hely törlése”, és kézi hely név szerint (pl. Budapest, Bécs – találatokkal, ha több város illik). A fül kiírja az engedély állapotát, a jelenlegi helyet és annak forrását. Ha a hozzáférés nincs engedélyezve, az első helyhez kötött kérdésnél a megszokott jóváhagyási kártya jelenik meg („Helyadat-hozzáférés”, a TreeAI a helyzetedet kéri…), alapból bejelölt „Engedélyezem tartósan a helyadat-hozzáférést” négyzettel; egy kattintás után többé nem kérdez, a fülön bármikor kikapcsolható.
- **Honnan tudja a helyet?** Windowson a rendszer helyszolgáltatásából (PowerShell + `Windows.Devices.Geolocation`, ha a helyszolgáltatás be van kapcsolva); ha az nem érhető el, a hálózati helyből (ipwho.is, város szint), végül a beállított kézi helyből. A kártyán és a Beállításokban látszik, melyik forrásból származik („pontos helyzet (Windows helyszolgáltatás)”, „hálózati hely (város szint)”, „beállított hely”). A helyadat a gépen marad, csak a koordináták mennek a nyílt szolgáltatásokhoz; API-kulcs egyikhez sem kell.
- **Időjárás-kártya (Siri/Gemini stílus)**: „Milyen az időjárás most a pontos helyzetem alapján?” (vagy „Milyen az idő Bécsben?”) – az `weather_forecast` eszköz Open-Meteo adatokat kér (mostani idő, hőérzet, páratartalom, szél, csapadék, napkelte/napnyugta, levegőminőség és UV az air-quality API-ból, 12 órás óránkénti bontás, 3 vagy 5 napos előrejelzés). A válasz alatt kártya jelenik meg: nagy hőmérséklet és időjárás-emoji, hely és forrás jelvénye, adatsorok, óránkénti sor és napok listája. Ha a hálózat nem érhető el, a kártya egyértelműen „minta adat” jelvénnyel jelenik meg, hogy a felület így is kipróbálható legyen.
- **Útvonaltervezés Google Maps linkkel**: „Hogyan jutok el Bécsbe?” – a `route_plan` a kiindulópontot a helyzetedből veszi (vagy megadott „innen” helyből), a célt név szerint keresi, az útvonalat az OSRM nyilvános szolgáltatásával számolja (autó, gyalog, kerékpár, tömegközlekedés – utóbbi az autós útvonal alapján becsült idővel). A kártyán a két végpont (a forrással), távolság, becsült menetidő és egy **„Útvonal a Google Mapsben”** gomb van, amely új lapon nyitja a Google Maps útvonaltervezőt. Ha az OSRM nem érhető el, légvonalból becsül, és ezt a kártya jelzi.
- **Árfolyamok diagrammal és táblázattal**: „Mennyi az árfolyam?” / „EUR árfolyam HUF, USD” – az `fx_rates` az Európai Központi Bank napi árfolyamait (frankfurter.dev) kéri le az elmúlt 14 napra (vagy a kért időszakra), a válaszban Markdown-táblázat (napi árfolyam, változás) és vonaldiagram-kártya jelenik meg.
- **Diagramok bármiről**: a `make_chart` eszköz vonal-, oszlop- vagy kördiagramot készít a megadott számokból („Készíts diagramot: 10, 20, 35, 28”, hónapnevekkel is), a felület saját SVG-diagramként rajzolja ki (`.chart-card`, tengelyek, rácsvonalak, jelmagyarázat, értékek). A Markdown-válaszokban a `chart` kódblokkban megadott JSON is ugyanígy diagramként jelenik meg, így valódi modell is tud diagramot adni a szövegébe ágyazva.
- **Táblázatok**: a Markdown-táblázatok a chatben (és a Quick Chatben is) formázott táblázatként jelennek meg. A Quick Chatben ugyanezek a kártyák kompakt méretben látszanak.
- **Eszközök**: `get_location`, `weather_forecast`, `route_plan`, `fx_rates`, `make_chart` – minden TreeBit és TreeByte eléri, a Quick Chatben is. A helyhez kötött eszközök a helyadat-engedély szerint működnek; a hálózati hívásoknak nincs külön kulcsuk.

![Időjárás-kártya](artifacts/55d-weather-card.png)
![Útvonal-kártya](artifacts/55e-route-card.png)
![Árfolyam diagrammal és táblázattal](artifacts/55f-fx-chart.png)
![Diagramkártya](artifacts/55b-chart-card.png)

### Quick Chat és TreeAI Bot (Kimi Pet-szerű asztali kisállat)

- **TreeAI Bot**: a Beállítások → **TreeAI Bot** fül kapcsolójával az asztalra kerül egy kis, átlátszó hátterű, rajzolt madár (zöld leveles fejű, mint a TreeAI logó; alapból a jobb alsó sarokban). Húzható, a tálca fölé húzva „leül” a munkaterület aljára, mindig felül van (kikapcsolható), mérete 64–260 px között állítható. Nem veszi el a fókuszt a munkádtól.
- **Élő viselkedés (Kimi Pet stílus, 0.2.4)**: a madárnak saját állapotgépe van (`src/main/petbrain.js`, tiszta logika, önteszttel ellenőrizve) és a platformréteg (`src/main/petplatform.js`) adja hozzá a képernyőt. Ami látszik és működik:
  - **Szem**: a pupillák követik az egeret, a madár a mozgás irányába néz, időnként pislog, repülés közben a szemöldök/hangulat is változik.
  - **Ha az egér rajta marad** (kb. 1,2 mp): elpirul, a szeme boldog ívű, kis szívek jelennek meg.
  - **Gyors ide-oda rángatás húzás közben**: elsírja magát (könnycseppek, reszketés, „sír” póz), kb. 2,6 mp-ig.
  - **Kattintás**: „Csipp!” buborék és boldog póz. **Három kattintás** gyorsan egymás után: megnyílik a Quick Chat. **Fájl ráhúzása**: a Quick Chat melléklettel nyílik meg (ez már a 0.2.3-ban is volt).
  - **Tálca**: ha a munkaterület aljára (a tálca tetejére) teszed le, odaáll a lábával. A tálcán állva 20–28 mp tétlenség után felrepül, egy kicsit odébb száll, megint felrepül, és visszaszáll az eredeti helyére.
  - **Leszállás a képernyőre**: ha a gépen kb. 30 mp-ig semmi nem történik (nincs egérmozgás), a madár elrepül egy képernyőn talált szövegre, gombra vagy ikonra, és rááll (a lába a szöveg/gomb aljára kerül). Ha ott is 30 mp-ig marad, másik célpontra vált (ha nincs más, visszamegy a tálcára).
  - **A célpont elmozdul** (pl. görgetés): a madár vele megy, amíg el nem tűnik vagy el nem görgetik tőle, de legfeljebb 2 mp-ig, utána visszarepül a tálcára.
  - **A célpont eltűnik / az ablak bezárul**: 0,5 mp-ig még ott áll, aztán felnéz, megijed (sárga felkiáltójel, izzadságcsepp), lezuhan egy kicsit (legfeljebb 90 px), és még zuhanás közben felrepül a tálcára. Ha olyan közel van a tálcához, hogy a zuhanás eléri, ott landol, meglepődve körülnéz („?” jel), majd kicsit odébb száll a tálcán.
  - **Fejbe verés**: ha lefelé görgetnek és a madár feje eléri a képernyő tetejét, beveri a fejét: megrázkódik, a feje fölött csillagok köröznek 1,5 mp-ig, majd le repül a tálcára.
  - **Megakadás**: ha felfelé görgetnek és a madár a tálcában megakad, megáll, körülnéz, majd kicsit odébb száll a tálcán.
  - **Húzás**: húzás közben nincs önálló mozgás; ha levegőben engeded el, kb. 0,45 mp-ig áll, majd visszarepül a tálcára (íves pályán, szárnycsapással).
- **Jobb klikk menü**: **Open TreeAI app** (megnyitja a főablakot, a madár ott marad), **Close TreeAI Pet** (bezárja a madarat, kalitka-animációval), utána Quick Chat megnyitása, Új beszélgetés, Beállítások.
- **Kalitka-animáció (Close TreeAI Pet)**: a képernyő jobb széléről becsúszik egy rajzolt madárkalitka (ív tetejű, arany pálcás ketrec, fa alappal és fadarabbal), kinyílik az ajtaja, a madár berepül az ajtón és leszáll a fadarabra, bezárul az ajtó, a madár integet, majd a kalitka kicsúszik a jobb szélre – és a madár meg a kalitka is eltűnik (a beállításban a „megjelenítés” kapcsoló is kikapcsol). A kalitka saját, átlátszó, kattintásra átengedő ablak (`src/renderer/cage.html`, `cage.js`, a fázisokat a főfolyamat küldi: `door-open`, `bird-in`, `door-close`, `wave`).
- **Beállítható viselkedés** (Beállítások → TreeAI Bot → „Hogyan viselkedjen?”): **Teljes élő viselkedés** (repül, sétál, követi az egeret, reakciók – alapértelmezett), **Nyugodt** (a reakciók élnek, de magától nem repül el), **Csak húzásra mozog** (nyugton marad, ahová leteszed). A teljes módban külön kapcsoló a „Leszálljon a képernyőn lévő szövegekre, gombokra és ikonokra” (roam). A fül alatt a „Képernyő-olvasás ezen a gépen: …” sor mutatja, hogy az adott gépen milyen módon olvassa a képernyőt a madár.
- **Quick Chat** (a régi gyorskérdés ablak újratervezve): keret nélküli, lebegő, 400×620-as ablak. A **Ctrl+Shift+Space** globális billentyű ugyanezt a Quick Chatet nyitja/zárja. Tetején ügynökválasztó (TreeBit/TreeByte csoportosítva), beszélgetésválasztó („＋ Új beszélgetés” és az ügynök korábbi beszélgetései), új beszélgetés, nagyítás, kicsinyítés a tálcára, bezárás.
- A válasz **itt, a Quick Chatben, streamelve** jelenik meg: gondolkodás-pontok, eszközhívások ✓/✗ jelzéssel és részlettel, Markdown buborékok; a futó válasz a ■ gombbal leállítható. A főablak közben nem nyílik meg.
- **Webes keresés a Quick Chatben is**: a Quick Chat ugyanazt az ügynököt és eszközkészletet használja, mint a főablak, ezért a `web_search` és a `web_fetch` ott is elérhető (Bit és Byte esetében is; a beépített kereső kulcs nélkül, a Beállításokban megadott Tavily/Brave/Serper/SearXNG kulccsal pedig erősebb). A találatok forráslinkkel együtt a Quick Chat buborékjában jelennek meg.
- **Több üzenet a Quick Chatben**: ha az ügynök `send_message`-t használ, a Quick Chatben is egymás után több buborék jelenik meg; a futás csak a `chat:end` eseménnyel áll le, nem az első üzenetnél.
- **Lépéssor élő képpel**: a Quick Chat tetején a lépések sora ✓/✗ jelzést és részletet mutat, böngészésnél pedig a böngészőről készült élő kis képet is (ugyanaz a kép, mint a főablak kártyáján).
- **Átirányítás**: az ügynökválasztóval TreeByte-ra váltva a legutóbbi beszélgetése nyílik (vagy új indul), a főfolyamat Quick Chat állapota is követi.
- **Fájl ráhúzása a kisállatra**: megjelenik a Quick Chat, a fájl(ok) mellékletként (chip) ott vannak; a 📎 gombbal is csatolható, a chip ✕-szel eltávolítható. Küldéskor a melléklet az üzenetben is látszik.
- **Nagyítás**: a Quick Chat elrejtődik, és ugyanez a beszélgetés a főablak normál chatjén nyílik meg, a melléklettel együtt.
- **Képernyő és gépkezelés**: az ügynökök `screen_screenshot`, `screen_click`, `screen_type`, `screen_key` eszközei (minden hívás jóváhagyáshoz kötött) képernyőképet készítenek, kattintanak, gépelnek és billentyűt nyomnak. Windowson PowerShell + user32.dll, Linuxon `xdotool` kell hozzá (a tesztkörnyezetben xdotool nélkül csak a képernyőkép-ág futott). Emellett az alapértelmezett **Playwright MCP** szerverrel böngészőt vezérelhetnek (lásd lent).

![TreeAI Bot](artifacts/35-treeai-bot.png)
![TreeAI Bot elpirul, ha rajta marad az egér](artifacts/56-pet-blush.png)
![TreeAI Bot boldog, „Csipp!” buborékkal](artifacts/56b-pet-happy.png)
![TreeAI Bot elsírja magát](artifacts/56c-pet-cry.png)
![TreeAI Bot repül](artifacts/57-pet-fly.png)
![TreeAI Bot fejbe veri magát, csillagok a feje fölött](artifacts/58-pet-bump.png)
![Kalitka: a madár berepül az ajtón](artifacts/59-cage-bird-in.png)
![Kalitka: a madár integet a fadarabon](artifacts/60-cage-wave.png)
![Quick Chat](artifacts/37-quick-answer.png)
![Quick Chat melléklettel](artifacts/38-quick-attachment.png)
![Quick Chat nagyítva a főablakban](artifacts/40-quick-maximized.png)

### Szövegfelismerés (OCR), diktálás és felolvasás

- **Szkennelt PDF és kép szövegezése helyben**: az app a `tesseract.js` (Tesseract OCR, WebAssembly) motort használja, a PDF-oldalakat a `pdf-to-img` (pdf.js + @napi-rs/canvas) alakítja képpé. Nem kell hozzá külső szolgáltatás vagy kulcs; az első használatkor a nyelvi adatfájlok a gép gyorsítótárába töltődnek (`%TEMP%\treeai-ocr-lang`, a `TREEAI_OCR_CACHE` változóval átirányítható). Alapból angol + magyar (`eng+hun`); 11 nyelv közül választható (angol, magyar, német, francia, spanyol, olasz, lengyel, román, szlovák, ukrán, orosz), és megadható, legfeljebb hány PDF-oldalt olvasson ki (alapból 8, 1–50).
- **Hol használja**: a Tudás fülön PDF hozzáadásakor, ha a digitális kinyerés kevesebb mint 40 értelmes karaktert ad (tehát szkennelt a PDF), automatikusan OCR-re vált; képfájlok (PNG, JPG…) hozzáadása szintén OCR-rel történik. A **Beállítások → Adatok** fül „Kép vagy PDF kiolvasása most…” gombjával bármely fájl kiolvasható, az eredmény egy szövegmezőbe kerül (kimásolható). Az ügynökök a `ocr_file` eszközzel olvasnak ki képet vagy PDF-et a beszélgetésben (fájlmappa-hozzáférés és engedély szerint).
- **Diktálás (hangbemenet)**: a beírómező melletti mikrofon gombbal (és a Quick Chat 🎙 gombjával) indul a felvétel, a felvétel végeztével a hang a beállított szolgáltató beszédleírás végpontjára megy (`POST {alapUrl}/audio/transcriptions`, multipart, alapból `whisper-1` modell), és a szöveg a beírómező végére kerül. Ehhez valódi API kulcs kell (OpenAI vagy OpenAI-kompatibilis szolgáltató, amely támogatja a Whisper végpontot); kulcs nélkül a gomb magyar hibaüzenetet ad. A modellnév a Beállítások → Adatok fülön állítható.
- **Felolvasás**: minden asszisztens-válasz alatt „Felolvasás” gomb; a gép beépített hangjával (Chromium `speechSynthesis`) olvas fel, Markdown-jelölések nélkül. A nyelv (magyar, angol, német, francia, spanyol, olasz, lengyel, román, szlovák, ukrán, orosz) és a sebesség (0,5×–2×) a Beállítások → Adatok fülön állítható; olvasás közben a gomb „Leállítás”, és ugyanaz a gomb állítja le. Windowson a telepített magyar hang (pl. „Microsoft Szabolcs”/„Microsoft Noémi”) szólal meg, ha a Rendszer → Beszéd beállításban megvan.

### Statisztika

- A jobb oldali panel új **Statisztika** füle (a felső sáv „Statisztika” gombjával) egy helyen mutatja: ügynökök (TreeBit / TreeByte), beszélgetések, üzenetek (felhasználó / asszisztens / eszköz), eszközhívások, becsült token, MCP szerverek és eszközök, tudásbázis, csatornák, ütemezett feladatok, jegyzetek, feladatok és snippetek; 14 napos aktivitási oszlopdiagram (napi üzenetek), valamint ügynökönkénti bontás (beszélgetés, üzenet, eszközhívás, token). Frissítés gomb; minden a helyi adatokból számol, hálózat nélkül.

### Automatikus frissítés

- Az app az `electron-updater`-t használja, és a frissítési csatorna a **GitHub Releases**: a `https://github.com/Noel-Mtf/treeai/releases` legutóbbi kiadása (`latest.yml`, `TreeAI-Setup-x.y.z.exe`, `.blockmap`). Ezt a `package.json` → `build.publish` beállítása (provider `github`, owner `Noel-Mtf`, repo `treeai`, `releaseType: release`, `channel: latest`) írja az `app-update.yml`-be, és az app induláskor ugyanezt a csatornát állítja be. A nyilvános repó miatt ehhez nem kell bejelentkezés vagy token.
- **Egyéni frissítési kiszolgáló** (opcionális): a **Beállítások → Névjegy → „Egyéni frissítési kiszolgáló címe”** mezőben (vagy futásidőben a `TREEAI_UPDATE_URL` környezeti változóval) megadható egy saját HTTP-kiszolgáló címe – ilyenkor az app általános (generic) kiszolgálóként onnan frissül (ott a `latest.yml` és a telepítő egy mappában legyen). Ha a mezőbe a régi, 0.2.2-ig beégetett `https://treeai-app.web.app/treeai-updates` cím maradt, azt az app figyelmen kívül hagyja, és a GitHub Releases-t használja.
- Telepített (NSIS) példányban az app **induláskor és 6 óránként** ellenőrzi a frissítést (ha az „Induláskor automatikusan keressen frissítést” be van kapcsolva), és **ha van újabb verzió, automatikusan letölti** (a „Automatikus letöltés” kapcsoló alapból be van kapcsolva). A letöltés végén egyszeri értesítés jön: „Új TreeAI verzió töltődött le – a következő újraindításkor települ.”; a **Névjegy** fülön ekkor a „Telepítés és újraindítás” gomb telepít azonnal. Ha a letöltés nem megy át (pl. megszakadt a hálózat), a Névjegy fülön a „Letöltés” gombbal újraindítható.
- **Beállítások → Névjegy**: verzió, állapot, „Frissítés keresése”, találatnál „Letöltés” (ha az automatikus letöltés ki van kapcsolva), letöltés után „Telepítés és újraindítás”, az aktuális frissítési csatorna (GitHub Releases, vagy az egyéni kiszolgáló címe), az egyéni kiszolgáló címe, az automatikus keresés és az automatikus letöltés kapcsolója.
- A kiadás két helyre kerül: a **telepítő, a `.blockmap` és a `latest.yml` a GitHub Release-be** (a `dist/` mappából, a `gh release create … --latest` paranccsal vagy a workflow-val), a **letöltő oldal a Firebase Hostingra** (`release/`: `index.html`, `treeai/index.html`, `treeai-updates/index.html`, `treeai-updates/version.json` – csak ezek, `.exe` nélkül). A `npm run publish:update` állítja össze a `release/` mappát a `dist/` alapján, a mappából előbb törli a korábbi fájlokat, és kiírja a feltöltéshez való `gh` és `firebase` parancsot. A letöltő oldal gombja a GitHub Releases legutóbbi kiadásának linkjére mutat (`https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-x.y.z.exe`).
- Fejlesztői (csomagolatlan, `npm start`) módban az automatikus frissítés nem értelmezhető: a Névjegy fül kiírja, hogy „Fejlesztői (csomagolatlan) módban az automatikus frissítés nem elérhető”, és a keresés gomb nem indít hálózati kérést. A keresés → letöltés → telepítés folyamat csak a telepített Windows-os csomagban fut le igazán; a kód és az állapotkezelés mock `autoUpdater`-rel önteszttel ellenőrzött.

### WebDAV biztonsági mentés

- **Beállítások → Adatok → WebDAV**: szerver URL, felhasználónév, jelszó, mappa (alapból `TreeAI`), kapcsolat tesztelése, feltöltés, mentések listázása, visszaállítás.
- A feltöltött mentés egyetlen, tömörítetlen JSON-csomag (`treeai-mentes-ÉÉÉÉHHNNSS.json`, `treeai-backup` v1 formátum) az ügynökökkel, beállításokkal, beszélgetésekkel, jegyzetekkel, tudásbázissal, memóriával és a titkos tárolóval együtt. A `backups`, `exports`, `logs`, `Cache` és a 25 MB-nál nagyobb fájlok kimaradnak; a bináris fájlok base64-ben utaznak. Az API kulcsok a géphez kötött titkosítással (safeStorage) vannak tárolva, ezért másik gépen visszaállítás után újra meg kell adni őket.
- Visszaállítás előtt az app ellenőrzi az útvonalakat (nincs `..` vagy adatmappán kívüli bejegyzés), a sikeres visszaállítás után felajánlja az újraindítást.
- A funkció helyi mock WebDAV szerverrel lett tesztelve (Basic auth, PROPFIND/MKCOL/PUT/GET), valódi Nextcloud/ownCloud szerverrel nem próbáltuk.

### Oldalpanel (egy kattintás vagy AI-kérés)

**Jobb oldali függőleges panelsáv** (Cherry Studio-s elrendezés): a jobb szélen egy keskeny sáv fut végig, rajta felülről lefelé a gombok ikonnal és felirattal: **AI** (vissza a chathez), **Jegyzet**, **Festés**, **Fájltudás**, **+ File** (szövegszerkesztő), egy elválasztó után **Böngésző**, **Tudás**, **Fájlok**, **Feladatok**, **Ütemezés**, **Csatornák**, **Statisztika**. Bármelyik gomb kinyitja a hozzá tartozó csúszó, átméretezhető panelt a sáv mellett (a chat összébb húzódik, hogy az írómező ne takaródjon); az aktív gomb kiemelt. Az **AI** gomb (vagy a panel bezárása) bármelyik panelből visszavált a chathez, ilyenkor az AI gomb lesz kiemelt. A sáv és a panel nem fedi egymást, a felső sáv gombjai sem csúsznak egymásra (a hosszú cím levágódik, a gombok felirata nyitott panel mellett ikonra szűkül). A panel billentyűvel vagy automatikusan is nyílik, ha fájl, jegyzet készül.

- **Fájltudás** (nem azonos a memóriával): közös tudástár, amelyet minden TreeBit és TreeByte chat elér. Fájl tölthető fel (#feltöltés gomb vagy áthúzás a listára: szöveg, kép, PDF, stb.; max. 80 MB), új szöveges fájl hozható létre, a szöveges fájlok szerkeszthetők és menthetők, átnevezhetők (mentés új névre), törölhetők, megnyithatók a rendszer alkalmazásával. Képre és PDF-re előnézet/magyarázat látszik. A lista fölötti kereső névre és teljes útvonalra is keres, a találatnál előnézettel. Az ügynökök az `fk_list`, `fk_read`, `fk_write` eszközökkel olvassák és írják (pl. „Írj egy fájlt a fájltudásba: jegyzet.md”); amit az AI ír, az azonnal megjelenik a panelen. Az ügynök rendszerpromptja tartalmazza a Fájltudás rövid tartalomjegyzékét.
- **Böngésző**: ügynökönként külön, tartós Chrome-munkamenet (bejelentkezések, sütik, előzmények megmaradnak), több lappal, vissza/előre/újratöltés/kezdőlap, címsor kereséssel és előzmény-javaslatokkal, oldal megosztása a közös táblán, „megnyitás külső böngészőben”. Az ügynök a `browser` eszközzel olvas és navigál, a felhasználó bármikor átveheti.
- **Jegyzetek**: Cherry Studio-s notebook – jegyzetmappa, keresés, Markdown előnézet, szerkesztés, csoportos közös jegyzetek.
- **Fájlok**: az ügynök munkaterületén készült fájlok, előnézet (kép, Markdown, szöveg, kód), áthúzható saját fájlok, megnyitás a rendszer alkalmazásával.
- **Feladatok**: közös kanban-tábla (Teendő / Folyamatban / Kész), felelős hozzárendelés, üzenetek, átadott feladatok indítása.
- **Tudás**: tudásbázisok és dokumentumaik (lásd lent).
- **Ütemezés** (lásd lent).
- **Festés** – Képfestő (lásd lent).

### „+ File” szövegszerkesztő

- A jobb oldali sáv **+ File** gombjával és a bal oldalsáv **+ File szerkesztő** gombjával is nyílik ugyanaz a szerkesztő panel. Bármit lehet beleírni (szöveg, jegyzet, kód, JSON, Markdown…), sorszámozott bal margóval, monospace betűvel, sortörés nélküli hosszú sorokkal.
- **Mentés bárhová, bármilyen névvel és típussal**: a „Mentés másként…” ablakban kézzel beírható az útvonal és a fájlnév, vannak gyorsmappák (Dokumentumok, Asztal, Letöltések, otthoni mappa), és van „Tallózás…” a rendszer saját mentés-ablakával. A kiterjesztésből felismert típust a panel kiírja (pl. `.md` → Markdown, `.js` → JavaScript). Hiányzó mappákat létrehoz. Ha a fájl már létezik, vagy közben más program módosította, csak megerősítés után írja felül. Meglévő fájl megnyitható („Megnyitás…” vagy Tallózás), bináris fájlra és mappára magyar hibaüzenet jön.
- **Mentés előtt látszik, mi változott**: a **Változások** gomb (vagy a fejléc `+x −y` jelvénye) soronkénti diffet mutat a lemezen lévő állapothoz képest (zöld a hozzáadott, piros a törölt sor, a változatlan részek összecsukva). Mentetlen új dokumentumnál a teljes tartalom hozzáadottként jelenik meg. A mentés megerősítő ablak is ezt a diffet és a sorok számát mutatja, mielőtt a fájl kiíródik.
- **Visszavonás**: Ctrl+Z / Ctrl+Y (és a fejléc nyilai) mind a saját gépelést, mind az AI szerkesztéseit visszaveszi – a gépelés 1,2 másodpercen belüli szakaszai egy lépésnek számítanak. Ctrl+S ment, Ctrl+Shift+S mentés másként, Tab két szóközt szúr be.
- **Több dokumentum**: fülek a panel tetején, mindegyiknél pötty jelzi a mentetlen változást; a dokumentumok újraindítás után is megmaradnak (`editor-docs.json` az adatmappában). Bezárás, újratöltés a lemezről, „Megjelenítés a mappában”.
- **AI-szerkesztés célzottan, nem újraírással**: az **AI** gomb a chathez vált, és előkészíti a kérést („A(z) »…« szerkesztő dokumentumában …”). Minden TreeBit és TreeByte chat eléri a szerkesztőt az `editor_list`, `editor_read`, `editor_edit`, `editor_write`, `editor_save` eszközökkel. Az `editor_edit` csak a megadott részt cseréli (pontos szövegrész → csere, vagy sorszám szerinti sorcsere/beszúrás); ha a keresett rész többször szerepel, nem találomra cserél, hanem pontosítást kér. Az `editor_write` (teljes újraírás) csak kifejezett kérésre való – a rendszerprompt is így utasítja az ügynököket. Az AI válasza kiírja, mi változott (`+x / −y` sor a mentett állapothoz képest), és a változás ugyanúgy visszavonható Ctrl+Z-vel.
- Demó módban a „A szerkesztőben cseréld ki a „X” szót „Y” szóra.”, „Mi van a szerkesztőben?”, „Olvasd el a szerkesztő dokumentumát.” kérések működnek eszközhívással; valódi modellnél ugyanezeket az eszközöket hívja.

### Képfestő (Festés fül)

- Képleírás (prompt), méret (négyzet, fekvő, álló), darabszám (1–4), opcionális képmodell.
- **Valódi mód**: OpenAI-kompatibilis `POST {baseUrl}/images/generations` hívás (b64_json vagy url válasz), API kulccsal. Helyi mock szerverrel teszteltük (kérés, `Bearer` kulcs, modellnév, mentés); éles szolgáltatón még nem próbáltuk, mert nincs API kulcs a tesztkörnyezetben.
- **Demó mód**: API kulcs nélkül helyi, generatív **tájkép** készül (ég gradiens, nap/hold, hegygerincek, víztükör – a prompt hangulatához igazítva: naplemente, éjszaka, tó, hó, virág). Ez nem AI-kép, csak minta.
- A kész képek az ügynök `kepek/` mappájába kerülnek, a rácsban megjelennek, és a Fájlok panelen is elérhetők.

![Képfestő](artifacts/11c-paint.png)

### Üzemeltetett (ütemezett) feladatok

- Az **Ütemezés** fülön feladat készíthető: cím, melyik ügynök dolgozik, utasítás, ismétlődés (**óránként/percben**, **naponta HH:MM**, **hetente, hét napja + HH:MM**), be/ki kapcsolás.
- A háttérben futó ütemező 15 másodpercenként ellenőriz, a lejárt feladatot elindítja a megadott ügynökkel, új beszélgetést nyit „Ütemezett: cím” néven, megvárja az eredményt (max. 20 perc), elmenti az utolsó eredményt és a futási előzményeket (max. 30), sikertelen futásnál hibaüzenetet mutat, és rendszerértesítést küld.
- Kézi „Futtatás most”, „Beszélgetés” megnyitása, szerkesztés, törlés. A feladatok és előzmények lemezen maradnak.
- A teljes ciklus (létrehozás → azonnali futtatás → demó válasz → „Sikeres” állapot → automatikus következő futás) felületi és modulönteszten is átment.

![Üzemeltetett feladatok](artifacts/11-schedule.png)

### MCP szerverek és MCP katalógus

- **Beállítások → MCP**: MCP szerver hozzáadása **stdio** (parancs + argumentumok + környezeti változók), **HTTP** (streamable) vagy **SSE** átvitellel, fejlécekkel, ki-/bekapcsolással. Az app a hivatalos MCP SDK-val kapcsolódik, listázza az eszközöket, a csatlakozás állapotát és naplóit; bontás, újracsatlakozás, szerkesztés, törlés.
- **Alapértelmezett Playwright**: első indításkor az app automatikusan felveszi a Microsoft hivatalos Playwright MCP szerverét (`@playwright/mcp`, npx), így böngészővezérlés kulcs nélkül, azonnal elérhető. Ha valamiért nem indul (pl. nincs Node/npx), a szerverlistában ott van, és újracsatlakoztatható.
- **MCP katalógus** (Beállítások → MCP alatt): **300 előre beállított szerver** a hivatalos MCP Registryből és kézi válogatásból – **181 helyi (stdio)**, **119 távoli (HTTP/SSE)**, **17 kiemelt** (★). Minden bejegyzésnek **valós állapotjelzése** van, és a lista állapot szerint szűrhető (a darabszámokkal): **8 kész** (ezt az app ténylegesen elindította és csatlakozott hozzá), **89 nem ellenőrzött** helyi szerver (kulcs nélküli, de még nem próbáltuk ki – első indításnál derül ki, hogy elindul-e), **59 kulcsot kér** (kötelező API kulcs/token), **25 Docker kell** hozzá, **119 távoli végpont** (bejelentkezés/OAuth vagy kulcs kellhet). Keresés, kategóriaszűrő és állapotszűrő, „Továbbiak” lapozás; a kártyán a színkódolt jelvény (✓ Kész, 🔑 Kulcs kell, 🐳 Docker kell, 🌐 Távoli, ? Nem ellenőrzött) és a „hány kulcs kell / kulcs nélkül” jelzés; megadás után egy kattintással hozzáadható és csatlakozik. Amit itt hozzáadsz, azt minden TreeBit és TreeByte használhatja.
- **Kipróbált (✓ Kész) szerverek**: ez az app ténylegesen elindította és csatlakozott hozzájuk – **Chrome DevTools** (38 eszköz), **Playwright** (25), **Fájlrendszer** (18), **Everything** (16), **Memória** (9), **Context7** (2), **Wikipédia** (2), **Lépésenkénti gondolkodás** (1). A **GitHub** MCP-je Docker konténert indít, ezért ahol nincs Docker (pl. ez a tesztkörnyezet), nem indul el – ezért „Docker kell” jelzést kapott. Az eredmények a `src/main/mcp-catalog-verified.json`-ban tárolódnak (dátummal, eszközszámmal, hibaüzenettel), és a `scripts/verify-mcp-servers.js` szkript újra tudja futtatni őket.
- **Helyőrzős szerverek**: a Fájlrendszer szerverhez a katalógusban megadod az engedélyezett mappákat (soronként egy útvonal, pl. `C:\TreeAI-Data`), és a `{{MAPPÁK}}` helyőrző helyére a szerver argumentumaiba kerül.
- **Őszinte kép a katalógusról**: a 300 bejegyzés nagy része a Registry adataiból származik; a „Kész” jelzőt csak a fenti 8 viseli, mert csak ezeket indította el valóban az app. A többi helyi szerver első használatkor derül ki, hogy elindul-e (ezért „Nem ellenőrzött”), a távoli szerverek többsége OAuth-bejelentkezést kér. A Registryben **nincs hivatalos Gmail, Google Drive, Google Workspace, Vercel vagy Sentry** MCP szerver – ezekhez kézzel (vagy saját fejlesztésű szerverrel) lehet szervert felvenni.
- **Jóváhagyás**: minden MCP eszközhívás előtt a felhasználó engedélyét kéri az app (eszköznév és bemenet).
- Tesztelve: valódi helyi stdio szerver (`scripts/mcp-test-server.js`) hozzáadása, csatlakozás, eszközlista, jóváhagyásos hívás a beszélgetésben; a katalógusból a Lépésenkénti gondolkodás hozzáadása és csatlakozása a felületi tesztben; az állapotszűrő („Kész” szűrővel csak a 8 igazolt szerver jelenik meg); a fenti nyolc szerver valódi elindítása a `scripts/verify-mcp-servers.js` szkripttel. A HTTP/SSE utak kódban készen vannak, élesben nem lettek kipróbálva.

![MCP katalógus](artifacts/41-mcp-catalog.png)
![MCP beállítások](artifacts/12-mcp-settings.png)
![MCP jóváhagyás](artifacts/13-mcp-approval.png)

### Csatornák (Telegram, Discord, Slack, Messenger, WhatsApp, Webhook)

- Az oldalpanel **Csatornák** fülén üzenetküldő csatornák vehetők fel: **Telegram**, **Discord**, **Slack**, **Messenger**, **WhatsApp** és **Webhook**. Minden csatorna egy kiválasztott TreeBit vagy TreeByte nevében válaszol: a beérkező üzenetből beszélgetés készül, a válasz a modell (vagy demó mód) válaszával megy vissza.
- A kártyán látszik az állapot (Fut / Leállítva / Hiba), az ügynök, a be-/kimenő üzenetek száma, az utolsó üzenet és válasz ideje, a hibaüzenet, a webhook URL (másolás gombbal), a be/ki kapcsoló, **Teszt** (a token/beállítás ellenőrzése), Szerkesztés és Törlés (a tárolt kulcsokkal együtt). A titkos adatok a titkosított tárolóban vannak; szerkesztéskor a már megadott kulcs helyett „megadva – hagyd üresen” jelenik meg.
- A **Webhook** csatorna helyi címet ad (`http://127.0.0.1:3950/webhook/<id>`), amire bármilyen rendszer POST-olhat; a **Messenger** és a **WhatsApp** webhookot használ, aláírással (Meta `X-Hub-Signature-256` HMAC-SHA256): a GET-verify válaszol a kihívásra, az aláírás nélküli vagy rossz aláírású POST-ot 401-gyel elutasítja.
- **Mihez kell külső fiók**: a Messenger és a WhatsApp valódi működéséhez a Meta konzolban egy alkalmazás (Facebook oldal / WhatsApp Business szám) és egy nyilvános, HTTPS webhook URL kell (a `127.0.0.1`-et a Meta nem éri el – alagút vagy nyilvános szerver kell). A Telegram/Discord/Slack csak bot tokent kér (BotFather / Developer Portal / Slack app), kimenő kapcsolattal működik.
- **Helyi teszt (külső fiók nélkül)**: minden csatornakártyán van „Helyi teszt” gomb. Ez a csatorna saját protokollján bead egy próbaüzenetet – Messenger: Meta-stílusú webhook kérés a helyi webhook szerverre (ha van app secret, `X-Hub-Signature-256` aláírással); WhatsApp: Cloud API-stílusú webhook; Webhook: valódi HTTP POST a helyi végpontra; Telegram/Discord/Slack: a csatorna saját feldolgozója –, az app lefuttatja rá a választ, de a kimenő üzenetet **nem** küldi ki a külső szolgáltatásnak (kimenőlistába kerül). Az eredmény lépésenként látszik (✓/✗, HTTP státusz), a válasszal és a kimenő szöveggel együtt. Így a Messenger folyamat Meta-app és nyilvános webhook nélkül is végigpróbálható.
- **Állapotjelzések**: a kártyán az állapot (Fut / Leállítva / Hiba), az utolsó ellenőrzés és az utolsó helyi teszt ideje és eredménye, a be-/kimenő üzenetek száma, a hibaüzenet és a webhook URL; a panel tetején a webhook szerver címe (pl. `http://127.0.0.1:3950`), vagy hogy „A webhook szerver nem fut”.
- Tesztelve: minden csatorna üzenetküldése és a webhook-fogadás (aláírás-ellenőrzéssel, 401/400/403 ágakkal) helyi mock HTTP szerverrel, a `scripts/channels-selftest.js`-ben (benne a helyi teszt dry-run kimenőlistával); a felületi tesztben webhook csatorna létrehozása, URL, Teszt („A webhook csatorna készen áll.”) és törlés, majd Messenger csatorna létrehozása és „Helyi teszt” futtatása Meta-app nélkül (a válasz megérkezik, a kimenő üzenet nem megy ki).

![Csatornák](artifacts/43-channels.png)

### Fiók (TreeAI fiók – Firebase)

- A **Beállítások → Fiók** fülön saját TreeAI fiók használható: **e-mail + jelszó** (regisztráció, bejelentkezés, kijelentkezés, jelszó-emlékeztető) vagy **Google-fiókkal** (rendszerböngészős, loopbackes OAuth, a visszairányítás a `http://127.0.0.1:<port>/callback` címre történik). A munkamenetet a titkosított tároló őrzi, a token lejáratkor automatikusan frissül.
- **Beépített konfiguráció**: az app alapból a TreeAI saját Firebase projektjét (`treeai-app`: apiKey, authDomain, projectId, appId, messagingSenderId, measurementId) és a hozzá tartozó, beépített Google OAuth asztali klienst használja – a Beállításokban semmit nem kell megadni. A fülön a „Beépített treeai-app projekt” jelző mutatja, hogy a beépített projekt aktív. A Google kliens **azonosítója** nyilvános, ezért a kódban van (`src/main/store.js`); a kliens-**titok** viszont nincs a forrásban – a build időpontjában kerül be (környezeti változó, `.env` vagy GitHub Secrets), lásd a „Titkok és nyilvános repó” fejezetet. Ha épp nincs beállítva, a Fiók fül a Google résznél jelzi, hogy hiányzik a kliens titka, a Google gomb letiltva vár, az e-mail + jelszó bejelentkezés és az app többi része pedig változatlanul működik.
- **Felülírás**: a Fiók fül alsó részén a Firebase mezők és a Google OAuth kliens azonosítója/titka bármikor átírhatók saját projektre; ha egy mezőt üresen hagysz, a beépített érték marad. A **„Kapcsolat ellenőrzése”** gomb a Firebase felé ellenőrzi a kulcsot és a projektet, és jelzi azt is, hogy a Google szolgáltató engedélyezve van-e. A hibák magyarul jelennek meg (pl. rossz jelszó, létező e-mail, gyenge jelszó, letiltott fiók, nincs bekapcsolva az Authentication).
- **Teendő a Firebase konzolban**: a `treeai-app` projektben be kell kapcsolni az Authenticationt (Firebase Console → Authentication → Kezdés), majd a Sign-in method fülön engedélyezni az „E-mail/jelszó” és a „Google” szolgáltatót. Amíg ez nincs meg, a Firebase `CONFIGURATION_NOT_FOUND` hibát ad, és az app magyarul jelzi, hogy az Authentication nincs bekapcsolva.
- A felhő szinkron még nincs bekötve: a fiók egyelőre azonosításra és a jövőbeli szinkron alapjára szolgál; az adatok helyben maradnak.
- **Ellenőrzés**: a beépített Firebase konfig és a Google kliens-azonosító a kódban van, a kliens-titok pedig build időben kerül a csomagba; hiányzó titoknál a Google-gomb letiltva, magyar figyelmeztetéssel (`scripts/smoke-test.js`, `scripts/account-selftest.js`, `scripts/secrets-selftest.js`). Valós hálózaton a Google-bejelentkezés folyamata elindul: az engedélyező URL a Google bejelentkező oldalára visz (HTTP 200 → `accounts.google.com/v3/signin/identifier`), a `redirect_uri` a helyi `http://127.0.0.1:<port>/callback`, a token-végpont pedig elfogadja a kliensadatokat (rossz kóddal `invalid_grant`, nem `invalid_client`). A `treeai-app` projektben az Authentication a teszt idején még nem volt bekapcsolva (`CONFIGURATION_NOT_FOUND`), ezért a bejelentkezés befejezése a konzolban bekapcsolt Authentication után válik elérhetővé. A teljes fiókfolyamat (regisztráció, belépés, kijelentkezés, jelszó-emlékeztető, token-frissítés, Google loopback) mock Firebase végpontokkal tesztelt.

![Fiók fül](artifacts/44-account.png)

### Biztonság, engedélyek, titkok

- **Adatmappa**: alapértelmezés Windows alatt `C:\TreeAI-Data` (más rendszeren `~/TreeAI-Data`), a Beállításokban átállítható. Indításkor a mappa védelmét az app beállítja: Windowson `icacls`-szel elveszi az örökölt jogokat, és csak a saját felhasználót meg a SYSTEM-et engedi; Linuxon `chmod 700`. (A Windows-ág kódban van, Windowson nem teszteltük; Linuxon ellenőrzött.)
- **Hozzáférések**: ügynökönként állítható, mit érhet el – csak a saját munkaterületét, kijelölt mappákat, vagy az egész gépet olvashatja. A munkaterületen kívüli írás, törlés, parancsfuttatás, MCP-hívás és titokbekérés **jóváhagyást kér**; a parancssornál „ne kérdezze újra” opció is van.
- **Parancssor**: `run_shell` eszköz – Node, Python, bármilyen Windows-parancs, látható vagy rejtett ablakban; a kimenet valós időben látható a beszélgetésben. Minden parancs engedélyköteles.
- **Fájlkeresés és appok**: `search_files`, `list_files`, `read_file`, `write_file`, `import_file`, `open_app` – az engedélyezett körön belül; az `open_app` a rendszer alkalmazásait indítja.
- **Titkos bevitel**: ha egy ügynök jelszót vagy bankkártyaadatot kér, egy külön, elszigetelt kis ablakban adhatod meg (jelszó, vagy kártya név/szám/lejárat/CVC). Az AI csak annyit lát, hogy „elküldve”; a titok soha nem kerül a beszélgetésbe vagy a naplóba. Az app a titkot azonnal be tudja írni az ügynök böngészőjének megadott mezőjébe (`fill_secret`). A mentett titkok a Beállítások → Titkok fülön törölhetők.

![Titkos bevitel](artifacts/16-secret-modal.png)
![Parancs jóváhagyása](artifacts/15-shell-approval.png)

### Egyéb

- **Beállítások** (átrendezett fülek): **Modell** (szolgáltató, URL, modell, képmodell, API kulcs, kapcsolat teszt, modelllista), **Fiók** (TreeAI fiók beépített Firebase-sel és Google-bejelentkezéssel, „Kapcsolat ellenőrzése”, a beépített értékek felülírása), **TreeAI Bot** (kisállat be/ki, méret, mindig felül, alapértelmezett ügynök, pozíció visszaállítása, Quick Chat megnyitása), **Megjelenés** (világos/sötét/rendszer, automatikus panel), **MCP** (szerverlista, kézi hozzáadás, **katalógus** állapotszűrővel), **Adatok** (mappák, védelem, **teljes biztonsági mentés** a `backups` mappába, WebDAV, **OCR nyelvek és oldalszám**, **beszédleírás modellje, felolvasás nyelve és sebessége**), **Hely** (helyadat-hozzáférés kapcsolója, mód, „Helyzet meghatározása most”, kézi hely, jelenlegi hely és forrása), **Titkok**, **Névjegy** (verzió, **frissítés** állapota, keresés, letöltés, telepítés, frissítési kiszolgáló címe, automatikus keresés és letöltés).
- A jobb oldali panelsáv gombjai: **AI**, **Jegyzet**, **Festés**, **Fájltudás**, majd Böngésző, Tudás, Fájlok, Feladatok, Ütemezés, Csatornák, **Statisztika**.
- **Biztonsági mentés**: egy kattintással az egész adatmappa időbélyeges mappába másolódik a `backups` alá; ugyanez a csomag WebDAV-ra is feltölthető.
- **Billentyűk**: Ctrl+, beállítások · Ctrl+N új beszélgetés · Ctrl+B böngésző · Ctrl+J jegyzetek · Ctrl+Shift+F fájlok · Ctrl+T tudásbázis · Ctrl+K parancspaletta · Ctrl+Shift+E export Markdownba · Ctrl+Shift+T fordítás · Ctrl+Shift+Space Quick Chat (globális) · Esc panel/modal zárása, a Quick Chatben a szöveg/melléklet törlése, majd elrejtés.
- **Értesítések**: rendszerértesítés ütemezett feladat futásakor, visszajelző toast-ok.

## Titkok és nyilvános repó

A forráskód **nem tartalmaz titkot**, ezért a `Noel-Mtf/treeai` repó nyilvános. A titok a build pillanatában kerül a kész appba (a nyilvános repó titkai – GitHub Secrets – rejtve maradnak, a forkokból induló futások nem kapják meg őket).

- **Ami a kódban van (nem titok):** a Firebase webes konfiguráció (apiKey, authDomain, projectId, appId… – a Firebase webes kulcsai nyilvánosak, a hozzáférést a Firebase szabályai és az engedélyezett bejelentkezési módok védik), valamint a Google OAuth **kliens-azonosító** (`src/main/store.js`).
- **Ami nincs a kódban:** a Google OAuth **kliens-titok** (`GOOGLE_CLIENT_SECRET`). Ez három helyről érkezhet, ebben a sorrendben:
  1. `GOOGLE_CLIENT_SECRET` környezeti változó (fejlesztés, GitHub Actions),
  2. `.env` fájl a projekt gyökerében (fejlesztéshez; a `.gitignore` kizárja, mintát a `.env.example` ad),
  3. `src/main/build-secrets.json` – ezt a build készíti (`scripts/build-secrets.js`), a `.gitignore` ezt is kizárja, és a build után törlődik.

**Fejlesztés (helyi gép):**

```bash
cp .env.example .env       # Windows PowerShell: Copy-Item .env.example .env
# .env: GOOGLE_CLIENT_SECRET=…   (Google Cloud Console → APIs & Services → Credentials → az „Asztali alkalmazás” típusú OAuth 2.0 Client → Client secret)
npm start
```

Környezeti változóval is megy: `GOOGLE_CLIENT_SECRET=… npm start`. Ellenőrzés: `npm run secrets` – kiírja, hogy a titok megvan-e és honnan jön (az értékét soha nem írja ki).

**Build:** a `npm run dist` (és a `build-windows.bat`, valamint az electron-builder `beforePack` hookja: `scripts/before-pack.js`) a csomagolás előtt beírja a titkot a buildbe, utána törli az ideiglenes fájlt. Ha nincs titok, a build akkor is lefut, csak figyelmeztet.

**GitHub Actions – a repó titkai** (GitHub → a repó → **Settings → Secrets and variables → Actions → New repository secret**):

| Titok neve | Kötelező? | Mire való |
|---|---|---|
| `GOOGLE_CLIENT_SECRET` | a Google-bejelentkezéshez igen | a Google OAuth kliens titka; a workflow a buildbe teszi. A futás „Titkok ellenőrzése” lépése kiírja, hogy megvan-e (az értéket nem) |
| `FIREBASE_SERVICE_ACCOUNT` | a Hosting deploy-hoz igen | a `treeai-app` Firebase projekt **szolgáltatásfiókja JSON**-ként (Firebase konzol → a projekt → ⚙ **Project settings → Service accounts → Generate new private key** → a letöltött JSON teljes tartalma). A workflow fájlba írja, a `GOOGLE_APPLICATION_CREDENTIALS`-t ráállítja, és lefuttatja: `firebase-tools@13 deploy --only hosting --project treeai-app` (csak a letöltő oldal HTML-jei és a `version.json` mennek fel) |
| `FIREBASE_TOKEN` | nem (régi ág) | csak akkor kell, ha `FIREBASE_SERVICE_ACCOUNT` nincs meg: akkor ezzel a tokennel deployol a Hostingra (`--token …`); a tokent a `npx firebase-tools@13 login:ci` adja. Ha egyik sincs, a GitHub Release akkor is létrejön, csak a letöltő oldalt kézzel kell feltölteni |

A GitHub Release-hez nem kell külön titok: a workflow a futás saját tokenjével (`GITHUB_TOKEN`, `permissions: contents: write`) futtatja a `gh release create` / `gh release upload --clobber` parancsot a `Noel-Mtf/treeai` repóban.

**Ha épp nincs kliens-titok:** az app minden más funkciója ugyanúgy működik (e-mail + jelszó bejelentkezés, demó mód, eszközök…), csak a Beállítások → Fiók fül a Google résznél kiírja, hogy hiányzik a kliens titka (`GOOGLE_CLIENT_SECRET`), és a „Folytatás Google-fiókkal” gomb letiltva vár. Ha a mezőbe beírod és elmented, azonnal működik.

**Mit ne tegyél a repóba:** `.env`, `src/main/build-secrets.json`, `*.pem`, `*.key` – mind a `.gitignore`-ban van. Az `npm test` részeként a `scripts/secrets-selftest.js` azt is ellenőrzi, hogy a forrásban és a dokumentációban nincs beégetett kliens-titok.

**A nyilvános repó ellenőrzőlistája (már megtörtént; ha újra kellene kezdeni):**

1. `git status` – ne legyen benne `.env` vagy `src/main/build-secrets.json`.
2. Nézd meg, hogy a titok a git-történetben sem szerepel (`git log -p | grep GOCSPX`, illetve GitHub secret scanning). A 0.2.2 előtti forráscsomagokban és az akkori commitokban a kliens-titok még benne volt: **ha ilyen commit került a repóba, a titkot a Google Cloud Console-ban rotálni kell** (Credentials → az asztali kliens → új titok kérése, a régi törlése), mert a történetből való törlés (pl. `git filter-repo`) nem elég, ha a titok már kiszivárgott. A rotált titkot tedd a GitHub Secrets közé `GOOGLE_CLIENT_SECRET` néven.
3. GitHub → a repó → **Settings → General → Danger Zone → Change visibility → Make public** – a `Noel-Mtf/treeai` repó nyilvános, tiszta történettel (a 0.2.2-es forrásból, titok nélkül).
4. A titkok (Secrets) nyilvános repóban is rejtve maradnak, és a forkokból induló futtatások nem kapják meg őket; ez a workflow csak kézzel (`Run workflow`) vagy `v*` címkére indul. A nyilvános repó miatt a telepített app a GitHub Releases-t bejelentkezés nélkül olvassa.

**Mennyire védi ez a titkot?** Az `app.asar` nem titkosítás: aki a telepítőt kibontja, a beépített kliens-titkot ki tudja olvasni (a Google az „installed” típusú asztali klienseknél ezt eleve így kezeli). Ha erősebb védelem kell, a felhasználó a Beállítások → Fiók fülön a saját Google Cloud kliense titkát adhatja meg, vagy később egy saját token-közvetítő szerver válthatja ki a beágyazott titkot. Ha a titok kiszivárog, a Google Cloud Console-ban egy kattintással új titok kérhető, a régi törölhető.

## Telepítő (.exe) kiadása – GitHub Releases és letöltő oldal a treeai-app.web.app-on

A TreeAI **0.2.3** verziótól a **telepítő és az automatikus frissítés forrása a GitHub Releases** (`https://github.com/Noel-Mtf/treeai/releases`), a **letöltő oldal** pedig a **treeai-app** Firebase projekt Hostingján van (`https://treeai-app.web.app/treeai/`).

- **Miért?** A Firebase Hosting ingyenes (Spark) csomagja nem engedi végrehajtható fájl feltöltését („Executable files are forbidden on the Spark billing plan”). A GitHub Releases ingyenesen tárolja a telepítőt, a `.blockmap`-ot és a `latest.yml`-t is; a Hostingon csak a letöltő oldal (HTML + `version.json`) marad.
- **Miért 0.2.3?** A 0.2.2-es `.exe` a régi, generic feedre (`https://treeai-app.web.app/treeai-updates`) mutat, ezért az nem tud átállni a GitHub Releases-re: az első GitHub-os kiadás a **0.2.3**, innen frissülnek majd a következő verziók.
- **Telepítő + frissítési fájlok** (GitHub Release, `v<verzió>` címke, `--latest`): `TreeAI-Setup-x.y.z.exe`, `TreeAI-Setup-x.y.z.exe.blockmap`, `latest.yml` – mind a `dist/` mappából.
- **Letöltő oldal**: `https://treeai-app.web.app/treeai/` (a gyökér ide irányít) – a gomb a GitHub Releases legutóbbi kiadásának telepítőjére mutat: `https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-x.y.z.exe`; mellette link a kiadásokhoz (`https://github.com/Noel-Mtf/treeai/releases`).
- A `firebase.json` kizárja az `*.exe`, `*.blockmap` és `latest.yml` fájlokat, így a Hosting deploy nem bukik el a Spark csomag korlátján.

### Mit tegyek a forráscsomaggal (zip), hogy a felhasználó .exe-t kapjon?

A zip **forráskód**, nem telepítő. A `.exe`-t Windowson kell legyártani: a Linuxon épített telepítő nem használható, mert a natív modulok (pl. a képfeldolgozó canvas) platformhoz kötöttek, és a telepítő készítője (NSIS) Linuxon Windowson kívül csak wine-nal fut. Két út van, mindkettő ugyanazt adja: egy `TreeAI-Setup-x.y.z.exe` telepítőt, a `latest.yml`-t és a `.blockmap`-ot a GitHub Release-be, valamint a letöltő oldal HTML-jeit a Hostingra.

**0. Egyszeri előkészítés: a Hosting bekapcsolása a treeai-app projektben.** Ha a `https://treeai-app.web.app` még „Site Not Found” oldalt ad, a [Firebase konzolban](https://console.firebase.google.com) nyisd meg a **treeai-app** projektet → bal oldali menü **Build → Hosting → Get started**, és fejezd be a varázslót (saját domain később is hozzáadható). A varázsló `firebase init` lépését nem kell lefuttatni: a `firebase.json` és a `.firebaserc` már a repóban van. Ez egyszeri, ingyenes lépés. A `firebase.json` `public` mappája a `release/`, az `ignore` listában ott van a `**/*.exe`, `**/*.blockmap` és `**/latest.yml` – a Hostingra tehát csak HTML és `version.json` kerül.

**A) GitHub Actions – nem kell Windows gép (ajánlott)**

1. A kód a `Noel-Mtf/treeai` (nyilvános) repóban van; a repó gyökere a `treeai` mappa tartalma (a `.github/workflows/release-windows.yml` is benne van). A forrás nem tartalmaz titkot (lásd „Titkok és nyilvános repó”).
2. **Titkok** (GitHub → a repó → Settings → Secrets and variables → Actions → New repository secret):
   - `GOOGLE_CLIENT_SECRET` = a Google OAuth kliens titka (enélkül a kész appban a Google-bejelentkezés jelzi, hogy hiányzik),
   - `FIREBASE_SERVICE_ACCOUNT` = a `treeai-app` Firebase projekt szolgáltatásfiókja JSON-ként (Firebase konzol → ⚙ Project settings → Service accounts → Generate new private key → a JSON teljes tartalma) – ezzel tölti fel a workflow a letöltő oldalt a Hostingra,
   - opcionális, régi ág: `FIREBASE_TOKEN` (`npx firebase-tools@13 login:ci`), csak ha a szolgáltatásfiók nincs meg.
3. GitHub → a repó → **Actions** → bal oldalon „Windows telepítő készítése” → **Run workflow** (vagy `v0.2.4` címke feltolása). A futás kb. 10–15 perc: Windowson lefuttatja a teszteket (`npm test`), legyártja a telepítőt (`npm run dist`), összeállítja a letöltő oldalt (`npm run publish:update`), feltölti az artifactot, **létrehozza a GitHub Release-t** (`gh release create v0.2.4 --repo Noel-Mtf/treeai … --latest`, ha már létezik: `gh release upload --clobber`), majd ha van `FIREBASE_SERVICE_ACCOUNT` (vagy `FIREBASE_TOKEN`), feltölti a letöltő oldalt a Hostingra. A „Titkok ellenőrzése” lépés kiírja, hogy a titkok megvannak-e (az értékeket nem).
4. A futás oldalának alján, az **Artifacts** résznél letölthető a **TreeAI-windows-telepito**: a letöltő oldal (`index.html`, `treeai/index.html`, `treeai-updates/index.html`, `treeai-updates/version.json`) és a kiadás fájljai (`latest.yml`, `.exe`, `.blockmap`).
5. Ha a repóban nincs Hosting-titok, a `release/` mappa tartalmát kézzel kell feltölteni a Hostingra (lent, 4. pont). A GitHub Release ettől függetlenül elkészül.
6. Kész: a `https://treeai-app.web.app/treeai/` oldalon a gomb a GitHub Release legutóbbi telepítőjét adja, a telepített app pedig a GitHub Releases `latest.yml`-je alapján frissül.

**B) Windows gép (PowerShell, Node.js 22-vel)**

1. Csomagold ki a zipet egy mappába, és ott nyiss PowerShellt. A Google-bejelentkezéshez készíts `.env` fájlt a projekt gyökerébe a `.env.example` mintájára (`GOOGLE_CLIENT_SECRET=…`); enélkül a build is elkészül, csak a Google-bejelentkezés jelzi majd, hogy hiányzik a kliens titka.
2. `npm ci` → `npm test` → `npm run dist` → `npm run publish:update`. (Vagy dupla kattintás a `build-windows.bat`-ra, ami ugyanezt lefuttatja, és a végén kiírja a `release/` mappa tartalmát meg a feltöltési parancsokat.)
3. **GitHub Release**: a `publish:update` kiírja a kész parancsot, pl.
   `gh release create v0.2.4 --repo Noel-Mtf/treeai --title "TreeAI 0.2.4" --notes "TreeAI 0.2.4 – Windows telepítő (automatikus frissítés a GitHub Releases-ről)." --latest dist/latest.yml dist/TreeAI-Setup-0.2.4.exe dist/TreeAI-Setup-0.2.4.exe.blockmap`
   (ha a kiadás már létezik: `gh release upload v0.2.4 --repo Noel-Mtf/treeai --clobber dist/latest.yml dist/TreeAI-Setup-0.2.4.exe dist/TreeAI-Setup-0.2.4.exe.blockmap`). A `gh` a GitHub CLI (`gh auth login` egyszer), de a GitHub weben is meg lehet csinálni: Releases → „Draft a new release” → új címke `v0.2.4` → a `dist/`-ből a `latest.yml`, a `.exe` és a `.blockmap` feltöltése → „Set as the latest release” → Publish.
4. **Letöltő oldal**: `npx firebase-tools@13 login`, majd `npx firebase-tools@13 deploy --only hosting --project treeai-app` (a `release/` mappából csak a HTML-ek és a `version.json` mennek fel).

A részletes lépések:

### 1. Verziószám növelése

Minden új kiadás előtt növeld a `package.json` `version` mezőjét (pl. `0.2.4` → `0.2.5`; a `package-lock.json`-ban a gyökér `version` is kövesse). Az app csak akkor frissül, ha a `latest.yml`-ben nagyobb verziószám szerepel, mint a telepített példányé. A fájlok neve a verzióból jön (`TreeAI-Setup-0.2.4.exe`), és a workflow a `package.json`-ból olvassa a címkét (`v0.2.4`).

### 2. Telepítő legyártása – A) Windowson, saját gépen

Node.js 22-vel, a projekt mappájában (PowerShell):

```
npm ci
npm test
npm run dist
npm run publish:update
```

- `npm run dist` → `dist/TreeAI-Setup-0.2.3.exe`, `dist/latest.yml`, `dist/TreeAI-Setup-0.2.3.exe.blockmap`, `dist/win-unpacked/` (electron-builder, NSIS telepítő, x64, magyar nyelvű telepítővarázsló). A `package.json` → `build.publish` beállítása a **GitHub** (`provider: github`, `owner: Noel-Mtf`, `repo: treeai`, `releaseType: release`, `channel: latest`) – ezt kapja az `app-update.yml` is. A `scripts/dist.js` ezt nem írja felül: a `TREEAI_UPDATE_URL` környezeti változó csak figyelmeztet (futásidőben egyéni, generic feedként számít), a build akkor is `--publish never` kapcsolóval fut, a feltöltést a `gh` CLI és a Firebase CLI végzi.
- `npm run publish:update` → összeállítja a `release/` mappát a Hostingra: `release/index.html` (a gyökér átirányítása a `/treeai/` oldalra), `release/treeai/index.html` (letöltő oldal), `release/treeai-updates/index.html` (ugyanaz a `/treeai-updates/` útvonalon) és `release/treeai-updates/version.json` (verzió, fájlnév, méret, letöltő link, kiadás linkje). `.exe`, `.blockmap` és `latest.yml` **nem** kerül a `release/` mappába – azok a `dist/`-ben maradnak a GitHub Release-hez; a `publish:update` a `release/` mappából előbb törli a korábbi fájlokat (régi `.exe`-k sem maradnak), és kiírja a `gh release create` / `gh release upload --clobber` és a `firebase deploy` parancsot.

### 3. Telepítő legyártása – B) GitHub Actionsben (Windows gép nélkül)

A repóban van `.github/workflows/release-windows.yml`. GitHubon: **Actions → „Windows telepítő készítése” → Run workflow** (vagy `v0.2.4` címke feltolása). A workflow-nak `permissions: contents: write` joga van (a GitHub Release-hez a `GITHUB_TOKEN`-nel), a lépések: `actions/checkout`, Node.js 22, a titkok ellenőrzése (`scripts/build-secrets.js status`), `npm ci`, `npm test`, `npm run dist`, `npm run publish:update`, az artifact feltöltése (**TreeAI-windows-telepito**), **GitHub Release** (`gh release create v<verzió> --repo Noel-Mtf/treeai --latest dist/latest.yml dist/TreeAI-Setup-<verzió>.exe dist/…blockmap`; ha a kiadás már létezik, `gh release upload --clobber`), összegzés a futás oldalán, végül a Hosting deploy (`firebase-tools@13 deploy --only hosting --project treeai-app`) a `FIREBASE_SERVICE_ACCOUNT` szolgáltatásfiókkal (`GOOGLE_APPLICATION_CREDENTIALS`), vagy ha az nincs, a `FIREBASE_TOKEN` tokennel. A workflow `TREEAI_UPDATE_URL`-t nem állít be – a GitHub-os publish beállítás marad érvényben.

### 4. A letöltő oldal feltöltése a treeai-app.web.app-ra

A repó gyökerében lévő `firebase.json` a `release/` mappát publikálja a `treeai-app` projekthez (`.firebaserc`: `"default": "treeai-app"`), így a mappa szerkezete egyben az URL-szerkezet:

| Fájl | URL |
| --- | --- |
| `release/index.html` | `https://treeai-app.web.app/` (átirányít a `/treeai/` oldalra) |
| `release/treeai/index.html` | `https://treeai-app.web.app/treeai/` (letöltő oldal; a gomb a GitHub Release legutóbbi `.exe`-jére mutat) |
| `release/treeai-updates/index.html` | `https://treeai-app.web.app/treeai-updates/` (ugyanaz a letöltő oldal) |
| `release/treeai-updates/version.json` | `https://treeai-app.web.app/treeai-updates/version.json` (verzió, fájlnév, méret, letöltő link) |

A `.exe`, `.blockmap` és `latest.yml` **nincs** a Hostingon (a `firebase.json` `ignore` kizárja őket, a Spark csomag nem engedné a feltöltésüket). A `firebase.json` a `version.json`-hoz és a `/treeai/**` oldalakhoz `Cache-Control: no-cache` fejlécet ad, hogy a böngésző mindig a friss változatot lássa. Két út:

- **Firebase CLI**: a projekt gyökeréből `npx firebase-tools@13 login` (egyszeri, böngészős bejelentkezés), majd `npx firebase-tools@13 deploy --only hosting --project treeai-app`. Előfeltétel, hogy a Hosting egyszer be legyen indítva (0. lépés). Szolgáltatásfiókkal: `$env:GOOGLE_APPLICATION_CREDENTIALS="C:\útvonal\firebase-sa.json"; npx firebase-tools@13 deploy --only hosting --project treeai-app`.
- **Kézi feltöltés** a Firebase konzolban: Hosting → `treeai-app.web.app` → „Fájlok feltöltése” (vagy „Add release”) – a `release/` mappa tartalmát a megfelelő útvonalakra.

A workflow végén ez automatikusan megtörténik, ha a repó titkai között van `FIREBASE_SERVICE_ACCOUNT` (ajánlott) vagy `FIREBASE_TOKEN`; ha egyik sincs, a GitHub Release akkor is elkészül, csak ez a lépés marad ki.

### 5. Hogyan frissül a telepített app

1. A felhasználó a `https://treeai-app.web.app/treeai/` oldalról letölti a legújabb `.exe`-t (a gomb a GitHub Releases legutóbbi kiadására mutat), és telepíti (vagy egy korábbi verziót telepített).
2. Új verzió kiadásakor (nagyobb `version` a `package.json`-ban, és egy új GitHub Release `v<verzió>` címkével, `--latest` jelöléssel, benne a `latest.yml`, a `TreeAI-Setup-x.y.z.exe` és a `.blockmap`) a telepített app az induláskor vagy 6 órán belül észreveszi: a GitHub Releases legutóbbi kiadásának `latest.yml`-jét olvassa (`https://github.com/Noel-Mtf/treeai/releases/latest/download/latest.yml`).
3. Automatikusan letölti a háttérben, szól, hogy „Új TreeAI verzió töltődött le – a következő újraindításkor települ.”; a Névjegy fülön azonnal is telepíthető.
4. Egyéni kiszolgáló: ha a Beállítások → Névjegy fülön meg van adva egy URL (vagy futásidőben a `TREEAI_UPDATE_URL`), az app generic kiszolgálóként onnan frissül (`{url}/latest.yml`, mellette a telepítő). A régi `https://treeai-app.web.app/treeai-updates` cím a beállításban figyelmen kívül marad.

### 6. Amit Sandboxon nem lehet kipróbálni

- A Windows `.exe` tényleges legyártása és telepítése: a buildkonfiguráció (electron-builder NSIS, ikonok, magyar telepítő, `publish: github` a Noel-Mtf/treeai repóra), a `publish:update` és a GitHub Actions workflow kész. A Sandboxon (Linux, aarch64) a `npm run dist` wine-nal lefutott: `dist/TreeAI-Setup-0.2.3.exe`, `dist/latest.yml`, `dist/TreeAI-Setup-0.2.3.exe.blockmap`, `dist/win-unpacked/`; a `resources/app-update.yml` a GitHub-os beállítást kapta (`provider: github`, `owner: Noel-Mtf`, `repo: treeai`, `releaseType: release`, `channel: latest`), az `app.asar` pedig titok nélkül nem tartalmaz `build-secrets.json`-t. A Sandboxon épült `.exe` a Linuxos natív canvas-modul miatt nem terjeszthető – a valódi telepítőt Windowson vagy a GitHub Actions Windows futása készíti el.
- A valódi frissítés a GitHub Releases-ről: a frissítő folyamatot mock `autoUpdater`-rel önteszt ellenőrzi (a GitHub-os feed beállítása, a régi treeai-updates cím figyelmen kívül hagyása, egyéni generic URL); élesben az első GitHub-os kiadás (0.2.3) után, Windowson derül ki.
- Az `.exe` nincs kódaláírva (nincs hitelesítési tanúsítvány), ezért a Windows SmartScreen az első indításnál figyelmeztethet („További információ” → „Futtatás mindenképp”).
- A valódi GPS-helyzet Windowson a rendszer helyszolgáltatásából jön (PowerShell + `Windows.Devices.Geolocation`); a Sandboxon a hálózati hely (ipwho.is, Budapest) és a kézi hely volt tesztelhető.

## Windowson hogyan működik

A platformfüggő döntések egy helyen, tiszta függvényekként vannak (`src/main/platform.js`), ezeket a főfolyamat és a képernyővezérlés használja; az önteszt (`scripts/platform-selftest.js`) mindegyiket Windowshoz és Linuxhoz is ellenőrzi. Windowson így viselkedik:

- **Átlátszó kisállat-ablak (TreeAI Bot)**: keret nélküli (`frame: false`), átlátszó (`transparent: true`, `backgroundColor: '#00000000'`), árnyék nélküli (`hasShadow: false`), a tálcán nem látszó (`skipTaskbar: true`), mindig felül lévő ablak. Windowson ezen felül `thickFrame: false` és `roundedCorners: false` – vastag keret és Aero árnyék nélkül a sarkok valóban átlátszók maradnak. A réteg a `screen-saver` szint (`setAlwaysOnTop(true, 'screen-saver')`), ami a tálcánál is feljebb van. A „minden munkaterületen látható” (`setVisibleOnAllWorkspaces`) csak Windowson kimarad, mert ott nincs értelme. Az ablak `showInactive()`-val jelenik meg, tehát nem veszi el a fókuszt attól, amin dolgozol.
- **Lehelyezés a tálcára**: húzás végén a `platform.settlePetBounds` a munkaterület (`screen.getPrimaryDisplay().workArea`, ami Windowson a tálca fölötti terület) alsó széléhez igazítja a kisállatot, ha 14 px-en belül van – így „ráül” a tálcára; a bal és jobb szélhez 60 px-en belül tapad. A tálca magassága a munkaterületből hiányzik, ezért a tálca tetejére kerül.
- **Quick Chat lehúzása a tálcára**: ha az ablak alsó széle 8 px-en belül (Windowson; más rendszeren 12 px) megközelíti a munkaterület alját, a `platform.taskbarSnap` jelzi, és a Quick Chat a `quickMinimizePlan` szerint kicsinyítődik: `setSkipTaskbar(false)` (megjelenik a tálcán) majd `minimize()`. A tálcán lévő ikonra kattintva visszaáll, és a `restore` esemény újra `skipTaskbar: true`-t állít, hogy csak kicsinyített állapotban látszódjon a tálcán.
- **Kisállat élő viselkedése (TreeAI Bot)**: a platformfüggő részek a `src/main/petplatform.js`-ben vannak elkerítve. Windowson a képernyőn lévő szövegeket, gombokat és ikonokat a **Windows UI Automation** olvassa ki (PowerShell 5.1 + `UIAutomationClient`: `Text`, `Edit`, `Button`, `SplitButton`, `MenuItem`, `CheckBox`, `RadioButton`, `TabItem`, `Hyperlink`, `ListItem`, `TreeItem`, `DataItem` elemek, legfeljebb 320, csak a láthatóak, a képernyő-pixel koordinátákat a `screen.screenToDipPoint` váltja DIP-re). Ha ez nem ad találatot vagy hibára fut (pl. nincs PowerShell, letiltott UIA), tartalék a **képernyő-OCR** (`desktopCapturer` kép + `tesseract.js`, magyar és angol nyelvvel, a szövegsorok helyét a képből számolja). Két egymás utáni UIA-hiba után 5 percig csak OCR fut, hogy ne lassuljon a gép. A tálca pereme a munkaterület alsó széle (`workArea.y + workArea.height - méret`), az egér helye és a tétlenség az Electron `screen.getCursorScreenPoint()` / `powerMonitor.getSystemIdleTime()` hívásából jön. A célpontok beolvasása csak akkor történik, ha a madár épp a tálcán áll vagy leszállt (és a roam be van kapcsolva), 0,65–1,2 mp-enként; a célpont kiválasztása, a leszállási pont, a görgetés követése, a fejbe verés és a megakadás mind a tiszta állapotgépben (`petbrain.js`) van, amit a `scripts/pet-selftest.js` önteszt ellenőriz. A kalitka ablaka `floating` rétegű (a madár `screen-saver` rétege fölötte marad), a képernyő jobb széléhez igazítva csúszik be, és `setIgnoreMouseEvents(true)`-szel nem fogja el a kattintásokat.
- **Képernyővezérlés**: a `screen_screenshot` mindenhol az Electron `desktopCapturer`-jével készül. A kattintás, gépelés és billentyű Windowson a `powershell` háttéren fut: `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand …`, benne `Add-Type`-tal betöltött `user32.dll` (`SetCursorPos`, `mouse_event`) és `System.Windows.Forms.SendKeys`. A backendet a `platform.screenBackend()` választja: Windowson `powershell`, Linuxon `xdotool` (ha van), macOS-en nincs. Minden hívás jóváhagyáshoz kötött.
- **Globális billentyű**: a `Ctrl+Shift+Space` a `globalShortcut.register('CommandOrControl+Shift+Space')` hívással regisztrálódik, és ugyanazt a Quick Chat ablakot nyitja/zárja, mint a főablak gombja. Ha egy másik program már lefoglalta, a regisztráció nem sikerül, és a Quick Chat a főablakból továbbra is nyitható.
- **Helyadat (GPS)**: a `get_location`, `weather_forecast` és `route_plan` Windowson a rendszer helyszolgáltatását kéri le (`powershell.exe -NoProfile -NonInteractive -EncodedCommand …` + `Windows.Devices.Geolocation.Geolocator`, pontossági szűrővel, 10 s időkorláttal). Ha a helyszolgáltatás ki van kapcsolva (Gépház → Adatvédelem és biztonság → Hely), vagy a PowerShell nem ad koordinátát, a hálózati helyre (ipwho.is), majd a kézi helyre esik vissza, és ezt a kártya jelvénye is mutatja. A Sandboxon (Linux) csak a hálózati és a kézi út volt tesztelhető; a Windows-ág kódja a `src/main/geo.js`-ben van, és az önteszt a PowerShell hívás felépítését ellenőrzi.
- **Mikrofon (diktálás)**: a főfolyamat `session.setPermissionRequestHandler`-rel csak a megbízható eredetű (`file:`, `http://127.0.0.1`, `http://localhost`) ablakoknak engedi a `media` engedélyt. Windowson ezen felül a rendszer mikrofon-engedélye is kell (Gépház → Adatvédelem és biztonság → Mikrofon).
- **OCR a telepítőben**: a `tesseract.js`, `tesseract.js-core`, `pdf-to-img`, `pdfjs-dist`, `@napi-rs` és `@modelcontextprotocol` csomagok `asarUnpack`-pal az `app.asar.unpacked` mappába kerülnek, mert a Tesseract WASM munkafájlokat és a natív canvas-modult fájlból kell betölteni; a nyelvi adatfájlok az első használatkor töltődnek le a `%TEMP%\treeai-ocr-lang` mappába.
- **Telepítő**: NSIS (`TreeAI-Setup-x.y.z.exe`, `oneClick: false`, `perMachine: false`, `allowToChangeInstallationDirectory: true`, magyar nyelvű varázsló, `build/icon.ico` ikonok, asztali ikon, Start menü „TreeAI”, telepítés után az app elindul, eltávolításkor az adatmappa megmarad). A `latest.yml`-t a build készíti, és a `TreeAI-Setup-x.y.z.exe`-vel meg a `.blockmap`-bal együtt a GitHub Release-be (`v<verzió>`, `--latest`) kerül; a frissítést az `electron-updater` alapból a **GitHub Releases**-ről ellenőrzi (`app-update.yml`: provider `github`, owner `Noel-Mtf`, repo `treeai`, `releaseType: release`, `channel: latest`), letölti és telepíti. Ha a Névjegy fülön egyéni frissítési kiszolgáló van megadva (vagy futásidőben a `TREEAI_UPDATE_URL`), akkor generic kiszolgálóként onnan frissül.
- **Adatmappa-védelem**: `C:\TreeAI-Data` – indításkor `icacls` elveszi az örökölt jogokat, és csak a saját felhasználót meg a SYSTEM-et hagyja. Ha a `C:\TreeAI-Data` nem hozható létre (nincs jogosultság, írásvédett meghajtó), az app a `%LOCALAPPDATA%\TreeAI-Data` mappára áll át, és ezt a `bootstrap.json`-ban meg is jegyzi.
- **Hibanapló**: a főfolyamat kezeletlen hibái (`uncaughtException`, `unhandledRejection`, indulási hiba) a `<adatmappa>\logs\errors.log` fájlba kerülnek; ha az indulás megszakad, a felhasználó magyar hibaüzenetet lát az ablakban a napló útvonalával.
- **Amit a fejlesztői környezet nem tud igazolni**: a tesztek Linuxon, Xvfb alatt futnak. A valódi Windows ablak-átlátszóság, a tálca fölötti réteg, a tálcára kicsinyítés megjelenése és a PowerShell-es kattintás/gépelés éles viselkedése Windowson még szemmel ellenőrizendő; a kód ezekre a platform szerint el van kerítve, és a döntések önteszttel ellenőrzöttek.

## Mi nem készült el / korlátok

- **Külön e-mail cím és postafiók ügynökönként**: nem valósult meg. Ingyenes megoldás nem áll rendelkezésre megbízhatóan; később Gmailen a `cím+ügynök@gmail.com` címkézés vagy saját domaines aliasok adhatnának megoldást, de ehhez a felhasználó postaládájának és szolgáltatójának beállítása kell.
- **Google-bejelentkezés a beépített böngészőben**: a böngésző külön munkamenete és a bejelentkezések mentése adott, de a Google a beágyazott böngészőkben korlátozhatja a bejelentkezést; ezt nem teszteltük éles Google-fiókkal. Ha elakad, az „Megnyitás külső böngészőben” gombbal Chrome-ban folytatható.
- **Valódi LLM- és képhívások**: a kód OpenAI-kompatibilis, natív Anthropic és natív Gemini streaming chatet, valamint OpenAI-kompatibilis képgenerálást valósít meg, de a tesztkörnyezetben nem volt API kulcs, ezért éles szolgáltatóval nem futott; ezek a helyi mock szerverekkel (SSE stream, eszközhívás, kép) ellenőrzöttek, a felületi teszt pedig demó motorral fut. Az első valódi kulccsal érdemes a „Kapcsolat tesztelése” gombbal kezdeni.
- **MCP HTTP/SSE**: kódban támogatott, csak a stdio utat teszteltük valódi szerverrel.
- **WebDAV**: helyi mock szerverrel tesztelt (feltöltés, lista, visszaállítás); valódi Nextcloud/ownCloud/SharePoint szerverrel nem próbált. A mentés egyetlen JSON-csomag, nagy adatmappánál (sok kép, nagy tudásbázis) a feltöltés több tíz MB is lehet.
- **PDF/DOCX kinyerés és OCR**: a digitális (szöveges) PDF-ekből és a modern DOCX-ekből közvetlenül nyeri ki a szöveget; a szkennelt PDF-eket és a képeket helyi OCR-rel (Tesseract) olvassa, ha a digitális szöveg 40 karakternél rövidebb. Az OCR pontossága a kép minőségétől függ (a tesztképen a „TreeAI” szót „TreeAl”-nak olvasta), a PDF-oldalakat kétszeres nagyításban (kb. 144 DPI) képesíti és alapból legfeljebb 8 oldalt olvas. A jelszóval védett PDF-eket nem olvassa, a régi `.doc` (Word 97) formátum nem támogatott. Az OCR a tesztekben valódi képpel és vektoros PDF-fel futott (`scripts/ocr-selftest.js`), nyomtatott magyar/angol szövegen érdemes egyszer kipróbálni.
- **Hangbemenet (diktálás)**: a felvétel és a beszédleírás kérése kódban kész, és mock HTTP szerverrel tesztelt (`scripts/speech-selftest.js`); valódi beszédleírás csak API kulccsal, Whisper-képes szolgáltatóval működik, éles szolgáltatón nem próbáltuk. A böngésző mikrofonjogát a tesztkörnyezetben nem lehetett valódi felvétellel kipróbálni (nincs mikrofon a szerveren).
- **Felolvasás**: a gép beépített hangját használja (`speechSynthesis`), tehát a hangminőség a Windowson telepített hangoktól függ; a fejlesztői környezetben nem volt beszédhang, ezért ott csak a gomb működését és a hiba kezelését ellenőriztük.
- **Statisztika**: a számok a helyi adatokból becsültek (a token kb. 4 karakter/token arányú becslés, nem a szolgáltató számlálója); a 14 napos diagram a beszélgetésekben lévő üzenetek dátumából számol.
- **Automatikus frissítés**: a folyamat (állapotok, keresés, automatikus letöltés, telepítés, hibák, GitHub-os és egyéni generic feed) mock `autoUpdater`-rel önteszttel ellenőrzött; valódi frissítés csak telepített Windows-os csomagból, a GitHub Releases-en lévő valódi `latest.yml`-lel működik, ezt még nem próbáltuk (a 0.2.3-as kiadás feltöltése a Noel feladata: a repó nyilvánosítása, a titkok és a workflow futtatása). A 0.2.2-es `.exe` még a régi, generic feedre mutat, ezért az nem frissül a GitHub Releases-ről. A frissítési csomag aláírása nincs beállítva (a Windows SmartScreen figyelmeztethet).
- **Diagramok és árfolyamok**: a diagramok saját SVG-rajzok, egy közös függőleges tengellyel; ha két árfolyam nagyságrendben nagyon eltér (pl. EUR→HUF 365 és EUR→USD 1,07), a kisebb érték a nagy skálán lapos vonalként látszik (a táblázatban és a szövegben mindkettő pontos). Az árfolyamok az Európai Központi Bank napi (munkanapi) jegyzései, hétvégén az utolsó elérhető nap; a forrás frankfurter.dev, kulcs nélkül. A `make_chart` diagramok értékei a kérésben megadott számokból vagy a modell által adott adatokból származnak – az app nem ellenőrzi őket.
- **Helyadat**: a helyzet csak akkor kérdezhető le, ha a felhasználó engedélyezte (Beállítások › Hely, vagy az engedélykártyán a „tartósan engedélyezem” négyzet); a kártya jelvénye mutatja, hogy pontos GPS, hálózati (város szintű) vagy kézi hely volt-e. A hálózati hely a szolgáltató IP-alapú becslése (a tesztben Salgótarjánt adta), nem a valódi tartózkodási hely.
- **Token-becslés**: hozzávetőleges (karakter/3,5), nem a szolgáltató pontos számlálója.
- **Webes keresés**: a beépített kereső kulcs nélkül, korlátozottan működik; a valódi szolgáltatók (Tavily, Brave, Serper, SearXNG) kulcsot igényelnek. A `web_fetch` a JavaScripttel utólag betöltött oldalakról csak a kezdeti HTML-t látja.
- **„+ File” szerkesztő**: szöveges fájlokra való, legfeljebb 4 MB méretig; bináris fájlt (kép, PDF, Office) nem nyit meg, arra magyar üzenetet ad. Nincs szintaxiskiemelés és kódkiegészítés (sorszámozott, monospace szerkesztő). A mentés nem automatikus: Ctrl+S / „Mentés”, és a fájl csak a megerősítő ablak után íródik ki. A visszavonás (undo/redo) csak a munkamenet alatt él, a nyitott dokumentumok viszont újraindítás után is megmaradnak. Az AI szerkesztése a demó motorral célzott csere/sorcsere szinten tesztelt; valódi modellnél a pontosság a modell eszközhívásán múlik.
- **Quick Chat / TreeAI Bot**: a Ctrl+Shift+Space globális billentyű Windowson más ablakból is működik; ha egy másik app már lefoglalta ezt a kombinációt, nem regisztrálódik. A kisállat húzása, a tálcára kicsinyítés és a kis ablakból a főablakba nagyítás a felületi teszten (Xvfb) átment; Windowson a tálcára kicsinyítés megjelenését érdemes egyszer szemmel ellenőrizni. Demó módban a Quick Chat a TreeBit (Bit) ügynökkel általános demó választ ad; valódi fájlmunkához TreeByte-ot kell választani, vagy valódi modellt beállítani.
- **Kisállat élő viselkedése (0.2.4)**: az állapotgép (tálca, unatkozó ugrás, célpontra szállás, görgetés követése, fejbe verés, megakadás, ijedés/zuhanás, meglepődés, húzás, a három viselkedési mód) és a platformréteg tiszta függvényei (tálca pereme, UI Automation JSON feldolgozása, OCR blokkok, DIP-váltás) önteszttel ellenőrzöttek (`scripts/pet-selftest.js`), a felületi teszten pedig a pózok (repülés, fejbe verés csillagokkal), a szemkövetés, a három kattintásos Quick Chat és a kalitka-animáció végigfutott. Ami a Sandboxon (Linux, Xvfb, virtuális képernyő) nem próbálható élesben: a **Windows UI Automation** valódi ablakokon (a PowerShell szkript felépítését az önteszt ellenőrzi), a **képernyő-OCR** valódi asztali képen (a feldolgozó és a tesseract.js worker kódja kész, az OCR-t a szövegfelismerő önteszt külön igazolja), a **valódi tálca** és a valódi egérmozgás/tétlenség (`powerMonitor`), valamint a többmonitoros skálázás. Ezek a részek hibánál csendben visszaesnek (UIA → OCR → nincs célpont, ilyenkor a madár a tálcán marad), és a Beállítások → TreeAI Bot fül kiírja, melyik backend elérhető.
- **Képernyő-eszközök**: a `screen_click`/`screen_type`/`screen_key` Linuxon `xdotool`-t igényel (a tesztkörnyezetben nem volt telepítve, ezért ott csak a képernyőkép-ág lett kipróbálva), Windowson PowerShell + user32.dll-t használ, Windowson nem teszteltük.
- **MCP katalógus**: a 300 bejegyzés a Registry adataiból származik; valódi elindítással nyolc szerver lett igazolva (Chrome DevTools, Playwright, Fájlrendszer, Everything, Memória, Context7, Wikipédia, Lépésenkénti gondolkodás), a többi 89 helyi szerver „Nem ellenőrzött”, és első indításnál derül ki, hogy elindul-e. A GitHub MCP Docker nélkül nem indul. A távoli (HTTP/SSE) szerverek többsége OAuth-bejelentkezést kér. A Registryben nincs hivatalos Gmail/Drive/Google Workspace/Vercel/Sentry szerver.
- **Csatornák**: minden csatorna kódja és a webhook-fogadás (aláírás-ellenőrzéssel) helyi mock szerverekkel ellenőrzött; éles Telegram/Discord/Slack bottal, illetve Messenger/WhatsApp-val (Meta app + nyilvános HTTPS webhook) nem próbáltuk. A Messenger/WhatsApp a Meta konzolban beállított appot és elérhető webhook URL-t kér.
- **Fiók / Firebase**: a bejelentkezési folyamat mock végpontokkal lett tesztelve; valódi Firebase projekttel (a saját apiKey/authDomain/projectId adataiddal) nem. A Google-bejelentkezéshez egy Google Cloud „Desktop app” OAuth kliens kell, és a rendszerböngészőben zajlik. Felhő szinkron nincs.
- **Windows telepítő (`npm run dist`) és .exe letöltés**: az electron-builder konfiguráció kész (NSIS, magyar telepítő, `build/icon.ico`, `asarUnpack`, `publish: github` a Noel-Mtf/treeai repóra, `releaseType: release`, `channel: latest`), a `scripts/dist.js` wrapper a GitHub-os publish beállítással épít (`--publish never`, a `TREEAI_UPDATE_URL` nem írja felül), a `scripts/publish-update.js` állítja össze a Hostingra való `release/` mappát (letöltő oldal + gyökér-átirányítás + `version.json`, `.exe` nélkül) és kiírja a `gh release create` parancsot, a `.github/workflows/release-windows.yml` GitHub Actionsben legyártja a telepítőt, létrehozza a GitHub Release-t (`contents: write`, `gh release create … --latest`, létező kiadásnál `gh release upload --clobber`), és a `FIREBASE_SERVICE_ACCOUNT` szolgáltatásfiókkal (vagy régi ágként `FIREBASE_TOKEN`-nel) feltölti a letöltő oldalt a Hostingra. A Sandboxon (Linux, aarch64) a `npm run dist` wine-nal lefutott (`dist/TreeAI-Setup-0.2.3.exe`, `latest.yml`, `.blockmap`), az `app-update.yml` a GitHub-os beállítást kapta; a Sandboxon épült `.exe` a Linuxos natív modulok miatt nem terjeszthető, a valódi telepítő Windowson vagy a GitHub Actions Windows futásán készül el. Az `icacls`-védelem szintén Windows-only ág.
- **Valódi GPS**: a pontos helyzet Windowson a rendszer helyszolgáltatásából jön; a Sandboxon ez a lépés nem volt próbálható, itt a hálózati hely (ipwho.is → Budapest) és a kézi hely működött. A GPS-ág kódja kész, és a PowerShell-hívás felépítése önteszttel ellenőrzött.
- **Nincs** még: többfelhasználós mód, ügynökönkénti külön e-mail fiók, felhő szinkron. Az ügynökök közötti valós idejű „élő” átadás helyett a feladatokat a közös táblán és üzenetekben adják át, a fogadó a következő munkájakor kapja meg őket.

## Felépítés

```
src/main/        Electron főfolyamat
  main.js        ablak, IPC, jóváhagyások, RPC
  agent-runner.js  beszélgetésfutás, eszközhurok, delegálás, MCP-hívás
  llm.js         OpenAI/Anthropic/Gemini streaming, szolgáltató-előbeállítások, modelllista
  tools.js       eszközsémák és végrehajtók
  store.js       JSON tároló (ügynökök, beszélgetések, jegyzetek, feladatok)
  config.js      adatmappa, védelem
  build-secrets.js  build idején bekerülő titkok (GOOGLE_CLIENT_SECRET) olvasása: env → .env → build-secrets.json
  vault.js       titkos tároló (safeStorage)
  secret-flow.js elszigetelt titokbekérő ablak
  shell.js       parancsfuttatás
  mcp.js         MCP kliens (stdio/http/sse), alapértelmezett Playwright
  mcp-catalog.js, mcp-catalog.json, mcp-catalog-verified.json  MCP katalógus (300 szerver, állapotok, keresés, konverzió)
  channels.js    csatornák (Telegram, Discord, Slack, Messenger, WhatsApp, webhook szerver)
  account.js     TreeAI fiók (Firebase identity/token, Google OAuth loopback)
  platform.js    platformfüggő részek (kisállat- és Quick Chat ablak, tálca, képernyővezérlés backendje)
  screentools.js képernyőkép, kattintás, gépelés, billentyű (jóváhagyással)
  ocr.js         helyi OCR (tesseract.js + pdf-to-img) képre és PDF-re
  speech.js      beszédleírás (Whisper-kompatibilis végpont)
  stats.js       statisztika számítás a helyi adatokból
  updater.js     automatikus frissítés (electron-updater, állapotok)
  scheduler.js   üzemeltetett feladatok
  imagegen.js    képfestő (PNG író, demó generátor, API hívás)
  web.js         webes keresés (beépített, Tavily, Brave, Serper, SearXNG) és oldalolvasás
  kb.js          tudásbázis (darabolás, keresés)
  translate.js   fordítás (nyelvek, üzenetek)
  webdav.js      WebDAV kliens, mentés-csomag készítés és visszaállítás
  docparse.js    PDF/DOCX szövegkinyerés
  editor.js      „+ File” szerkesztő dokumentumtára (undo/redo, célzott szerkesztés, mentés, diff, konfliktus)
  geo.js         helymeghatározás (Windows GPS, hálózati hely), geokódolás, útvonal (OSRM), Google Maps link
  weather.js     időjárás (Open-Meteo, levegőminőség/UV), időjárás-kártya adatai, összefoglaló, minta adat
  rates.js       árfolyamok (ECB frankfurter.dev), idősor, diagram-spec, Markdown táblázat
  place.js       helyadat-engedély (settings.place), engedélykérés, detektálás, kézi hely
src/renderer/    felület (vanilla JS + saját CSS, Markdown-render, ikonkészlet)
  index.html, app.js, panel.js, browser.js, notes.js, files.js,
  tasks.js, schedule.js, paint.js, knowledge.js, fk.js (Fájltudás panel), editor.js (+ File szerkesztő),
  charts.js (SVG diagramok: vonal, oszlop, kör), cards.js (időjárás-, útvonal-, hely- és diagramkártyák),
  modals.js, palette.js,
  translate.js, pet.html/pet.js (TreeAI Bot), petchat.html/petchat.js (Quick Chat),
  channels.js (Csatornák fül), stats.js (Statisztika fül), speech.js (diktálás, felolvasás),
  secret.html/js
scripts/         tesztek és segédek
  uitest.js            teljes felületi teszt (Playwright + Electron)
  smoke-test.js        npm test belépő
  *-selftest.js        ütemező, képfestő, MCP, MCP katalógus, csatornák, fiók, web, LLM,
                       Fájltudás, szerkesztő (+ File), tudásbázis, fordítás, WebDAV, PDF/DOCX, OCR, platform, beszéd,
                       statisztika, frissítő, titkok, kiadás (GitHub Releases) öntesztek
  build-mcp-catalog.js   a katalógus újraépítése a hivatalos MCP Registryből
  verify-mcp-servers.js  MCP szerverek valódi elindítása, eszközlistázás, eredmény a verified json-ba
  dist.js              a Windows telepítő készítése a GitHub-os publish beállítással (a TREEAI_UPDATE_URL csak figyelmeztet)
  publish-update.js    a letöltő oldal (release/: HTML + version.json) összeállítása + a gh release create / firebase deploy parancsok kiírása
  place-selftest.js    helyzet, időjárás, árfolyam, útvonal, helyadat-engedély önteszt (utánzat fetch-csel)
  build-secrets.js     a build titkainak előkészítése (status / write / clean) – npm run secrets
  before-pack.js       electron-builder beforePack hook: a titkok bekerülnek a csomagba
  secrets-selftest.js  titkok önteszt: nincs beégetett titok a forrásban, .gitignore, workflow (GOOGLE_CLIENT_SECRET, FIREBASE_SERVICE_ACCOUNT)
  release-selftest.js  kiadás önteszt: GitHub publish, workflow (gh release, Hosting csak HTML), firebase.json ignore, publish-update kimenet
  mcp-test-server.js   valódi helyi MCP szerver a teszthez
  mock-dav.js          helyi WebDAV mock szerver az önteszthez és az UI-teszthez
  make-icon.py         ikon generálása
.github/workflows/release-windows.yml   Windows telepítő legyártása GitHub Actionsben + GitHub Release (gh release) + letöltő oldal deploy a Hostingra
firebase.json, .firebaserc   Firebase Hosting beállítás a treeai-app projekthez (public: release/; ignore: *.exe, *.blockmap, latest.yml)
build-windows.bat   egykattintásos Windows build (npm ci, npm test, dist, publish:update)
.env.example        minta a helyi titkokhoz (.env – a .gitignore kizárja)
build/icon.png, build/icon.ico   alkalmazásikon (ablak, tálca, telepítő)
artifacts/       a felületi teszt képernyőképei
```

## Tesztelés

- `npm test` – alapállapot (2 beépített ügynök: Bit és Byte), eszközkészlet (**48 eszköz**, köztük a `screen_*`, az `ocr_file`, a `fk_*`, az `editor_*`, a `send_message` a több üzenetes válaszhoz, valamint a `get_location`, `weather_forecast`, `route_plan`, `fx_rates`, `make_chart`), demó modell eszközhívás, majd **23 önteszt**: chat-folyamat (narráció és több üzenet `send_message`-mel Bitnél és Byte-nál, a lépéskártyák nézetei, chatbeli fájlkártyák, a szerkesztő célzott cseréje, parancs és kimenete), ütemező, szerkesztő (+ File: dokumentumtár, célzott szerkesztés, visszavonás, mentés/konfliktus, diff, eszközök), képfestő (demó + mock API), MCP (valódi stdio szerver), MCP katalógus (300 bejegyzés, állapotok és szűrők, keresés, konverzió, alapértelmezett Playwright), csatornák (minden üzenetküldő mock HTTP szerverrel, Messenger-aláírás, webhook, helyi teszt dry-run), fiók (mock Firebase, magyar hibák), webes keresés/olvasás, LLM-szolgáltatók (mock), tudásbázis, fordítás, WebDAV, PDF/DOCX, OCR (valódi képpel és vektoros PDF-fel, Tesseracttal), platform (ablakok, tálca, képernyővezérlés backendje Windowshoz és Linuxhoz), beszéd (mock Whisper-végpont), statisztika, frissítő (mock autoUpdater), helyzet/időjárás/árfolyam/útvonal/helyadat-engedély (utánzat fetch-csel: geokódolás, Open-Meteo előrejelzés és levegőadat, frankfurter árfolyam és idősor, OSRM és légvonalas tartalék, Google Maps link, az engedélykérés–tartós engedély–kézi hely–detektálás folyamata), titkok (secrets-selftest: nincs beégetett Google kliens-titok a forrásban és a dokumentációban, a `.gitignore` és a workflow rendben van – `GOOGLE_CLIENT_SECRET` és `FIREBASE_SERVICE_ACCOUNT`, `contents: write`, `gh release`, GitHub publish, `firebase.json` ignore –, a `beforePack` be van állítva; hiányzó titoknál a fiók `googleReady: false` és a Google-bejelentkezés érthető hibát ad, a titok megadásával `googleReady: true`), kiadás (release-selftest: 0.2.3, `build.publish` github a Noel-Mtf/treeai repóra, a workflow `permissions: contents: write`, `gh release create` / `gh release upload --clobber`, `--latest`, a `FIREBASE_SERVICE_ACCOUNT` szolgáltatásfiók és a `FIREBASE_TOKEN`-es régi ág, `firebase.json` ignore, a `dist.js` nem állít generic providert, az updater beépített csatornája a GitHub Releases, a `publish-update` próba kiadása hamis `dist/`-ből: a `release/` csak HTML-t és `version.json`-t tartalmaz, a gomb a GitHub Releases legutóbbi kiadására mutat, a kiírt `gh` parancsok rendben). Mind sikeres.
- `node scripts/verify-mcp-servers.js` – a katalógus MCP szervereit valódi indítással ellenőrzi (npx), és az eredményt a `src/main/mcp-catalog-verified.json`-ba írja. Nyolc szerver indult el: Chrome DevTools 38, Playwright 25, Fájlrendszer 18, Everything 16, Memória 9, Context7 2, Wikipédia 2, Lépésenkénti gondolkodás 1 eszköz; a GitHub MCP Docker hiányában nem indult (ENOENT).
- Felületi teszt: `xvfb-run -a -s "-screen 0 1440x920x24" node scripts/uitest.js` (Linuxon root alatt `--no-sandbox`-szal indul az Electron). **61 lépés**, többek között: első indítás üdvözlő ablaka („Üdvözöl a TreeAI”, a „Kezdjük el” után elmenti, hogy többé ne jelenjen meg), fájlkészítés és panel, jegyzetek (új jegyzet, **váltás a jegyzetlistában**: a másik jegyzetre kattintva betöltődik a címe, a szövege és a kijelölése), kanban, ügynök létrehozása és memóriája, beállítások és témaváltás, csoport, ütemezett feladat létrehozása és futtatása, demó képfestés, MCP szerver hozzáadása és jóváhagyásos eszközhívás, parancs jóváhagyása „ne kérdezze újra” opcióval, titokbekérő ablak (a jelszó mező automatikusan fókuszba kerül, és a titokablak konzolhiba nélkül fut), válasz újragenerálása, webes keresés és oldalolvasás, tudásbázis (létrehozás, dokumentum, keresés) és tudásbázis-keresés a beszélgetésben, parancspaletta és snippet beszúrás, snippet kezelő, üzenet szerkesztése és újraküldése, összehasonlítás, export, fordítás, teljes biztonsági mentés, WebDAV mentés/feltöltés/visszaállítás mock szerverrel, beszélgetés-keresés és token-becslés, TreeAI Bot bekapcsolása (megjelenik a kisállat ablaka), Quick Chat a Ctrl+Shift+Space-re (ügynökválasztó TreeBit/TreeByte csoportokkal, válasz a Quick Chatben streamelve), átirányítás TreeByte-ra, fájl ráhúzása mellékletként és küldés, nagyítás (ugyanaz a beszélgetés a főablakban, melléklettel), MCP katalógus keresése és szerver hozzáadása-csatlakozása, csatornák panel (webhook létrehozás, URL, Teszt, törlés), Fiók fül (Firebase adatok mentése; ha nincs kliens-titok, figyelmeztetés és letiltott Google-gomb, ha van, kész gomb), **MCP állapotszűrő** („Kész” szűrővel csak a 8 igazolt szerver, állapotjelvények), **Adatok fül** (OCR nyelvek, oldalszám, beszédbeállítások mentése), **Névjegy fül** (frissítés állapota, keresés fejlesztői módban), **Statisztika fül** (10 kártya, 14 napos diagram), **diktálás/felolvasás gombok** (mikrofon a beírómezőn és a Quick Chatben, „Felolvasás” a válaszokon), **Messenger helyi teszt** Meta-app nélkül (a válasz megjön, a kimenő üzenet nem megy ki), **jobb sáv** (AI, Jegyzet, Festés, Fájltudás, + File és a többi panel; a sáv és a panel nem fedi egymást), **topbar** (a gombok nem fedik egymást, nincs dupla „+ Új beszélgetés”), **Fájltudás** (fájl létrehozása, szerkesztése, mentése, keresés, AI `fk_write`/`fk_list` TreeByte és TreeBit chatből), **+ File szerkesztő** (gépelés, AI célzott csere „Kávé” → „Tea” a chatből úgy, hogy a többi sor érintetlen marad, Változások nézet a mentett állapothoz képest, visszavonás, Mentés másként bárhová, mentés előtti megerősítő diff, bal oldalsáv „+ File szerkesztő” gombja), **chat-folyamat** (több üzenet egymás után `send_message`-mel, a lépéskártya megnyitja a Fájltudás nézetet, a szerkesztő kártyája és a szerkesztett dokumentum kártyája a chatben, a `run_shell` kártya alapból nyitva mutatja a parancsot és a kimenetét, Quick Chat: több üzenet és a fájlkártya megnyitása a főablakban), **összehasonlítás** (csak arra a beszélgetésre érvényes, amelyikben bekapcsolták; az új beszélgetés nem örökli, és ott pontosan egy válasz érkezik), **helyzet és kártyák** (Beállítások › Hely fül: kapcsoló, mód, kézi hely, „Helyzet meghatározása”; diagramkártya a `make_chart`-ből; időjárás a pontos helyzet alapján: helyadat-engedélykártya alapból bejelölt „tartósan engedélyezem” négyzettel, jóváhagyás után időjárás-kártya óránkénti és napi bontással, a Beállításokban látszik az engedélyezett állapot; útvonal-kártya Bécsbe Google Maps linkkel, újabb engedélykérés nélkül; árfolyam-válasz táblázattal és diagramkártyával), **kisállat élő viselkedése** (fut az animációs ciklus; a szem követi a valódi egeret jobbra-fel és balra-le; az egér rátartására elpirul; kattintásra „Csipp!” buborék és boldog póz; gyors ide-oda rázásra elsírja magát; póz-előnézet: repülés és fejbe verés csillagokkal; három kattintásra megnyílik a Quick Chat, még háromra bezárul; „Csak húzásra mozog” módban az ablak egy px-et sem mozdul), **kalitka** (a `pet:close` / Close TreeAI Pet hatására megjelenik a kalitka, kinyílik az ajtó, berepül a madár, bezárul az ajtó, integet, majd a kalitka és a madár is eltűnik, és a beállításban kikapcsol a kisállat). A szemkövetés és a hover teszt a valódi X kurzort mozgatja (`xdotool mousemove`), mert a Playwright szintetikus egere Xvfb alatt nem mozdítja a rendszerkurzort (a főfolyamat `screen.getCursorScreenPoint()`-ja nem látná). Mind sikeres, konzolhiba nélkül; a teszt a főablakon kívül a többi ablak (titokbekérő, Quick Chat, TreeAI Bot) konzolhibáit és kezeletlen hibáit is figyeli („OTHER WINDOW LOGS”).
- A képernyőképek a `artifacts/` mappában vannak (01–60, köztük 01b-first-run, 03b-notes-switch, 53-editor-typed, 53b-editor-diff, 53c-editor-save-confirm, 53d-editor-saved, 54a-multi-message, 54b-card-opens-fk, 54c-editor-card-open, 54d-chat-file-open, 54e-shell-card, 54f-quick-multi, 54g-quick-file-card, 54h-quick-file-open-main, 55a-place-settings, 55b-chart-card, 55c-location-approval, 55d-weather-card, 55e-route-card, 55f-fx-chart, 55g-place-granted, 56-pet-blush, 56b-pet-happy, 56c-pet-cry, 57-pet-fly, 58-pet-bump, 59-cage-bird-in, 60-cage-wave).
- **Egy kereső az oldalsávon**: a bal sávban egyetlen keresőmező van, és mindig csak az aktuális fülhöz keres – a **TreeBit** fülön TreeBit ügynökök és a TreeBit beszélgetéseik, a **TreeByte** fülön TreeByte ügynökök, csapatok és a TreeByte beszélgetéseik. A címben és az üzenetekben (kérdés és válasz) is keres, a találatnál kiírja, kié a beszélgetés és hol találta (cím / kérdés / válasz), előnézettel. Ha nincs találat: „Nincs találat erre a keresésre: „…”. Kattintásra megnyitja a beszélgetést, és a mező kiürül. A **Csapatok** szekció csak a TreeByte fülön látszik.
- **Fájltudás** (nem azonos a memóriával): közös tudástár, amelyet minden TreeBit és TreeByte chat elér. Fájl tölthető fel („Feltöltés” gomb vagy áthúzás a listára: szöveg, kép, PDF, stb.; max. 80 MB), új szöveges fájl hozható létre, a szöveges fájlok szerkeszthetők és menthetők, átnevezhetők (mentés új névre), törölhetők, megnyithatók a rendszer alkalmazásával. Képre és PDF-re előnézet/magyarázat látszik. A lista fölötti kereső névre és teljes útvonalra is keres, a találatnál előnézettel. Az ügynökök az `fk_list`, `fk_read`, `fk_write` eszközökkel olvassák és írják (pl. „Írj egy fájlt a fájltudásba: jegyzet.md”); amit az AI ír, az azonnal megjelenik a panelen. Az ügynök rendszerpromptja tartalmazza a Fájltudás rövid tartalomjegyzékét.
- **Quick Chat / TreeAI Bot**: a Ctrl+Shift+Space globális billentyű Windowson más ablakból is működik; ha egy másik app már lefoglalta ezt a kombinációt, nem regisztrálódik. A kisállat húzása, a tálcára kicsinyítés és a kis ablakból a főablakba nagyítás a felületi teszten (Xvfb) átment; Windowson a tálcára kicsinyítés megjelenését érdemes egyszer szemmel ellenőrizni. Demó módban a Quick Chat a TreeBit (Bit) ügynökkel általános demó választ ad; valódi fájlmunkához TreeByte-ot kell választani, vagy valódi modellt beállítani.
- **Fiók / Firebase**: a `treeai-app` Firebase webes konfigja és a Google OAuth kliens-azonosítója a kódban van; a kliens-titok build időben kerül be (lásd „Titkok és nyilvános repó”). Valós hálózaton a Google-bejelentkezés elindul (engedélyező oldal, helyi loopback visszairányítás, token-végpont). A `treeai-app` projektben az Authentication a teszt idején még nem volt bekapcsolva (`CONFIGURATION_NOT_FOUND`), ezért a bejelentkezés befejezése csak a Firebase konzolban bekapcsolt Authentication (E-mail/jelszó + Google) után működik; a teljes fiókfolyamat mock végpontokkal tesztelt. Felhő szinkron nincs.
  fileknowledge.js  Fájltudás (közös fájltár: lista, olvasás, írás, import, keresés)
