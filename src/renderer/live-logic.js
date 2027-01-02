'use strict';
/* TreeAI Live (0.7.0) – a hanghívás tiszta logikája.
 *
 * Ez a fájl szándékosan NEM függ sem az Electron-tól, sem a DOM-tól: ugyanezt használja
 * a felület (window.TreeLiveLogic), a főfolyamat (src/main/live.js → require) és az önteszt
 * (scripts/live-selftest.js). Így a hívás állapotgépe, a végpontfelismerés, az elköszönés-
 * felismerés és a nyelvfelismerés egy helyen van, és valódi tesztekkel ellenőrizhető.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TreeLiveLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ------------------------------- nyelvek -------------------------------- */
  // A Beállításokban választható nyelvek (BCP-47 kód, felirat). Az „auto” a felismert beszéd nyelvét követi.
  const LANGUAGES = [
    ['auto', 'Automatikus – a beszéd nyelvéből'],
    ['hu-HU', 'magyar'], ['en-US', 'angol'], ['de-DE', 'német'], ['fr-FR', 'francia'], ['es-ES', 'spanyol'],
    ['it-IT', 'olasz'], ['pt-BR', 'portugál'], ['nl-NL', 'holland'], ['pl-PL', 'lengyel'], ['sk-SK', 'szlovák'],
    ['ro-RO', 'román'], ['cs-CZ', 'cseh'], ['ru-RU', 'orosz'], ['uk-UA', 'ukrán'], ['tr-TR', 'török'],
    ['ja-JP', 'japán'], ['ko-KR', 'koreai'], ['zh-CN', 'kínai']
  ];
  const LANG_LABELS = Object.fromEntries(LANGUAGES);
  // Rövid üdvözlés / búcsú a hívás elejére és a csendes lerakáshoz (a felismert vagy beállított nyelven).
  const HELLO = {
    hu: 'Szia! Itt a TreeAI Live. Hallgatom.', en: 'Hi! TreeAI Live here. I am listening.',
    de: 'Hallo! Hier ist TreeAI Live. Ich höre zu.', fr: 'Bonjour ! Ici TreeAI Live. Je vous écoute.',
    es: '¡Hola! Soy TreeAI Live. Te escucho.', it: 'Ciao! Sono TreeAI Live. Ti ascolto.',
    pt: 'Olá! Aqui é o TreeAI Live. Estou ouvindo.', nl: 'Hallo! TreeAI Live hier. Ik luister.',
    pl: 'Cześć! Tu TreeAI Live. Słucham.', sk: 'Ahoj! Tu TreeAI Live. Počúvam.', ro: 'Bună! Sunt TreeAI Live. Ascult.',
    cs: 'Ahoj! Tady TreeAI Live. Poslouchám.', ru: 'Привет! Это TreeAI Live. Я слушаю.', uk: 'Привіт! Це TreeAI Live. Я слухаю.',
    tr: 'Merhaba! Ben TreeAI Live. Dinliyorum.', ja: 'こんにちは、TreeAI Liveです。聞いています。', ko: '안녕하세요, TreeAI Live입니다. 듣고 있어요.', zh: '你好，这里是 TreeAI Live，我在听。'
  };
  const BYE = {
    hu: 'Viszlát!', en: 'Goodbye!', de: 'Auf Wiedersehen!', fr: 'Au revoir !', es: '¡Adiós!', it: 'Arrivederci!',
    pt: 'Tchau!', nl: 'Doei!', pl: 'Do widzenia!', sk: 'Dovidenia!', ro: 'La revedere!', cs: 'Na shledanou!',
    ru: 'До свидания!', uk: 'До побачення!', tr: 'Hoşça kal!', ja: 'さようなら。', ko: '안녕히 계세요.', zh: '再见。'
  };
  const baseLang = (lang) => String(lang || '').toLowerCase().split(/[-_]/)[0] || 'hu';
  function greeting(lang) { return HELLO[baseLang(lang)] || HELLO.en; }
  function goodbye(lang) { return BYE[baseLang(lang)] || BYE.en; }

  /* --------------------------- nyelvfelismerés ---------------------------- */
  // Súlyozott szólista + jellemző betűk. Nem fordítómotor: a beszélt nyelv eldöntéséhez elég.
  const LANG_DEFS = [
    { code: 'hu-HU', chars: /[áéíóöúü]/g, charW: 0.35, strong: /[őű]/g, strongW: 3,
      words: ['az', 'és', 'hogy', 'nem', 'igen', 'van', 'mi', 'ez', 'meg', 'egy', 'kérem', 'szia', 'köszönöm', 'köszi', 'holnap', 'időjárás', 'most', 'szeretném', 'tudnál', 'nézd', 'vagy', 'már', 'még', 'csak', 'nagyon', 'jó', 'rendben', 'helló', 'mondd', 'csinálj', 'nyisd', 'hol', 'mikor', 'mennyi', 'miért', 'hogyan', 'legyen', 'tudsz', 'kérlek', 'bocsánat', 'persze', 'szerintem', 'este', 'reggel', 'hírek', 'milyen', 'lesz', 'tudom', 'értem', 'oké', 'szuper', 'vagyok', 'szeretnék', 'kérdezni', 'valamit', 'mondjuk', 'mutasd', 'csináld', 'nyomd', 'keresd', 'olvasd', 'fordítsd', 'írd', 'foglald', 'magyarázd'] },
    { code: 'en-US', chars: /[’']/g, charW: 0, words: ['the', 'is', 'are', 'was', 'were', 'what', 'how', 'please', 'thanks', 'thank', 'hello', 'hi', 'weather', 'tomorrow', 'today', 'can', 'could', 'would', 'you', 'your', 'i', 'my', 'me', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'not', 'yes', 'no', 'this', 'that', 'it', 'a', 'an', 'be', 'will', 'have', 'has', 'with', 'about', 'tell', 'show', 'open', 'make', 'write', 'give', 'find', 'when', 'where', 'why', 'who', 'which', 'good', 'morning', 'evening', 'night', 'time', 'news', 'let', 'know', 'need', 'want', 'like', 'just', 'now', 'here', 'there', 'do', 'does', 'did', 'am', 'sorry', 'sure', 'okay', 'great', 'please'] },
    { code: 'de-DE', chars: /[ßäöü]/g, charW: 1.5, words: ['der', 'die', 'das', 'und', 'ist', 'wie', 'bitte', 'danke', 'hallo', 'wetter', 'morgen', 'heute', 'ich', 'du', 'nicht', 'ja', 'nein', 'ein', 'eine', 'mit', 'für', 'auf', 'was', 'wo', 'wann', 'warum', 'kannst', 'können', 'sie', 'wir', 'ihr', 'guten', 'tag', 'abend', 'nachrichten', 'uhr', 'zeit', 'sind', 'bin', 'hat', 'haben', 'möchte', 'würde', 'zeig', 'mir', 'noch', 'schon', 'sehr', 'gut', 'tschüss'] },
    { code: 'fr-FR', chars: /[çàèêëîïôùûœ]/g, charW: 1.2, words: ['le', 'la', 'les', 'est', 'et', 'bonjour', 'merci', 'aujourd', 'hui', 'demain', 'temps', 'météo', 'je', 'tu', 'il', 'elle', 'nous', 'vous', 'pas', 'oui', 'non', 'un', 'une', 'des', 'du', 'de', 'que', 'qui', 'quoi', 'comment', 'pourquoi', 'quand', 'où', 'avec', 'pour', 'dans', 'sur', 'ce', 'cette', 'sont', 'être', 'avoir', 'peux', 'peut', 'voudrais', 'montre', 'moi', 'bien', 'très', 'bonsoir', 'salut', 'nouvelles', 'au', 'revoir'] },
    { code: 'es-ES', chars: /[ñ¿¡áéíóúü]/g, charW: 0.8, words: ['el', 'la', 'los', 'las', 'es', 'y', 'hola', 'gracias', 'hoy', 'mañana', 'tiempo', 'qué', 'cómo', 'como', 'por', 'para', 'con', 'sin', 'sí', 'no', 'un', 'una', 'de', 'del', 'que', 'quien', 'cuando', 'dónde', 'donde', 'porque', 'muy', 'bien', 'buenos', 'días', 'tardes', 'noches', 'quiero', 'puedes', 'muéstrame', 'dime', 'noticias', 'hora', 'soy', 'está', 'están', 'tengo', 'tiene', 'hace', 'adiós'] },
    { code: 'it-IT', chars: /[àèéìòù]/g, charW: 0.3, words: ['il', 'lo', 'la', 'gli', 'le', 'è', 'e', 'ciao', 'grazie', 'oggi', 'domani', 'tempo', 'che', 'come', 'cosa', 'per', 'con', 'non', 'sì', 'un', 'una', 'di', 'del', 'della', 'sono', 'sei', 'ho', 'hai', 'ha', 'vuoi', 'puoi', 'mostra', 'dimmi', 'notizie', 'ora', 'buongiorno', 'buonasera', 'arrivederci', 'molto', 'bene', 'anche', 'ma', 'più', 'questo', 'questa'] },
    { code: 'pt-BR', chars: /[ãõçáéíóúâêô]/g, charW: 0.5, words: ['o', 'os', 'as', 'é', 'e', 'olá', 'obrigado', 'obrigada', 'hoje', 'amanhã', 'tempo', 'que', 'como', 'por', 'para', 'com', 'não', 'sim', 'um', 'uma', 'de', 'do', 'da', 'são', 'estou', 'você', 'pode', 'mostra', 'diga', 'notícias', 'hora', 'bom', 'dia', 'tarde', 'noite', 'tudo', 'bem', 'mais', 'mas', 'isso', 'isto', 'tchau'] },
    { code: 'nl-NL', chars: /[ëï]/g, charW: 1, words: ['de', 'het', 'een', 'en', 'is', 'wat', 'hoe', 'hallo', 'dank', 'vandaag', 'morgen', 'weer', 'ik', 'jij', 'niet', 'ja', 'nee', 'van', 'voor', 'met', 'op', 'in', 'te', 'dat', 'die', 'dit', 'kan', 'kun', 'laat', 'zien', 'vertel', 'nieuws', 'tijd', 'goedemorgen', 'goedenavond', 'alstublieft', 'graag', 'wil', 'doei'] },
    { code: 'pl-PL', chars: /[ąćęłńóśźż]/g, charW: 2, words: ['i', 'w', 'nie', 'to', 'jest', 'jak', 'co', 'dzień', 'dobry', 'dziękuję', 'dzisiaj', 'jutro', 'pogoda', 'czy', 'możesz', 'pokaż', 'powiedz', 'wiadomości', 'godzina', 'proszę', 'tak', 'cześć', 'do', 'widzenia', 'się', 'na', 'z', 'że', 'ale', 'bardzo', 'dobrze'] },
    { code: 'sk-SK', chars: /[äčďĺľňôŕšťž]/g, charW: 1.5, words: ['je', 'to', 'ako', 'čo', 'dnes', 'zajtra', 'počasie', 'ďakujem', 'dobrý', 'deň', 'prosím', 'áno', 'nie', 'môžeš', 'ukáž', 'povedz', 'správy', 'hodina', 'ahoj', 'dovidenia', 'sa', 'na', 'v', 'že', 'ale', 'veľmi', 'dobre'] },
    { code: 'ro-RO', chars: /[ăâîșț]/g, charW: 2, words: ['și', 'este', 'ce', 'cum', 'astăzi', 'mâine', 'vremea', 'mulțumesc', 'bună', 'ziua', 'te', 'rog', 'da', 'nu', 'poți', 'arată', 'spune', 'știri', 'ora', 'la', 'revedere', 'un', 'o', 'de', 'în', 'pe', 'cu', 'pentru', 'că', 'dar', 'foarte', 'bine'] },
    { code: 'cs-CZ', chars: /[ěščřžýáíéůúťďň]/g, charW: 0.8, words: ['je', 'to', 'jak', 'co', 'dnes', 'zítra', 'počasí', 'děkuji', 'dobrý', 'den', 'prosím', 'ano', 'ne', 'můžeš', 'ukaž', 'řekni', 'zprávy', 'hodina', 'ahoj', 'nashledanou', 'se', 'na', 'v', 'že', 'ale', 'velmi', 'dobře'] },
    { code: 'ru-RU', chars: /[а-яё]/g, charW: 0.5, words: ['и', 'в', 'не', 'что', 'как', 'привет', 'спасибо', 'сегодня', 'завтра', 'погода', 'я', 'ты', 'да', 'нет', 'это', 'можешь', 'покажи', 'скажи', 'новости', 'время', 'пожалуйста', 'доброе', 'утро', 'вечер', 'до', 'свидания', 'очень', 'хорошо'] },
    { code: 'uk-UA', chars: /[іїєґ]/g, charW: 3, words: ['і', 'в', 'не', 'що', 'як', 'привіт', 'дякую', 'сьогодні', 'завтра', 'погода', 'я', 'ти', 'так', 'ні', 'це', 'можеш', 'покажи', 'скажи', 'новини', 'час', 'будь', 'ласка', 'добрий', 'ранок', 'вечір', 'до', 'побачення', 'дуже', 'добре'] },
    { code: 'tr-TR', chars: /[ğşıçöü]/g, charW: 1.2, words: ['ve', 'bir', 'bu', 'ne', 'nasıl', 'merhaba', 'teşekkürler', 'bugün', 'yarın', 'hava', 'ben', 'sen', 'evet', 'hayır', 'için', 'ile', 'var', 'yok', 'göster', 'söyle', 'haberler', 'saat', 'iyi', 'günler', 'akşamlar', 'lütfen', 'çok', 'güzel'] },
    { code: 'ja-JP', chars: /[\u3040-\u30ff]/g, charW: 4, words: ['こんにちは', 'ありがとう', '今日', '明日', '天気', 'はい', 'いいえ', 'です', 'ます', '何', 'どう'] },
    { code: 'ko-KR', chars: /[\uac00-\ud7af]/g, charW: 4, words: ['안녕', '감사', '오늘', '내일', '날씨', '네', '아니요', '입니다', '무엇', '어떻게'] },
    { code: 'zh-CN', chars: /[\u4e00-\u9fff]/g, charW: 4, words: ['你好', '谢谢', '今天', '明天', '天气', '是', '不是', '什么', '怎么', '请'] }
  ];
  for (const d of LANG_DEFS) d.set = new Set(d.words);

  /** A beszéd nyelvének eldöntése a felismert szövegből. Visszaad: BCP-47 kód (pl. „hu-HU”). */
  function detectLanguage(text, fallback = 'hu-HU') {
    const s = String(text || '').trim();
    const fb = (fallback && fallback !== 'auto') ? fallback : 'hu-HU';
    if (!s) return fb;
    const tokens = s.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
    if (!tokens.length) return fb;
    let best = null; let bestScore = 0;
    for (const d of LANG_DEFS) {
      let score = 0;
      for (const t of tokens) if (d.set.has(t)) score += 1;
      const ch = (s.match(d.chars) || []).length; score += ch * d.charW;
      if (d.strong) score += (s.match(d.strong) || []).length * d.strongW;
      if (score > bestScore) { bestScore = score; best = d.code; }
    }
    // Ha a legjobb találat is gyönge (egy-két közös szó), maradunk az alapértelmezett nyelvnél.
    const need = Math.min(2, Math.max(1, tokens.length));
    if (!best || bestScore < need) return fb;
    return best;
  }

  /* -------------------------- elköszönés-felismerés ------------------------ */
  // Búcsúkifejezések. Csak rövid, nem kérdő mondatnál számít búcsúnak (a „Szia, hogy vagy?” nem az).
  const FAREWELL = [
    'viszlát', 'viszontlátásra', 'szia', 'szia szia', 'helló viszlát', 'köszönöm ennyi', 'ennyi volt', 'ennyi', 'köszönöm szépen ennyi',
    'jó éjt', 'jó éjszakát', 'további szép napot', 'szép napot', 'köszi ennyi', 'köszi szia', 'akkor ennyi', 'minden oké ennyi',
    'bye', 'bye bye', 'goodbye', 'good bye', 'see you', 'see you later', 'that s all', 'thats all', 'that s it', 'thats it',
    'thanks bye', 'thank you bye', 'thanks goodbye', 'good night', 'have a nice day', 'talk to you later', 'bye now',
    'tschüss', 'tschüß', 'auf wiedersehen', 'schönen tag', 'schönen tag noch', 'bis später',
    'au revoir', 'bonne journée', 'salut', 'à bientôt', 'a bientot',
    'adiós', 'adios', 'hasta luego', 'buenas noches', 'hasta pronto',
    'ciao', 'arrivederci', 'buonanotte', 'a dopo',
    'tchau', 'até logo', 'ate logo', 'boa noite',
    'doei', 'tot ziens', 'tot ziens', 'goedenacht',
    'pa pa', 'do widzenia', 'dobranoc', 'na razie',
    'dovidenia', 'dobrú noc', 'maj sa',
    'la revedere', 'noapte bună', 'pa pa',
    'na shledanou', 'dobrou noc', 'ahoj',
    'пока', 'до свидания', 'спокойной ночи', 'увидимся',
    'до побачення', 'на добраніч', 'побачимось',
    'hoşça kal', 'görüşürüz', 'iyi geceler',
    'さようなら', 'またね', 'おやすみなさい', '안녕히', '잘 가', '再见', '拜拜', '晚安'
  ];
  const FAREWELL_SET = new Set(FAREWELL);
  // A puszta üdvözlés (nem búcsú) – ha csak ez van a mondatban, ne számítson elköszönésnek.
  const GREET_ONLY = new Set(['szia', 'helló', 'hello', 'hi', 'szevasz', 'csá', 'jó reggelt', 'jó napot', 'jó estét', 'hallo', 'bonjour', 'hola', 'ciao', 'ahoj', 'привет', 'merhaba']);
  function normText(t) {
    return String(t || '').toLowerCase()
      // az aposztrófot eldobjuk, hogy a „that's all” és a „thats all” alak ugyanaz legyen
      .replace(/[’`´']/g, '')
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  /** Elköszönt-e a felhasználó (vagy az AI) ebben a mondatban? */
  function isFarewell(text) {
    const raw = String(text || '').trim();
    if (!raw) return false;
    if (/[?？]\s*$/.test(raw)) return false; // kérdés nem búcsú
    const n = normText(raw);
    if (!n) return false;
    const words = n.split(' ');
    if (words.length > 6) return false;
    if (FAREWELL_SET.has(n)) return true;
    // A „szia” puszta üdvözlés: csak akkor búcsú, ha egyedül áll (a fenti pontos egyezés kezeli),
    // vagy ha más búcsúszó is van mellette. Különben („szia, hogy vagy”) nem búcsú.
    if (GREET_ONLY.has(n)) return true;
    // Mondat közbeni búcsú: „oké, köszönöm, ennyi” / „akkor viszlát” / „thanks, that's all”
    for (const ph of FAREWELL) {
      if (ph.length < 3) continue;
      if ((' ' + n + ' ').includes(' ' + ph + ' ')) {
        // a puszta üdvözlő szavak (szia, ciao, salut, ahoj) csak akkor búcsúk, ha nincs más tartalom
        if (GREET_ONLY.has(ph)) continue;
        return true;
      }
    }
    return false;
  }
  /** Csak egy puszta üdvözlés van a mondatban („Szia”, „Hello”)? A hívás elején ez nem elköszönés. */
  function isGreetingOnly(text) {
    const n = normText(text);
    return !!n && GREET_ONLY.has(n);
  }

  /* ------------------------------ végpont -------------------------------- */
  /** Hangerő-alapú végpontfelismerés (VAD): mikor kezdődik és mikor végződik a beszéd. */
  class Endpointer {
    constructor(opts = {}) {
      this.silenceMs = Number(opts.silenceMs) > 0 ? Number(opts.silenceMs) : 900;   // ennyi csend után vége
      this.minSpeechMs = Number(opts.minSpeechMs) > 0 ? Number(opts.minSpeechMs) : 250; // rövidebb zaj nem beszéd
      this.threshold = Number(opts.threshold) > 0 ? Number(opts.threshold) : 0.02;   // abszolút küszöb (RMS 0..1)
      this.noiseFloor = Number(opts.noiseFloor) > 0 ? Number(opts.noiseFloor) : 0.004;
      this.reset();
    }
    reset() { this.speaking = false; this.speechStart = 0; this.lastLoud = 0; }
    /** Egy minta (RMS 0..1) és az időpont (ms). Visszaad: null | {type:'speech_start'} | {type:'speech_end', speechMs} */
    feed(rms, nowMs) {
      const level = Math.max(0, Number(rms) || 0);
      const now = Number(nowMs) || 0;
      const thr = Math.max(this.threshold, this.noiseFloor * 3);
      if (!this.speaking) {
        if (level < thr) {
          // csend: a zajszint lassan követi a környezetet
          this.noiseFloor = this.noiseFloor * 0.95 + level * 0.05;
          this.speechStart = 0;
          return null;
        }
        if (!this.speechStart) { this.speechStart = now; this.lastLoud = now; return null; }
        this.lastLoud = now;
        if (now - this.speechStart >= this.minSpeechMs) {
          this.speaking = true;
          return { type: 'speech_start', at: now };
        }
        return null;
      }
      // beszéd közben: hiszterézis (a küszöb 60%-a felett még hangosnak számít)
      if (level >= thr * 0.6) { this.lastLoud = now; return null; }
      if (now - this.lastLoud >= this.silenceMs) {
        const speechMs = Math.max(0, this.lastLoud - this.speechStart);
        this.speaking = false; this.speechStart = 0;
        if (speechMs < this.minSpeechMs) return null;
        return { type: 'speech_end', at: now, speechMs };
      }
      return null;
    }
  }

  /** RMS (0..1) → 0..100 szintjelző érték (logaritmikus, -60..0 dB). */
  function levelPercent(rms) {
    const v = Math.max(0, Number(rms) || 0);
    if (v <= 0.001) return 0;
    const db = 20 * Math.log10(v);            // -60 .. 0
    return Math.round(clamp((db + 60) / 60, 0, 1) * 100);
  }

  /** Hívás időtartama: „mm:ss” vagy „h:mm:ss”. */
  function formatDuration(totalSec) {
    const s = Math.max(0, Math.round(Number(totalSec) || 0));
    const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
  }

  /** Automatikus lerakás ideje: 60..120 mp, alapból 75. */
  function clampAutoHangup(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 75;
    return Math.round(clamp(n, 60, 120));
  }
  function shouldHangUpAfterSilence(silenceSec, autoHangupSec) {
    return Number(silenceSec) >= clampAutoHangup(autoHangupSec);
  }
  /** Az AI válasza után bontsuk-e a vonalat? Ha a felhasználó elköszönt, vagy az AI maga köszönt el röviden. */
  function shouldHangUpAfterFarewell(aiReplyText, userSaidFarewell) {
    if (!userSaidFarewell) return false; // a felhasználó nem köszönt el: maradunk
    const t = String(aiReplyText || '').trim();
    // Ha az AI kérdéssel folytatja („Még kérdeznéd valamit?”), maradunk a vonalban.
    if (t && /[?？]\s*$/.test(t)) return false;
    return true;
  }

  /* --------------------------- markdown → beszéd --------------------------- */
  /** A válasz felolvasható szövege: táblázatok, kód, linkek, jelölések tisztítva. */
  function plainForSpeech(markdown, maxChars = 1800) {
    let t = String(markdown || '');
    t = t.replace(/```[\s\S]*?```/g, ' (kódrészlet kihagyva) ');
    t = t.replace(/`([^`]+)`/g, '$1');
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
    t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    // táblázat: a fejléc-elválasztó sor kimarad, a sorok „sor: cella, cella” formában
    t = t.split(/\r?\n/).map((line) => {
      const l = line.trim();
      if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l)) return '';
      if (l.startsWith('|') && l.endsWith('|')) {
        const cells = l.slice(1, -1).split('|').map((c) => c.trim()).filter(Boolean);
        return cells.length ? `sor: ${cells.join(', ')}` : '';
      }
      return line;
    }).join('\n');
    t = t.replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+[.)]\s+/gm, '')
      .replace(/(\*\*|__|~~)/g, '')
      .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, '$1$2')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[|#]/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (maxChars > 0 && t.length > maxChars) {
      const cut = t.slice(0, maxChars);
      const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('\n'));
      t = (lastStop > maxChars * 0.6 ? cut.slice(0, lastStop + 1) : cut).trim() + ' …';
    }
    return t;
  }

  /* ---------------------------- hívás beállítások -------------------------- */
  function normalizeSettings(raw = {}) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      voice: String(r.voice || '').trim().slice(0, 120),
      lang: LANG_LABELS[r.lang] ? String(r.lang) : 'auto',
      autoHangupSec: clampAutoHangup(r.autoHangupSec),
      cameraDefault: !!r.cameraDefault,
      speakerDefault: r.speakerDefault === undefined || r.speakerDefault === null ? true : !!r.speakerDefault
    };
  }

  /* ---------------------------- hívás állapotgép --------------------------- */
  // listening → (beszéd) hearing → (szöveg) thinking → (válasz) speaking → listening … → ended
  const ACTIONS = {
    NONE: 'none', SEND: 'send', LISTEN: 'listen', HANGUP: 'hangup', SPEAK: 'speak'
  };
  const STATE_LABELS = {
    listening: 'Hallgat…', hearing: 'Hallgatlak…', thinking: 'Gondolkodik…', speaking: 'Beszél…', ended: 'A hívás véget ért'
  };
  class LiveSession {
    constructor(opts = {}) {
      this.autoHangupSec = clampAutoHangup(opts.autoHangupSec);
      this.state = 'listening';
      this.startedAt = Number(opts.now) || 0;
      this.endedAt = null;
      this.lastSpeechAt = this.startedAt;
      this.farewellPending = false;
      this.turns = 0;
      this.hangupReason = '';
    }
    durationSec(now) { const end = this.endedAt != null ? this.endedAt : Number(now) || 0; return Math.max(0, Math.round((end - this.startedAt) / 1000)); }
    /** A mikrofon hangosságot érzékel: a felhasználó elkezdett beszélni. */
    onSpeechStart(now) {
      if (this.state === 'ended') return { type: ACTIONS.NONE };
      this.lastSpeechAt = Number(now) || 0;
      if (this.state === 'listening') this.state = 'hearing';
      return { type: ACTIONS.NONE };
    }
    /** Felismert felhasználói szöveg. Ha nem üres: küldjük az AI-nak (a hívás naplózásával). */
    onUserText(text, now) {
      if (this.state === 'ended') return { type: ACTIONS.NONE };
      const clean = String(text || '').trim();
      if (!clean) return { type: ACTIONS.NONE };
      let farewell = isFarewell(clean);
      // A hívás elején a puszta köszönés („Szia”) üdvözlés, nem elköszönés.
      if (farewell && this.turns === 0 && isGreetingOnly(clean)) farewell = false;
      if (farewell) this.farewellPending = true;
      this._hangupAfter = false;
      this.lastSpeechAt = Number(now) || 0;
      this.state = 'thinking';
      this.turns++;
      return { type: ACTIONS.SEND, text: clean, farewell };
    }
    /** A futó válasz elkezdődött (akár gépelt szöveg, akár közbeszólás miatt). */
    onAssistantStart(now) {
      if (this.state === 'ended') return { type: ACTIONS.NONE };
      if (this.state === 'thinking' || this.state === 'listening' || this.state === 'hearing') this.state = 'thinking';
      this.lastSpeechAt = Number(now) || 0;
      return { type: ACTIONS.NONE };
    }
    /** Az AI válasza kész: felolvassuk. Ha elköszöntek, a felolvasás után bontjuk a vonalat. */
    onAssistantReply(replyText, now) {
      if (this.state === 'ended') return { type: ACTIONS.NONE };
      this.lastSpeechAt = Number(now) || 0;
      this.state = 'speaking';
      this._hangupAfter = shouldHangUpAfterFarewell(replyText, this.farewellPending);
      return { type: ACTIONS.SPEAK, text: String(replyText || ''), hangupAfter: this._hangupAfter };
    }
    /** A felolvasás befejeződött (vagy nem volt mit felolvasni). */
    onSpoken(now) {
      if (this.state === 'ended') return { type: ACTIONS.NONE };
      this.lastSpeechAt = Number(now) || 0;
      if (this._hangupAfter) return this.onHangUp('farewell', now);
      this.state = 'listening';
      return { type: ACTIONS.LISTEN };
    }
    /** Másodpercenkénti csendfigyelés: ha sokáig nem beszél senki, bontjuk a vonalat. */
    onSilenceTick(now) {
      if (this.state === 'ended') return { type: ACTIONS.NONE };
      if (this.state !== 'listening') return { type: ACTIONS.NONE };
      const silent = ((Number(now) || 0) - this.lastSpeechAt) / 1000;
      if (silent >= this.autoHangupSec) { this.onHangUp('silence', now); return { type: ACTIONS.HANGUP, reason: 'silence' }; }
      return { type: ACTIONS.NONE };
    }
    onHangUp(reason, now) {
      if (this.state === 'ended') return { type: ACTIONS.NONE };
      this.state = 'ended';
      this.endedAt = Number(now) || this.startedAt;
      this.hangupReason = reason || 'user';
      return { type: ACTIONS.HANGUP, reason: this.hangupReason };
    }
    /** A válasz felolvasása után bontsuk-e a vonalat (a búcsú miatt)? */
    setHangupAfterSpeak(v) { this._hangupAfter = !!v; }
    get hangupAfterSpeak() { return !!this._hangupAfter; }
    label() { return STATE_LABELS[this.state] || ''; }
  }

  /* --------------------------- kamera-pillanatkép --------------------------- */
  /** A felületről érkező data URL ellenőrzése és bináris tartalma (a főfolyamat írja fájlba). */
  function snapshotFromDataUrl(dataUrl, maxBytes = 8 * 1024 * 1024) {
    const m = /^data:(image\/(jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
    if (!m) return { ok: false, error: 'Érvénytelen kép-adat.' };
    const mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'webp';
    const buf = Buffer.from(m[3].replace(/\s+/g, ''), 'base64');
    if (!buf.length) return { ok: false, error: 'Üres kép.' };
    if (buf.length > maxBytes) return { ok: false, error: 'A kép túl nagy.' };
    return { ok: true, mime, ext, buffer: buf, bytes: buf.length };
  }

  /** A hívás naplója a chatben: mit írjunk az info-üzenetbe. */
  function logText(kind, sec, reason) {
    const t = formatDuration(sec);
    if (kind === 'start') return `📞 TreeAI Live hívás indult · ${t}`;
    if (kind === 'end') {
      const why = reason === 'farewell' ? 'elköszönés' : reason === 'silence' ? 'hosszú csend' : reason === 'user' ? 'lerakva' : reason === 'error' ? 'hiba miatt' : '';
      return `📞 TreeAI Live hívás vége · ${t}${why ? ` (${why})` : ''}`;
    }
    return `📞 TreeAI Live · ${t}`;
  }

  return {
    LANGUAGES, LANG_LABELS, greeting, goodbye, baseLang,
    detectLanguage, isFarewell, isGreetingOnly,
    Endpointer, levelPercent, formatDuration,
    clampAutoHangup, shouldHangUpAfterSilence, shouldHangUpAfterFarewell,
    plainForSpeech, normalizeSettings,
    LiveSession, ACTIONS, STATE_LABELS,
    snapshotFromDataUrl, logText
  };
});
