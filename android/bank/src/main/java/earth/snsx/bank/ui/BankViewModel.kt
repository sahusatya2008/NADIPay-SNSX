package earth.snsx.bank.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import earth.snsx.bank.BankApp
import earth.snsx.bank.data.BankAccount
import earth.snsx.bank.data.BankException
import earth.snsx.bank.data.BankRepository
import earth.snsx.bank.data.BankUiState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlin.math.roundToLong

class BankViewModelFactory(private val app: BankApp) : ViewModelProvider.Factory {
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        @Suppress("UNCHECKED_CAST")
        return BankViewModel(app) as T
    }
}

class BankViewModel(app: Application) : AndroidViewModel(app) {

    private val repo = BankRepository(app)
    private val _state = MutableStateFlow(BankUiState())
    val state: StateFlow<BankUiState> = _state.asStateFlow()

    init {
        if (repo.token() != null) {
            _state.update {
                it.copy(
                    authed = true,
                    user = repo.loadUser(),
                    accounts = repo.loadAccounts(),
                    selectedAccountId = repo.selectedAccountId(),
                )
            }
            viewModelScope.launch {
                runCatching { refreshMe() }.onFailure { report(it) }
                runCatching { fetchAccounts() }.onFailure { report(it) }
                runCatching { fetchRequests() }.onFailure { report(it) }
                runCatching { fetchAmanatRequests() }.onFailure { report(it) }
                runCatching { fetchPaymentRequests() }.onFailure { report(it) }
                runCatching { fetchPinStatus() }.onFailure { report(it) }
            }
        }
    }

    // ── Auth ─────────────────────────────────────────────────────────────────

    fun requestOtp(rawPhone: String) {
        val phone = rawPhone.filter { it.isDigit() }.take(10)
        if (phone.length != 10) {
            _state.update { it.copy(error = "Enter a valid 10-digit mobile number.") }
            return
        }
        launch {
            val result = repo.requestOtp(phone)
            _state.update {
                it.copy(
                    phone = phone,
                    otpSent = true,
                    demoCode = result.demoCode ?: it.demoCode,
                    existingUser = result.existing,
                    info = "Verification code sent for $phone.",
                )
            }
        }
    }

    fun verifyOtp(code: String, name: String?) {
        val phone = _state.value.phone
        if (phone.length != 10) {
            _state.update { it.copy(error = "Request a verification code first.") }
            return
        }
        if (code.filter { it.isDigit() }.length != 6) {
            _state.update { it.copy(error = "Enter the 6-digit verification code.") }
            return
        }
        launch {
            val result = repo.verify(phone, code.filter { it.isDigit() }, name?.trim()?.takeIf { it.isNotBlank() })
            if (result.requiresName || result.token.isNullOrBlank()) {
                _state.update {
                    it.copy(
                        requiresName = true,
                        info = "New demo profile — enter your name and verify again.",
                    )
                }
                return@launch
            }
            repo.saveSession(result.token, result.user)
            _state.update {
                it.copy(
                    authed = true,
                    user = result.user ?: it.user,
                    otpSent = false,
                    requiresName = false,
                    demoCode = null,
                    error = null,
                    info = "Signed in to the SNSX demo bank.",
                )
            }
            runCatching { refreshMe() }.onFailure { report(it) }
            runCatching { fetchAccounts() }.onFailure { report(it) }
            runCatching { fetchRequests() }.onFailure { report(it) }
            runCatching { fetchAmanatRequests() }.onFailure { report(it) }
            runCatching { fetchPaymentRequests() }.onFailure { report(it) }
            runCatching { fetchPinStatus() }.onFailure { report(it) }
        }
    }

    fun resetOtp() {
        _state.update {
            it.copy(
                otpSent = false,
                requiresName = false,
                phone = "",
                demoCode = null,
                error = null,
                info = null,
            )
        }
    }

    fun logout() {
        launch(busy = false, clearMessages = false) {
            repo.logout()
            repo.clearSession()
            _state.value = BankUiState(info = "Signed out. Your demo records remain on the SNSX server.")
        }
    }

    // ── Accounts ─────────────────────────────────────────────────────────────

