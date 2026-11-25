package earth.snsx.bank.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import earth.snsx.bank.BankApp
import earth.snsx.bank.ui.BankNavHost
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.BankViewModelFactory
import earth.snsx.bank.ui.theme.SnsxBankTheme

@Composable
fun BankRoot() {
    val context = LocalContext.current
    val app = remember(context) { context.applicationContext as BankApp }
    val vm: BankViewModel = viewModel(factory = BankViewModelFactory(app))
    SnsxBankTheme {
        BankNavHost(viewModel = vm)
    }
}
