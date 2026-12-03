package com.example.fastcash.data.repository

import android.content.Context
import android.content.SharedPreferences
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import java.util.UUID

data class TransactionTemplate(
    val id: String = UUID.randomUUID().toString(),
    val label: String,
    val type: String,
    val playerId: String,
    val amount: Long,
    val paymentMethod: String
)

class TransactionTemplateStore(private val prefs: SharedPreferences) {

    constructor(context: Context) : this(
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    )

    private val gson = Gson()
    private val listType = object : TypeToken<List<TransactionTemplate>>() {}.type

    fun loadTemplates(userId: String): List<TransactionTemplate> {
        if (userId.isBlank()) return emptyList()
        val raw = prefs.getString(key(userId), null) ?: return emptyList()
        return runCatching {
            val parsed: List<TransactionTemplate>? = gson.fromJson(raw, listType)
            parsed.orEmpty()
                .filter { it.id.isNotBlank() && it.playerId.isNotBlank() && it.amount > 0L }
                .take(MAX_TEMPLATES)
        }.getOrElse { emptyList() }
    }

    fun saveTemplate(
        userId: String,
        type: String,
        playerId: String,
        amount: Long,
        paymentMethod: String,
        label: String? = null
    ): List<TransactionTemplate> {
        if (userId.isBlank() || playerId.isBlank() || amount <= 0L) return loadTemplates(userId)
        val cleanType = type.trim().uppercase()
        val cleanPlayerId = playerId.trim()
        val cleanMethod = paymentMethod.trim().ifBlank { "Bank transfer" }
        val cleanLabel = label?.trim()?.takeIf { it.isNotBlank() }
            ?: "LKR %,d · %s".format(amount, cleanPlayerId)

        val current = loadTemplates(userId)
        val deduplicated = current.filterNot {
            it.type.equals(cleanType, ignoreCase = true) &&
                it.playerId == cleanPlayerId &&
                it.amount == amount &&
                it.paymentMethod.equals(cleanMethod, ignoreCase = true)
        }
        val entry = TransactionTemplate(
            id = UUID.randomUUID().toString(),
            label = cleanLabel,
            type = cleanType,
            playerId = cleanPlayerId,
            amount = amount,
            paymentMethod = cleanMethod
        )
        val updated = (listOf(entry) + deduplicated).take(MAX_TEMPLATES)
        prefs.edit().putString(key(userId), gson.toJson(updated)).apply()
        return updated
    }

    fun deleteTemplate(userId: String, id: String): List<TransactionTemplate> {
        if (userId.isBlank()) return emptyList()
        val updated = loadTemplates(userId).filterNot { it.id == id }
        prefs.edit().putString(key(userId), gson.toJson(updated)).apply()
        return updated
    }

    private fun key(userId: String) = "templates_$userId"

    companion object {
        private const val PREFS_NAME = "fastcash_tx_templates"
        const val MAX_TEMPLATES = 5
    }
}
