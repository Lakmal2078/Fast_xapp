package com.example.fastcash

import com.example.fastcash.data.model.AgentStatusEstimator
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.data.remote.AgentStatusDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentStatusSyncTest {

    private fun pendingTx(ref: String) = FirestoreTransaction(
        id = ref,
        reference = ref,
        type = "DEPOSIT",
        status = "PENDING",
        amount = 5000L,
        playerId = "123456"
    )

    @Test
    fun mergesServerAgentStatusWithLocalQueue() {
        val dto = AgentStatusDto(
            online = true,
            estimatedMinutes = 10,
            queueDepth = 2,
            activeAgents = 2,
            updatedAt = 1_700_000_000_000L
        )
        val snapshot = AgentStatusEstimator.compute(
            transactions = listOf(pendingTx("TXN-1"), pendingTx("TXN-2")),
            language = "si",
            serverOnline = dto.online,
            serverBaseMinutes = dto.estimatedMinutes
        )
        assertTrue(snapshot.isOnline)
        assertEquals(2, snapshot.queueDepth)
        assertEquals(14, snapshot.estimatedMinutes)
        assertTrue(snapshot.etaText.contains("14"))
    }

    @Test
    fun fallsBackSafelyWhenServerDtoIsNullOrOffline() {
        val dto: AgentStatusDto? = null
        val fallback = AgentStatusEstimator.compute(
            transactions = listOf(pendingTx("TXN-1")),
            language = "en",
            serverOnline = dto?.online ?: true,
            serverBaseMinutes = dto?.estimatedMinutes ?: 6
        )
        assertTrue(fallback.isOnline)
        assertEquals(8, fallback.estimatedMinutes)

        val offlineDto = AgentStatusDto(
            online = false,
            estimatedMinutes = 30,
            queueDepth = 0,
            activeAgents = 0,
            updatedAt = 1_700_000_000_000L
        )
        val offline = AgentStatusEstimator.compute(
            transactions = emptyList(),
            language = "en",
            serverOnline = offlineDto.online,
            serverBaseMinutes = offlineDto.estimatedMinutes
        )
        assertFalse(offline.isOnline)
        assertEquals(30, offline.estimatedMinutes)
        assertEquals("Agents Offline", offline.statusText)
    }
}
