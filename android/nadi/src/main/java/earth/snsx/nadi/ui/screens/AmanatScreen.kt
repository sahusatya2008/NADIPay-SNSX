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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.nadi.data.AmanatRequestView
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun amanatTime(millis: Long): String = if (millis <= 0L) {
    "—"
} else {
    SimpleDateFormat("dd MMM, HH:mm", Locale.getDefault()).format(Date(millis))
}

@Composable
fun AmanatScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    LaunchedEffect(Unit) {
        viewModel.refreshAmanatRequests()
    }

    val requests = state.amanatRequests.filter {
        it.provider.equals("NADI_PAY", ignoreCase = true)
    }
    val pending = requests.filter { it.status.equals("pending", ignoreCase = true) }
    val decided = requests.filter { !it.status.equals("pending", ignoreCase = true) }

    NadiScaffold(title = "Amanat connection requests") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(text = "Nadi Admin is the registry", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "Amanat can request only this Nadi Pay VPA after the final ten registered phone digits match. " +
                            "Only this app can approve or reject. There is no web approval surface. " +
                            "This is identity linking only — no money moves.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        text = "Signed-in phone ${state.user?.phone?.takeIf { it.isNotBlank() } ?: "—"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            Card(modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(text = "Pending approvals (${pending.size})", style = MaterialTheme.typography.titleMedium)
                    if (pending.isEmpty()) {
                        Text(
                            text = "No pending Amanat connection requests for Nadi Pay.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        pending.forEach { request ->
                            AmanatRequestCard(
                                request = request,
                                busy = state.busy,
                                onApprove = { viewModel.decideAmanatRequest(request.id, accept = true) },
                                onReject = {
                                    viewModel.decideAmanatRequest(
                                        request.id,
                                        accept = false,
                                        reason = "Declined in Nadi Pay",
                                    )
                                },
                            )
                        }
                    }
                }
            }

            if (decided.isNotEmpty()) {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(text = "Recent decisions", style = MaterialTheme.typography.titleMedium)
                        decided.take(10).forEach { request ->
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(
                                    text = "${request.accountRefMasked} · ${request.status.replaceFirstChar { it.uppercase() }}",
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                                Text(
                                    text = "${request.amanatName} · ${amanatTime(request.decidedAt ?: request.createdAt)}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                request.reason?.takeIf { it.isNotBlank() }?.let {
                                    Text(
                                        text = it,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                request.link?.let { link ->
                                    Text(
                                        text = "Link ${link.status.replaceFirstChar { it.uppercase() }}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = if (link.status.equals("active", ignoreCase = true)) {
                                            MaterialTheme.colorScheme.primary
                                        } else {
                                            MaterialTheme.colorScheme.error
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }

            state.error?.let {
                Text(text = it, color = MaterialTheme.colorScheme.error)
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { viewModel.refreshAmanatRequests() },
                    modifier = Modifier.weight(1f),
                    enabled = !state.busy,
                ) { Text("Refresh") }
                OutlinedButton(
                    onClick = { navController.navigate("home") },
                    modifier = Modifier.weight(1f),
                ) { Text("Back home") }
            }
        }
    }
}

@Composable
private fun AmanatRequestCard(
    request: AmanatRequestView,
    busy: Boolean,
    onApprove: () -> Unit,
    onReject: () -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(text = "Pending approval", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.tertiary)
            Text(text = "Amanat user ${request.amanatName}", style = MaterialTheme.typography.bodyMedium)
            Text(text = "Reference ${request.requestRef}", style = MaterialTheme.typography.bodySmall)
            Text(text = "Amanat phone ${request.amanatPhoneMasked}", style = MaterialTheme.typography.bodySmall)
            Text(text = "Nadi VPA ${request.accountRefMasked}", style = MaterialTheme.typography.bodyMedium)
            Text(text = "Holder ${request.holderName}", style = MaterialTheme.typography.bodySmall)
            request.note?.takeIf { it.isNotBlank() }?.let {
                Text(text = "Note $it", style = MaterialTheme.typography.bodySmall)
            }
            Text(
                text = "Requested ${amanatTime(request.createdAt)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onApprove,
                    modifier = Modifier.weight(1f),
                    enabled = !busy,
                ) { Text("Approve") }
                OutlinedButton(
                    onClick = onReject,
                    modifier = Modifier.weight(1f),
                    enabled = !busy,
                ) { Text("Reject") }
            }
        }
    }
}
