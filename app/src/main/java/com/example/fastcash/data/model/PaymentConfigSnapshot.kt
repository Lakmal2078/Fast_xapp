package com.example.fastcash.data.model

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

/** Snapshot metadata and destinations travel together; cached data is never payable. */
data class PaymentConfigSnapshot(
    val config: FirestoreAppConfig = FirestoreAppConfig(),
    val serverConfirmed: Boolean = false
) {
    val paymentAccounts: List<AgentDestinationAccount>
        get() = if (serverConfirmed) config.effectiveAgentAccounts() else emptyList()

    fun allowsPayment(account: AgentDestinationAccount?): Boolean =
        account != null && account in paymentAccounts

    companion object {
        fun fromSnapshot(config: FirestoreAppConfig, isFromCache: Boolean, hasPendingWrites: Boolean) =
            PaymentConfigSnapshot(config, !isFromCache && !hasPendingWrites)
    }
}

class PaymentDetailsUnconfirmedException : IllegalStateException("Payment details could not be confirmed.")

fun paymentDetailsUnconfirmedMessage(language: String): String =
    if (language == "si") "ගෙවීම් විස්තර තහවුරු කළ නොහැක. අන්තර්ජාල සම්බන්ධතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න."
    else "Payment details could not be confirmed. Check connection and retry."

/** Stop the derived account list when unused and discard the previous selection data. */
internal fun Flow<PaymentConfigSnapshot>.sharePaymentAccounts(
    scope: CoroutineScope,
    stopTimeoutMillis: Long
): StateFlow<List<AgentDestinationAccount>> =
    map { it.paymentAccounts }
        .stateIn(scope, SharingStarted.WhileSubscribed(stopTimeoutMillis, replayExpirationMillis = 0), emptyList())
