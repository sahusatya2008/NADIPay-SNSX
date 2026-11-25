package earth.snsx.bank.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import earth.snsx.bank.BankApp
import earth.snsx.bank.security.AppHardening
import earth.snsx.bank.ui.BankNavHost
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.BankViewModelFactory
import earth.snsx.bank.ui.theme.SnsxBankTheme

@Composable
fun BankRoot() {
    val context = LocalContext.current
    if (!AppHardening.environmentSafe(context)) {
        BlockedEnvironment()
        return
    }
    val app = remember(context) { context.applicationContext as BankApp }
    val vm: BankViewModel = viewModel(factory = BankViewModelFactory(app))
    SnsxBankTheme {
        BankNavHost(viewModel = vm)
    }
}

@Composable
private fun BlockedEnvironment() {
    SnsxBankTheme {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("Unsupported environment", style = MaterialTheme.typography.headlineSmall)
                Spacer(Modifier.height(12.dp))
                Text(
                    "This build runs only on an unmodified, non-rooted device with the original signing certificate.",
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
    }
}
