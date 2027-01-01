package hu.treeai.android.agent

import hu.treeai.android.data.Db
import hu.treeai.android.data.Kv
import hu.treeai.android.model.Agent
import hu.treeai.android.model.MemoryItem
import hu.treeai.android.model.Settings

/**
 * 1.0.16 – hosszú távú memória. A laptopos src/main/memory.js párja: ugyanazok a szabályok
 * (max 200 elem, 300 karakter, duplikátum-kiszűrés, automatikus kinyerés heurisztikával).
 * A memória a rendszerpromptba kerül (minden beszélgetés elején), a felhasználó a Tudás
 * panelen szerkesztheti, törölheti, hozzáadhat, és a szinkronkóddal titkosítva átmegy a laptopra.
 */
object Memory {
    const val MAX_ITEMS = 200
    const val MAX_TEXT = 300

    /** Élő (nem törölt) elemek: a közös (agentId üres) és az ügynök saját memóriája. */
    fun live(): List<MemoryItem> = Db.memory.filter { !it.deleted && it.text.isNotBlank() }

    fun forAgent(agentId: String): List<MemoryItem> = live().filter { it.agentId.isEmpty() || it.agentId == agentId }

    fun global(): List<MemoryItem> = live().filter { it.agentId.isEmpty() }

    fun own(agentId: String): List<MemoryItem> = live().filter { it.agentId == agentId }

    /** Hozzáadás (a Db.addMemory kezeli a duplikátumot és a forrást); max 200 elem. */
    fun add(text: String, agentId: String = "", source: String = "user"): MemoryItem? {
        if (live().size >= MAX_ITEMS) return null
        return Db.addMemory(text, agentId, source)
    }

    fun update(id: String, text: String): Boolean = Db.updateMemory(id, text)

    fun remove(id: String) = Db.deleteMemory(id)

    /** A rendszerpromptba kerülő memória-szöveg (a laptopos promptText párja). */
    fun promptText(agent: Agent): String = promptTextFor(agent.id, Db.memory.toList())

    /** Ugyanaz, de megadott memórialistából (a Prompt.build tiszta függvény maradhasson). */
    fun promptTextFor(agentId: String, items: List<MemoryItem>): String {
        val liveItems = items.filter { !it.deleted && it.text.isNotBlank() }
        val global = liveItems.filter { it.agentId.isEmpty() }.take(80)
        val own = liveItems.filter { it.agentId == agentId }.take(80)
        val parts = ArrayList<String>()
        if (global.isNotEmpty()) parts.add(
            "A felhasználóról szóló, minden TreeBit és TreeByte számára közös tartós memória (a felhasználó szerkesztheti):\n" +
                global.joinToString("\n") { "- [${it.id}] ${it.text}" + if (it.source == "auto") " (automatikusan feljegyezve)" else "" }
        )
        if (own.isNotEmpty()) parts.add(
            "A tartós memóriád (a felhasználó szerkesztheti):\n" +
                own.joinToString("\n") { "- [${it.id}] ${it.text}" + if (it.source == "auto") " (automatikusan feljegyezve)" else "" }
        )
        if (parts.isEmpty()) return "A memóriád még üres. Ha a felhasználó kéri, vagy tartósan hasznos tényt tanulsz, a memory_add eszközzel jegyezheted meg."
        return parts.joinToString("\n\n") +
            "\n\nEzeket a tényeket vedd figyelembe a válaszaidban (pl. a nevét, a szokásait, a kedvenceit, a tiltásait), de ne ismételd el őket feleslegesen. Ha a felhasználó valamit módosít vagy töröl, a memory_update / memory_remove eszközzel kövesd."
    }

    private fun norm(t: String): String = t.replace(Regex("\\s+"), " ").trim()

    private fun keyOf(t: String): String = t.lowercase().replace(Regex("[^\\p{L}\\p{N}]+"), " ").trim()

