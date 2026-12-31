package hu.treeai.android.agent

import android.util.Base64
import hu.treeai.android.core.AppHost
import hu.treeai.android.core.Cards
import hu.treeai.android.core.ChartSpec
import hu.treeai.android.core.autoTitle
import hu.treeai.android.core.fmtRelative
import hu.treeai.android.core.newId
import hu.treeai.android.data.Db
import hu.treeai.android.docparse.DocParse
import hu.treeai.android.llm.Llm
import hu.treeai.android.llm.LlmMessage
import hu.treeai.android.llm.LlmTool
import hu.treeai.android.llm.Providers
import hu.treeai.android.llm.ImageTarget
import hu.treeai.android.remote.RemoteClient
import hu.treeai.android.model.Attachment
import hu.treeai.android.model.BasketItem
import hu.treeai.android.model.Conversation
import hu.treeai.android.model.KnowledgeFile
import hu.treeai.android.model.MemoryItem
import hu.treeai.android.model.TaskItem
import hu.treeai.android.ocr.Ocr
import hu.treeai.android.imageedit.ImageEdit
import hu.treeai.android.shop.ProductHit
import hu.treeai.android.shop.Shop
import hu.treeai.android.shop.ShopProfile
import hu.treeai.android.undo.UndoActions
import hu.treeai.android.watch.WatchScan
import hu.treeai.android.watch.Watchers
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/** Egy eszközhívás melléktermékei: visszavonási azonosító, kártya a chathez, kép-melléklet. */
class ToolCtx(val conversationId: String) {
    var undoId: String = ""
    var card: String = ""
    var attachment: Attachment? = null
}

data class ToolOutcome(
    val text: String,
    val undoId: String = "",
    val card: String = "",
    val attachment: Attachment? = null
)

/**
 * A telefonos app bővített eszközei (1.0.1): több áruházas bevásárlás és kosár, OCR, fájl- és
 * jegyzet-műveletek visszavonással, jegyzetek/fájltudás/memória/feladatok/makrók kezelése,
 * mappafigyelők, árfolyamok, útvonaltervezés és kép generálása.
 */
object ExtraTools {
    private val remoteSessions = ConcurrentHashMap<String, String>()

