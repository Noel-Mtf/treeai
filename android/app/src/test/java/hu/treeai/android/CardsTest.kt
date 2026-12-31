package hu.treeai.android

import hu.treeai.android.core.Cards
import hu.treeai.android.core.WeatherDay
import hu.treeai.android.core.WeatherNow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A chat-kártyák (diagram, időjárás, kosár-diszpécser) adatkezelésének tesztjei – 1.0.14. */
class CardsTest {
    @Test fun typeOfDistinguishesCardKinds() {
        assertEquals("chart", Cards.typeOf("""{"type":"chart","spec":{"type":"bar","title":"X","labels":["a"],"series":[{"name":"s","values":[1]}]}}"""))
        assertEquals("weather", Cards.typeOf("""{"type":"weather","place":{"label":"Budapest"}}"""))
        // a régi kosár-kártya JSON-jában nincs type mező → üres → kosár-kártya
        assertEquals("", Cards.typeOf("""{"groups":[],"itemCount":0}"""))
        assertEquals("", Cards.typeOf("nem json"))
    }

    @Test fun parseChartReadsSpecWrappedInCard() {
        val json = """{"type":"chart","spec":{"type":"line","title":"HUF árfolyam (EUR)","subtitle":"12.1. – 12.31. · Európai Központi Bank",
            "labels":["12.1.","12.2.","12.3."],"series":[{"name":"EUR (euró)","values":[0.0025,0.0026,0.00255]}],"yUnit":"1 HUF =","source":"ECB · frankfurter.dev"}}"""
        val spec = Cards.parseChart(json)
        assertNotNull(spec)
        spec!!
        assertEquals("line", spec.type)
        assertEquals("HUF árfolyam (EUR)", spec.title)
        assertEquals("12.1. – 12.31. · Európai Központi Bank", spec.subtitle)
        assertEquals(listOf("12.1.", "12.2.", "12.3."), spec.labels)
        assertEquals(1, spec.series.size)
        assertEquals("EUR (euró)", spec.series[0].name)
        assertEquals(listOf(0.0025, 0.0026, 0.00255), spec.series[0].values)
        assertEquals("1 HUF =", spec.unit)
        assertEquals("ECB · frankfurter.dev", spec.source)
    }

    @Test fun parseChartAcceptsBareSpecAndStringNumbers() {
        val spec = Cards.parseChart("""{"type":"bar","title":"Eladás","labels":["Jan","Feb"],"series":[{"name":"2026","values":["12","18,5"]}]}""")
        assertNotNull(spec)
        assertEquals("bar", spec!!.type)
        assertEquals(listOf(12.0, 18.5), spec.series[0].values)
        // a sima számokból álló sor is adatsor lesz
        val s2 = Cards.parseChart("""{"type":"pie","title":"Részesedés","labels":["A","B"],"series":[3,7]}""")
        assertNotNull(s2)
        assertEquals("pie", s2!!.type)
        assertEquals(listOf(3.0, 7.0), s2.series[0].values)
        assertEquals("Érték", s2.series[0].name)
    }

    @Test fun parseChartFillsMissingLabelsAndKeepsGaps() {
        val spec = Cards.parseChart("""{"type":"line","title":"T","labels":[],"series":[{"name":"s","values":[1,null,3]}]}""")
        assertNotNull(spec)
        assertEquals(listOf("1", "2", "3"), spec!!.labels)
        assertEquals(listOf(1.0, null, 3.0), spec.series[0].values)
    }

    @Test fun parseChartCapsToLastSixtyPoints() {
        val labels = (1..80).joinToString(",") { "\"$it\"" }
        val values = (1..80).joinToString(",") { it.toString() }
        val spec = Cards.parseChart("""{"type":"line","title":"Hosszú","labels":[$labels],"series":[{"name":"s","values":[$values]}]}""")
        assertNotNull(spec)
        assertEquals(Cards.MAX_LABELS, spec!!.labels.size)
        assertEquals("21", spec.labels.first())
        assertEquals("80", spec.labels.last())
        assertEquals(60, spec.series[0].values.size)
        assertEquals(21.0, spec.series[0].values.first())
    }

