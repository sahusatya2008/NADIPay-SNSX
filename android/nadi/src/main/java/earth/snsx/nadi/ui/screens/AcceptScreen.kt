package earth.snsx.nadi.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

@Composable
fun AcceptScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    var intentText by remember { mutableStateOf("") }
    val scanLauncher = rememberLauncherForActivityResult(ScanContract()) { result ->
        result.contents?.let { intentText = it }
    }
    LaunchedEffect(state.lastIntent) {
        if (intentText.isBlank()) intentText = state.lastIntent.orEmpty()
    }

    NadiScaffold(title = "Accept payment") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(text = "Offline verification", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "Certificate, issuer signature, payer signature, limits and local spent-note set are checked before acceptance.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }

            OutlinedTextField(
                value = intentText,
                onValueChange = { intentText = it },
                label = { Text("NADIWEB1.… intent") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 3,
                maxLines = 5,
            )
            Button(
                onClick = { scanLauncher.launch(ScanOptions().apply {
                    setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                    setPrompt("Scan a Nadi payment QR")
                    setBeepEnabled(false)
                }) },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Scan QR with camera") }
            Button(
                onClick = { viewModel.accept(intentText.trim()) },
                modifier = Modifier.fillMaxWidth(),
                enabled = intentText.startsWith("NADIWEB1.") && !state.busy,
            ) {
                Text(if (state.busy) "Verifying…" else "Verify & accept offline")
            }

            state.lastAccept?.let { result ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = if (result.accepted) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.errorContainer,
                    ),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            text = if (result.accepted) "ACCEPT · ₹${result.totalPaise / 100}" else "REJECT",
                            style = MaterialTheme.typography.headlineSmall,
                        )
                        Text(text = "Confidence ${"%.2f".format(result.confidence)} · ${result.receiptCount} receipt(s) queued")
                        result.checks.forEachIndexed { index, check ->
                            Text(text = "${index + 1}. ${if (check.accepted) "OK" else "REJECT"} · ${check.paymentId.take(18)}")
                            check.reasons.forEach { reason ->
                                Text(text = "• $reason", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }

            Text(text = "Pending receipts: ${state.pendingReceipts.size}")
            Button(
                onClick = { viewModel.sync() },
                modifier = Modifier.fillMaxWidth(),
                enabled = !state.busy,
            ) { Text("Submit receipts & settle") }

            state.lastSync?.let { sync ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(text = "Submitted ${sync.submitted} · accepted ${sync.accepted} · flagged ${sync.flagged}")
                        Text(text = "Settled ₹${sync.settledPaise / 100}")
                        sync.refs.forEach { Text(text = "Ref $it", style = MaterialTheme.typography.bodySmall) }
                        sync.errors.forEach { Text(text = it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                    }
                }
            }
            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
            OutlinedButton(onClick = { navController.navigate("home") }, modifier = Modifier.fillMaxWidth()) {
                Text("Back home")
            }
        }
    }
}
