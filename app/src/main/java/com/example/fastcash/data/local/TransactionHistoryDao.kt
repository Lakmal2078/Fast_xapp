package com.example.fastcash.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Update
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.TransactionStatus
import com.example.fastcash.data.model.TransactionType
import kotlinx.coroutines.flow.Flow

@Dao
interface TransactionHistoryDao {

    @Query(
        """
        SELECT * FROM transaction_history
        WHERE userId = :userId
        ORDER BY createdAtMillis DESC, id DESC
        """
    )
    fun observeHistoryForUser(userId: String): Flow<List<TransactionHistoryEntity>>

    @Query(
        """
        SELECT * FROM transaction_history
        WHERE userId = :userId AND type = :type
        ORDER BY createdAtMillis DESC, id DESC
        """
    )
    fun observeByType(userId: String, type: TransactionType): Flow<List<TransactionHistoryEntity>>

    @Query(
        """
        SELECT * FROM transaction_history
        WHERE userId = :userId AND status = :status
        ORDER BY createdAtMillis DESC, id DESC
        """
    )
    fun observeByStatus(userId: String, status: TransactionStatus): Flow<List<TransactionHistoryEntity>>

    @Query(
        """
        SELECT * FROM transaction_history
        WHERE userId = :userId
          AND (:type IS NULL OR type = :type)
          AND (
            :query = ''
            OR reference LIKE '%' || :query || '%' COLLATE NOCASE
            OR playerId LIKE '%' || :query || '%' COLLATE NOCASE
            OR COALESCE(bank, '') LIKE '%' || :query || '%' COLLATE NOCASE
          )
        ORDER BY createdAtMillis DESC, id DESC
        """
    )
    fun observeFilteredHistory(
        userId: String,
        type: TransactionType?,
        query: String
    ): Flow<List<TransactionHistoryEntity>>

    @Query(
        """
        SELECT * FROM transaction_history
        WHERE userId = :userId
        ORDER BY createdAtMillis DESC, id DESC
        LIMIT :limit
        """
    )
    fun observeRecent(userId: String, limit: Int): Flow<List<TransactionHistoryEntity>>

    @Query("SELECT COUNT(*) FROM transaction_history WHERE userId = :userId")
    fun observeCount(userId: String): Flow<Int>

    @Query("SELECT * FROM transaction_history WHERE userId = :userId AND reference = :reference LIMIT 1")
    suspend fun getByReference(userId: String, reference: String): TransactionHistoryEntity?

    @Query("SELECT * FROM transaction_history WHERE reference = :reference LIMIT 1")
    suspend fun findAnyByReference(reference: String): TransactionHistoryEntity?

    @Query(
        """
        SELECT * FROM transaction_history
        WHERE userId = :userId AND createdAtMillis BETWEEN :fromMillis AND :toMillis
        ORDER BY createdAtMillis DESC, id DESC
        """
    )
    suspend fun getByDateRange(
        userId: String,
        fromMillis: Long,
        toMillis: Long
    ): List<TransactionHistoryEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insert(record: TransactionHistoryEntity): Long

    @Update
    suspend fun update(record: TransactionHistoryEntity)

    @Transaction
    suspend fun upsertByReference(record: TransactionHistoryEntity): TransactionHistoryEntity {
        val existing = findAnyByReference(record.reference)
        if (existing == null) {
            val insertedId = insert(record.copy(id = 0L))
            return record.copy(id = insertedId)
        }
        if (existing.userId != record.userId) return existing
        val updated = record.copy(id = existing.id)
        update(updated)
        return updated
    }

    @Query("SELECT * FROM transaction_history WHERE reference IN (:references)")
    suspend fun findByReferences(references: List<String>): List<TransactionHistoryEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertBatch(records: List<TransactionHistoryEntity>)

    @Update
    suspend fun updateBatch(records: List<TransactionHistoryEntity>)

    @Transaction
    suspend fun upsertAll(records: List<TransactionHistoryEntity>) {
        val valid = records.filter { it.reference.isNotBlank() && it.userId.isNotBlank() }
        // Keep the original sequential behavior for duplicate references in one input.
        if (valid.map { it.reference }.toSet().size != valid.size) {
            valid.forEach { upsertByReference(it) }
            return
        }
        // Bounded IN clauses remain below SQLite's legacy bind-variable limit.
        valid.chunked(400).forEach { chunk ->
            val existing = findByReferences(chunk.map { it.reference }).associateBy { it.reference }
            val inserts = mutableListOf<TransactionHistoryEntity>()
            val updates = mutableListOf<TransactionHistoryEntity>()
            chunk.forEach { record ->
                val old = existing[record.reference]
                if (old == null) {
                    inserts.add(record.copy(id = 0L))
                } else if (old.userId == record.userId) {
                    val next = record.copy(id = old.id)
                    // syncedAtMillis records the last material change, not each listener emission.
                    if (next.copy(syncedAtMillis = old.syncedAtMillis) != old) updates.add(next)
                }
            }
            if (inserts.isNotEmpty()) insertBatch(inserts)
            if (updates.isNotEmpty()) updateBatch(updates)
        }
    }

    @Query("DELETE FROM transaction_history WHERE userId = :userId AND reference = :reference")
    suspend fun deleteByReference(userId: String, reference: String)

    @Query("DELETE FROM transaction_history WHERE userId = :userId")
    suspend fun clearForUser(userId: String)
}
