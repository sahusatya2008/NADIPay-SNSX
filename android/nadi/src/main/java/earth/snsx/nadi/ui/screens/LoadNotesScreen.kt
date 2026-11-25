package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

@Composable
fun LoadNotesScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    var amount by remember { mutableStateOf("1000") }
    var pin by remember { mutableStateOf(state.demoPin) }
    val rupees = amount.filter { it.isDigit() }.toLongOrNull() ?: 0
    val linked = state.bankLinkState.linked
    val valid = rupees in 10..2000 && rupees % 10 == 0L && pin.length >= 4 && linked && !state.busy

    NadiScaffold(title = "Load signed notes") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(
                    containerColor = if (linked) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                ),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = if (linked) "Linked SNSX Bank account" else "SNSX Bank not linked",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    if (linked) {
                        val bank = state.bankLinkState.link
                        Text(text = "${bank?.bankName ?: "SNSX Bank"} · ${bank?.accountNumber ?: "—"}")
                        Text(text = "Bank balance ₹${"%,d".format((bank?.balancePaise ?: 0) / 100)}")
                    } else {
                        val account = state.bankLinkState.samePhoneAccounts.firstOrNull()
                        Text(
                            text = if (account != null) {
                                "Found ${account.accountNumber} on this mobile number, but it is not linked."
                            } else {
                                state.bankLinkState.reason ?: "No same-mobile SNSX Bank account was found."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        OutlinedButton(onClick = { navController.navigate("link") }, modifier = Modifier.fillMaxWidth()) {
                            Text("Link / request bank link")
                        }
                    }
                }
            }

            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(text = "Current float ₹${"%,d".format((state.wallet?.floatPaise ?: 0) / 100)}")
                    Text(text = "Bank balance ₹${"%,d".format((state.wallet?.bankBalancePaise ?: 0) / 100)}")
                    Text(
                        text = "Amounts must be multiples of ₹10, capped at ₹2,000 total float.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            OutlinedTextField(
                value = amount,
                onValueChange = { amount = it.filter { c -> c.isDigit() } },
                label = { Text("Amount in rupees") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
                enabled = linked && !state.busy,
            )
            OutlinedTextField(
                value = pin,
                onValueChange = { pin = it.filter { c -> c.isDigit() }.take(6) },
                label = { Text("UPI PIN (demo ${state.demoPin})") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
                enabled = linked && !state.busy,
            )
            Button(
                onClick = { viewModel.topUp(rupees, pin) },
                modifier = Modifier.fillMaxWidth(),
                enabled = valid,
            ) {
                Text(if (state.busy) "Signing notes…" else "Load notes from linked bank")
            }
            if (!linked) {
                Text(
                    text = "Loading money is blocked until a same-mobile SNSX Bank account is linked.",
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                )
            } else if (!valid) {
                Text(
                    text = "Enter ₹10–₹2,000 in ₹10 steps and a PIN of at least 4 digits.",
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { navController.navigate("notes") }, modifier = Modifier.weight(1f)) {
                    Text("My notes")
                }
                OutlinedButton(onClick = { navController.navigate("link") }, modifier = Modifier.weight(1f)) {
                    Text("Bank link")
                }
            }
            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
