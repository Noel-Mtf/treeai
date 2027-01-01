'use strict';
/* 0.3.1 – Üzenet-elágazás.
 * Egy üzenettől új beszélgetés ág készül: a beszélgetés addigi része (az adott üzenetig,
 * beleértve) másolatként átkerül az új ágba, az eredeti beszélgetés változatlanul megmarad.
 * Az üzenetek új azonosítót kapnak; a terv jóváhagyása és az összehasonlítás beállítása átkerül. */
const store = require('./store');

function copyMessage(m) {
  const c = JSON.parse(JSON.stringify(m));
  c.id = store.uid('msg');
  // A futás közbeni átmeneti jelölések nem kerülnek át az új ágba.
  if (c.streaming) delete c.streaming;
  if (c.pending) delete c.pending;
  return c;
}

/* src: a forrás beszélgetés; messageId: eddig az üzenetig (inkluzív); ha nincs, a teljes beszélgetés. */
function branchConversation(src, messageId) {
  if (!src || !Array.isArray(src.messages)) return { ok: false, error: 'A beszélgetés nem található.' };
  let end = src.messages.length;
  if (messageId) {
    const idx = src.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return { ok: false, error: 'Az üzenet nem található.' };
    end = idx + 1;
  }
  if (!end) return { ok: false, error: 'Ebből a beszélgetésből nincs mit átvinni az új ágba.' };
  const conv = store.createConversation({ ownerType: src.ownerType, ownerId: src.ownerId, title: `${src.title || 'Beszélgetés'} – ág` });
  conv.messages = src.messages.slice(0, end).map(copyMessage);
  conv.compareAgents = Array.isArray(src.compareAgents) ? src.compareAgents.slice() : [];
  conv.titleAuto = true;
  if (src.planMode === true || src.planMode === false) conv.planMode = src.planMode;
  conv.branchedFrom = { conversationId: src.id, messageId: messageId || null, at: store.now(), messageCount: conv.messages.length };
  store.saveConversation(conv);
  return { ok: true, conversationId: conv.id, conversation: conv, messageCount: conv.messages.length };
}

module.exports = { branchConversation, copyMessage };
