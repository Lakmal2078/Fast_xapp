package com.example.fastcash.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.TransactionType
import com.example.fastcash.ui.theme.DarkCard
import com.example.fastcash.ui.theme.DarkSurface
import com.example.fastcash.ui.theme.NeonCyan
import com.example.fastcash.ui.theme.NeonPink
import com.example.fastcash.ui.theme.StatusGreen
import com.example.fastcash.ui.theme.TextMuted
import com.example.fastcash.ui.theme.TextPrimary
import com.example.fastcash.ui.theme.TextSecondary
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun LocalHistoryFilterHeader(
    language: String,
    selectedType: TransactionType?,
    searchQuery: String,
    recordCount: Int,
    onSelectType: (TransactionType?) -> Unit,
    onQueryChange: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = if (language == "si") "දේශීය ගනුදෙනු ඉතිහාසය (OFFLINE ARCHIVE)" else "SAVED LOCAL HISTORY // ROOM CACHE",
                style = MaterialTheme.typography.labelSmall,
                color = NeonCyan
            )
            Text(
                text = "$recordCount",
                style = MaterialTheme.typography.labelSmall,
                color = TextMuted
            )
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            val filters: List<Pair<TransactionType?, String>> = listOf(
                null to (if (language == "si") "සියල්ල" else "All"),
                TransactionType.DEPOSIT to (if (language == "si") "තැන්පතු" else "Deposits"),
                TransactionType.WITHDRAWAL to (if (language == "si") "ආපසු ගැනීම්" else "Withdrawals")
            )
            filters.forEach { (type, label) ->
                val selected = selectedType == type
                FilterChip(
                    selected = selected,
                    onClick = { onSelectType(type) },
                    label = {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.labelSmall,
                            fontSize = 11.sp
                        )
                    },
                    colors = FilterChipDefaults.filterChipColors(
                        containerColor = DarkSurface,
                        selectedContainerColor = NeonCyan.copy(alpha = 0.2f),
                        labelColor = TextSecondary,
                        selectedLabelColor = NeonCyan
                    ),
                    border = BorderStroke(
                        1.dp,
                        if (selected) NeonCyan else Color(0x33FFFFFF)
                    ),
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .testTag("local_history_filter_${type?.name?.lowercase() ?: "all"}")
                )
            }
        }

        OutlinedTextField(
            value = searchQuery,
            onValueChange = onQueryChange,
            placeholder = {
                Text(
                    text = if (language == "si") "යොමු අංකය, Player ID හෝ බැංකුව අනුව සොයන්න" else "Filter by reference, Player ID, or bank",
                    color = TextMuted,
                    fontSize = 12.sp
                )
            },
            leadingIcon = {
                Icon(
                    imageVector = Icons.Default.Search,
                    contentDescription = "Filter local history",
                    tint = NeonCyan
                )
            },
            singleLine = true,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("local_history_search_input"),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = NeonCyan,
                unfocusedBorderColor = Color(0x33FFFFFF),
                focusedTextColor = TextPrimary,
                unfocusedTextColor = TextPrimary
            )
        )
    }
}

@Composable
fun LocalHistoryItemCard(
    record: TransactionHistoryEntity,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val dateLabel = remember(record.createdAtMillis) {
        SimpleDateFormat("MMM dd · HH:mm", Locale.getDefault()).format(Date(record.createdAtMillis))
    }
    Card(
        modifier = modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .border(1.dp, Color(0x22FFFFFF), RoundedCornerShape(6.dp))
            .testTag("local_history_item_${record.reference}"),
        colors = CardDefaults.cardColors(containerColor = DarkCard)
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = record.reference,
                    style = MaterialTheme.typography.labelLarge,
                    fontFamily = FontFamily.Monospace,
                    color = TextPrimary
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "${record.type.name} · Player: ${record.playerId} · $dateLabel",
                    style = MaterialTheme.typography.bodyMedium,
                    color = TextMuted,
                    fontSize = 12.sp
                )
                val detailLine = when {
                    !record.bank.isNullOrBlank() -> "${record.bank} (${record.accountNumber.orEmpty()})"
                    !record.agentAccountLabel.isNullOrBlank() -> record.agentAccountLabel
                    else -> record.paymentMethod
                }
                if (!detailLine.isNullOrBlank()) {
                    Text(
                        text = detailLine,
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (record.type == TransactionType.WITHDRAWAL) NeonPink else TextSecondary,
                        fontSize = 11.sp
                    )
                }
                if (!record.agentNote.isNullOrBlank()) {
                    Text(
                        text = record.agentNote,
                        style = MaterialTheme.typography.bodyMedium,
                        color = StatusGreen,
                        fontSize = 11.sp
                    )
                }
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    text = "LKR %,d".format(record.amount),
                    style = MaterialTheme.typography.labelLarge,
                    color = NeonCyan
                )
                Spacer(modifier = Modifier.height(4.dp))
                StatusPill(status = record.status)
            }
        }
    }
}
