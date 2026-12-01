package com.example.fastcash.data.model

/** Client review is not a trusted settlement service. Mirrors protected completion rules. */
internal object AdminReviewPolicy {
    fun requiresTrustedCompletion(tx: FirestoreTransaction): Boolean =
        tx.encryptedWithdrawal || tx.receiptStoragePath != null

    fun allows(tx: FirestoreTransaction, target: TransactionStatus): Boolean {
        if (tx.status !in setOf("PENDING", "PROCESSING")) return false
        return when (target) {
            TransactionStatus.PENDING -> false
            TransactionStatus.PROCESSING -> tx.status == "PENDING"
            TransactionStatus.COMPLETED -> !requiresTrustedCompletion(tx)
            TransactionStatus.REJECTED -> true
        }
    }
}
