package com.example.fastcash.ui.components

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.ui.theme.*

object TransactionHistoryFilter {
    fun filter(
        transactions: List<FirestoreTransaction>,
        typeFilter: String?,
        statusFilter: String?,
        query: String
    ): List<FirestoreTransaction> {
        val trimmedQuery = query.trim().lowercase()
        return transactions.filter { tx ->
            val matchesType = typeFilter == null || tx.type.equals(typeFilter, ignoreCase = true)
            val matchesStatus = statusFilter == null || tx.status.equals(statusFilter, ignoreCase = true)
            val matchesQuery = trimmedQuery.isEmpty() ||
                tx.reference.lowercase().contains(trimmedQuery) ||
                tx.playerId.lowercase().contains(trimmedQuery) ||
                tx.amount.toString().contains(trimmedQuery) ||
                (tx.receiptKey?.lowercase()?.contains(trimmedQuery) == true)
            matchesType && matchesStatus && matchesQuery
        }
    }
}

@Composable
fun LiveHistoryFilterBar(
    language: String,
    selectedType: String?,
    selectedStatus: String?,
    searchQuery: String,
    onSelectType: (String?) -> Unit,
    onSelectStatus: (String?) -> Unit,
    onQueryChange: (String) -> Unit
) {
    val isSi = language == "si"
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        OutlinedTextField(
            value = searchQuery,
            onValueChange = onQueryChange,
            placeholder = {
                Text(
                    if (isSi) "Reference, Player ID හෝ මුදල සොයන්න..." else "Search reference, Player ID or amount...",
                    color = TextMuted
                )
            },
            leadingIcon = {
                Icon(Icons.Default.Search, contentDescription = null, tint = NeonCyan)
            },
            trailingIcon = {
                if (searchQuery.isNotEmpty()) {
                    IconButton(onClick = { onQueryChange("") }) {
                        Icon(Icons.Default.Close, contentDescription = "Clear", tint = TextMuted)
                    }
                }
            },
            singleLine = true,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("history_search_input"),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = NeonCyan,
                unfocusedBorderColor = Color(0x33FFFFFF),
                focusedTextColor = TextPrimary,
                unfocusedTextColor = TextPrimary
            )
        )

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            FilterChip(
                selected = selectedType == null && selectedStatus == null,
                onClick = {
                    onSelectType(null)
                    onSelectStatus(null)
                },
                label = { Text(if (isSi) "සියල්ල" else "All") }
            )
            FilterChip(
                selected = selectedType == "DEPOSIT",
                onClick = { onSelectType(if (selectedType == "DEPOSIT") null else "DEPOSIT") },
                label = { Text("Deposit") }
            )
            FilterChip(
                selected = selectedType == "WITHDRAWAL",
                onClick = { onSelectType(if (selectedType == "WITHDRAWAL") null else "WITHDRAWAL") },
                label = { Text("Withdraw") }
            )
            FilterChip(
                selected = selectedStatus == "COMPLETED",
                onClick = { onSelectStatus(if (selectedStatus == "COMPLETED") null else "COMPLETED") },
                label = { Text(if (isSi) "සම්පූර්ණ" else "Completed") }
            )
            FilterChip(
                selected = selectedStatus == "PENDING",
                onClick = { onSelectStatus(if (selectedStatus == "PENDING") null else "PENDING") },
                label = { Text(if (isSi) "පොරොත්තු" else "Pending") }
            )
            FilterChip(
                selected = selectedStatus == "REJECTED",
                onClick = { onSelectStatus(if (selectedStatus == "REJECTED") null else "REJECTED") },
                label = { Text(if (isSi) "ප්‍රතික්ෂේප" else "Rejected") }
            )
        }
    }
}
