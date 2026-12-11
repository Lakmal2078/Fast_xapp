package com.example.fastcash

import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.platform.app.InstrumentationRegistry
import com.example.fastcash.data.local.AppDatabase
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.TransactionStatus
import com.example.fastcash.data.model.TransactionType
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class TransactionHistoryDaoTest {

    @Test
    fun insertQueryFilterAndUpsertHistoryRecords() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build()
        try {
            val dao = db.transactionHistoryDao()
            val first = dao.upsertByReference(
                TransactionHistoryEntity(
                    userId = "alice",
                    reference = "TXN-HIST-1",
                    type = TransactionType.DEPOSIT,
                    status = TransactionStatus.PENDING,
                    amount = 15_000L,
                    playerId = "PLAYER_1",
                    paymentMethod = "Bank transfer",
                    createdAtMillis = 1_000L,
                    updatedAtMillis = 1_000L
                )
            )
            dao.upsertByReference(
                TransactionHistoryEntity(
                    userId = "alice",
                    reference = "TXN-HIST-2",
                    type = TransactionType.WITHDRAWAL,
                    status = TransactionStatus.COMPLETED,
                    amount = 30_000L,
                    playerId = "PLAYER_2",
                    paymentMethod = "Bank payout",
                    bank = "Sampath Bank",
                    createdAtMillis = 2_000L,
                    updatedAtMillis = 2_000L
                )
            )

            assertEquals(2, dao.observeHistoryForUser("alice").first().size)
            assertEquals("TXN-HIST-2", dao.observeHistoryForUser("alice").first().first().reference)
            assertEquals(1, dao.observeByType("alice", TransactionType.WITHDRAWAL).first().size)
            assertEquals(1, dao.observeByStatus("alice", TransactionStatus.PENDING).first().size)
            assertEquals(listOf("TXN-HIST-2"), dao.observeFilteredHistory("alice", null, "sampath").first().map { it.reference })
            assertEquals(listOf("TXN-HIST-2"), dao.getByDateRange("alice", 1_500L, 2_500L).map { it.reference })

            val updated = dao.upsertByReference(first.copy(status = TransactionStatus.COMPLETED, updatedAtMillis = 3_000L))
            assertEquals(first.id, updated.id)
            assertEquals(TransactionStatus.COMPLETED, dao.getByReference("alice", "TXN-HIST-1")?.status)

            dao.deleteByReference("alice", "TXN-HIST-1")
            assertNull(dao.getByReference("alice", "TXN-HIST-1"))
            assertNotNull(dao.getByReference("alice", "TXN-HIST-2"))
        } finally {
            db.close()
        }
    }
    @Test
    fun batchSyncPreservesOwnershipAndSkipsUnchangedWrites() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build()
        try {
            val dao = db.transactionHistoryDao()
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
            val updated = checkNotNull(dao.getByReference("alice", "PERF-1"))
            assertEquals(original.id, updated.id)
            assertEquals(TransactionStatus.COMPLETED, updated.status)
            assertEquals(850, dao.observeCount("alice").first())
        } finally {
            db.close()
        }
    }
    @Test
    fun concurrentBatchesPreserveUniqueReferencesAndOwnership() = runBlocking {
        val db = Room.inMemoryDatabaseBuilder(
            InstrumentationRegistry.getInstrumentation().targetContext, AppDatabase::class.java
        ).build()
        try {
            val dao = db.transactionHistoryDao()
            val rows = (1..420).map { n ->
                TransactionHistoryEntity(userId = "alice", reference = "RACE-$n",
                    type = TransactionType.DEPOSIT, amount = 1000L, playerId = "synthetic",
                    createdAtMillis = n.toLong(), updatedAtMillis = n.toLong(), syncedAtMillis = 100L)
            }
            dao.upsertAll(rows)
            val original = checkNotNull(dao.getByReference("alice", "RACE-1"))
            val completed = rows.map { it.copy(status = TransactionStatus.COMPLETED, updatedAtMillis = 1000L) }
            coroutineScope {
                (1..8).map { n -> async(Dispatchers.IO) {
                    dao.upsertAll(if (n % 2 == 0) completed else completed.map { it.copy(userId = "bob", amount = 9999L) })
                } }.awaitAll()
            }
            assertEquals(420, dao.observeCount("alice").first())
            assertEquals(0, dao.observeCount("bob").first())
            assertEquals(original.id, dao.getByReference("alice", "RACE-1")?.id)
            assertEquals(TransactionStatus.COMPLETED, dao.getByReference("alice", "RACE-1")?.status)
            assertEquals(1000L, dao.getByReference("alice", "RACE-1")?.amount)
            // Same-input duplicates must keep sequential, same-owner semantics.
            dao.upsertAll(listOf(completed.first().copy(amount = 2000L),
                completed.first().copy(userId = "bob", amount = 9999L),
                completed.first().copy(amount = 3000L)))
            assertEquals(3000L, dao.getByReference("alice", "RACE-1")?.amount)
            // Nested transaction failure must roll back an entire batch.
            val failure = runCatching {
                db.withTransaction {
                    dao.upsertAll(listOf(rows.first().copy(reference = "ROLLBACK")))
                    error("synthetic rollback")
                }
            }
            assertEquals("synthetic rollback", failure.exceptionOrNull()?.message)
            assertNull(dao.getByReference("alice", "ROLLBACK"))
        } finally {
            db.close()
        }
    }
    @Test
    fun measureBatchSyncOnDeviceWithSyntheticRows() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val databases = List(2) { Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build() }
        try {
            val rows = (1..1000).map { n ->
                TransactionHistoryEntity(userId = "alice", reference = "BENCH-$n",
                    type = TransactionType.DEPOSIT, amount = 1000L, playerId = "synthetic",
                    createdAtMillis = n.toLong(), updatedAtMillis = n.toLong(), syncedAtMillis = 1L)
            }
            databases.forEach { it.transactionHistoryDao().upsertAll(rows) }
            val timings = List(2) { mutableListOf<Long>() }
            repeat(8) { iteration ->
                for (variant in if (iteration % 2 == 0) listOf(0, 1) else listOf(1, 0)) {
                    val db = databases[variant]
                    val dao = db.transactionHistoryDao()
                    val snapshot = rows.map { it.copy(syncedAtMillis = iteration + 2L) }
                    val start = System.nanoTime()
                    if (variant == 0) {
                        db.withTransaction { snapshot.forEach { dao.upsertByReference(it) } }
                    } else dao.upsertAll(snapshot)
                    val elapsed = System.nanoTime() - start
                    if (iteration >= 2) timings[variant].add(elapsed)
                    assertEquals(1000, dao.observeCount("alice").first())
                }
            }
            val before = timings[0].sorted()[2] / 1_000_000.0
            val after = timings[1].sorted()[2] / 1_000_000.0
            android.util.Log.i("FastCashPerf", "Room unchanged 1000 rows: sequential p50=${before}ms; batch p50=${after}ms")
        } finally {
            databases.forEach { it.close() }
        }
    }
}