    /**
     * Heurisztikus tény-kinyerés a felhasználó üzenetéből (a laptopos extractFacts párja).
     * Visszaad: a talált tények szövegei (max 8), forrásuk mindig „auto”.
     */
    fun extractFacts(text: String): List<String> {
        val raw = text.replace("\r", "\n")
        val out = ArrayList<String>()
        val seen = HashSet<String>()
        fun add(t: String) {
            val v = norm(t).replace(Regex("^[,;:–-]\\s*"), "").replace(Regex("[.!?]+$"), "").trim()
            if (v.length < 4 || v.length > 180) return
            val k = keyOf(v)
            if (k.isBlank() || !seen.add(k)) return
            out.add(v)
        }
        val sentences = raw.split(Regex("(?<=[.!?])\\s+|\\n+")).map { it.trim() }.filter { it.isNotEmpty() }
        for (s in sentences) {
            var m: MatchResult?
            m = Regex("(?:jegyezd\\s+meg|eml[ée]kezz(?:\\s+r[áa])?|jegyezd\\s+fel|t[áa]rold(?:\\s+el)?|ne\\s+felejtsd\\s+el)[,:]?\\s+(?:hogy\\s+)?(.+)$", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add(m.groupValues[1]); continue }
            m = Regex("(?:a\\s+nevem|nevem)\\s+([\\p{L}][\\p{L}\\s-]{1,40})", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó neve: ${m.groupValues[1]}"); continue }
            m = Regex("(?:h[íi]vj(?:\\s+engem)?|sz[óo]l[íi]ts(?:\\s+engem)?)\\s+([\\p{L}][\\p{L}\\s-]{1,30}?)(?:\\s+nak|\\s+nek)?[.!?,]?$", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználót így hívják: ${m.groupValues[1]}"); continue }
            m = Regex("(?:^|\\s)([A-ZÁÉÍÓÖŐÚÜŰ][\\p{L}-]{1,25})\\s+vagyok\\b").find(s)
            if (m != null) { add("A felhasználó neve: ${m.groupValues[1]}"); continue }
            m = Regex("(?:lakom|[ée]lek|[ée]l(?:ek)?)\\s+(?:a\\s+|az\\s+)?([\\p{L}][\\p{L}\\s-]{2,40}?)(?:-?ban|-?ben|ban|ben|n|on|en|ön)(?:[.,!?]|$)", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó itt lakik: ${m.groupValues[1]}"); continue }
            m = Regex("(?:^|\\s)([A-ZÁÉÍÓÖŐÚÜŰ][\\p{L}-]{2,25}(?:-?ban|-?ben))\\s+(?:lakom|[ée]lek)").find(s)
            if (m != null) { add("A felhasználó itt lakik: ${m.groupValues[1]}"); continue }
            m = Regex("(?:foglalkoz[áa]som|munk[áa]m|dolgozom(?:\\s+mint)?)\\s+(?:az\\s+|a\\s+|egy\\s+)?(.{3,60})", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó foglalkozása: ${m.groupValues[1]}"); continue }
            m = Regex("kedvenc\\s+([\\p{L}-]{2,20})(?:em|m)?\\s+(?:a|az)\\s+(.{2,60})", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó kedvenc ${m.groupValues[1]}a: ${m.groupValues[2]}"); continue }
            m = Regex("a\\s+kedvencem\\s+(?:a\\s+|az\\s+)?(.{2,60})", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó kedvence: ${m.groupValues[1]}"); continue }
            m = Regex("(?:nem\\s+szeretem|ut[áa]lom|nem\\s+kedvelem)\\s+(?:a\\s+|az\\s+)?(.{2,60})", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó nem szereti: ${m.groupValues[1]}"); continue }
            m = Regex("(?:szeretem|im[áa]dom|kedvelem)\\s+(?:a\\s+|az\\s+)?(.{2,60})", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó szereti: ${m.groupValues[1]}"); continue }
            m = Regex("\\b(?:soha\\s+ne|ne\\s+(?:k[ée]rdezz|zavard|h[íi]vd|eml[ée]keztess)|mindig\\s+(?:k[ée]rdezz|haszn[áa]ld|v[áa]laszolj))\\b.{3,80}", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("Kérés a viselkedésre: ${norm(m.value)}"); continue }
            m = Regex("(?:van\\s+egy|van\\s+k[ée]t)\\s+([\\p{L}][\\p{L}\\s-]{2,25})(?:\\s+(?:nev[űu]|nevű))?\\s+([\\p{L}][\\p{L}\\s-]{1,25})", RegexOption.IGNORE_CASE).find(s)
            if (m != null && Regex("kutya|macska|cic[áa]|kis[áa]llat|aut[óo]|motor|bicikli|haj[óo]|gyerek|l[áa]ny|fiam|feles[ée]g|f[ée]rj|bar[áa]t", RegexOption.IGNORE_CASE).containsMatchIn(m.groupValues[1] + " " + m.groupValues[2])) {
                add("A felhasználónak van: ${norm(m.groupValues[1])} – ${norm(m.groupValues[2])}"); continue
            }
            m = Regex("(?:a\\s+)?(e-?mail(?:\\s*c[íi]mem|c[íi]mem)?|email(?:em|\\s*címem)?)\\s*[:=]?\\s*([\\w.+-]+@[\\w-]+\\.[\\w.]+)", RegexOption.IGNORE_CASE).find(s)
            if (m != null) { add("A felhasználó e-mail címe: ${m.groupValues[2]}"); continue }
        }
        return out.take(8)
    }

    /**
     * Automatikus kinyerés egy beszélgetés új felhasználói üzeneteiből. Csak egyszer dolgozza fel
     * az adott üzeneteket (a chat utolsó feldolgozott üzenetének azonosítóját a Kv tárolja).
     * Visszaad: az újonnan elmentett tények szövegei.
     */
    fun autoExtract(chatId: String, agentId: String, userMessages: List<Pair<String, String>>, settings: Settings): List<String> {
        if (!settings.memoryAuto) return emptyList()
        val key = "memx_$chatId"
        val lastId = Kv.get(key)
        val startIdx = if (lastId.isBlank()) 0 else userMessages.indexOfFirst { it.first == lastId }.let { if (it < 0) 0 else it + 1 }
        val fresh = userMessages.drop(startIdx)
        if (fresh.isEmpty()) return emptyList()
        Kv.put(key, fresh.last().first)
        val added = ArrayList<String>()
        for ((_, text) in fresh) {
            for (fact in extractFacts(text)) {
                if (live().any { it.text.equals(fact, ignoreCase = true) }) continue
                val item = add(fact, "", "auto") ?: continue
                added.add(item.text)
                if (added.size >= 4) break
            }
            if (added.size >= 4) break
        }
        return added
    }

    /** A megadott azonosítójú memóriaelem frissítése kívülről (szinkronból). */
    fun applyRemote(item: MemoryItem): Boolean {
        val i = Db.memory.indexOfFirst { it.id == item.id }
        if (i < 0) {
            if (item.deleted) return false
            Db.memory.add(item)
            return true
        }
        val cur = Db.memory[i]
        if (item.updatedAt < cur.updatedAt) return false
        if (item.updatedAt == cur.updatedAt && cur.text == item.text && cur.deleted == item.deleted) return false
        if (item.deleted) Db.memory.removeAt(i) else Db.memory[i] = item
        return true
    }

    /** Keresés a memóriában (a keresőpanelhez / globális kereséshez). */
    fun search(query: String): List<MemoryItem> {
        val q = query.trim().lowercase()
        if (q.isBlank()) return emptyList()
        return live().filter { it.text.lowercase().contains(q) }
    }
}
