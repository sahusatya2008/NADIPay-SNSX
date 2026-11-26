package earth.snsx.bank.data

import android.content.Context
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import earth.snsx.bank.BuildConfig
import earth.snsx.bank.security.AppHardening
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.io.IOException
import java.util.concurrent.TimeUnit

class BankException(message: String) : Exception(message)

/**
 * Owns all network access and local persistence for the SNSX Bank demo.
 * Session data and the cached account list live only in this app's private SharedPreferences.
 */
class BankRepository(context: Context) {

    private val gson = Gson()
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val accountListType = object : TypeToken<List<BankAccount>>() {}.type

    private val api: BankApiService = Retrofit.Builder()
        .baseUrl(BuildConfig.BASE_URL)
        .client(
            AppHardening.pinnedClient().newBuilder()
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .writeTimeout(20, TimeUnit.SECONDS)
                .build(),
        )
        .addConverterFactory(GsonConverterFactory.create(gson))
        .build()
        .create(BankApiService::class.java)

    private fun authHeader(): String = "Bearer ${token().orEmpty()}"

    // ── Local persistence ────────────────────────────────────────────────────

    fun token(): String? = prefs.getString(KEY_TOKEN, null)?.takeIf { it.isNotBlank() }

    fun loadUser(): BankUser? = prefs.getString(KEY_USER, null)?.let { json ->
        runCatching { gson.fromJson(json, BankUser::class.java) }.getOrNull()
    }

    fun saveSession(token: String, user: BankUser?) {
        prefs.edit()
            .putString(KEY_TOKEN, token)
            .putString(KEY_USER, user?.let { gson.toJson(it) })
            .apply()
    }

    fun saveUser(user: BankUser) {
        prefs.edit().putString(KEY_USER, gson.toJson(user)).apply()
    }

    fun loadAccounts(): List<BankAccount> {
        val json = prefs.getString(KEY_ACCOUNTS, null) ?: return emptyList()
        return runCatching { gson.fromJson<List<BankAccount>>(json, accountListType) }.getOrNull().orEmpty()
    }

    fun saveAccounts(accounts: List<BankAccount>) {
        prefs.edit().putString(KEY_ACCOUNTS, gson.toJson(accounts)).apply()
    }

    fun selectedAccountId(): String? = prefs.getString(KEY_SELECTED_ACCOUNT, null)

    fun saveSelectedAccountId(id: String?) {
        prefs.edit().putString(KEY_SELECTED_ACCOUNT, id).apply()
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_TOKEN)
            .remove(KEY_USER)
            .remove(KEY_ACCOUNTS)
            .remove(KEY_SELECTED_ACCOUNT)
            .apply()
    }

    // ── Network ──────────────────────────────────────────────────────────────

    suspend fun requestOtp(phone: String): OtpResponse = call { api.requestOtp(OtpRequest(phone)) }

    suspend fun verify(phone: String, code: String, name: String?): AuthResponse =
        call { api.verify(VerifyRequest(phone, code, name)) }

    suspend fun me(): MeResponse = call { api.me(authHeader()) }

    suspend fun setRole(role: String): RoleResponse =
        call { api.setRole(authHeader(), RoleRequest(role = role)) }

    suspend fun logout() {
        if (token() == null) return
        runCatching { call { api.logout(authHeader()) } }
    }

    suspend fun createAccount(role: String, holderName: String, openingPaise: Long): BankAccount? =
        call { api.createAccount(authHeader(), CreateBankAccountRequest(role, holderName, openingPaise)) }.account

    suspend fun listAccounts(): List<BankAccount> = call { api.listAccounts(authHeader()) }.accounts

    suspend fun getAccount(id: String): AccountDetailResponse = call { api.getAccount(authHeader(), id) }

    suspend fun transactions(accountId: String): List<BankTransaction> =
        call { api.transactions(authHeader(), accountId) }.transactions

    suspend fun linkNadi(accountId: String, nadiUserId: String): BankLinkDetail? =
        call { api.linkNadi(authHeader(), BankLinkRequest(accountId, nadiUserId)) }.link

    suspend fun unlinkNadi(accountId: String): Boolean =
        call { api.unlinkNadi(authHeader(), UnlinkRequest(accountId)) }.ok

    suspend fun linkRequests(): List<IncomingLinkRequest> = call { api.linkRequests(authHeader()) }.requests

    suspend fun decideLinkRequest(id: String, accept: Boolean, reason: String?): LinkDecisionResponse = call {
        if (accept) api.acceptLinkRequest(authHeader(), id, LinkDecisionRequest(reason))
        else api.rejectLinkRequest(authHeader(), id, LinkDecisionRequest(reason))
    }

    suspend fun amanatRequests(): List<AmanatRequest> = call {
        api.amanatRequests(authHeader(), "SNSX_BANK").requests
    }

    suspend fun decideAmanatRequest(id: String, accept: Boolean, reason: String?): AmanatDecisionResponse = call {
        api.decideAmanatRequest(
            authHeader(),
            id,
            AmanatDecisionRequest(accept = accept, reason = reason, provider = "SNSX_BANK"),
        )
    }

    suspend fun pinStatus(): PinStatus = call { api.pinStatus(authHeader()) }

    suspend fun setupPins(spin: String, bankingPin: String): PinStatus {
        call { api.setupPins(authHeader(), PinSetupRequest(spin, bankingPin)) }
        return pinStatus()
    }

    // The server returns a bare array for payment intents, not a wrapper object.
    suspend fun paymentRequests(): List<PaymentIntent> = call { api.paymentRequests(authHeader()) }

    suspend fun approvePaymentRequest(id: String, bankingPin: String): PaymentDecisionResponse = call {
        api.approvePaymentRequest(authHeader(), id, PaymentApprovalRequest(bankingPin))
    }

    suspend fun rejectPaymentRequest(id: String, reason: String): PaymentDecisionResponse = call {
        api.rejectPaymentRequest(authHeader(), id, PaymentRejectionRequest(reason))
    }

    suspend fun moneyRequests(): List<MoneyRequest> = call { api.moneyRequests(authHeader()) }.requests

    suspend fun createMoneyRequest(accountId: String, amountPaise: Long, reason: String?): MoneyRequest? =
        call { api.createMoneyRequest(authHeader(), MoneyRequestRequest(accountId, amountPaise, reason)) }.request

    private suspend fun <T> call(block: suspend () -> T): T = withContext(Dispatchers.IO) {
        try {
            block()
        } catch (e: HttpException) {
            throw BankException(readError(e))
        } catch (e: IOException) {
            throw BankException("Network unavailable. Check your connection and try again.")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw BankException(e.message ?: "Request failed. Please try again.")
        }
    }

    private fun readError(error: HttpException): String {
        val body = error.response()?.errorBody()?.string()
        val parsed = body?.let { runCatching { gson.fromJson(it, ApiError::class.java) }.getOrNull() }
        val message = parsed?.error?.takeIf { it.isNotBlank() }
            ?: parsed?.message?.takeIf { it.isNotBlank() }
        if (message != null) return message
        return when (error.code()) {
            400 -> "The server rejected that request. Please check the details."
            401 -> "Session expired. Please sign in again."
            404 -> "Not found on the server."
            else -> "Server error (${error.code()}). Please try again."
        }
    }

    private companion object {
        const val PREFS_NAME = "snsx_bank_prefs"
        const val KEY_TOKEN = "auth_token"
        const val KEY_USER = "current_user"
        const val KEY_ACCOUNTS = "cached_accounts"
        const val KEY_SELECTED_ACCOUNT = "selected_account_id"
    }
}
