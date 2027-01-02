package hu.treeai.android.agent

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import android.provider.AlarmClock
import android.provider.CalendarContract
import androidx.core.content.ContextCompat
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.Cards
import hu.treeai.android.core.WeatherDay
import hu.treeai.android.core.WeatherNow
import hu.treeai.android.core.Notify
import hu.treeai.android.core.SearchHit
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.fileio.FileOpenSupport
import hu.treeai.android.fileio.OpenedFiles
import hu.treeai.android.ocr.Ocr
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.model.KnowledgeFile
import hu.treeai.android.model.Note
import hu.treeai.android.model.ScheduleItem
import hu.treeai.android.model.TaskItem
import hu.treeai.android.ui.UiState
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.*
import okhttp3.Request
import java.net.URLDecoder
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.coroutines.resume

/* ------------------------------ JSON segédek ------------------------------- */

internal fun JsonObject.s(k: String, def: String = ""): String = (this[k] as? JsonPrimitive)?.contentOrNull ?: def
internal fun JsonObject.i(k: String, def: Int = 0): Int = (this[k] as? JsonPrimitive)?.intOrNull ?: def
internal fun JsonObject.d(k: String, def: Double = 0.0): Double = (this[k] as? JsonPrimitive)?.doubleOrNull ?: def

internal fun tStr(desc: String) = buildJsonObject { put("type", "string"); put("description", desc) }
internal fun tInt(desc: String) = buildJsonObject { put("type", "integer"); put("description", desc) }
internal fun tBool(desc: String) = buildJsonObject { put("type", "boolean"); put("description", desc) }
internal fun tNum(desc: String) = buildJsonObject { put("type", "number"); put("description", desc) }
internal fun tArr(desc: String, items: JsonElement = tStr("elem")) =
    buildJsonObject { put("type", "array"); put("description", desc); put("items", items) }

internal fun schema(props: Map<String, JsonElement>, required: List<String> = emptyList()): JsonObject =
    buildJsonObject {
        put("type", "object")
        put("properties", buildJsonObject { for ((k, v) in props) put(k, v) })
        if (required.isNotEmpty()) put("required", JsonArray(required.map { JsonPrimitive(it) }))
    }

/**
 * A telefonon elérhető eszközök. Minden eszköz egy függvényhívás, amely szöveges
 * eredményt ad vissza a modellnek.
 */
object Tools {

    private val UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"