    fun refresh() {
        launch(busy = true) {
            refreshMe()
            fetchAccounts()
            fetchRequests()
            runCatching { fetchAmanatRequests() }.onFailure { report(it) }
            runCatching { fetchPaymentRequests() }.onFailure { report(it) }
            runCatching { fetchPinStatus() }.onFailure { report(it) }
            _state.update { it.copy(info = "Bank data refreshed from the server.") }
        }
    }

    fun loadAccounts() {
        launch(busy = true) {
            fetchAccounts()
        }
    }

    fun refreshRequests() {
        launch(busy = true) {
            fetchRequests()
            fetchAccounts()
            _state.update { it.copy(info = "Requests and account balances refreshed.") }
        }
    }

    fun refreshAmanatRequests() {
        launch(busy = true) {
            fetchAmanatRequests()
            _state.update { it.copy(info = "Amanat requests refreshed.") }
        }
    }

    fun selectAccount(id: String) {
        repo.saveSelectedAccountId(id)
        _state.update { it.copy(selectedAccountId = id) }
    }

    fun loadAccountDetail(id: String) {
        launch(busy = true) {
            fetchDetail(id)
        }
    }

    fun createAccount(role: String, holderName: String, openingRupees: String) {
        val name = holderName.trim()
        if (name.length < 2) {
            _state.update { it.copy(error = "Enter the account holder name.") }
            return
        }
        val rupees = openingRupees.trim().toDoubleOrNull()
        if (rupees == null || rupees < 0.0 || rupees > 10_000.0) {
            _state.update { it.copy(error = "Opening balance must be between ₹0 and ₹10,000.") }
            return
        }
        val normalizedRole = role.lowercase()
        if (normalizedRole !in setOf("customer", "merchant", "both")) {
            _state.update { it.copy(error = "Choose customer or merchant.") }
            return
        }
        launch {
            val account = repo.createAccount(normalizedRole, name, (rupees * 100).roundToLong())
                ?: throw BankException("The server did not return the new account.")
            val accounts = listOf(account) + _state.value.accounts.filter { it.id != account.id }
            repo.saveAccounts(accounts)
            repo.saveSelectedAccountId(account.id)
            _state.update {
                it.copy(
                    accounts = accounts,
                    selectedAccountId = account.id,
                    lastCreatedAccount = account,
                    info = "Demo account created and recorded on the SNSX server.",
                )
            }
            refreshSettlements(accounts)
        }
    }

    fun clearCreatedAccount() {
        _state.update { it.copy(lastCreatedAccount = null) }
    }

    // ── Nadi Pay linkage ─────────────────────────────────────────────────────

    fun linkNadi(accountId: String, nadiUserId: String) {
        val target = nadiUserId.trim()
        if (target.isBlank()) {
            _state.update { it.copy(error = "Enter the Nadi Pay user ID to link.") }
            return
        }
        launch {
            val link = repo.linkNadi(accountId, target)
            _state.update {
                it.copy(
                    lastLink = link,
                    info = "Nadi Pay user linked. This is a demo linkage, no real money moves.",
                )
            }
            refreshAfterLinkChange(accountId)
        }
    }

    fun unlinkNadi(accountId: String) {
        launch {
            val ok = repo.unlinkNadi(accountId)
            if (!ok) throw BankException("The server did not confirm the unlink.")
            _state.update {
                it.copy(
                    lastLink = null,
                    accountDetail = if (it.accountDetail?.account?.id == accountId) null else it.accountDetail,
                    info = "Nadi Pay linkage removed for this demo account.",
                )
            }
            refreshAfterLinkChange(accountId)
        }
    }

    fun linkMyNadi(accountId: String) {
        val nadiUserId = _state.value.user?.id
        if (nadiUserId.isNullOrBlank()) {
            _state.update { it.copy(error = "Sign in before linking a Nadi Pay account.") }
            return
        }
        launch {
            val link = repo.linkNadi(accountId, nadiUserId)
            _state.update {
                it.copy(
                    lastLink = link,
                    info = "Linked to Nadi Pay using the same registered mobile number. Demo only.",
                )
            }
            refreshAfterLinkChange(accountId)
        }
    }

