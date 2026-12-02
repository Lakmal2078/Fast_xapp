package com.example.fastcash.data.repository

import com.example.fastcash.data.local.TransactionHistoryDao
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.TransactionStatus
import com.example.fastcash.data.model.TransactionType
import com.example.fastcash.data.model.toHistoryEntity
import kotlinx.coroutines.flow.Flow

/**
 * Repository wrapping [TransactionHistoryDao] to isolate local Room storage
 * from ViewModels and UI composables.
 */
class TransactionHistoryRepository(
    private val dao: TransactionHistoryDao
) {
    fun observeHistory(userId: String): Flow<List<TransactionHistoryEntity>> =
        dao.observeHistoryForUser(userId)

    fun observeByType(userId: String, type: TransactionType): Flow<List<TransactionHistoryEntity>> =
        dao.observeByType(userId, type)

    fun observeByStatus(userId: String, status: TransactionStatus): Flow<List<TransactionHistoryEntity>> =
        dao.observeByStatus(userId, status)

    fun observeFilteredHistory(
        userId: String,
        type: TransactionType?,
        query: String
    ): Flow<List<TransactionHistoryEntity>> =
        dao.observeFilteredHistory(userId, type, query.trim())

    fun observeRecent(userId: String, limit: Int): Flow<List<TransactionHistoryEntity>> =
        dao.observeRecent(userId, limit)

    fun observeCount(userId: String): Flow<Int> =
        dao.observeCount(userId)

    suspend fun getByReference(userId: String, reference: String): TransactionHistoryEntity? =
        dao.getByReference(userId, reference.trim())

    suspend fun getByDateRange(
        userId: String,
        fromMillis: Long,
        toMillis: Long
    ): List<TransactionHistoryEntity> =
        dao.getByDateRange(userId, fromMillis, toMillis)

    suspend fun saveRecord(record: TransactionHistoryEntity): TransactionHistoryEntity =
        dao.upsertByReference(record)

    suspend fun cacheFirestoreTransactions(
        userId: String,
        transactions: List<FirestoreTransaction>
    ) {
        if (userId.isBlank() || transactions.isEmpty()) return
        val records = transactions
            .filter { it.reference.isNotBlank() && (it.userId.isBlank() || it.userId == userId) }
            .map { it.toHistoryEntity(ownerUid = userId) }
        if (records.isNotEmpty()) {
            dao.upsertAll(records)
        }
    }

    suspend fun deleteByReference(userId: String, reference: String) {
        dao.deleteByReference(userId, reference)
    }

    suspend fun clearForUser(userId: String) {
        dao.clearForUser(userId)
    }
}
