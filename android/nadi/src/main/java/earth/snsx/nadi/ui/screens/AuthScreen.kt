package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

@Composable
fun AuthScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    var phone by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var otpSent by remember { mutableStateOf(false) }

    NadiScaffold(title = "Sign in to Nadi Pay") {
        Column(
            modifier = Modifier.fillMaxSize().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(text = "Offline-first UPI sandbox", style = MaterialTheme.typography.headlineSmall)
                    Text(
                        text = "Use any 10-digit number. Demo code ${state.demoOtp}, demo PIN ${state.demoPin}.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            OutlinedTextField(
                value = phone,
                onValueChange = { phone = it.filter { c -> c.isDigit() }.take(10) },
                label = { Text("Mobile number (10 digits)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
                enabled = !otpSent,
            )

            if (!otpSent) {
                Button(
                    onClick = {
                        if (phone.length == 10) {
                            viewModel.requestOtp(phone)
                            code = state.demoOtp
                            otpSent = true
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = phone.length == 10 && !state.busy,
                ) {
                    Text(if (state.busy) "Sending OTP…" else "Send OTP")
                }
                Text(
                    text = "Demo shortcuts (still complete real authentication)",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Button(
                    onClick = {
                        phone = "9876500001"
                        viewModel.setRoleHint("customer")
                        viewModel.requestOtp(phone)
                        code = state.demoOtp
                        otpSent = true
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !state.busy,
                ) {
                    Text("Demo customer · 9876500001")
                }
                Button(
                    onClick = {
                        phone = "9876610100"
                        viewModel.setRoleHint("merchant")
                        viewModel.requestOtp(phone)
                        code = state.demoOtp
                        otpSent = true
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !state.busy,
                ) {
                    Text("Demo merchant · 9876610100")
                }
            } else {
                OutlinedTextField(
                    value = code,
                    onValueChange = { code = it.filter { c -> c.isDigit() }.take(6) },
                    label = { Text("OTP") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (state.requiresName) {
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it },
                        label = { Text("Full name (new users only)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                Button(
                    onClick = {
                        if (code.length == 6) {
                            viewModel.verifyOtp(phone, code, name) {
                                navController.navigate("home") { popUpTo("auth") { inclusive = true } }
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = code.length == 6 && !state.busy && (!state.requiresName || name.trim().length >= 2),
                ) {
                    Text(
                        if (state.busy) "Verifying…"
                        else if (state.requiresName) "Create profile & continue"
                        else "Verify & continue",
                    )
                }
                Text(text = "OTP demo code: ${state.demoOtp}", style = MaterialTheme.typography.bodySmall)
                if (state.requiresName) {
                    Text(
                        text = "New number detected. Add your name above and verify again; no demo data is preloaded.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.secondary,
                    )
                }
            }

            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
