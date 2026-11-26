package earth.snsx.bank.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.bank.data.BankAccount
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.components.BankScaffold
import earth.snsx.bank.ui.components.BankHeroCard
import earth.snsx.bank.ui.components.BankSectionHeading
import earth.snsx.bank.ui.components.BankStatTile
import earth.snsx.bank.ui.components.DemoBanner
import earth.snsx.bank.ui.components.EmptyState
import earth.snsx.bank.ui.components.ErrorBanner
import earth.snsx.bank.ui.components.formatRupees
import earth.snsx.bank.ui.components.formatTimestamp
import earth.snsx.bank.ui.components.formatTxnAmount
import earth.snsx.bank.ui.components.txnColor
import earth.snsx.bank.ui.components.InfoBanner
import earth.snsx.bank.ui.components.InfoRow
import earth.snsx.bank.ui.components.LoadingRow
import earth.snsx.bank.ui.components.PrimaryButton
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.SectionCard
import earth.snsx.bank.ui.components.StatusChip
import earth.snsx.bank.ui.components.displayRole
import earth.snsx.bank.ui.components.isMerchantRole
import earth.snsx.bank.ui.theme.BankNegative
import earth.snsx.bank.ui.theme.BankPositive

@Composable
fun BankHomeScreen(viewModel: BankViewModel, navController: NavHostController) {
    val state by viewModel.state.collectAsState()
    val totalPaise = state.accounts.sumOf { it.balancePaise }
    val user = state.user
    val pendingAmanat = state.amanatRequests.count {
        it.status.equals("pending", ignoreCase = true) &&
            it.provider.equals("SNSX_BANK", ignoreCase = true)
    }
    val terminalPaymentStates = setOf("APPROVED", "REJECTED", "EXPIRED", "PAID", "SETTLED", "COMPLETED", "FAILED", "CANCELLED")
    val pendingPayments = state.paymentRequests.count { it.state.uppercase() !in terminalPaymentStates }
    val pendingApprovals = pendingAmanat + pendingPayments

    BankScaffold(
        title = "SNSX Bank",
        subtitle = user?.let { "${it.name} · ${displayRole(it.role)}" } ?: "Your demo bank",
        actions = {
            TextButton(onClick = { viewModel.refresh() }) { Text("Refresh") }
            TextButton(onClick = { viewModel.logout() }) { Text("Sign out") }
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

            BankHeroCard(
                title = formatRupees(totalPaise),
                subtitle = "Your total virtual balance across all demo accounts.",
                badge = "SNSX BANK · VIRTUAL LEDGER",
            ) {
                Text(
                    text = user?.let { "${it.name} · ${displayRole(it.role)}" } ?: "Your demo bank",
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.78f),
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                BankStatTile(
                    label = "Accounts",
                    value = state.accounts.size.toString(),
                    caption = "Demo accounts on this phone",
                    accent = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.weight(1f),
                )
                BankStatTile(
                    label = "Amanat approvals",
                    value = pendingApprovals.toString(),
                    caption = if (pendingApprovals > 0) "Waiting in this app" else "Nothing pending",
                    accent = MaterialTheme.colorScheme.tertiary,
                    modifier = Modifier.weight(1f),
                )
            }

            SectionCard {
                Text(text = "Profile & role", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                InfoRow("Name", user?.name?.takeIf { it.isNotBlank() } ?: "—")
                InfoRow("Phone", user?.phone?.takeIf { it.isNotBlank() } ?: "—")
                InfoRow("Nadi user ID", user?.id?.let { if (it.length > 14) "${it.take(12)}…" else it } ?: "—")
                InfoRow("Current role", user?.role?.let { displayRole(it) } ?: "—")
                Spacer(Modifier.height(10.dp))
                Text(text = "Switch profile role", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row {
                    listOf("customer", "merchant", "both").forEach { role ->
                        FilterChip(
                            selected = user?.role?.equals(role, ignoreCase = true) == true,
                            onClick = { viewModel.switchRole(role) },
                            label = { Text(displayRole(role)) },
                            enabled = !state.loading,
                            modifier = Modifier.padding(end = 6.dp),
                        )
                    }
                }
            }

            PrimaryButton(
                text = "Create demo bank account",
                onClick = { navController.navigate("create") },
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(
                text = "Link / unlink Nadi Pay",
                onClick = { navController.navigate("link") },
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(
                text = if (pendingApprovals > 0) {
                    "Amanat approvals ($pendingApprovals)"
                } else {
                    "Amanat connections & payments"
                },
                onClick = { navController.navigate("amanat-requests") },
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(
                text = "Set sPIN & banking PIN · " +
                    if (state.pinStatus?.spinSet == true && state.pinStatus?.bankingPinSet == true) "set" else "not set",
                onClick = { navController.navigate("pin-setup") },
            )

            Spacer(Modifier.height(16.dp))
            BankSectionHeading(text = "Your accounts")

            when {
                state.accounts.isEmpty() && state.loading -> LoadingRow()
                state.accounts.isEmpty() -> EmptyState(
                    title = "No accounts yet",
                    body = "Create a customer or merchant demo account. It will be saved on the SNSX server and visible in web admin.",
                )
                else -> state.accounts.forEach { account ->
                    AccountCard(
                        account = account,
                        onDetail = { navController.navigate("account/${account.id}") },
                        onLink = { navController.navigate("link/${account.id}") },
                        onUnlink = { viewModel.unlinkNadi(account.id) },
                        onAddMoney = { navController.navigate("add-money/${account.id}") },
                    )
                }
            }

            if (isMerchantRole(user?.role) || state.settlements.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                SectionCard {
                    Text(text = "Merchant settlement credits", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "Credits from Nadi Pay topups and settlements appear in the merchant virtual ledger.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 4.dp, bottom = 8.dp),
                    )
                    if (state.settlements.isEmpty()) {
                        Text(
                            text = "No settlement credits yet. They will appear here after Nadi Pay settles to a linked merchant account.",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    } else {
                        state.settlements.take(10).forEach { txn ->
                            InfoRow(
                                label = "${txn.counterparty ?: "Nadi Pay"} · ${formatTimestamp(txn.createdAt)}",
                                value = formatTxnAmount(txn),
                                valueColor = txnColor(txn.kind),
                            )
                        }
                    }
                }
            }

            if (state.loading && state.accounts.isNotEmpty()) LoadingRow("Refreshing…")
        }
    }
}

@Composable
private fun AccountCard(
    account: BankAccount,
    onDetail: () -> Unit,
    onLink: () -> Unit,
    onUnlink: () -> Unit,
    onAddMoney: () -> Unit,
) {
    SectionCard {
        Row {
            Text(
                text = account.holderName.ifBlank { "Demo account" },
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f),
            )
            StatusChip(
                text = displayRole(account.role),
                color = if (account.role.equals("merchant", ignoreCase = true) || account.role.equals("both", ignoreCase = true)) {
                    BankPositive
                } else {
                    MaterialTheme.colorScheme.primary
                },
            )
        }
        Spacer(Modifier.height(8.dp))
        InfoRow("Account number", account.accountNumber)
        InfoRow("UPI ID", account.upiId)
        InfoRow("Bank / IFSC", "${account.bankName} · ${account.ifsc}")
        InfoRow("Balance", formatRupees(account.balancePaise), MaterialTheme.colorScheme.primary)
        InfoRow("Status", account.status.replaceFirstChar { it.uppercase() })
        val linked = !account.linkedNadiUserId.isNullOrBlank()
        InfoRow(
            "Nadi Pay link",
            if (linked) {
                listOfNotNull(
                    account.linkedNadiName?.takeIf { it.isNotBlank() },
                    account.linkedNadiPhone?.takeIf { it.isNotBlank() },
                    "status ${account.linkStatus ?: "active"}",
                ).joinToString(" · ").ifBlank { "Linked" }
            } else {
                "Not linked"
            },
            if (linked) BankPositive else BankNegative,
        )
        Spacer(Modifier.height(8.dp))
        Row {
            TextButton(onClick = onDetail) { Text("View ledger") }
            if (linked) {
                TextButton(onClick = onUnlink) { Text("Unlink Nadi") }
            } else {
                TextButton(onClick = onLink) { Text("Link Nadi") }
            }
        }
        if (account.role.equals("customer", ignoreCase = true)) {
            SecondaryButton(text = "Add money (admin approval)", onClick = onAddMoney)
        }
    }
}
