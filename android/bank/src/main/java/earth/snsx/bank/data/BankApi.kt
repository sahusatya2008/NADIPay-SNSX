package earth.snsx.bank.data

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface BankApiService {

    @POST("api/auth/otp")
    suspend fun requestOtp(@Body body: OtpRequest): OtpResponse

    @POST("api/auth/verify")
    suspend fun verify(@Body body: VerifyRequest): AuthResponse

    @GET("api/me")
    suspend fun me(@Header("Authorization") auth: String): MeResponse

    @POST("api/profile/role")
    suspend fun setRole(
        @Header("Authorization") auth: String,
        @Body body: RoleRequest,
    ): RoleResponse

    @POST("api/auth/logout")
    suspend fun logout(@Header("Authorization") auth: String): OkResponse

    @POST("api/bank/accounts")
    suspend fun createAccount(
        @Header("Authorization") auth: String,
        @Body body: CreateBankAccountRequest,
    ): CreateAccountResponse

    @GET("api/bank/accounts")
    suspend fun listAccounts(@Header("Authorization") auth: String): AccountsResponse

    @GET("api/bank/accounts/{id}")
    suspend fun getAccount(
        @Header("Authorization") auth: String,
        @Path("id") id: String,
    ): AccountDetailResponse

    @GET("api/bank/transactions")
    suspend fun transactions(
        @Header("Authorization") auth: String,
        @Query("accountId") accountId: String,
    ): TransactionsResponse

    @POST("api/bank/link")
    suspend fun linkNadi(
        @Header("Authorization") auth: String,
        @Body body: BankLinkRequest,
    ): BankLinkResponse

    @POST("api/bank/unlink")
    suspend fun unlinkNadi(
        @Header("Authorization") auth: String,
        @Body body: UnlinkRequest,
    ): OkResponse

    @GET("api/bank/link-requests")
    suspend fun linkRequests(@Header("Authorization") auth: String): IncomingLinkRequestsResponse

    @POST("api/bank/link-requests/{id}/accept")
    suspend fun acceptLinkRequest(
        @Header("Authorization") auth: String,
        @Path("id") id: String,
        @Body body: LinkDecisionRequest,
    ): LinkDecisionResponse

    @POST("api/bank/link-requests/{id}/reject")
    suspend fun rejectLinkRequest(
        @Header("Authorization") auth: String,
        @Path("id") id: String,
        @Body body: LinkDecisionRequest,
    ): LinkDecisionResponse

    @GET("api/bank/money-requests")
    suspend fun moneyRequests(@Header("Authorization") auth: String): MoneyRequestsResponse

    @POST("api/bank/money-requests")
    suspend fun createMoneyRequest(
        @Header("Authorization") auth: String,
        @Body body: MoneyRequestRequest,
    ): MoneyRequestResponse

    @GET("api/amanat/requests")
    suspend fun amanatRequests(
        @Header("Authorization") auth: String,
        @Query("provider") provider: String,
    ): AmanatRequestsResponse

    @POST("api/amanat/requests/{id}/decide")
    suspend fun decideAmanatRequest(
        @Header("Authorization") auth: String,
        @Path("id") id: String,
        @Body body: AmanatDecisionRequest,
    ): AmanatDecisionResponse

    @GET("api/pins/status")
    suspend fun pinStatus(@Header("Authorization") auth: String): PinStatus

    @POST("api/pins/setup")
    suspend fun setupPins(
        @Header("Authorization") auth: String,
        @Body body: PinSetupRequest,
    ): PinSetupResponse

    @GET("api/payment-requests")
    suspend fun paymentRequests(@Header("Authorization") auth: String): PaymentRequestsResponse

    @POST("api/payment-requests/{id}/approve")
    suspend fun approvePaymentRequest(
        @Header("Authorization") auth: String,
        @Path("id") id: String,
        @Body body: PaymentApprovalRequest,
    ): PaymentDecisionResponse

    @POST("api/payment-requests/{id}/reject")
    suspend fun rejectPaymentRequest(
        @Header("Authorization") auth: String,
        @Path("id") id: String,
        @Body body: PaymentRejectionRequest,
    ): PaymentDecisionResponse
}
