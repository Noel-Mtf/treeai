package hu.treeai.android
import hu.treeai.android.agent.Team
import org.junit.Assert.assertEquals
import org.junit.Test
class TeamTest {
    @Test fun statusLabelsAreHungarian() {
        assertEquals("Várakozik", Team.statusLabel("todo"))
        assertEquals("Folyamatban", Team.statusLabel("doing"))
        assertEquals("Kész", Team.statusLabel("done"))
        assertEquals("Hiba", Team.statusLabel("error"))
        assertEquals("egyéb", Team.statusLabel("egyéb"))
    }
}
