package com.example.fastcash.data.repository

import com.example.fastcash.data.model.FirestoreTransaction
import com.google.firebase.Timestamp

/** Complete-snapshot mapping without a second long-lived cache of raw documents. */
internal fun <D> mapOwnedTransactionSnapshot(
    uid: String,
    currentUid: () -> String?,
    documents: Iterable<D>,
    documentId: (D) -> String,
    decode: (D) -> FirestoreTransaction
): List<FirestoreTransaction> {
    check(uid.isNotBlank() && currentUid() == uid) { "Session changed" }
    val rows = documents.map { doc ->
        check(currentUid() == uid) { "Session changed" }
        val id = documentId(doc)
        val item = decode(doc)
        check(id.isNotBlank() && item.id == id && item.userId == uid) {
            "Transaction ownership mismatch"
        }
        item
    }.sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
    check(currentUid() == uid) { "Session changed" }
    return rows
}
