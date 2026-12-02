package com.example.fastcash.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.example.fastcash.MainActivity
import com.example.fastcash.R

object FastCashNotificationHelper {
    const val CHANNEL_ID = "fastcash_transactions"
    const val EXTRA_TRACK_REF = "extra_track_ref"
    private const val PREFS_NAME = "fastcash_fcm"
    private const val KEY_FCM_TOKEN = "fcm_token"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val existing = manager.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Transaction Updates",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Real-time notifications for 1xBet deposits and withdrawals"
                }
                manager.createNotificationChannel(channel)
            }
        }
    }

    fun cacheToken(context: Context, token: String) {
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_FCM_TOKEN, token)
            .apply()
    }

    fun getCachedToken(context: Context): String? =
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_FCM_TOKEN, null)

    fun formatTransactionNotification(
        reference: String,
        status: String,
        type: String,
        amount: String,
        language: String = "si"
    ): Pair<String, String> {
        val normStatus = status.uppercase()
        val isSi = language == "si"
        return when (normStatus) {
            "PROCESSING" -> if (isSi) {
                "සැකසෙමින් පවතී: $reference" to "ඔබගේ $type (LKR $amount) ඉල්ලීම නියෝජිතයෙකු විසින් පරීක්ෂා කරමින් පවතී."
            } else {
                "Processing: $reference" to "Your $type (LKR $amount) is being processed by an agent."
            }
            "COMPLETED" -> if (isSi) {
                "සම්පූර්ණයි: $reference" to "ඔබගේ $type (LKR $amount) ගනුදෙනුව සාර්ථකව අවසන් කරන ලදී."
            } else {
                "Completed: $reference" to "Your $type (LKR $amount) has been completed."
            }
            "REJECTED" -> if (isSi) {
                "ප්‍රතික්ෂේප විය: $reference" to "ඔබගේ $type (LKR $amount) ඉල්ලීම ප්‍රතික්ෂේප විය. විස්තර සඳහා යෙදුම විවෘත කරන්න."
            } else {
                "Action Required: $reference" to "Your $type (LKR $amount) was rejected. Open the app for details."
            }
            else -> if (isSi) {
                "Fast Cash: $reference" to "ගනුදෙනු තත්ත්වය: $normStatus"
            } else {
                "Fast Cash: $reference" to "Transaction status updated to $normStatus."
            }
        }
    }

    fun showTransactionNotification(
        context: Context,
        title: String,
        body: String,
        reference: String? = null
    ) {
        ensureChannel(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (!reference.isNullOrBlank()) {
                putExtra(EXTRA_TRACK_REF, reference)
            }
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            (reference ?: title).hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(context).notify((reference ?: title).hashCode(), notification)
        }
    }
}
