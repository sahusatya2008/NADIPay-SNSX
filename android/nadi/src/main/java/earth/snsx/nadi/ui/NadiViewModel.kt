package earth.snsx.nadi.ui

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import earth.snsx.nadi.NadiApp
import earth.snsx.nadi.data.AmanatQrPayload
import earth.snsx.nadi.data.MerchantView
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.q.AmanatPayCodec
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class NadiViewModelFactory(private val app: NadiApp) : ViewModelProvider.Factory {
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        @Suppress("UNCHECKED_CAST")
        return NadiViewModel(app) as T
    }
}

class NadiViewModel(private val app: NadiApp) : AndroidViewModel(app) {
    private val repo = app.repository
    private val store = app.store
    private val _state = MutableStateFlow(NadiUiState())
    val state: StateFlow<NadiUiState> = _state.asStateFlow()

    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private val connectivity = getApplication<Application>().getSystemService(ConnectivityManager::class.java)

    init {
        _state.value = _state.value.copy(
            authed = store.token != null,
            spentIds = store.spentIds,
            pendingReceipts = store.pendingReceipts,
            paymentOutbox = store.paymentOutbox,
            lastIntent = store.lastIntent,
            online = repo.isOnline(),
            deepLink = NadiApp.deepLinkIntent,
        )
        if (store.token != null) {
            viewModelScope.launch {
                runCatching { publish(repo.refreshAll()) }
                    .onFailure { _state.value = _state.value.copy(error = it.message ?: "Could not refresh wallet") }
                runCatching { _state.value = _state.value.copy(pinStatus = repo.pinStatus()) }
                runCatching { syncQuiet() }
            }
        }
        try {
            networkCallback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    _state.value = _state.value.copy(online = true)
                    if (store.token != null) {
                        viewModelScope.launch {
                            runCatching { publish(repo.refreshAll()) }
                            runCatching { syncQuiet() }
                        }
                    }
                }

                override fun onLost(network: Network) {
                    _state.value = _state.value.copy(online = false)
                }
            }.also { connectivity?.registerDefaultNetworkCallback(it) }
        } catch (e: SecurityException) {
            // Permission not granted: manual online status still works.
        }
    }

    override fun onCleared() {
        networkCallback?.let { runCatching { connectivity?.unregisterNetworkCallback(it) } }
        super.onCleared()
    }

    private fun publish(snapshot: earth.snsx.nadi.data.Snapshot) {
        _state.value = _state.value.copy(
            authed = store.token != null,
            user = snapshot.user,
            wallet = snapshot.wallet,
            bankLinkState = snapshot.bankLinkState,
            transactions = snapshot.transactions,
            merchants = snapshot.merchants,
            alerts = snapshot.alerts,
            summary = snapshot.summary,
            amanatRequests = snapshot.amanatRequests,
            termsVersion = snapshot.termsVersion,
            demoOtp = snapshot.demoOtp,
            demoPin = snapshot.demoPin,
            spentIds = store.spentIds,
            pendingReceipts = store.pendingReceipts,
            paymentOutbox = store.paymentOutbox,
            lastIntent = store.lastIntent,
        )
    }

    fun navigate(route: String) {
        _state.value = _state.value.copy(route = route)
        NadiApp.deepLinkIntent = null
    }

    fun consumeNavigation() {
        _state.value = _state.value.copy(route = "")
    }

    fun consumeDeepLink() {
        _state.value = _state.value.copy(deepLink = null)
        NadiApp.deepLinkIntent = null
    }

    fun clearMessage() {
        _state.value = _state.value.copy(message = null)
    }

    fun clearError() {
        _state.value = _state.value.copy(error = null)
    }

    fun setRoleHint(role: String) {
        _state.value = _state.value.copy(pendingRole = role)
    }

    private suspend fun action(block: suspend () -> Unit) {
        _state.value = _state.value.copy(busy = true, error = null)
        try {
            block()
        } catch (e: Exception) {
            _state.value = _state.value.copy(error = e.message ?: "Something went wrong")
        } finally {
            _state.value = _state.value.copy(busy = false)
        }
    }

    fun requestOtp(phone: String) = viewModelScope.launch {
        action {
            val demoCode = repo.requestOtp(phone)
            publish(repo.snapshot())
            _state.value = _state.value.copy(
                message = "OTP sent. Demo code: $demoCode",
                requiresName = false,
            )
        }
    }

    fun verifyOtp(phone: String, code: String, name: String, onSignedIn: () -> Unit) = viewModelScope.launch {
        action {
            val outcome = repo.verifyOtp(phone, code, name.ifBlank { null })
            if (outcome.requiresName) {
                _state.value = _state.value.copy(
                    requiresName = true,
                    message = "New number: enter your name and verify again",
                )
                return@action
            }
            publish(repo.bootstrap(_state.value.pendingRole))
            _state.value = _state.value.copy(
                message = "Signed in as ${outcome.user?.role ?: "customer"}",
                pendingRole = null,
                requiresName = false,
            )
            onSignedIn()
        }
    }

    fun refresh() = viewModelScope.launch {
        action { publish(repo.refreshAll()) }
    }

    fun topUp(rupees: Long, pin: String) = viewModelScope.launch {
        action {
            publish(repo.topUp(rupees * 100, pin))
            _state.value = _state.value.copy(message = "Signed notes loaded into your wallet")
        }
    }

    fun refreshBankLink() = viewModelScope.launch {
        action { publish(repo.refreshBankLinkState()) }
    }

    fun requestBankLink(accountId: String? = null) = viewModelScope.launch {
        action {
            publish(repo.requestBankLink(accountId))
            _state.value = _state.value.copy(
                message = "Bank link request sent. Approve it in the SNSX Bank app.",
            )
        }
    }

    fun refreshAmanatRequests() = viewModelScope.launch {
        action { publish(repo.refreshAmanatRequests()) }
    }

    fun decideAmanatRequest(
        id: String,
        accept: Boolean,
        reason: String? = null,
    ) = viewModelScope.launch {
        action {
            publish(repo.decideAmanatRequest(id, accept, reason))
            _state.value = _state.value.copy(
                message = if (accept) {
                    "Amanat connection approved for Nadi Pay. Identity only — no money moved."
                } else {
                    "Amanat connection request rejected in Nadi Pay."
                },
            )
        }
    }

    fun refreshPinStatus() = viewModelScope.launch {
        action {
            _state.value = _state.value.copy(pinStatus = repo.pinStatus())
        }
    }

    fun setupPins(spin: String, bankingPin: String, onDone: () -> Unit) = viewModelScope.launch {
        action {
            val status = repo.setupPins(spin, bankingPin)
            _state.value = _state.value.copy(
                pinStatus = status,
                message = "sPIN and banking PIN saved on the server. This app never stores the PIN values.",
            )
            onDone()
        }
    }

    /** Parse a scanned or pasted AMANATPAY1 payload and pre-fill the note-pay flow. */
    fun prepareQrPayment(scanned: String) = viewModelScope.launch {
        action {
            val payload: AmanatQrPayload = AmanatPayCodec.parse(scanned)
            _state.value = _state.value.copy(
                qrPayment = payload,
                message = "Amanat QR loaded · ${payload.merchant} · ₹${payload.amountPaise / 100}",
            )
        }
    }

    fun clearQrPayment() {
        _state.value = _state.value.copy(qrPayment = null)
    }

    fun payWithNotes(amountPaise: Long, noteIds: List<String>, intentRef: String?) = viewModelScope.launch {
        action {
            val outcome = repo.payWithNotes(amountPaise, noteIds, intentRef)
            _state.value = _state.value.copy(
                spentIds = store.spentIds,
                paymentOutbox = store.paymentOutbox,
                lastNotePay = outcome.result,
            )
            when {
                outcome.result != null -> {
                    val change = outcome.result.changeNoteIds
                    _state.value = _state.value.copy(
                        message = "Paid ₹${outcome.result.paidPaise / 100}" +
                            (outcome.result.receiptRef?.let { " · receipt $it" } ?: "") +
                            if (change.isEmpty()) "" else " · change note(s) ${change.joinToString(", ")}",
                    )
                }
                outcome.event.failed -> throw IllegalStateException(
                    outcome.event.error ?: "The server rejected this note payment",
                )
                else -> _state.value = _state.value.copy(
                    message = "Payment queued offline · pending receipt ref ${outcome.event.clientRef}. " +
                        "It will settle automatically when you reconnect.",
                )
            }
        }
    }

    fun generateCode(merchant: MerchantView, amountPaise: Long, memo: String) = viewModelScope.launch {
        action {
            val result = repo.createPaymentCode(merchant, amountPaise, memo)
            _state.value = _state.value.copy(
                lastPay = result,
                spentIds = store.spentIds,
                message = "Signed ${result.payments.size} note(s) for ₹${amountPaise / 100}",
            )
        }
    }

    fun accept(code: String) = viewModelScope.launch {
        action {
            val result = repo.acceptCode(code)
            publish(repo.snapshot())
            _state.value = _state.value.copy(
                lastAccept = result,
                message = if (result.accepted) {
                    "ACCEPT · ${result.receiptCount} receipt(s) queued"
                } else {
                    "REJECT · ${result.checks.firstOrNull()?.reasons?.firstOrNull() ?: "invalid payment"}"
                },
            )
        }
    }

    fun replayLast() = viewModelScope.launch {
        action {
            val code = store.lastIntent ?: throw IllegalStateException("No prior intent to replay")
            val result = repo.acceptCode(code)
            publish(repo.snapshot())
            _state.value = _state.value.copy(
                lastAccept = result,
                message = if (result.accepted) {
                    "Replay accepted (unexpected)"
                } else {
                    "Replay rejected: ${result.checks.firstOrNull()?.reasons?.firstOrNull()}"
                },
            )
        }
    }

    fun meshSimulation() = viewModelScope.launch {
        action {
            val spent = store.spentIds.size
            val pending = store.pendingReceipts.size
            val peers = 6
            val confidence = (0.62 + 0.28 * (peers / 6.0) - 0.1 * 0.01).coerceIn(0.62, 0.95)
            _state.value = _state.value.copy(
                message = "Local spent-note filter: $spent note(s) · $pending queued receipt(s) · mesh confidence ${"%.2f".format(confidence)}",
            )
        }
    }

    private suspend fun syncQuiet() {
        val result = repo.syncPending()
        _state.value = _state.value.copy(paymentOutbox = store.paymentOutbox, spentIds = store.spentIds)
        if (result.submitted > 0) {
            runCatching { publish(repo.refreshAll()) }
            _state.value = _state.value.copy(
                lastSync = result,
                message = "Settled ${result.accepted} payment(s) · ₹${result.settledPaise / 100}" +
                    (result.refs.firstOrNull()?.let { " · ref $it" } ?: ""),
            )
        }
    }

    fun sync() = viewModelScope.launch {
        action {
            val result = repo.syncPending()
            publish(repo.refreshAll())
            _state.value = _state.value.copy(
                lastSync = result,
                paymentOutbox = store.paymentOutbox,
                spentIds = store.spentIds,
                message = if (result.submitted == 0) {
                    "No pending payments to settle"
                } else {
                    "Submitted ${result.submitted} · accepted ${result.accepted} · duplicates ${result.duplicates} · ₹${result.settledPaise / 100} settled"
                },
            )
        }
    }

    fun changeRole(role: String, business: String, category: String, city: String) = viewModelScope.launch {
        action {
            publish(repo.changeRole(role, business, category, city))
            _state.value = _state.value.copy(message = "Profile role updated")
        }
    }

    fun consent() = viewModelScope.launch {
        action {
            publish(repo.submitConsent())
            _state.value = _state.value.copy(message = "Offline terms accepted")
        }
    }

    fun submitKyc(pan: String, aadhaar: String) = viewModelScope.launch {
        action {
            publish(repo.submitKyc(pan, aadhaar))
            _state.value = _state.value.copy(message = "KYC details submitted")
        }
    }

    fun registerTerminal(name: String) = viewModelScope.launch {
        action {
            val keyId = repo.registerTerminal(name)
            _state.value = _state.value.copy(message = "Terminal registered · key $keyId")
        }
    }

    fun dispute(paymentId: String, reason: String) = viewModelScope.launch {
        action {
            val id = repo.dispute(paymentId, reason)
            publish(repo.refreshAll())
            _state.value = _state.value.copy(message = "Dispute filed · $id")
        }
    }

    fun markAlertsRead() = viewModelScope.launch {
        action { publish(repo.markAlertsRead()) }
    }

    fun logout(onDone: () -> Unit) = viewModelScope.launch {
        repo.logout()
        _state.value = NadiUiState(online = repo.isOnline())
        onDone()
    }
}