    fun decideLinkRequest(requestId: String, accept: Boolean, reason: String? = null) {
        launch {
            val result = repo.decideLinkRequest(requestId, accept, reason?.trim()?.takeIf { it.isNotBlank() })
            _state.update {
                it.copy(
                    info = if (accept) {
                        "Bank link request accepted. Nadi Pay can load notes from this account."
                    } else {
                        "Bank link request rejected. Nadi Pay remains unlinked."
                    },
                )
            }
            fetchRequests()
            result.link?.accountId?.let { accountId ->
                runCatching { fetchDetail(accountId) }.onFailure { error -> report(error) }
            }
            fetchAccounts()
        }
    }

    fun decideAmanatRequest(requestId: String, accept: Boolean, reason: String? = null) {
        launch {
            val result = repo.decideAmanatRequest(
                requestId,
                accept,
                reason?.trim()?.takeIf { it.isNotBlank() },
            )
            _state.update {
                it.copy(
                    info = if (accept) {
                        "Amanat connection approved for SNSX Bank. ${result.linkId?.let { id -> "Link $id is active." } ?: ""}".trim()
                    } else {
                        "Amanat connection request rejected in SNSX Bank."
                    },
                )
            }
            fetchAmanatRequests()
        }
    }

    // ── Amanat PINS and payment intents ───────────────────────────────────────

    fun refreshPinStatus() {
        launch { fetchPinStatus() }
    }

    fun setupPins(spin: String, bankingPin: String) {
        launch {
            val status = repo.setupPins(spin, bankingPin)
            _state.update {
                it.copy(
                    pinStatus = status,
                    info = "sPIN and banking PIN saved on the server. PIN values are not stored in this app.",
                )
            }
        }
    }

    fun refreshPaymentRequests() {
        launch(busy = true) {
            fetchPaymentRequests()
            _state.update { it.copy(info = "Amanat payment intents refreshed.") }
        }
    }

    /** Approval only happens here, with the banking PIN entered in the approval sheet. */
    fun approvePaymentRequest(id: String, bankingPin: String) {
        launch {
            val decision = repo.approvePaymentRequest(id, bankingPin)
            val settled = decision.state?.takeIf { it.isNotBlank() } ?: "approved"
            _state.update { it.copy(info = "Amanat payment $settled in SNSX Bank only.") }
            val selected = _state.value.selectedAccountId
            fetchAccounts()
            if (selected != null) runCatching { fetchDetail(selected) }
            fetchPaymentRequests()
        }
    }

    fun rejectPaymentRequest(id: String, reason: String) {
        launch {
            val decision = repo.rejectPaymentRequest(id, reason.trim().takeIf { it.isNotBlank() } ?: "Declined in SNSX Bank")
            val settled = decision.state?.takeIf { it.isNotBlank() } ?: "rejected"
            _state.update { it.copy(info = "Amanat payment $settled in SNSX Bank.") }
            fetchPaymentRequests()
        }
    }

    fun requestMoney(accountId: String, amountRupees: String, reason: String) {
        val rupees = amountRupees.trim().toDoubleOrNull()
        val paise = if (rupees == null) 0L else (rupees * 100).roundToLong()
        if (rupees == null || paise < 10_000L || paise > 1_000_000L || paise % 10_000L != 0L) {
            _state.update { it.copy(error = "Enter ₹100–₹10,000 in multiples of ₹100.") }
            return
        }
        val account = _state.value.accounts.firstOrNull { it.id == accountId }
        if (account == null) {
            _state.update { it.copy(error = "Choose a bank account first.") }
            return
        }
        if (!account.role.equals("customer", ignoreCase = true)) {
            _state.update { it.copy(error = "Add money is available for customer accounts only.") }
            return
        }
        launch {
            val request = repo.createMoneyRequest(accountId, paise, reason.trim().takeIf { it.isNotBlank() })
                ?: throw BankException("The server did not return the add-money request.")
            fetchRequests()
            runCatching { fetchDetail(accountId) }.onFailure { error -> report(error) }
            _state.update {
                it.copy(info = "₹${"%,.0f".format(rupees)} request ${request.reference} is pending admin approval.")
            }
        }
    }

