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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import earth.snsx.bank.data.AmanatRequest
import earth.snsx.bank.data.PaymentIntent
import earth.snsx.bank.ui.BankViewModel
import earth.snsx.bank.ui.components.BankHeroCard
import earth.snsx.bank.ui.components.BankScaffold
import earth.snsx.bank.ui.components.BankSectionHeading
import earth.snsx.bank.ui.components.DemoBanner
import earth.snsx.bank.ui.components.ErrorBanner
import earth.snsx.bank.ui.components.InfoBanner
import earth.snsx.bank.ui.components.InfoRow
import earth.snsx.bank.ui.components.LoadingRow
import earth.snsx.bank.ui.components.BankTextField
import earth.snsx.bank.ui.components.PrimaryButton
import earth.snsx.bank.ui.components.SectionCard
import earth.snsx.bank.ui.components.SecondaryButton
import earth.snsx.bank.ui.components.formatRupees
import earth.snsx.bank.ui.components.StatusChip
import earth.snsx.bank.ui.components.formatTimestamp
import earth.snsx.bank.ui.theme.BankNegative
import earth.snsx.bank.ui.theme.BankPositive

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BankAmanatRequestsScreen(
    viewModel: BankViewModel,
    navController: NavHostController,
) {
    val state by viewModel.state.collectAsState()
    var approving by remember { mutableStateOf<PaymentIntent?>(null) }
    var bankingPin by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        viewModel.refreshAmanatRequests()
        viewModel.refreshPaymentRequests()
    }

    val requests = state.amanatRequests.filter {
        it.provider.equals("SNSX_BANK", ignoreCase = true)
    }
    val pending = requests.filter { it.status.equals("pending", ignoreCase = true) }
    val decided = requests.filter { !it.status.equals("pending", ignoreCase = true) }
    val pendingPayments = state.paymentRequests.filter { isPendingIntent(it.state) }
    val settledPayments = state.paymentRequests.filter { !isPendingIntent(it.state) }

    BankScaffold(
        title = "Amanat approvals",
        subtitle = "Connections and payments — approved in SNSX Bank only",
        onBack = { navController.navigateUp() },
        actions = {
            TextButton(onClick = {
                viewModel.refreshAmanatRequests()
                viewModel.refreshPaymentRequests()
            }) { Text("Refresh") }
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
                subtitle = "For netbanking, enter your registered phone and sPIN on Amanat web, then approve ONLY here with your banking PIN.",
                badge = "NETBANKING · APP-ONLY APPROVAL",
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
                InfoRow("Pending connections", pending.size.toString())
                InfoRow("Pending payments", pendingPayments.size.toString())
                InfoRow(
                    "Banking PIN",
                    if (state.pinStatus?.bankingPinSet == true) "set" else "not set",
                    if (state.pinStatus?.bankingPinSet == true) BankPositive else BankNegative,
                )
                TextButton(onClick = { navController.navigate("pin-setup") }) {
                    Text("Set sPIN & banking PIN")
                }
            }

            BankSectionHeading(
                text = "Payment intents from Amanat",
                trailing = {
                    Text(
                        text = if (pendingPayments.isEmpty()) "ALL CAUGHT UP" else "ACTION NEEDED",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (pendingPayments.isEmpty()) BankPositive else MaterialTheme.colorScheme.tertiary,
                    )
                },
            )
            SectionCard {
                Text(
                    text = "The user signs in on Amanat web with the registered phone and sPIN only. " +
                        "Approval happens here with the banking PIN — never on the web.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(8.dp))
                if (pendingPayments.isEmpty()) {
                    Text(
                        text = "No pending Amanat payment intents.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    pendingPayments.forEach { intent ->
                        PaymentIntentCard(
                            intent = intent,
                            stateLoading = state.loading,
                            onApprove = {
                                bankingPin = ""
                                approving = intent
                            },
                            onReject = { viewModel.rejectPaymentRequest(intent.id, "Declined in SNSX Bank") },
                        )
                    }
                }
            }

            if (settledPayments.isNotEmpty()) {
                BankSectionHeading(text = "Recent payment decisions")
                SectionCard {
                    settledPayments.take(10).forEach { intent ->
                        Column(modifier = Modifier.padding(vertical = 6.dp)) {
                            StatusChip(
                                text = intent.state.replaceFirstChar { it.uppercase() },
                                color = when {
                                    intent.state.equals("APPROVED", true) ||
                                        intent.state.equals("PAID", true) -> BankPositive
                                    intent.state.equals("REJECTED", true) -> BankNegative
                                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                                },
                            )
                            Spacer(Modifier.height(4.dp))
                            InfoRow("Merchant", intent.merchantName)
                            InfoRow("Amount", formatRupees(intent.amountPaise))
                            InfoRow("Intent", intent.intentRef)
                        }
                    }
                }
            }

            BankSectionHeading(text = "Connection requests from Amanat Pay")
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

        approving?.let { intent ->
            ModalBottomSheet(
                onDismissRequest = {
                    approving = null
                    bankingPin = ""
                },
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 20.dp, vertical = 8.dp),
                ) {
                    Text(text = "Approve Amanat payment", style = MaterialTheme.typography.titleLarge)
                    Text(
                        text = "This approval is accepted only from this signed-in bank app. It cannot be approved on the web.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(12.dp))
                    InfoRow("Merchant", intent.merchantName)
                    InfoRow("Amount", formatRupees(intent.amountPaise))
                    InfoRow("Mode", intent.mode)
                    InfoRow("Provider", intent.provider)
                    InfoRow("Intent ref", intent.intentRef)
                    InfoRow("Signed-in phone", state.user?.phone?.takeIf { it.isNotBlank() } ?: "—")
                    Spacer(Modifier.height(16.dp))
                    BankTextField(
                        label = "Banking PIN",
                        value = bankingPin,
                        onValueChange = { bankingPin = it.filter { c -> c.isDigit() } },
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    )
                    Spacer(Modifier.height(12.dp))
                    PrimaryButton(
                        text = if (state.loading) "Approving…" else "Approve with banking PIN",
                        onClick = {
                            viewModel.approvePaymentRequest(intent.id, bankingPin)
                            bankingPin = ""
                            approving = null
                        },
                        enabled = bankingPin.length >= 4 && !state.loading,
                    )
                    Spacer(Modifier.height(8.dp))
                    SecondaryButton(
                        text = "Cancel",
                        onClick = {
                            approving = null
                            bankingPin = ""
                        },
                    )
                }
            }
        }
    }
}

private fun isPendingIntent(state: String): Boolean = state.uppercase() !in setOf(
    "APPROVED", "REJECTED", "EXPIRED", "PAID", "SETTLED", "COMPLETED", "FAILED", "CANCELLED",
)

@Composable
private fun PaymentIntentCard(
    intent: PaymentIntent,
    stateLoading: Boolean,
    onApprove: () -> Unit,
    onReject: () -> Unit,
) {
    Column(modifier = Modifier.padding(vertical = 10.dp)) {
        StatusChip(text = "Pending approval", color = MaterialTheme.colorScheme.tertiary)
        Spacer(Modifier.height(6.dp))
        InfoRow("Merchant", intent.merchantName)
        InfoRow("Amount", formatRupees(intent.amountPaise))
        InfoRow("Mode", intent.mode)
        InfoRow("Provider", intent.provider)
        InfoRow("Intent ref", intent.intentRef)
        InfoRow("Created", formatTimestamp(intent.createdAt))
        intent.expiresAt.takeIf { it.isNotBlank() }?.let { InfoRow("Expires", formatTimestamp(it)) }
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
