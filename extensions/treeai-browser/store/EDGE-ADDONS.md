# TreeAI böngésző-kiterjesztés – áruházi anyagok (Microsoft Edge Add-ons)

Ez a mappa a kiterjesztés **közzétételéhez** kell. A kiterjesztés maga a mappa egy szinttel feljebb lévő fájljaiból áll (manifest.json, background.js, popup.*, icons/), és a `store/` mappa **nem** kerül bele a feltöltendő zipbe (`node scripts/pack-extension.js` → `dist/treeai-browser-1.0.0.zip`).

A közzététel egyetlen áruházban történik: **Microsoft Edge Add-ons** (ingyenes, Microsoft-fiókkal, bankkártya és telefonszám nélkül). A kiterjesztés Chrome-ban is működik: vagy az Edge áruház engedélyezésével telepíthető Chrome-ból (`chrome://extensions` › Fejlesztői mód › „Engedélyezés más áruházakból”), vagy a TreeAI **Beállítások › Bővítmény** fülén egy kattintással letölthető zip / megnyitható mappa „Csomagolatlan kiterjesztés betöltése” gombbal.

## Fájlok

| Fájl | Méret | Mire való |
| --- | --- | --- |
| `../manifest.json` … `../icons/` | – | a kiterjesztés forrása (ezt csomagolja a `scripts/pack-extension.js`) |
| `logo-300.png` | 300×300 | áruházi ikon (a 128-as ikon nagyított változata, átlátszó háttérrel) |
| `screenshots/1280x800-1.png` | 1280×800 | a popup egy megnyitott oldal fölött (oldal és kijelölés küldése) |
| `screenshots/1280x800-2.png` | 1280×800 | a küldött oldal a TreeBit beírómezőjében |
| `screenshots/440x280.png` | 440×280 | kis promóciós kártya |
| `screenshots/1400x560.png` | 1400×560 | nagy promóciós sáv |

A képeket a `scripts/make-store-shots.js` készíti újra (Electron offscreen renderelés, hálózat nélkül):
`xvfb-run -a -s "-screen 0 1600x1000x24" ./node_modules/electron/dist/electron scripts/make-store-shots.js`

## Név és rövid leírás (a partnerközpont mezőihez)

- **Név (max. 45 karakter):** `TreeAI – oldal és kijelölés küldése`
- **Rövid leírás, magyar (max. 132 karakter):**
  `A megnyitott oldalt vagy a kijelölt szöveget egy kattintással a TreeAI TreeBit chatjébe küldi.`
- **Rövid leírás, angol (max. 132 karakter):**
  `Send the open page or the selected text to your TreeAI TreeBit chat with one click.`

## Hosszú leírás – magyar

> **Az oldal, amit olvasol, egy kattintással a TreeAI-ban**
>
> A TreeAI böngésző-kiterjesztés a megnyitott oldalt vagy a kijelölt szöveget közvetlenül a TreeAI TreeBit chatjébe küldi. Nem kell másolni, beilleszteni, átváltani: a lap címe, URL-je és a szövege kártyaként megjelenik a beírómezőben, és onnan azonnal dolgozhatsz vele.
>
> **Mit tud?**
> - **Oldal küldése:** a megnyitott lap címe, URL-je és a teljes olvasható szövege a chatbe kerül (a kártyán látszik, honnan jött).
> - **Kijelölés küldése:** csak a kijelölt rész, idézetként, forrással – ideális egy bekezdés megbeszéléséhez, fordításához vagy összefoglalásához.
> - **Gyorsbillentyű:** Alt+Shift+1 az oldalhoz, Alt+Shift+2 a kijelöléshez.
> - **Jobb klikk:** az oldalon a jobb egérgombos menüből is küldhetsz oldalt vagy kijelölést.
> - **Állapotjelzés:** a popup megmutatja, hogy a TreeAI fut-e; ha épp nem fut, ezt írja ki, és a kiterjesztés ikonján piros „!” jelzés jelenik meg.
>
> **Hogyan működik?**
> A kiterjesztés kizárólag a saját gépeden futó TreeAI alkalmazáshoz kapcsolódik (`http://127.0.0.1:47820`), egy token védi, amit a TreeAI **Beállítások › Bővítmény** nézetében találsz. Az oldal tartalma nem megy át semmilyen külső szerveren, és a kiterjesztés semmilyen adatot nem gyűjt és nem küld sehova máshova. A beállításokat (port, token) a böngésző saját tárolója őrzi a gépeden.
>
> **Kinek jó?**
> Mindenkinek, aki a TreeAI-t olvasáshoz, kutatáshoz, tanuláshoz, munkához használja: egy cikk, egy számla, egy rendelet vagy egy angol bekezdés azonnal a chatben van, ahol a TreeBit és a TreeByte tovább tud vele dolgozni.
>
> **Fontos:** a kiterjesztés a TreeAI asztali alkalmazás kiegészítője; önmagában nem működik, a TreeAI-nak futnia kell a gépeden (a TreeAI ingyenesen letölthető a hivatalos oldalról).

