package com.example.fastcash

import com.example.fastcash.data.model.AgentStatusEstimator
import com.example.fastcash.data.model.FirestoreTransaction
import com.example.fastcash.notifications.FastCashNotificationHelper
import com.example.fastcash.ui.components.DuplicateReceiptChecker
import com.example.fastcash.ui.components.TransactionHistoryFilter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Features1467Test {

    private fun sampleTx(
        ref: String = "TXN-1001",
        type: String = "DEPOSIT",
        status: String = "COMPLETED",
        amount: Long = 5000L,
        playerId: String = "987654",
        receiptSha256: String? = null,
        receiptKey: String? = null
    ) = FirestoreTransaction(
        id = ref,
        reference = ref,
        type = type,
        status = status,
        amount = amount,
        playerId = playerId,
        receiptSha256 = receiptSha256,
        receiptKey = receiptKey
    )

    @Test
    fun notificationFormatterProducesLocalizedTitlesAndBodies() {
        val (titleSi, bodySi) = FastCashNotificationHelper.formatTransactionNotification(
            reference = "TXN-555",
            status = "COMPLETED",
            type = "DEPOSIT",
            amount = "10,000",
            language = "si"
        )
        assertTrue(titleSi.contains("TXN-555"))
        assertTrue(bodySi.contains("10,000"))

        val (titleEn, bodyEn) = FastCashNotificationHelper.formatTransactionNotification(
            reference = "TXN-556",
            status = "REJECTED",
            type = "WITHDRAWAL",
            amount = "5,000",
            language = "en"
        )
        assertEquals("Action Required: TXN-556", titleEn)
        assertTrue(bodyEn.contains("rejected"))
    }

    @Test
    fun agentStatusEstimatorComputesQueueAndEta() {
        val light = AgentStatusEstimator.compute(emptyList(), language = "en")
        assertTrue(light.isOnline)
        assertEquals(0, light.queueDepth)
        assertEquals(6, light.estimatedMinutes)

        val busyList = listOf(
            sampleTx(ref = "TXN-1", status = "PENDING"),
            sampleTx(ref = "TXN-2", status = "PROCESSING"),
            sampleTx(ref = "TXN-3", status = "PENDING"),
            sampleTx(ref = "TXN-4", status = "PENDING"),
            sampleTx(ref = "TXN-5", status = "COMPLETED")
        )
        val busy = AgentStatusEstimator.compute(busyList, language = "si")
        assertEquals(4, busy.queueDepth)
        assertEquals(14, busy.estimatedMinutes)
        assertTrue(busy.statusText.contains("කාර්යබහුලයි"))

        val offline = AgentStatusEstimator.compute(busyList, language = "en", serverOnline = false)
        assertEquals(30, offline.estimatedMinutes)
        assertEquals("Agents Offline", offline.statusText)
    }

    @Test
    fun historyFilterMatchesTypeStatusAndQuery() {
        val list = listOf(
            sampleTx(ref = "TXN-AAA", type = "DEPOSIT", status = "COMPLETED", amount = 5000L, playerId = "111222"),
            sampleTx(ref = "TXN-BBB", type = "WITHDRAWAL", status = "PENDING", amount = 12000L, playerId = "333444"),
            sampleTx(ref = "TXN-CCC", type = "DEPOSIT", status = "REJECTED", amount = 7500L, playerId = "555666")
        )

        assertEquals(3, TransactionHistoryFilter.filter(list, null, null, "").size)
        assertEquals(listOf("TXN-AAA", "TXN-CCC"), TransactionHistoryFilter.filter(list, "DEPOSIT", null, "").map { it.reference })
        assertEquals(listOf("TXN-BBB"), TransactionHistoryFilter.filter(list, null, "PENDING", "").map { it.reference })
        assertEquals(listOf("TXN-BBB"), TransactionHistoryFilter.filter(list, null, null, "333444").map { it.reference })
        assertEquals(listOf("TXN-CCC"), TransactionHistoryFilter.filter(list, null, null, "7500").map { it.reference })
    }

    @Test
    fun duplicateReceiptCheckerDetectsShaAndRefButIgnoresRejected() {
        val bytes = "sample-slip".toByteArray()
        val sha = DuplicateReceiptChecker.sha256Hex(bytes)
        assertEquals(64, sha.length)

        val existing = listOf(
            sampleTx(ref = "TXN-OLD-1", status = "COMPLETED", receiptSha256 = sha, receiptKey = "REF9988"),
            sampleTx(ref = "TXN-OLD-REJ", status = "REJECTED", receiptSha256 = "deadbeef", receiptKey = "REJ1111")
        )

        val shaMatch = DuplicateReceiptChecker.findDuplicate(sha, null, existing, "en")
        assertNotNull(shaMatch)
        assertEquals("TXN-OLD-1", shaMatch?.existingReference)

        val refMatch = DuplicateReceiptChecker.findDuplicate(null, "ref9988", existing, "si")
        assertNotNull(refMatch)
        assertEquals("TXN-OLD-1", refMatch?.existingReference)

        val rejectedIgnored = DuplicateReceiptChecker.findDuplicate("deadbeef", "REJ1111", existing, "en")
        assertNull(rejectedIgnored)
    }
}
