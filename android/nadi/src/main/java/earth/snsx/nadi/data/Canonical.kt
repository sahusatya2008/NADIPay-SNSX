package earth.snsx.nadi.data

import java.security.MessageDigest
import java.util.Base64

/**
 * Deterministic JSON, byte-for-byte compatible with the TypeScript
 * `stableStringify` used by the Nadi web client and Node core.
 *
 * Objects are sorted by key, undefined/null-like entries are omitted, arrays
 * keep their order and integral numbers are emitted without quotes or decimals.
 */
object Canonical {
    fun stringify(value: Any?): String = buildString { appendValue(value) }

    private fun StringBuilder.appendValue(value: Any?) {
        when (value) {
            null -> append("null")
            is String -> appendQuoted(value)
            is Boolean -> append(if (value) "true" else "false")
            is Byte, is Short, is Int, is Long -> append(value.toString())
            is Double -> {
                require(!value.isNaN() && !value.isInfinite()) { "non-finite number is not valid JSON" }
                require(value == Math.floor(value) && value <= Long.MAX_VALUE && value >= Long.MIN_VALUE) {
                    "Nadi canonical JSON only supports integral numbers"
                }
                append(value.toLong().toString())
            }
            is Float -> appendValue(value.toDouble())
            is Map<*, *> -> {
                append('{')
                val keys = value.keys.mapNotNull { it as? String }.sorted()
                var first = true
                for (key in keys) {
                    if (!value.containsKey(key)) continue
                    if (!first) append(',')
                    first = false
                    appendQuoted(key)
                    append(':')
                    appendValue(value[key])
                }
                append('}')
            }
            is Iterable<*> -> {
                append('[')
                var first = true
                for (item in value) {
                    if (!first) append(',')
                    first = false
                    appendValue(item)
                }
                append(']')
            }
            else -> throw IllegalArgumentException("cannot canonicalize ${value.javaClass.name}")
        }
    }

    private fun StringBuilder.appendQuoted(text: String) {
        append('"')
        for (char in text) {
            when (char) {
                '"' -> append("\\\"")
                '\\' -> append("\\\\")
                '\b' -> append("\\b")
                '\u000C' -> append("\\f")
                '\n' -> append("\\n")
                '\r' -> append("\\r")
                '\t' -> append("\\t")
                else -> if (char.code < 0x20) {
                    append("\\u")
                    append(char.code.toString(16).padStart(4, '0'))
                } else {
                    append(char)
                }
            }
        }
        append('"')
    }
}

object NadiHash {
    fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    fun sha256(text: String): String = sha256(text.toByteArray(Charsets.UTF_8))

    fun b64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    fun b64Url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun unb64(text: String): ByteArray = Base64.getDecoder().decode(text)

    fun unb64Url(text: String): ByteArray = Base64.getUrlDecoder().decode(
        text.replace('-', '+').replace('_', '/') + "=".repeat((4 - text.length % 4) % 4),
    )
}
