package hu.treeai.android

import hu.treeai.android.core.AppJson
import hu.treeai.android.remote.FsDoc
import hu.treeai.android.remote.RelayCrypto
import hu.treeai.android.sync.GroupChat
import hu.treeai.android.sync.GroupRooms
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * A csoportos chat hálózati rétegének (GroupRooms) JVM-tesztje: a Firestore helyett memóriabeli
 * [FakeStore] van, így a teljes folyamat (létrehozás, csatlakozás, üzenetváltás, szinkron,
 * eltávolítás, kódváltás, kilépés) úgy ellenőrizhető, ahogy élesben a Firestore-on át menne.
 */
class GroupRoomsTest {
    /** Memóriabeli Firestore: gyűjtemény-útvonal → (dokumentumazonosító → mezők). */
    class FakeStore : GroupChat.Store {
        val data = LinkedHashMap<String, LinkedHashMap<String, MutableMap<String, Any?>>>()
        var failNext = false
        override fun list(path: String): List<FsDoc> {
            if (failNext) { failNext = false; throw RuntimeException("Unable to resolve host: no network") }
            return (data[path] ?: emptyMap()).map { FsDoc(it.key, it.value.toMap()) }
        }
        override fun set(path: String, id: String, fields: Map<String, Any?>) {
            if (failNext) { failNext = false; throw RuntimeException("Unable to resolve host: no network") }
            data.getOrPut(path) { LinkedHashMap() }[id] = LinkedHashMap(fields)
        }
        override fun remove(path: String, id: String) {
            if (failNext) { failNext = false; throw RuntimeException("Unable to resolve host: no network") }
            data[path]?.remove(id)
            if (data[path]?.isEmpty() == true) data.remove(path)
        }
        fun doc(path: String, id: String): FsDoc? = data[path]?.get(id)?.let { FsDoc(id, it.toMap()) }
        fun ids(path: String): Set<String> = data[path]?.keys?.toSet() ?: emptySet()
    }

    private class Clock(var t: Long = 1_700_000_000_000L) {
        fun next(): Long { t += 1000; return t }
    }

    private fun assertGroupError(expectedPart: String, block: () -> Unit) {
        try {
            block()
            fail("Kivétel kellett volna: $expectedPart")
        } catch (e: GroupRooms.GroupError) {
            assertTrue("Várt szöveg: $expectedPart, kapott: ${e.message}", e.message.orEmpty().contains(expectedPart))
        }
    }

    @Test fun letrehozasFeltoltiATitkosítottSzobat() {
        val store = FakeStore(); val clock = Clock()
        val rooms = GroupRooms(store, clock = { clock.next() }, codeGen = { "ABCDEFGHJK" }, memberIdGen = { "mA" }, msgIdGen = { at -> "$at-000001" })
        val conv = rooms.create("Kirándulás", "Anna", "bit")
        assertEquals("group", conv.kind)
        assertEquals("ABCDEFGHJK", conv.groupCode)
        assertEquals(GroupChat.groupId("ABCDEFGHJK"), conv.groupId)
        assertEquals("mA", conv.memberId)
        assertTrue(conv.group!!.owner)
        assertEquals("Kirándulás", conv.title)
        assertEquals(listOf("mA"), conv.group!!.members.map { it.id })
        // a Firestore-ban: szoba, meta/info, members/mA (tulajdonos)
        val gid = GroupChat.groupId("ABCDEFGHJK")
        assertNotNull(store.doc("treeaiGroups", gid))
        val meta = store.doc("treeaiGroups/$gid/meta", "info")
        assertNotNull(meta)
        val plain = AppJson.parseToJsonElement(RelayCrypto.open(meta!!.str("enc")!!, GroupChat.key("ABCDEFGHJK"))).jsonObject
        assertEquals("Kirándulás", plain["name"]!!.jsonPrimitive.content)
        assertEquals("mA", plain["ownerMemberId"]!!.jsonPrimitive.content)
        val me = store.doc("treeaiGroups/$gid/members", "mA")
        assertNotNull(me)
        assertEquals("owner", me!!.str("role"))
        // a csoport titkosítva van: a nyílt név nem szerepel a nyers mezőkben
        assertFalse(meta.fields.values.any { it.toString().contains("Kirándulás") })
    }

    @Test fun csatlakozasRosszKoddalHibatAd() {
        val store = FakeStore(); val clock = Clock()
        val rooms = GroupRooms(store, clock = { clock.next() }, codeGen = { "ABCDEFGHJK" }, memberIdGen = { "mA" })
        assertGroupError(GroupChat.INVALID_CODE) { rooms.join("KMNPRSTUVW", "Béla", "bit") }
        assertGroupError(GroupChat.INVALID_CODE) { rooms.join("rövid", "Béla", "bit") }
    }