    fun definitions(): List<LlmTool> = listOf(
        LlmTool("open_app", "Megnyit egy telepített appot a telefonon a neve alapján.", schema(mapOf("app" to tStr("Az app neve vagy csomagazonosítója, pl. \"Kamera\", \"Naptár\", \"com.spotify.music\"")), listOf("app"))),
        LlmTool("open_url", "Megnyit egy weboldalt a telefon böngészőjében.", schema(mapOf("url" to tStr("A megnyitandó cím, https:// kezdettel")), listOf("url"))),
        LlmTool("open_panel", "Megnyitja az app egyik paneljét a felhasználónak. Panelek: notes (Jegyzet), paint (Festés), fk (Fájltudás), editor (+ File), browser (Böngésző), knowledge (Tudás), files (Fájlok), tasks (Feladatok), schedule (Ütemezés), automation (Automatizálás), channels (Csatornák), stats (Statisztika), remote (Távoli elérés), settings (Beállítások), agents (Ügynökök), shop (Bevásárlás és kosár), shopProfile (fizetési és szállítási adatok titkos űrlapja), watchers (Mappafigyelők), pages (Weboldalak), games (Játékok), treed (TreeD), docs (TreeDocs), slides (TreeSlides), apps (TreeApps), team (Csapat).", schema(mapOf("panel" to tStr("A panel azonosítója")), listOf("panel"))),
        LlmTool("web_search", "Internetes keresés (DuckDuckGo). Használd friss hírekhez, tényekhez, árakhoz, amihez a tudásod nem elég.", schema(mapOf("query" to tStr("Keresőkifejezés")), listOf("query"))),
        LlmTool("fetch_url", "Letölt egy weboldalt és a szövegét adja vissza (olvasáshoz, összefoglaláshoz).", schema(mapOf("url" to tStr("A weboldal címe")), listOf("url"))),
        LlmTool("get_location", "Lekéri a telefon pontos helyét (város, koordináták). A felhasználó engedélye szükséges hozzá.", schema(emptyMap())),
        LlmTool("get_weather", "Időjárás a telefon aktuális helyén (mostani adatok + 3 napos előrejelzés).", schema(emptyMap())),
        LlmTool("add_calendar_event", "Naptáreseményt készít elő a naptár appban (a felhasználó menti el).", schema(mapOf(
            "title" to tStr("Az esemény címe"),
            "start" to tStr("Kezdés: \"YYYY-MM-DD HH:MM\" vagy \"HH:MM\" (ma)"),
            "minutes" to tInt("Hossz percben (alapértelmezés 60)"),
            "location" to tStr("Helyszín"),
            "description" to tStr("Leírás")
        ), listOf("title", "start"))),
        LlmTool("list_calendar_events", "Kilistázza a következő napok naptáreseményeit.", schema(mapOf("days" to tInt("Hány napra előre (alapértelmezés 7)")))),
        LlmTool("send_email", "E-mail piszkozatot nyit meg a levelező appban.", schema(mapOf("to" to tStr("Címzett"), "subject" to tStr("Tárgy"), "body" to tStr("Szöveg")), listOf("to", "subject"))),
        LlmTool("call", "Telefonhívást indít (ha van hívási engedély), különben a tárcsázót nyitja meg.", schema(mapOf("number" to tStr("Telefonszám")), listOf("number"))),
        LlmTool("set_alarm", "Ébresztőórát állít be.", schema(mapOf("hour" to tInt("Óra (0–23)"), "minute" to tInt("Perc (0–59)"), "label" to tStr("Megjegyzés")), listOf("hour", "minute"))),
        LlmTool("notify", "Értesítést küld a telefonra.", schema(mapOf("title" to tStr("Cím"), "body" to tStr("Szöveg")), listOf("title", "body"))),
        LlmTool("speak", "Felolvassa a szöveget hangosan (szövegfelolvasás).", schema(mapOf("text" to tStr("A felolvasandó szöveg")), listOf("text"))),
        LlmTool("share_text", "Megoszt egy szöveget a telefon megosztó felületével.", schema(mapOf("text" to tStr("A megosztandó szöveg")), listOf("text"))),
        LlmTool("take_note", "Új jegyzetet ment a Jegyzetek közé.", schema(mapOf("title" to tStr("Cím"), "body" to tStr("Tartalom (Markdown)")), listOf("title"))),
        LlmTool("search_notes", "Keresés a jegyzetekben.", schema(mapOf("query" to tStr("Keresett szó")), listOf("query"))),
        LlmTool("list_files", "Kilistázza az ügynök munkaterületének fájljait.", schema(emptyMap())),
        LlmTool("read_file", "Beolvas egy szövegfájlt a munkaterületről.", schema(mapOf("path" to tStr("Fájlnév vagy útvonal, pl. \"jegyzet.md\"")), listOf("path"))),
        LlmTool("write_file", "Fájlt ír vagy módosít a munkaterületen (szöveg, Markdown, kód, JSON, CSV, HTML).", schema(mapOf("path" to tStr("Fájlnév vagy útvonal"), "content" to tStr("A fájl teljes tartalma")), listOf("path", "content"))),
        LlmTool("opened_file", "A felhasználó által a TreeAI-val megnyitott fájl(ok) kontextusa: név, típus, méret, állapot. Ha a felhasználó megnyitott egy fájlt és a chatben kéri a módosítását, ez az aktív fájl.", schema(emptyMap())),
        LlmTool("read_opened_file", "Beolvassa a megnyitott fájl tartalmát formátum szerint: szöveg/kód/SVG, docx/odt/rtf/doc, xlsx/csv/tsv, pptx, tömörített csomag (zip, rar, 7z) tartalma; PDF és kép esetén szövegfelismerés (OCR).", schema(emptyMap())),
        LlmTool("write_opened_file", "A megnyitott fájl teljes tartalmának lecserélése az új szöveggel. Szöveg/kód/SVG, docx/odt/rtf, csv/tsv, valamint xlsx (első lap, tabulátorral tagolt sorok) esetén működik; mentéskor az eredeti fájlba is visszaírja.", schema(mapOf("content" to tStr("A teljes új tartalom")), listOf("content"))),
        LlmTool("remember", "Megjegyez valamit a felhasználóról a memóriába, hogy később is tudd.", schema(mapOf("text" to tStr("A megjegyzendő tény"), "scope" to tStr("\"global\" = minden ügynöknek, \"agent\" = csak ennek az ügynöknek (alapértelmezés: agent)")), listOf("text"))),
        LlmTool("run_background_task", "Háttérfeladatot indít egy TreeByte ügynöknek, ami a felhasználó más tevékenysége közben is fut, és értesítést küld, amikor kész.", schema(mapOf("agent" to tStr("Az ügynök neve vagy azonosítója (pl. \"Byte\")"), "prompt" to tStr("A feladat leírása")), listOf("prompt"))),
        LlmTool("add_schedule", "Ismétlődő ütemezett vagy figyelő feladatot hoz létre (pl. minden reggel 8-kor). Feltétel is adható: \"always\" (mindig), \"changed\" (csak ha az eredmény változott), \"contains\" / \"not_contains\" (ha az eredmény tartalmazza / nem tartalmazza a megadott szöveget).", schema(mapOf("title" to tStr("A feladat neve"), "prompt" to tStr("Mit tegyen az ügynök"), "hour" to tInt("Óra (0–23)"), "minute" to tInt("Perc (0–59)"), "days" to tArr("Napok: 1 = hétfő … 7 = vasárnap; üresen minden nap", tInt("nap")), "condition" to tStr("\"always\", \"changed\", \"contains\" vagy \"not_contains\" (alapértelmezés: always)"), "condition_text" to tStr("A keresett vagy kizárt szöveg a contains / not_contains feltételhez")), listOf("title", "prompt", "hour"))),
        LlmTool("create_knowledge", "Szöveget ment a Fájltudás közé (későbbi kérdésekhez referencia).", schema(mapOf("name" to tStr("Dokumentum neve"), "text" to tStr("A dokumentum tartalma")), listOf("name", "text")))
    ) + ExtraTools.definitions() + ArchiveTools.definitions() + AliasTools.definitions() + AppsTools.definitions() + TeamTools.definitions() + ToolsPhone.definitions() + ScreenTools.definitions() + JobTools.definitions() + MoreTools.definitions() + StudioTools.definitions() + StudioTools2.definitions() + StudioTools3.definitions()

