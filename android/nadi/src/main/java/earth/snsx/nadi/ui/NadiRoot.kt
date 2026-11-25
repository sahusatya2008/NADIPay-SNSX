package earth.snsx.nadi.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import earth.snsx.nadi.NadiApp
import earth.snsx.nadi.ui.NadiNavHost
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.NadiViewModelFactory
import earth.snsx.nadi.ui.theme.NadiTheme

@Composable
fun NadiRoot() {
    val context = LocalContext.current
    val app = remember(context) { context.applicationContext as NadiApp }
    val vm: NadiViewModel = viewModel(factory = NadiViewModelFactory(app))
    NadiTheme {
        NadiNavHost(viewModel = vm)
    }
}
