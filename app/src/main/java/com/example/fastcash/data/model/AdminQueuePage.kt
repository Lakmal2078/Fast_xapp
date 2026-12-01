package com.example.fastcash.data.model

import com.google.firebase.Timestamp

/** Separate bounded server queue. Oldest active requests first, not a live snapshot. */
enum class AdminQueueKind { PENDING, PROCESSING, ALL }

data class AdminQueueCursor(
    val adminUid: String,
    val kind: AdminQueueKind,
    val createdAt: Timestamp,
    val documentId: String
)

data class AdminQueuePage(
    val kind: AdminQueueKind,
    val items: List<FirestoreTransaction>,
    val next: AdminQueueCursor?
)
