package earth.snsx.nadi.data

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Thin Retrofit contract. Every response is a JSON tree converted by NadiJson. */
interface NadiApiService {
    @GET("api/meta")
    suspend fun meta(): JsonElement

    @POST("api/auth/otp")
    suspend fun requestOtp(@Body body: JsonObject): JsonElement

    @POST("api/auth/verify")
    suspend fun verifyAuth(@Body body: JsonObject): JsonElement

    @GET("api/me")
    suspend fun me(@Header("Authorization") auth: String): JsonElement

    @POST("api/demo/bootstrap")
    suspend fun bootstrap(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @POST("api/device/register")
    suspend fun registerDevice(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @POST("api/profile/role")
    suspend fun setRole(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @POST("api/profile/consent")
    suspend fun consent(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @POST("api/profile/kyc")
    suspend fun kyc(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @GET("api/bank/link-state")
    suspend fun bankLinkState(@Header("Authorization") auth: String): JsonElement

    @POST("api/bank/link-request")
    suspend fun requestBankLink(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @GET("api/wallet")
    suspend fun wallet(@Header("Authorization") auth: String): JsonElement

    @POST("api/wallet/topup")
    suspend fun topUp(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @GET("api/wallet/alerts")
    suspend fun alerts(@Header("Authorization") auth: String): JsonElement

    @POST("api/wallet/alerts/read")
    suspend fun markAlertsRead(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @POST("api/wallet/disputes")
    suspend fun dispute(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @GET("api/merchants")
    suspend fun merchants(@Header("Authorization") auth: String): JsonElement

    @POST("api/merchant/terminals")
    suspend fun registerTerminal(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @GET("api/merchant/summary")
    suspend fun merchantSummary(@Header("Authorization") auth: String): JsonElement

    @POST("api/sync/receipts")
    suspend fun syncReceipts(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @GET("api/transactions")
    suspend fun transactions(@Header("Authorization") auth: String): JsonElement

    @GET("api/amanat/requests")
    suspend fun amanatRequests(
        @Header("Authorization") auth: String,
        @Query("provider") provider: String,
    ): JsonElement

    @POST("api/amanat/requests/{id}/decide")
    suspend fun decideAmanatRequest(
        @Header("Authorization") auth: String,
        @Path("id") id: String,
        @Body body: JsonObject,
    ): JsonElement

    @GET("api/pins/status")
    suspend fun pinStatus(@Header("Authorization") auth: String): JsonElement

    @POST("api/pins/setup")
    suspend fun setupPins(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @POST("api/notes/pay")
    suspend fun payWithNotes(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement

    @POST("api/offline/sync")
    suspend fun syncOffline(@Header("Authorization") auth: String, @Body body: JsonObject): JsonElement
}
