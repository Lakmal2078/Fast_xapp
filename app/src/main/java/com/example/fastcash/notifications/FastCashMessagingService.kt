package com.example.fastcash.notifications

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class FastCashMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        FastCashNotificationHelper.cacheToken(applicationContext, token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val reference = message.data["reference"]
        val status = message.data["status"]
        val type = message.data["type"] ?: "TRANSACTION"
        val amount = message.data["amount"] ?: ""

        val (title, body) = if (!reference.isNullOrBlank() && !status.isNullOrBlank()) {
            FastCashNotificationHelper.formatTransactionNotification(
                reference = reference,
                status = status,
                type = type,
                amount = amount
            )
        } else {
            val notifTitle = message.notification?.title ?: message.data["title"] ?: "Fast Cash Sri Lanka"
            val notifBody = message.notification?.body ?: message.data["body"] ?: "Transaction update available."
            notifTitle to notifBody
        }

        FastCashNotificationHelper.showTransactionNotification(
            context = applicationContext,
            title = title,
            body = body,
            reference = reference
        )
    }
}
