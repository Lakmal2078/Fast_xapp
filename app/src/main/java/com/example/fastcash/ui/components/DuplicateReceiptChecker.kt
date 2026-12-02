package com.example.fastcash.ui.components

import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.model.TransactionStatus
import java.security.MessageDigest

data class DuplicateReceiptMatch(
    val existingReference: String,
    val matchReason: String
)

object DuplicateReceiptChecker {

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun findDuplicate(
        slipSha256: String?,
        receiptReference: String?,
        existingTransactions: List<FirestoreTransaction>,
        language: String
    ): DuplicateReceiptMatch? {
        val isSi = language == "si"
        val normalizedSha = slipSha256?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
        val normalizedRef = receiptReference?.trim()?.takeIf { it.length >= 4 }

        for (tx in existingTransactions) {
            if (tx.parsedStatus == TransactionStatus.REJECTED) continue

            if (normalizedSha != null && tx.receiptSha256?.trim()?.lowercase() == normalizedSha) {
                val msg = if (isSi) {
                    "අවවාදයයි: මෙම බැංකු රිසිට්පත මීට පෙර (${tx.reference}) ගනුදෙනුව සඳහා භාවිතා කර ඇත!"
                } else {
                    "Warning: This exact slip image was already uploaded for ${tx.reference}!"
                }
                return DuplicateReceiptMatch(tx.reference, msg)
            }

            if (normalizedRef != null &&
                !tx.receiptKey.isNullOrBlank() &&
                tx.receiptKey.trim().equals(normalizedRef, ignoreCase = true)
            ) {
                val msg = if (isSi) {
                    "අවවාදයයි: මෙම යොමු අංකය ($normalizedRef) මීට පෙර (${tx.reference}) ගනුදෙනුවේ භාවිතා කර ඇත!"
                } else {
                    "Warning: Receipt reference $normalizedRef was already used in ${tx.reference}!"
                }
                return DuplicateReceiptMatch(tx.reference, msg)
            }
        }
        return null
    }
}
