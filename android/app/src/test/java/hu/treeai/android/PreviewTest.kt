package hu.treeai.android

import hu.treeai.android.fileio.Preview
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 1.0.8 – a beépített WebView előnézet (HTML/Markdown/SVG) és a Markdown→HTML alakító öntesztje. */
class PreviewTest {
    @Test fun kinds() {
        assertEquals(Preview.Kind.HTML, Preview.kind("index.html"))
        assertEquals(Preview.Kind.HTML, Preview.kind("old.HTM"))
        assertEquals(Preview.Kind.MARKDOWN, Preview.kind("README.md"))
        assertEquals(Preview.Kind.SVG, Preview.kind("logo.svg"))
        assertNull(Preview.kind("main.kt"))
        assertNull(Preview.kind("foto.png"))
        assertTrue(Preview.isPreviewable("jegyzet.markdown"))
        assertFalse(Preview.isPreviewable("data.json"))
        assertEquals("Markdown előnézet", Preview.label("a.md"))
    }

    @Test fun htmlPassesThrough() {
        val src = "<!doctype html><html><body><h1>Szia</h1><link rel=\"stylesheet\" href=\"style.css\"></body></html>"
        assertEquals(src, Preview.page(src, "index.html"))
    }

    @Test fun markdownHeadingsParagraphsAndInline() {
        val html = Preview.mdToHtml("# Cím\n\nEz **félkövér** és *dőlt* meg `kód` és ~~áthúzott~~.\n\n[Link](https://pelda.hu) és ![Kép](kepek/a.png)")
        assertTrue(html.contains("<h1>Cím</h1>"))
        assertTrue(html.contains("<strong>félkövér</strong>"))
        assertTrue(html.contains("<em>dőlt</em>"))
        assertTrue(html.contains("<code>kód</code>"))
        assertTrue(html.contains("<del>áthúzott</del>"))
        assertTrue(html.contains("<a href=\"https://pelda.hu\" target=\"_blank\" rel=\"noopener\">Link</a>"))
        assertTrue(html.contains("<img src=\"kepek/a.png\" alt=\"Kép\""))
    }

    @Test fun markdownCodeBlockIsEscapedAndNotFormatted() {
        val md = "Szöveg\n\n```kotlin\nval x = 1 < 2 && \"**nem félkövér**\"\n```\n\nUtána."
        val html = Preview.mdToHtml(md)
        assertTrue(html.contains("<pre><code class=\"lang-kotlin\">"))
        assertTrue(html.contains("val x = 1 &lt; 2 &amp;&amp; &quot;**nem félkövér**&quot;"))
        assertFalse(html.contains("<strong>nem félkövér</strong>"))
    }

    @Test fun markdownListsNestedAndOrdered() {
        val md = "- egy\n- kettő\n  - alpont\n  - alpont 2\n- három\n\n1. első\n2. második"
        val html = Preview.mdToHtml(md)
        assertTrue(html.contains("<ul><li>egy</li><li>kettő<ul><li>alpont</li><li>alpont 2</li></ul></li><li>három</li></ul>"))
        assertTrue(html.contains("<ol><li>első</li><li>második</li></ol>"))
    }

    @Test fun markdownTableAndAlignment() {
        val md = "| Név | Ár |\n|:---|---:|\n| Alma | 350 |\n| Körte | 420 |"
        val html = Preview.mdToHtml(md)
        assertTrue(html.contains("<table><thead><tr><th style=\"text-align:left\">Név</th><th style=\"text-align:right\">Ár</th></tr></thead>"))
        assertTrue(html.contains("<td style=\"text-align:left\">Alma</td><td style=\"text-align:right\">350</td>"))
        assertTrue(html.contains("</tbody></table>"))
    }

    @Test fun markdownQuoteRuleAndTaskList() {
        val md = "> Idézet **fontosan**\n\n---\n\n- [x] kész\n- [ ] nyitott"
        val html = Preview.mdToHtml(md)
        assertTrue(html.contains("<blockquote><p>Idézet <strong>fontosan</strong></p>\n</blockquote>"))
        assertTrue(html.contains("<hr>"))
        assertTrue(html.contains("☑</span> kész"))
        assertTrue(html.contains("☐</span> nyitott"))
    }

    @Test fun markdownDocumentHasCssAndEscapedTitle() {
        val doc = Preview.page("# Cím\n\nSzöveg", "jegy<zet>.md")
        assertTrue(doc.startsWith("<!doctype html>"))
        assertTrue(doc.contains("<title>jegy&lt;zet&gt;.md</title>"))
        assertTrue(doc.contains("pre { background:"))
        assertTrue(doc.contains("<h1>Cím</h1>"))
    }

    @Test fun svgDocumentCenters() {
        val svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"><circle cx=\"5\" cy=\"5\" r=\"4\"/></svg>"
        val doc = Preview.page(svg, "k.svg")
        assertTrue(doc.contains("<div class=\"wrap\"><svg"))
        assertTrue(doc.contains("<circle cx=\"5\" cy=\"5\" r=\"4\"/>"))
        assertNotNull(Preview.page("", "x.md"))
    }
}
