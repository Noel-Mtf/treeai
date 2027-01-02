# TreeAI böngésző-kiterjesztés (Chrome / Edge, Manifest V3)

A megnyitott oldalt vagy a kijelölt szöveget egy kattintással a TreeAI TreeBit chatjébe küldi.
A TreeAI a tartalmat a beírómezőbe teszi (Oldal: cím, URL, szövegrészlet; Kijelölés: a kijelölt
szöveg és az oldal címe), így azonnal kérdezhetsz róla.

## Betöltés (fejlesztői mód)

1. Nyisd meg a `chrome://extensions` (Chrome) vagy az `edge://extensions` (Edge) oldalt.
2. Kapcsold be a **Fejlesztői mód** (Developer mode) kapcsolót.
3. Kattints a **Csomagolatlan kiterjesztés betöltése** (Load unpacked) gombra, és válaszd ki ezt a mappát:
   `extensions/treeai-browser` (a TreeAI forráscsomagban, illetve a repóban).
4. A kiterjesztés ikonja megjelenik a böngésző eszköztárán (ha nem, tűzd ki a puzzle ikon mögül).

## Beállítás

1. Indítsd el a TreeAI-t (az asztali appot).
2. A TreeAI-ban: **Beállítások › Bővítmény** – itt van a port (alapértelmezés: 47820) és a token.
   Kattints a **Token másolása** gombra.
3. A böngészőben kattints a TreeAI kiterjesztés ikonjára, nyisd le a **Beállítások (port és token)**
   részt, illeszd be a tokent, és kattints a **Mentés** gombra. A port csak akkor kell módosítani,
   ha a TreeAI-ban átállítottad.

## Használat

- **Oldal küldése** – a megnyitott lap címét, URL-jét és szövegét küldi.
- **Kijelölés küldése** – csak a kijelölt szöveget (és az oldal címét, URL-jét).
- Jobb klikk az oldalon: **Az oldal küldése a TreeAI-nak**, **A kijelölt szöveg küldése a TreeAI-nak**,
  hivatkozáson: **A hivatkozás küldése a TreeAI-nak**.
- Gyorsbillentyű: `Alt+Shift+1` (oldal), `Alt+Shift+2` (kijelölés) – a `chrome://extensions/shortcuts`
  oldalon átállítható.

Ha a TreeAI épp nem fut, a kiterjesztés ezt írja ki („A TreeAI nem fut, vagy nem érhető el a(z)
47820 porton…”), és piros „!” jelzést tesz az ikonjára. Rossz vagy hiányzó token esetén szintén
egyértelmű üzenetet ad.

## Fájlok

- `manifest.json` – Manifest V3 leírás (jogosultságok: `activeTab`, `scripting`, `storage`,
  `contextMenus`; hoszt: `http://127.0.0.1/*`, `http://localhost/*`).
- `background.js` – a küldés, a menük, a gyorsbillentyűk és az állapotellenőrzés (`/ping`).
- `popup.html`, `popup.js`, `popup.css` – a felugró ablak.
- `icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png` – a TreeAI ikonjából kicsinyítve.

A végpont csak a 127.0.0.1-en figyel, és minden küldéshez `X-TreeAI-Token` fejléc kell.