    fun definitions(): List<LlmTool> = listOf(
        LlmTool("shop_search", "Termékkeresés több áruházban egyszerre (Tesco, Auchan, Spar, Interspar, Penny, Lidl, Aldi, Rossmann, DM, MediaMarkt, Alza, eMAG, IKEA). Áruháznként adja vissza a találatokat árral és termékcímmel.", schema(mapOf(
            "query" to tStr("Keresett termék, pl. \"2%-os tej 1 l\""),
            "stores" to tStr("Mely áruházakban keressen: \"mind\" (alapértelmezés), vagy áruháznevek/azonosítók vesszővel, pl. \"tesco, auchan, rossmann\""),
            "limit" to tInt("Hány találatot adjon áruházként (1–6, alapértelmezés 3)")
        ), listOf("query"))),
        LlmTool("shop_product", "Beolvas egy termékoldalt (bármely áruházból) és kiolvassa a termék nevét, márkáját, árát, készletét. Áruház-semleges: JSON-LD, Open Graph, microdata és gyakori ár-minták alapján dolgozik.", schema(mapOf("url" to tStr("A termékoldal címe, https:// kezdettel")), listOf("url"))),
        LlmTool("basket_add", "Terméket tesz a beszélgetés bevásárlókosarába. Ha megadsz termékadatokat, azokat használja, különben letölti és kiolvassa a termékoldalt. Több áruház termékei egy közös kosárba kerülnek, áruházanként csoportosítva.", schema(mapOf(
            "url" to tStr("A termékoldal címe"),
            "qty" to tInt("Mennyiség (alapértelmezés 1)"),
            "name" to tStr("Termék neve (ha már ismert, nem kell újra letölteni az oldalt)"),
            "brand" to tStr("Márka"),
            "price" to tNum("Ár, ha már ismert (pl. a shop_search eredményéből)"),
            "currency" to tStr("Pénznem: HUF, EUR, USD")
        ), listOf("url"))),
        LlmTool("basket_update", "Megváltoztatja egy kosárban lévő tétel mennyiségét (0 = törlés). A tételt sorszáma, termékazonosítója vagy nevének részlete alapján lehet megadni.", schema(mapOf("item" to tStr("A tétel sorszáma (1, 2, …), azonosítója vagy nevének részlete"), "qty" to tInt("Az új mennyiség (0 = törlés)")), listOf("item", "qty"))),
        LlmTool("basket_remove", "Töröl egy tételt a bevásárlókosárból (sorszám, azonosító vagy név alapján).", schema(mapOf("item" to tStr("A tétel sorszáma, azonosítója vagy nevének részlete")), listOf("item"))),
        LlmTool("basket_show", "Megjeleníti az összesítő kosárkártyát a chatben: áruházanként a tételek (termék, márka, ár, mennyiség), kiszállítás és végösszeg.", schema(emptyMap())),
        LlmTool("basket_clear", "Kiüríti a beszélgetés bevásárlókosarát.", schema(emptyMap())),
        LlmTool("shop_profile", "Megnézi, hogy a fizetési és szállítási adatok meg vannak-e adva (maszkolva, titok nélkül).", schema(emptyMap())),
        LlmTool("shop_setup", "Megnyitja a titkos űrlapot, ahol a felhasználó egyszer megadja a bankkártya- és szállítási adatait. A te számodra ezek az adatok nem láthatók.", schema(emptyMap())),
        LlmTool("basket_checkout", "Bevásárlás befejezése: áruházanként megnyitja a kosár oldalát, és a titkos adatokkal kitölthetővé teszi az űrlapokat. SOHA nem fizet és nem küld el rendelést – mindig a felhasználó hagyja jóvá a fizetést.", schema(mapOf("store" to tStr("Melyik áruház kosarát nyissa meg (név vagy azonosító); üresen mindegyik")))),
        LlmTool("ocr_file", "Szöveget olvas ki egy szkennelt PDF-ből vagy képből (OCR, beépített offline motor). A munkaterület fájljaira működik.", schema(mapOf("path" to tStr("A fájl neve vagy útvonala a munkaterületen"), "save" to tBool("true = a kiolvasott szöveget .txt-ként is mentse a munkaterületre")), listOf("path"))),
        LlmTool("delete_file", "Töröl egy fájlt a munkaterületről (visszavonható az undo_last eszközzel).", schema(mapOf("path" to tStr("A törlendő fájl neve vagy útvonala")), listOf("path"))),
        LlmTool("search_files", "Keresés a munkaterület fájljainak nevében és tartalmában.", schema(mapOf("query" to tStr("Keresett szó")), listOf("query"))),
        LlmTool("note_read", "Beolvassa egy jegyzet teljes tartalmát.", schema(mapOf("id" to tStr("A jegyzet azonosítója vagy címe")), listOf("id"))),
        LlmTool("note_update", "Módosít egy jegyzetet (a korábbi állapot visszavonható).", schema(mapOf("id" to tStr("A jegyzet azonosítója vagy címe"), "title" to tStr("Új cím (ha változik)"), "body" to tStr("Az új teljes tartalom (ha változik)")), listOf("id"))),
        LlmTool("fk_list", "Kilistázza a Fájltudás dokumentumait.", schema(emptyMap())),
        LlmTool("fk_read", "Beolvassa egy Fájltudás dokumentum tartalmát.", schema(mapOf("ref" to tStr("A dokumentum azonosítója vagy nevének részlete")), listOf("ref"))),
        LlmTool("fk_write", "Új dokumentumot tesz a Fájltudásba, vagy felülír egy meglévőt (a korábbi állapot visszavonható).", schema(mapOf("id" to tStr("A módosítandó dokumentum azonosítója vagy neve (üresen új dokumentum jön létre)"), "name" to tStr("Dokumentum neve"), "text" to tStr("A dokumentum teljes tartalma")), listOf("name", "text"))),
        LlmTool("memory_list", "Kilistázza, mit jegyeztél meg a felhasználóról és a munkáról (memória).", schema(emptyMap())),
        LlmTool("memory_remove", "Töröl egy bejegyzést a memóriából (azonosító vagy szövegrészlet alapján).", schema(mapOf("ref" to tStr("Az azonosító vagy a bejegyzés egy részlete")), listOf("ref"))),
        LlmTool("task_list", "Kilistázza a háttérfeladatokat az állapotukkal.", schema(emptyMap())),
        LlmTool("task_status", "Egy háttérfeladat részletes állapota és eredménye.", schema(mapOf("id" to tStr("A feladat azonosítója")), listOf("id"))),
        LlmTool("task_cancel", "Megszakít egy futó vagy sorban álló háttérfeladatot.", schema(mapOf("id" to tStr("A feladat azonosítója")), listOf("id"))),
        LlmTool("macro_list", "Kilistázza a mentett makrókat (felvett műveletsorokat).", schema(emptyMap())),
        LlmTool("macro_run", "Elindít egy mentett makrót háttérfeladatként (a lépések sorrendjében végrehajtja).", schema(mapOf("ref" to tStr("A makró neve vagy azonosítója")), listOf("ref"))),
        LlmTool("undo_last", "Visszavonja az utolsó visszavonható fájl-, jegyzet- vagy fájltudás-módosítást (opcionálisan egy adott azonosítót).", schema(mapOf("id" to tStr("A visszavonandó művelet azonosítója (üresen az utolsó)")))),
        LlmTool("undo_list", "Kilistázza a visszavonható műveleteket.", schema(emptyMap())),
        LlmTool("watch_add", "Új mappafigyelő beállításának megnyitása: a felhasználó kiválaszt egy mappát, az ügynök pedig az új fájlokat magától feldolgozza.", schema(mapOf("instruction" to tStr("Mit tegyen az ügynök egy új fájllal, pl. Foglald össze a számlát")))),
        LlmTool("watch_list", "Kilistázza a mappafigyelőket az állapotukkal.", schema(emptyMap())),
        LlmTool("watch_remove", "Töröl egy mappafigyelőt.", schema(mapOf("ref" to tStr("A figyelő azonosítója vagy mappaneve")), listOf("ref"))),
        LlmTool("watch_toggle", "Be- vagy kikapcsol egy mappafigyelőt.", schema(mapOf("ref" to tStr("A figyelő azonosítója vagy mappaneve"), "enabled" to tBool("true = bekapcsolva, false = kikapcsolva; üresen átvált")), listOf("ref"))),
        LlmTool("watch_scan", "Azonnal ellenőrzi a figyelt mappákat (vagy egyet), és elindítja az új fájlok feldolgozását.", schema(mapOf("ref" to tStr("Egy figyelő azonosítója vagy mappaneve; üresen mindegyik")))),
        LlmTool("fx_rates", "Devizaárfolyamok lekérése (Európai Központi Bank, ingyenes, kulcs nélkül) táblázattal és árfolyam-diagram kártyával a chatben.", schema(mapOf(
            "base" to tStr("Alapdeviza, pl. HUF, EUR, USD (alapértelmezés HUF)"),
            "symbols" to tStr("Mely devizák érdekelnek, vesszővel (pl. \"EUR, USD, GBP\"), legfeljebb 6"),
            "days" to tInt("Hány napos árfolyam-idősort mutasson a diagram (1–365, alapértelmezés 30)")
        ))),
        LlmTool("make_chart", "Diagram-kártyát készít a chatbe (vonal, oszlop vagy kör) bármilyen adatból: árfolyam, statisztika, összehasonlítás, részesedés, előrejelzés. A kártya a chatben jelenik meg, a szöveges válaszban röviden foglald össze, mit mutat.", schema(mapOf(
            "type" to tStr("Diagram típusa: line (vonal), bar (oszlop) vagy pie (kör)"),
            "title" to tStr("A diagram címe"),
            "subtitle" to tStr("Alcím (opcionális): időszak, forrás, magyarázat"),
            "labels" to tArr("Címkék: kategóriák vagy időpontok sorrendben, legfeljebb 60"),
            "series" to tArr("Adatsorok: name és values mezővel, pl. 2026 : [1, 2, 3] – a values hossza egyezzen a labels hosszával", schema(mapOf("name" to tStr("Adatsor neve"), "values" to tArr("Számértékek sorrendben", tNum("érték"))))),
            "unit" to tStr("Mértékegység (opcionális), pl. Ft, %, 1 HUF ="),
            "source" to tStr("Forrás (opcionális), pl. KSH, ECB")
        ), listOf("type", "title", "labels", "series"))),
        LlmTool("route_plan", "Útvonaltervezést nyit a Google Térképen (gyalog, autóval, kerékpárral vagy tömegközlekedéssel), a telefon helyéről vagy egy megadott kiindulópontról.", schema(mapOf(
            "destination" to tStr("Cél, pl. \"Budapest, Nyugati tér 1.\""),
            "origin" to tStr("Kiindulópont (üresen a telefon helye)"),
            "mode" to tStr("driving (autó, alapértelmezés), walking, bicycling, transit")
        ), listOf("destination"))),
        LlmTool("image_edit", "Meglévő kép szerkesztése a telefonon (AI képszerkesztő): átméretezés, kivágás, forgatás, tükrözés, szürkeárnyalat, invertálás, fényerő, kontraszt, valamint rajzolás a képre (téglalap, ellipszis, vonal, szöveg). Mentés az eredetibe (PNG/JPEG), más formátumnál (webp, gif, bmp, heic) PNG készül, vagy új fájlba az out_path szerint. A szerkesztett kép a chatben is megjelenik.", schema(mapOf(
            "path" to tStr("A szerkesztendő kép a munkaterületen (pl. \"foto.jpg\")"),
            "ops" to tArr("A műveletek sorrendben. Minden elem egy objektum, pl. {\"op\":\"resize\",\"width\":800}, {\"op\":\"crop\",\"x\":0,\"y\":0,\"width\":400,\"height\":300}, {\"op\":\"rotate\",\"degrees\":90}, {\"op\":\"flip\",\"axis\":\"h\"}, {\"op\":\"grayscale\"}, {\"op\":\"invert\"}, {\"op\":\"brightness\",\"value\":30}, {\"op\":\"contrast\",\"value\":1.3}, {\"op\":\"draw_rect\",\"x\":10,\"y\":10,\"width\":100,\"height\":50,\"color\":\"#ff0000\",\"fill\":true,\"opacity\":1}, {\"op\":\"draw_ellipse\",\"x\":20,\"y\":20,\"width\":60,\"height\":40,\"color\":\"#00ff00\",\"thickness\":3}, {\"op\":\"draw_line\",\"x1\":0,\"y1\":0,\"x2\":200,\"y2\":100,\"color\":\"#0000ff\",\"thickness\":2}, {\"op\":\"draw_text\",\"text\":\"Szia\",\"x\":20,\"y\":40,\"size\":32,\"color\":\"#ffffff\"}", buildJsonObject { put("type", "object") }),
            "out_path" to tStr("Opcionális kimeneti útvonal a munkaterületen (pl. \"szerkesztett.png\"); üresen az eredeti fájlba ment (vagy PNG-be, ha nem PNG/JPEG)")
        ), listOf("path", "ops"))),
        LlmTool("generate_image", "Képet készít a megadott leírással a beállított kép szolgáltatóval (OpenAI gpt-image-1/dall-e-3, Google Gemini képmodellek, NVIDIA NIM FLUX, Together, Fireworks, OpenRouter, xAI vagy egyéni végpont), és elmenti a munkaterületre. A kép a chatben is megjelenik.", schema(mapOf(
            "prompt" to tStr("A kép részletes leírása"),
            "size" to tStr("Méret, pl. 1024x1024 (alapértelmezés), 1024x1536, 1536x1024"),
            "model" to tStr("Képmodell felülírása ehhez a képhez: „szolgáltató|modell” (pl. nvidia|black-forest-labs/flux.1-dev, openai|dall-e-3, gemini|gemini-2.5-flash-image) vagy egyszerű modellnév. Üresen a beállított képmodell."),
            "path" to tStr("Fájlnév a munkaterületen (üresen automatikus: kep-<idő>.png)")
        ), listOf("prompt"))),
        LlmTool("regenerate_image", "Meglévő kép átgenerálása AI-val: a megadott kép és az utasítás alapján új képet készít (nem csak szerkeszti). Ha a képszolgáltató a képet referenciaként átveszi (Gemini képmodellek, OpenAI gpt-image), közvetlenül a képből indul ki; különben a kép leírásából és az utasításból generál. Az új kép a munkaterületre kerül (alapértelmezés: <név>-regen.png) és a chatben is megjelenik.", schema(mapOf(
            "path" to tStr("A forráskép a munkaterületen (pl. \"kep-1234.png\" vagy \"festes/kep.jpg\")"),
            "instruction" to tStr("Mit változtasson az új képen (pl. \"téli táj, havazás, meleg színek\"); üresen egy szép új változat készül"),
            "size" to tStr("Méret, pl. 1024x1024 (alapértelmezés), 1024x1536, 1536x1024"),
            "model" to tStr("Képmodell felülírása („szolgáltató|modell” vagy modellnév); üresen a beállított képmodell"),
            "out_path" to tStr("Opcionális kimeneti útvonal a munkaterületen; üresen <név>-regen.<kiterjesztés> a forráskép mellett")
        ), listOf("path"))),
        LlmTool("remote_screen", "Képernyőképet kér a párosított laptopról és elmenti a TreeAI munkaterületére.", schema(mapOf("device" to tStr("Párosított eszköz neve vagy azonosítója")))),
        LlmTool("remote_click", "Koppintást küld a párosított laptop képernyőjére.", schema(mapOf("device" to tStr("Eszköz"), "x" to tInt("X koordináta"), "y" to tInt("Y koordináta")), listOf("x", "y"))),
        LlmTool("remote_swipe", "Húzást küld a párosított laptop képernyőjére.", schema(mapOf("device" to tStr("Eszköz"), "x1" to tInt("Kezdő X"), "y1" to tInt("Kezdő Y"), "x2" to tInt("Vég X"), "y2" to tInt("Vég Y")), listOf("x1", "y1", "x2", "y2"))),
        LlmTool("remote_key", "Billentyűparancsot küld a párosított laptopnak.", schema(mapOf("device" to tStr("Eszköz"), "key" to tStr("enter, esc, tab, backspace, win, copy vagy paste")), listOf("key"))),
        LlmTool("remote_type", "Szöveget gépel a párosított laptopon.", schema(mapOf("device" to tStr("Eszköz"), "text" to tStr("Beírandó szöveg")), listOf("text"))),
        LlmTool("remote_app", "Appot indít a párosított laptopon.", schema(mapOf("device" to tStr("Eszköz"), "name" to tStr("App neve")), listOf("name"))),
        LlmTool("remote_push_file", "Fájlt küld a párosított laptopra.", schema(mapOf("device" to tStr("Eszköz"), "path" to tStr("Helyi fájl útvonala")), listOf("path"))),
        LlmTool("remote_pull_file", "Fájlt tölt le a párosított laptopról.", schema(mapOf("device" to tStr("Eszköz"), "path" to tStr("Laptopon lévő útvonal")), listOf("path"))),
        LlmTool("remote_ctl_start", "Vezérlési munkamenetet kér a párosított laptopon; a laptop felhasználója jóváhagyja.", schema(mapOf("device" to tStr("Eszköz")))),
        LlmTool("remote_ctl_stop", "Leállítja a távoli vezérlési munkamenetet.", schema(mapOf("device" to tStr("Eszköz"))))
    )

