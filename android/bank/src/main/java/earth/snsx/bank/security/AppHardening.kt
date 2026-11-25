package earth.snsx.bank.security

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import okhttp3.CertificatePinner
import okhttp3.OkHttpClient
import java.io.File
import java.security.MessageDigest

/**
 * Runtime integrity controls for the SNSX Bank client.
 *
 * These are deterrents, not absolute guarantees: a determined attacker who
 * controls the OS can bypass any on-device check. They raise the cost of
 * repackaging, proxying TLS, or running the client in a rooted environment.
 */
object AppHardening {
    const val HOST = "payments.snsx.earth"

    // SPKI SHA-256 pins for the service chain. Multiple pins keep the client
    // working across certificate rotation while rejecting an unrelated CA.
    private val PINS = arrayOf(
        "sha256/1KIZMKtLyy5Vkld0P9hvO4Jxhy/b6dKiypJG8IPOBd4=",
        "sha256/brzvtCELCIZUo4sD/qPX0ccRtPsd3DY6RfmxpOU9oB4=",
        "sha256/sCkq5UWXjg+7mKu9lMhhYF5bGLsy7VI/UNW3tccdR7w=",
        "sha256/diGVwiVYbubAI3RW4hB9xU8e/CH2GnkuvVFZE8zmgzI=",
    )

    // SHA-256 of the release signing certificate. A repackaged APK signed by
    // a different key will not match.
    private const val EXPECTED_SIGNER_SHA256 =
        "0d5cd891dbbd1627626fbc7423edf891b36a4350c223a298788afce8e060bc75"

    private val ROOT_MARKERS = arrayOf(
        "/system/app/Superuser.apk",
        "/system/bin/su",
        "/system/xbin/su",
        "/system/sd/xbin/su",
        "/data/local/xbin/su",
        "/data/local/bin/su",
        "/su/bin/su",
        "/sbin/su",
        "/bin/su",
    )

    /** OkHttp client that refuses a certificate chain outside the pinned set. */
    fun pinnedClient(): OkHttpClient {
        val pinner = CertificatePinner.Builder().apply {
            PINS.forEach { add(HOST, it) }
        }.build()
        return OkHttpClient.Builder().certificatePinner(pinner).build()
    }

    /** True only for an unmodified install on a non-rooted, non-test device. */
    fun environmentSafe(context: Context): Boolean {
        if (Build.TAGS?.contains("test-keys") == true) return false
        if (ROOT_MARKERS.any { runCatching { File(it).exists() }.getOrDefault(false) }) return false
        return signingDigest(context) == EXPECTED_SIGNER_SHA256
    }

    @Suppress("DEPRECATION")
    private fun signingDigest(context: Context): String? = try {
        @Suppress("DEPRECATION")
        val info = context.packageManager.getPackageInfo(
            context.packageName,
            PackageManager.GET_SIGNING_CERTIFICATES,
        )
        val cert = info.signingInfo?.apkContentsSigners?.firstOrNull() ?: return null
        val digest = MessageDigest.getInstance("SHA-256").digest(cert.toByteArray())
        digest.joinToString("") { "%02x".format(it) }
    } catch (_: Exception) {
        null
    }
}