    private suspend fun refreshAfterLinkChange(accountId: String) {
        fetchAccounts()
        fetchRequests()
        if (_state.value.selectedAccountId == accountId) {
            runCatching { fetchDetail(accountId) }.onFailure { report(it) }
        }
    }

    // ── Profile role ─────────────────────────────────────────────────────────

    fun switchRole(role: String) {
        val normalized = role.lowercase()
        if (normalized !in setOf("customer", "merchant", "both")) return
        launch {
            val user = repo.setRole(normalized).user
            if (user != null) {
                repo.saveUser(user)
                _state.update { it.copy(user = user) }
            }
            fetchAccounts()
            _state.update { it.copy(info = "Profile role set to ${normalized.replaceFirstChar { c -> c.uppercase() }}.") }
        }
    }

    fun clearError() {
        _state.update { it.copy(error = null) }
    }

    fun clearInfo() {
        _state.update { it.copy(info = null) }
    }

    // ── Internal helpers ─────────────────────────────────────────────────────

    private suspend fun refreshMe() {
        val user = repo.me().user ?: return
        repo.saveUser(user)
        _state.update { it.copy(user = user) }
    }

    private suspend fun fetchAccounts() {
        val accounts = repo.listAccounts()
        repo.saveAccounts(accounts)
        _state.update { it.copy(accounts = accounts) }
        refreshSettlements(accounts)
    }

    private suspend fun fetchRequests() {
        val links = repo.linkRequests()
        val money = repo.moneyRequests()
        _state.update { it.copy(linkRequests = links, moneyRequests = money) }
    }

    private suspend fun fetchAmanatRequests() {
        val requests = repo.amanatRequests()
        _state.update { it.copy(amanatRequests = requests) }
    }

    private suspend fun fetchPaymentRequests() {
        val requests = repo.paymentRequests()
        _state.update { it.copy(paymentRequests = requests) }
    }

    private suspend fun fetchPinStatus() {
        val status = repo.pinStatus()
        _state.update { it.copy(pinStatus = status) }
    }

    private suspend fun fetchDetail(id: String) {
        repo.saveSelectedAccountId(id)
        val detail = repo.getAccount(id)
        val account = detail.account ?: throw BankException("Bank account not found on the server.")
        val accounts = _state.value.accounts.map { if (it.id == account.id) account else it }
        if (accounts.none { it.id == account.id }) {
            _state.update { it.copy(accounts = listOf(account) + accounts) }
        } else {
            _state.update { it.copy(accounts = accounts) }
        }
        repo.saveAccounts(_state.value.accounts)
        _state.update { it.copy(accountDetail = detail, selectedAccountId = id) }
    }

    private suspend fun refreshSettlements(accounts: List<BankAccount>) {
        val merchantIds = accounts
            .filter { it.role.equals("merchant", true) || it.role.equals("both", true) }
            .map { it.id }
        val credits = merchantIds
            .flatMap { id -> runCatching { repo.transactions(id) }.getOrDefault(emptyList()) }
            .filter { it.kind.equals("CREDIT", true) }
            .sortedByDescending { it.createdAt }
            .take(25)
        _state.update { it.copy(settlements = credits) }
    }

    private fun report(throwable: Throwable) {
        val message = when (throwable) {
            is BankException -> throwable.message
            else -> throwable.message ?: "Request failed."
        }
        _state.update { it.copy(error = message) }
    }

    private fun launch(
        busy: Boolean = true,
        clearMessages: Boolean = true,
        block: suspend () -> Unit,
    ) {
        viewModelScope.launch {
            if (clearMessages) _state.update { it.copy(error = null, info = null) }
            if (busy) _state.update { it.copy(loading = true) }
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: BankException) {
                _state.update { it.copy(error = e.message ?: "Request failed.") }
            } catch (e: Exception) {
                _state.update { it.copy(error = e.message ?: "Something went wrong. Please try again.") }
            } finally {
                if (busy) _state.update { it.copy(loading = false) }
            }
        }
    }
}