## Hosszú leírás – English

> **The page you are reading, one click away from your TreeAI chat**
>
> The TreeAI browser extension sends the page you have open – or just the text you selected – straight into your TreeAI TreeBit chat. No copying, no pasting, no switching: the page title, URL and text arrive as a card in the message box, ready to work with.
>
> **What it does**
> - **Send page:** the title, URL and full readable text of the current tab go to the chat, and the card shows where they came from.
> - **Send selection:** only the highlighted text, as a quote with its source – perfect for discussing, translating or summarising a paragraph.
> - **Keyboard shortcuts:** Alt+Shift+1 for the page, Alt+Shift+2 for the selection.
> - **Right-click menu:** you can also send a page or a selection from the page's context menu.
> - **Status:** the popup shows whether TreeAI is running; if it is not, it says so and puts a red "!" badge on the extension icon.
>
> **How it works**
> The extension only talks to the TreeAI desktop app running on your own computer (`http://127.0.0.1:47820`), protected by a token you find in TreeAI's **Settings › Extension** view. Page content never passes through any external server, and the extension collects no data and sends nothing anywhere else. Its settings (port, token) are kept in your browser's own local storage.
>
> **Who is it for?**
> Anyone who reads, researches, studies or works with TreeAI: an article, an invoice, a regulation or an English paragraph is instantly in the chat, where TreeBit and TreeByte can keep working with it.
>
> **Note:** this extension is a companion to the TreeAI desktop app; it does not work on its own – TreeAI has to be running on your computer (TreeAI is free to download from its official page).

## Jogosultságok indoklása (a partnerközpont „Permissions justification” mezőihez)

| Jogosultság | Miért kell |
| --- | --- |
| `activeTab` | Csak akkor fér hozzá az aktuális lap címéhez, URL-jéhez és szövegéhez, amikor a felhasználó rákattint a kiterjesztés gombjára, a gyorsbillentyűre vagy a jobb klikk menüpontra. Nincs állandó hozzáférés a böngészésedhez. |
| `scripting` | A „Kijelölés küldése” és az oldal szövegének kiolvasása a megnyitott lapon egy rövid, egyszeri scripttel történik (a kijelölt szöveg és a `document.title`/`location.href`/`innerText` beolvasása). Csak felhasználói műveletre fut. |
| `storage` | A TreeAI helyi végpontjának portja és tokenje tárolása a böngésző saját tárolójában, hogy ne kelljen minden alkalommal beírni. Az adat a gépeden marad. |
| `contextMenus` | A jobb klikk menüpontok („Oldal küldése a TreeAI-nak”, „Kijelölés küldése a TreeAI-nak”). |
| `host_permissions`: `http://127.0.0.1/*`, `http://localhost/*` | A küldés kizárólag a saját gépeden futó TreeAI helyi fogadó végpontjára történik (alapértelmezés: `http://127.0.0.1:47820/send`). Semmilyen külső címhez nem kapcsolódik. |

**Nem kért jogosultságok:** nincs `tabs`, `history`, `cookies`, `webRequest`, `<all_urls>`, nincs távoli kód, nincs hirdetés, nincs analitika.

## Adatvédelmi nyilatkozat (a partnerközpont „Privacy policy” mezőjéhez)

