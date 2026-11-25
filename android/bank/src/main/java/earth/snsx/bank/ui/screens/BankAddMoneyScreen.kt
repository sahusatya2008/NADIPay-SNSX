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
import androidx.compose.runtime.LaunchedEffect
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
import earth.snsx.bank.ui.components.EmptyState
import earth.snsx.bank.ui.components.ErrorBanner
import earth.snsx.bank.ui.components.InfoBanner
import earth.snsx.bank.ui.components.InfoRow
import earth.snsx.bank.ui.components.LoadingRow
import earth.snsx.bank.ui.components.PrimaryButton
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.SectionCard
import earth.snsx.bank.ui.components.StatusChip
import earth.snsx.bank.ui.components.formatRupees
import earth.snsx.bank.ui.components.formatTimestamp
import earth.snsx.bank.ui.theme.BankNegative
import earth.snsx.bank.ui.theme.BankPositive

@Composable
fun BankAddMoneyScreen(
    viewModel: BankViewModel,
    navController: NavHostController,
    accountId: String,
) {
    val state by viewModel.state.collectAsState()
    var amount by remember { mutableStateOf("1000") }
    var reason by remember { mutableStateOf("Sandbox credit for demo ledger") }
    val account = state.accounts.firstOrNull { it.id == accountId }
    val requests = state.moneyRequests.filter { it.accountId == accountId }

    LaunchedEffect(accountId) {
        viewModel.selectAccount(accountId)
        viewModel.loadAccountDetail(accountId)
        viewModel.refreshRequests()
    }

    BankScaffold(
        title = "Add money",
        subtitle = "Customer account · admin approval required",
        onBack = { navController.navigateUp() },
        actions = {
            androidx.compose.material3.TextButton(onClick = { viewModel.refreshRequests() }) { Text("Refresh") }
        },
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

            if (account == null && state.loading) {
                LoadingRow()
                return@Column
            }
            if (account == null) {
                EmptyState(
                    title = "Account unavailable",
                    body = "This customer account could not be loaded. Go back and refresh your account list.",
                )
                SecondaryButton(text = "Back to accounts", onClick = { navController.navigateUp() })
                return@Column
            }

            SectionCard {
                Text(text = account.holderName, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                InfoRow("Account number", account.accountNumber)
                InfoRow("UPI ID", account.upiId)
                InfoRow("Current virtual balance", formatRupees(account.balancePaise), MaterialTheme.colorScheme.primary)
                InfoRow("Account role", account.role.replaceFirstChar { it.uppercase() })
            }

            SectionCard {
                Text(text = "Request a virtual credit", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Enter ₹100–₹10,000 in multiples of ₹100. The amount is only credited after an administrator approves the request in the web control room.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 4.dp, bottom = 10.dp),
                )
                BankTextField(
                    label = "Amount in rupees",
                    value = amount,
                    onValueChange = { amount = it.filter { char -> char.isDigit() } },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
                Spacer(Modifier.height(10.dp))
                BankTextField(
                    label = "Reason (optional)",
                    value = reason,
                    onValueChange = { reason = it.take(200) },
                    singleLine = false,
                )
                Spacer(Modifier.height(12.dp))
                PrimaryButton(
                    text = "Submit add-money request",
                    onClick = { viewModel.requestMoney(account.id, amount, reason) },
                    enabled = !state.loading,
                )
            }

            Spacer(Modifier.height(12.dp))
            Text(text = "Your add-money requests", style = MaterialTheme.typography.titleLarge)
            if (requests.isEmpty()) {
                EmptyState(
                    title = "No requests yet",
                    body = "Submitted requests appear here and in the web admin. Approved credits appear in the virtual ledger immediately.",
                )
            } else {
                SectionCard {
                    requests.forEach { request ->
                        Column(modifier = Modifier.padding(vertical = 8.dp)) {
                            StatusChip(
                                text = request.status.replaceFirstChar { it.uppercase() },
                                color = when (request.status.lowercase()) {
                                    "approved" -> BankPositive
                                    "rejected" -> BankNegative
                                    else -> MaterialTheme.colorScheme.tertiary
                                },
                            )
                            Spacer(Modifier.height(6.dp))
                            InfoRow("Amount", formatRupees(request.amountPaise))
                            InfoRow("Reference", request.reference)
                            InfoRow("Submitted", formatTimestamp(request.createdAt))
                            request.reason?.takeIf { it.isNotBlank() }?.let { text ->
                                InfoRow("Reason", text)
                            }
                            request.adminNote?.takeIf { it.isNotBlank() }?.let { text ->
                                InfoRow("Admin note", text)
                            }
                            request.decidedByName?.takeIf { it.isNotBlank() }?.let { name ->
                                InfoRow("Decided by", name)
                            }
                        }
                    }
                }
            }

            if (state.loading) LoadingRow("Refreshing requests…")
            Spacer(Modifier.height(8.dp))
            SecondaryButton(text = "Back to account", onClick = { navController.navigateUp() })
        }
    }
}
