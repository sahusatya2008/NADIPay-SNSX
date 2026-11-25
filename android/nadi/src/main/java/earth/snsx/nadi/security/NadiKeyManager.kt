package earth.snsx.nadi.security

import earth.snsx.nadi.data.NadiHash
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import java.security.SecureRandom

private val SPKI_PREFIX = byteArrayOf(
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
)

/**
 * Ed25519 device / terminal identity. The 32-byte seed is persisted as Base64
 * and is the only secret material the app keeps. Public keys are exported as
 * SPKI DER Base64 exactly like the Node and browser clients.
 */
class NadiKeyManager(seed: ByteArray) {
    private val private = Ed25519PrivateKeyParameters(seed, 0)
    private val publicRaw: ByteArray = private.generatePublicKey().encoded

    val publicKeyB64: String = NadiHash.b64(SPKI_PREFIX + publicRaw)
    val keyId: String = NadiHash.sha256(publicKeyB64).take(16)

    fun sign(message: ByteArray): String {
        val signer = Ed25519Signer()
        signer.init(true, private)
        signer.update(message, 0, message.size)
        return NadiHash.b64(signer.generateSignature())
    }

    fun signCanonical(canonicalJson: String): String = sign(canonicalJson.toByteArray(Charsets.UTF_8))

    fun verify(signatureB64: String, message: ByteArray, publicKeyB64: String): Boolean = try {
        val der = NadiHash.unb64(publicKeyB64)
        require(der.size >= 32)
        val key = Ed25519PublicKeyParameters(der.copyOfRange(der.size - 32, der.size), 0)
        val verifier = Ed25519Signer()
        verifier.init(false, key)
        verifier.update(message, 0, message.size)
        verifier.verifySignature(NadiHash.unb64(signatureB64))
    } catch (e: Exception) {
        false
    }

    fun verifyCanonical(signatureB64: String, canonicalJson: String, publicKeyB64: String): Boolean =
        verify(signatureB64, canonicalJson.toByteArray(Charsets.UTF_8), publicKeyB64)

    companion object {
        fun newSeed(): ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }

        fun keyIdOf(publicKeyB64: String): String = NadiHash.sha256(publicKeyB64).take(16)

        fun verifyCanonical(signatureB64: String, canonicalJson: String, publicKeyB64: String): Boolean {
            val der = NadiHash.unb64(publicKeyB64)
            require(der.size >= 32)
            val key = Ed25519PublicKeyParameters(der.copyOfRange(der.size - 32, der.size), 0)
            val verifier = Ed25519Signer()
            verifier.init(false, key)
            val message = canonicalJson.toByteArray(Charsets.UTF_8)
            verifier.update(message, 0, message.size)
            return verifier.verifySignature(NadiHash.unb64(signatureB64))
        }
    }
}
