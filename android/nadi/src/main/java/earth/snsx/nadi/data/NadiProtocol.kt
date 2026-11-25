package earth.snsx.nadi.data

import earth.snsx.nadi.security.NadiKeyManager

object NadiProtocol {
    data class Check(val ok: Boolean, val reason: String? = null)

    private const val CERT_DOMAIN = "nadi-cert-id-v1"
    private const val PAYMENT_DOMAIN = "nadi-payment-id-v1"

    private fun profileLimit(profile: String?): Long = when (profile) {
        "rbi-offline" -> 50_000
        "upi-lite" -> 100_000
        else -> -1
    }

    private fun unsignedCert(cert: Map<String, Any?>): Map<String, Any?> =
        cert.toMutableMap().apply { remove("id"); remove("sig") }

    private fun unsignedPayment(payment: Map<String, Any?>): Map<String, Any?> =
        payment.toMutableMap().apply { remove("id"); remove("payerSig") }

    fun certId(unsigned: Map<String, Any?>): String =
        NadiHash.sha256(Canonical.stringify(unsigned + ("domain" to CERT_DOMAIN)))

    fun paymentId(unsigned: Map<String, Any?>): String =
        NadiHash.sha256(Canonical.stringify(unsigned + ("domain" to PAYMENT_DOMAIN)))

    fun verifyCertificate(
        cert: Map<String, Any?>,
        issuerPublicKeyB64: String,
        issuerKeyId: String?,
        now: Long = System.currentTimeMillis(),
    ): Check {
        if (NadiJson.long(cert, "v") != 1L || NadiJson.string(cert, "kind") != "nadi-cert") {
            return Check(false, "Malformed certificate")
        }
        val value = NadiJson.long(cert, "value") ?: return Check(false, "Invalid note value")
        if (value <= 0) return Check(false, "Invalid note value")
        val expiresAt = NadiJson.long(cert, "expiresAt") ?: return Check(false, "Malformed certificate")
        if (expiresAt <= now) return Check(false, "This note has expired")
        val issuedAt = NadiJson.long(cert, "issuedAt") ?: return Check(false, "Malformed certificate")
        if (issuedAt > now + 60_000) return Check(false, "Note is not valid yet")
        val profile = NadiJson.string(cert, "profile")
        val limit = profileLimit(profile)
        if (limit < 0) return Check(false, "Unknown note profile")
        if (value > limit) return Check(false, "Note exceeds the per-transaction limit")
        if (certId(unsignedCert(cert)) != NadiJson.string(cert, "id")) {
            return Check(false, "Certificate id mismatch")
        }
        if (issuerKeyId != null && issuerKeyId != NadiJson.string(cert, "issuer")) {
            return Check(false, "Unknown certificate issuer")
        }
        val signature = NadiJson.string(cert, "sig") ?: return Check(false, "Issuer signature invalid")
        val valid = try {
            NadiKeyManager.verifyCanonical(
                signature,
                Canonical.stringify(unsignedCert(cert)),
                issuerPublicKeyB64,
            )
        } catch (e: Exception) {
            false
        }
        return if (valid) Check(true) else Check(false, "Issuer signature invalid")
    }

    /** Full offline acceptance check, mirroring the browser risk evaluator. */
    fun verifyPayment(
        payment: Map<String, Any?>,
        payerPublicKeyB64: String,
        issuerPublicKeyB64: String,
        issuerKeyId: String?,
        spentIds: Set<String>,
        now: Long = System.currentTimeMillis(),
        perTxnPaise: Long = 50_000,
    ): PaymentEvaluation {
        val reasons = mutableListOf<String>()
        var confidence = 0.62

        if (NadiJson.long(payment, "v") != 1L || NadiJson.string(payment, "kind") != "nadi-payment") {
            return PaymentEvaluation(false, listOf("Unsupported payment code"), 0.0)
        }
        val cert = NadiJson.nested(payment, "token")
        if (NadiKeyManager.keyIdOf(payerPublicKeyB64) != NadiJson.string(cert, "payer")) {
            return PaymentEvaluation(false, listOf("Device key does not match the note's payer binding"), 0.0)
        }
        val certCheck = verifyCertificate(cert, issuerPublicKeyB64, issuerKeyId, now)
        if (!certCheck.ok) {
            return PaymentEvaluation(false, listOf(certCheck.reason ?: "Certificate invalid"), 0.0)
        }
        if (paymentId(unsignedPayment(payment)) != NadiJson.string(payment, "id")) {
            return PaymentEvaluation(false, listOf("Payment id mismatch"), 0.0)
        }
        val signature = NadiJson.string(payment, "payerSig") ?: return PaymentEvaluation(
            false, listOf("Payer signature invalid"), 0.0,
        )
        val sigOk = try {
            NadiKeyManager.verifyCanonical(
                signature,
                Canonical.stringify(unsignedPayment(payment)),
                payerPublicKeyB64,
            )
        } catch (e: Exception) {
            false
        }
        if (!sigOk) return PaymentEvaluation(false, listOf("Payer signature invalid"), 0.0)

        val amount = NadiJson.long(payment, "amount") ?: 0
        if (amount != NadiJson.long(cert, "value")) {
            return PaymentEvaluation(false, listOf("Amount does not match the note's face value"), 0.0)
        }
        if (amount <= 0 || amount > perTxnPaise) {
            return PaymentEvaluation(false, listOf("Amount exceeds the offline per-transaction limit"), 0.0)
        }
        val noteId = NadiJson.string(cert, "id") ?: ""
        if (noteId in spentIds) {
            return PaymentEvaluation(
                false,
                listOf("This exact note was already accepted by this terminal (double spend)"),
                0.0,
            )
        }
        val ts = NadiJson.long(payment, "ts") ?: 0
        if (kotlin.math.abs(now - ts) > 5 * 60 * 1000) {
            reasons.add("Device clock differs from payment time by over 5 minutes")
            confidence = confidence.coerceAtMost(0.55)
        }
        if (reasons.isEmpty()) reasons.add("Certificate, signature, limits and local spent-note set all clear")
        val settled = (Math.round(confidence * 100) / 100.0).coerceIn(0.62, 0.95)
        return PaymentEvaluation(true, reasons, settled)
    }

    data class PaymentEvaluation(val ok: Boolean, val reasons: List<String>, val confidence: Double)

    /** Greedy exact change. Lowest-value notes first after taking the largest that fit. */
    fun selectExact(amountPaise: Long, available: List<Long>): List<Long>? {
        if (amountPaise <= 0 || amountPaise % 1000 != 0L) return null
        val counts = available.groupingBy { it }.eachCount()
        val picked = mutableListOf<Long>()
        var left = amountPaise
        for (value in counts.keys.sortedDescending()) {
            val take = minOf(counts[value] ?: 0, (left / value).toInt())
            repeat(take) {
                picked.add(value)
                left -= value
            }
        }
        return if (left == 0L) picked.sorted() else null
    }
}
