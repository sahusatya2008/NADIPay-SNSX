package earth.snsx.nadi.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
fun NotesScreen(viewModel: NadiViewModel, navController: NavHostController, state: NadiUiState) {
    val notes = state.wallet?.notes.orEmpty()

    NadiScaffold(title = "My signed notes") {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(text = "Notes owned by ${state.user?.name ?: "this user"}", style = MaterialTheme.typography.titleMedium)
                    Text(text = "${notes.size} note(s) · float ₹${"%,d".format((state.wallet?.floatPaise ?: 0) / 100)}")
                    Text(
                        text = "These are the real note certificates returned by the server for this signed-in user. A fresh account starts with no notes.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            if (notes.isEmpty()) {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(text = "No signed notes yet", style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "Link a same-mobile SNSX Bank account, complete consent/KYC, then load notes to create your first certificate.",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        OutlinedButton(onClick = { navController.navigate("link") }, modifier = Modifier.fillMaxWidth()) {
                            Text("Open bank link")
                        }
                        OutlinedButton(onClick = { navController.navigate("load") }, modifier = Modifier.fillMaxWidth()) {
                            Text("Load signed notes")
                        }
                    }
                }
            } else {
                notes.forEach { note ->
                    val spent = note.id in state.spentIds
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(
                            containerColor = if (spent) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface,
                        ),
                    ) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(modifier = Modifier.fillMaxWidth()) {
                                Text(
                                    text = "₹${"%,d".format(note.value / 100)}",
                                    style = MaterialTheme.typography.titleMedium,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    text = if (spent) "Spent locally" else "Available",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (spent) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                                )
                            }
                            Text(text = "Serial ${note.serial} · profile ${note.profile}", style = MaterialTheme.typography.bodySmall)
                            Text(
                                text = "Expires ${SimpleDateFormat("dd MMM, HH:mm", Locale.getDefault()).format(Date(note.expiresAt))}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            Text(
                                text = "Certificate ${note.cert["id"] ?: note.id}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { viewModel.refresh() }, modifier = Modifier.weight(1f), enabled = !state.busy) {
                    Text("Refresh")
                }
                OutlinedButton(onClick = { navController.navigate("home") }, modifier = Modifier.weight(1f)) {
                    Text("Back home")
                }
            }
            state.error?.let { Text(text = it, color = MaterialTheme.colorScheme.error) }
        }
    }
}
