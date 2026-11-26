package earth.snsx.nadi.q

import com.google.gson.JsonParser
import earth.snsx.nadi.data.AmanatQrPayload
import earth.snsx.nadi.data.NadiHash
import earth.snsx.nadi.data.NadiJson

/**
 * Amanat checkout QR codec. The payload is `AMANATPAY1.` followed by the
 * base64url-encoded UTF-8 JSON `{slug, amountPaise, merchant, mode:'QR'}`.
 * No signature is implied here: the app only pre-fills a payment, and the
 * server still validates the note payment and idempotency key.
 */
object AmanatPayCodec {
    const val PREFIX = "AMANATPAY1."

    fun isAmanatPayload(text: String): Boolean = text.trim().startsWith(PREFIX)

    fun parse(text: String): AmanatQrPayload {
        val raw = text.trim()
        require(isAmanatPayload(raw)) { "This is not an Amanat Pay QR code" }
        val json = String(NadiHash.unb64Url(raw.removePrefix(PREFIX)), Charsets.UTF_8)
        val map = NadiJson.map(JsonParser().parse(json))
        val slug = NadiJson.string(map, "slug")?.trim().takeUnless { it.isNullOrBlank() }
            ?: throw IllegalArgumentException("Amanat QR has no merchant slug")
        val merchant = NadiJson.string(map, "merchant")?.trim().takeUnless { it.isNullOrBlank() }
            ?: throw IllegalArgumentException("Amanat QR has no merchant name")
        val amountPaise = NadiJson.long(map, "amountPaise")
            ?: throw IllegalArgumentException("Amanat QR has no amount")
        require(amountPaise > 0) { "Amanat QR amount must be positive" }
        val mode = NadiJson.string(map, "mode") ?: "QR"
        require(mode.equals("QR", ignoreCase = true)) { "Only Amanat QR checkout is supported here" }
        val intentRef = NadiJson.string(map, "intentRef")?.trim().orEmpty()
        return AmanatQrPayload(slug = slug, amountPaise = amountPaise, merchant = merchant, mode = mode, intentRef = intentRef)
    }
}
