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
        val isTa = language == "ta"
        val statusText = when {
            !serverOnline -> when {
                isSi -> "නියෝජිතයන් කාර්යබහුලයි / Offline"
                isTa -> "முகவர்கள் பிஸியாக உள்ளனர் / Offline"
                else -> "Agents Offline"
            }
            activeQueue >= 4 -> when {
                isSi -> "නියෝජිතයන් සක්‍රීයයි (කාර්යබහුලයි)"
                isTa -> "முகவர்கள் செயலில் (பிஸி)"
                else -> "Agents Online (Busy)"
            }
            else -> when {
                isSi -> "නියෝජිතයන් සක්‍රීයයි (Online)"
                isTa -> "முகவர்கள் செயலில் (Online)"
                else -> "Agents Online"
            }
        }
        val etaText = when {
            isSi -> "සාමාන්‍ය කාලය: ~මිනිත්තු $estimated"
            isTa -> "சராசரி நேரம்: ~$estimated நிமிடம்"
            else -> "Est. time: ~$estimated min"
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
