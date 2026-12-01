package com.example.fastcash

import com.example.fastcash.data.model.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test

class PaymentConfigSnapshotTest {
    private val account = AgentDestinationAccount("synthetic", "Synthetic Bank", "", "Synthetic Holder", "000000", "Bank transfer")
    private val config = FirestoreAppConfig(agentAccounts = listOf(account))

    @Test fun cacheOnlyAndPendingWritesBlockPayment() {
        val cached = PaymentConfigSnapshot.fromSnapshot(config, isFromCache = true, hasPendingWrites = false)
        val pending = PaymentConfigSnapshot.fromSnapshot(config, isFromCache = false, hasPendingWrites = true)
        for (snapshot in listOf(PaymentConfigSnapshot(), cached, pending)) {
            assertFalse(snapshot.serverConfirmed)
            assertTrue(snapshot.paymentAccounts.isEmpty())
            assertFalse(snapshot.allowsPayment(account))
        }
    }

    @Test fun serverSnapshotUsesExplicitOrDefaultAccounts() {
        val server = PaymentConfigSnapshot.fromSnapshot(config, isFromCache = false, hasPendingWrites = false)
        assertTrue(server.serverConfirmed)
        assertEquals(listOf(account), server.paymentAccounts)
        assertTrue(server.allowsPayment(account))
        assertFalse(server.allowsPayment(account.copy(accountNumber = "111111")))
        assertFalse(server.allowsPayment(null))
        val missing = PaymentConfigSnapshot.fromSnapshot(FirestoreAppConfig(), false, false)
        assertEquals(DefaultAgentAccounts.accounts, missing.paymentAccounts)
        assertTrue(missing.allowsPayment(DefaultAgentAccounts.accounts.first()))
        assertFalse(missing.allowsPayment(account))
        assertFalse(PaymentConfigSnapshot.fromSnapshot(config, true, false).allowsPayment(account))
    }

    @Test fun derivedAccountsClearOnCacheOnlySnapshotWhileObserved() = runBlocking {
        val upstream = MutableStateFlow(PaymentConfigSnapshot.fromSnapshot(config, true, false))
        val scope = CoroutineScope(coroutineContext + SupervisorJob(coroutineContext[Job]))
        val emissions = Channel<List<AgentDestinationAccount>>(Channel.UNLIMITED)
        try {
            val accounts = upstream.sharePaymentAccounts(scope, stopTimeoutMillis = 0)
            val collector = scope.launch { accounts.collect { emissions.send(it) } }
            withTimeout(5000) {
                assertTrue(emissions.receive().isEmpty())
                upstream.value = PaymentConfigSnapshot.fromSnapshot(config, false, false)
                assertEquals(listOf(account), emissions.receive())
                assertTrue(collector.isActive)
                assertTrue(upstream.subscriptionCount.value > 0)

                upstream.value = PaymentConfigSnapshot.fromSnapshot(config, true, false)
                assertTrue(emissions.receive().isEmpty())
                assertTrue(accounts.value.isEmpty())
                assertTrue(collector.isActive)
                assertTrue(upstream.subscriptionCount.value > 0)
            }
        } finally {
            scope.cancel()
            emissions.cancel()
        }
    }

    @Test fun derivedAccountsStopAndDiscardReplayWhenUnobserved() = runBlocking {
        val upstream = MutableStateFlow(PaymentConfigSnapshot.fromSnapshot(config, false, false))
        val scope = CoroutineScope(coroutineContext + SupervisorJob(coroutineContext[Job]))
        try {
            val accounts = upstream.sharePaymentAccounts(scope, stopTimeoutMillis = 0)
            assertTrue(accounts.value.isEmpty())
            withTimeout(5000) {
                assertEquals(listOf(account), accounts.first { it.isNotEmpty() })
                while (accounts.value.isNotEmpty() || upstream.subscriptionCount.value != 0) delay(10)
                upstream.value = PaymentConfigSnapshot.fromSnapshot(config, true, false)
                assertTrue(accounts.value.isEmpty())
                assertFalse(upstream.value.allowsPayment(account))
            }
        } finally {
            scope.cancel()
        }
    }
}
