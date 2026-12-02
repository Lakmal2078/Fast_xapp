package com.example.fastcash

import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import com.example.fastcash.data.local.AppDatabase
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.TransactionStatus
import com.example.fastcash.data.model.TransactionType
import kotlinx.coroutines.flow.first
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
}
