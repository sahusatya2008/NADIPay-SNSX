package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiGlassCard
import earth.snsx.nadi.ui.components.NadiHeroCard
import earth.snsx.nadi.ui.components.NadiPremiumButton
import earth.snsx.nadi.ui.components.NadiScaffold
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** PIN setup for Nadi Pay. Only set/not-set flags are shown; values are never persisted locally. */
@Composable
fun NadiPinSetupScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    var spin by remember { mutableStateOf("") }
    var bankingPin by remember { mutableStateOf("") }

    LaunchedEffect(Unit) { viewModel.refreshPinStatus() }

    NadiScaffold(title = "Set your PINS") {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            NadiHeroCard(
                title = "Wallet PINS",
                subtitle = "Set these once so your wallet and Amanat banking approvals have separate secrets.",
                badge = "SERVER-SIDE SECRETS",
            ) {
                Text(
                    text = "This app never stores or displays PIN values after submission.",
                    style = MaterialTheme.typography.bodySmall,
                    color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.78f),
                )
            }

            NadiGlassCard {
                Text(text = "Current state", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "sPIN ${if (state.pinStatus?.spinSet == true) "set" else "not set"}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (state.pinStatus?.spinSet == true) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.tertiary,
                )
                Text(
                    text = "Banking PIN ${if (state.pinStatus?.bankingPinSet == true) "set" else "not set"}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (state.pinStatus?.bankingPinSet == true) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.tertiary,
                )
                state.pinStatus?.updatedAt?.takeIf { it > 0L }?.let {
                    Text(
                        text = "Updated ${SimpleDateFormat("dd MMM, HH:mm", Locale.getDefault()).format(Date(it))}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                state.pinStatus?.lockedUntil?.takeIf { it > System.currentTimeMillis() }?.let {
                    Text(
                        text = "PINS locked until ${SimpleDateFormat("dd MMM, HH:mm", Locale.getDefault()).format(Date(it))}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }

            OutlinedTextField(
                value = spin,
                onValueChange = { spin = it.filter { c -> c.isDigit() } },
                label = { Text("sPIN") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = bankingPin,
                onValueChange = { bankingPin = it.filter { c -> c.isDigit() } },
                label = { Text("Banking PIN") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                modifier = Modifier.fillMaxWidth(),
            )

            NadiPremiumButton(
                text = "Save PINS on server",
                onClick = {
                    viewModel.setupPins(spin, bankingPin) { navController.navigateUp() }
                    spin = ""
                    bankingPin = ""
                },
                enabled = spin.length >= 4 && bankingPin.length >= 4 && state.online && !state.busy,
            )

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { viewModel.refreshPinStatus() },
                    modifier = Modifier.weight(1f),
                    enabled = !state.busy,
                ) { Text("Refresh status") }
                OutlinedButton(
                    onClick = { navController.navigateUp() },
                    modifier = Modifier.weight(1f),
                ) { Text("Back") }
            }
        }
    }
}
