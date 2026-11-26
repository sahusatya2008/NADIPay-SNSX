package earth.snsx.nadi.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import earth.snsx.nadi.data.NadiJson
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiGlassCard
import earth.snsx.nadi.ui.components.NadiHeroCard
import earth.snsx.nadi.ui.components.NadiPremiumButton
import earth.snsx.nadi.ui.components.NadiScaffold
import earth.snsx.nadi.ui.components.NadiSectionHeading
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Amanat QR / note-code checkout. QR scanning uses the ZXing dependency that
 * the Nadi app already ships with; pasted/deep-linked AMANATPAY1 text follows
 * the same parser.
 */
@Composable
fun NotePayScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    val qrPayment = state.qrPayment
    var amount by remember(qrPayment) {
        mutableStateOf(qrPayment?.amountPaise?.takeIf { it > 0 }?.let { (it / 100).toString() } ?: "")
    }
    var qrText by remember { mutableStateOf("") }
    var intentRef by remember(qrPayment) { mutableStateOf(qrPayment?.intentRef.orEmpty()) }
    var noteCode by remember { mutableStateOf("") }
    var codeError by remember { mutableStateOf<String?>(null) }
    var selectedIds by remember { mutableStateOf<Set<String>>(emptySet()) }

    val scanLauncher = rememberLauncherForActivityResult(ScanContract()) { result ->
        val contents = result?.contents
        if (!contents.isNullOrBlank()) {
            qrText = contents
            viewModel.prepareQrPayment(contents)
        }
    }

    val amountPaise = amount.filter { it.isDigit() }.toLongOrNull()?.times(100) ?: 0L
    val notes = state.wallet?.notes.orEmpty().filter { it.id !in state.spentIds }
    val selectedTotal = notes.filter { it.id in selectedIds }.sumOf { it.value }
    val changePaise = selectedTotal - amountPaise
    val pendingEvents = state.paymentOutbox.filter { it.pending }

    NadiScaffold(title = "Pay with signed notes") {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            NadiHeroCard(
                title = qrPayment?.merchant ?: "Amanat checkout",
                subtitle = if (qrPayment != null) {
                    "Merchant ${qrPayment.slug} · amount pre-filled from the scanned QR"
                } else {
                    "Scan an Amanat Pay QR, or enter note codes to pay any shop."
                },
                badge = "NOTES ONLY · OFFLINE READY",
            ) {
                Text(
                    text = "Signed-in user ${state.user?.name ?: "—"} · ${if (state.online) "online" else "offline"}",
                    style = MaterialTheme.typography.bodySmall,
                    color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.78f),
                )
            }

            NadiSectionHeading(text = "Amanat Pay QR")
            NadiGlassCard {
                qrPayment?.let { payload ->
                    Text(text = "Merchant ${payload.merchant}", style = MaterialTheme.typography.bodyMedium)
                    Text(text = "Slug ${payload.slug} · mode ${payload.mode}", style = MaterialTheme.typography.bodySmall)
                    Text(
                        text = "Amount due ₹${"%,d".format(payload.amountPaise / 100)}",
                        style = MaterialTheme.typography.titleMedium,
                    )
                } ?: Text(
                    text = "Scan a QR code or paste an AMANATPAY1 payload. Only the merchant and amount are pre-filled — payment always needs your notes.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = qrText,
                    onValueChange = { qrText = it },
                    label = { Text("Scanned text / AMANATPAY1 payload") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 2,
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { scanLauncher.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Scan an Amanat Pay QR")) },
                        modifier = Modifier.weight(1f),
                        enabled = !state.busy,
                    ) { Text("Scan QR") }
                    OutlinedButton(
                        onClick = {
                            if (qrText.isNotBlank()) viewModel.prepareQrPayment(qrText)
                        },
                        modifier = Modifier.weight(1f),
                        enabled = qrText.isNotBlank() && !state.busy,
                    ) { Text("Read payload") }
                }
                if (qrPayment != null) {
                    OutlinedButton(
                        onClick = {
                            viewModel.clearQrPayment()
                            qrText = ""
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Clear scanned payment") }
                }
            }

            NadiSectionHeading(text = "Amount due")
            OutlinedTextField(
                value = amount,
                onValueChange = { amount = it.filter { c -> c.isDigit() } },
                label = { Text("Amount in rupees") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = intentRef,
                onValueChange = { intentRef = it },
                label = { Text("Amanat intent ref (optional)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            NadiSectionHeading(text = "Select note codes", trailing = {
                Text(
                    text = "${selectedIds.size} of ${notes.size} selected",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            })
            NadiGlassCard {
                if (notes.isEmpty()) {
                    Text(
                        text = "No available signed notes. Load notes from your linked bank account first.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                notes.forEach { note ->
                    val selected = note.id in selectedIds
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .selectable(selected = selected) {
                                selectedIds = if (selected) selectedIds - note.id else selectedIds + note.id
                            },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = selected,
                            onCheckedChange = null,
                        )
                        Column(Modifier.weight(1f)) {
                            Text(text = "₹${"%,d".format(note.value / 100)}", style = MaterialTheme.typography.bodyLarge)
                            Text(
                                text = "Code ${note.id} · serial ${note.serial}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = noteCode,
                    onValueChange = {
                        noteCode = it.trim()
                        codeError = null
                    },
                    label = { Text("Note ID / code") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedButton(
                    onClick = {
                        val match = notes.firstOrNull { it.id.equals(noteCode.trim(), ignoreCase = true) }
                        if (match == null) {
                            codeError = "No available note with that code in this wallet"
                        } else {
                            selectedIds = selectedIds + match.id
                            noteCode = ""
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = noteCode.isNotBlank() && !state.busy,
                ) { Text("Add note code") }
                codeError?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
            }

            NadiGlassCard {
                Text(text = "Amount due ₹${"%,d".format(amountPaise / 100)}", style = MaterialTheme.typography.bodyMedium)
                Text(text = "Selected ₹${"%,d".format(selectedTotal / 100)} (${selectedIds.size} note(s))", style = MaterialTheme.typography.bodyMedium)
                Text(
                    text = when {
                        amountPaise <= 0L -> "Enter an amount to continue"
                        changePaise < 0L -> "Short by ₹${"%,d".format(-changePaise / 100)} — add more notes"
                        changePaise == 0L -> "Exact amount selected"
                        else -> "Change due ₹${"%,d".format(changePaise / 100)} — the server will return change note IDs"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = if (changePaise < 0L && amountPaise > 0L) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                )
            }

            NadiPremiumButton(
                text = when {
                    state.busy -> "Submitting payment…"
                    !state.online -> "Queue payment for offline sync"
                    else -> "Pay ₹${"%,d".format(amountPaise / 100)} with notes"
                },
                onClick = {
                    viewModel.payWithNotes(amountPaise, selectedIds.toList(), intentRef)
                    selectedIds = emptySet()
                },
                enabled = amountPaise > 0L && selectedIds.isNotEmpty() && changePaise >= 0L && !state.busy,
            )

            NadiSectionHeading(text = "Payment status", trailing = {
                Text(
                    text = if (pendingEvents.isEmpty()) "ALL SETTLED" else "${pendingEvents.size} PENDING",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (pendingEvents.isEmpty()) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.tertiary,
                )
            })
            NadiGlassCard {
                state.lastNotePay?.let { result ->
                    Text(text = "Server state ${result.state}", style = MaterialTheme.typography.titleMedium)
                    Text(text = "Paid ₹${"%,d".format(result.paidPaise / 100)}", style = MaterialTheme.typography.bodyMedium)
                    result.receiptRef?.let { Text(text = "Receipt ref $it", style = MaterialTheme.typography.bodySmall) }
                    if (result.changeNoteIds.isNotEmpty()) {
                        Text(
                            text = "Change note codes ${result.changeNoteIds.joinToString(", ")}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
                if (state.paymentOutbox.isEmpty()) {
                    Text(
                        text = "No note payments recorded yet.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                state.paymentOutbox.takeLast(5).reversed().forEach { event ->
                    Column(Modifier.padding(vertical = 6.dp)) {
                        Text(
                            text = "${event.status.uppercase(Locale.getDefault())} · receipt ref ${event.clientRef}",
                            style = MaterialTheme.typography.bodyMedium,
                            color = when {
                                event.synced -> MaterialTheme.colorScheme.primary
                                event.failed -> MaterialTheme.colorScheme.error
                                else -> MaterialTheme.colorScheme.tertiary
                            },
                        )
                        Text(
                            text = "₹${"%,d".format((NadiJson.long(event.payload, "amountPaise") ?: 0L) / 100)} · " +
                                SimpleDateFormat("dd MMM, HH:mm", Locale.getDefault()).format(Date(event.createdAt)),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        event.receiptRef?.let { Text(text = "Receipt $it", style = MaterialTheme.typography.bodySmall) }
                        event.error?.let {
                            Text(text = it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
                if (!state.online) {
                    Text(
                        text = "You are offline. A queued payment keeps its pending ref and settles automatically when the connection returns — no payment event is lost on restart.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.tertiary,
                    )
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { viewModel.sync() },
                    modifier = Modifier.weight(1f),
                    enabled = state.online && !state.busy,
                ) { Text("Sync now") }
                OutlinedButton(
                    onClick = { navController.navigate("home") },
                    modifier = Modifier.weight(1f),
                ) { Text("Back home") }
            }
        }
    }
}