    /* ------------------------------ végrehajtás ------------------------------ */

    /** Egy eszközhívás teljes eredménye: a szöveg, amit a modell lát, és amit a felület kártyaként/undóként használ. */
    suspend fun runTool(name: String, args: JsonObject, agentId: String, conversationId: String = ""): ToolOutcome {
        val tc = ToolCtx(conversationId)
        val text = execute(name, args, agentId, tc)
        // Makró-felvétel: a sikeres eszközhívások lépésként rögzülnek (1.0.16).
        if (!text.startsWith("Ismeretlen eszköz") && !text.startsWith("Hiba a(z)") && !text.startsWith("Engedély szükséges")) MacroRecorder.record(name, args)
        return ToolOutcome(text, tc.undoId, tc.card, tc.attachment)
    }

    suspend fun execute(name: String, args: JsonObject, agentId: String, tc: ToolCtx = ToolCtx("")): String {
        val ctx = AppHost.ctx()
        return try {
            when (name) {
                "open_app" -> openApp(args.s("app"))
                "open_url" -> {
                    val u = args.s("url").let { if (it.startsWith("http")) it else "https://$it" }
                    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    "Megnyitva a böngészőben: $u"
                }
                "open_panel" -> {
                    val p = args.s("panel")
                    AppHost.openPanel?.invoke(p) ?: return "A felület most nem érhető el, a panel nem nyílt meg."
                    "A(z) $p panel megnyílt."
                }
                "web_search" -> webSearch(args.s("query"), tc)
                "fetch_url" -> fetchUrl(args.s("url"))
                "get_location" -> {
                    val loc = locate() ?: return "Nem sikerült helyet lekérni (nincs helyengedély vagy kikapcsolt helymeghatározás)."
                    val city = geocode(loc)
                    val place = if (city.isNotBlank()) "$city, " else ""
                    "Hely: ${place}${String.format(Locale.US, "%.5f", loc.latitude)}, ${String.format(Locale.US, "%.5f", loc.longitude)} (pontosság kb. ${loc.accuracy.toInt()} m)"
                }
                "get_weather" -> weather(tc)
                "add_calendar_event" -> addCalendarEvent(args)
                "list_calendar_events" -> listCalendarEvents(args.i("days", 7).coerceIn(1, 60))
                "send_email" -> {
                    val i = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:${Uri.encode(args.s("to"))}")).apply {
                        putExtra(Intent.EXTRA_SUBJECT, args.s("subject"))
                        putExtra(Intent.EXTRA_TEXT, args.s("body"))
                    }
                    ctx.startActivity(Intent.createChooser(i, "E-mail küldése").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    "Megnyílt a levelező a piszkozattal."
                }
                "call" -> {
                    val num = args.s("number")
                    val callOk = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
                    val action = if (callOk) Intent.ACTION_CALL else Intent.ACTION_DIAL
                    ctx.startActivity(Intent(action, Uri.parse("tel:${Uri.encode(num)}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    if (callOk) "Hívás indítva: $num" else "Megnyílt a tárcsázó a számmal: $num (hívási engedély nélkül csak felajánlja a hívást)."
                }
                "set_alarm" -> {
                    val i = Intent(AlarmClock.ACTION_SET_ALARM).apply {
                        putExtra(AlarmClock.EXTRA_HOUR, args.i("hour", 7))
                        putExtra(AlarmClock.EXTRA_MINUTES, args.i("minute", 0))
                        putExtra(AlarmClock.EXTRA_MESSAGE, args.s("label"))
                        putExtra(AlarmClock.EXTRA_SKIP_UI, false)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    ctx.startActivity(i)
                    "Ébresztő beállítva: ${args.i("hour", 7).toString().padStart(2, '0')}:${args.i("minute", 0).toString().padStart(2, '0')}"
                }
                "notify" -> {
                    Notify.post(ctx, args.s("title", "TreeAI"), args.s("body"))
                    "Értesítés elküldve."
                }
                "speak" -> {
                    val fn = AppHost.speak
                    if (fn == null) "A felolvasás most nem érhető el." else { fn(args.s("text")); "Felolvasom." }
                }
                "share_text" -> {
                    val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, args.s("text"))
                    ctx.startActivity(Intent.createChooser(i, "Megosztás").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    "Megnyílt a megosztó felület."
                }
                "take_note" -> {
                    val now = System.currentTimeMillis()
                    val n = Note(id = newId("n"), title = args.s("title", "Jegyzet"), body = args.s("body"), createdAt = now, updatedAt = now, rev = 1, dirty = Db.settings.value.syncEnabled)
                    Db.saveNote(n)
                    "Jegyzet elmentve: \"${n.title}\" (${n.id})."
                }
                "search_notes" -> {
                    val q = args.s("query").lowercase()
                    val hits = Db.notes.filter { !it.deleted && (it.title.lowercase().contains(q) || it.body.lowercase().contains(q)) }.take(6)
                    if (hits.isEmpty()) "Nincs találat a jegyzetek között: $q"
                    else hits.joinToString("\n") { "- ${it.title} (${it.id}): ${it.body.replace(Regex("\\s+"), " ").take(160)}" }
                }
                "list_files" -> {
                    val fs = Db.listWorkspace(agentId)
                    if (fs.isEmpty()) "A munkaterület üres." else fs.joinToString("\n") { "- ${it.rel} (${it.size} B, ${it.kind})" }
                }
                "read_file" -> {
                    val f = Db.resolveInWorkspace(agentId, args.s("path")) ?: return "Érvénytelen útvonal."
                    if (!f.exists()) return "Nincs ilyen fájl: ${args.s("path")}"
                    val ext = f.extension.lowercase()
                    if (ext == "pdf") {
                        val r = hu.treeai.android.ocr.Ocr.recognizeFile(f)
                        return if (r.text.isNotBlank()) "A PDF szövege (${r.pages} oldal, szükség esetén OCR-rel kiolvasva):\n" + r.text.take(24000)
                        else (r.error.ifBlank { "A PDF-ből nem sikerült szöveget kiolvasni." })
                    }
                    if (ext == "docx") {
                        if (f.length() > 30_000_000) return "A fájl túl nagy (${f.length()} bájt)."
                        val t = hu.treeai.android.docparse.DocParse.extractDocx(f.readBytes())
                        return if (t.isBlank()) "A Word-dokumentum nem tartalmaz kiolvasható szöveget." else t.take(24000)
                    }
                    if (f.length() > 4_000_000) return "A fájl túl nagy (${f.length()} bájt)."
                    if (Db.fileKind(f.name) == "image") return "Képfájl: ${f.name}, ${f.length()} bájt. A benne lévő szöveget az ocr_file eszközzel olvashatod ki."
                    f.readText().take(24000)
                }
                "write_file" -> {
                    val f = Db.resolveInWorkspace(agentId, args.s("path")) ?: return "Érvénytelen útvonal."
                    f.parentFile?.mkdirs()
                    if (f.exists() && f.length() <= 3_000_000) {
                        tc.undoId = hu.treeai.android.undo.UndoActions.recordFile(f, "write_file", agentId, tc.conversationId, f.name)
                    }
                    f.writeText(args.s("content"))
                    "Elmentve: ${f.name} (${f.length()} bájt)." + if (tc.undoId.isNotBlank()) " A módosítás visszavonható (undo_last)." else ""
                }
                "opened_file" -> {
                    OpenedFiles.ensureLoaded()
                    val doc = OpenedFiles.active()
                    if (doc == null) "Nincs megnyitott fájl. A felhasználó a Fájlok panel „Fájl megnyitása a TreeAI-val” gombjával tud fájlt megnyitni."
                    else {
                        val all = OpenedFiles.docs.joinToString("; ") { it.name }
                        "Aktív megnyitott fájl: ${doc.name} (${FileOpenSupport.kindLabel(doc.k)}, ${doc.ext.uppercase()}, ${FileOpenSupport.humanSize(doc.size)})" +
                            (if (OpenedFiles.isDirty(doc)) ", mentetlen változás" else "") +
                            (if (FileOpenSupport.canWriteText(doc.name) || doc.ext == "xlsx") ", írható (write_opened_file)" else ", csak olvasható") +
                            ". Az összes megnyitott fájl: $all."
                    }
                }
                "read_opened_file" -> {
                    OpenedFiles.ensureLoaded()
                    val doc = OpenedFiles.active()
                    if (doc == null) "Nincs megnyitott fájl."
                    else {
                        val f = OpenedFiles.workFile(doc)
                        val k = doc.k
                        val text = when (k) {
                            FileOpenSupport.Kind.PDF, FileOpenSupport.Kind.IMAGE -> {
                                val r = Ocr.recognizeFile(f)
                                if (r.text.isBlank()) "A(z) ${doc.name} fájlból nem sikerült szöveget kinyerni (${r.error.ifBlank { "nincs felismerhető szöveg" }})." else r.text
                            }
                            FileOpenSupport.Kind.AUDIO, FileOpenSupport.Kind.VIDEO ->
                                "A(z) ${doc.name} hang/videó fájl (${FileOpenSupport.humanSize(doc.size)}). A telefonon a lejátszás támogatott; a hang átirata a laptopos TreeAI-val (media_transcribe) készíthető."
                            else -> runCatching { FileOpenSupport.extractText(f, doc.name) }.getOrElse { "Hiba: ${it.message}" }
                        }
                        val body = text.trim().ifBlank { "(a fájl nem tartalmaz kiolvasható szöveget)" }
                        "A(z) ${doc.name} tartalma (${FileOpenSupport.kindLabel(k)}):\n" + body.take(12000)
                    }
                }
                "write_opened_file" -> {
                    OpenedFiles.ensureLoaded()
                    val doc = OpenedFiles.active()
                    val content = args.s("content")
                    if (doc == null) "Nincs megnyitott fájl."
                    else if (FileOpenSupport.canWriteText(doc.name)) {
                        runCatching { hu.treeai.android.undo.UndoActions.recordFile(OpenedFiles.workFile(doc), "write_opened_file", agentId, tc.conversationId, doc.name) }
                        val msg = OpenedFiles.saveText(doc, content)
                        "$msg (${content.length} karakter)."
                    } else if (doc.ext == "xlsx") {
                        val msg = runCatching { OpenedFiles.writeXlsxText(doc, content) }.getOrElse { "A táblázat írása nem sikerült: ${it.message}" }
                        "$msg Az xlsx első munkalapja a tabulátorral tagolt sorokkal lett felülírva."
                    } else "A(z) ${doc.name} (${FileOpenSupport.kindLabel(doc.k)}) nem írható szövegként. A megnyitott fájl tartalmát a read_opened_file adja vissza; a szerkesztéshez a felhasználó mentsen szöveges formátumba (pl. .txt, .csv, .docx)."
                }
                "remember" -> {
                    val scope = args.s("scope", "agent")
                    Db.addMemory(args.s("text"), if (scope == "global") "" else agentId)
                    "Megjegyezve."
                }
                "run_background_task" -> {
                    val want = args.s("agent", "Byte")
                    val ag = Db.agents.firstOrNull { it.name.equals(want, true) || it.id == want } ?: Db.byte()
                    val t = TaskItem(id = newId("t"), agentId = ag.id, prompt = args.s("prompt"), title = hu.treeai.android.core.autoTitle(args.s("prompt")), createdAt = System.currentTimeMillis())
                    Db.saveTask(t)
                    TaskRunner.enqueue(t.id)
                    "A háttérfeladat elindult ${ag.name} ügynöknek (${t.id}). Ha kész, értesítést küldök."
                }
                "add_schedule" -> {
                    val days = (args["days"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.intOrNull }?.takeIf { it.isNotEmpty() } ?: listOf(1, 2, 3, 4, 5, 6, 7)
                    val cond = hu.treeai.android.schedule.ScheduleCondition.normalize(args.s("condition", "always"), args.s("condition_text"))
                    val condText = if (cond == "contains" || cond == "not_contains") args.s("condition_text").trim() else ""
                    val s = ScheduleItem(
                        id = newId("s"), title = args.s("title"), prompt = args.s("prompt"), agentId = agentId,
                        hour = args.i("hour", 9).coerceIn(0, 23), minute = args.i("minute", 0).coerceIn(0, 59), days = days,
                        condition = cond, conditionText = condText
                    )
                    Db.saveSchedule(s)
                    hu.treeai.android.schedule.Scheduler.reschedule(ctx)
                    "Ütemezve: \"${s.title}\" ${s.hour.toString().padStart(2, '0')}:${s.minute.toString().padStart(2, '0')}" +
                        (if (cond != "always") " – feltétel: ${hu.treeai.android.schedule.ScheduleCondition.describe(s)}" else "") + "."
                }
                "create_knowledge" -> {
                    val k = KnowledgeFile(id = newId("k"), name = args.s("name", "dokumentum.txt"), text = args.s("text"), size = args.s("text").toByteArray().size.toLong(), addedAt = System.currentTimeMillis())
                    Db.saveKnowledge(k)
                    "Bekerült a Fájltudásba: ${k.name}."
                }
                else -> ExtraTools.run(name, args, agentId, tc) ?: ArchiveTools.run(name, args, agentId, tc) ?: AliasTools.run(name, args, agentId, tc) ?: AppsTools.run(name, args, agentId, tc) ?: TeamTools.run(name, args, agentId, tc) ?: ToolsPhone.run(name, args, agentId, tc) ?: ScreenTools.run(name, args, agentId, tc) ?: JobTools.run(name, args, agentId, tc) ?: MoreTools.run(name, args, agentId, tc) ?: StudioTools.run(name, args, agentId, tc) ?: StudioTools2.run(name, args, agentId, tc) ?: StudioTools3.run(name, args, agentId, tc) ?: "Ismeretlen eszköz: $name"
            }
        } catch (e: SecurityException) {
            "Engedély szükséges ehhez: $name (${e.message ?: "megtagadva"})"
        } catch (e: Exception) {
            "Hiba a(z) $name eszköz futtatásakor: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    /* -------------------------------- megvalósítás --------------------------- */

    private fun openApp(query: String): String {
        val ctx = AppHost.ctx()
        val pm = ctx.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(intent, 0)
        val q = query.lowercase().trim()
        if (q.isEmpty()) return "Adj meg egy appnevet."
        val withLabel = apps.map { it to it.loadLabel(pm).toString() }
        val match = withLabel.firstOrNull { it.second.lowercase() == q || it.first.activityInfo.packageName.lowercase() == q }
            ?: withLabel.firstOrNull { it.second.lowercase().contains(q) || it.first.activityInfo.packageName.lowercase().contains(q) }
            ?: return "Nem találtam \"$query\" nevű appot. Elérhető appok: " + withLabel.take(50).joinToString(", ") { it.second }
        val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .setClassName(match.first.activityInfo.packageName, match.first.activityInfo.name)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        ctx.startActivity(i)
        return "Megnyitva: ${match.second}"
    }

    internal fun httpGet(url: String): String {
        val req = Request.Builder().url(url).header("User-Agent", UA).header("Accept-Language", "hu-HU,hu;q=0.9,en;q=0.8").get().build()
        hu.treeai.android.llm.Llm.http.newCall(req).execute().use { r ->
            if (!r.isSuccessful) return ""
            return r.body?.string().orEmpty()
        }
    }

    private fun cleanHtml(html: String): String {
        var s = html.replace(Regex("(?is)<(script|style|noscript|svg)[^>]*>.*?</\\1>"), " ")
        s = s.replace(Regex("(?i)<br\\s*/?>"), "\n").replace(Regex("(?i)</(p|div|li|h[1-6]|tr)>"), "\n")
        s = s.replace(Regex("<[^>]+>"), " ")
        s = s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&hellip;", "…").replace("&mdash;", "—").replace("&ndash;", "–")
        s = s.replace(Regex("&#(\\d+);")) { m -> m.groupValues[1].toIntOrNull()?.let { String(Character.toChars(it)) } ?: "" }
        s = s.replace(Regex("[ \\t\\x0B\\f\\r]+"), " ").replace(Regex(" ?\\n ?"), "\n").replace(Regex("\\n{3,}"), "\n\n")
        return s.trim()
    }

    private fun decodeDdg(href: String): String {
        var h = href
        if (h.startsWith("//")) h = "https:$h"
        val idx = h.indexOf("uddg=")
        if (idx >= 0) {
            val enc = h.substring(idx + 5).substringBefore("&")
            return runCatching { URLDecoder.decode(enc, "UTF-8") }.getOrDefault(h)
        }
        return h
    }

    private fun webSearch(query: String, tc: ToolCtx = ToolCtx("")): String {
        val q = URLEncoder.encode(query, "UTF-8")
        val out = ArrayList<String>()
        val hits = ArrayList<SearchHit>()
        runCatching {
            val html = httpGet("https://html.duckduckgo.com/html/?q=$q")
            val linkRe = Regex("<a[^>]*class=\"result__a\"[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", RegexOption.DOT_MATCHES_ALL)
            val snipRe = Regex("<a[^>]*class=\"result__snippet\"[^>]*>(.*?)</a>", RegexOption.DOT_MATCHES_ALL)
            val links = linkRe.findAll(html).toList()
            val snips = snipRe.findAll(html).map { cleanHtml(it.groupValues[1]).replace("\n", " ") }.toList()
            for ((i, m) in links.withIndex()) {
                if (out.size >= 6) break
                out.add("${out.size + 1}. ${cleanHtml(m.groupValues[2])}\n   ${decodeDdg(m.groupValues[1])}\n   ${snips.getOrElse(i) { "" }}")
                hits.add(SearchHit(title = cleanHtml(m.groupValues[2]), url = decodeDdg(m.groupValues[1]), snippet = snips.getOrElse(i) { "" }, source = "DuckDuckGo"))
            }
        }
        if (out.isEmpty()) runCatching {
            val html = httpGet("https://lite.duckduckgo.com/lite/?q=$q")
            val linkRe = Regex("<a[^>]*href=\"([^\"]+)\"[^>]*class=['\"]result-link['\"][^>]*>(.*?)</a>", RegexOption.DOT_MATCHES_ALL)
            val snipRe = Regex("<td[^>]*class=['\"]result-snippet['\"][^>]*>(.*?)</td>", RegexOption.DOT_MATCHES_ALL)
            val links = linkRe.findAll(html).toList()
            val snips = snipRe.findAll(html).map { cleanHtml(it.groupValues[1]).replace("\n", " ") }.toList()
            for ((i, m) in links.withIndex()) {
                if (out.size >= 6) break
                out.add("${out.size + 1}. ${cleanHtml(m.groupValues[2])}\n   ${decodeDdg(m.groupValues[1])}\n   ${snips.getOrElse(i) { "" }}")
                hits.add(SearchHit(title = cleanHtml(m.groupValues[2]), url = decodeDdg(m.groupValues[1]), snippet = snips.getOrElse(i) { "" }, source = "DuckDuckGo"))
            }
        }
        if (out.isEmpty()) return "A webes keresés most nem adott találatot (\"$query\"). Próbáld másképp megfogalmazni, vagy használd a fetch_url eszközt egy konkrét címmel."
        /* 1.0.18: a találatok kereső-kártyán is megjelennek a chatben (cím, URL, összefoglaló, favicon). */
        runCatching { tc.card = Cards.searchCard(query, hits, provider = "DuckDuckGo") }
        return out.joinToString("\n")
    }

    private fun fetchUrl(url: String): String {
        val u = if (url.startsWith("http")) url else "https://$url"
        val html = httpGet(u)
        if (html.isBlank()) return "Nem sikerült letölteni: $u"
        val title = Regex("(?is)<title[^>]*>(.*?)</title>").find(html)?.groupValues?.get(1)?.let { cleanHtml(it) } ?: ""
        val text = cleanHtml(html)
        return (if (title.isNotEmpty()) "# $title\n" else "") + text.take(9000)
    }

    internal suspend fun locate(): Location? {
        val ctx = AppHost.ctx()
        fun granted() = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!granted()) {
            val ok = AppHost.requestLocationPermission?.invoke() ?: false
            if (!ok) return null
        }
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)
        val last = providers.mapNotNull { p -> runCatching { lm.getLastKnownLocation(p) }.getOrNull() }.maxByOrNull { it.time }
        if (last != null && System.currentTimeMillis() - last.time < 60_000) return last
        val fresh = withTimeoutOrNull(9000) { requestFresh(lm) }
        return fresh ?: last
    }

    @SuppressLint("MissingPermission")
    private suspend fun requestFresh(lm: LocationManager): Location? = suspendCancellableCoroutine { cont ->
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter { p -> runCatching { lm.isProviderEnabled(p) }.getOrDefault(false) }
        if (providers.isEmpty()) { cont.resume(null); return@suspendCancellableCoroutine }
        var done = false
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (!done) { done = true; runCatching { lm.removeUpdates(this) }; if (cont.isActive) cont.resume(location) }
            }
            @Deprecated("Deprecated in Java")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) { }
            override fun onProviderEnabled(provider: String) { }
            override fun onProviderDisabled(provider: String) { }
        }
        try {
            for (p in providers) lm.requestLocationUpdates(p, 1000L, 0f, listener, Looper.getMainLooper())
        } catch (e: Exception) {
            if (!done) { done = true; cont.resume(null) }
        }
        cont.invokeOnCancellation { runCatching { lm.removeUpdates(listener) } }
    }

    private fun geocode(loc: Location): String {
        return runCatching {
            val g = Geocoder(AppHost.ctx(), Locale("hu", "HU"))
            val list: List<Address> = g.getFromLocation(loc.latitude, loc.longitude, 1) ?: emptyList()
            val a = list.firstOrNull() ?: return ""
            listOfNotNull(a.locality ?: a.subAdminArea, a.countryName).joinToString(", ")
        }.getOrDefault("")
    }

    private fun weatherCodeText(c: Int): String = when (c) {
        0 -> "derült"; 1 -> "többnyire derült"; 2 -> "kissé felhős"; 3 -> "borús"
        45, 48 -> "ködös"; 51, 53, 55 -> "szitálás"; 56, 57 -> "fagyos szitálás"
        61 -> "gyenge eső"; 63 -> "eső"; 65 -> "heves eső"; 66, 67 -> "ó nos eső"
        71 -> "gyenge havazás"; 73 -> "havazás"; 75 -> "heves havazás"; 77 -> "hószemek"
        80 -> "gyenge zápor"; 81 -> "zápor"; 82 -> "heves zápor"; 85, 86 -> "hózápor"
        95 -> "zivatar"; 96, 99 -> "jégesős zivatar"; else -> "ismeretlen"
    }

    private suspend fun weather(tc: ToolCtx? = null): String {
        val loc = locate() ?: return "Nem sikerült helyet lekérni az időjáráshoz (nincs helyengedély vagy kikapcsolt helymeghatározás)."
        val city = geocode(loc)
        val url = "https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}" +
            "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation,is_day" +
            "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&timezone=auto&forecast_days=5"
        val raw = httpGet(url)
        if (raw.isBlank()) return "Az időjárás-szolgáltatás most nem elérhető."
        return runCatching {
            val j = Json.parseToJsonElement(raw).jsonObject
            val cur = j["current"]?.jsonObject ?: return "Hiányos időjárás-adat."
            val daily = j["daily"]?.jsonObject
            val sb = StringBuilder()
            sb.append("Időjárás most").append(if (city.isNotBlank()) " ($city)" else "").append(": ")
            sb.append(cur["temperature_2m"]?.jsonPrimitive?.doubleOrNull?.let { String.format(Locale.US, "%.1f °C", it) }).append(", ")
            sb.append("érzésre ").append(cur["apparent_temperature"]?.jsonPrimitive?.doubleOrNull?.let { String.format(Locale.US, "%.1f °C", it) }).append(", ")
            sb.append(weatherCodeText(cur["weather_code"]?.jsonPrimitive?.intOrNull ?: -1)).append(", ")
            sb.append("páratartalom ").append(cur["relative_humidity_2m"]?.jsonPrimitive?.intOrNull).append("%, ")
            sb.append("szél ").append(cur["wind_speed_10m"]?.jsonPrimitive?.doubleOrNull?.let { String.format(Locale.US, "%.0f km/h", it) }).append(".\n")
            val dates = daily?.get("time")?.jsonArray ?: JsonArray(emptyList())
            val codes = daily?.get("weather_code")?.jsonArray ?: JsonArray(emptyList())
            val maxs = daily?.get("temperature_2m_max")?.jsonArray ?: JsonArray(emptyList())
            val mins = daily?.get("temperature_2m_min")?.jsonArray ?: JsonArray(emptyList())
            for (i in dates.indices) {
                val d = dates[i].jsonPrimitive.contentOrNull ?: continue
                val code = codes.getOrNull(i)?.jsonPrimitive?.intOrNull ?: -1
                val mx = maxs.getOrNull(i)?.jsonPrimitive?.doubleOrNull
                val mn = mins.getOrNull(i)?.jsonPrimitive?.doubleOrNull
                sb.append("- ").append(d).append(": ").append(weatherCodeText(code))
                    .append(", ").append(mn?.let { String.format(Locale.US, "%.0f", it) } ?: "?").append("–")
                    .append(mx?.let { String.format(Locale.US, "%.0f", it) } ?: "?").append(" °C\n")
            }
            // Kártya a chathez (1.0.14): ugyanazokból az adatokból, Siri/Gemini stílusú időjárás-kártya.
            runCatching {
                val pops = daily?.get("precipitation_probability_max")?.jsonArray ?: JsonArray(emptyList())
                val sunr = daily?.get("sunrise")?.jsonArray ?: JsonArray(emptyList())
                val suns = daily?.get("sunset")?.jsonArray ?: JsonArray(emptyList())
                val days = dates.indices.mapNotNull { i ->
                    val d = dates[i].jsonPrimitive.contentOrNull ?: return@mapNotNull null
                    val c = codes.getOrNull(i)?.jsonPrimitive?.intOrNull ?: -1
                    WeatherDay(
                        date = d, long = Cards.longDayName(d), desc = Cards.weatherDesc(c), emoji = Cards.weatherEmoji(c, true),
                        min = mins.getOrNull(i)?.jsonPrimitive?.doubleOrNull, max = maxs.getOrNull(i)?.jsonPrimitive?.doubleOrNull,
                        pop = pops.getOrNull(i)?.jsonPrimitive?.intOrNull
                    )
                }
                val codeNow = cur["weather_code"]?.jsonPrimitive?.intOrNull ?: -1
                val isDay = (cur["is_day"]?.jsonPrimitive?.intOrNull ?: 1) == 1
                val now = WeatherNow(
                    temp = cur["temperature_2m"]?.jsonPrimitive?.doubleOrNull ?: 0.0,
                    feels = cur["apparent_temperature"]?.jsonPrimitive?.doubleOrNull,
                    desc = Cards.weatherDesc(codeNow), emoji = Cards.weatherEmoji(codeNow, isDay),
                    humidity = cur["relative_humidity_2m"]?.jsonPrimitive?.intOrNull,
                    wind = cur["wind_speed_10m"]?.jsonPrimitive?.doubleOrNull,
                    precip = cur["precipitation"]?.jsonPrimitive?.doubleOrNull, isDay = isDay
                )
                tc?.card = Cards.weatherCard(
                    place = city, lat = loc.latitude, lon = loc.longitude,
                    updatedAt = cur["time"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                    current = now, todayMin = days.firstOrNull()?.min, todayMax = days.firstOrNull()?.max,
                    pop = days.firstOrNull()?.pop,
                    sunrise = sunr.firstOrNull()?.jsonPrimitive?.contentOrNull.orEmpty(),
                    sunset = suns.firstOrNull()?.jsonPrimitive?.contentOrNull.orEmpty(),
                    daily = days, source = "Open-Meteo", demo = false
                )
            }
            sb.toString().trim()
        }.getOrElse { "Hiba az időjárás feldolgozásakor: ${it.message}" }
    }

    private fun parseStart(s: String): Long? {
        val now = Calendar.getInstance()
        val patterns = listOf("yyyy-MM-dd HH:mm", "yyyy-MM-dd'T'HH:mm", "yyyy.MM.dd HH:mm", "HH:mm", "yyyy-MM-dd")
        for (p in patterns) {
            val res = runCatching {
                val fmt = SimpleDateFormat(p, Locale("hu", "HU")).apply { isLenient = true }
                if (p == "HH:mm") {
                    val d = fmt.parse(s) ?: return@runCatching null
                    val c = Calendar.getInstance().apply { time = d; set(Calendar.YEAR, now.get(Calendar.YEAR)); set(Calendar.DAY_OF_YEAR, now.get(Calendar.DAY_OF_YEAR)) }
                    c.timeInMillis
                } else fmt.parse(s)?.time
            }.getOrNull()
            if (res != null) return res
        }
        return s.toLongOrNull()
    }

    private fun addCalendarEvent(args: JsonObject): String {
        val ctx = AppHost.ctx()
        val start = parseStart(args.s("start")) ?: return "Nem értem a kezdés idejét: \"${args.s("start")}\". Használj \"YYYY-MM-DD HH:MM\" formátumot."
        val mins = args.i("minutes", 60).coerceIn(5, 24 * 60)
        val end = start + mins * 60_000L
        val i = Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI).apply {
            putExtra(CalendarContract.Events.TITLE, args.s("title"))
            putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start)
            putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end)
            putExtra(CalendarContract.Events.EVENT_LOCATION, args.s("location"))
            putExtra(CalendarContract.Events.DESCRIPTION, args.s("description"))
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(i)
        val fmt = SimpleDateFormat("yyyy. MM. dd. HH:mm", Locale("hu", "HU"))
        return "Megnyílt a naptár az eseménnyel: \"${args.s("title")}\", ${fmt.format(Date(start))} – ${fmt.format(Date(end))}. A felhasználónak csak mentenie kell."
    }

    @SuppressLint("Range")
    private fun listCalendarEvents(days: Int): String {
        val ctx = AppHost.ctx()
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) {
            return "Nincs naptár-olvasási engedély. A felhasználó a Beállítások → Engedélyek menüpontban adhatja meg."
        }
        val now = System.currentTimeMillis()
        val end = now + days * 86_400_000L
        val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().appendPath(now.toString()).appendPath(end.toString()).build()
        val out = ArrayList<String>()
        val fmt = SimpleDateFormat("MM. dd. HH:mm", Locale("hu", "HU"))
        val cursor = ctx.contentResolver.query(uri, arrayOf(CalendarContract.Instances.BEGIN, CalendarContract.Instances.END, CalendarContract.Instances.TITLE, CalendarContract.Instances.EVENT_LOCATION), null, null, CalendarContract.Instances.BEGIN + " ASC")
        cursor?.use {
            while (it.moveToNext() && out.size < 25) {
                val b = it.getLong(0)
                val t = it.getString(2) ?: "(cím nélkül)"
                val loc = it.getString(3) ?: ""
                out.add("- ${fmt.format(Date(b))} – $t" + if (loc.isNotBlank()) " ($loc)" else "")
            }
        }
        if (out.isEmpty()) return "Nincs esemény a következő $days napban."
        return out.joinToString("\n")
    }
}
