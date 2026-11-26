package earth.snsx.bank.data

/** Wire models for the live SNSX Bank demo API. All balances are virtual paise. */

data class OtpRequest(val phone: String)

data class OtpResponse(
    val sent: Boolean = false,
    val existing: Boolean = false,
    val demoCode: String? = null,
    val expiresInSeconds: Int? = null,
)

data class VerifyRequest(val phone: String, val code: String, val name: String? = null)

data class AuthResponse(
    val token: String? = null,
    val user: BankUser? = null,
    val newUser: Boolean = false,
    val requiresName: Boolean = false,
)

data class BankUser(
    val id: String = "",
    val name: String = "",
    val phone: String = "",
    val role: String = "customer",
    val status: String? = null,
    val kycStatus: String? = null,
    val vpa: String? = null,
    val bankName: String? = null,
    val bankAccount: String? = null,
    val bankIfsc: String? = null,
    val bankBalance: Long = 0L,
)

data class MeResponse(val user: BankUser? = null)

data class RoleRequest(
    val role: String,
    val businessName: String? = null,
)

data class RoleResponse(val user: BankUser? = null)

data class CreateBankAccountRequest(
    val role: String,
    val holderName: String,
    val openingPaise: Long,
)

data class CreateAccountResponse(val account: BankAccount? = null)

data class BankAccount(
    val id: String = "",
    val userId: String = "",
    val role: String = "customer",
    val holderName: String = "",
    val accountNumber: String = "",
    val upiId: String = "",
    val bankName: String = "SNSX Bank (Demo)",
    val ifsc: String = "",
    val balancePaise: Long = 0L,
    val status: String = "active",
    val createdAt: String = "",
    val linkedNadiUserId: String? = null,
    val linkedNadiName: String? = null,
    val linkedNadiPhone: String? = null,
    val linkStatus: String? = null,
)

data class AccountsResponse(val accounts: List<BankAccount> = emptyList())

data class AccountDetailResponse(
    val account: BankAccount? = null,
    val transactions: List<BankTransaction> = emptyList(),
    val link: BankLinkDetail? = null,
)

data class BankTransaction(
    val id: String = "",
    val accountId: String? = null,
    val kind: String = "",
    val amountPaise: Long = 0L,
    val counterparty: String? = null,
    val reference: String? = null,
    val createdAt: String = "",
)

data class TransactionsResponse(val transactions: List<BankTransaction> = emptyList())

data class BankLinkRequest(val accountId: String, val nadiUserId: String)

data class BankLinkResponse(val link: BankLinkDetail? = null)

data class BankLinkDetail(
    val id: String = "",
    val accountId: String? = null,
    val nadiUserId: String = "",
    val nadiName: String? = null,
    val nadiPhone: String? = null,
    val status: String = "active",
    val createdAt: String = "",
)

data class UnlinkRequest(val accountId: String)

data class IncomingLinkRequest(
    val id: String = "",
    val accountId: String = "",
    val accountNumber: String = "",
    val holderName: String = "",
    val accountStatus: String = "active",
    val nadiUserId: String = "",
    val nadiName: String? = null,
    val nadiPhone: String? = null,
    val status: String = "pending",
    val reason: String? = null,
    val createdAt: String = "",
    val decidedAt: String? = null,
)

data class IncomingLinkRequestsResponse(val requests: List<IncomingLinkRequest> = emptyList())

data class LinkDecisionRequest(val reason: String? = null)

data class LinkDecisionResponse(
    val requestId: String = "",
    val status: String = "",
    val link: BankLinkDetail? = null,
)

data class MoneyRequest(
    val id: String = "",
    val accountId: String = "",
    val accountNumber: String = "",
    val holderName: String = "",
    val amountPaise: Long = 0L,
    val status: String = "pending",
    val reason: String? = null,
    val adminNote: String? = null,
    val reference: String = "",
    val createdAt: String = "",
    val decidedAt: String? = null,
    val decidedByName: String? = null,
)

data class MoneyRequestsResponse(val requests: List<MoneyRequest> = emptyList())

data class MoneyRequestRequest(
    val accountId: String,
    val amountPaise: Long,
    val reason: String? = null,
)

data class MoneyRequestResponse(val request: MoneyRequest? = null)

/** Amanat Pay connection requests, delivered only to the owning Android app. */

data class AmanatLink(
    val id: String = "",
    val status: String = "",
    val createdAt: Long = 0L,
    val revokedAt: Long? = null,
)

data class AmanatRequest(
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
    val createdAt: Long = 0L,
    val decidedAt: Long? = null,
    val decidedBy: String? = null,
    val link: AmanatLink? = null,
)

data class AmanatRequestsResponse(val requests: List<AmanatRequest> = emptyList())

data class AmanatDecisionRequest(
    val accept: Boolean,
    val reason: String? = null,
    val provider: String = "SNSX_BANK",
)

data class AmanatDecisionResponse(
    val request: AmanatRequest? = null,
    val linkId: String? = null,
    val status: String = "",
)

/** PINS live only on the server; these models carry set/not-set flags and the setup request. */
data class PinStatus(
    val spinSet: Boolean = false,
    val bankingPinSet: Boolean = false,
    val updatedAt: Long = 0L,
    val lockedUntil: Long? = null,
)

data class PinSetupRequest(val spin: String, val bankingPin: String)

data class PinSetupResponse(val ok: Boolean = false, val status: String? = null)

/** Amanat checkout intents. Approval is app-only and always needs the banking PIN. */
data class PaymentIntent(
    val id: String = "",
    val intentRef: String = "",
    val amountPaise: Long = 0L,
    val mode: String = "",
    val provider: String = "",
    val merchantName: String = "",
    val state: String = "PENDING",
    val createdAt: String = "",
    val expiresAt: String = "",
)

data class PaymentApprovalRequest(val bankingPin: String)

data class PaymentRejectionRequest(val reason: String)

/** The app endpoint returns the same `{ "requests": [...] }` envelope as the other list routes. */
data class PaymentRequestsResponse(val requests: List<PaymentIntent> = emptyList())

data class PaymentDecisionResponse(val ok: Boolean = false, val state: String? = null)

data class OkResponse(val ok: Boolean = false)

data class ApiError(val error: String? = null, val message: String? = null)

data class BankUiState(
    val authed: Boolean = false,
    val user: BankUser? = null,
    val accounts: List<BankAccount> = emptyList(),
    val selectedAccountId: String? = null,
    val accountDetail: AccountDetailResponse? = null,
    val settlements: List<BankTransaction> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
    val info: String? = null,
    val otpSent: Boolean = false,
    val demoCode: String? = null,
    val existingUser: Boolean = false,
    val requiresName: Boolean = false,
    val phone: String = "",
    val lastCreatedAccount: BankAccount? = null,
    val lastLink: BankLinkDetail? = null,
    val linkRequests: List<IncomingLinkRequest> = emptyList(),
    val moneyRequests: List<MoneyRequest> = emptyList(),
    val amanatRequests: List<AmanatRequest> = emptyList(),
    val pinStatus: PinStatus? = null,
    val paymentRequests: List<PaymentIntent> = emptyList(),
)
