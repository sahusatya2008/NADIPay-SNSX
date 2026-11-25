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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.bank.data.AmanatRequest
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.components.BankHeroCard
import earth.snsx.bank.ui.components.BankScaffold
import earth.snsx.bank.ui.components.BankSectionHeading
import earth.snsx.bank.ui.components.DemoBanner
import earth.snsx.bank.ui.components.ErrorBanner
import earth.snsx.bank.ui.components.InfoBanner
import earth.snsx.bank.ui.components.InfoRow
import earth.snsx.bank.ui.components.LoadingRow
import earth.snsx.bank.ui.components.PrimaryButton
import earth.snsx.bank.ui.components.SectionCard
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.StatusChip
import earth.snsx.bank.ui.components.formatTimestamp
import earth.snsx.bank.ui.theme.BankNegative
import earth.snsx.bank.ui.theme.BankPositive

@Composable
fun BankAmanatRequestsScreen(
    viewModel: BankViewModel,
    navController: NavHostController,
) {
    val state by viewModel.state.collectAsState()

    LaunchedEffect(Unit) {
        viewModel.refreshAmanatRequests()
    }

    val requests = state.amanatRequests.filter {
        it.provider.equals("SNSX_BANK", ignoreCase = true)
    }
    val pending = requests.filter { it.status.equals("pending", ignoreCase = true) }
    val decided = requests.filter { !it.status.equals("pending", ignoreCase = true) }

    BankScaffold(
        title = "Amanat connection requests",
        subtitle = "Approvals happen in SNSX Bank only",
        onBack = { navController.navigateUp() },
        actions = {
            TextButton(onClick = { viewModel.refreshAmanatRequests() }) { Text("Refresh") }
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
                title = "App-only approvals",
                subtitle = "Nadi Admin is the registry. Only this signed-in app can decide an Amanat connection.",
                badge = "IDENTITY LINK · NO MONEY MOVES",
            ) {
                Text(
                    text = "Signed-in phone ${state.user?.phone?.takeIf { it.isNotBlank() } ?: "—"}",
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.78f),
                )
            }

            BankSectionHeading(text = "Trust boundary")
            SectionCard {
                Text(
                    text = "Amanat sees only SNSX Bank accounts registered in Nadi Admin for the same phone. " +
                        "Only this app can approve or reject the request. No web approval surface exists. " +
                        "This is identity linking only — no real money moves.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(6.dp))
                InfoRow("Signed-in phone", state.user?.phone?.takeIf { it.isNotBlank() } ?: "—")
                InfoRow("Pending requests", pending.size.toString())
            }

            BankSectionHeading(text = "Requests from Amanat Pay")
            SectionCard {
                if (pending.isEmpty()) {
                    Text(
                        text = "No pending Amanat connection requests for SNSX Bank.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    pending.forEach { request ->
                        AmanatRequestCard(
                            request = request,
                            stateLoading = state.loading,
                            onApprove = { viewModel.decideAmanatRequest(request.id, accept = true) },
                            onReject = {
                                viewModel.decideAmanatRequest(
                                    request.id,
                                    accept = false,
                                    reason = "Declined in SNSX Bank",
                                )
                            },
                        )
                    }
                }
            }

            if (decided.isNotEmpty()) {
                SectionCard {
                    Text(text = "Recent decisions", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(8.dp))
                    decided.take(10).forEach { request ->
                        Column(modifier = Modifier.padding(vertical = 6.dp)) {
                            StatusChip(
                                text = request.status.replaceFirstChar { it.uppercase() },
                                color = when {
                                    request.status.equals("accepted", ignoreCase = true) -> BankPositive
                                    request.status.equals("rejected", ignoreCase = true) -> BankNegative
                                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                                },
                            )
                            Spacer(Modifier.height(4.dp))
                            InfoRow("Account", request.accountRefMasked)
                            InfoRow("Amanat user", request.amanatName)
                            InfoRow(
                                "Decided",
                                formatTimestamp((request.decidedAt ?: request.createdAt).toString()),
                            )
                            request.reason?.takeIf { it.isNotBlank() }?.let {
                                InfoRow("Reason", it)
                            }
                            request.link?.let { link ->
                                InfoRow(
                                    "Link status",
                                    link.status.replaceFirstChar { it.uppercase() },
                                    if (link.status.equals("active", ignoreCase = true)) BankPositive else BankNegative,
                                )
                            }
                        }
                    }
                }
            }

            if (state.loading) LoadingRow("Refreshing Amanat requests…")
        }
    }
}

@Composable
private fun AmanatRequestCard(
    request: AmanatRequest,
    stateLoading: Boolean,
    onApprove: () -> Unit,
    onReject: () -> Unit,
) {
    Column(modifier = Modifier.padding(vertical = 8.dp)) {
        StatusChip(
            text = "Pending approval",
            color = MaterialTheme.colorScheme.tertiary,
        )
        Spacer(Modifier.height(6.dp))
        InfoRow("Amanat user", request.amanatName)
        InfoRow("Reference", request.requestRef)
        InfoRow("Amanat phone", request.amanatPhoneMasked)
        InfoRow("Bank account", request.accountRefMasked)
        InfoRow("Holder", request.holderName)
        request.note?.takeIf { it.isNotBlank() }?.let {
            InfoRow("Note", it)
        }
        InfoRow("Requested", formatTimestamp(request.createdAt.toString()))
        Spacer(Modifier.height(6.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PrimaryButton(
                text = "Approve",
                onClick = onApprove,
                enabled = !stateLoading,
                modifier = Modifier.weight(1f),
            )
            SecondaryButton(
                text = "Reject",
                onClick = onReject,
                enabled = !stateLoading,
                modifier = Modifier.weight(1f),
            )
        }
    }
}
