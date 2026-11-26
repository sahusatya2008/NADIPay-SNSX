package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun ActivityScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    var reason by remember { mutableStateOf("") }
    NadiScaffold(title = "Activity") {
        Column(Modifier.fillMaxSize()) {
            OutlinedTextField(
                value = reason,
                onValueChange = { reason = it },
                label = { Text("Dispute reason (used with the button on a transaction)") },
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                singleLine = true,
            )
            LazyColumn(
                modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(state.transactions) { payment ->
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(text = "₹${payment.amount / 100}", style = MaterialTheme.typography.titleMedium)
                            Text(text = "${payment.payerName ?: "Payer"} → ${payment.merchantName ?: "Merchant"}")
                            Text(
                                text = "${payment.status} · ${payment.channel ?: "channel"} · ${if (payment.offline) "offline" else "online"}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            payment.memo?.takeIf { it.isNotBlank() }?.let {
                                Text(text = it, style = MaterialTheme.typography.bodySmall)
                            }
                            payment.intentRef?.takeIf { it.isNotBlank() }?.let {
                                Text(text = "Amanat intent $it", style = MaterialTheme.typography.bodySmall)
                            }
                            Text(
                                text = SimpleDateFormat("dd MMM, HH:mm", Locale.getDefault()).format(Date(payment.createdAt)),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            payment.settlementRef?.let { Text(text = "Ref $it", style = MaterialTheme.typography.bodySmall) }
                            OutlinedButton(
                                onClick = { viewModel.dispute(payment.id, reason) },
                                modifier = Modifier.fillMaxWidth(),
                                enabled = reason.trim().length >= 5 && !state.busy,
                            ) { Text("Raise dispute") }
                        }
                    }
                }
                item {
                    if (state.transactions.isEmpty()) {
                        Text(text = "No transactions yet.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Button(onClick = { viewModel.refresh() }, modifier = Modifier.fillMaxWidth()) { Text("Refresh activity") }
                    state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
                }
            }
        }
    }
}
