package hu.treeai.android
import hu.treeai.android.agent.Verify
import hu.treeai.android.core.AppJson
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
class VerifyTest {
    private fun args(json: String = "{}"): JsonObject = AppJson.parseToJsonElement(json) as JsonObject
    @Test fun emptyResultIsFailure() {
        val v = Verify.check("write_file", args(), "   ")
        assertFalse(v.ok)
        assertTrue(v.reason.contains("üres"))
    }
    @Test fun errorPrefixesAreFailures() {
        assertFalse(Verify.check("write_file", args(), "Ismeretlen eszköz: write_file").ok)
        assertFalse(Verify.check("write_file", args(), "Hiba a(z) write_file eszköz futtatásakor: nincs hely").ok)
        assertFalse(Verify.check("send_sms", args(), "Engedély szükséges ehhez: send_sms").ok)
        assertFalse(Verify.check("read_file", args(), "Hiba: a fájl nem olvasható").ok)
        assertFalse(Verify.check("note_list", args(), "Nem sikerült elérni a fájlt").ok)
    }
    @Test fun softToolsTreatNoResultAsSuccess() {
        assertTrue(Verify.check("web_search", args(), "Nincs találat.").ok)
        assertTrue(Verify.check("list_files", args(), "Nincs fájl a mappában.").ok)
        assertTrue(Verify.check("team_board", args(), "A tábla üres.").ok)
    }
    @Test fun writeFileMustExistAfterwards() {
        val a = args("""{"path":"jegyzet.txt"}""")
        val missing = Verify.check("write_file", a, "Írtam: jegyzet.txt (12 bájt)", exists = { false })
        assertFalse(missing.ok)
        assertTrue(missing.reason.contains("nem jött létre"))
        val ok = Verify.check("write_file", a, "Írtam: jegyzet.txt (12 bájt)", exists = { it == "jegyzet.txt" })
        assertTrue(ok.ok)
    }
    @Test fun writeFileFailureMessageIsCaught() {
        val a = args("""{"path":"jegyzet.txt"}""")
        val v = Verify.check("write_file", a, "Nem sikerült a fájl írása", exists = { true })
        assertFalse(v.ok)
    }
    @Test fun normalToolSuccess() {
        assertTrue(Verify.check("get_location", args(), "Budapest, 47.5, 19.0").ok)
        assertTrue(Verify.check("note_add", args(), "Elmentve").ok)
    }
}
