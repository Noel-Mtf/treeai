# TreeAI változáslista

A legfrissebb kiadás szakasza van legfelül. A GitHub-kiadás megjegyzése ebből a fájlból készül (a `scripts/release-notes.js` szedi ki az adott verzió szakaszát).
## 0.3.7 – 2026. december 30.
### Google Workspace mint Connectors – mind a 11 hivatalos végpont (Beállítások → MCP → Connectors)
- A Connectors katalógus **3 974 bejegyzéses** lett: bekerült a Google hivatalos Google Workspace MCP szerverei közül a hat hiányzó – **Google Docs** (`https://docsmcp.googleapis.com/mcp/v1`), **Google Sheets** (`https://sheetsmcp.googleapis.com/mcp/v1`), **Google Slides** (`https://slidesmcp.googleapis.com/mcp/v1`), **Google Tasks** (`https://tasksmcp.googleapis.com/mcp/v1`), **Google Meet** (`https://meetmcp.googleapis.com/mcp/v1`) és **Google Keep** (`https://keepmcp.googleapis.com/mcp/v1`) – mind saját kliens-azonosítós (`manualClient`) OAuth végpontként, kiemeltként, magyar névvel és leírással.
- A tizenegy Google Connector (Gmail, Google Drive, Google Naptár, Google Docs, Google Sheets, Google Slides, Google Tasks, Google Chat, Google Meet, Google Keep, Névjegyzék) egy **„Google Workspace” gyűjtemény** alá került: a Connectors nézetben a kereső fölött gyűjtemény-chipek vannak (a „Google Workspace” 11 végponttal), a kártyákon „Google Workspace” címke látszik, és a kereső a „workspace” szóra is megtalálja mindet. A katalógus `families` mezőt is tárol (`{ „Google Workspace”: 11 }`), az Android app ugyanezt a fájlt használja.
- A végpontokat a `scripts/fetch-connectors.js --only=…` élő HTTP-próbával ellenőrizte: mind a 11 `initialize` kérésre **200**-at ad; a hirdetett scope-ok a Google felfedezési dokumentumából származnak, a kért scope-ok pedig bejegyzésenként a Google által előírtak (Docs: `documents` + `drive.readonly` + `drive.file`; Sheets: `spreadsheets`; Slides: `presentations`; Tasks: `tasks`; Meet: `meetings.space.readonly`; Keep: `keep`; Gmail, Drive, Naptár, Chat, Névjegyzék: a korábbi scope-ok).
- A `scripts/fetch-connectors.js` új `--only=a,b,c` módja a meglévő katalógusból frissít csak kijelölt bejegyzéseket (a többit nem kell újramérni); ha egy végpont épp nem válaszol, a régi bejegyzés marad.
### Beépített Google OAuth kliens
- Ha a buildbe bekerült a `GOOGLE_MCP_CLIENT_ID` és a `GOOGLE_MCP_CLIENT_SECRET` (GitHub Secrets, helyi fejlesztésnél `.env`), akkor a Google-os Connectorok csatlakozásakor a TreeAI **automatikusan a beépített Google OAuth klienst használja**: a kártyán „Beépített Google kliens” jelzés és „Csatlakozás Google-fiókkal” gomb van, a böngészőben a Google bejelentkezés és engedélyezés nyílik meg, a TreeAI pedig magától fejezi be a csatlakozást. A kliens-azonosító nem titok; a kliens-titok a titkos tárolóban/buildben marad, a felületre és a naplóba nem kerül (a nyilvános állapot és az `mcp.json` sem tartalmazza).
- A visszatérési cím a megszokott `http://127.0.0.1:<port>/callback`; a kért scope-ok a katalógus bejegyzéséből jönnek (ha a szerverhez nincs beállítva scope); a Google-nél a refresh token megszerzéséhez szükséges `access_type=offline` és `prompt=consent` paraméterek automatikusan mennek, a `resource` paraméter pedig kimarad (a Google ezt nem használja).
- Ha a beépített kliens nincs a buildben (pl. fejlesztői gépen titkok nélkül), a **régi út marad**: a kártyán „Saját kliens-azonosító kell”, a Beállítások gombbal kérhető be a saját Client ID és titok. A szerver szerkesztőjében egy „Saját Google kliens-azonosítót használok” jelölővel akkor is a saját kliens kérhető, ha van beépített; a mezők (Client ID, titok, issuer, scope) csak ilyenkor látszanak.
- A `release-windows.yml` env-jébe bekerült a `GOOGLE_MCP_CLIENT_ID` és a `GOOGLE_MCP_CLIENT_SECRET` (GitHub Secretsből), a `.env.example` mintájába pedig a két változó; a `scripts/build-secrets.js` és a futásidejű `src/main/build-secrets.js` titoklistája is tartalmazza őket (`npm run secrets` kiírja, hogy megvannak-e, az értéket nem).
- A korábbi verzióban már felvett (0.3.6-os `mcp.json`-ban tárolt) Google-os Connectoroknál a `builtinClient` mező még üres: ezeket a `src/main/mcp.js` a végpontból ismeri fel (`*.googleapis.com` + OAuth), így a frissítés után azonnal a beépített Google klienst használják, nem kell újra felvenni őket.
- **Google Meet és Google Keep**: a Google Cloud `treeai-connectors` projektjében a Meet MCP API és a Keep MCP API nem szerepelt az API-könyvtárban, ezért a két kártya leírása jelzi, hogy a Cloud projektben (APIs & Services → Library) külön engedélyezni kell; ilyenkor saját kliens-azonosító is megadható olyan projektből, ahol engedélyezve van.
- **Lejárt vagy visszavont Google-token**: az OAuth consent képernyő Testing állapotban van, ezért a frissítő token 7 nap után lejárhat; `invalid_grant` / `invalid_client` / `unauthorized_client` / `expired_token` / `revoked` esetén a `src/main/mcp-oauth.js` törli a tárolt tokent, a kártya „Bejelentkezés szükséges” állapotra vált, és egy kattintással újra be lehet jelentkezni.
### Nyilvános főoldal és adatvédelmi szabályzat (Google OAuth közzététel)
- A `scripts/publish-update.js` mostantól a letöltő oldal mellé két nyilvános oldalt is generál a `release/` mappába: a **főoldalt** (`https://treeai-app.web.app/` – eddig átirányítás volt a `/treeai/` oldalra) és a **kétnyelvű (magyar és angol) adatvédelmi szabályzatot** (`https://treeai-app.web.app/privacy/`, ugyanaz a `/privacy.html` címen is). Ezek a Google OAuth engedélyező képernyő „In production” közzétételéhez kellenek (a Testing állapotban a frissítő token 7 nap után lejár).
- A főoldal a zöld-fehér stílust követi: rövid bemutató (TreeBit, TreeByte, Connectors – köztük a Google Workspace –, jegyzetek, távoli elérés, fájlmegnyitó), gombok a `/treeai/` letöltő oldalra és a `/privacy/` oldalra, kapcsolat (`mtf.1800s@gmail.com`).
- Az adatvédelmi szabályzat leírja: a saját eszközön tárolt adatokat; a `treeai-app` Firebase projekt használatát (Authentication, Firestore: titkosított jegyzet-szinkron, átjáró, csoportos chat); hogy a Google Workspace Connectorok csak bejelentkezés és engedély után működnek, és az adatokat a TreeAI közvetlenül a Google szolgáltatásaival dolgozza fel, harmadik félnek nem adja át; a **Google API Services User Data Policy – Limited Use** vállalást (magyar és angol szöveggel); a külső AI-szolgáltatókat (csak a felhasználó kulcsával, kérésére); a titkosított titoktárolót; az adattörlést és a jogokat; az „Utolsó frissítés” dátumát és a kapcsolatot.
- A `firebase.json` a `/privacy/**`, `/privacy.html` és `/index.html` útvonalakra `no-cache` fejlécet ad. A két oldal a `dist/` nélkül is újragenerálható: `node scripts/publish-update.js --static`. A `release-selftest.js` ellenőrzi a fájllistát, a főoldal linkjeit és a szabályzat kötelező tartalmát.
### Javítások
- **Átmeneti kapcsolathiba az átjárónál**: a `src/main/relay.js` HTTP kérése a `GET`-et egyszer újrapróbálja, ha a kiszolgáló épp lezárta az élettartott (keep-alive) kapcsolatot (`ECONNRESET` / „socket hang up”) – ilyenkor eddig a csoportos chat csatlakozása vagy egy szinkron „Hálózati hiba” üzenettel elhasalhatott. A `scripts/relay-mock.js` (a felületi teszt Firestore-utánzata) hosszabb keep-alive időzítőt használ, a csoportos chat tesztlépése pedig kiírja a modál hibaüzenetét és egyszer újrapróbál, ha a csatlakozás nem sikerül.
### Tesztek
- `npm test`: 49 önteszt zöld. A `scripts/connectors-selftest.js` ellenőrzi mind a 11 Google Workspace bejegyzést (végpont, OAuth, `manualClient`, Google kibocsátó, kiemelt, gyűjtemény, kért scope-ok, beépített kliens jelölés), a gyűjtemény-szűrőt és a „workspace” keresést, valamint a beépített Google kliens választását helyi utánzó szerverrel: titkok nélkül `no-client` hiba (saját kliens űrlap), a két környezeti változóval automatikus bejelentkezés a beépített klienssel (`access_type=offline`, `prompt=consent`, scope a katalógusból, nincs `resource`, a token kérésben a beépített titok), a titok nem kerül a nyilvános állapotba / `mcp.json`-ba / olvashatóan a tárolóba, `useOwnClient` esetén pedig a saját kliens.
- Felületi teszt: 123 lépés (1 új: a Google Workspace gyűjtemény, a Google Docs kártya és a beépített kliens űrlap) – mind sikeres.
- Android: 190 JVM teszt (24 fájl, ebből `ConnectorsTest` 14 és `McpOAuthTest` 23), `assembleDebug` sikeres.
### Android 1.0.6
- A telefonos app ugyanezt tudja: a Connectors katalógusban ott a Google Workspace gyűjtemény (11 végpont, gyűjtemény-chipek és „Google Workspace” címke a kártyákon), a Google-os Connectorok pedig a buildbe épített Google OAuth klienssel (`GOOGLE_MCP_CLIENT_ID` / `GOOGLE_MCP_CLIENT_SECRET` a `build.gradle.kts` `BuildConfig` mezőjében, az `android.yml` env-jéből) jelentkeznek be automatikusan (`access_type=offline`, `prompt=consent`, scope a katalógusból, nincs `resource`); a saját kliens-azonosító űrlap csak akkor jelenik meg, ha nincs beépített kliens vagy a felhasználó sajátot kér. Titkok nélküli buildben a régi út marad.
## 0.3.6 – 2026. december 30.
### Connectors – távoli MCP-alkalmazások, amelyekhez elég bejelentkezni (Beállítások → MCP)
- Az MCP fül új alapnézete a **Connectors** katalógus: 3 968 távoli MCP-alkalmazás (Gmail, Google Drive, Google Naptár, Slack, Notion, GitHub, Figma, Stripe, HubSpot, Sentry és még sok más), magyar címmel, leírással és kategóriával, keresővel (az ékezet nem számít: „bejelentkezes” is megtalálja a „Bejelentkezés”-t), kategória- és hitelesítés-szűrővel, ★ kiemelt szűrővel és állapotjelzéssel minden kártyán (Csatlakozva / Csatlakozás folyamatban / Nincs csatlakoztatva / Nem elérhető / API-kulcs kell).
- Minden kártyán látszik, hogyan lehet használatba venni: **Bejelentkezés böngészőben** (automatikus ügyfél-regisztráció, DCR), **Saját kliens-azonosító kell** (a szolgáltatás saját fejlesztői konzoljában kell egy OAuth alkalmazást létrehozni – a TreeAI a Beállítások gombbal kéri be a client ID-t és a titkot), **API-kulcs kell** (a kulcs a titkos tárolóba kerül, a mező a felületen csak egyszer látszik) vagy **Kulcs nélkül** (nyilvános szerver).
- **Valódi MCP OAuth 2.1 folyamat**: felfedezés (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`), dinamikus ügyfél-regisztráció, PKCE S256, `state` ellenőrzés, helyi visszatérési cím (`http://127.0.0.1:<port>/callback`), a böngészőben megnyíló szolgáltatás-oldalon a bejelentkezés és az engedélyezés, majd a TreeAI magától befejezi a csatlakozást és letölti az eszközlistát. A hozzáférési és frissítő token a titkos tárolóban (AES-256-GCM, `safe:` előtag) van, a naplóba és a beállításfájlba nem kerül; lejáratkor a frissítő tokennel újul meg, 401-nél újra bejelentkezést kér.
- A katalógus **228 kézi bejegyzésből** és a hivatalos **MCP Registry 3 740 élő bejegyzéséből** áll, a szerverek végpontjait a `scripts/fetch-connectors.js --registry` méri fel (initialize → 401 → OAuth felfedezés → eszközlista), és a `scripts/connectors-selftest.js` ellenőrzi. A katalógus újragenerálható: `node scripts/fetch-connectors.js --registry`.
- A **helyi és egyéni MCP szerverek** (stdio, npx, docker, Streamable HTTP, SSE, API-kulcsos vagy OAuth-os egyéni végpontok) külön nézetben maradtak: a fül tetején a „Connectors” és a „Helyi és egyéni szerverek” váltógombbal; a régi katalógus (kézzel indítható helyi szerverek) és a szerver hozzáadása ugyanúgy működik, mint eddig.
- A Connectors minden eszköze ugyanúgy használható a TreeBit és a TreeByte beszélgetésekben (jóváhagyással), mint a helyi MCP szervereké.
### Képszerkesztés a festővel
- A megnyitott képfájlok (png, jpg/jpeg, webp, gif, bmp, svg, ico, heic – amit a platform dekódol) szerkeszthetők a beépített **Festés** panellel: ecset, színek, radír, vonal, téglalap, ellipszis, vonalvastagság, visszavonás, „Eredeti” (minden változás elvetése) és mentés az eredeti formátumba vagy „Mentés másként…” PNG-ként.
- A megnyitott kép fejlécében a „Szerkesztés a festőben” gomb, a Festés panelen a „Kép megnyitása…” gomb és a kész képek kártyáin a „Szerkesztés” gomb visz át a festőbe; a kép a saját fülén, nagy vásznon jelenik meg.
- A nagyon nagy képeket a festő legfeljebb 4096 képpontig kicsinyíti (jelzi is), hogy a vászon gyors maradjon.
### Generált kép a chatben
- A chatben a TreeBit és a TreeByte is tud képet kérni: az új `generate_image` eszközzel (a modell a beállított képmodellel dolgozik, demó módban helyi mintát ad). A kész kép **kártyaként jelenik meg a chatben**, „Megnyitás” és „Megnyitás a festőben” gombbal; utóbbi a Festés panelen nyitja meg további szerkesztésre.
### Több szolgáltató és modell – elég az API kulcs
- A Beállítások → Modell fülön **17 szolgáltató** közül lehet választani: OpenAI, Anthropic, Google Gemini, DeepSeek, Groq, OpenRouter, Mistral, xAI, **NVIDIA NIM** (`https://integrate.api.nvidia.com/v1`), Together AI, Fireworks, Cerebras, Perplexity, Ollama, LM Studio, egyéni végpont és demó. Elég kiválasztani a szolgáltatót és beírni az API kulcsot: a végpont és a kész modelllista már jön (`/models` le is kérdezhető), a szolgáltatónként mentett kulcsok megmaradnak.
- A modellválasztó (globális és chatenkénti) a szolgáltatók modelljeit is kínálja; a chathez mentett modell a szolgáltatót is váltja (pl. `nvidia|meta/llama-3.3-70b-instruct`), a hiányzó kulcsot érthető magyar üzenet jelzi.
- A képgenerálás több szolgáltatót és modellt tud: OpenAI `gpt-image-1` / `dall-e-3`, Gemini `gemini-2.5-flash-image`, NVIDIA NIM `flux.1-dev` / `flux.1-schnell` / `stable-diffusion-xl`, Together / Fireworks / OpenRouter FLUX és más képmodellek, xAI `grok-2-image`. A képmodell a Beállításokban és a Festés panelen külön választható (akár más szolgáltatótól, mint a chat modellje).
- A Stability AI nyilvános képgeneráló végpontjai megszűntek (HTTP 410 `endpoint_sunset`), ezért nem szerepel a kínált szolgáltatók között; a multipart kódút egyéni végponttal (`imageBaseUrl`) továbbra is működik.
### Tesztek
- `npm test`: 45 önteszt zöld. Új: `scripts/connectors-selftest.js` (a 3 968 bejegyzéses katalógus tartalmi ellenőrzése, teljes OAuth 2.1 folyamat helyi utánzó szerverrel, DCR nélküli szerver saját kliens-azonosítóval, API-kulcsos connector) és `scripts/providers-selftest.js` (17 szolgáltató, 59 chat- és 19 képmodell, NVIDIA NIM, `preset|modell` felbontás, szolgáltatónkénti titkosított kulcsok, képgenerálás NVIDIA/Gemini/egyéni végpont/Stability kódúton, `generate_image`). A korábban kimaradt `scripts/groupchat-selftest.js` is bekerült a füsttesztbe. Az eszközkészlet 86 eszköz.
- Felületi teszt: 122 lépés (4 új: Connectors katalógus kereséssel, kiemelt szűrővel és nézetváltással; NVIDIA NIM előbeállítás és képmodell-választó; festő – kép megnyitása, ecsetvonás, visszavonás, mentés ugyanabba a fájlba; a chatben generált kép kártyájának „Megnyitás a festőben” gombja) – mind sikeres.
- Android: 179 JVM teszt (24 fájl; új: `ConnectorsTest` 10, `McpOAuthTest` 16, `ProvidersTest` 13, `PaintModelTest` 8), `assembleDebug` sikeres.
- Új képernyőképek: `129-connectors`, `129-connectors-search`, `130-providers-nvidia`, `131-painter-edited`, `131-painter-saved`, `132-chat-image-card`.
### Android 1.0.5
- A telefonos app ugyanezt tudja: Connectors katalógus a Beállítások → MCP fül alapnézetében állapotjelzéssel, keresővel, kategóriákkal és kiemelt szűrővel; MCP OAuth 2.1 bejelentkezés a böngészőben (PKCE S256, helyi visszatérési cím, a token az AndroidKeyStore kulcsával titkosítva), API-kulcsos szerverek; a festő panelen a megnyitott képek szerkeszthetők (ecset, szín, radír, alakzatok, vonalvastagság, visszavonás, mentés); a chatben generált kép kártyáján „Megnyitás a festőben” gomb; szolgáltatói előbeállítások (OpenAI, Anthropic, Gemini, DeepSeek, Groq, OpenRouter, Mistral, xAI, NVIDIA NIM, Together, Fireworks, Cerebras, Perplexity, Ollama, LM Studio, egyéni) és külön képmodell-választás.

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
