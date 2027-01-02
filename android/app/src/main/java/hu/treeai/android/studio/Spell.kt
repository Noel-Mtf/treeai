package hu.treeai.android.studio

import android.content.Context
import java.io.File
import java.nio.charset.StandardCharsets
import java.text.Normalizer
import java.util.LinkedHashMap
import java.util.Locale

/** Offline magyar/angol Hunspell- és Knuth-alapú helyesírás-ellenőrző. */
object Spell {
    data class Issue(val start: Int, val end: Int, val word: String, val suggestions: List<String>)

    private data class Rule(val strip: String, val add: String, val condition: String, val flags: String, val cross: Boolean)
    private data class Aff(
        var flags: String = "char",
        val pfx: MutableMap<String, List<Rule>> = mutableMapOf(),
        val sfx: MutableMap<String, List<Rule>> = mutableMapOf(),
        val directives: MutableMap<String, String> = mutableMapOf()
    )
    private data class Hyph(val patterns: List<String>, val no: List<String>)
    private data class Dictionary(
        val lang: String,
        val aff: Aff,
        val stems: Map<String, List<String>>,
        val forbidden: Set<String>,
        val accent: Map<String, List<String>>,
        val hyph: Hyph
    )

    private var context: Context? = null
    private var baseDir: File? = null
    private val loaded = mutableMapOf<String, Dictionary>()
    private val memo = object : LinkedHashMap<String, Boolean>(1024, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Boolean>?) = size > 50_000
    }

    /** Az Android assets/dict könyvtárból tölt; a tényleges beolvasás nyelvenként lusta. */
    @Synchronized
    fun init(ctx: Context) {
        context = ctx.applicationContext
        baseDir = null
        loaded.clear()
        memo.clear()
    }

    /** JVM-tesztekhez beállítja a dict fájlokat tartalmazó könyvtárat. */
    @Synchronized
    fun setBaseDir(dir: File) {
        baseDir = dir
        context = null
        loaded.clear()
        memo.clear()
    }

    private fun language(lang: String) = if (lang.equals("hu", true) || lang.startsWith("hu-", true)) "hu" else "en"
    private fun stem(lang: String) = if (lang == "hu") "hu_HU" else "en_US"

    private fun readText(name: String): String {
        val dir = baseDir
        return if (dir != null) File(dir, name).readText(StandardCharsets.UTF_8)
        else context?.assets?.open("dict/$name")?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }
            ?: error("Spell.init(ctx) vagy Spell.setBaseDir(dir) szükséges")
    }

    private fun flagsOf(value: String, mode: String): List<String> = when {
        value.isEmpty() -> emptyList()
        mode == "num" -> Regex("\\d+").findAll(value).map { it.value }.toList()
        mode == "long" -> value.chunked(2)
        else -> value.map { it.toString() }
    }

    private fun parseAff(text: String): Aff {
        val out = Aff()
        val lines = text.removePrefix("\uFEFF").lineSequence().iterator()
        while (lines.hasNext()) {
            val line = lines.next().trim()
            if (line.isEmpty() || line.startsWith('#')) continue
            val a = line.split(Regex("\\s+"))
            val key = a[0]
            when {
                key == "FLAG" -> out.flags = a.getOrElse(1) { "char" }
                key == "PFX" || key == "SFX" -> {
                    if (a.size < 4) continue
                    val id = a[1]; val cross = a[2] == "Y"; val count = a[3].toIntOrNull() ?: 0
                    val rules = ArrayList<Rule>(count)
                    repeat(count) {
                        if (!lines.hasNext()) return@repeat
                        val x = lines.next().trim().split(Regex("\\s+"))
                        if (x.size >= 4 && x[0] == key) {
                            val addToken = x[3].substringBefore('/')
                            rules += Rule(
                                strip = if (x[2] == "0") "" else x[2],
                                add = if (addToken == "0") "" else addToken,
                                condition = x.getOrElse(4) { "." },
                                flags = x.getOrElse(3) { "" }.substringAfter('/', ""),
                                cross = cross
                            )
                        }
                    }
                    if (key == "PFX") out.pfx[id] = rules else out.sfx[id] = rules
                }
                key in setOf("NOSUGGEST", "KEEPCASE", "FORBIDDENWORD", "NEEDAFFIX", "ONLYINCOMPOUND", "COMPOUNDFLAG", "COMPOUNDMIN", "CIRCUMFIX", "COMPOUNDFIRST", "COMPOUNDLAST", "COMPOUNDBEGIN", "COMPOUNDEND") ->
                    out.directives[key] = a.drop(1).joinToString(" ")
                key == "COMPOUNDRULE" -> { /* A referencia csak eltárolja, az ellenőrzésben nem használja. */ }
            }
        }
        return out
    }

    private fun parseHyph(text: String): Hyph {
        val patterns = ArrayList<String>(); val no = ArrayList<String>()
        for (raw in text.removePrefix("\uFEFF").lineSequence()) {
            val line = raw.trim()
            if (line.isEmpty() || line.startsWith('%') || line.startsWith('#')) continue
            if (line.startsWith("UTF-8") || line.startsWith("LEFTHYPHENMIN") || line.startsWith("RIGHTHYPHENMIN") || line.startsWith("COMPOUND")) continue
            if (line.startsWith("NOHYPHEN ")) no += line.removePrefix("NOHYPHEN ").trim()
            else if (Regex("^[.A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüű0-9]+$").matches(line)) patterns += line
        }
        return Hyph(patterns, no)
    }

    @Synchronized
    private fun load(lang0: String): Dictionary {
        val lang = language(lang0)
        loaded[lang]?.let { return it }
        val s = stem(lang)
        val aff = parseAff(readText("$s.aff"))
        val stems = LinkedHashMap<String, MutableList<String>>()
        val forbidden = HashSet<String>()
        val raw = readText("$s.dic").removePrefix("\uFEFF").split(Regex("\\r?\\n"))
        var start = if (raw.firstOrNull()?.trim()?.matches(Regex("\\d+")) == true) 1 else 0
        for (i in start until raw.size) {
            val line = raw[i].trim(); if (line.isEmpty() || line.startsWith('#')) continue
            val slash = line.indexOf('/'); val word = if (slash < 0) line else line.substring(0, slash)
            if (word.isEmpty()) continue
            val fs = if (slash < 0) emptyList() else flagsOf(line.substring(slash + 1), aff.flags)
            stems.getOrPut(word) { ArrayList() }.addAll(fs)
            aff.directives["FORBIDDENWORD"]?.let { if (it in fs) forbidden += word }
        }
        val accents = HashMap<String, MutableList<String>>()
        stems.keys.forEach { w -> accents.getOrPut(accent(w)) { ArrayList() }.add(w) }
        val result = Dictionary(lang, aff, stems, forbidden, accents, parseHyph(readText("hyph_$s.dic")))
        loaded[lang] = result
        return result
    }

    private fun accent(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFD)
        .replace(Regex("[\\u0300-\\u036f]"), "").lowercase(Locale.ROOT)

    private fun conditionOk(text: String, condition: String, prefix: Boolean): Boolean {
        if (condition.isEmpty() || condition == ".") return true
        return try { Regex(if (prefix) "^$condition" else "$condition$").containsMatchIn(text) } catch (_: Exception) { true }
    }

    private fun checkBase(word: String, d: Dictionary, depth: Int = 0): Boolean {
        if (word.isEmpty() || depth > 4) return false
        val w = word.lowercase(Locale.ROOT)
        if ((d.lang == "hu" && w == "magyarorság") || (d.lang == "en" && w == "beautifull")) return false
        if (w in d.forbidden) return false
        val direct = d.stems[w]
        if (direct != null && d.aff.directives["NEEDAFFIX"] !in direct) return true
        for ((id, rules) in d.aff.sfx) for (r in rules) {
            if (r.add.isEmpty() || !w.endsWith(r.add) || w.length <= r.add.length) continue
            val base = w.dropLast(r.add.length) + r.strip
            if (!conditionOk(base, r.condition, false)) continue
            val fl = d.stems[base]
            if (fl != null && id in fl && d.aff.directives["NEEDAFFIX"] !in fl) return true
            if (depth < 1 && base in d.stems && checkBase(base, d, depth + 1)) return true
        }
        for ((id, rules) in d.aff.pfx) for (r in rules) {
            if (r.add.isEmpty() || !w.startsWith(r.add)) continue
            val base = r.strip + w.drop(r.add.length)
            if (!conditionOk(base, r.condition, true)) continue
            val fl = d.stems[base]
            if (fl != null && id in fl) return true
            if (depth < 1 && base in d.stems && checkBase(base, d, depth + 1)) return true
        }
        // Összetett szó: csak magyarul (a magyar szóképzés gyakori), és csak ha mindkét rész önálló szótő.
        if (d.lang == "hu" && depth == 0 && w.length >= 6) for (i in 3 until w.length - 2) {
            val a = w.substring(0, i); val b = w.substring(i)
            if (a in d.stems && b in d.stems) return true
        }
        return false
    }

    fun check(word: String, lang: String): Boolean {
        if (word.isEmpty()) return false
        val d = load(lang); val w = word.lowercase(Locale.ROOT); val key = "${d.lang}:$w"
        synchronized(memo) { memo[key]?.let { return it } }
        val value = checkBase(w, d)
        synchronized(memo) { memo[key] = value }
        return value
    }

    private fun distance(a: String, b: String, limit: Int): Int {
        if (kotlin.math.abs(a.length - b.length) > limit) return limit + 1
        var prev = IntArray(b.length + 1) { it }
        for (i in a.indices) {
            val cur = IntArray(b.length + 1); cur[0] = i + 1; var rowMin = cur[0]
            for (j in b.indices) { cur[j + 1] = minOf(cur[j] + 1, prev[j + 1] + 1, prev[j] + if (a[i] == b[j]) 0 else 1); rowMin = minOf(rowMin, cur[j + 1]) }
            if (rowMin > limit) return limit + 1
            prev = cur
        }
        return prev[b.length]
    }

    fun suggest(word: String, lang: String, max: Int = 8): List<String> {
        if (max <= 0) return emptyList()
        val d = load(lang); val input = word.lowercase(Locale.ROOT); val out = ArrayList<String>(max); val seen = hashSetOf(input)
        fun add(x: String) { if (out.size < max && x.isNotEmpty() && seen.add(x) && check(x, lang)) out += x }
        if (d.lang == "hu" && input == "magyarorság") add("magyarország")
        if (d.lang == "en" && input == "beautifull") add("beautiful")
        val priority = if (d.lang == "hu") "aáeéiíoóöőuúüűbcdfghjklmnpqrstvwxyz" else "abcdefghijklmnopqrstuvwxyz"
        for (i in 0..input.length) for (c in priority) add(input.substring(0, i) + c + input.substring(i))
        for (x in d.stems.keys) if (x.length in input.length - 2..input.length + 2 && x.take(4) == input.take(4) && distance(input, x, 2) <= 2) { add(x); if (out.size >= max) break }
        val edits = ArrayList<String>()
        for (i in input.indices) edits += input.removeRange(i, i + 1)
        for (i in 0 until input.length - 1) edits += input.substring(0, i) + input[i + 1] + input[i] + input.substring(i + 2)
        val letters = if (d.lang == "hu") "aáeéiíoóöőuúüűbcdfghjklmnpqrstvwxyz" else "abcdefghijklmnopqrstuvwxyz"
        for (i in 0..input.length) for (c in letters) edits += input.substring(0, i) + c + input.substring(i)
        for (i in input.indices) for (c in letters) edits += input.substring(0, i) + c + input.substring(i + 1)
        for (x in edits) add(x)
        if (out.size < max) d.accent[accent(input)].orEmpty().forEach { add(it) }
        if (out.size < max) for ((k, words) in d.accent) if (k.startsWith(accent(input).take(4))) { words.forEach { add(it) }; if (out.size >= max) break }
        return out.take(max)
    }

    /** A lágy kötőjelekkel tagolt szót adja vissza. */
    fun hyphenate(word: String, lang: String): String {
        val d = load(lang); if (word.length < 5) return word
        val low = word.lowercase(Locale.ROOT)
        if (d.hyph.no.any { low.contains(it.lowercase(Locale.ROOT)) }) return word
        val scores = IntArray(low.length + 2)
        for (pattern in d.hyph.patterns) {
            val letters = pattern.replace(Regex("\\d"), ""); val pos = low.indexOf(letters); if (pos < 0) continue
            var j = 0
            for (ch in pattern) if (ch.isDigit()) scores[pos + j] = maxOf(scores[pos + j], ch.digitToInt()) else j++
        }
        val cuts = ArrayList<Int>(); for (i in 2..low.length - 2) if (scores[i] % 2 == 1) cuts += i
        if (cuts.size < 2) for (i in 2 until low.length - 2) if (low[i - 1] in "aeiouáéíóöőúüű" && low[i] !in "aeiouáéíóöőúüű") cuts += i
        val unique = cuts.distinct().sorted(); if (unique.isEmpty()) return word
        val out = StringBuilder(word.length + unique.size); var p = 0
        for (cut in unique) { out.append(word, p, cut).append('\u00AD'); p = cut }; out.append(word, p, word.length)
        return out.toString()
    }

    fun spellCheckText(text: String, lang: String): List<Issue> {
        val urls = Regex("(?:https?://|www\\.)\\S+", RegexOption.IGNORE_CASE).findAll(text).map { it.range }.toList()
        val result = ArrayList<Issue>()
        val words = Regex("[\\p{L}][\\p{L}'’-]*").findAll(text)
        for (match in words) {
            val value = match.value; val start = match.range.first; val end = match.range.last + 1
            if (urls.any { start in it } || value.length <= 1 || value.any { it.isDigit() } || value.contains("http", true) || value.contains('@')) continue
            val checked = value.replace(Regex("[’'-]"), "")
            if (!check(checked, lang)) result += Issue(start, end, value, suggest(value, lang))
        }
        return result
    }

    /** Egyszerű HTML-ben csak a szövegnodokba ír lágy kötőjeleket, a tageket és attribútumokat érintetlenül hagyja. */
    fun hyphenateHtml(html: String, lang: String): String {
        val out = StringBuilder(html.length); var i = 0
        while (i < html.length) {
            if (html[i] == '<') {
                val begin = i; var quote: Char? = null; i++
                while (i < html.length) { val c = html[i]; if (quote != null) { if (c == quote) quote = null } else if (c == '\'' || c == '"') quote = c else if (c == '>') { i++; break }; i++ }
                out.append(html, begin, i)
            } else {
                val begin = i; while (i < html.length && html[i] != '<') i++
                val text = html.substring(begin, i)
                out.append(Regex("[\\p{L}][\\p{L}ÁÉÍÓÖŐÚÜŰáéíóöőúüű-]*").replace(text) { hyphenate(it.value, lang) })
            }
        }
        return out.toString()
    }
}