    /* ------------------------------- segédek -------------------------------- */

    private fun chatOf(agentId: String, tc: ToolCtx): Conversation? =
        Db.chat(tc.conversationId) ?: Db.chatsOf(agentId).firstOrNull()

    private fun saveBasket(chat: Conversation, items: List<BasketItem>): Conversation {
        val c = chat.copy(basket = items, updatedAt = System.currentTimeMillis())
        Db.saveChat(c)
        return c
    }

    private fun basketReply(chat: Conversation, tc: ToolCtx, extra: String = ""): String {
        val sum = Shop.summarize(chat.basket)
        if (sum.groups.isEmpty()) {
            tc.card = Shop.basketCardJson(sum)
            return (if (extra.isNotBlank()) extra + "\n" else "") + "A bevásárlókosár üres."
        }
        tc.card = Shop.basketCardJson(sum)
        return (if (extra.isNotBlank()) extra + "\n" else "") + Shop.formatBasketText(sum, withUrls = true) +
            "\n\nAz összesítő kosárkártya megjelenik a chatben. Fizetni nem tudok: a basket_checkout megnyitja az áruházak kosarát, az adatokat kitölti, de a rendelést a felhasználó hagyja jóvá."
    }

    /* ---------------------------- végrehajtás ------------------------------- */

