package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

@Composable
fun ProfileScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    val user = state.user
    var business by remember(user?.businessName) { mutableStateOf(user?.businessName.orEmpty()) }
    var category by remember(user?.category) { mutableStateOf(user?.category.orEmpty()) }
    var city by remember(user?.city) { mutableStateOf(user?.city.orEmpty()) }
    var pan by remember { mutableStateOf("") }
    var aadhaar by remember { mutableStateOf("") }
    var terminalName by remember { mutableStateOf(business.ifBlank { "Nadi Android till" }) }

    NadiScaffold(title = "Profile & KYC") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(text = user?.name ?: "—", style = MaterialTheme.typography.titleLarge)
                    Text(text = "+91 ${user?.phone ?: "—"}")
                    Text(text = "Role ${user?.role ?: "—"} · KYC ${user?.kycStatus ?: "—"}")
                    Text(text = "VPA ${user?.vpa ?: "—"} · trust ${user?.trustScore ?: 0}")
                    Text(
                        text = "Consent ${user?.consentVersion ?: "not accepted"} · bank ₹${(user?.bankBalance ?: 0) / 100}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }

            Text(text = "Role", style = MaterialTheme.typography.labelLarge)
            androidx.compose.foundation.layout.Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("customer", "merchant", "both").forEach { role ->
                    OutlinedButton(
                        onClick = { viewModel.changeRole(role, business, category, city) },
                        modifier = Modifier.weight(1f),
                        enabled = user?.role != role && !state.busy,
                    ) { Text(role.replaceFirstChar { it.uppercase() }) }
                }
            }

            OutlinedTextField(value = business, onValueChange = { business = it }, label = { Text("Business name") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(value = category, onValueChange = { category = it }, label = { Text("Category") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(value = city, onValueChange = { city = it }, label = { Text("City") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Button(
                onClick = { viewModel.changeRole(user?.role ?: "customer", business, category, city) },
                modifier = Modifier.fillMaxWidth(),
                enabled = !state.busy,
            ) { Text("Save business details") }

            Button(
                onClick = { viewModel.consent() },
                modifier = Modifier.fillMaxWidth(),
                enabled = !state.busy,
            ) { Text("Accept offline terms (${state.termsVersion})") }

            Text(text = "Wallet PINS", style = MaterialTheme.typography.titleMedium)
            Text(
                text = "sPIN ${if (state.pinStatus?.spinSet == true) "set" else "not set"} · banking PIN ${if (state.pinStatus?.bankingPinSet == true) "set" else "not set"}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedButton(
                onClick = { navController.navigate("pin-setup") },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Set sPIN & banking PIN") }

            Text(text = "KYC (sandbox)", style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(
                value = pan,
                onValueChange = { pan = it.uppercase().take(10) },
                label = { Text("PAN (10 characters)") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = aadhaar,
                onValueChange = { aadhaar = it.filter { c -> c.isDigit() }.take(12) },
                label = { Text("Aadhaar (12 digits)") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            Button(
                onClick = { viewModel.submitKyc(pan, aadhaar) },
                modifier = Modifier.fillMaxWidth(),
                enabled = pan.length == 10 && aadhaar.length == 12 && !state.busy,
            ) { Text("Submit KYC") }

            Text(text = "Merchant terminal", style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(
                value = terminalName,
                onValueChange = { terminalName = it },
                label = { Text("Terminal name") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            Button(
                onClick = { viewModel.registerTerminal(terminalName) },
                modifier = Modifier.fillMaxWidth(),
                enabled = terminalName.isNotBlank() && !state.busy,
            ) { Text("Register this device as a terminal") }
            state.summary?.terminals?.forEach { terminal ->
                Text(text = "${terminal["name"]} · ${terminal["keyId"]}", style = MaterialTheme.typography.bodySmall)
            }

            Button(
                onClick = { viewModel.logout { navController.navigate("auth") { popUpTo("home") { inclusive = true } } } },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Log out") }

            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
