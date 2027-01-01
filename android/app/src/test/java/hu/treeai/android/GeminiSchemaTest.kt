package hu.treeai.android

import hu.treeai.android.llm.GeminiSchema
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A Gemini csak az OpenAPI 3.0-s séma szűk részhalmazát fogadja el: az MCP-eszközök
 * JSON Schema kulcsai közül a nem támogatottakat (propertyNames, exclusiveMinimum, const,
 * $ref, oneOf, $defs, additionalProperties, $schema …) el kell dobni, különben HTTP 400.
 */
class GeminiSchemaTest {
    private val allowed = setOf(
        "type", "format", "title", "description", "nullable", "enum", "items", "minItems", "maxItems",
        "properties", "required", "minProperties", "maxProperties", "minimum", "maximum", "minLength",
        "maxLength", "pattern", "example", "anyOf", "propertyOrdering", "default"
    )

    private fun clean(s: String): JsonObject = GeminiSchema.clean(Json.parseToJsonElement(s))

    /** Séma-kulcsok összegyűjtése; a "properties" alatti nevek tulajdonságnevek, nem kulcsok. */
    private fun collectKeys(o: JsonObject, out: MutableSet<String>) {
        for ((k, v) in o) {
            if (k == "properties" && v is JsonObject) {
                for ((_, pv) in v) if (pv is JsonObject) collectKeys(pv, out)
                continue
            }
            out.add(k)
            when (v) {
                is JsonObject -> collectKeys(v, out)
                is kotlinx.serialization.json.JsonArray -> v.forEach { if (it is JsonObject) collectKeys(it, out) }
                else -> {}
            }
        }
    }

    @Test fun stripsUnsupportedTopLevelKeys() {
        val out = clean(
            """{"${'$'}schema":"https://json-schema.org/draft/2020-12/schema","type":"object","${'$'}defs":{"x":{"type":"string"}},
               "additionalProperties":false,"properties":{"a":{"type":"string","const":"x"}},"required":["a"]}"""
        )
        assertFalse(out.containsKey("\$schema"))
        assertFalse(out.containsKey("\$defs"))
        assertFalse(out.containsKey("additionalProperties"))
        assertEquals("object", out["type"]!!.jsonPrimitive.content)
        assertTrue(out["properties"]!!.jsonObject.containsKey("a"))
    }

    @Test fun nestedUnsupportedKeysRemovedRecursively() {
        val out = clean(
            """{"type":"object","properties":{
                 "obj":{"type":"object","propertyNames":{"pattern":"^[a-z]+$"},"additionalProperties":{"type":"string"},
                        "properties":{"n":{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":10}}},
                 "ref":{"${'$'}ref":"#/${'$'}defs/x"},
                 "one":{"oneOf":[{"type":"string"},{"type":"number"}]},
                 "all":{"allOf":[{"type":"string"}]},
                 "tag":{"type":"string","const":"abc"},
                 "list":{"type":"array","items":{"type":"object","properties":{"v":{"type":"integer","exclusiveMinimum":1}},"additionalProperties":false}}
               }}"""
        )
        val keys = HashSet<String>()
        collectKeys(out, keys)
        val forbidden = listOf(
            "propertyNames", "exclusiveMinimum", "exclusiveMaximum", "\$ref", "oneOf", "allOf", "const",
            "additionalProperties", "\$defs", "\$schema"
        )
        for (f in forbidden) assertFalse("tiltott kulcs maradt: $f", keys.contains(f))
        for (k in keys) assertTrue("ismeretlen kulcs maradt: $k", allowed.contains(k))
        // a támogatott rész megmaradt
        val props = out["properties"]!!.jsonObject
        val n = props["obj"]!!.jsonObject["properties"]!!.jsonObject["n"]!!.jsonObject
        assertEquals("number", n["type"]!!.jsonPrimitive.content)
        val item = props["list"]!!.jsonObject["items"]!!.jsonObject
        assertEquals("integer", item["properties"]!!.jsonObject["v"]!!.jsonObject["type"]!!.jsonPrimitive.content)
        // a csak nem támogatott kulcsokból álló séma üres objektummá válik, de nem tűnik el
        assertTrue(props.containsKey("one"))
    }

    @Test fun typeArrayNormalized() {
        val out = clean("""{"type":["string","null"],"description":"lehet null is"}""")
        val t = out["type"]!!.jsonPrimitive.content
        assertTrue("típus: $t", t == "string" || t == "object")
        if (out.containsKey("nullable")) assertTrue(out["nullable"]!!.jsonPrimitive.content == "true")
    }

    @Test fun keepsAllowedKeysVerbatim() {
        val out = clean(
            """{"type":"object","title":"Cím","description":"Leírás","properties":{
                 "q":{"type":"string","description":"Keresés","minLength":1,"maxLength":100,"pattern":"^.+$","default":"alma","enum":["alma","körte"]},
                 "lim":{"type":"integer","minimum":1,"maximum":50,"example":10}
               },"required":["q"],"minProperties":1,"maxProperties":5}"""
        )
        assertEquals("Cím", out["title"]!!.jsonPrimitive.content)
        val q = out["properties"]!!.jsonObject["q"]!!.jsonObject
        assertEquals("alma", q["default"]!!.jsonPrimitive.content)
        assertEquals(2, q["enum"]!!.jsonArray.size)
        assertEquals(50.0, out["properties"]!!.jsonObject["lim"]!!.jsonObject["maximum"]!!.jsonPrimitive.content.toDouble(), 0.0001)
    }

    @Test fun nullSchemaGivesEmptyObject() {
        val out = GeminiSchema.clean(null)
        assertEquals("object", out["type"]!!.jsonPrimitive.content)
        assertTrue(out["properties"]!!.jsonObject.isEmpty())
    }

    @Test fun anyOfKeptAndUnknownRootKeysDropped() {
        val out = clean(
            """{"anyOf":[{"type":"string","const":"x"},{"type":"integer","exclusiveMinimum":0}],"propertyOrdering":["a","b"],"properties":{"a":{"type":"string"},"b":{"type":"string"}}}"""
        )
        assertEquals(2, out["anyOf"]!!.jsonArray.size)
        // az anyOf ágain belül is megtisztítva
        assertFalse(out["anyOf"].toString().contains("exclusiveMinimum"))
        assertFalse(out["anyOf"].toString().contains("const"))
        // az ismeretlen, nem támogatott kulcsok kimaradnak (a propertyOrdering nem kötelező)
        assertFalse(out.containsKey("propertyOrdering"))
        assertEquals("string", out["properties"]!!.jsonObject["a"]!!.jsonObject["type"]!!.jsonPrimitive.content)
    }
}
