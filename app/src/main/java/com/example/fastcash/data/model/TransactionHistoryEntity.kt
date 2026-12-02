package com.example.fastcash.data.model

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * Local Room entity storing non-sensitive transaction history snapshots scoped per user.
 * Never stores plaintext withdrawal security codes or raw slip image payloads.
 */
@Entity(
    tableName = "transaction_history",
    indices = [
        Index(value = ["reference"], unique = true),
        Index(value = ["userId", "createdAtMillis"]),
        Index(value = ["status"]),
        Index(value = ["type"])
    ]
)
data class TransactionHistoryEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0L,

    @ColumnInfo(name = "userId")
    val userId: String,

    @ColumnInfo(name = "reference")
    val reference: String,

    @ColumnInfo(name = "type")
    val type: TransactionType,

    @ColumnInfo(name = "status")
    val status: TransactionStatus = TransactionStatus.PENDING,

    @ColumnInfo(name = "amount")
    val amount: Long,

    @ColumnInfo(name = "playerId")
    val playerId: String,

    @ColumnInfo(name = "paymentMethod")
    val paymentMethod: String = "Bank transfer",

    @ColumnInfo(name = "agentAccountLabel")
    val agentAccountLabel: String? = null,

    @ColumnInfo(name = "agentAccountNumber")
    val agentAccountNumber: String? = null,

    @ColumnInfo(name = "bank")
    val bank: String? = null,

    @ColumnInfo(name = "accountNumber")
    val accountNumber: String? = null,

    @ColumnInfo(name = "accountName")
    val accountName: String? = null,

    @ColumnInfo(name = "receiptRef")
    val receiptRef: String? = null,

    @ColumnInfo(name = "agentNote")
    val agentNote: String? = null,

    @ColumnInfo(name = "rejectionReason")
    val rejectionReason: String? = null,

    @ColumnInfo(name = "createdAtMillis")
    val createdAtMillis: Long,

    @ColumnInfo(name = "updatedAtMillis")
    val updatedAtMillis: Long,

    @ColumnInfo(name = "syncedAtMillis")
    val syncedAtMillis: Long = System.currentTimeMillis()
)

fun FirestoreTransaction.toHistoryEntity(
    ownerUid: String = userId,
    syncedAtMillis: Long = System.currentTimeMillis()
): TransactionHistoryEntity {
    val createdMillis = (createdAt ?: updatedAt)?.toDate()?.time ?: syncedAtMillis
    val updatedMillis = (updatedAt ?: createdAt)?.toDate()?.time ?: createdMillis
    return TransactionHistoryEntity(
        id = 0L,
        userId = userId.ifBlank { ownerUid },
        reference = reference,
        type = parsedType,
        status = parsedStatus,
        amount = amount,
        playerId = playerId,
        paymentMethod = paymentMethod,
        agentAccountLabel = agentAccountLabel,
        agentAccountNumber = agentAccountNumber,
        bank = bank,
        accountNumber = accountNumber,
        accountName = accountName,
        receiptRef = receiptKey,
        agentNote = agentNote,
        rejectionReason = rejectionReason,
        createdAtMillis = createdMillis,
        updatedAtMillis = updatedMillis,
        syncedAtMillis = syncedAtMillis
    )
}
