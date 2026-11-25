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

    fun addSpent(ids: Collection<String>) {
        spentIds = spentIds + ids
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
}
