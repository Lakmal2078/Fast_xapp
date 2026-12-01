package com.example.fastcash.ui.components

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

object WhatsAppHelper {
    fun buildWithdrawalMessage(reference: String): String = "Withdrawal reference: $reference"

    fun shareWithdrawalReference(context: Context, phoneNumber: String, reference: String): Boolean {
        val number = phoneNumber.replace("+", "").replace(" ", "").replace("-", "")
        if (number.isEmpty() || number.any { it !in '0'..'9' }) return false

        val uri = Uri.Builder()
            .scheme("https")
            .authority("wa.me")
            .appendPath(number)
            .appendQueryParameter("text", buildWithdrawalMessage(reference))
            .build()

        for (packageName in listOf("com.whatsapp", "com.whatsapp.w4b")) {
            val intent = Intent(Intent.ACTION_VIEW, uri)
                .setPackage(packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(intent)
                return true
            } catch (_: ActivityNotFoundException) {
                // Try the other WhatsApp app.
            } catch (_: SecurityException) {
                // Try the other WhatsApp app if this one cannot be opened.
            }
        }
        return false
    }
}
