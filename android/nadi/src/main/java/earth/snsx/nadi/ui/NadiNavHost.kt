package earth.snsx.nadi.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import earth.snsx.nadi.q.AmanatPayCodec
import earth.snsx.nadi.ui.components.NadiEvents
import earth.snsx.nadi.ui.screens.AcceptScreen
import earth.snsx.nadi.ui.screens.ActivityScreen
import earth.snsx.nadi.ui.screens.AmanatScreen
import earth.snsx.nadi.ui.screens.AuthScreen
import earth.snsx.nadi.ui.screens.BankLinkScreen
import earth.snsx.nadi.ui.screens.HomeScreen
import earth.snsx.nadi.ui.screens.LabScreen
import earth.snsx.nadi.ui.screens.LoadNotesScreen
import earth.snsx.nadi.ui.screens.NadiPinSetupScreen
import earth.snsx.nadi.ui.screens.NotePayScreen
import earth.snsx.nadi.ui.screens.NotesScreen
import earth.snsx.nadi.ui.screens.PayScreen
import earth.snsx.nadi.ui.screens.ProfileScreen
import earth.snsx.nadi.ui.screens.SplashScreen

@Composable
fun NadiNavHost(viewModel: NadiViewModel) {
    val navController = rememberNavController()
    val state by viewModel.state.collectAsState()

    NadiEvents(viewModel)

    LaunchedEffect(state.deepLink) {
        state.deepLink?.let { code ->
            if (AmanatPayCodec.isAmanatPayload(code)) {
                viewModel.prepareQrPayment(code)
                navController.navigate("note-pay")
            } else {
                viewModel.accept(code)
                navController.navigate("accept")
            }
            viewModel.consumeDeepLink()
        }
    }
    LaunchedEffect(state.route) {
        if (state.route.isNotBlank()) {
            navController.navigate(state.route)
            viewModel.consumeNavigation()
        }
    }

    NavHost(navController = navController, startDestination = "splash") {
        composable("splash") { SplashScreen(viewModel, navController, state) }
        composable("auth") { AuthScreen(viewModel, navController, state) }
        composable("home") { HomeScreen(viewModel, navController, state) }
        composable("load") { LoadNotesScreen(viewModel, navController, state) }
        composable("notes") { NotesScreen(viewModel, navController, state) }
        composable("link") { BankLinkScreen(viewModel, navController, state) }
        composable("amanat") { AmanatScreen(viewModel, navController, state) }
        composable("pay") { PayScreen(viewModel, navController, state) }
        composable("note-pay") { NotePayScreen(viewModel, navController, state) }
        composable("accept") { AcceptScreen(viewModel, navController, state) }
        composable("lab") { LabScreen(viewModel, navController, state) }
        composable("activity") { ActivityScreen(viewModel, navController, state) }
        composable("profile") { ProfileScreen(viewModel, navController, state) }
        composable("pin-setup") { NadiPinSetupScreen(viewModel, navController, state) }
    }
}
