package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiGlassCard
import earth.snsx.nadi.ui.components.NadiHeroCard
import earth.snsx.nadi.ui.components.NadiPremiumButton
import earth.snsx.nadi.ui.components.NadiScaffold
import earth.snsx.nadi.ui.components.NadiSectionHeading
import earth.snsx.nadi.ui.components.NadiStatTile

private fun rupees(paise: Long): String = "₹${"%,d".format(paise / 100)}"

@Composable
fun HomeScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    NadiScaffold(title = "Nadi Pay") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            NadiHeroCard(
                title = "${state.user?.name ?: "Nadi user"} · ${state.user?.role ?: "customer"}",
                subtitle = if (state.online) {
                    "Bank rail live · signed notes ready"
                } else {
                    "Offline mode · signed notes still work"
                },
                badge = if (state.online) "LIVE IDENTITY" else "OFFLINE READY",
            ) {
                Text(
                    text = "Device key ${state.user?.deviceKeyId ?: "pending"}",
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.72f),
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                NadiStatTile(
                    label = "Offline float",
                    value = rupees(state.wallet?.floatPaise ?: 0),
                    caption = "${state.wallet?.notes?.size ?: 0} signed notes · cap ${rupees(state.wallet?.capPaise ?: 200_000)}",
                    accent = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.weight(1f),
                )
                NadiStatTile(
                    label = "Bank balance",
                    value = rupees(state.wallet?.bankBalancePaise ?: state.user?.bankBalance ?: 0),
                    caption = "Pending ${state.wallet?.pendingCount ?: 0} · ${state.pendingReceipts.size} receipt(s) queued",
                    accent = MaterialTheme.colorScheme.tertiary,
                    modifier = Modifier.weight(1f),
                )
            }

            NadiSectionHeading(text = "SNSX Bank link")
            NadiGlassCard {
                Text(
                    text = if (state.bankLinkState.linked) "SNSX Bank linked" else "SNSX Bank unlinked",
                    style = MaterialTheme.typography.titleMedium,
                    color = if (state.bankLinkState.linked) {
                        MaterialTheme.colorScheme.primary
                    } else {
                        MaterialTheme.colorScheme.error
                    },
                )
                val bank = state.bankLinkState.bank
                val account = state.bankLinkState.samePhoneAccounts.firstOrNull()
                Text(
                    text = when {
                        bank != null -> "${bank.bankName} · ${bank.accountNumber} · ${bank.ifsc}"
                        account != null && !state.bankLinkState.linked -> "${account.accountNumber} found on this number, not linked"
                        else -> state.bankLinkState.reason ?: "No same-mobile bank account found"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    text = if (state.bankLinkState.linked) {
                        "You can load signed notes from this account."
                    } else {
                        "Add money is blocked until the bank link is approved."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                NadiPremiumButton(
                    text = if (state.bankLinkState.linked) "View bank link" else "Link SNSX Bank / send request",
                    onClick = { navController.navigate("link") },
                )
            }

            state.summary?.let { summary ->
                NadiSectionHeading(text = "Merchant till")
                NadiGlassCard {
                    Text(text = "Today ${rupees(summary.todayPaise)} (${summary.todayCount}) · settled ${rupees(summary.settledPaise)}")
                    Text(text = "Pending ${rupees(summary.pendingPaise)} · offline ${summary.offlineCount} · terminals ${summary.terminals.size}")
                }
            }

            NadiSectionHeading(text = "Quick actions")
            val destinations = listOf(
                "Pay a shop" to "pay",
                "Pay with notes / QR" to "note-pay",
                "Load signed notes" to "load",
                "My notes" to "notes",
                "Bank link" to "link",
                "Amanat requests" to "amanat",
                "Accept payment" to "accept",
                "Risk lab" to "lab",
                "Activity" to "activity",
                "Profile & KYC" to "profile",
            )
            destinations.chunked(2).forEach { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    pair.forEach { (label, route) ->
                        NadiPremiumButton(
                            text = label,
                            onClick = { navController.navigate(route) },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { viewModel.refresh() },
                    modifier = Modifier.weight(1f),
                    enabled = !state.busy,
                ) { Text("Refresh") }
                OutlinedButton(
                    onClick = { viewModel.sync() },
                    modifier = Modifier.weight(1f),
                    enabled = !state.busy,
                ) { Text("Settle receipts") }
            }

            NadiSectionHeading(text = "Role switch")
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("customer", "merchant", "both").forEach { role ->
                    OutlinedButton(
                        onClick = { viewModel.changeRole(role, "", "", "") },
                        modifier = Modifier.weight(1f),
                        enabled = !state.busy && state.user?.role != role,
                    ) { Text(role.replaceFirstChar { it.uppercase() }) }
                }
            }

            if (state.alerts.isNotEmpty()) {
                Text(text = "Latest alert: ${state.alerts.first().title}", style = MaterialTheme.typography.bodySmall)
            }
            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
