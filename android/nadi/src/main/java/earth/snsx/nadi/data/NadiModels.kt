package earth.snsx.nadi.data

data class NadiUser(
    val id: String = "",
    val name: String = "",
    val phone: String = "",
    val role: String = "customer",
    val kycStatus: String = "pending",
    val bankBalance: Long = 0,
    val vpa: String? = null,
    val trustScore: Long = 0,
    val businessName: String? = null,
    val category: String? = null,
    val city: String? = null,
    val consentVersion: String? = null,
    val deviceKeyId: String? = null,
) {
    val isMerchant: Boolean get() = role == "merchant" || role == "both"
}

data class NoteView(
    val id: String,
    val serial: Long,
    val value: Long,
    val expiresAt: Long,
    val profile: String,
    val cert: Map<String, Any?>,
)

data class WalletView(
    val floatPaise: Long = 0,
    val bankBalancePaise: Long = 0,
    val notes: List<NoteView> = emptyList(),
    val perTxnPaise: Long = 50_000,
    val capPaise: Long = 200_000,
    val pendingCount: Long = 0,
    val pendingPaise: Long = 0,
)

data class MerchantView(
    val id: String = "",
    val name: String = "",
    val ownerName: String = "",
    val vpa: String? = null,
    val category: String? = null,
    val city: String? = null,
    val trustScore: Long = 0,
    val terminalId: String? = null,
    val terminalKeyId: String? = null,
    val terminalName: String? = null,
)

data class PaymentView(
    val id: String = "",
    val amount: Long = 0,
    val memo: String? = null,
    val channel: String? = null,
    val offline: Boolean = false,
    val status: String = "",
    val createdAt: Long = 0,
    val settledAt: Long? = null,
    val settlementRef: String? = null,
    val payerId: String? = null,
    val payerName: String? = null,
    val merchantId: String? = null,
    val merchantName: String? = null,
    val intentRef: String? = null,
)

data class AlertView(
    val id: String = "",
    val kind: String = "",
    val title: String = "",
    val body: String = "",
    val paymentId: String? = null,
    val severity: String = "info",
    val read: Boolean = false,
    val createdAt: Long = 0,
)

data class MerchantSummary(
    val todayCount: Long = 0,
    val todayPaise: Long = 0,
    val pendingCount: Long = 0,
    val pendingPaise: Long = 0,
    val settledCount: Long = 0,
    val settledPaise: Long = 0,
    val offlineCount: Long = 0,
    val terminals: List<Map<String, Any?>> = emptyList(),
    val recent: List<PaymentView> = emptyList(),
)

data class PaymentCheck(
    val paymentId: String,
    val accepted: Boolean,
    val reasons: List<String>,
    val confidence: Double,
)

data class AcceptResult(
    val accepted: Boolean,
    val checks: List<PaymentCheck>,
    val totalPaise: Long,
    val receiptCount: Int,
    val code: String,
) {
    val confidence: Double get() = if (checks.isEmpty()) 0.0 else checks.minOf { it.confidence }
}

data class PayResult(
    val code: String,
    val payments: List<Map<String, Any?>>,
    val noteIds: List<String>,
    val totalPaise: Long,
)

data class SyncResult(
    val submitted: Int = 0,
    val accepted: Int = 0,
    val duplicates: Int = 0,
    val flagged: Int = 0,
    val settledPaise: Long = 0,
    val refs: List<String> = emptyList(),
    val errors: List<String> = emptyList(),
)

/** PINS are never returned or stored locally — only their set state. */
data class PinStatusView(
    val spinSet: Boolean = false,
    val bankingPinSet: Boolean = false,
    val updatedAt: Long = 0L,
    val lockedUntil: Long? = null,
)

/** Result of POST /api/notes/pay for a note selection (change may be returned). */
data class NotePayResult(
    val state: String = "",
    val paidPaise: Long = 0,
    val changeNoteIds: List<String> = emptyList(),
    val receiptRef: String? = null,
    val settledAt: Long? = null,
)

/**
 * One durable outbox record. The client id is also sent as the idempotency key
 * so a retry after a crash can never pay the same note selection twice.
 */
