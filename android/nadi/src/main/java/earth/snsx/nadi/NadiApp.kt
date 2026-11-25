package earth.snsx.nadi

import android.app.Application
import earth.snsx.nadi.data.NadiRepository
import earth.snsx.nadi.data.NadiStore

class NadiApp : Application() {
    val store: NadiStore by lazy { NadiStore(this) }
    val repository: NadiRepository by lazy { NadiRepository(this, store) }

    companion object {
        /** Set by a nadi://pay?d=… deep link and consumed by the navigation host. */
        var deepLinkIntent: String? = null
    }
}
