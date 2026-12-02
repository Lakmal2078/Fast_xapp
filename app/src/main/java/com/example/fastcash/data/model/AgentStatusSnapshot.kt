package com.example.fastcash.data.model

data class AgentStatusSnapshot(
    val isOnline: Boolean = true,
    val estimatedMinutes: Int = 8,
    val queueDepth: Int = 0,
    val statusText: String = "",
    val etaText: String = ""
)

object AgentStatusEstimator {
    fun compute(
        transactions: List<FirestoreTransaction>,
        language: String,
        serverOnline: Boolean = true,
        serverBaseMinutes: Int = 6
    ): AgentStatusSnapshot {
        val activeQueue = transactions.count {
            it.parsedStatus == TransactionStatus.PENDING ||
                it.parsedStatus == TransactionStatus.PROCESSING
        }
        val estimated = if (serverOnline) {
            (serverBaseMinutes + activeQueue * 2).coerceIn(5, 35)
        } else {
            30
        }
        val isSi = language == "si"
        val statusText = when {
            !serverOnline -> if (isSi) "නියෝජිතයන් කාර්යබහුලයි / Offline" else "Agents Offline"
            activeQueue >= 4 -> if (isSi) "නියෝජිතයන් සක්‍රීයයි (කාර්යබහුලයි)" else "Agents Online (Busy)"
            else -> if (isSi) "නියෝජිතයන් සක්‍රීයයි (Online)" else "Agents Online"
        }
        val etaText = if (isSi) {
            "සාමාන්‍ය කාලය: ~මිනිත්තු $estimated"
        } else {
            "Est. time: ~$estimated min"
        }
        return AgentStatusSnapshot(
            isOnline = serverOnline,
            estimatedMinutes = estimated,
            queueDepth = activeQueue,
            statusText = statusText,
            etaText = etaText
        )
    }
}
