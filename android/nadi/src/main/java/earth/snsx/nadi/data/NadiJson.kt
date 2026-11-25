package earth.snsx.nadi.data

import com.google.gson.Gson
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive

/** Conversions between Gson trees and the plain Map/List types used for canonical signing. */
object NadiJson {
    val gson: Gson = Gson()

    fun value(element: JsonElement?): Any? = when {
        element == null || element.isJsonNull -> null
        element.isJsonPrimitive -> primitive(element.asJsonPrimitive)
        element.isJsonArray -> element.asJsonArray.map { value(it) }
        element.isJsonObject -> element.asJsonObject.entrySet()
            .associate { (key, v) -> key to value(v) }
        else -> null
    }

    private fun primitive(p: JsonPrimitive): Any = when {
        p.isBoolean -> p.asBoolean
        p.isString -> p.asString
        p.isNumber -> {
            val raw = p.asString
            if (raw.contains('.') || raw.contains('e') || raw.contains('E')) p.asDouble else p.asLong
        }
        else -> p.asString
    }

    fun map(element: JsonElement?): Map<String, Any?> = value(element) as? Map<String, Any?> ?: emptyMap()

    fun list(element: JsonElement?): List<Any?> = value(element) as? List<Any?> ?: emptyList()

    fun objectList(element: JsonElement?): List<Map<String, Any?>> =
        list(element).mapNotNull { it as? Map<String, Any?> }

    fun objectListAny(value: Any?): List<Map<String, Any?>> =
        (value as? List<*>)?.mapNotNull { it as? Map<String, Any?> } ?: emptyList()

    fun string(map: Map<String, Any?>, key: String): String? = map[key] as? String

    fun long(map: Map<String, Any?>, key: String): Long? = when (val v = map[key]) {
        is Number -> v.toLong()
        is String -> v.toLongOrNull()
        else -> null
    }

    fun bool(map: Map<String, Any?>, key: String): Boolean = map[key] == true ||
        (map[key] as? String)?.equals("true", ignoreCase = true) == true

    fun nested(map: Map<String, Any?>, key: String): Map<String, Any?> = map[key] as? Map<String, Any?> ?: emptyMap()

    fun nestedList(map: Map<String, Any?>, key: String): List<Map<String, Any?>> =
        (map[key] as? List<*>)?.mapNotNull { it as? Map<String, Any?> } ?: emptyList()

    /**
     * Build a concrete Gson tree from plain Kotlin values. Retrofit rejects
     * `Map<String, Any?>` request bodies because they compile to `Map<String, *>`,
     * so every API body is sent as a JsonObject instead.
     */
    fun element(value: Any?): JsonElement = when (value) {
        null -> JsonNull.INSTANCE
        is JsonElement -> value
        is Boolean -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        is String -> JsonPrimitive(value)
        is Char -> JsonPrimitive(value.toString())
        is Map<*, *> -> JsonObject().apply {
            value.forEach { (key, item) -> add(key.toString(), element(item)) }
        }
        is Iterable<*> -> JsonArray().apply { value.forEach { add(element(it)) } }
        is Array<*> -> JsonArray().apply { value.forEach { add(element(it)) } }
        else -> JsonPrimitive(value.toString())
    }

    fun obj(value: Map<String, Any?>): JsonObject = element(value).asJsonObject

    fun body(vararg pairs: Pair<String, Any?>): JsonObject = obj(mapOf(*pairs))

    fun encode(value: Any?): String = element(value).toString()
}