    @Test fun parseChartRejectsEmptyOrInvalid() {
        assertNull(Cards.parseChart("""{"type":"chart","spec":{"type":"line","title":"Üres","labels":["a"],"series":[]}}"""))
        assertNull(Cards.parseChart("""{"type":"weather"}"""))
        assertNull(Cards.parseChart("nem json"))
    }

    @Test fun chartCardRoundTrip() {
        val spec = Cards.parseChart("""{"type":"chart","spec":{"type":"line","title":"Teszt","labels":["a","b","c"],"series":[{"name":"s","values":[1,null,3]}],"unit":"Ft","source":"KSH"}}""")!!
        val back = Cards.parseChart(Cards.chartCard(spec))
        assertNotNull(back)
        assertEquals(spec.type, back!!.type)
        assertEquals(spec.title, back.title)
        assertEquals(spec.labels, back.labels)
        assertEquals(listOf(1.0, null, 3.0), back.series[0].values)
        assertEquals("Ft", back.unit)
        assertEquals("KSH", back.source)
    }

    @Test fun axisBoundsPadsAndBarsStartAtZero() {
        val line = Cards.parseChart("""{"type":"line","title":"L","labels":["a","b"],"series":[{"name":"s","values":[10,20]}]}""")!!
        val (lo, hi) = Cards.axisBounds(line)
        assertTrue(lo < 10.0)
        assertTrue(hi > 20.0)
        val bar = Cards.parseChart("""{"type":"bar","title":"B","labels":["a","b"],"series":[{"name":"s","values":[10,20]}]}""")!!
        assertEquals(0.0, Cards.axisBounds(bar).first, 0.0001)
        val flat = Cards.parseChart("""{"type":"line","title":"F","labels":["a"],"series":[{"name":"s","values":[5]}]}""")!!
        val (flo, fhi) = Cards.axisBounds(flat)
        assertTrue(flo < fhi)
    }

    @Test fun numberFormattingIsReadable() {
        assertEquals("366", Cards.fmtAxis(365.6))
        assertEquals("365,6", Cards.fmtAxis(365.6, 0.4))
        assertEquals("365,60", Cards.fmtAxis(365.6, 0.04))
        assertEquals("0,00251", Cards.fmtAxis(0.00251))
        assertEquals("1 234 568", Cards.fmtValue(1234567.89).replace(',', ' '))
        assertEquals("365.60", Cards.fmtRate(365.6, "HUF"))
        assertEquals("0.00250", Cards.fmtRate(0.0025, "EUR"))
        assertEquals("1.2346", Cards.fmtRate(1.23456, "USD"))
        assertEquals("–", Cards.fmtRate(null, "EUR"))
    }

    @Test fun weatherCodesHaveHungarianTextAndEmoji() {
        assertEquals("Derült", Cards.weatherDesc(0))
        assertEquals("☀️", Cards.weatherEmoji(0, true))
        assertEquals("🌙", Cards.weatherEmoji(0, false))
        assertEquals("Zivatar", Cards.weatherDesc(95))
        assertEquals("⛈️", Cards.weatherEmoji(95))
        assertEquals("Erős havazás", Cards.weatherDesc(75))
        assertEquals("Ismeretlen", Cards.weatherDesc(1234))
        assertEquals("Csütörtök", Cards.longDayName("2026-12-31"))
        assertEquals("12.31.", Cards.shortDate("2026-12-31"))
        assertEquals("euró", Cards.currencyName("EUR"))
        assertEquals("🇭🇺", Cards.currencyFlag("HUF"))
    }