    @Test fun ketEszkozonUgyanazACsoportEsAzUzenetek() {
        val store = FakeStore(); val clock = Clock()
        val anna = GroupRooms(store, clock = { clock.next() }, codeGen = { "ABCDEFGHJK" }, memberIdGen = { "mA" }, msgIdGen = { at -> "$at-00000a" })
        val bela = GroupRooms(store, clock = { clock.next() }, codeGen = { "KMNPRSTUVW" }, memberIdGen = { "mB" }, msgIdGen = { at -> "$at-00000b" })
        var a = anna.create("Kirándulás", "Anna", "bit")
        // a kötőjel és a kis-nagybetű nem számít
        var b = bela.join("abcde-fghjk", "Béla", "bit")
        assertEquals(a.groupId, b.groupId)
        assertEquals("Kirándulás", b.title)
        assertEquals(2, b.group!!.members.size)
        assertTrue(b.group!!.members.any { it.id == "mA" && it.role == "owner" })
        assertTrue(b.group!!.members.any { it.id == "mB" && it.role == "member" })
        // Anna ír, Béla szinkronnal megkapja
        val (a2, msg) = anna.post(a, "Szia csoport!")
        assertTrue(msg.id.startsWith(GroupRooms.PREFIX))
        assertEquals("Anna", msg.senderName)
        a = a2
        b = bela.sync(b)
        val got = b.messages.last()
        assertEquals("Szia csoport!", got.content)
        assertEquals("Anna", got.senderName)
        assertEquals("mA", got.senderId)
        assertEquals("user", got.role)
        // Béla válaszol, Anna szinkronnal megkapja
        val (b2, _) = bela.post(b, "Szia Anna!")
        b = b2
        a = anna.sync(a)
        assertEquals("Szia Anna!", a.messages.last().content)
        assertEquals("Béla", a.messages.last().senderName)
        // a csoportban csak a saját tagja tud írni: mindkét oldal a 2 üzenetet látja, duplázódás nélkül
        a = anna.sync(a); b = bela.sync(b); a = anna.sync(a)
        assertEquals(listOf("Szia csoport!", "Szia Anna!"), a.messages.filter { it.role == "user" }.map { it.content })
        assertEquals(listOf("Szia csoport!", "Szia Anna!"), b.messages.filter { it.role == "user" }.map { it.content })
        // az üzenetek a Firestore-ban titkosítva vannak: a nyílt szöveg egyetlen mezőben sem szerepel
        val rawDocs = store.data["treeaiGroups/${a.groupId}/messages"]!!.values
        assertEquals(2, rawDocs.size)
        assertTrue(rawDocs.none { d -> d.values.any { it.toString().contains("Szia") } })
    }

    @Test fun uresUzenetEsAIValasz() {
        val store = FakeStore(); val clock = Clock()
        val rooms = GroupRooms(store, clock = { clock.next() }, codeGen = { "ABCDEFGHJK" }, memberIdGen = { "mA" }, msgIdGen = { at -> "$at-000001" })
        var a = rooms.create("Csoport", "Anna", "bit")
        assertGroupError("nem lehet üres") { rooms.post(a, "   ") }
        a = rooms.postAi(a, "Szia! Miben segíthetek?", "Bit")
        val last = a.messages.last()
        assertEquals("assistant", last.role)
        assertEquals("Bit", last.senderName)
        assertEquals("Szia! Miben segíthetek?", last.content)
        // a másik fél szinkronja AI-válaszként (assistant) látja
        val bela = GroupRooms(store, clock = { clock.next() }, codeGen = { "KMNPRSTUVW" }, memberIdGen = { "mB" })
        val b = bela.sync(bela.join("ABCDEFGHJK", "Béla", "bit"))
        assertTrue(b.messages.any { it.role == "assistant" && it.content == "Szia! Miben segíthetek?" && it.senderName == "Bit" })
    }

    @Test fun eltavolitasKilepesEsJogosultsagok() {
        val store = FakeStore(); val clock = Clock()
        val anna = GroupRooms(store, clock = { clock.next() }, codeGen = { "ABCDEFGHJK" }, memberIdGen = { "mA" })
        val bela = GroupRooms(store, clock = { clock.next() }, codeGen = { "KMNPRSTUVW" }, memberIdGen = { "mB" })
        var a = anna.create("Csoport", "Anna", "bit")
        var b = bela.join("ABCDEFGHJK", "Béla", "bit")
        // nem tulajdonos nem távolíthat el
        assertGroupError("tulajdonosa") { bela.removeMember(b, "mA") }
        // a tulajdonos eltávolítja Bélát
        a = anna.removeMember(a, "mB")
        assertEquals(listOf("mA"), a.group!!.members.map { it.id })
        assertTrue(store.ids("treeaiGroups/${a.groupId}/members").none { it == "mB" })
        b = bela.sync(b)
        assertTrue(b.group!!.removed)
        assertGroupError("Eltávolítottak") { bela.post(b, "még írnék") }
        // Béla újra csatlakozik, majd kilép
        b = bela.join("ABCDEFGHJK", "Béla", "bit")
        b = bela.leave(b)
        assertTrue(b.group!!.left)
        assertTrue(store.ids("treeaiGroups/${a.groupId}/members").none { it == "mB" })
        assertGroupError("Kiléptél") { bela.post(b, "szia") }
        // a szinkron a kilépés után már nem nyúl a szobához
        assertEquals(b.group!!.code, bela.sync(b).group!!.code)
        // a tulajdonos a saját magát nem távolíthatja el
        assertGroupError("Kilépés") { anna.removeMember(a, "mA") }
    }

