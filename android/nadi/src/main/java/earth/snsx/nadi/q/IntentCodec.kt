package earth.snsx.nadi.q

import com.google.gson.JsonParser
import earth.snsx.nadi.data.NadiHash
import earth.snsx.nadi.data.NadiJson

data class DecodedIntent(
    val payments: List<Map<String, Any?>>,
    val payerPublicKey: String,
)

/**
 * NADIWEB1 interop codec. The checksum covers the exact UTF-8 JSON bytes that
 * are base64url-encoded, matching the browser client's encode/read functions.
 */
object NadiIntentCodec {
    private const val PREFIX = "NADIWEB1."

    fun encode(payments: List<Map<String, Any?>>, payerPublicKeyB64: String): String {
        val raw = NadiJson.encode(mapOf("ps" to payments, "k" to payerPublicKeyB64))
        val bytes = raw.toByteArray(Charsets.UTF_8)
        return PREFIX + NadiHash.sha256(bytes).take(8) + "." + NadiHash.b64Url(bytes)
    }

    fun decode(code: String): DecodedIntent {
        require(code.startsWith(PREFIX)) { "This is not a Nadi payment code" }
        val rest = code.removePrefix(PREFIX)
        val dot = rest.indexOf('.')
        require(dot > 0) { "Malformed payment code" }
        val check = rest.substring(0, dot)
        val payload = rest.substring(dot + 1)
        val bytes = NadiHash.unb64Url(payload)
        require(NadiHash.sha256(bytes).take(8) == check) { "Payment code checksum failed" }
        val root = NadiJson.map(JsonParser().parse(String(bytes, Charsets.UTF_8)))
        val rawPayments = root["ps"] as? List<*> ?: listOfNotNull(root["p"])
        val payments = rawPayments.mapNotNull { it as? Map<String, Any?> }
        require(payments.isNotEmpty()) { "Unsupported payment code" }
        require(payments.all { it["kind"] == "nadi-payment" && NadiJson.long(it, "v") == 1L }) {
            "Unsupported payment code"
        }
        val publicKey = root["k"] as? String
        require(!publicKey.isNullOrBlank()) { "Payment code has no payer key" }
        return DecodedIntent(payments, publicKey)
    }
}
