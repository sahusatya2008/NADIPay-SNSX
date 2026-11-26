package earth.snsx.nadi.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import earth.snsx.nadi.BuildConfig
import earth.snsx.nadi.q.NadiIntentCodec
import earth.snsx.nadi.security.AppHardening
import earth.snsx.nadi.security.NadiKeyManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.io.IOException
import java.util.UUID

data class Snapshot(
    val user: NadiUser? = null,
    val wallet: WalletView? = null,
    val bankLinkState: BankLinkStateView = BankLinkStateView(),
    val transactions: List<PaymentView> = emptyList(),
    val merchants: List<MerchantView> = emptyList(),
    val alerts: List<AlertView> = emptyList(),
    val summary: MerchantSummary? = null,
    val amanatRequests: List<AmanatRequestView> = emptyList(),
    val termsVersion: String = "nadi-offline-terms-v1.2",
    val demoOtp: String = "123456",
    val demoPin: String = "1234",
)

data class AuthOutcome(val requiresName: Boolean, val user: NadiUser? = null)

/** Network + offline protocol engine shared by every screen. */
class NadiRepository(private val context: Context, private val store: NadiStore) {
    private val api: NadiApiService = Retrofit.Builder()
        .baseUrl(BuildConfig.BASE_URL)
        .client(AppHardening.pinnedClient())
        .addConverterFactory(GsonConverterFactory.create())
        .build()
        .create(NadiApiService::class.java)

    private var deviceKeys: NadiKeyManager? = null
    private var terminalKeys: NadiKeyManager? = null
    private var meta: Map<String, Any?> = emptyMap()
    private var cached: Snapshot = Snapshot()

    private val connectivity: ConnectivityManager? =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

    init {
        store.metaJson?.let { meta = NadiJson.map(com.google.gson.JsonParser().parse(it)) }
    }

