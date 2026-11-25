package earth.snsx.bank.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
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
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.SectionCard
import earth.snsx.bank.ui.components.StatusChip
import earth.snsx.bank.ui.components.displayRole
import earth.snsx.bank.ui.components.formatRupees
import earth.snsx.bank.ui.components.formatTimestamp
import earth.snsx.bank.ui.components.formatTxnAmount
import earth.snsx.bank.ui.components.isMerchantRole
import earth.snsx.bank.ui.components.txnColor
import earth.snsx.bank.ui.theme.BankNegative
import earth.snsx.bank.ui.theme.BankPositive

@Composable
fun BankAccountScreen(
    viewModel: BankViewModel,
    navController: NavHostController,
    accountId: String,
) {
    val state by viewModel.state.collectAsState()
    val detail = state.accountDetail?.takeIf { it.account?.id == accountId }
    val account = detail?.account
    val link = detail?.link

    LaunchedEffect(accountId) {
        viewModel.selectAccount(accountId)
        viewModel.loadAccountDetail(accountId)
    }

    BankScaffold(
        title = "Account detail",
        subtitle = account?.accountNumber ?: "Loading account…",
        onBack = { navController.navigateUp() },
        actions = {
            TextButton(onClick = { viewModel.loadAccountDetail(accountId) }) { Text("Refresh") }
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

            if (detail == null && state.loading) {
                LoadingRow()
                return@Column
            }
            if (account == null) {
                EmptyState(
                    title = "Account unavailable",
                    body = "This account could not be loaded from the server. Go back and refresh your account list.",
                )
                SecondaryButton(text = "Back to accounts", onClick = { navController.navigateUp() })
                return@Column
            }

            SectionCard {
                Row {
                    Text(text = account.holderName, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    StatusChip(text = displayRole(account.role), color = if (isMerchantRole(account.role)) BankPositive else MaterialTheme.colorScheme.primary)
                }
                Spacer(Modifier.height(8.dp))
                InfoRow("Account number", account.accountNumber)
                InfoRow("UPI ID", account.upiId)
                InfoRow("Bank / IFSC", "${account.bankName} · ${account.ifsc}")
                InfoRow("Virtual balance", formatRupees(account.balancePaise), MaterialTheme.colorScheme.primary)
                InfoRow("Status", account.status.replaceFirstChar { it.uppercase() })
                InfoRow("Created", formatTimestamp(account.createdAt))
                Spacer(Modifier.height(12.dp))
                if (link != null && !link.nadiUserId.isBlank()) {
                    Text(text = "Linked Nadi Pay account", style = MaterialTheme.typography.titleSmall)
                    InfoRow("Name", link.nadiName?.takeIf { it.isNotBlank() } ?: "—")
                    InfoRow("Phone", link.nadiPhone?.takeIf { it.isNotBlank() } ?: "—")
                    InfoRow("Nadi user ID", link.nadiUserId)
                    InfoRow("Link status", link.status.replaceFirstChar { it.uppercase() }, BankPositive)
                } else {
                    Text(text = "Not linked to Nadi Pay", style = MaterialTheme.typography.bodyMedium, color = BankNegative)
                }
                Spacer(Modifier.height(12.dp))
                SecondaryButton(
                    text = if (link != null) "Unlink Nadi Pay" else "Link Nadi Pay",
                    onClick = {
                        if (link != null) {
                            viewModel.unlinkNadi(account.id)
                        } else {
                            navController.navigate("link/${account.id}")
                        }
                    },
                )
                if (account.role.equals("customer", ignoreCase = true)) {
                    Spacer(Modifier.height(8.dp))
                    SecondaryButton(
                        text = "Add money (request admin credit)",
                        onClick = { navController.navigate("add-money/${account.id}") },
                    )
                }
            }

            val accountRequests = state.moneyRequests.filter { it.accountId == account.id }
            if (accountRequests.isNotEmpty()) {
                Spacer(Modifier.height(12.dp))
                SectionCard {
                    Text(text = "Add-money requests", style = MaterialTheme.typography.titleMedium)
                    accountRequests.take(8).forEach { request ->
                        Spacer(Modifier.height(6.dp))
                        InfoRow(
                            label = "₹${"%,.0f".format(request.amountPaise / 100.0)} · ${formatTimestamp(request.createdAt)}",
                            value = request.status.replaceFirstChar { it.uppercase() },
                            valueColor = when (request.status.lowercase()) {
                                "approved" -> BankPositive
                                "rejected" -> BankNegative
                                else -> MaterialTheme.colorScheme.tertiary
                            },
                        )
                        request.adminNote?.takeIf { it.isNotBlank() }?.let { note ->
                            Text(
                                text = "Admin note: $note",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
            Text(
                text = if (isMerchantRole(account.role)) "Virtual ledger · settlement credits" else "Virtual ledger",
                style = MaterialTheme.typography.titleLarge,
            )
            Text(
                text = "Every entry below is a server-side demo record. Green + entries are credits, red − entries are debits.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp, bottom = 8.dp),
            )
            if (detail.transactions.isEmpty()) {
                EmptyState(title = "No ledger entries", body = "Opening, debit and credit entries will appear here as they are recorded.")
            } else {
                SectionCard {
                    detail.transactions.forEach { txn ->
                        Column(modifier = Modifier.padding(vertical = 8.dp)) {
                            Row {
                                Text(
                                    text = txn.kind.replaceFirstChar { it.uppercase() },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = txnColor(txn.kind),
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    text = formatTxnAmount(txn),
                                    style = MaterialTheme.typography.titleMedium,
                                    color = txnColor(txn.kind),
                                )
                            }
                            Text(
                                text = txn.counterparty?.takeIf { it.isNotBlank() } ?: "SNSX demo ledger",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            Text(
                                text = "Ref: ${txn.reference?.takeIf { it.isNotBlank() } ?: "—"} · ${formatTimestamp(txn.createdAt)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
            if (state.loading) LoadingRow("Refreshing ledger…")
        }
    }
}
