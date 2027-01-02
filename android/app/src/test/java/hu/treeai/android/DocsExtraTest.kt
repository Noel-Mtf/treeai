package hu.treeai.android

import hu.treeai.android.studio.DocsExtra
import org.junit.Assert.assertTrue
import org.junit.Test

class DocsExtraTest {
    private val magyar = "Őszi űrlap"

    @Test fun chartHtml_svgLabelsAndHungarianValues() {
        val html = DocsExtra.chartHtml("Diagram $magyar", listOf("Alma", "Körte"), listOf(1.5, 20.0), "bar")
        assertTrue(html.contains("<svg"))
        assertTrue(html.contains("Alma"))
        assertTrue(html.contains("Körte"))
        assertTrue(html.contains("1,5"))
        assertTrue(html.contains("Diagram $magyar"))
    }

    @Test fun chartHtml_lineKindPolylineWithSpaces() {
        val html = DocsExtra.chartHtml("Vonal", listOf("A", "B"), listOf(2.0, 4.0), "line", 560, 340)
        assertTrue(html.contains("<polyline"))
        assertTrue(html.contains("points=\"") && html.contains(" "))
        assertTrue(html.contains("<circle"))
    }
    @Test fun shapeHtml_containsSvgAndHungarianInputElsewhereSafe() {
        val html = DocsExtra.shapeHtml("ellipse", "#3b82f6", 120)
        assertTrue(html.contains("<svg"))
        assertTrue(html.contains("ellipse"))
    }

    @Test fun smartArtHtml_preservesStepOrderAndSpecialCharacters() {
        val html = DocsExtra.smartArtHtml(listOf("Őrség", "űrlap", "Kész"), "flow")
        assertTrue(html.indexOf("Őrség") < html.indexOf("űrlap"))
        assertTrue(html.indexOf("űrlap") < html.indexOf("Kész"))
        assertTrue(html.contains("doc-smart-step"))
    }

    @Test fun equationHtml_fractionAndUnknownCommand() {
        val html = DocsExtra.equationHtml("\\frac{1}{2} + \\ismeretlen + \\alpha + x^2_ű")
        assertTrue(html.contains("doc-eq-frac"))
        assertTrue(html.contains("<span>1</span>"))
        assertTrue(html.contains("<span>2</span>"))
        assertTrue(html.contains("\\ismeretlen"))
        assertTrue(html.contains("α"))
        assertTrue(html.contains("ű"))
        assertTrue(html.contains("<sup>2</sup>"))
    }

    @Test fun compareHtml_marksChangedWordAndHungarianText() {
        val html = DocsExtra.compareHtml("<p>A zöld alma</p>", "<p>A piros alma $magyar</p>")
        assertTrue(html.contains("<del>zöld</del>"))
        assertTrue(html.contains("<ins>piros</ins>"))
        assertTrue(html.contains(magyar))
        assertTrue(html.contains("szó változott"))
    }

    @Test fun textboxHtml_escapesAndKeepsHungarianText() {
        val html = DocsExtra.textboxHtml("$magyar <fontos>", border = true, background = "#ffffff", widthPx = 320)
        assertTrue(html.contains("doc-txbox"))
        assertTrue(html.contains("$magyar"))
        assertTrue(html.contains("&lt;fontos&gt;"))
    }
}