    @Test fun kodvaltasAtallitjaATagokatEsMegtartjaAzElmenyt() {
        val store = FakeStore(); val clock = Clock()
        val codes = ArrayDeque(listOf("ABCDEFGHJK", "KMNPRSTUVW"))
        val anna = GroupRooms(store, clock = { clock.next() }, codeGen = { codes.removeFirst() }, memberIdGen = { "mA" }, msgIdGen = { at -> "$at-00000a" })
        val bela = GroupRooms(store, clock = { clock.next() }, codeGen = { "KMNPRSTUVW" }, memberIdGen = { "mB" }, msgIdGen = { at -> "$at-00000b" })
        var a = anna.create("Csoport", "Anna", "bit")
        var b = bela.join("ABCDEFGHJK", "Béla", "bit")
        a = anna.post(a, "első üzenet").first
        b = bela.sync(b)
        val oldGid = a.groupId
        // nem tulajdonos nem generálhat új kódot
        assertGroupError("tulajdonosa") { bela.rotate(b) }
        a = anna.rotate(a)
        assertEquals("KMNPRSTUVW", a.groupCode)
        assertEquals(GroupChat.groupId("KMNPRSTUVW"), a.groupId)
        // a régi szoba meta és üzenetei törlődtek, a tagok dokumentumában ott a titkosított „next”
        assertNull(store.doc("treeaiGroups/$oldGid/meta", "info"))
        assertTrue(store.ids("treeaiGroups/$oldGid/messages").isEmpty())
        val nextRaw = store.doc("treeaiGroups/$oldGid/members", "mB")!!.str("next")
        assertNotNull(nextRaw)
        val next = AppJson.parseToJsonElement(RelayCrypto.open(nextRaw!!, GroupChat.key("ABCDEFGHJK"))).jsonObject
        assertEquals("KMNPRSTUVW", next["code"]!!.jsonPrimitive.content)
        // az új szobában megvan a meta, mindkét tag és az átírt üzenet
        val newGid = a.groupId
        assertNotNull(store.doc("treeaiGroups/$newGid/meta", "info"))
        assertEquals(setOf("mA", "mB"), store.ids("treeaiGroups/$newGid/members"))
        assertEquals(1, store.ids("treeaiGroups/$newGid/messages").size)
        // Béla a régi kóddal szinkronizál → automatikusan átáll az új szobára, az üzenet megmarad
        b = bela.sync(b)
        assertEquals("KMNPRSTUVW", b.group!!.code)
        assertEquals(newGid, b.group!!.groupId)
        assertFalse(b.group!!.removed)
        assertTrue(b.messages.any { it.content == "első üzenet" })
        // az új szobában tovább tudnak beszélgetni
        b = bela.post(b, "itt vagyok").first
        a = anna.sync(a)
        assertEquals("itt vagyok", a.messages.last().content)
        assertEquals("Béla", a.messages.last().senderName)
    }

    @Test fun halozatiHibaNemDobEsAzUzenetJelzesreKerul() {
        val store = FakeStore(); val clock = Clock()
        val rooms = GroupRooms(store, clock = { clock.next() }, codeGen = { "ABCDEFGHJK" }, memberIdGen = { "mA" }, msgIdGen = { at -> "$at-000001" })
        val a = rooms.create("Csoport", "Anna", "bit")
        store.failNext = true
        val synced = rooms.sync(a)
        assertTrue(synced.group!!.error.contains("internetkapcsolat"))
        // a hiba után a következő szinkron újra rendben lefut
        val ok = rooms.sync(synced)
        assertEquals("", ok.group!!.error)
    }

    @Test fun aiMegszolitasSzabalyai() {
        assertTrue(GroupChat.aiTrigger("@Bit szia"))
        assertTrue(GroupChat.aiTrigger("@byte foglald össze"))
        assertTrue(GroupChat.aiTrigger("@ai segíts"))
        assertTrue(GroupChat.aiTrigger("/ai válaszolj"))
        assertFalse(GroupChat.aiTrigger("Szia csoport!"))
        assertFalse(GroupChat.aiTrigger("email@airbnb.com"))
    }
}
