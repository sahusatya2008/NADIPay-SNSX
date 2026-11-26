package earth.snsx.bank.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.components.BankHeroCard
import earth.snsx.bank.ui.components.BankScaffold
import earth.snsx.bank.ui.components.BankSectionHeading
import earth.snsx.bank.ui.components.BankTextField
import earth.snsx.bank.ui.components.DemoBanner
import earth.snsx.bank.ui.components.ErrorBanner
import earth.snsx.bank.ui.components.InfoBanner
import earth.snsx.bank.ui.components.InfoRow
import earth.snsx.bank.ui.components.LoadingRow
import earth.snsx.bank.ui.components.PrimaryButton
import earth.snsx.bank.ui.components.SectionCard
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.StatusChip
import earth.snsx.bank.ui.components.formatTimestamp
import earth.snsx.bank.ui.theme.BankNegative
import earth.snsx.bank.ui.theme.BankPositive

/** PIN setup reachable from home. Only set/not-set state is displayed or persisted. */
@Composable
fun BankPinSetupScreen(viewModel: BankViewModel, navController: NavHostController) {
    val state by viewModel.state.collectAsState()
    var spin by remember { mutableStateOf("") }
    var bankingPin by remember { mutableStateOf("") }

    LaunchedEffect(Unit) { viewModel.refreshPinStatus() }

    BankScaffold(
        title = "Set your PINS",
        subtitle = "Required for Amanat netbanking approvals",
        onBack = { navController.navigateUp() },
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 16.dp),
        ) {
            DemoBanner()
            ErrorBanner(state.error) { viewModel.clearError() }
            InfoBanner(state.info) { viewModel.clearInfo() }

            BankHeroCard(
                title = "Two separate secrets",
                subtitle = "Your sPIN identifies you on Amanat web; the banking PIN authorises approval here.",
                badge = "APP-ONLY APPROVAL",
            ) {
                Text(
                    text = "No PIN value is shown, logged, or saved on this device.",
                    style = MaterialTheme.typography.bodySmall,
                    color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.78f),
                )
            }

            BankSectionHeading(text = "Current state")
            SectionCard {
                StatusChip(
                    text = "sPIN ${if (state.pinStatus?.spinSet == true) "set" else "not set"}",
                    color = if (state.pinStatus?.spinSet == true) BankPositive else BankNegative,
                )
                Spacer(Modifier.height(8.dp))
                StatusChip(
                    text = "Banking PIN ${if (state.pinStatus?.bankingPinSet == true) "set" else "not set"}",
                    color = if (state.pinStatus?.bankingPinSet == true) BankPositive else BankNegative,
                )
                state.pinStatus?.updatedAt?.takeIf { it > 0L }?.let {
                    InfoRow("Last updated", formatTimestamp(it.toString()))
                }
                state.pinStatus?.lockedUntil?.takeIf { it > System.currentTimeMillis() }?.let {
                    InfoRow("Locked until", formatTimestamp(it.toString()))
                }
            }

            BankSectionHeading(text = "Set or replace PINS")
            SectionCard {
                BankTextField(
                    label = "sPIN",
                    value = spin,
                    onValueChange = { spin = it.filter { c -> c.isDigit() } },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                )
                Spacer(Modifier.height(12.dp))
                BankTextField(
                    label = "Banking PIN",
                    value = bankingPin,
                    onValueChange = { bankingPin = it.filter { c -> c.isDigit() } },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                )
                Spacer(Modifier.height(12.dp))
                PrimaryButton(
                    text = "Save PINS on server",
                    onClick = {
                        viewModel.setupPins(spin, bankingPin)
                        spin = ""
                        bankingPin = ""
                    },
                    enabled = spin.length >= 4 && bankingPin.length >= 4 && !state.loading,
                )
            }

            if (state.loading) LoadingRow("Saving PIN state…")
            Spacer(Modifier.height(8.dp))
            SecondaryButton(text = "Back to home", onClick = { navController.navigateUp() })
        }
    }
}
