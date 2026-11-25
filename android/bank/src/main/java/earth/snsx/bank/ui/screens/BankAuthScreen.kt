package earth.snsx.bank.ui.screens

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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.components.BankScaffold
import earth.snsx.bank.ui.components.BankTextField
import earth.snsx.bank.ui.components.DemoBanner
import earth.snsx.bank.ui.components.ErrorBanner
import earth.snsx.bank.ui.components.InfoBanner
import earth.snsx.bank.ui.components.LoadingRow
import earth.snsx.bank.ui.components.PrimaryButton
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.SectionCard

@Composable
fun BankAuthScreen(viewModel: BankViewModel) {
    val state by viewModel.state.collectAsState()
    var phone by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }

    BankScaffold(title = "SNSX Bank · Sign in", subtitle = "Demo banking, linked to Nadi Pay") {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 16.dp),
        ) {
            Text(
                text = "Your virtual bank",
                style = MaterialTheme.typography.headlineMedium,
            )
            Text(
                text = "Sign in with your Nadi Pay number to open demo accounts and view the ledger.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 6.dp, bottom = 8.dp),
            )
            DemoBanner()
            ErrorBanner(state.error) { viewModel.clearError() }
            InfoBanner(state.info) { viewModel.clearInfo() }

            SectionCard {
                Text(text = "Step 1 · Mobile number", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(10.dp))
                BankTextField(
                    label = "10-digit mobile number",
                    value = phone,
                    onValueChange = { input -> phone = input.filter { it.isDigit() }.take(10) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    enabled = !state.otpSent,
                )
                Spacer(Modifier.height(12.dp))
                if (!state.otpSent) {
                    PrimaryButton(
                        text = "Send verification code",
                        onClick = { viewModel.requestOtp(phone) },
                        enabled = !state.loading && phone.length == 10,
                    )
                } else {
                    Text(
                        text = "Code sent to ${state.phone}${if (state.existingUser) " (existing profile)" else " (new profile)"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(12.dp))
                    Text(text = "Step 2 · Verify", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(10.dp))
                    BankTextField(
                        label = "6-digit verification code",
                        value = code,
                        onValueChange = { input -> code = input.filter { it.isDigit() }.take(6) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    )
                    state.demoCode?.let { demo ->
                        Text(
                            text = "Demo code from server: $demo (no SMS is sent)",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.secondary,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                    if (state.requiresName) {
                        Spacer(Modifier.height(12.dp))
                        BankTextField(
                            label = "Your full name (new profile)",
                            value = name,
                            onValueChange = { name = it },
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    PrimaryButton(
                        text = if (state.requiresName) "Create profile & sign in" else "Verify & continue",
                        onClick = { viewModel.verifyOtp(code, name.ifBlank { null }) },
                        enabled = !state.loading && code.length == 6 && (!state.requiresName || name.trim().length >= 2),
                    )
                    Spacer(Modifier.height(8.dp))
                    SecondaryButton(text = "Use a different number", onClick = {
                        code = ""
                        name = ""
                        viewModel.resetOtp()
                    })
                }
                if (state.loading) {
                    Spacer(Modifier.height(8.dp))
                    LoadingRow()
                }
            }
            Spacer(Modifier.height(16.dp))
            Text(
                text = "Authentication runs against the live SNSX demo backend. No tokens or personal data are hardcoded in this app.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
