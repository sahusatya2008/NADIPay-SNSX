package earth.snsx.bank.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import earth.snsx.bank.ui.screens.BankAccountScreen
import earth.snsx.bank.ui.screens.BankAddMoneyScreen
import earth.snsx.bank.ui.screens.BankAmanatRequestsScreen
import earth.snsx.bank.ui.screens.BankAuthScreen
import earth.snsx.bank.ui.screens.BankCreateAccountScreen
import earth.snsx.bank.ui.screens.BankHomeScreen
import earth.snsx.bank.ui.screens.BankLinkScreen
import earth.snsx.bank.ui.screens.BankPinSetupScreen

@Composable
fun BankNavHost(viewModel: BankViewModel) {
    val state by viewModel.state.collectAsState()
    val navController = rememberNavController()

    LaunchedEffect(state.authed) {
        if (state.authed) {
            navController.navigate("home") {
                popUpTo("auth") { inclusive = true }
                launchSingleTop = true
            }
        } else {
            navController.navigate("auth") {
                popUpTo("home") { inclusive = true }
                launchSingleTop = true
            }
        }
    }

    NavHost(navController = navController, startDestination = if (state.authed) "home" else "auth") {
        composable("auth") { BankAuthScreen(viewModel = viewModel) }
        composable("home") { BankHomeScreen(viewModel = viewModel, navController = navController) }
        composable("create") { BankCreateAccountScreen(viewModel = viewModel, navController = navController) }
        composable("account/{accountId}") { entry ->
            BankAccountScreen(
                viewModel = viewModel,
                navController = navController,
                accountId = entry.arguments?.getString("accountId").orEmpty(),
            )
        }
        composable("add-money/{accountId}") { entry ->
            BankAddMoneyScreen(
                viewModel = viewModel,
                navController = navController,
                accountId = entry.arguments?.getString("accountId").orEmpty(),
            )
        }
        composable("link") { BankLinkScreen(viewModel = viewModel, navController = navController) }
        composable("link/{accountId}") { entry ->
            BankLinkScreen(
                viewModel = viewModel,
                navController = navController,
                preselectedAccountId = entry.arguments?.getString("accountId"),
            )
        }
        composable("amanat-requests") {
            BankAmanatRequestsScreen(viewModel = viewModel, navController = navController)
        }
        composable("pin-setup") {
            BankPinSetupScreen(viewModel = viewModel, navController = navController)
        }
    }
}
