package com.example.fastcash

import com.example.fastcash.data.local.TransactionHistoryDao
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.TransactionStatus
import com.example.fastcash.data.model.TransactionType
import com.example.fastcash.data.model.toHistoryEntity
import com.example.fastcash.data.repository.TransactionHistoryRepository
import com.google.firebase.Timestamp
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Date

class TransactionHistoryMappingTest {

    @Test
    fun firestoreMapperPreservesMetadataAndExcludesSecrets() {
        val created = Timestamp(Date(1_700_000_000_000L))
        val updated = Timestamp(Date(1_700_000_060_000L))
        val remote = FirestoreTransaction(
            id = "doc-1",
            userId = "uid-alice",
            reference = "TXN-1234",
            type = "WITHDRAWAL",
            status = "COMPLETED",
            amount = 25_000L,
            playerId = "1071114543",
            paymentMethod = "Bank payout",
            securityCode = "SECRET_CODE",
            slipImageBase64 = "BASE64_SLIP",
            bank = "Sampath Bank",
            accountNumber = "105456146706",
            accountName = "Test Holder",
            agentNote = "Credited",
            createdAt = created,
            updatedAt = updated
        )

        val entity = remote.toHistoryEntity(syncedAtMillis = 1_700_000_100_000L)
        assertEquals("uid-alice", entity.userId)
        assertEquals("TXN-1234", entity.reference)
        assertEquals(TransactionType.WITHDRAWAL, entity.type)
        assertEquals(TransactionStatus.COMPLETED, entity.status)
        assertEquals(25_000L, entity.amount)
        assertEquals("Sampath Bank", entity.bank)
        assertEquals("Test Holder", entity.accountName)
        assertEquals(1_700_000_000_000L, entity.createdAtMillis)
        assertEquals(1_700_000_060_000L, entity.updatedAtMillis)
        assertTrue(TransactionHistoryEntity::class.java.declaredFields.none {
            it.name == "securityCode" || it.name == "slipImageBase64"
        })
    }

    @Test
    fun repositoryQueriesAndUpdatesHistoryRecordsByUserAndReference() = runBlocking {
        val dao = FakeTransactionHistoryDao()
        val repo = TransactionHistoryRepository(dao)

        val deposit = FirestoreTransaction(
            userId = "uid-alice",
            reference = "TXN-DEP-1",
            type = "DEPOSIT",
            status = "PENDING",
            amount = 15_000L,
            playerId = "1071114543",
            paymentMethod = "Bank transfer",
            createdAt = Timestamp(Date(1_700_000_000_000L)),
            updatedAt = Timestamp(Date(1_700_000_000_000L))
        )
        val withdrawal = FirestoreTransaction(
            userId = "uid-alice",
            reference = "TXN-WDR-2",
            type = "WITHDRAWAL",
            status = "COMPLETED",
            amount = 40_000L,
            playerId = "999888777",
            paymentMethod = "Bank payout",
            bank = "People's Bank",
            accountNumber = "120200380030196",
            createdAt = Timestamp(Date(1_700_000_500_000L)),
            updatedAt = Timestamp(Date(1_700_000_500_000L))
        )
        val otherUserTx = FirestoreTransaction(
            userId = "uid-bob",
            reference = "TXN-DEP-1",
            type = "DEPOSIT",
            status = "COMPLETED",
            amount = 99_000L,
            playerId = "555555",
            createdAt = Timestamp(Date(1_700_000_900_000L))
        )

        repo.cacheFirestoreTransactions("uid-alice", listOf(deposit, withdrawal, otherUserTx))

        val allAlice = repo.observeHistory("uid-alice").first()
        assertEquals(2, allAlice.size)
        assertEquals("TXN-WDR-2", allAlice.first().reference)

        val withdrawals = repo.observeByType("uid-alice", TransactionType.WITHDRAWAL).first()
        assertEquals(1, withdrawals.size)
        assertEquals("People's Bank", withdrawals.single().bank)

        val searched = repo.observeFilteredHistory("uid-alice", null, "people").first()
        assertEquals(listOf("TXN-WDR-2"), searched.map { it.reference })

        val ranged = repo.getByDateRange("uid-alice", 1_700_000_200_000L, 1_700_000_600_000L)
        assertEquals(listOf("TXN-WDR-2"), ranged.map { it.reference })

        assertNotNull(repo.getByReference("uid-alice", "TXN-DEP-1"))
        assertNull(repo.getByReference("uid-bob", "TXN-DEP-1"))

        repo.cacheFirestoreTransactions(
            "uid-alice",
            listOf(deposit.copy(status = "COMPLETED", updatedAt = Timestamp(Date(1_700_001_000_000L))))
        )
        assertEquals(TransactionStatus.COMPLETED, repo.getByReference("uid-alice", "TXN-DEP-1")?.status)
    }

