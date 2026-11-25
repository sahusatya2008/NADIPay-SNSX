package earth.snsx.nadi.ui.screens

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
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

@Composable
fun LabScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    NadiScaffold(title = "Risk lab") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(text = "Live offline risk checks", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "Replay re-verifies the last decoded intent through the same certificate, signature and spent-note checks used at acceptance.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
            Button(
                onClick = { viewModel.replayLast() },
                modifier = Modifier.fillMaxWidth(),
                enabled = state.lastIntent != null && !state.busy,
            ) { Text(if (state.busy) "Replaying…" else "Replay last note") }
            Button(
                onClick = { viewModel.meshSimulation() },
                modifier = Modifier.fillMaxWidth(),
                enabled = !state.busy,
            ) { Text("Mesh sync / spent-note filter") }
            Button(
                onClick = { viewModel.sync() },
                modifier = Modifier.fillMaxWidth(),
                enabled = !state.busy,
            ) { Text("Submit receipts & settle") }

            state.lastAccept?.let { result ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(text = "Last verification: ${if (result.accepted) "ACCEPT" else "REJECT"}")
                        result.checks.forEach { check ->
                            check.reasons.forEach { Text(text = "• $it", style = MaterialTheme.typography.bodySmall) }
                        }
                    }
                }
            }
            state.lastSync?.let { sync ->
                Text(text = "Sync flags: ${sync.flagged} · errors: ${sync.errors.size}")
                sync.errors.forEach { Text(text = it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                sync.refs.forEach { Text(text = "Settlement ref $it", style = MaterialTheme.typography.bodySmall) }
            }
            state.alerts.filter { it.severity == "critical" || it.severity == "warning" || it.kind.contains("DOUBLE", true) }
                .forEach { alert ->
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                    ) {
                        Column(Modifier.padding(12.dp)) {
                            Text(text = alert.title, style = MaterialTheme.typography.titleSmall)
                            Text(text = alert.body, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            Text(text = "Local spent notes: ${state.spentIds.size} · queued receipts: ${state.pendingReceipts.size}")
            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
