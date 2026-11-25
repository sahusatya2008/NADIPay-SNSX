package earth.snsx.bank.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.components.BankScaffold
import earth.snsx.bank.ui.components.BankTextField
import earth.snsx.bank.ui.components.DemoBanner
import earth.snsx.bank.ui.components.ErrorBanner
import earth.snsx.bank.ui.components.InfoBanner
import earth.snsx.bank.ui.components.InfoRow
import earth.snsx.bank.ui.components.LoadingRow
import earth.snsx.bank.ui.components.PrimaryButton
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.SectionCard
import earth.snsx.bank.ui.components.displayRole
import earth.snsx.bank.ui.components.formatRupees

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BankCreateAccountScreen(viewModel: BankViewModel, navController: NavHostController) {
    val state by viewModel.state.collectAsState()
    var holder by remember(state.user?.id) { mutableStateOf(state.user?.name.orEmpty()) }
    var opening by remember { mutableStateOf("2000") }
    var role by remember { mutableStateOf("customer") }
    var roleExpanded by remember { mutableStateOf(false) }

    BankScaffold(
        title = "New demo account",
        subtitle = "Recorded on the SNSX Bank server",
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

            SectionCard {
                Text(text = "Account details", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(10.dp))
                BankTextField(
                    label = "Account holder name",
                    value = holder,
                    onValueChange = { holder = it },
                    enabled = !state.loading,
                )
                Spacer(Modifier.height(12.dp))
                ExposedDropdownMenuBox(
                    expanded = roleExpanded,
                    onExpandedChange = { roleExpanded = it },
                ) {
                    OutlinedTextField(
                        value = displayRole(role),
                        onValueChange = {},
                        readOnly = true,
                        enabled = !state.loading,
                        label = { Text("Account role") },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = roleExpanded) },
                        modifier = Modifier.fillMaxWidth().menuAnchor(),
                    )
                    ExposedDropdownMenu(
                        expanded = roleExpanded,
                        onDismissRequest = { roleExpanded = false },
                    ) {
                        listOf("customer", "merchant").forEach { option ->
                            DropdownMenuItem(
                                text = { Text(displayRole(option)) },
                                onClick = {
                                    role = option
                                    roleExpanded = false
                                },
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                BankTextField(
                    label = "Opening balance in rupees (max 10,000)",
                    value = opening,
                    onValueChange = { input -> opening = input.filter { it.isDigit() || it == '.' }.take(9) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    enabled = !state.loading,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "Default ₹2,000. This is a virtual opening entry in the demo ledger.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                PrimaryButton(
                    text = "Create account",
                    onClick = { viewModel.createAccount(role, holder, opening) },
                    enabled = !state.loading && holder.trim().length >= 2 && opening.isNotBlank(),
                )
                if (state.loading) {
                    Spacer(Modifier.height(8.dp))
                    LoadingRow()
                }
            }

            state.lastCreatedAccount?.let { account ->
                Spacer(Modifier.height(12.dp))
                SectionCard {
                    Text(text = "Account created", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "These values were generated by the backend.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(8.dp))
                    InfoRow("Holder", account.holderName)
                    InfoRow("Role", displayRole(account.role))
                    InfoRow("Account number", account.accountNumber)
                    InfoRow("UPI ID", account.upiId)
                    InfoRow("IFSC", account.ifsc)
                    InfoRow("Opening balance", formatRupees(account.balancePaise), MaterialTheme.colorScheme.primary)
                    InfoRow("Status", account.status.replaceFirstChar { it.uppercase() })
                    Spacer(Modifier.height(12.dp))
                    PrimaryButton(
                        text = "View ledger",
                        onClick = {
                            viewModel.selectAccount(account.id)
                            navController.navigate("account/${account.id}")
                        },
                    )
                    Spacer(Modifier.height(8.dp))
                    SecondaryButton(
                        text = "Create another account",
                        onClick = {
                            viewModel.clearCreatedAccount()
                            holder = state.user?.name.orEmpty()
                            opening = "2000"
                            role = "customer"
                        },
                    )
                }
            }
        }
    }
}
