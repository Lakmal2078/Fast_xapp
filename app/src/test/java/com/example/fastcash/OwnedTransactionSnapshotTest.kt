package com.example.fastcash

import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.repository.mapOwnedTransactionSnapshot
import com.google.firebase.Timestamp
import org.junit.Assert.*
import org.junit.Test

class OwnedTransactionSnapshotTest {
    private fun row(id: String, owner: String = "alice", time: Long = 1) =
        FirestoreTransaction(id = id, userId = owner, reference = id, createdAt = Timestamp(time, 0))

    private fun map(rows: List<FirestoreTransaction>, current: () -> String? = { "alice" }) =
        mapOwnedTransactionSnapshot("alice", current, rows, { it.id }, { it })

    @Test fun completeSnapshotsPreserveHistoryAndRemoveMissingRows() {
        val rows = (1..600).map { row("tx-$it", time = it.toLong()) }
        assertEquals(600, map(rows).size)
        assertEquals("tx-600", map(rows).first().id)
        val next = rows.dropLast(1).map { if (it.id == "tx-599") it.copy(status = "COMPLETED") else it }
        val result = map(next)
        assertEquals(599, result.size)
        assertEquals("COMPLETED", result.first().status)
        assertFalse(result.any { it.id == "tx-600" })
        assertTrue(map(emptyList()).isEmpty())
    }

    @Test fun rejectsWrongOwnerBlankOwnerAndDocumentIdentity() {
        assertThrows(IllegalStateException::class.java) { map(listOf(row("x", "bob"))) }
        assertThrows(IllegalStateException::class.java) { map(listOf(row("x", ""))) }
        assertThrows(IllegalStateException::class.java) {
            mapOwnedTransactionSnapshot("alice", { "alice" }, listOf(row("x")), { "other-id" }, { it })
        }
    }

    @Test fun rejectsSessionSwitchDuringDecodeAndSignedOutSession() {
        var current: String? = "alice"
        assertThrows(IllegalStateException::class.java) {
            mapOwnedTransactionSnapshot("alice", { current }, listOf(row("x")), { it.id }, {
                current = "bob"
                it
            })
        }
        current = null
        assertThrows(IllegalStateException::class.java) { map(emptyList()) { current } }
    }
}
