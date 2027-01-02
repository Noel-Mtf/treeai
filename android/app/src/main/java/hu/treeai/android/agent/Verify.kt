package hu.treeai.android.agent

import kotlinx.serialization.json.JsonObject

/**
 * 1.0.16 – önellenőrzés (a laptopos src/main/agent-runner.js verifyStep párja).
 *
 * Minden eszközhívás eredménye után megvizsgálja, hogy az eredmény sikeresnek látszik-e:
 *  - üres eredmény, „Ismeretlen eszköz”, „Hiba a(z) …”, „Engedély szükséges …” → hiba
 *  - a fájlíró eszközöknél (write_file / write_opened_file) azt is ellenőrzi, hogy a fájl valóban létezik
 *  - a kereső/olvasó eszközöknél a „Nincs találat” nem hiba
 * Hiba esetén az Engine a s.verifyRetries számig újrapróbálja (a hibaüzenetet megjegyzéssel látja el),
 * utána pedig figyelmeztet a végső válaszban.
 */
object Verify {
    data class Verdict(val ok: Boolean, val reason: String = "")

    /** Eszközök, amelyeknél a „nincs találat / nincs elem” természetes eredmény, nem hiba. */
    private val SOFT = setOf(
        "web_search", "fetch_url", "web_fetch", "read_file", "list_files", "search_files", "search_notes",
        "note_search", "kb_search", "fk_list", "fk_read", "memory_list", "undo_list", "macro_list",
        "task_list", "list_calendar_events", "list_pages", "list_archive", "list_apps", "list_projects",
        "list_project_files", "read_notifications", "team_board", "job_list", "opened_file", "read_opened_file",
        "get_location", "battery_status", "device_info"
    )

    fun check(tool: String, args: JsonObject, result: String, exists: (String) -> Boolean = { false }): Verdict {
        val r = result.trim()
        if (r.isEmpty()) return Verdict(false, "az eszköz üres eredményt adott")
        if (r.startsWith("Ismeretlen eszköz")) return Verdict(false, "ismeretlen eszköz: $tool")
        if (r.startsWith("Hiba a(z)") || r.startsWith("Hiba:")) return Verdict(false, r.lineSequence().first().take(180))
        if (r.startsWith("Engedély szükséges")) return Verdict(false, r.lineSequence().first().take(180))
        if (tool in SOFT) return Verdict(true)
        if (r.startsWith("Hiba") || r.startsWith("Nem sikerült") || r.startsWith("Érvénytelen") || r.startsWith("Nem találtam"))
            return Verdict(false, r.lineSequence().first().take(180))
        if (tool == "write_file" || tool == "write_opened_file") {
            if (r.contains("nem sikerült", true)) return Verdict(false, r.lineSequence().first().take(180))
            if (tool == "write_file") {
                val path = args.s("path")
                if (path.isNotBlank() && !exists(path)) return Verdict(false, "a fájl nem jött létre: $path")
            }
        }
        return Verdict(true)
    }
}