    @Test
    fun batchSyncSkipsUnchangedRowsAndPreservesOwnership() = runBlocking {
        val dao = FakeTransactionHistoryDao()
        val rows = (1..850).map { n ->
            TransactionHistoryEntity(
                userId = "alice", reference = "PERF-$n",
                type = TransactionType.DEPOSIT, amount = 1000L, playerId = "synthetic",
                createdAtMillis = n.toLong(), updatedAtMillis = n.toLong(), syncedAtMillis = 100L
            )
        }
        dao.upsertAll(rows)
        val original = checkNotNull(dao.getByReference("alice", "PERF-1"))
        dao.upsertAll(rows.map { it.copy(syncedAtMillis = 200L) })
        assertEquals(original, dao.getByReference("alice", "PERF-1"))
        dao.upsertAll(listOf(rows.first().copy(userId = "bob", amount = 9999L)))
        assertNull(dao.getByReference("bob", "PERF-1"))
        assertEquals(original, dao.getByReference("alice", "PERF-1"))
        dao.upsertAll(listOf(rows.first().copy(status = TransactionStatus.COMPLETED,
            updatedAtMillis = 1000L, syncedAtMillis = 300L)))
        assertEquals(original.id, dao.getByReference("alice", "PERF-1")?.id)
        assertEquals(TransactionStatus.COMPLETED, dao.getByReference("alice", "PERF-1")?.status)
        assertEquals(850, dao.observeCount("alice").first())
    }

    @Test
    fun duplicateReferencesInOneBatchPreserveFirstOwnerAndLastAuthorizedValue() = runBlocking {
        val dao = FakeTransactionHistoryDao()
        val row = TransactionHistoryEntity(userId = "alice", reference = "DUP",
            type = TransactionType.DEPOSIT, amount = 1000L, playerId = "synthetic",
            createdAtMillis = 1L, updatedAtMillis = 1L)
        dao.upsertAll(listOf(row, row.copy(userId = "bob", amount = 9999L),
            row.copy(status = TransactionStatus.COMPLETED, updatedAtMillis = 2L)))
        assertEquals(1, dao.observeCount("alice").first())
        assertNull(dao.getByReference("bob", "DUP"))
        assertEquals(TransactionStatus.COMPLETED, dao.getByReference("alice", "DUP")?.status)
        assertEquals(1000L, dao.getByReference("alice", "DUP")?.amount)
    }

    private class FakeTransactionHistoryDao : TransactionHistoryDao {
        private val rows = MutableStateFlow<List<TransactionHistoryEntity>>(emptyList())
        private var nextId = 1L

        override fun observeHistoryForUser(userId: String): Flow<List<TransactionHistoryEntity>> =
            rows.map { list ->
                list.filter { it.userId == userId }
                    .sortedWith(compareByDescending<TransactionHistoryEntity> { it.createdAtMillis }.thenByDescending { it.id })
            }

        override fun observeByType(userId: String, type: TransactionType): Flow<List<TransactionHistoryEntity>> =
            observeHistoryForUser(userId).map { list -> list.filter { it.type == type } }

        override fun observeByStatus(userId: String, status: TransactionStatus): Flow<List<TransactionHistoryEntity>> =
            observeHistoryForUser(userId).map { list -> list.filter { it.status == status } }

        override fun observeFilteredHistory(
            userId: String,
            type: TransactionType?,
            query: String
        ): Flow<List<TransactionHistoryEntity>> =
            observeHistoryForUser(userId).map { list ->
                list.filter { item ->
                    (type == null || item.type == type) &&
                        (query.isBlank() ||
                            item.reference.contains(query, ignoreCase = true) ||
                            item.playerId.contains(query, ignoreCase = true) ||
                            (item.bank?.contains(query, ignoreCase = true) == true))
                }
            }

        override fun observeRecent(userId: String, limit: Int): Flow<List<TransactionHistoryEntity>> =
            observeHistoryForUser(userId).map { it.take(limit) }

        override fun observeCount(userId: String): Flow<Int> =
            observeHistoryForUser(userId).map { it.size }

        override suspend fun getByReference(userId: String, reference: String): TransactionHistoryEntity? =
            rows.value.firstOrNull { it.userId == userId && it.reference == reference }

        override suspend fun findAnyByReference(reference: String): TransactionHistoryEntity? =
            rows.value.firstOrNull { it.reference == reference }

        override suspend fun getByDateRange(
            userId: String,
            fromMillis: Long,
            toMillis: Long
        ): List<TransactionHistoryEntity> =
            rows.value
                .filter { it.userId == userId && it.createdAtMillis in fromMillis..toMillis }
                .sortedWith(compareByDescending<TransactionHistoryEntity> { it.createdAtMillis }.thenByDescending { it.id })

        override suspend fun insert(record: TransactionHistoryEntity): Long {
            if (rows.value.any { it.reference == record.reference }) return -1L
            val assigned = record.copy(id = nextId++)
            rows.value = rows.value + assigned
            return assigned.id
        }

        override suspend fun update(record: TransactionHistoryEntity) {
            rows.value = rows.value.map { if (it.id == record.id) record else it }
        }

        override suspend fun findByReferences(references: List<String>): List<TransactionHistoryEntity> =
            rows.value.filter { it.reference in references }

        override suspend fun insertBatch(records: List<TransactionHistoryEntity>) {
            records.forEach { insert(it) }
        }

        override suspend fun updateBatch(records: List<TransactionHistoryEntity>) {
            records.forEach { update(it) }
        }

        override suspend fun deleteByReference(userId: String, reference: String) {
            rows.value = rows.value.filterNot { it.userId == userId && it.reference == reference }
        }

        override suspend fun clearForUser(userId: String) {
            rows.value = rows.value.filterNot { it.userId == userId }
        }
    }
}
