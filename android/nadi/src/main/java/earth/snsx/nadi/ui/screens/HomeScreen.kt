package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

private fun rupees(paise: Long): String = "₹${"%,d".format(paise / 100)}"

@Composable
fun HomeScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    NadiScaffold(title = "Nadi Pay") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = "${state.user?.name ?: "Nadi user"} · ${state.user?.role ?: "customer"}",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Text(
                        text = if (state.online) "● Online · bank rail live" else "● Offline · signed notes work",
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (state.online) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.tertiary,
                    )
                    Text(
                        text = "Device key ${state.user?.deviceKeyId ?: "pending"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(text = "Offline float", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(text = rupees(state.wallet?.floatPaise ?: 0), style = MaterialTheme.typography.displaySmall)
                    Text(text = "${state.wallet?.notes?.size ?: 0} signed notes · cap ${rupees(state.wallet?.capPaise ?: 200_000)}")
                    Text(text = "Bank balance ${rupees(state.wallet?.bankBalancePaise ?: state.user?.bankBalance ?: 0)}")
                    Text(
                        text = "Pending ${state.wallet?.pendingCount ?: 0} · ${state.pendingReceipts.size} receipt(s) queued locally",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(
                    containerColor = if (state.bankLinkState.linked) {
                        MaterialTheme.colorScheme.primaryContainer
                    } else {
                        MaterialTheme.colorScheme.errorContainer
                    },
                ),
            ) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = if (state.bankLinkState.linked) "SNSX Bank linked" else "SNSX Bank unlinked",
                        style = MaterialTheme.typography.titleMedium,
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
                    OutlinedButton(onClick = { navController.navigate("link") }, modifier = Modifier.fillMaxWidth()) {
                        Text(if (state.bankLinkState.linked) "View bank link" else "Link SNSX Bank / send request")
                    }
                }
            }

            state.summary?.let { summary ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(text = "Merchant till", style = MaterialTheme.typography.titleMedium)
                        Text(text = "Today ${rupees(summary.todayPaise)} (${summary.todayCount}) · settled ${rupees(summary.settledPaise)}")
                        Text(text = "Pending ${rupees(summary.pendingPaise)} · offline ${summary.offlineCount} · terminals ${summary.terminals.size}")
                    }
                }
            }

            val destinations = listOf(
                "Pay a shop" to "pay",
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
                        Button(onClick = { navController.navigate(route) }, modifier = Modifier.weight(1f)) {
                            Text(label)
                        }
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

            Text(text = "Role switch", style = MaterialTheme.typography.labelLarge)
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