    fun isOnline(): Boolean {
        val network = connectivity?.activeNetwork ?: return false
        val caps = connectivity.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    fun device(): NadiKeyManager {
        deviceKeys?.let { return it }
        val seed = store.deviceSeed?.let { NadiHash.unb64(it) } ?: NadiKeyManager.newSeed().also {
            store.deviceSeed = NadiHash.b64(it)
        }
        return NadiKeyManager(seed).also { deviceKeys = it }
    }

    private fun terminal(): NadiKeyManager {
        terminalKeys?.let { return it }
        val seed = store.terminalSeed?.let { NadiHash.unb64(it) } ?: NadiKeyManager.newSeed().also {
            store.terminalSeed = NadiHash.b64(it)
        }
        return NadiKeyManager(seed).also { terminalKeys = it }
    }

    private fun auth(): String = "Bearer ${store.token ?: throw IllegalStateException("Please sign in again")}"

    private suspend fun <T> network(block: suspend () -> T): T = withContext(Dispatchers.IO) {
        try {
            block()
        } catch (e: HttpException) {
            val raw = e.response()?.errorBody()?.string()
            val message = try {
                com.google.gson.JsonParser().parse(raw ?: "").asJsonObject?.get("error")?.asString
            } catch (ignored: Exception) {
                null
            }
            throw IllegalStateException(message ?: "Request failed (${e.code()})", e)
        } catch (e: IOException) {
            throw IllegalStateException("Network unavailable — check your connection", e)
        }
    }

    suspend fun ensureMeta(force: Boolean = false) {
        if (meta.isNotEmpty() && !force) return
        if (!isOnline() && meta.isNotEmpty()) return
        val result = network { api.meta() }
        meta = NadiJson.map(result)
        store.metaJson = NadiJson.encode(meta)
        store.termsVersion = NadiJson.string(meta, "termsVersion")
        cached = cached.copy(
            termsVersion = store.termsVersion ?: cached.termsVersion,
            demoOtp = NadiJson.string(NadiJson.nested(meta, "demo"), "otp") ?: cached.demoOtp,
            demoPin = NadiJson.string(NadiJson.nested(meta, "demo"), "pin") ?: cached.demoPin,
        )
    }

    fun snapshot(): Snapshot = cached.copy(
        termsVersion = store.termsVersion ?: cached.termsVersion,
    )

    suspend fun requestOtp(phone: String): String {
        ensureMeta()
        val result = NadiJson.map(network { api.requestOtp(NadiJson.obj(mapOf("phone" to phone))) })
        return NadiJson.string(result, "demoCode") ?: cached.demoOtp
    }

    suspend fun verifyOtp(phone: String, code: String, name: String?): AuthOutcome {
        val body = mutableMapOf<String, Any?>("phone" to phone, "code" to code)
        if (!name.isNullOrBlank()) body["name"] = name.trim()
        val result = NadiJson.map(network { api.verifyAuth(NadiJson.obj(body)) })
        if (NadiJson.bool(result, "requiresName") || NadiJson.bool(result, "newUser")) {
            return AuthOutcome(true)
        }
        val token = NadiJson.string(result, "token") ?: throw IllegalStateException("Sign-in failed: no token returned")
        store.token = token
        val user = (result["user"] as? Map<String, Any?>)?.let { userOf(it) }
        store.role = user?.role
        cached = cached.copy(user = user)
        return AuthOutcome(false, user)
    }

    suspend fun bootstrap(roleHint: String?): Snapshot {
        ensureMeta()
        val result = NadiJson.map(network { api.bootstrap(auth(), NadiJson.obj(mapOf("publicKey" to device().publicKeyB64))) })
        (result["user"] as? Map<String, Any?>)?.let { store.role = userOf(it).role }
        if (roleHint == "merchant") {
            val name = cached.user?.name?.let { "$it Shop" } ?: "Nadi Merchant"
            val changed = NadiJson.map(network {
                api.setRole(auth(), NadiJson.obj(mapOf("role" to "both", "businessName" to name)))
            })
            (changed["user"] as? Map<String, Any?>)?.let {
                val user = userOf(it)
                store.role = user.role
                cached = cached.copy(user = user)
            }
        }
        return refreshAll()
    }

    suspend fun refreshAll(): Snapshot {
        ensureMeta()
        if (store.token == null) return snapshot()
        val me = NadiJson.map(network { api.me(auth()) })
        val meUser = (me["user"] as? Map<String, Any?>)?.let { userOf(it) }
        if (meUser != null) {
            cached = cached.copy(user = meUser)
            store.role = meUser.role
        }
        val walletJson = NadiJson.map(network { api.wallet(auth()) })
        val wallet = walletOf(walletJson)
        val bankLink = try {
            bankLinkStateOf(NadiJson.map(network { api.bankLinkState(auth()) }))
        } catch (e: Exception) {
            cached.bankLinkState
        }
        val merchants = NadiJson.objectListAny(NadiJson.map(network { api.merchants(auth()) })["merchants"])
            .map { merchantOf(it) }
        val payments = NadiJson.objectListAny(NadiJson.map(network { api.transactions(auth()) })["payments"])
            .map { paymentOf(it) }
        val alerts = try {
            NadiJson.objectListAny(NadiJson.map(network { api.alerts(auth()) })["alerts"]).map { alertOf(it) }
        } catch (e: Exception) {
            cached.alerts
        }
        val summary = if (meUser?.isMerchant == true) {
            try {
                summaryOf(NadiJson.map(network { api.merchantSummary(auth()) }))
            } catch (e: Exception) {
                cached.summary
            }
        } else {
            null
        }
        val amanat = try {
            amanatRequestViews(NadiJson.map(network { api.amanatRequests(auth(), "NADI_PAY") }))
        } catch (e: Exception) {
            cached.amanatRequests
        }
        cached = cached.copy(
            wallet = wallet,
            bankLinkState = bankLink,
            merchants = merchants,
            transactions = payments,
            alerts = alerts,
            summary = summary,
            amanatRequests = amanat,
        )
        return snapshot()
    }

    suspend fun topUp(amountPaise: Long, pin: String): Snapshot {
        network { api.topUp(auth(), NadiJson.obj(mapOf("amountPaise" to amountPaise, "pin" to pin))) }
        return refreshAll()
    }

    suspend fun refreshBankLinkState(): Snapshot {
        cached = cached.copy(
            bankLinkState = bankLinkStateOf(NadiJson.map(network { api.bankLinkState(auth()) })),
        )
        return snapshot()
    }

    /** Ask the SNSX Bank app holder to approve a same-mobile account link. */
    suspend fun requestBankLink(accountId: String? = null): Snapshot {
        val body = if (accountId.isNullOrBlank()) emptyMap<String, Any?>() else mapOf("accountId" to accountId)
        network { api.requestBankLink(auth(), NadiJson.obj(body)) }
        return refreshAll()
    }

    /** Amanat requests addressed to the Nadi Pay app for this signed-in user. */
    suspend fun refreshAmanatRequests(): Snapshot {
        val result = NadiJson.map(network { api.amanatRequests(auth(), "NADI_PAY") })
        cached = cached.copy(amanatRequests = amanatRequestViews(result))
        return snapshot()
    }

    suspend fun decideAmanatRequest(
        id: String,
        accept: Boolean,
        reason: String?,
    ): Snapshot {
        val body = mutableMapOf<String, Any?>(
            "accept" to accept,
            "provider" to "NADI_PAY",
        )
        reason?.trim()?.takeIf { it.isNotBlank() }?.let { body["reason"] = it }
        network { api.decideAmanatRequest(auth(), id, NadiJson.obj(body)) }
        return refreshAmanatRequests()
    }

    /** Only set/not set flags come back; raw PINS are never cached or logged. */
    suspend fun pinStatus(): PinStatusView = pinStatusOf(NadiJson.map(network { api.pinStatus(auth()) }))

    suspend fun setupPins(spin: String, bankingPin: String): PinStatusView {
        network {
            api.setupPins(auth(), NadiJson.body("spin" to spin, "bankingPin" to bankingPin))
        }
        return pinStatus()
    }

    suspend fun changeRole(role: String, businessName: String?, category: String?, city: String?): Snapshot {
        val body = mutableMapOf<String, Any?>("role" to role)
        if (!businessName.isNullOrBlank()) body["businessName"] = businessName.trim()
        if (!category.isNullOrBlank()) body["category"] = category.trim()
        if (!city.isNullOrBlank()) body["city"] = city.trim()
        val result = NadiJson.map(network { api.setRole(auth(), NadiJson.obj(body)) })
        (result["user"] as? Map<String, Any?>)?.let {
            val user = userOf(it)
            store.role = user.role
            cached = cached.copy(user = user)
        }
        return refreshAll()
    }

    suspend fun submitConsent(): Snapshot {
        ensureMeta()
        val version = store.termsVersion ?: NadiJson.string(meta, "termsVersion") ?: "nadi-offline-terms-v1.2"
        val result = NadiJson.map(network { api.consent(auth(), NadiJson.obj(mapOf("version" to version))) })
        (result["user"] as? Map<String, Any?>)?.let { cached = cached.copy(user = userOf(it)) }
        return refreshAll()
    }

    suspend fun submitKyc(pan: String, aadhaar: String): Snapshot {
        val result = NadiJson.map(network { api.kyc(auth(), NadiJson.obj(mapOf("pan" to pan.trim(), "aadhaar" to aadhaar.trim()))) })
        (result["user"] as? Map<String, Any?>)?.let { cached = cached.copy(user = userOf(it)) }
        return refreshAll()
    }

    suspend fun registerTerminal(name: String): String {
        val result = NadiJson.map(network {
            api.registerTerminal(auth(), NadiJson.obj(mapOf("name" to name, "publicKey" to terminal().publicKeyB64)))
        })
        val keyId = NadiJson.string(result, "keyId") ?: NadiKeyManager.keyIdOf(terminal().publicKeyB64)
        store.terminalKeyId = keyId
        return keyId
    }

    suspend fun ensureTerminal(): String {
        val keyId = store.terminalKeyId
        if (keyId != null && keyId == NadiKeyManager.keyIdOf(terminal().publicKeyB64)) return keyId
        val user = cached.user
        if (user != null && !user.isMerchant) {
            val changed = NadiJson.map(network {
                api.setRole(auth(), NadiJson.obj(mapOf("role" to "both", "businessName" to "${user.name} Shop")))
            })
            (changed["user"] as? Map<String, Any?>)?.let {
                val updated = userOf(it)
                store.role = updated.role
                cached = cached.copy(user = updated)
            }
        }
        val name = cached.user?.businessName?.takeIf { it.isNotBlank() } ?: "Nadi Android till"
        return registerTerminal(name)
    }

    suspend fun dispute(paymentId: String, reason: String): String {
        val result = NadiJson.map(network { api.dispute(auth(), NadiJson.obj(mapOf("paymentId" to paymentId, "reason" to reason))) })
        return NadiJson.string(result, "disputeId") ?: "complaint registered"
    }

    suspend fun markAlertsRead(): Snapshot {
        network { api.markAlertsRead(auth(), NadiJson.obj(emptyMap<String, Any?>())) }
        return refreshAll()
    }

    /** Build real signed payments for a set of notes selected as exact change. */
    fun createPaymentCode(merchant: MerchantView, amountPaise: Long, memo: String): PayResult {
        val payee = merchant.terminalKeyId ?: throw IllegalStateException("Merchant has no registered terminal")
        val issuerPublic = NadiJson.string(NadiJson.nested(meta, "issuer"), "publicKey")
            ?: throw IllegalStateException("Issuer key unavailable — check connection and reload")
        val issuerId = NadiJson.string(NadiJson.nested(meta, "issuer"), "keyId")
        val now = System.currentTimeMillis()
        val spendable = (cached.wallet?.notes ?: emptyList()).filter { note ->
            note.id !in store.spentIds && note.expiresAt > now &&
                NadiProtocol.verifyCertificate(note.cert, issuerPublic, issuerId, now).ok
        }
        val picked = NadiProtocol.selectExact(amountPaise, spendable.map { it.value })
            ?: throw IllegalStateException("No exact change for this amount from available notes")
        val remaining = spendable.toMutableList()
        val used = mutableListOf<NoteView>()
        for (value in picked) {
            val note = remaining.firstOrNull { it.value == value }
                ?: throw IllegalStateException("Note no longer available")
            remaining.remove(note)
            used.add(note)
        }
        val payments = used.map { note ->
            val cert = note.cert
            val nonce = NadiHash.sha256(
                Canonical.stringify(
                    mapOf(
                        "serial" to cert["serial"],
                        "payee" to payee,
                        "ts" to now,
                        "memo" to memo,
                    ),
                ),
            ).take(24)
            val base = mapOf(
                "v" to 1,
                "kind" to "nadi-payment",
                "token" to cert,
                "amount" to cert["value"],
                "payee" to payee,
                "memo" to memo,
                "ts" to now,
                "nonce" to nonce,
            )
            val id = NadiProtocol.paymentId(base)
            base + mapOf("id" to id, "payerSig" to device().signCanonical(Canonical.stringify(base)))
        }
        val code = NadiIntentCodec.encode(payments, device().publicKeyB64)
        store.lastIntent = code
        store.addSpent(used.map { it.id })
        return PayResult(code, payments, used.map { it.id }, amountPaise)
    }

    /** Offline verification and receipt signing. Nothing is sent to the server here. */
    suspend fun acceptCode(code: String): AcceptResult {
        ensureMeta()
        val decoded = NadiIntentCodec.decode(code.trim())
        val issuer = NadiJson.nested(meta, "issuer")
        val issuerPublic = NadiJson.string(issuer, "publicKey")
            ?: throw IllegalStateException("Issuer key unavailable — connect once to refresh metadata")
        val issuerId = NadiJson.string(issuer, "keyId")
        val perTxn = NadiJson.long(NadiJson.nested(meta, "limits"), "perTxnPaise") ?: 50_000
        val now = System.currentTimeMillis()
        val spent = store.spentIds.toMutableSet()
        val checks = mutableListOf<Pair<Map<String, Any?>, NadiProtocol.PaymentEvaluation>>()
        for (payment in decoded.payments) {
            val evaluation = NadiProtocol.verifyPayment(
                payment, decoded.payerPublicKey, issuerPublic, issuerId, spent, now, perTxn,
            )
            checks.add(payment to evaluation)
            if (evaluation.ok) {
                NadiJson.string(NadiJson.nested(payment, "token"), "id")?.let { spent.add(it) }
            }
        }
        val allAccepted = checks.isNotEmpty() && checks.all { it.second.ok }
        var receipts = 0
        if (allAccepted) {
            ensureTerminal()
            val created = checks.map { (payment, evaluation) ->
                val body = mapOf(
                    "v" to 1,
                    "kind" to "nadi-receipt",
                    "payment" to payment,
                    "acceptedAt" to System.currentTimeMillis(),
                )
                body + mapOf(
                    "payeeSig" to terminal().signCanonical(Canonical.stringify(body)),
                    "hops" to 0,
                    "meshConfidence" to evaluation.confidence,
                )
            }
            store.enqueueReceipts(created)
            store.addSpent(checks.mapNotNull { (payment, eval) ->
                if (eval.ok) NadiJson.string(NadiJson.nested(payment, "token"), "id") else null
            })
            store.lastIntent = code.trim()
            receipts = created.size
        }
        return AcceptResult(
            accepted = allAccepted,
            checks = checks.mapIndexed { index, (payment, evaluation) ->
                PaymentCheck(
                    paymentId = NadiJson.string(payment, "id") ?: "payment-${index + 1}",
                    accepted = evaluation.ok,
                    reasons = evaluation.reasons,
                    confidence = evaluation.confidence,
                )
            },
            totalPaise = checks.filter { it.second.ok }.sumOf { NadiJson.long(it.first, "amount") ?: 0 },
            receiptCount = receipts,
            code = code.trim(),
        )
    }

    /**
     * Pay with selected note codes. The outbox record is committed to disk
     * before the network call, so an offline attempt or a crash can never lose
     * the payment; the idempotency key stays stable across retries.
     */
    suspend fun payWithNotes(
        amountPaise: Long,
        noteIds: List<String>,
        intentRef: String? = null,
    ): NotePayOutcome {
        require(amountPaise > 0) { "Enter an amount to pay" }
        require(noteIds.isNotEmpty()) { "Select at least one note to pay with" }
        val id = "npay-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(8)}"
        val payload = mutableMapOf<String, Any?>(
            "amountPaise" to amountPaise,
            "noteIds" to noteIds,
            "idempotencyKey" to id,
        )
        intentRef?.trim()?.takeIf { it.isNotBlank() }?.let { payload["intentRef"] = it }
        val event = store.enqueuePaymentEvent(
            PaymentEvent(
                id = id,
                payload = payload,
                createdAt = System.currentTimeMillis(),
                ownerKey = paymentOwnerKey(),
            ),
        )
        store.addSpent(noteIds)
        if (!isOnline()) return NotePayOutcome(event, queued = true)
        return try {
            val result = notePayResultOf(NadiJson.map(network { api.payWithNotes(auth(), NadiJson.obj(payload)) }))
            store.updatePaymentEvent(event.id, "synced", result.receiptRef)
            NotePayOutcome(store.paymentOutbox.first { it.id == event.id }, result)
        } catch (e: Exception) {
            val code = (e.cause as? HttpException)?.code()
            val retryable = code == null || code == 429 || code >= 500
            store.updatePaymentEvent(
                event.id,
                if (retryable) "pending" else "failed",
                error = e.message,
            )
            if (!retryable) store.removeSpent(noteIds)
            NotePayOutcome(store.paymentOutbox.first { it.id == event.id }, queued = retryable)
        }
    }

    suspend fun syncPending(): SyncResult {
        val receipts = store.pendingReceipts
        val events = store.pendingPaymentEvents(paymentOwnerKey())
        if (receipts.isEmpty() && events.isEmpty()) return SyncResult()
        var sync = SyncResult()
        if (receipts.isNotEmpty()) {
            val result = NadiJson.map(network { api.syncReceipts(auth(), NadiJson.obj(mapOf("receipts" to receipts))) })
            sync = SyncResult(
                submitted = NadiJson.long(result, "submitted")?.toInt() ?: receipts.size,
                accepted = NadiJson.long(result, "accepted")?.toInt() ?: 0,
                duplicates = NadiJson.long(result, "duplicates")?.toInt() ?: 0,
                flagged = NadiJson.long(result, "flagged")?.toInt() ?: 0,
                settledPaise = NadiJson.long(result, "settledPaise") ?: 0,
                refs = (result["refs"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList(),
                errors = (result["errors"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList(),
            )
            val settledIds = (result["acceptedIds"] as? List<*>)?.mapNotNull { it as? String }.orEmpty() +
                (result["duplicateIds"] as? List<*>)?.mapNotNull { it as? String }.orEmpty() +
                (result["flaggedIds"] as? List<*>)?.mapNotNull { it as? String }.orEmpty()
            store.removeReceiptIds(settledIds)
        }
        if (events.isNotEmpty()) {
            val body = NadiJson.obj(
                mapOf(
                    "events" to events.map { event ->
                        mapOf(
                            "id" to event.id,
                            "kind" to event.kind,
                            "payload" to event.payload,
                            "createdAt" to event.createdAt,
                        )
                    },
                ),
            )
            val result = NadiJson.map(network { api.syncOffline(auth(), body) })
            var accepted = 0
            var failed = 0
            NadiJson.objectListAny(result["results"]).forEach { item ->
                val id = NadiJson.string(item, "id") ?: return@forEach
                val state = NadiJson.string(item, "state")?.uppercase().orEmpty()
                val error = NadiJson.string(item, "error")
                val rejected = error != null || state.contains("FAIL") || state.contains("REJECT") || state == "ERROR"
                if (rejected) {
                    store.updatePaymentEvent(id, "failed", error = error ?: "Server rejected this payment")
                    failed++
                } else {
                    store.updatePaymentEvent(
                        id,
                        "synced",
                        receiptRef = NadiJson.string(item, "receiptRef"),
                    )
                    accepted++
                }
            }
            sync = sync.copy(
                submitted = sync.submitted + events.size,
                accepted = sync.accepted + accepted,
                flagged = sync.flagged + failed,
            )
        }
        return sync
    }

    fun logout() {
        store.clearSession()
        cached = Snapshot()
        deviceKeys = null
        terminalKeys = null
    }

    /** Stable local scope for queued payments; a different signed-in user cannot replay them. */
    private fun paymentOwnerKey(): String = cached.user?.id?.takeIf { it.isNotBlank() }
        ?: store.token?.let { NadiHash.sha256(it).take(16) }
        ?: ""

    private fun pinStatusOf(map: Map<String, Any?>): PinStatusView = PinStatusView(
        spinSet = NadiJson.bool(map, "spinSet"),
        bankingPinSet = NadiJson.bool(map, "bankingPinSet"),
        updatedAt = NadiJson.long(map, "updatedAt") ?: 0L,
        lockedUntil = NadiJson.long(map, "lockedUntil"),
    )

    private fun notePayResultOf(map: Map<String, Any?>): NotePayResult = NotePayResult(
        state = NadiJson.string(map, "state") ?: "PAID",
        paidPaise = NadiJson.long(map, "paidPaise") ?: 0L,
        changeNoteIds = (map["changeNoteIds"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList(),
        receiptRef = NadiJson.string(map, "receiptRef"),
        settledAt = NadiJson.long(map, "settledAt"),
    )

    private fun bankLinkStateOf(map: Map<String, Any?>): BankLinkStateView {
        fun account(value: Any?): BankLinkAccountView {
            val item = value as? Map<String, Any?> ?: return BankLinkAccountView()
            return BankLinkAccountView(
                id = NadiJson.string(item, "id") ?: "",
                accountNumber = NadiJson.string(item, "accountNumber") ?: "",
                holderName = NadiJson.string(item, "holderName") ?: "",
                bankName = NadiJson.string(item, "bankName") ?: "",
                ifsc = NadiJson.string(item, "ifsc") ?: "",
                balancePaise = NadiJson.long(item, "balancePaise") ?: 0,
                status = NadiJson.string(item, "status") ?: "active",
                role = NadiJson.string(item, "role") ?: "customer",
                upiId = NadiJson.string(item, "upiId"),
                linkedNadiUserId = NadiJson.string(item, "linkedNadiUserId"),
            )
        }
        fun detail(value: Any?): BankLinkDetailView? {
            val item = value as? Map<String, Any?> ?: return null
            return BankLinkDetailView(
                id = NadiJson.string(item, "id") ?: "",
                accountId = NadiJson.string(item, "accountId") ?: "",
                accountNumber = NadiJson.string(item, "accountNumber") ?: "",
                holderName = NadiJson.string(item, "holderName") ?: "",
                bankName = NadiJson.string(item, "bankName") ?: "",
                ifsc = NadiJson.string(item, "ifsc") ?: "",
                balancePaise = NadiJson.long(item, "balancePaise") ?: 0,
                status = NadiJson.string(item, "status") ?: "active",
                createdAt = NadiJson.long(item, "createdAt") ?: 0,
            )
        }
        val pendingValue = map["pendingRequest"] as? Map<String, Any?>
        return BankLinkStateView(
            linked = NadiJson.bool(map, "linked"),
            link = detail(map["link"]),
            bank = account(map["bank"]),
            samePhoneAccounts = NadiJson.objectListAny(map["samePhoneAccounts"]).map { account(it) },
            pendingRequest = pendingValue?.let {
                BankLinkPendingView(
                    id = NadiJson.string(it, "id") ?: "",
                    accountId = NadiJson.string(it, "accountId") ?: "",
                    accountNumber = NadiJson.string(it, "accountNumber") ?: "",
                    status = NadiJson.string(it, "status") ?: "pending",
                    createdAt = NadiJson.long(it, "createdAt") ?: 0,
                )
            },
            canRequest = NadiJson.bool(map, "canRequest"),
            reason = NadiJson.string(map, "reason"),
        )
    }

    private fun amanatRequestViews(map: Map<String, Any?>): List<AmanatRequestView> =
        NadiJson.objectListAny(map["requests"]).map { item ->
            val linkMap = NadiJson.objectListAny(listOf(item["link"])).firstOrNull()
            AmanatRequestView(
                id = NadiJson.string(item, "id") ?: "",
                requestRef = NadiJson.string(item, "requestRef") ?: "",
                amanatUserId = NadiJson.string(item, "amanatUserId") ?: "",
                amanatName = NadiJson.string(item, "amanatName") ?: "",
                amanatPhoneMasked = NadiJson.string(item, "amanatPhoneMasked") ?: "",
                provider = NadiJson.string(item, "provider") ?: "",
                providerLabel = NadiJson.string(item, "providerLabel") ?: "",
                nadiUserId = NadiJson.string(item, "nadiUserId") ?: "",
                accountId = NadiJson.string(item, "accountId"),
                accountRef = NadiJson.string(item, "accountRef") ?: "",
                accountRefMasked = NadiJson.string(item, "accountRefMasked") ?: "",
                holderName = NadiJson.string(item, "holderName") ?: "",
                status = NadiJson.string(item, "status") ?: "pending",
                note = NadiJson.string(item, "note"),
                reason = NadiJson.string(item, "reason"),
                createdAt = NadiJson.long(item, "createdAt") ?: 0,
                decidedAt = NadiJson.long(item, "decidedAt"),
                decidedBy = NadiJson.string(item, "decidedBy"),
                link = linkMap?.let {
                    AmanatLinkView(
                        id = NadiJson.string(it, "id") ?: "",
                        status = NadiJson.string(it, "status") ?: "",
                        createdAt = NadiJson.long(it, "createdAt") ?: 0,
                        revokedAt = NadiJson.long(it, "revokedAt"),
                    )
                },
            )
        }

    private fun userOf(map: Map<String, Any?>): NadiUser = NadiUser(
        id = NadiJson.string(map, "id") ?: "",
        name = NadiJson.string(map, "name") ?: "",
        phone = NadiJson.string(map, "phone") ?: "",
        role = NadiJson.string(map, "role") ?: "customer",
        kycStatus = NadiJson.string(map, "kycStatus") ?: "pending",
        bankBalance = NadiJson.long(map, "bankBalance") ?: 0,
        vpa = NadiJson.string(map, "vpa"),
        trustScore = NadiJson.long(map, "trustScore") ?: 0,
        businessName = NadiJson.string(map, "merchantBusinessName"),
        category = NadiJson.string(map, "merchantCategory"),
        city = NadiJson.string(map, "merchantCity"),
        consentVersion = NadiJson.string(map, "consentVersion"),
        deviceKeyId = NadiJson.string(map, "deviceKeyId"),
    )

    private fun walletOf(map: Map<String, Any?>): WalletView {
        val notes = (map["notes"] as? List<*>)?.mapNotNull { it as? Map<String, Any?> }?.map { note ->
            NoteView(
                id = NadiJson.string(note, "id") ?: "",
                serial = NadiJson.long(note, "serial") ?: 0,
                value = NadiJson.long(note, "value") ?: 0,
                expiresAt = NadiJson.long(note, "expiresAt") ?: 0,
                profile = NadiJson.string(note, "profile") ?: "rbi-offline",
                cert = NadiJson.nested(note, "cert"),
            )
        } ?: emptyList()
        val limits = NadiJson.nested(map, "limits")
        val pending = NadiJson.nested(map, "pending")
        return WalletView(
            floatPaise = NadiJson.long(map, "floatPaise") ?: 0,
            bankBalancePaise = NadiJson.long(map, "bankBalancePaise") ?: 0,
            notes = notes,
            perTxnPaise = NadiJson.long(limits, "perTxnPaise") ?: 50_000,
            capPaise = NadiJson.long(limits, "instrumentCapPaise") ?: 200_000,
            pendingCount = NadiJson.long(pending, "count") ?: 0,
            pendingPaise = NadiJson.long(pending, "paise") ?: 0,
        )
    }

    private fun merchantOf(map: Map<String, Any?>): MerchantView = MerchantView(
        id = NadiJson.string(map, "id") ?: "",
        name = NadiJson.string(map, "name") ?: "",
        ownerName = NadiJson.string(map, "ownerName") ?: "",
        vpa = NadiJson.string(map, "vpa"),
        category = NadiJson.string(map, "category"),
        city = NadiJson.string(map, "city"),
        trustScore = NadiJson.long(map, "trustScore") ?: 0,
        terminalId = NadiJson.string(map, "terminalId"),
        terminalKeyId = NadiJson.string(map, "terminalKeyId"),
        terminalName = NadiJson.string(map, "terminalName"),
    )

    private fun paymentOf(map: Map<String, Any?>): PaymentView = PaymentView(
        id = NadiJson.string(map, "id") ?: "",
        amount = NadiJson.long(map, "amount") ?: 0,
        memo = NadiJson.string(map, "memo"),
        channel = NadiJson.string(map, "channel"),
        offline = NadiJson.bool(map, "offline"),
        status = NadiJson.string(map, "status") ?: "",
        createdAt = NadiJson.long(map, "createdAt") ?: 0,
        settledAt = NadiJson.long(map, "settledAt"),
        settlementRef = NadiJson.string(map, "settlementRef"),
        payerId = NadiJson.string(map, "payerId"),
        payerName = NadiJson.string(map, "payerName"),
        merchantId = NadiJson.string(map, "merchantId"),
        merchantName = NadiJson.string(map, "merchantName"),
        intentRef = NadiJson.string(map, "intentRef"),
    )

    private fun alertOf(map: Map<String, Any?>): AlertView = AlertView(
        id = NadiJson.string(map, "id") ?: "",
        kind = NadiJson.string(map, "kind") ?: "",
        title = NadiJson.string(map, "title") ?: "",
        body = NadiJson.string(map, "body") ?: "",
        paymentId = NadiJson.string(map, "paymentId"),
        severity = NadiJson.string(map, "severity") ?: "info",
        read = NadiJson.bool(map, "read"),
        createdAt = NadiJson.long(map, "createdAt") ?: 0,
    )

    private fun summaryOf(map: Map<String, Any?>): MerchantSummary {
        val today = NadiJson.nested(map, "today")
        val pending = NadiJson.nested(map, "pending")
        val settled = NadiJson.nested(map, "settled")
        return MerchantSummary(
            todayCount = NadiJson.long(today, "count") ?: 0,
            todayPaise = NadiJson.long(today, "paise") ?: 0,
            pendingCount = NadiJson.long(pending, "count") ?: 0,
            pendingPaise = NadiJson.long(pending, "paise") ?: 0,
            settledCount = NadiJson.long(settled, "count") ?: 0,
            settledPaise = NadiJson.long(settled, "paise") ?: 0,
            offlineCount = NadiJson.long(map, "offlineCount") ?: 0,
            terminals = (map["terminals"] as? List<*>)?.mapNotNull { it as? Map<String, Any?> } ?: emptyList(),
            recent = (map["recent"] as? List<*>)?.mapNotNull { it as? Map<String, Any?> }?.map { paymentOf(it) } ?: emptyList(),
        )
    }
}
