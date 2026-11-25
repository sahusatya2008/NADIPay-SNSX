package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

@Composable
fun SplashScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    LaunchedEffect(state.authed) {
        navController.navigate(if (state.authed) "home" else "auth") {
            popUpTo("splash") { inclusive = true }
        }
    }
    NadiScaffold(title = "Nadi Pay") {
        Column(
            modifier = Modifier.fillMaxSize().padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(text = "Nadi", style = MaterialTheme.typography.displayLarge.copy(fontSize = 72.sp))
            Text(text = "Pay", style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.primary)
            Text(
                text = "Payments that flow even when the network doesn't.",
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 8.dp, bottom = 32.dp),
            )
            CircularProgressIndicator()
        }
    }
}