    /** null = nem ez az osztály kezeli az eszközt. */
    suspend fun run(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String? = when (name) {
        "shop_search" -> shopSearch(args)
        "shop_product" -> shopProduct(args)
        "basket_add" -> basketAdd(args, agentId, tc)
        "basket_update" -> basketUpdate(args, agentId, tc)
        "basket_remove" -> basketRemove(args, agentId, tc)
        "basket_show" -> basketShow(agentId, tc)
        "basket_clear" -> basketClear(agentId, tc)
        "shop_profile" -> ShopProfile.status()
        "shop_setup" -> {
            AppHost.openPanel?.invoke("shopProfile")
            "Megnyílt a titkos adatlap. A felhasználó ott egyszer megadja a bankkártya- és szállítási adatokat; ezek hozzád nem jutnak el. Amikor kész, a basket_checkout eszközzel tudod kitölteni velük az áruházak űrlapjait (fizetés nélkül)."
        }
        "basket_checkout" -> basketCheckout(args, agentId, tc)
        "ocr_file" -> ocrFile(args, agentId, tc)
        "delete_file" -> deleteFile(args, agentId, tc)
        "search_files" -> searchFiles(args, agentId)
        "note_read" -> noteRead(args)
        "note_update" -> noteUpdate(args, agentId, tc)
        "fk_list" -> fkList()
        "fk_read" -> fkRead(args)
        "fk_write" -> fkWrite(args, agentId, tc)
        "memory_list" -> memoryList(agentId)
        "memory_remove" -> memoryRemove(args)
        "task_list" -> taskList()
        "task_status" -> taskStatus(args)
        "task_cancel" -> taskCancel(args)
        "macro_list" -> macroList()
        "macro_run" -> macroRun(args)
        "undo_last" -> undoLast(args)
        "undo_list" -> UndoActions.listText()
        "watch_add" -> watchAdd(args)
        "watch_list" -> watchList()
        "watch_remove" -> watchRemove(args)
        "watch_toggle" -> watchToggle(args)
        "watch_scan" -> watchScan(args)
        "fx_rates" -> fxRates(args, tc)
        "make_chart" -> makeChart(args, tc)
        "route_plan" -> routePlan(args, agentId)
        "generate_image" -> generateImage(args, agentId, tc)
        "regenerate_image" -> regenerateImage(args, agentId, tc)
        "image_edit" -> ImageEdit.run(args, agentId, tc)
        "remote_screen", "remote_click", "remote_swipe", "remote_key", "remote_type", "remote_app", "remote_push_file", "remote_pull_file", "remote_ctl_start", "remote_ctl_stop" -> remoteControl(name, args, agentId, tc)
        else -> null
    }

    private suspend fun remoteControl(name: String, args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val ref = args.s("device").trim()
        val host = Db.hosts.firstOrNull { ref.isBlank() || it.id == ref || it.name.equals(ref, true) }
            ?: return@withContext "Nincs ilyen párosított eszköz."
        val client = RemoteClient(host)
        fun cmd(type: String, vararg fields: Pair<String, String>) = buildJsonObject {
            put("t", type); fields.forEach { put(it.first, it.second) }
        }
        try {
            when (name) {
                "remote_ctl_start" -> {
                    val rid = client.ctlRequest("TreeAI Android")["rid"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    if (rid.isBlank()) return@withContext "A laptop nem adott vezérlési kérésazonosítót."
                    var state = "pending"; var sid = ""
                    repeat(30) {
                        kotlinx.coroutines.delay(1000)
                        val s = client.ctlStatus(rid); state = s["state"]?.jsonPrimitive?.contentOrNull.orEmpty(); sid = s["sid"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        if (state != "pending") return@repeat
                    }
                    if (state == "granted") { remoteSessions[host.id] = sid; "A laptop engedélyezte a vezérlést. Munkamenet: $sid" }
                    else if (state == "denied") "A laptop elutasította a vezérlést."
                    else "Várakozás a laptop jóváhagyására – a kérés azonosítója: $rid"
                }
                "remote_ctl_stop" -> { val s = args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }; remoteSessions.remove(host.id); "A munkamenet leállítása: ${client.ctlStop(s)}" }
                "remote_click" -> client.ctlCommand(args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }, cmd("tap", "x" to args.s("x"), "y" to args.s("y"))).toString()
                "remote_swipe" -> client.ctlCommand(args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }, cmd("swipe", "x1" to args.s("x1"), "y1" to args.s("y1"), "x2" to args.s("x2"), "y2" to args.s("y2"))).toString()
                "remote_key" -> client.ctlCommand(args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }, cmd("key", "key" to args.s("key"))).toString()
                "remote_type" -> client.ctlCommand(args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }, cmd("type", "text" to args.s("text"))).toString()
                "remote_app" -> client.ctlCommand(args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }, cmd("app", "name" to args.s("name"))).toString()
                "remote_screen" -> {
                    val sid = args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }
                    val response = client.ctlFrame(sid)
                    if (!response.ok()) return@withContext "A laptop képernyőképe nem kérhető le (${response.status})."
                    val f = java.io.File(Db.workspaceDir(agentId), "remote-screen-${System.currentTimeMillis()}.jpg").apply { parentFile?.mkdirs(); writeBytes(response.body) }
                    tc.attachment = Attachment(f.name, f.absolutePath, "image", f.length(), "image/jpeg")
                    "A laptop képernyőképe elmentve: ${f.absolutePath}"
                }
                "remote_push_file" -> {
                    val f = Db.resolveInWorkspace(agentId, args.s("path")) ?: return@withContext "Érvénytelen helyi fájlútvonal."
                    if (!f.isFile) return@withContext "A helyi fájl nem található."
                    client.ctlCommand(args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }, cmd("push", "name" to f.name, "data" to android.util.Base64.encodeToString(f.readBytes(), android.util.Base64.NO_WRAP))).toString()
                }
                "remote_pull_file" -> client.ctlCommand(args.s("sid").ifBlank { remoteSessions[host.id].orEmpty() }, cmd("pull", "path" to args.s("path"))).toString()
                else -> "Ismeretlen távoli művelet."
            }
        } catch (e: Exception) { "Távoli vezérlési hiba: ${e.message ?: "ismeretlen hiba"}" }
    }

    /* ------------------------------ bevásárlás ------------------------------ */

    private suspend fun shopSearch(args: JsonObject): String = withContext(Dispatchers.IO) {
        val q = args.s("query").trim()
        if (q.isEmpty()) return@withContext "Add meg, mit keressek."
        val storesArg = args.s("stores", "mind").ifBlank { "mind" }
        val list = Shop.resolveStores(storesArg)
        if (list.isEmpty()) return@withContext "Ismeretlen áruház: \"$storesArg\". Ismert áruházak: ${Shop.knownStoreList()}. Bármely más áruház termékoldalát a shop_product(url) eszközzel lehet beolvasni."
        val per = args.i("limit", 3).coerceIn(1, 6)
        val sb = StringBuilder("Keresés: „$q” – ${list.size} áruház\n")
        var total = 0
        for (st in list) {
            val url = Shop.searchUrlFor(st, q)
            val html = runCatching { Tools.httpGet(url) }.getOrNull().orEmpty()
            if (html.isBlank()) { sb.append("\n■ ${st.name}: az oldal most nem érhető el (blokkolás vagy hálózati hiba).\n"); continue }
            val hits = Shop.parseSearchResults(html, url, per)
            if (hits.isEmpty()) { sb.append("\n■ ${st.name}: nincs kiolvasható találat (az oldal JavaScriptből tölti az árukat, vagy más a felépítése).\n"); continue }
            total += hits.size
            sb.append("\n■ ${st.name}:\n")
            for ((i, h) in hits.withIndex()) {
                sb.append("${i + 1}. ${h.name}${if (h.brand.isNotBlank() && !h.name.contains(h.brand, true)) " (${h.brand})" else ""} – ${if (h.price == null) "ár nem látszik" else Shop.formatMoney(h.price, h.currency)}\n   ${h.url}\n")
            }
        }
        sb.append("\nÖsszesen $total találat. Ha egy áruház nem adott találatot, használd a web_search eszközt a termékoldal megkeresésére, majd a shop_product(url) / basket_add(url) eszközt – ezek bármely áruház oldalán működnek.")
        sb.toString()
    }

    private suspend fun shopProduct(args: JsonObject): String = withContext(Dispatchers.IO) {
        val url = args.s("url").trim().let { if (it.startsWith("http")) it else "https://$it" }
        if (url.length < 12) return@withContext "Add meg a termékoldal címét."
        val html = runCatching { Tools.httpGet(url) }.getOrNull().orEmpty()
        if (html.isBlank()) return@withContext "Az oldal nem érhető el: $url"
        val p = Shop.parseProduct(html, url, args.s("name"))
        if (p.name.isBlank() && p.price == null) return@withContext "Ezen az oldalon nem találtam termékadatot (lehet, hogy JavaScriptből töltődik, vagy nem termékoldal): $url"
        Shop.formatProduct(p)
    }

    private suspend fun basketAdd(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val chat = chatOf(agentId, tc) ?: return@withContext "Nincs nyitott beszélgetés, ezért nem tudom, hova tegyem a terméket."
        val url = args.s("url").trim().let { if (it.startsWith("http")) it else if (it.isNotBlank()) "https://$it" else "" }
        if (url.isEmpty()) return@withContext "Add meg a termékoldal címét (url)."
        val givenName = args.s("name").trim()
        var p = ProductHit(url = url, name = givenName, brand = args.s("brand"), price = if (args["price"] != null) args.d("price") else null, currency = args.s("currency"))
        if (givenName.isEmpty() || p.price == null) {
            val html = runCatching { Tools.httpGet(url) }.getOrNull().orEmpty()
            if (html.isNotBlank()) {
                val parsed = Shop.parseProduct(html, url, givenName)
                p = parsed.copy(
                    name = givenName.ifBlank { parsed.name },
                    brand = p.brand.ifBlank { parsed.brand },
                    price = p.price ?: parsed.price,
                    currency = p.currency.ifBlank { parsed.currency },
                    inStock = parsed.inStock
                )
            }
        }
        if (p.name.isBlank()) return@withContext "Nem sikerült kiolvasni a termék nevét erről az oldalról: $url. Próbáld a shop_product eszközzel, vagy add meg a nevet és az árat kézzel (name, price)."
        val qty = args.i("qty", 1).coerceIn(1, 99)
        val res = Shop.addItem(chat.basket, p, qty)
        val c = saveBasket(chat, res.basket)
        val it0 = res.item
        val msg = (if (res.merged) "A kosárban már volt ez a termék, a mennyiséget növeltem (${it0.qty} db)." else "A kosárba került: ${it0.name} – ${it0.storeName}, ${Shop.formatMoney(it0.price, it0.currency)} × ${it0.qty}.")
        basketReply(c, tc, msg)
    }

    private suspend fun basketUpdate(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val chat = chatOf(agentId, tc) ?: return@withContext "Nincs nyitott beszélgetés."
        val ref = args.s("item").trim()
        if (ref.isEmpty()) return@withContext "Add meg, melyik tételt módosítsam (sorszám, azonosító vagy név)."
        val r = Shop.updateQty(chat.basket, ref, args.i("qty", 1))
        if (r.error.isNotBlank()) return@withContext r.error
        val c = saveBasket(chat, r.basket)
        val extra = if (r.removed) "A tétel törölve a kosárból." else "Mennyiség módosítva: ${r.item?.name} → ${r.item?.qty} db."
        basketReply(c, tc, extra)
    }

    private suspend fun basketRemove(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val chat = chatOf(agentId, tc) ?: return@withContext "Nincs nyitott beszélgetés."
        val ref = args.s("item").trim()
        if (ref.isEmpty()) return@withContext "Add meg, melyik tételt töröljem (sorszám, azonosító vagy név)."
        val r = Shop.removeItem(chat.basket, ref)
        if (r.error.isNotBlank()) return@withContext r.error
        val c = saveBasket(chat, r.basket)
        basketReply(c, tc, "Törölve: ${r.item?.name ?: ref}.")
    }

    private suspend fun basketShow(agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val chat = chatOf(agentId, tc) ?: return@withContext "Nincs nyitott beszélgetés."
        basketReply(chat, tc)
    }

    private suspend fun basketClear(agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val chat = chatOf(agentId, tc) ?: return@withContext "Nincs nyitott beszélgetés."
        val c = saveBasket(chat, emptyList())
        tc.card = Shop.basketCardJson(Shop.summarize(emptyList()))
        "A bevásárlókosár kiürítve."
    }

    private suspend fun basketCheckout(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val chat = chatOf(agentId, tc) ?: return@withContext "Nincs nyitott beszélgetés."
        val sum = Shop.summarize(chat.basket)
        if (sum.groups.isEmpty()) return@withContext "A kosár üres. Előbb a basket_add eszközzel tegyél bele termékeket."
        val want = args.s("store").trim()
        val groups = if (want.isBlank()) sum.groups else sum.groups.filter { it.storeId.equals(want, true) || it.storeName.equals(want, true) || it.storeName.contains(want, true) }
        if (groups.isEmpty()) return@withContext "Nincs ilyen áruház a kosárban: $want. Kosárban lévő áruházak: ${sum.groups.joinToString(", ") { it.storeName }}."
        val profile = ShopProfile.load()
        if (profile == null || !profile.complete()) {
            AppHost.openPanel?.invoke("shopProfile")
            return@withContext "A fizetési és szállítási adatok még nincsenek megadva. Megnyitottam a titkos adatlapot; amint a felhasználó kitölti, hívd újra a basket_checkout eszközt. Addig nem töltök ki semmit."
        }
        val sb = StringBuilder()
        sb.append("Bevásárlás előkészítése – FIZETÉS NEM TÖRTÉNT, a rendelést a felhasználó hagyja jóvá.\n")
        for (g in groups) {
            sb.append("\n■ ${g.storeName} – ${g.count} tétel, összesen ${Shop.formatMoney(g.total, g.currency)}${if (g.shippingKnown) " (kiszállítás: ${g.shippingText})" else ""}\n")
            g.items.forEach { sb.append("   • ${it.qty} × ${it.name}${if (it.brand.isNotBlank()) " (${it.brand})" else ""} – ${Shop.formatMoney(it.lineTotal ?: it.price, it.currency)}\n      ${it.url}\n") }
            val st = Shop.storeById(g.storeId)
            if (st != null && st.cart.isNotBlank()) sb.append("   Kosár oldala: ${st.cart}\n")
            else sb.append("   Ehhez az áruházhoz nincs beépített kosár-összegző cím; a fenti termékoldalakat a beépített böngészőben megnyitva a kosárba tehetők.\n")
        }
        sb.append("\nA titkos adatlap adatai megvannak (kártya: ${Shop.brandOfCard(profile.cardNumber)} ${Shop.maskCardNumber(profile.cardNumber)}, szállítás: ${profile.postalCode} ${profile.city}, ${profile.street}). A Beállítások panel „Bevásárlás” oldala (shop) mutatja az áruházak kosarait, és a beépített böngészőben a „Kosár adatainak kitöltése” gomb tölti ki az űrlapokat ezekkel az adatokkal – kártyaadatot csak a fizetési oldal kéri, és a véglegesítést mindig a felhasználó nyomja meg.")
        AppHost.openPanel?.invoke("shop")
        sb.toString()
    }

    /* ------------------------------ fájlok, OCR ------------------------------ */

    private suspend fun ocrFile(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val f = Db.resolveInWorkspace(agentId, args.s("path")) ?: return@withContext "Érvénytelen útvonal."
        if (!f.exists()) return@withContext "Nincs ilyen fájl: ${args.s("path")}"
        if (!Ocr.isPdf(f.name) && !Ocr.isImage(f.name)) return@withContext "Az OCR csak PDF-hez és képhez működik (jpg, png, webp, bmp, heic). Ez a fájl: ${f.name}. Szövegfájlhoz a read_file eszközt használd."
        val r = Ocr.recognizeFile(f)
        if (r.text.isBlank()) return@withContext r.error.ifBlank { "Nem sikerült szöveget kiolvasni a fájlból (${f.name})." }
        var saved = ""
        if (args["save"] != null && ((args["save"] as? JsonPrimitive)?.content == "true")) {
            val out = File0.txtFor(f)
            out.writeText(r.text)
            saved = "\n\nA kiolvasott szöveg elmentve: ${out.name}"
        }
        val note = if (r.pages > 1) "(${r.pages} oldal)" else ""
        "OCR eredmény ${note} – ${f.name}:\n${r.text.take(24000)}$saved"
    }

    /** A munkaterületen lévő fájl szöveg-változatának fájlneve. */
    private object File0 { fun txtFor(f: java.io.File): java.io.File = java.io.File(f.parentFile, f.nameWithoutExtension + ".ocr.txt") }

    private suspend fun deleteFile(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val f = Db.resolveInWorkspace(agentId, args.s("path")) ?: return@withContext "Érvénytelen útvonal."
        if (!f.exists()) return@withContext "Nincs ilyen fájl: ${args.s("path")}"
        if (f.isDirectory) return@withContext "Mappát nem törlök. Add meg egy fájl nevét."
        tc.undoId = UndoActions.recordFile(f, "delete_file", agentId, tc.conversationId, f.name)
        if (tc.undoId.isBlank()) return@withContext "A fájl túl nagy (${f.length()} bájt) a biztonságos visszavonáshoz, ezért nem törlöm."
        val ok = f.delete()
        if (!ok) return@withContext "Nem sikerült törölni: ${f.name}"
        "Törölve: ${f.name}. Ha mégis kell, az undo_last eszközzel visszahozható."
    }

    private suspend fun searchFiles(args: JsonObject, agentId: String): String = withContext(Dispatchers.IO) {
        val q = args.s("query").trim().lowercase()
        if (q.isEmpty()) return@withContext "Add meg, mit keressek."
        val out = StringBuilder()
        val files = Db.listWorkspace(agentId)
        val byName = files.filter { it.rel.lowercase().contains(q) }
        if (byName.isNotEmpty()) {
            out.append("Név szerinti találatok:\n")
            byName.take(15).forEach { out.append("- ${it.rel} (${it.size} B, ${it.kind})\n") }
        }
        val base = Db.workspaceDir(agentId)
        var count = 0
        for (wf in files) {
            if (count >= 10) break
            if (wf.kind != "text" || wf.size > 600_000) continue
            val f = java.io.File(base, wf.rel)
            val text = runCatching { f.readText() }.getOrNull() ?: continue
            val i = text.lowercase().indexOf(q)
            if (i >= 0) {
                val from = (i - 60).coerceAtLeast(0)
                val snippet = text.substring(from, (i + q.length + 100).coerceAtMost(text.length)).replace(Regex("\\s+"), " ")
                out.append("- ${wf.rel}: …$snippet…\n")
                count++
            }
        }
        if (out.isEmpty()) "Nincs találat a munkaterület fájljai között: $q" else out.toString().trim()
    }

    /* -------------------------- jegyzet, fájltudás -------------------------- */

    private fun findNote(ref: String): hu.treeai.android.model.Note? {
        val r = ref.trim()
        if (r.isEmpty()) return null
        return Db.note(r) ?: Db.notes.firstOrNull { !it.deleted && it.title.equals(r, true) }
            ?: Db.notes.firstOrNull { !it.deleted && it.title.contains(r, true) }
    }

    private suspend fun noteRead(args: JsonObject): String = withContext(Dispatchers.IO) {
        val n = findNote(args.s("id")) ?: return@withContext "Nincs ilyen jegyzet: ${args.s("id")}. A jegyzetek: " + Db.notes.filter { !it.deleted }.take(12).joinToString("; ") { "${it.title} (${it.id})" }
        "Jegyzet: ${n.title} (${n.id})\n\n${n.body.take(24000)}"
    }

    private suspend fun noteUpdate(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val n = findNote(args.s("id")) ?: return@withContext "Nincs ilyen jegyzet: ${args.s("id")}"
        val newTitle = if (args["title"] != null) args.s("title").trim().ifBlank { n.title } else n.title
        val newBody = if (args["body"] != null) args.s("body") else n.body
        if (newTitle == n.title && newBody == n.body) return@withContext "Semmi sem változott."
        tc.undoId = UndoActions.recordNote(n, "note_update", agentId, tc.conversationId, n.title)
        val updated = n.copy(title = newTitle, body = newBody, updatedAt = System.currentTimeMillis(), rev = n.rev + 1, dirty = Db.settings.value.syncEnabled)
        Db.saveNote(updated)
        "Jegyzet frissítve: „$newTitle” (${updated.id}). A módosítás visszavonható (undo_last)."
    }

    private fun findFk(ref: String): KnowledgeFile? {
        val r = ref.trim()
        if (r.isEmpty()) return null
        return Db.knowledge.firstOrNull { it.id == r } ?: Db.knowledge.firstOrNull { it.name.equals(r, true) }
            ?: Db.knowledge.firstOrNull { it.name.contains(r, true) }
    }

    private fun fkList(): String = if (Db.knowledge.isEmpty()) "A Fájltudás üres." else Db.knowledge.joinToString("\n") { "- ${it.name} (${it.id}, ${it.text.length} karakter${if (it.enabled) "" else ", kikapcsolva"})" }

    private fun fkRead(args: JsonObject): String {
        val k = findFk(args.s("ref")) ?: return "Nincs ilyen dokumentum a Fájltudásban: ${args.s("ref")}. Elérhető: " + Db.knowledge.take(15).joinToString("; ") { it.name }
        return "Fájltudás: ${k.name} (${k.id})\n\n${k.text.take(24000)}"
    }

    private suspend fun fkWrite(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val text = args.s("text")
        val name = args.s("name", "dokumentum.txt").trim().ifBlank { "dokumentum.txt" }
        val idArg = args.s("id").trim()
        val existing = if (idArg.isNotBlank()) findFk(idArg) else null
        if (existing != null) {
            tc.undoId = UndoActions.recordFk(existing, "fk_write", agentId, tc.conversationId, existing.name)
            val k = existing.copy(name = name, text = text, size = text.toByteArray().size.toLong(), enabled = true)
            Db.saveKnowledge(k)
            "Fájltudás frissítve: ${k.name} (${k.id}). A módosítás visszavonható (undo_last)."
        } else {
            val k = KnowledgeFile(id = newId("k"), name = name, text = text, size = text.toByteArray().size.toLong(), addedAt = System.currentTimeMillis())
            Db.saveKnowledge(k)
            "Bekerült a Fájltudásba: ${k.name} (${k.id})."
        }
    }

    /* ---------------------------- memória, feladat --------------------------- */

    private fun memoryList(agentId: String): String {
        val list = Db.memory.filter { it.agentId.isBlank() || it.agentId == agentId }
        if (list.isEmpty()) return "Nincs még megjegyzett adat."
        return list.joinToString("\n") { "- [${it.id}] ${if (it.agentId.isBlank()) "(minden ügynök)" else "(saját)"} ${it.text}" }
    }

    private fun memoryRemove(args: JsonObject): String {
        val r = args.s("ref").trim().lowercase()
        if (r.isEmpty()) return "Add meg, melyik bejegyzést töröljem (id vagy szövegrészlet)."
        val hit = Db.memory.firstOrNull { it.id == args.s("ref").trim() } ?: Db.memory.firstOrNull { it.text.lowercase().contains(r) }
            ?: return "Nincs ilyen bejegyzés a memóriában."
        Db.deleteMemory(hit.id)
        return "Törölve a memóriából: ${hit.text.take(80)}"
    }

    private fun taskList(): String {
        if (Db.tasks.isEmpty()) return "Nincs háttérfeladat."
        return Db.tasks.sortedByDescending { it.createdAt }.take(20).joinToString("\n") { t ->
            val ag = Db.agent(t.agentId)?.name ?: t.agentId
            "- [${t.id}] ${t.status} · $ag · ${t.title.ifBlank { t.prompt.take(60) }}${if (t.finishedAt > 0) " · ${fmtRelative(t.finishedAt)}" else ""}"
        }
    }

    private fun taskStatus(args: JsonObject): String {
        val t = Db.task(args.s("id").trim()) ?: return "Nincs ilyen feladat: ${args.s("id")}"
        val sb = StringBuilder()
        sb.append("Feladat [${t.id}] – állapot: ${t.status}\nÜgynök: ${Db.agent(t.agentId)?.name ?: t.agentId}\nKérés: ${t.prompt.take(500)}\n")
        if (t.startedAt > 0) sb.append("Indult: ${fmtRelative(t.startedAt)}\n")
        if (t.finishedAt > 0) sb.append("Befejeződött: ${fmtRelative(t.finishedAt)}\n")
        if (t.error.isNotBlank()) sb.append("Hiba: ${t.error}\n")
        if (t.result.isNotBlank()) sb.append("Eredmény:\n${t.result.take(3000)}\n")
        if (t.conversationId.isNotBlank()) sb.append("Beszélgetés: ${t.conversationId}")
        return sb.toString().trim()
    }

    private fun taskCancel(args: JsonObject): String {
        val t = Db.task(args.s("id").trim()) ?: return "Nincs ilyen feladat: ${args.s("id")}"
        if (t.status == "done" || t.status == "failed" || t.status == "cancelled") return "A feladat már befejeződött (${t.status})."
        TaskRunner.cancel(t.id)
        return "A feladat megszakítva: ${t.title.ifBlank { t.id }}."
    }

    /* -------------------------------- makrók -------------------------------- */

    private fun macroList(): String = if (Db.macros.isEmpty()) "Nincs mentett makró." else Db.macros.joinToString("\n") { m ->
        "- [${m.id}] ${m.name} · ${Db.agent(m.agentId)?.name ?: m.agentId} · ${m.steps.size} lépés\n   " + m.steps.joinToString(" → ") { it.take(70) }
    }

    private fun macroRun(args: JsonObject): String {
        val ref = args.s("ref").trim()
        val m = Db.macros.firstOrNull { it.id == ref } ?: Db.macros.firstOrNull { it.name.equals(ref, true) }
            ?: Db.macros.firstOrNull { it.name.contains(ref, true) }
            ?: return "Nincs ilyen makró: $ref. Makrók: " + Db.macros.joinToString("; ") { it.name }
        val prompt = "Hajtsd végre a(z) „${m.name}” makrót lépésről lépésre, ebben a sorrendben:\n" +
            m.steps.mapIndexed { i, s -> "${i + 1}. $s" }.joinToString("\n") +
            "\nMinden lépésnél ellenőrizd, hogy sikerült-e, és a végén foglald össze, mi történt."
        val t = Engine.launchTask(m.agentId, prompt, "Makró: ${m.name}")
        Db.saveMacro(m.copy(lastRunAt = System.currentTimeMillis()))
        return "A(z) „${m.name}” makró elindult háttérfeladatként (${t.id}, ${Db.agent(m.agentId)?.name ?: m.agentId}). Ha kész, értesítést küldök."
    }

    /* --------------------------------- undo --------------------------------- */

    private fun undoLast(args: JsonObject): String {
        val id = args.s("id").trim()
        return if (id.isNotBlank()) UndoActions.revert(id) else UndoActions.revertLast()
    }

    /* ------------------------------ mappafigyelő ----------------------------- */

    private fun watchAdd(args: JsonObject): String {
        AppHost.openPanel?.invoke("watchers")
        val ins = args.s("instruction").trim()
        return "Megnyitottam a Mappafigyelők panelt. A felhasználó ott kiválaszt egy mappát, megadja az utasítást" +
            (if (ins.isNotBlank()) " (javaslatom: „$ins”)" else "") +
            " és a fájlmintát; az új fájlokat a háttér (WorkManager, kb. 15 percenként) magától feldolgozza."
    }

    private fun watchList(): String {
        if (Db.watchers.isEmpty()) return "Nincs mappafigyelő. A watch_add eszközzel lehet beállítani."
        return Db.watchers.joinToString("\n\n") { w ->
            val ag = Db.agent(w.agentId)?.name ?: w.agentId
            "- [${w.id}] ${w.folderName.ifBlank { w.folderUri.takeLast(24) }} · $ag · ${if (w.enabled) "bekapcsolva" else "kikapcsolva"}\n" +
                "   ${Watchers.statusText(w)}\n" +
                "   Utasítás: ${w.instruction.take(120)}\n" +
                "   Minták: ${if (w.patterns.isEmpty()) "minden fájl" else w.patterns.joinToString(", ")}"
        }
    }

    private fun findWatcher(ref: String) = Db.watchers.firstOrNull { it.id == ref.trim() }
        ?: Db.watchers.firstOrNull { it.folderName.equals(ref.trim(), true) }
        ?: Db.watchers.firstOrNull { it.folderName.contains(ref.trim(), true) }

    private fun watchRemove(args: JsonObject): String {
        val w = findWatcher(args.s("ref")) ?: return "Nincs ilyen figyelő: ${args.s("ref")}"
        WatchScan.remove(AppHost.ctx(), w.id)
        return "A figyelő törölve: ${w.folderName.ifBlank { w.id }}."
    }

    private fun watchToggle(args: JsonObject): String {
        val w = findWatcher(args.s("ref")) ?: return "Nincs ilyen figyelő: ${args.s("ref")}"
        val on = if (args["enabled"] != null) (args["enabled"] as? JsonPrimitive)?.content == "true" else !w.enabled
        val updated = w.copy(enabled = on)
        Db.saveWatcher(updated)
        if (on) WatchScan.schedule(AppHost.ctx(), w.id) else WatchScan.cancel(AppHost.ctx(), w.id)
        return "A(z) ${w.folderName.ifBlank { w.id }} figyelő ${if (on) "bekapcsolva" else "kikapcsolva"}."
    }

    private suspend fun watchScan(args: JsonObject): String = withContext(Dispatchers.IO) {
        val ref = args.s("ref").trim()
        val ctx = AppHost.ctx()
        if (ref.isNotBlank()) {
            val w = findWatcher(ref) ?: return@withContext "Nincs ilyen figyelő: $ref"
            return@withContext WatchScan.scan(ctx, w.id)
        }
        if (Db.watchers.isEmpty()) return@withContext "Nincs beállított mappafigyelő."
        val out = StringBuilder()
        for (w in Db.watchers.filter { it.enabled }) out.append(WatchScan.scan(ctx, w.id)).append("\n")
        out.toString().trim().ifBlank { "Egy figyelő sem volt bekapcsolva." }
    }

    /* ------------------------- árfolyam, útvonal, kép ------------------------ */

    private suspend fun fxRates(args: JsonObject, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val base = args.s("base", "HUF").trim().uppercase().ifBlank { "HUF" }
        val wanted = args.s("symbols").split(',', ' ', ';').map { it.trim().uppercase() }.filter { it.isNotEmpty() && it != base }
        val keys = (if (wanted.isEmpty()) listOf("EUR", "USD", "GBP", "CHF", "CZK", "PLN", "RON") else wanted).distinct().take(6)
        val days = args.i("days", 30).coerceIn(1, 365)
        val fSym = keys.filter { it in Cards.FRANKFURTER_SYMBOLS }
        // 1) frankfurter.dev (Európai Központi Bank): aznapi árfolyam + idősor → táblázat és diagram-kártya
        if (base in Cards.FRANKFURTER_SYMBOLS && fSym.isNotEmpty()) {
            val latestRaw = runCatching { Tools.httpGet("https://api.frankfurter.dev/v1/latest?base=$base&symbols=${fSym.joinToString(",")}") }.getOrNull().orEmpty()
            val root = runCatching { hu.treeai.android.core.AppJson.parseToJsonElement(latestRaw).jsonObject }.getOrNull()
            val ratesObj = root?.get("rates") as? JsonObject
            if (root != null && ratesObj != null && ratesObj.isNotEmpty()) {
                val date = root.s("date")
                val rates = linkedMapOf<String, Double>()
                for (k in fSym) (ratesObj[k] as? JsonPrimitive)?.doubleOrNull?.let { rates[k] = it }
                var dates: List<String> = emptyList()
                val values = linkedMapOf<String, List<Double?>>()
                val change = linkedMapOf<String, Double>()
                runCatching {
                    val fmt = java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US)
                    val endCal = java.util.Calendar.getInstance().apply { time = fmt.parse(date) ?: java.util.Date() }
                    val startCal = (endCal.clone() as java.util.Calendar).apply { add(java.util.Calendar.DAY_OF_YEAR, -days) }
                    val tsRaw = Tools.httpGet("https://api.frankfurter.dev/v1/${fmt.format(startCal.time)}..${fmt.format(endCal.time)}?base=$base&symbols=${fSym.joinToString(",")}")
                    val ts = hu.treeai.android.core.AppJson.parseToJsonElement(tsRaw).jsonObject["rates"] as? JsonObject ?: return@runCatching
                    dates = ts.keys.sorted()
                    for (k in fSym) {
                        val vals = dates.map { d -> ((ts[d] as? JsonObject)?.get(k) as? JsonPrimitive)?.doubleOrNull }
                        values[k] = vals
                        val nums = vals.filterNotNull()
                        if (nums.size >= 2 && nums.first() != 0.0) change[k] = (nums.last() - nums.first()) / nums.first() * 100.0
                    }
                }
                val sb = StringBuilder()
                sb.append("Árfolyamok – 1 $base = (${date.ifBlank { "mai" }} · Európai Központi Bank, frankfurter.dev):\n")
                sb.append(Cards.ratesMarkdown(base, rates, change)).append("\n")
                if (dates.size >= 2 && values.values.any { v -> v.filterNotNull().size >= 2 }) {
                    val spec = Cards.ratesChartSpec(base, dates, values)
                    tc.card = Cards.chartCard(spec)
                    sb.append("\nA ${days} napos árfolyam-idősor diagram-kártyaként is megjelenik a chatben (${dates.size} adatpont).")
                }
                return@withContext sb.toString().trim()
            }
        }
        // 2) tartalék: open.er-api.com (ha a frankfurter nem érhető el, vagy nem támogatott a deviza)
        val raw = runCatching { Tools.httpGet("https://open.er-api.com/v6/latest/$base") }.getOrNull().orEmpty()
        if (raw.isBlank()) return@withContext "Az árfolyam-szolgáltatás most nem érhető el. Próbáld később, vagy a web_search eszközzel keress rá."
        val root = runCatching { hu.treeai.android.core.AppJson.parseToJsonElement(raw).jsonObject }.getOrNull()
            ?: return@withContext "Az árfolyam-válasz nem értelmezhető."
        val rates = root["rates"] as? JsonObject ?: return@withContext "Az árfolyam-válaszban nincsenek árfolyamok."
        val updated = root.s("time_last_update_utc")
        val sb = StringBuilder("Árfolyamok – 1 $base =\n")
        for (k in keys) {
            if (k == base) continue
            val v = (rates[k] as? JsonPrimitive)?.doubleOrNull ?: continue
            val txt = if (v >= 100) String.format(Locale.US, "%,.2f", v).replace(',', ' ') else String.format(Locale.US, "%.4f", v)
            sb.append("- $k: $txt\n")
        }
        if (updated.isNotBlank()) sb.append("\nForrás: open.er-api.com (Európai Központi Bank referencia), frissítve: $updated")
        sb.toString().trim()
    }

    /** Diagram-kártya készítése tetszőleges adatból (make_chart eszköz, 1.0.14). */
    private fun makeChart(args: JsonObject, tc: ToolCtx): String {
        val wrapped = buildJsonObject { put("type", "chart"); put("spec", args) }
        val spec = Cards.parseChart(wrapped.toString())
            ?: return "A diagramhoz kell legalább egy adatsor számértékekkel (pl. {\"type\":\"bar\",\"title\":\"Eladások\",\"labels\":[\"Jan\",\"Feb\"],\"series\":[{\"name\":\"2026\",\"values\":[12,18]}]})."
        tc.card = Cards.chartCard(spec)
        val typeName = when (spec.type) { "bar" -> "oszlopdiagram"; "pie" -> "kördiagram"; "area" -> "területdiagram"; else -> "vonaldiagram" }
        return "Elkészült a(z) „${spec.title}” $typeName (${spec.series.size} adatsor, ${spec.labels.size} pont). A diagram-kártya megjelenik a chatben; a szöveges válaszban röviden foglald össze, mit mutat."
    }

    private suspend fun routePlan(args: JsonObject, agentId: String): String = withContext(Dispatchers.IO) {
        val dest = args.s("destination").trim()
        if (dest.isEmpty()) return@withContext "Add meg a célt."
        val mode = when (args.s("mode", "driving").lowercase()) {
            "walking", "walk", "gyalog", "gyalogos" -> "walking"
            "bicycling", "bike", "bicycle", "kerékpár" -> "bicycling"
            "transit", "tömegközlekedés", "busz", "vonat" -> "transit"
            else -> "driving"
        }
        var origin = args.s("origin").trim()
        if (origin.isEmpty()) {
            val loc = runCatching { Tools.locate() }.getOrNull()
            if (loc != null) origin = String.format(Locale.US, "%.6f,%.6f", loc.latitude, loc.longitude)
        }
        val enc = { s: String -> URLEncoder.encode(s, "UTF-8") }
        val url = "https://www.google.com/maps/dir/?api=1&destination=${enc(dest)}&travelmode=$mode" + if (origin.isNotBlank()) "&origin=${enc(origin)}" else ""
        val ctx = AppHost.ctx()
        ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
        val modeText = when (mode) { "walking" -> "gyalog"; "bicycling" -> "kerékpárral"; "transit" -> "tömegközlekedéssel"; else -> "autóval" }
        "Megnyitottam a Google Térképet: útvonal $modeText ${if (origin.isNotBlank()) "innen: $origin " else "a telefon helyéről "}ide: $dest."
    }

    private suspend fun generateImage(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val s = Db.settings.value
        val prompt = args.s("prompt").trim()
        if (prompt.isEmpty()) return@withContext "Add meg, milyen kép készüljön (prompt)."
        val t = Providers.resolveImage(s, args.s("model"))
        if (Providers.needsKey(t.preset.id) && t.apiKey.isBlank()) {
            return@withContext "Nincs API-kulcs a(z) ${t.preset.name} képszolgáltatóhoz, ezért nem tudok képet készíteni. A Beállítások → AI fülön lehet megadni a kulcsot, vagy ott másik kép szolgáltatót választani."
        }
        val size = args.s("size", "1024x1024").ifBlank { "1024x1024" }
        val out = if (t.geminiStyle) geminiImage(t, prompt) else openAiImage(t, prompt, size)
        val bytes = out.bytes ?: return@withContext out.error
        if (bytes.isEmpty()) return@withContext "A képszolgáltató üres képet adott vissza."
        val mime = mimeOf(bytes)
        val ext = when (mime) { "image/jpeg" -> "jpg"; "image/webp" -> "webp"; "image/gif" -> "gif"; else -> "png" }
        val defName = "kep-${System.currentTimeMillis()}.$ext"
        val rel0 = args.s("path").trim().ifBlank { defName }
        // Ha a felhasználó .png nevet adott, de a szolgáltató JPEG-et adott, a kiterjesztést igazítjuk.
        val rel = if (rel0.contains('.')) {
            val base = rel0.substringBeforeLast('.'); val e = rel0.substringAfterLast('.').lowercase()
            if (e == "png" || e == "jpg" || e == "jpeg" || e == "webp") "$base.$ext" else rel0
        } else rel0
        val f = Db.resolveInWorkspace(agentId, rel) ?: return@withContext "Érvénytelen útvonal: $rel0"
        f.parentFile?.mkdirs()
        f.writeBytes(bytes)
        val relPath = runCatching { f.canonicalFile.relativeTo(Db.workspaceDir(agentId).canonicalFile).path }.getOrDefault(f.name)
        tc.attachment = Attachment(name = f.name, path = f.absolutePath, kind = "image", size = bytes.size.toLong(), mime = mime)
        "Kép elkészült: ${f.name} (${bytes.size} bájt, modell: ${t.preset.name} – ${t.model}). Elmentve a munkaterületre ($relPath), és a chatben is megjelenik. A képet a Festés panelen lehet tovább szerkeszteni."
    }

    private class ImgOut(val bytes: ByteArray? = null, val error: String = "")

    /** A képfájl tényleges típusa a fejlécéből (a szolgáltatók nem mindig PNG-t adnak). */
    private fun mimeOf(b: ByteArray): String {
        if (b.size < 4) return "image/png"
        fun u(i: Int) = b[i].toInt() and 0xff
        if (u(0) == 0x89 && u(1) == 0x50 && u(2) == 0x4e && u(3) == 0x47) return "image/png"
        if (u(0) == 0xff && u(1) == 0xd8) return "image/jpeg"
        if (b.size >= 12 && String(b, 0, 4, Charsets.US_ASCII) == "RIFF" && String(b, 8, 4, Charsets.US_ASCII) == "WEBP") return "image/webp"
        if (String(b, 0, 4, Charsets.US_ASCII) == "GIF8") return "image/gif"
        return "image/png"
    }

    /** OpenAI-kompatibilis képgenerálás: /images/generations (b64_json, url, NVIDIA artifacts[0].base64). */
    private fun openAiImage(t: ImageTarget, prompt: String, size: String): ImgOut {
        val base = t.baseUrl.ifBlank { Providers.OPENAI_BASE }
        val body = buildJsonObject {
            put("model", t.model); put("prompt", prompt); put("n", 1); put("size", size)
            if (t.model.contains("dall-e", ignoreCase = true)) put("response_format", "b64_json")
        }.toString()
        val rb = Request.Builder().url("$base/images/generations")
            .post(body.toRequestBody("application/json".toMediaType()))
        if (t.apiKey.isNotBlank()) rb.header("Authorization", "Bearer ${t.apiKey}")
        val req = rb.build()
        val res = runCatching { Llm.http.newCall(req).execute() }.getOrElse { return ImgOut(error = "A kép generálása nem sikerült (${t.preset.name}): ${it.message ?: it.javaClass.simpleName}") }
        res.use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) return ImgOut(error = "A képszolgáltató (${t.preset.name}) hibát adott (HTTP ${r.code}): ${text.take(300)}")
            return parseOpenAiImage(t, text)
        }
    }

    private fun parseOpenAiImage(t: ImageTarget, text: String): ImgOut {
        val json = runCatching { hu.treeai.android.core.AppJson.parseToJsonElement(text).jsonObject }.getOrNull()
            ?: return ImgOut(error = "A képszolgáltató válasza nem érthető.")
        val item = ((json["data"] as? JsonArray)?.firstOrNull() ?: (json["images"] as? JsonArray)?.firstOrNull())?.jsonObject
        val artifact = (json["artifacts"] as? JsonArray)?.firstOrNull()?.jsonObject
        val b64 = item?.s("b64_json").orEmpty().ifBlank { artifact?.s("base64").orEmpty() }.ifBlank { (json["image"] as? JsonPrimitive)?.contentOrNull.orEmpty() }
        val bytes: ByteArray? = when {
            b64.isNotBlank() -> runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull()
            item != null && item.s("url").isNotBlank() -> runCatching {
                Llm.http.newCall(Request.Builder().url(item.s("url")).get().build()).execute().use { it.body?.bytes() }
            }.getOrNull()
            else -> null
        }
        if (bytes == null || bytes.isEmpty()) return ImgOut(error = "A képszolgáltató nem adott vissza képet (sem b64_json, sem url).")
        return ImgOut(bytes = bytes)
    }

    /** OpenAI-kompatibilis képátgenerálás: a forráskép a /images/edits multipart kérésben megy. */
    private fun openAiImageEdit(t: ImageTarget, instruction: String, img: ByteArray, mime: String, size: String): ImgOut {
        val base = t.baseUrl.ifBlank { Providers.OPENAI_BASE }
        val ext = when (mime) { "image/jpeg" -> "jpg"; "image/webp" -> "webp"; else -> "png" }
        val prompt = "A mellékelt kép alapján készíts új képet. Utasítás: $instruction"
        val mp = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("model", t.model)
            .addFormDataPart("prompt", prompt)
            .addFormDataPart("n", "1")
            .addFormDataPart("size", size)
            .addFormDataPart("image", "image.$ext", img.toRequestBody(mime.toMediaType()))
            .build()
        val rb = Request.Builder().url("$base/images/edits").post(mp)
        if (t.apiKey.isNotBlank()) rb.header("Authorization", "Bearer ${t.apiKey}")
        val res = runCatching { Llm.http.newCall(rb.build()).execute() }.getOrElse { return ImgOut(error = "A kép átgenerálása nem sikerült (${t.preset.name}): ${it.message ?: it.javaClass.simpleName}") }
        res.use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) return ImgOut(error = "A képszolgáltató (${t.preset.name}) hibát adott (HTTP ${r.code}): ${text.take(300)}")
            return parseOpenAiImage(t, text)
        }
    }

    /** Google Gemini kép: generateContent responseModalities [TEXT, IMAGE], inlineData.data base64. */
    private fun geminiImage(t: ImageTarget, prompt: String): ImgOut =
        geminiImageParts(t, JsonArray(listOf(buildJsonObject { put("text", prompt) })), "A kép generálása")

    /** Google Gemini kép átgenerálása: a forráskép inlineData-ként megy a kérésben (kép a képhez). */
    private fun geminiImageEdit(t: ImageTarget, instruction: String, img: ByteArray, mime: String): ImgOut =
        geminiImageParts(t, JsonArray(listOf(
            buildJsonObject { put("text", "A mellékelt kép alapján készíts új képet. Utasítás: $instruction") },
            buildJsonObject { put("inlineData", buildJsonObject { put("mimeType", mime); put("data", Base64.encodeToString(img, Base64.NO_WRAP)) }) }
        )), "A kép átgenerálása")

    private fun geminiImageParts(t: ImageTarget, parts: JsonArray, what: String): ImgOut {
        val base = t.baseUrl.ifBlank { "https://generativelanguage.googleapis.com/v1beta" }
        val url = "$base/models/${t.model}:generateContent"
        val body = buildJsonObject {
            put("contents", JsonArray(listOf(buildJsonObject { put("parts", parts) })))
            put("generationConfig", buildJsonObject {
                put("responseModalities", JsonArray(listOf(JsonPrimitive("TEXT"), JsonPrimitive("IMAGE"))))
            })
        }.toString()
        val req = Request.Builder().url(url)
            .header("x-goog-api-key", t.apiKey)
            .post(body.toRequestBody("application/json".toMediaType())).build()
        val res = runCatching { Llm.http.newCall(req).execute() }.getOrElse { return ImgOut(error = "$what nem sikerült (${t.preset.name}): ${it.message ?: it.javaClass.simpleName}") }
        res.use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) return ImgOut(error = "A képszolgáltató (${t.preset.name}) hibát adott (HTTP ${r.code}): ${text.take(300)}")
            val json = runCatching { hu.treeai.android.core.AppJson.parseToJsonElement(text).jsonObject }.getOrNull()
                ?: return ImgOut(error = "A képszolgáltató válasza nem értelmezhető.")
            val rparts = ((json["candidates"] as? JsonArray)?.firstOrNull()?.jsonObject
                ?.get("content")?.jsonObject?.get("parts") as? JsonArray).orEmpty()
            for (p in rparts) {
                val inline = (p as? JsonObject)?.get("inlineData")?.jsonObject ?: continue
                val d = inline.s("data")
                if (d.isNotBlank()) {
                    val bytes = runCatching { Base64.decode(d, Base64.DEFAULT) }.getOrNull()
                    if (bytes != null && bytes.isNotEmpty()) return ImgOut(bytes = bytes)
                }
            }
            val fb = (json["feedback"] as? JsonObject)?.s("blockReason").orEmpty()
            return ImgOut(error = if (fb.isNotBlank()) "A Gemini nem adott képet ($fb)." else "A Gemini válaszában nem volt kép.")
        }
    }

    /* ------------------------- 1.0.8: kép átgenerálása ------------------------- */

    /** Az átgenerálás eredménye: a kép bájtjai vagy a hiba, és hogy milyen úton készült. */
    class RegenOut(val bytes: ByteArray? = null, val error: String = "", val mode: String = "", val model: String = "")

    /**
     * A kép átgenerálásának magja: a forrásképből és az utasításból új képet készít. Ha a
     * szolgáltató a képet referenciaként átveszi (Gemini képmodellek, OpenAI gpt-image),
     * közvetlenül a képből indul ki; különben (vagy ha az nem sikerül) a kép leírásából +
     * az utasításból generál. A Festés panel és az AI-eszköz is ezt használja.
     */
    suspend fun regenerateBytes(src: File, instruction0: String, size0: String = "1024x1024", modelArg: String = ""): RegenOut = withContext(Dispatchers.IO) {
        val s = Db.settings.value
        if (!src.exists() || !src.isFile) return@withContext RegenOut(error = "Nem találom a képet: ${src.name}")
        if (src.length() > 8_000_000L) return@withContext RegenOut(error = "A kép túl nagy (max 8 MB) az átgeneráláshoz.")
        val bytes = src.readBytes()
        val mime = mimeOf(bytes)
        val instruction = instruction0.trim().ifBlank { "Készíts belőle egy szép, új változatot, a lényeg megőrzésével." }
        val t = Providers.resolveImage(s, modelArg)
        if (Providers.needsKey(t.preset.id) && t.apiKey.isBlank()) {
            return@withContext RegenOut(error = "Nincs API-kulcs a(z) ${t.preset.name} képszolgáltatóhoz, ezért nem tudok képet átgenerálni. A Beállítások → AI fülön lehet megadni a kulcsot, vagy ott másik kép szolgáltatót választani.")
        }
        val size = size0.ifBlank { "1024x1024" }
        val direct = t.geminiStyle || t.model.contains("gpt-image", ignoreCase = true)
        var out = ImgOut(error = "")
        var mode = ""
        if (direct) {
            out = if (t.geminiStyle) geminiImageEdit(t, instruction, bytes, mime) else openAiImageEdit(t, instruction, bytes, mime, size)
            if (out.bytes != null) mode = "a képet referenciaként adva"
        }
        if (out.bytes == null) {
            val desc = runCatching { describeImage(s, src, bytes, mime) }.getOrNull().orEmpty().ifBlank { "Egy kép: ${src.name}" }
            val prompt = "Készíts egy új képet erről a leírásról:\n$desc\n\nKért változtatás: $instruction"
            out = if (t.geminiStyle) geminiImage(t, prompt) else openAiImage(t, prompt, size)
            if (out.bytes != null) mode = "a kép leírása + az utasítás alapján"
        }
        val ob = out.bytes ?: return@withContext RegenOut(error = out.error.ifBlank { "A kép átgenerálása nem sikerült." }, model = "${t.preset.name} – ${t.model}")
        if (ob.isEmpty()) return@withContext RegenOut(error = "A képszolgáltató üres képet adott vissza.", model = "${t.preset.name} – ${t.model}")
        RegenOut(bytes = ob, mode = mode, model = "${t.preset.name} – ${t.model}")
    }

    /** Az átgenerált kép kiterjesztése a tényleges típusából. */
    fun regenExt(bytes: ByteArray): String = when (mimeOf(bytes)) { "image/jpeg" -> "jpg"; "image/webp" -> "webp"; "image/gif" -> "gif"; else -> "png" }

    private suspend fun regenerateImage(args: JsonObject, agentId: String, tc: ToolCtx): String = withContext(Dispatchers.IO) {
        val rel0 = args.s("path").trim()
        if (rel0.isEmpty()) return@withContext "Add meg a forrásképet (path)."
        val src = Db.resolveInWorkspace(agentId, rel0) ?: return@withContext "Érvénytelen útvonal: $rel0"
        if (!src.exists() || !src.isFile) return@withContext "Nem találom a képet: $rel0"
        val out = regenerateBytes(src, args.s("instruction"), args.s("size", "1024x1024"), args.s("model"))
        val ob = out.bytes ?: return@withContext out.error
        val ext = regenExt(ob)
        val omime = mimeOf(ob)
        val outRel0 = args.s("out_path").trim().ifBlank { src.nameWithoutExtension + "-regen." + ext }
        val rel = if (outRel0.contains('.')) {
            val base = outRel0.substringBeforeLast('.'); val e = outRel0.substringAfterLast('.').lowercase()
            if (e == "png" || e == "jpg" || e == "jpeg" || e == "webp") "$base.$ext" else outRel0
        } else outRel0
        val f = Db.resolveInWorkspace(agentId, rel) ?: return@withContext "Érvénytelen útvonal: $outRel0"
        f.parentFile?.mkdirs()
        f.writeBytes(ob)
        val relPath = runCatching { f.canonicalFile.relativeTo(Db.workspaceDir(agentId).canonicalFile).path }.getOrDefault(f.name)
        tc.attachment = Attachment(name = f.name, path = f.absolutePath, kind = "image", size = ob.size.toLong(), mime = omime)
        "Kép átgenerálva: ${f.name} (${ob.size} bájt, modell: ${out.model}, ${out.mode}). Elmentve a munkaterületre ($relPath), és a chatben is megjelenik. A Festés panelen tovább szerkeszthető vagy újra átgenerálható."
    }

    /** A kép leírása a beállított chat modell látásával (a kép data URL-ként megy a kérésben). */
    private fun describeImage(s: hu.treeai.android.model.Settings, f: File, bytes: ByteArray, mime: String): String {
        val dataUrl = "data:$mime;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        val ref = Providers.modelRef(Providers.presetOf(s).id, s.model)
        val res = Llm.complete(
            s, ref, "Kép leíró segéd", listOf(LlmMessage("user", "Írd le magyarul, részletesen és tömören, mi látható a képen: a fő alakok, a háttér, a színek, a hangulat, a stílus. Csak a leírást írd, semmi mást.", images = listOf(dataUrl))),
            emptyList()
        ) { }
        return res.text.trim()
    }
}