> **Adatvédelmi nyilatkozat – TreeAI böngésző-kiterjesztés**
>
> A kiterjesztés semmilyen személyes adatot nem gyűjt, nem tárol és nem küld el a fejlesztőnek vagy harmadik félnek. Nincs benne analitika, hirdetés, követés, és nem használ távoli kódot.
>
> A kiterjesztés a következő adatokat kezeli, kizárólag a saját gépeden:
> - **A megnyitott oldal címe, URL-je és szövege, illetve a kijelölt szöveg** – csak akkor olvassa ki, amikor te a kiterjesztés gombjával, gyorsbillentyűvel vagy jobb klikk menüponttal küldést indítasz, és kizárólag a saját gépeden futó TreeAI alkalmazásnak adja át (`http://127.0.0.1:47820`), a tokenjével hitelesítve. Az adat a böngésződből nem megy ki más szerverre.
> - **Beállítások (port és token)** – a böngésző saját helyi tárolójában (`chrome.storage.local`) őrződnek, hogy ne kelljen újra beírni. A tokent te adod meg a TreeAI Beállítások › Bővítmény nézetéből.
>
> A kiterjesztés nem fér hozzá a jelszavaidhoz, a sütikhez, az előzményekhez és a többi lapodhoz. Ha a TreeAI nem fut, a kiterjesztés csak annyit jelez, hogy nem érte el a helyi végpontot.
>
> Kapcsolat: a TreeAI projekt hivatalos oldala és hibabejelentő csatornája (a Microsoft Edge Add-ons áruházi lap „Support” mezőjében megadott cím).
>
> Utolsó frissítés: 2026-12-31.

English summary for the store form:

> The extension collects no personal data and sends nothing to the developer or any third party. It reads the current page's title, URL and text (or the selected text) only when you explicitly trigger a send (button, shortcut or context menu) and delivers it solely to the TreeAI app running on your own computer (`http://127.0.0.1:47820`), authenticated with your local token. Its settings (port, token) are stored in the browser's local storage on your device. No analytics, no ads, no tracking, no remote code.

## Benyújtás lépései (Microsoft Edge Add-ons – ingyenes)

1. Nyisd meg a Microsoft Edge Add-ons fejlesztői központot: `https://partner.microsoft.com/dashboard/microsoftedge/overview` (Microsoft-fiókkal lépj be; a regisztráció ingyenes, nem kér bankkártyát).
2. **Új kiterjesztés létrehozása** → töltsd fel a zipet: `dist/treeai-browser-1.0.0.zip` (a repóban: `node scripts/pack-extension.js` állítja elő; a fájlok a zip gyökerében vannak, `manifest.json`-nal az élen).
3. **Name / Short description / Long description:** a fenti szövegek (magyar és angol is beilleszthető; a partnerközpont nyelvenként kéri).
4. **Icon:** `store/logo-300.png` (300×300).
5. **Screenshots:** `store/screenshots/1280x800-1.png` és `1280x800-2.png` (a partnerközpont legalább egy 1280×800-as képet kér; a 440×280 és 1400×560 a promóciós „Small/Large promotional tile” mezőkhöz jó).
6. **Search terms / kategória:** pl. `TreeAI, AI, chat, productivity` – kategória: Productivity.
7. **Privacy policy:** a fenti nyilatkozat (a partnerközpont egy URL-t is kérhet; ilyenkor a TreeAI nyilvános oldalának adatvédelmi szakaszára vagy egy külön nyilvános oldalra kell tenni – a szöveg készen áll hozzá).
8. **Permissions justification:** a fenti táblázat szövegei.
9. **Beküldés felülvizsgálatra.** Az Edge Add-ons átvizsgálása jellemzően néhány munkanap; az eredmény e-mailben jön. Ha hiánypótlást kérnek, a válasz a partnerközpont „Submission status” oldalán olvasható.

Frissítés (új verzió) esetén: a `manifest.json` `version` mezőjét kell növelni, új zipet csomagolni (`node scripts/pack-extension.js`), és a partnerközpontban a meglévő termékhez **Update** → új zip feltöltése. A már jóváhagyott leírást nem kell újra megadni, csak ha változott.

## Amit a felhasználó lát majd a TreeAI-ban

A **Beállítások › Bővítmény** fülön:
- „Bővítmény letöltése (.zip)” – a `treeai-browser-1.0.0.zip` a letöltések mappájába (mentés párbeszéddel),
- „Kiterjesztés mappájának megnyitása” – az előkészített mappa (a böngésző „Csomagolatlan kiterjesztés betöltése” gombjához),
- 5 lépéses útmutató: Edge Add-ons áruház (egy kattintás), Edge fejlesztői mód, Chrome (Edge áruház engedélyezése vagy csomagolatlan betöltés), port + token beírása, küldés.

## Ellenőrzőlista csomagolás előtt

- [ ] `node scripts/pack-extension.js` lefut, a zip gyökerében van a `manifest.json`
- [ ] a zipben **nincs** `store/` és `README.md`
- [ ] a `manifest.json` `version` értéke egyezik a fájlnévvel (`treeai-browser-<verzió>.zip`)
- [ ] a képek mérete: 1280×800 (×2), 440×280, 1400×560, logo 300×300
- [ ] a leírásban és a README-ben sehol nem szerepel fizetős áruház
