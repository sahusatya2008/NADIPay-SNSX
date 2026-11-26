package earth.snsx.nadi.data

import android.content.Context
import com.google.gson.JsonParser

/** All durable app state. No user data is hardcoded; everything comes from the server or keys. */
class NadiStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("nadi_pay_android", Context.MODE_PRIVATE)

    var token: String?
        get() = prefs.getString("token", null)
        set(value) = prefs.edit().apply { if (value == null) remove("token") else putString("token", value) }.apply()

    var deviceSeed: String?
        get() = prefs.getString("device_seed", null)
        set(value) = prefs.edit().putString("device_seed", value).apply()

    var terminalSeed: String?
        get() = prefs.getString("terminal_seed", null)
        set(value) = prefs.edit().putString("terminal_seed", value).apply()

    var terminalKeyId: String?
        get() = prefs.getString("terminal_key_id", null)
        set(value) = prefs.edit().apply {
            if (value == null) remove("terminal_key_id") else putString("terminal_key_id", value)
        }.apply()

    var role: String?
        get() = prefs.getString("role", null)
        set(value) = prefs.edit().apply { if (value == null) remove("role") else putString("role", value) }.apply()

    var termsVersion: String?
        get() = prefs.getString("terms_version", null)
        set(value) = prefs.edit().putString("terms_version", value).apply()

    var metaJson: String?
        get() = prefs.getString("meta_json", null)
        set(value) = prefs.edit().putString("meta_json", value).apply()

    var lastIntent: String?
        get() = prefs.getString("last_intent", null)
        set(value) = prefs.edit().apply { if (value == null) remove("last_intent") else putString("last_intent", value) }.apply()

    var spentIds: Set<String>
        get() {
            val raw = prefs.getString("spent_ids", "[]") ?: "[]"
            return try {
                (NadiJson.value(JsonParser().parse(raw)) as? List<*>)?.mapNotNull { it as? String }?.toSet() ?: emptySet()
            } catch (e: Exception) {
                emptySet()
            }
        }
        set(value) = prefs.edit().putString("spent_ids", NadiJson.encode(value.toList())).apply()

    var pendingReceipts: List<Map<String, Any?>>
        get() {
            val raw = prefs.getString("pending_receipts", "[]") ?: "[]"
            return try {
                NadiJson.objectList(JsonParser().parse(raw))
            } catch (e: Exception) {
                emptyList()
            }
        }
        set(value) = prefs.edit().putString("pending_receipts", NadiJson.encode(value)).apply()

    /**
     * Versioned, durable outbox for note payments made while offline. Records
     * are committed to disk before any network call, and are never dropped on
     * failure — a failed event stays visible for retry or support.
     */
    var paymentOutbox: List<PaymentEvent>
        get() {
            val raw = prefs.getString(KEY_PAYMENT_OUTBOX, "{\"version\":1,\"events\":[]}")
                ?: "{\"version\":1,\"events\":[]}"
            return try {
                val root = NadiJson.map(JsonParser().parse(raw))
                val version = NadiJson.long(root, "version") ?: 1
                if (version != OUTBOX_VERSION.toLong()) emptyList() else NadiJson.objectListAny(root["events"]).map { item ->
                    PaymentEvent(
                        id = NadiJson.string(item, "id") ?: "",
                        kind = NadiJson.string(item, "kind") ?: "NOTE_PAY",
                        payload = NadiJson.nested(item, "payload"),
                        createdAt = NadiJson.long(item, "createdAt") ?: 0L,
                        status = NadiJson.string(item, "status") ?: "pending",
                        receiptRef = NadiJson.string(item, "receiptRef"),
                        error = NadiJson.string(item, "error"),
                        ownerKey = NadiJson.string(item, "ownerKey") ?: "",
                    )
                }.filter { it.id.isNotBlank() }
            } catch (e: Exception) {
                emptyList()
            }
        }
        set(value) {
            val envelope = mapOf(
                "version" to OUTBOX_VERSION,
                "events" to value.map { event ->
                    mapOf(
                        "id" to event.id,
                        "kind" to event.kind,
                        "payload" to event.payload,
                        "createdAt" to event.createdAt,
                        "status" to event.status,
                        "receiptRef" to event.receiptRef,
                        "error" to event.error,
                        "ownerKey" to event.ownerKey,
                    )
                },
            )
            prefs.edit().putString(KEY_PAYMENT_OUTBOX, NadiJson.encode(envelope)).commit()
        }

    fun enqueuePaymentEvent(event: PaymentEvent): PaymentEvent {
        if (paymentOutbox.any { it.id == event.id }) return paymentOutbox.first { it.id == event.id }
        paymentOutbox = paymentOutbox + event
        return event
    }

    fun updatePaymentEvent(
        id: String,
        status: String,
        receiptRef: String? = null,
        error: String? = null,
    ) {
        paymentOutbox = paymentOutbox.map { event ->
            if (event.id != id) event else event.copy(
                status = status,
                receiptRef = receiptRef ?: event.receiptRef,
                error = error,
            )
        }
    }

    fun pendingPaymentEvents(ownerKey: String? = null): List<PaymentEvent> = paymentOutbox.filter {
        it.pending && (ownerKey.isNullOrBlank() || it.ownerKey.isBlank() || it.ownerKey == ownerKey)
    }

    fun addSpent(ids: Collection<String>) {
        spentIds = spentIds + ids
    }

    fun removeSpent(ids: Collection<String>) {
        if (ids.isEmpty()) return
        spentIds = spentIds - ids.toSet()
    }

    fun enqueueReceipts(receipts: List<Map<String, Any?>>) {
        pendingReceipts = pendingReceipts + receipts
    }

    fun removeReceiptIds(paymentIds: Collection<String>) {
        if (paymentIds.isEmpty()) return
        pendingReceipts = pendingReceipts.filterNot { receipt ->
            val payment = NadiJson.nested(receipt, "payment")
            NadiJson.string(payment, "id") in paymentIds || NadiJson.string(receipt, "id") in paymentIds
        }
    }

    fun clearSession() {
        token = null
        role = null
    }

    private companion object {
        const val KEY_PAYMENT_OUTBOX = "payment_outbox_v1"
        const val OUTBOX_VERSION = 1
    }
}