    @Test fun weatherCardRoundTrip() {
        val json = Cards.weatherCard(
            place = "Budapest", lat = 47.5, lon = 19.04, updatedAt = "2026-12-31T17:30",
            current = WeatherNow(temp = 3.4, feels = 1.2, desc = "Derült", emoji = "🌙", humidity = 81, wind = 6.5, precip = 0.0, isDay = false),
            todayMin = -1.0, todayMax = 5.0, pop = 10, sunrise = "2026-12-31T07:28", sunset = "2026-12-31T16:02",
            daily = listOf(WeatherDay("2026-12-31", "Csütörtök", "Derült", "☀️", -1.0, 5.0, 10), WeatherDay("2027-01-01", "Péntek", "Eső", "🌧️", 0.0, 4.0, 70)),
            source = "Open-Meteo"
        )
        assertEquals("weather", Cards.typeOf(json))
        val w = Cards.parseWeather(json)
        assertNotNull(w)
        w!!
        assertEquals("Budapest", w.place)
        assertEquals("2026-12-31T17:30", w.updatedAt)
        assertEquals(3.4, w.current!!.temp, 0.001)
        assertEquals(1.2, w.current!!.feels!!, 0.001)
        assertEquals("Derült", w.current!!.desc)
        assertEquals("🌙", w.current!!.emoji)
        assertEquals(81, w.current!!.humidity)
        assertEquals(6.5, w.current!!.wind!!, 0.001)
        assertFalse(w.current!!.isDay)
        assertEquals(-1.0, w.todayMin!!, 0.001)
        assertEquals(5.0, w.todayMax!!, 0.001)
        assertEquals(10, w.pop)
        assertEquals("2026-12-31T07:28", w.sunrise)
        assertEquals(2, w.daily.size)
        assertEquals("Péntek", w.daily[1].long)
        assertEquals(70, w.daily[1].pop)
        assertFalse(w.demo)
        assertEquals("Open-Meteo", w.source)
        // más típusú kártyát nem értelmez időjárásként
        assertNull(Cards.parseWeather("""{"type":"chart"}"""))
        assertNull(Cards.parseWeather("nem json"))
    }

    @Test fun weatherCardParsesDemoFlagAndDefaults() {
        val w = Cards.parseWeather("""{"type":"weather","place":{"label":""},"current":{"temp":10,"desc":"Eső","emoji":"🌧️"},"daily":[{"date":"2027-01-02","desc":"Havazás","emoji":"🌨️","min":-3,"max":1}],"demo":true,"source":"minta"}""")
        assertNotNull(w)
        assertEquals("Pontos helyzeted", w!!.place)
        assertTrue(w.demo)
        assertEquals(10.0, w.current!!.temp, 0.001)
        assertEquals("Szombat", w.daily[0].long)
        assertEquals(-3.0, w.daily[0].min!!, 0.001)
    }

    @Test fun ratesChartSpecMatchesDesktopShape() {
        val dates = listOf("2026-12-01", "2026-12-02", "2026-12-03")
        val values = linkedMapOf("EUR" to listOf<Double?>(0.0025, null, 0.0026), "USD" to listOf<Double?>(0.0027, 0.0028, 0.0029))
        val spec = Cards.ratesChartSpec("HUF", dates, values)
        assertEquals("line", spec.type)
        assertEquals("HUF árfolyam (EUR, USD)", spec.title)
        assertEquals("12.1. – 12.3. · Európai Központi Bank", spec.subtitle)
        assertEquals(listOf("12.1.", "12.2.", "12.3."), spec.labels)
        assertEquals(listOf("EUR (euró)", "USD (amerikai dollár)"), spec.series.map { it.name })
        assertEquals(listOf(0.0025, null, 0.0026), spec.series[0].values)
        assertEquals("1 HUF =", spec.unit)
        assertEquals("ECB · frankfurter.dev", spec.source)
        // a kártyaként kiírt és visszaolvasott specifikáció ugyanaz marad
        val back = Cards.parseChart(Cards.chartCard(spec))!!
        assertEquals(spec.series.map { it.name }, back.series.map { it.name })
        assertEquals(spec.labels, back.labels)
        assertEquals("1 HUF =", back.unit)
    }

    @Test fun ratesMarkdownContainsTableRows() {
        val md = Cards.ratesMarkdown("HUF", linkedMapOf("EUR" to 0.0025, "USD" to 0.0027), mapOf("EUR" to 1.23, "USD" to -0.5))
        assertTrue(md.contains("| 1 HUF | 🇪🇺 EUR | 0.00250 | +1.23% |"))
        assertTrue(md.contains("| 1 HUF | 🇺🇸 USD | 0.00270 | -0.50% |"))
        assertTrue(md.lines().first().startsWith("| Átváltás |"))
        // változás nélkül is működik
        val md2 = Cards.ratesMarkdown("EUR", linkedMapOf("HUF" to 365.6))
        assertTrue(md2.contains("| 1 EUR | 🇭🇺 HUF | 365.60 | – |"))
    }
}
