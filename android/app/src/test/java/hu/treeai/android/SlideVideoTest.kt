package hu.treeai.android

import hu.treeai.android.studio.SlideVideo
import org.junit.Assert.assertEquals
import org.junit.Test

class SlideVideoTest {
    @Test fun framePlanUresDiasorUres() {
        assertEquals(emptyList<Int>(), SlideVideo.framePlan(0))
        assertEquals(emptyList<Int>(), SlideVideo.framePlan(-2, 12, 2))
    }

    @Test fun framePlanMindenDiaAzonosIdeigTart() {
        val frames = SlideVideo.framePlan(slideCount = 3, fps = 2, secondsPerSlide = 2)
        assertEquals(12, frames.size)
        assertEquals(listOf(0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2), frames)
    }

    @Test fun framePlanTailAzUtolsotIsmetli() {
        assertEquals(listOf(0, 0, 1, 1, 1), SlideVideo.framePlan(2, fps = 2, secondsPerSlide = 1, tailFrames = 1))
    }

    @Test fun framePlanErvenytelenIdoUres() {
        assertEquals(emptyList<Int>(), SlideVideo.framePlan(2, fps = 0, secondsPerSlide = 1))
        assertEquals(emptyList<Int>(), SlideVideo.framePlan(2, fps = 2, secondsPerSlide = 0))
    }

    @Test fun encoderDimensionTizenhatTobbszorose() {
        assertEquals(16, SlideVideo.encoderDimension(1))
        assertEquals(16, SlideVideo.encoderDimension(16))
        assertEquals(32, SlideVideo.encoderDimension(17))
        assertEquals(1280, SlideVideo.encoderDimension(1280))
        assertEquals(1296, SlideVideo.encoderDimension(1281))
    }
}
