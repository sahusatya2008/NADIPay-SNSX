package earth.snsx.bank.data

import com.google.gson.Gson
import org.junit.Assert.assertEquals
import org.junit.Test

class PaymentRequestsResponseTest {

    private val gson = Gson()

    @Test
    fun parsesServerPaymentRequestsEnvelope() {
        val json = """
            {
              "requests": [
                {
                  "id": "apr-checkout-1",
                  "intentRef": "intent-checkout-1",
                  "amountPaise": 25000,
                  "mode": "UPI",
                  "provider": "UPI",
                  "merchantName": "Demo Merchant",
                  "state": "PENDING_APPROVAL",
                  "createdAt": 1760000000000,
                  "expiresAt": 1760000600000
                }
              ]
            }
        """.trimIndent()

        val parsed = gson.fromJson(json, PaymentRequestsResponse::class.java)

        assertEquals(1, parsed.requests.size)
        val request = parsed.requests.single()
        assertEquals("apr-checkout-1", request.id)
        assertEquals("intent-checkout-1", request.intentRef)
        assertEquals(25_000L, request.amountPaise)
        assertEquals("UPI", request.mode)
        assertEquals("PENDING_APPROVAL", request.state)
        assertEquals("1760000000000", request.createdAt)
        assertEquals("1760000600000", request.expiresAt)
    }

    @Test
    fun missingRequestsFieldFailsClosed() {
        val parsed = gson.fromJson("{}", PaymentRequestsResponse::class.java)
        assertEquals(emptyList<PaymentIntent>(), parsed.requests)
    }
}
