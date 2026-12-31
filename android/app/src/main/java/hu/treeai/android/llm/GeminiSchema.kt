package hu.treeai.android.llm

import kotlinx.serialization.json.*

/**
 * A Gemini `parameters` mezője csak az OpenAPI 3.0 egy szűk részhalmazát fogadja.
 * Az MCP-eszközök JSON Schema-iból ezért rekurzívan csak az ismert kulcsokat tartjuk meg.
 */
object GeminiSchema {
    private val ALLOWED = setOf(
        "type", "format", "title", "description", "nullable", "enum", "items", "minItems", "maxItems",
        "properties", "required", "minProperties", "maxProperties", "minimum", "maximum", "minLength",
        "maxLength", "pattern", "example", "anyOf", "propertyOrdering", "default"
    )
    private val ALLOWED_TYPES = setOf("string", "number", "integer", "boolean", "array", "object")

    fun clean(schema: JsonElement?): JsonObject {
        val obj = schema as? JsonObject ?: return buildJsonObject { put("type", "object"); put("properties", buildJsonObject { }) }
        val out = cleanObject(obj)
        // A gyökérnek objektumnak kell lennie, különben a Gemini elutasítja.
        if (out["type"]?.jsonPrimitive?.contentOrNull != "object" && out["properties"] == null && out["anyOf"] == null) {
            return buildJsonObject {
                put("type", "object")
                put("properties", buildJsonObject { })
            }
        }
        return out
    }

    private fun cleanObject(obj: JsonObject): JsonObject = buildJsonObject {
        for ((key, value) in obj) {
            when {
                key == "type" -> {
                    if (value is JsonArray && value.any { it is JsonPrimitive && it.contentOrNull == "null" }) {
                        put("nullable", true)
                    }
                    val t = normalizeType(value)
                    if (t != null) put("type", t)
                }
                key == "nullable" -> {
                    val b = value.jsonPrimitiveOrNull()?.booleanOrNull
                    if (b != null) put("nullable", b)
                }
                key == "const" -> {
                    // A const-ot enum-má alakítjuk, ha a típus engedi.
                    val prim = value as? JsonPrimitive
                    if (prim != null && (prim.isString || prim.content == "true" || prim.content == "false" || prim.content.toDoubleOrNull() != null)) {
                        put("enum", JsonArray(listOf(value)))
                    }
                }
                key == "properties" -> {
                    val props = value as? JsonObject
                    if (props != null) {
                        put("properties", buildJsonObject {
                            for ((pk, pv) in props) {
                                if (pv is JsonObject) put(pk, cleanObject(pv))
                            }
                        })
                    }
                }
                key == "items" -> {
                    val it = value as? JsonObject
                    if (it != null) put("items", cleanObject(it)) else if (value is JsonArray) {
                        // tuple-séma: az első elemet vesszük
                        val first = value.firstOrNull() as? JsonObject
                        put("items", if (first != null) cleanObject(first) else buildJsonObject { put("type", "string") })
                    }
                }
                key == "anyOf" -> {
                    val arr = value as? JsonArray
                    if (arr != null) {
                        val parts = arr.filterIsInstance<JsonObject>().map { cleanObject(it) }
                        if (parts.isNotEmpty()) put("anyOf", JsonArray(parts))
                    }
                }
                key == "required" -> {
                    val arr = value as? JsonArray
                    if (arr != null) put("required", JsonArray(arr.filter { it is JsonPrimitive && it.isString }))
                }
                key == "enum" -> {
                    val arr = value as? JsonArray
                    if (arr != null) put("enum", JsonArray(arr.filter { it is JsonPrimitive }))
                }
                key == "default" || key == "example" -> {
                    if (value is JsonPrimitive) put(key, value)
                }
                key == "minimum" || key == "maximum" -> {
                    val n = (value as? JsonPrimitive)?.doubleOrNull
                    if (n != null) put(key, JsonPrimitive(n))
                }
                key == "minItems" || key == "maxItems" || key == "minLength" || key == "maxLength" ||
                    key == "minProperties" || key == "maxProperties" -> {
                    val n = (value as? JsonPrimitive)?.intOrNull
                    if (n != null) put(key, JsonPrimitive(n))
                }
                key in ALLOWED && value is JsonPrimitive -> put(key, value)
                // Minden más (additionalProperties, $schema, $defs, $ref, oneOf, allOf, not, patternProperties,
                // exclusiveMinimum, exclusiveMaximum, propertyNames, const stb.) kimarad.
            }
        }
    }

    /** A "type" lehet tömb is, pl. ["string","null"] → "string" + nullable=true. */
    private fun normalizeType(value: JsonElement): JsonPrimitive? {
        val prim = value as? JsonPrimitive ?: run {
            val arr = value as? JsonArray ?: return null
            val names = arr.filterIsInstance<JsonPrimitive>().mapNotNull { it.contentOrNull }
            val nonNull = names.firstOrNull { it != "null" && it in ALLOWED_TYPES }
            return nonNull?.let { JsonPrimitive(it) }
        }
        val t = prim.contentOrNull ?: return null
        return if (t in ALLOWED_TYPES) JsonPrimitive(t) else JsonPrimitive("string")
    }

    private fun JsonElement.jsonPrimitiveOrNull(): JsonPrimitive? = this as? JsonPrimitive
}
