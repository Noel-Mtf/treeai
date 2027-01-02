'use strict';
/* TreeAI – beszéd a felületen.
   Diktálás: mikrofonfelvétel (MediaRecorder) → az app beszédleírása (main: speech:transcribe, OpenAI-kompatibilis /audio/transcriptions).
   Felolvasás: a gép saját beszédszintézise (speechSynthesis), ingyen, hálózat nélkül. */
(function () {
  const st = { rec: null, recording: false, cancel: false, timer: null, stream: null, onState: null, startedAt: 0 };

  function supported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  }
  function pickMime() {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
    for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (_) { /* ignore */ }
    }
    return '';
  }
  async function status() {
    try { return await window.treeai.invoke('speech:status'); } catch (_) { return { ok: false, ready: false, reason: '' }; }
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('A hangfelvétel feldolgozása nem sikerült.'));
      fr.readAsDataURL(blob);
    });
  }
  function cleanup() {
    if (st.timer) { clearTimeout(st.timer); st.timer = null; }
    if (st.stream) { try { st.stream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ } st.stream = null; }
    st.rec = null; st.recording = false;
  }

  /* Diktálás indítása. Visszatérés: {started:true} vagy {started:false, error:'magyar üzenet'}.
     A felvétel leállítása után a szöveg az onText(text) hívásban érkezik; hiba esetén onError(msg).
     Ha már megy a felvétel, a hívás leállítja (váltógomb). */
  async function startDictation(opts = {}) {
    const { onText, onError, onState, language = 'hu', maxSeconds = 120 } = opts;
    if (st.recording && st.rec) { stopDictation(); return { started: false, stopped: true }; }
    if (!supported()) return { started: false, error: 'Ezen a gépen a felület nem éri el a mikrofont (MediaRecorder nem támogatott).' };
    const s = await status();
    if (!s || s.ready === false) return { started: false, error: (s && s.reason) || 'A beszédleíráshoz nincs elérhető kulcs. A Beállítások → Adatok → Beszédleírás és felolvasás részen adj meg saját kulcsot (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató), vagy használd a rendszer beszédfelismerését.' };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      const name = (err && err.name) || '';
      const msg = name === 'NotAllowedError' || name === 'SecurityError'
        ? 'A mikrofon használatát nem engedélyezted. Engedélyezd a mikrofont a Windows beállításaiban (Adatvédelem és biztonság → Mikrofon), majd próbáld újra.'
        : name === 'NotFoundError' || name === 'DevicesNotFoundError'
          ? 'Nem található mikrofon. Csatlakoztass egy mikrofont, majd próbáld újra.'
          : `A mikrofon megnyitása nem sikerült: ${(err && err.message) || name || 'ismeretlen hiba'}`;
      return { started: false, error: msg };
    }
    let rec;
    try {
      const mime = pickMime();
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (err) {
      try { stream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
      return { started: false, error: `A hangfelvétel nem indítható: ${(err && err.message) || 'ismeretlen hiba'}` };
    }
    const chunks = [];
    st.rec = rec; st.stream = stream; st.recording = true; st.cancel = false; st.onState = onState || null; st.startedAt = Date.now();
    const emit = (phase) => { try { if (typeof st.onState === 'function') st.onState(phase); } catch (_) { /* ignore */ } };
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onerror = () => { emit('idle'); if (typeof onError === 'function') onError('Hiba történt a hangfelvétel közben.'); cleanup(); };
    rec.onstop = async () => {
      const cancelled = st.cancel;
      const secs = (Date.now() - st.startedAt) / 1000;
      cleanup();
      if (cancelled) { emit('idle'); return; }
      if (secs < 0.6 || !chunks.length) { emit('idle'); if (typeof onError === 'function') onError('Túl rövid felvétel – tartsd nyomva egy kicsit tovább a beszédet.'); return; }
      emit('transcribing');
      try {
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 24 * 1024 * 1024) throw new Error('A hangfelvétel túl nagy (max 25 MB).');
        const dataUrl = await blobToDataUrl(blob);
        const res = await window.treeai.invoke('speech:transcribe', { audio: dataUrl, mime: blob.type || 'audio/webm', language: String(language || 'hu').slice(0, 2) });
        if (res && res.ok && res.text) { emit('idle'); if (typeof onText === 'function') onText(res.text); }
        else { emit('idle'); if (typeof onError === 'function') onError((res && res.error) || 'A beszédleírás nem sikerült.'); }
      } catch (err) {
        emit('idle');
        if (typeof onError === 'function') onError((err && err.message) || 'A beszédleírás nem sikerült.');
      }
    };
    try { rec.start(1000); } catch (err) { cleanup(); return { started: false, error: `A hangfelvétel nem indítható: ${(err && err.message) || 'ismeretlen hiba'}` }; }
    emit('recording');
    if (maxSeconds > 0) st.timer = setTimeout(() => { if (st.recording) stopDictation(); }, maxSeconds * 1000);
    return { started: true };
  }
  function stopDictation() {
    if (st.timer) { clearTimeout(st.timer); st.timer = null; }
    if (st.rec && st.recording) { st.cancel = false; try { st.rec.stop(); } catch (_) { /* ignore */ } }
  }
  function cancelDictation() {
    if (st.timer) { clearTimeout(st.timer); st.timer = null; }
    if (st.rec && st.recording) { st.cancel = true; try { st.rec.stop(); } catch (_) { /* ignore */ } }
    else cleanup();
  }

  /* ------------------------------ Felolvasás ------------------------------ */
  let speakToken = 0;
  let speaking = false;
  function synth() { return (typeof window !== 'undefined' && window.speechSynthesis) ? window.speechSynthesis : null; }
  function voices() { const s = synth(); if (!s) return []; try { return s.getVoices() || []; } catch (_) { return []; } }
  /* 0.7.0: megadható a hang neve is (Beállítások → TreeAI Live → felolvasó hang). Ha a név nem
     található, vagy más nyelvű, akkor a nyelvhez legjobban illő hangot választjuk. */
  function pickVoice(lang, voiceName) {
    const vs = voices(); const want = String(lang || 'hu-HU');
    const base = want.split('-')[0].toLowerCase();
    if (voiceName) {
      const byName = vs.find((v) => v && v.name === voiceName);
      if (byName) {
        const vl = String(byName.lang || '').toLowerCase().replace('_', '-');
        if (!vl || vl.startsWith(base) || base === 'auto') return byName;
      }
    }
    return vs.find((v) => v.lang && v.lang.toLowerCase() === want.toLowerCase())
      || vs.find((v) => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith(base))
      || null;
  }
  function plainForSpeech(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, ' (kódrészlet kihagyva) ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/(\*\*|__|\*|_|~~)/g, '')
      .replace(/\|/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }
  function isSpeaking() { const s = synth(); return speaking || !!(s && s.speaking); }
  /* Felolvasás. Visszatérés: true, ha elindult; false, ha a gép nem tud beszélni. */
  function speak(text, opts = {}) {
    const s = synth();
    if (!s || typeof window.SpeechSynthesisUtterance === 'undefined') { if (opts.onError) opts.onError('A gép beszédszintézise nem érhető el ebben a rendszerben.'); return false; }
    const clean = plainForSpeech(text);
    if (!clean) { if (opts.onError) opts.onError('Nincs mit felolvasni.'); return false; }
    stopSpeaking();
    const token = ++speakToken;
    const lang = opts.lang || 'hu-HU';
    const rate = Math.min(2, Math.max(0.5, Number(opts.rate) || 1));
    const u = new SpeechSynthesisUtterance(clean.slice(0, 12000));
    u.lang = lang; u.rate = rate; u.pitch = 1;
    const v = pickVoice(lang, opts.voiceName); if (v) u.voice = v;
    speaking = true;
    const done = () => { if (token !== speakToken) return; speaking = false; try { if (opts.onEnd) opts.onEnd(); } catch (_) { /* ignore */ } };
    u.onstart = () => { if (token === speakToken && opts.onStart) { try { opts.onStart(); } catch (_) { /* ignore */ } } };
    u.onend = done;
    u.onerror = (e) => { if (token !== speakToken) return; const err = e && e.error; speaking = false; if (opts.onEnd) { try { opts.onEnd(); } catch (_) { /* ignore */ } } if (err && err !== 'interrupted' && err !== 'canceled' && opts.onError) { try { opts.onError('A felolvasás megszakadt: ' + err); } catch (_) { /* ignore */ } } };
    try { s.speak(u); } catch (err) { speaking = false; if (opts.onError) opts.onError('A felolvasás nem indítható.'); return false; }
    return true;
  }
  function stopSpeaking() {
    speakToken++;
    speaking = false;
    const s = synth();
    if (s) { try { s.cancel(); } catch (_) { /* ignore */ } }
  }
  // Egyes rendszereken a hangok csak később töltődnek be; ébresztjük a listát.
  try { const s = synth(); if (s && typeof s.getVoices === 'function') { s.getVoices(); if (s.addEventListener) s.addEventListener('voiceschanged', () => {}); } } catch (_) { /* ignore */ }

  window.TreeSpeech = {
    startDictation, stopDictation, cancelDictation,
    isRecording: () => !!st.recording,
    status, supported,
    speak, stopSpeaking, isSpeaking, pickVoice, plainForSpeech, voices,
    blobToDataUrl, pickMime
  };
})();
