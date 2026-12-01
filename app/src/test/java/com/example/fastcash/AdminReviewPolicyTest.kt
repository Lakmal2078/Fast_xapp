package com.example.fastcash

import com.example.fastcash.data.model.AdminReviewPolicy
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.model.TransactionStatus
import org.junit.Assert.*
import org.junit.Test

class AdminReviewPolicyTest {
    @Test fun protectedRequestsCannotBeCompletedByClient() {
        val receipt = FirestoreTransaction(receiptStoragePath = "receipts/TEST_USER/TEST_TX/slip.jpg")
        val encrypted = FirestoreTransaction(type = "WITHDRAWAL", encryptedWithdrawal = true)
        for (tx in listOf(receipt, encrypted)) {
            assertTrue(AdminReviewPolicy.requiresTrustedCompletion(tx))
            assertFalse(AdminReviewPolicy.allows(tx, TransactionStatus.COMPLETED))
            assertTrue(AdminReviewPolicy.allows(tx, TransactionStatus.PROCESSING))
            assertTrue(AdminReviewPolicy.allows(tx, TransactionStatus.REJECTED))
        }
    }

    @Test fun legacyActiveRequestsRetainReviewButTerminalAndUnknownStatusesAreBlocked() {
        val pending = FirestoreTransaction()
        assertTrue(AdminReviewPolicy.allows(pending, TransactionStatus.COMPLETED))
        assertFalse(AdminReviewPolicy.allows(pending, TransactionStatus.PENDING))
        val processing = pending.copy(status = "PROCESSING")
        assertTrue(AdminReviewPolicy.allows(processing, TransactionStatus.COMPLETED))
        assertFalse(AdminReviewPolicy.allows(processing, TransactionStatus.PROCESSING))
        for (status in listOf("COMPLETED", "REJECTED", "UNKNOWN")) {
            assertTrue(TransactionStatus.entries.none { AdminReviewPolicy.allows(pending.copy(status = status), it) })
        }
    }
}