data class PaymentEvent(
    val id: String = "",
    val kind: String = "NOTE_PAY",
    val payload: Map<String, Any?> = emptyMap(),
    val createdAt: Long = 0L,
    val status: String = "pending",
    val receiptRef: String? = null,
    val error: String? = null,
    /** Local-only owner scope; never sent to the server. */
    val ownerKey: String = "",
) {
    val pending: Boolean get() = status.equals("pending", ignoreCase = true)
    val failed: Boolean get() = status.equals("failed", ignoreCase = true)
    val synced: Boolean get() = status.equals("synced", ignoreCase = true)
    val clientRef: String get() = NadiJson.string(payload, "idempotencyKey") ?: id
}

data class NotePayOutcome(
    val event: PaymentEvent,
    val result: NotePayResult? = null,
    val queued: Boolean = false,
)

/** Scanned `AMANATPAY1.<base64url JSON>` checkout payload. */
data class AmanatQrPayload(
    val slug: String = "",
    val amountPaise: Long = 0,
    val merchant: String = "",
    val mode: String = "QR",
    /** Present on a live checkout QR: settle this exact Amanat intent. */
    val intentRef: String = "",
)

data class BankLinkAccountView(
    val id: String = "",
    val accountNumber: String = "",
    val holderName: String = "",
    val bankName: String = "",
    val ifsc: String = "",
    val balancePaise: Long = 0,
    val status: String = "active",
    val role: String = "customer",
    val upiId: String? = null,
    val linkedNadiUserId: String? = null,
)

data class BankLinkDetailView(
    val id: String = "",
    val accountId: String = "",
    val accountNumber: String = "",
    val holderName: String = "",
    val bankName: String = "",
    val ifsc: String = "",
    val balancePaise: Long = 0,
    val status: String = "active",
    val createdAt: Long = 0,
)

data class BankLinkPendingView(
    val id: String = "",
    val accountId: String = "",
    val accountNumber: String = "",
    val status: String = "pending",
    val createdAt: Long = 0,
)

data class BankLinkStateView(
    val linked: Boolean = false,
    val link: BankLinkDetailView? = null,
    val bank: BankLinkAccountView? = null,
    val samePhoneAccounts: List<BankLinkAccountView> = emptyList(),
    val pendingRequest: BankLinkPendingView? = null,
    val canRequest: Boolean = false,
    val reason: String? = null,
)

/** Amanat Pay requests delivered only to the registered Nadi Pay app user. */

data class AmanatLinkView(
    val id: String = "",
    val status: String = "",
    val createdAt: Long = 0,
    val revokedAt: Long? = null,
)

data class AmanatRequestView(
    val id: String = "",
    val requestRef: String = "",
    val amanatUserId: String = "",
    val amanatName: String = "",
    val amanatPhoneMasked: String = "",
    val provider: String = "",
    val providerLabel: String = "",
    val nadiUserId: String = "",
    val accountId: String? = null,
    val accountRef: String = "",
    val accountRefMasked: String = "",
    val holderName: String = "",
    val status: String = "pending",
    val note: String? = null,
    val reason: String? = null,
    val createdAt: Long = 0,
    val decidedAt: Long? = null,
    val decidedBy: String? = null,
    val link: AmanatLinkView? = null,
)

data class NadiUiState(
    val route: String = "splash",
    val authed: Boolean = false,
    val user: NadiUser? = null,
    val wallet: WalletView? = null,
    val bankLinkState: BankLinkStateView = BankLinkStateView(),
    val transactions: List<PaymentView> = emptyList(),
    val merchants: List<MerchantView> = emptyList(),
    val alerts: List<AlertView> = emptyList(),
    val summary: MerchantSummary? = null,
    val amanatRequests: List<AmanatRequestView> = emptyList(),
    val pendingReceipts: List<Map<String, Any?>> = emptyList(),
    val spentIds: Set<String> = emptySet(),
    val lastIntent: String? = null,
    val lastSync: SyncResult? = null,
    val lastAccept: AcceptResult? = null,
    val lastPay: PayResult? = null,
    val lastNotePay: NotePayResult? = null,
    val paymentOutbox: List<PaymentEvent> = emptyList(),
    val pinStatus: PinStatusView? = null,
    val qrPayment: AmanatQrPayload? = null,
    val termsVersion: String = "nadi-offline-terms-v1.2",
    val demoOtp: String = "123456",
    val demoPin: String = "1234",
    val online: Boolean = true,
    val busy: Boolean = false,
    val error: String? = null,
    val message: String? = null,
    val requiresName: Boolean = false,
    val pendingRole: String? = null,
    val deepLink: String? = null,
)
