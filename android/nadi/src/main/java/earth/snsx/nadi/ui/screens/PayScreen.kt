package earth.snsx.nadi.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import com.google.zxing.BarcodeFormat
import com.journeyapps.barcodescanner.BarcodeEncoder
import earth.snsx.nadi.data.MerchantView
import earth.snsx.nadi.data.NadiProtocol
import earth.snsx.nadi.data.NadiUiState
import earth.snsx.nadi.ui.NadiViewModel
import earth.snsx.nadi.ui.components.NadiScaffold

@Composable
fun PayScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    val context = LocalContext.current
    var selectedId by remember { mutableStateOf<String?>(null) }
    var amount by remember { mutableStateOf("100") }
    var memo by remember { mutableStateOf("Nadi offline payment") }
    val merchants = state.merchants
    val merchant: MerchantView? = merchants.firstOrNull { it.id == selectedId } ?: merchants.firstOrNull()
    val rupees = amount.filter { it.isDigit() }.toLongOrNull() ?: 0
    val amountPaise = rupees * 100
    val available = state.wallet?.notes?.filter { it.id !in state.spentIds && it.expiresAt > System.currentTimeMillis() }
        ?.map { it.value } ?: emptyList()
    val change = remember(amountPaise, available) { NadiProtocol.selectExact(amountPaise, available) }
    val code = state.lastPay?.code
    val qr: Bitmap? = remember(code) {
        code?.let {
            try {
                BarcodeEncoder().encodeBitmap(it, BarcodeFormat.QR_CODE, 720, 720)
            } catch (e: Exception) {
                null
            }
        }
    }

    NadiScaffold(title = "Pay a shop") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(text = "Choose a merchant terminal", style = MaterialTheme.typography.titleMedium)
                    if (merchants.isEmpty()) {
                        Text(text = "No merchants available yet — refresh while online.", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            merchants.forEach { item ->
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .selectable(selected = merchant?.id == item.id) { selectedId = item.id },
                    colors = CardDefaults.cardColors(
                        containerColor = if (merchant?.id == item.id) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
                    ),
                ) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = merchant?.id == item.id, onClick = { selectedId = item.id })
                        Column {
                            Text(text = item.name, style = MaterialTheme.typography.titleMedium)
                            Text(
                                text = "${item.category ?: "Shop"} · ${item.city ?: "—"} · terminal ${item.terminalKeyId?.take(12) ?: "missing"}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                }
            }

            OutlinedButton(
                onClick = { navController.navigate("note-pay") },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Pay with notes / scan Amanat QR") }

            OutlinedTextField(
                value = amount,
                onValueChange = { amount = it.filter { c -> c.isDigit() } },
                label = { Text("Amount in rupees (₹10 steps)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = memo,
                onValueChange = { memo = it },
                label = { Text("Memo") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                text = when {
                    rupees <= 0 -> "Enter an amount"
                    rupees % 10 != 0L -> "Amount must be a multiple of ₹10"
                    change == null -> "No exact change from ${available.size} available note(s)"
                    else -> "Exact change: ${change.size} note(s) · ${change.joinToString(" + ") { "₹${it / 100}" }}"
                },
                style = MaterialTheme.typography.bodySmall,
                color = if (change == null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Button(
                onClick = {
                    merchant?.let { viewModel.generateCode(it, amountPaise, memo) }
                },
                modifier = Modifier.fillMaxWidth(),
                enabled = merchant?.terminalKeyId != null && amountPaise > 0 && rupees % 10 == 0L && change != null && !state.busy,
            ) {
                Text(if (state.busy) "Signing notes…" else "Generate signed QR intent")
            }

            qr?.let { bitmap ->
                Card(
                    modifier = Modifier.size(280.dp).align(Alignment.CenterHorizontally),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Image(bitmap = bitmap.asImageBitmap(), contentDescription = "Nadi payment QR code", modifier = Modifier.size(280.dp))
                }
            }
            code?.let { intent ->
                Text(text = intent, style = MaterialTheme.typography.bodySmall)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            val clip = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                            clip.setPrimaryClip(ClipData.newPlainText("Nadi intent", intent))
                        },
                        modifier = Modifier.weight(1f),
                    ) { Text("Copy intent") }
                    OutlinedButton(
                        onClick = {
                            val send = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, intent)
                            }
                            context.startActivity(Intent.createChooser(send, "Share Nadi payment"))
                        },
                        modifier = Modifier.weight(1f),
                    ) { Text("Share") }
                }
            }
            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
