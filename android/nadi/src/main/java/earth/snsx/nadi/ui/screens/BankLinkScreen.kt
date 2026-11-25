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

private fun bankRupees(paise: Long): String = "₹${"%,d".format(paise / 100)}"

@Composable
fun BankLinkScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    val linkState = state.bankLinkState
    val accounts = linkState.samePhoneAccounts
    var selectedId by remember { mutableStateOf<String?>(null) }
    val selected = accounts.firstOrNull { it.id == selectedId } ?: accounts.firstOrNull()

    NadiScaffold(title = "SNSX Bank link") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(
                    containerColor = if (linkState.linked) {
                        MaterialTheme.colorScheme.primaryContainer
                    } else {
                        MaterialTheme.colorScheme.surfaceVariant
                    },
                ),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = if (linkState.linked) "SNSX Bank is linked" else "SNSX Bank is not linked",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    val detail = linkState.link
                    if (detail != null) {
                        Text(text = "${detail.bankName} · ${detail.accountNumber}")
                        Text(text = "Holder ${detail.holderName} · IFSC ${detail.ifsc}")
                        Text(text = "Virtual balance ${bankRupees(detail.balancePaise)}")
                        Text(
                            text = "Signed notes can be loaded from this account.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        Text(
                            text = "Adding money is blocked until an SNSX Bank account registered with this mobile number is accepted here or in the SNSX Bank app.",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
            }

            if (!linkState.linked) {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(text = "Request a bank link", style = MaterialTheme.typography.titleMedium)

                        val pending = linkState.pendingRequest
                        if (pending != null) {
                            Text(
                                text = "Pending approval: ${pending.accountNumber} · request ${pending.id.take(12)}…",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.tertiary,
                            )
                            Text(
                                text = "Open SNSX Bank with this same number and accept the request. Rejecting it keeps Nadi Pay unlinked.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else if (accounts.isEmpty()) {
                            Text(
                                text = linkState.reason
                                    ?: "No SNSX Bank account is registered with this mobile number.",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        } else {
                            Text(
                                text = "Choose one of your same-mobile accounts. The request appears in SNSX Bank for acceptance or rejection.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            accounts.forEach { account ->
                                OutlinedButton(
                                    onClick = { selectedId = account.id },
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        if (selected?.id == account.id) {
                                            "✓ ${account.accountNumber} · ${bankRupees(account.balancePaise)}"
                                        } else {
                                            "${account.accountNumber} · ${bankRupees(account.balancePaise)}"
                                        }
                                    )
                                }
                            }
                            Button(
                                onClick = { viewModel.requestBankLink(selected?.id) },
                                modifier = Modifier.fillMaxWidth(),
                                enabled = selected != null && linkState.canRequest && !state.busy,
                            ) {
                                Text(if (state.busy) "Sending request…" else "Send link request to SNSX Bank")
                            }
                        }
                    }
                }
            }

            Card(modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(text = "Accounts on this mobile number", style = MaterialTheme.typography.titleMedium)
                    if (accounts.isEmpty()) {
                        Text(
                            text = "None yet. Sign in to SNSX Bank with ${state.user?.phone ?: "this number"} and create a demo bank account.",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    } else {
                        accounts.forEach { account ->
                            Column {
                                Text(text = "${account.holderName} · ${account.accountNumber}")
                                Text(
                                    text = "${account.bankName} · ${account.ifsc} · ${bankRupees(account.balancePaise)} · ${if (account.status == "active") "active" else account.status}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { viewModel.refreshBankLink() },
                    modifier = Modifier.weight(1f),
                    enabled = !state.busy,
                ) { Text("Refresh link") }
                OutlinedButton(
                    onClick = { navController.navigate("load") },
                    modifier = Modifier.weight(1f),
                ) { Text("Load notes") }
            }
            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
