package com.example.fastcash.data.model

import com.google.firebase.Timestamp

data class TransactionHistoryCursor(
    val ownerUid: String,
    val createdAt: Timestamp,
    val documentId: String
)

data class TransactionHistoryPage(
    val items: List<FirestoreTransaction>,
    val next: TransactionHistoryCursor?
)
