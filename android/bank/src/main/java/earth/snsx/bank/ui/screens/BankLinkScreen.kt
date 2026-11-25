package earth.snsx.bank.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.components.BankScaffold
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
import earth.snsx.bank.ui.components.displayRole
import earth.snsx.bank.ui.components.formatRupees
import earth.snsx.bank.ui.components.formatTimestamp
import earth.snsx.bank.ui.theme.BankNegative
import earth.snsx.bank.ui.theme.BankPositive

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BankLinkScreen(
    viewModel: BankViewModel,
    navController: NavHostController,
    preselectedAccountId: String? = null,
) {
    val state by viewModel.state.collectAsState()
    var selectedId by remember(preselectedAccountId) {
        mutableStateOf(preselectedAccountId ?: state.selectedAccountId.orEmpty())
    }
    var expanded by remember { mutableStateOf(false) }

    val selected = state.accounts.firstOrNull { it.id == selectedId } ?: state.accounts.firstOrNull()
    val selectedLinked = selected?.linkedNadiUserId?.isNotBlank() == true
    val pendingRequests = state.linkRequests.filter { it.status.equals("pending", ignoreCase = true) }

    BankScaffold(
        title = "Nadi Pay link requests",
        subtitle = "Same-mobile demo linkage only",
        onBack = { navController.navigateUp() },
        actions = {
            TextButton(onClick = { viewModel.refreshRequests() }) { Text("Refresh") }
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

            SectionCard {
                Text(text = "How linking works", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Nadi Pay can request a link from this SNSX Bank app. You can accept or reject it below. " +
                        "The server allows a link only when both apps are registered with the same mobile number. " +
                        "Nothing is sent to a real bank and no money moves.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 6.dp),
                )
                Spacer(Modifier.height(6.dp))
                InfoRow("Signed-in phone", state.user?.phone?.takeIf { it.isNotBlank() } ?: "—")
            }

            SectionCard {
                Text(text = "Requests from Nadi Pay", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                if (pendingRequests.isEmpty()) {
                    Text(
                        text = "No pending requests. Send one from Nadi Pay using an account on this mobile number.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    pendingRequests.forEach { request ->
                        Column(modifier = Modifier.padding(vertical = 8.dp)) {
                            StatusChip(
                                text = "Pending approval",
                                color = MaterialTheme.colorScheme.tertiary,
                            )
                            Spacer(Modifier.height(6.dp))
                            InfoRow("Account", request.accountNumber)
                            InfoRow("Nadi user", request.nadiName?.takeIf { it.isNotBlank() } ?: "Nadi Pay user")
                            InfoRow("Nadi phone", request.nadiPhone ?: state.user?.phone.orEmpty())
                            InfoRow("Requested", formatTimestamp(request.createdAt))
                            Spacer(Modifier.height(6.dp))
                            Row(modifier = Modifier.fillMaxWidth()) {
                                TextButton(
                                    onClick = { viewModel.decideLinkRequest(request.id, accept = true) },
                                    modifier = Modifier.weight(1f),
                                    enabled = !state.loading,
                                ) { Text("Accept") }
                                TextButton(
                                    onClick = { viewModel.decideLinkRequest(request.id, accept = false, reason = "Declined in SNSX Bank") },
                                    modifier = Modifier.weight(1f),
                                    enabled = !state.loading,
                                ) { Text("Reject") }
                            }
                        }
                    }
                }
                if (state.linkRequests.any { !it.status.equals("pending", ignoreCase = true) }) {
                    Spacer(Modifier.height(8.dp))
                    Text(text = "Recent decisions", style = MaterialTheme.typography.labelLarge)
                    state.linkRequests.filter { !it.status.equals("pending", ignoreCase = true) }.take(5).forEach { request ->
                        InfoRow(
                            label = "${request.accountNumber} · ${request.status.replaceFirstChar { it.uppercase() }}",
                            value = formatTimestamp(request.decidedAt ?: request.createdAt),
                        )
                    }
                }
            }

            SectionCard {
                Text(text = "Direct link to your Nadi Pay profile", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(10.dp))
                if (state.accounts.isEmpty()) {
                    Text(
                        text = "No accounts available. Create a demo bank account first.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Spacer(Modifier.height(8.dp))
                    PrimaryButton(text = "Create an account", onClick = { navController.navigate("create") })
                } else {
                    ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it }) {
                        OutlinedTextField(
                            value = selected?.let { "${it.holderName} · ${it.accountNumber}" } ?: "",
                            onValueChange = {},
                            readOnly = true,
                            enabled = !state.loading,
                            label = { Text("Bank account") },
                            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = expanded) },
                            modifier = Modifier.fillMaxWidth().menuAnchor(),
                        )
                        ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                            state.accounts.forEach { account ->
                                DropdownMenuItem(
                                    text = {
                                        Text("${account.holderName} · ${account.accountNumber} (${displayRole(account.role)})")
                                    },
                                    onClick = {
                                        selectedId = account.id
                                        viewModel.selectAccount(account.id)
                                        expanded = false
                                    },
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "This uses your signed-in Nadi user ID (${state.user?.id?.take(12) ?: "—"}…). " +
                            "Linking another mobile number is rejected by the server.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(12.dp))
                    PrimaryButton(
                        text = "Link selected account to my Nadi Pay",
                        onClick = { selected?.let { viewModel.linkMyNadi(it.id) } },
                        enabled = !state.loading && selected != null && !state.user?.id.isNullOrBlank(),
                    )
                    Spacer(Modifier.height(8.dp))
                    SecondaryButton(
                        text = "Unlink selected account",
                        onClick = { selected?.let { viewModel.unlinkNadi(it.id) } },
                        enabled = !state.loading && selectedLinked,
                    )
                }
                if (state.loading) {
                    Spacer(Modifier.height(8.dp))
                    LoadingRow()
                }
            }

            state.lastLink?.let { link ->
                SectionCard {
                    Text(text = "Active link returned by server", style = MaterialTheme.typography.titleMedium)
                    InfoRow("Link ID", link.id)
                    InfoRow("Account ID", link.accountId ?: "—")
                    InfoRow("Nadi user ID", link.nadiUserId)
                    InfoRow("Status", link.status.replaceFirstChar { it.uppercase() }, BankPositive)
                    InfoRow("Created", formatTimestamp(link.createdAt))
                }
            }

            Spacer(Modifier.height(12.dp))
            Text(text = "All accounts & link status", style = MaterialTheme.typography.titleLarge)
            if (state.accounts.isEmpty()) {
                EmptyState(title = "Nothing to show", body = "Create an account to see its Nadi Pay link status here.")
            } else {
                state.accounts.forEach { account ->
                    val linked = !account.linkedNadiUserId.isNullOrBlank()
                    SectionCard {
                        Text(text = account.holderName, style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "${account.accountNumber} · ${displayRole(account.role)} · ${formatRupees(account.balancePaise)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Spacer(Modifier.height(8.dp))
                        StatusChip(
                            text = if (linked) {
                                "Linked · ${account.linkedNadiName?.takeIf { it.isNotBlank() } ?: account.linkedNadiUserId.orEmpty().take(10)}"
                            } else {
                                "Not linked"
                            },
                            color = if (linked) BankPositive else BankNegative,
                        )
                        if (linked && !account.linkedNadiPhone.isNullOrBlank()) {
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = "Nadi phone ${account.linkedNadiPhone}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Spacer(Modifier.height(8.dp))
                        TextButton(onClick = {
                            selectedId = account.id
                            viewModel.selectAccount(account.id)
                        }) { Text("Select this account") }
                    }
                }
            }
        }
    }
}
