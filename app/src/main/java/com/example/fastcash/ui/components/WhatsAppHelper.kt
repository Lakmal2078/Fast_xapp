package com.example.fastcash.ui.components

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File
import java.text.NumberFormat
import java.util.Locale

data class DepositWhatsAppDetails(
    val reference: String,
    val amount: Long,
    val playerId: String,
    val paymentMethod: String,
    val agentAccountLabel: String?,
    val agentAccountNumber: String?,
    val receiptRef: String? = null,
    val senderName: String? = null
)

data class WithdrawalWhatsAppDetails(
    val reference: String,
    val amount: Long,
    val playerId: String,
    val securityCode: String,
    val bank: String,
    val accountNumber: String,
    val accountName: String,
    val contactNumber: String? = null
)

object WhatsAppHelper {
    private val lkrFormat: NumberFormat
        get() = NumberFormat.getIntegerInstance(Locale.US)

    fun buildWithdrawalMessage(reference: String): String = "Withdrawal reference: $reference"

    fun buildDepositMessage(details: DepositWhatsAppDetails): String = buildString {
        appendLine("*FAST CASH SRI LANKA - DEPOSIT*")
        appendLine("Reference: ${details.reference}")
        appendLine("Player ID: ${details.playerId}")
        appendLine("Amount: LKR ${lkrFormat.format(details.amount)}")
        appendLine("Method: ${details.paymentMethod}")
        if (!details.agentAccountLabel.isNullOrBlank()) {
            val accNum = details.agentAccountNumber?.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: ""
            appendLine("To Account: ${details.agentAccountLabel}$accNum")
        }
        if (!details.receiptRef.isNullOrBlank()) {
            appendLine("Slip Ref: ${details.receiptRef}")
        }
        if (!details.senderName.isNullOrBlank()) {
            appendLine("Sender: ${details.senderName}")
        }
        append("Slip photo uploaded in app.")
    }

    fun buildWithdrawalMessage(details: WithdrawalWhatsAppDetails): String = buildString {
        appendLine("*FAST CASH SRI LANKA - WITHDRAWAL*")
        appendLine("Reference: ${details.reference}")
        appendLine("Player ID: ${details.playerId}")
        appendLine("Amount: LKR ${lkrFormat.format(details.amount)}")
        appendLine("1xBet Code: ${details.securityCode}")
        appendLine("Bank: ${details.bank}")
        appendLine("Account No: ${details.accountNumber}")
        appendLine("Account Name: ${details.accountName}")
        if (!details.contactNumber.isNullOrBlank()) {
            appendLine("Contact: ${details.contactNumber}")
        }
    }.trimEnd()

    fun shareWithdrawalReference(context: Context, phoneNumber: String, reference: String): Boolean =
        shareMessage(context, phoneNumber, buildWithdrawalMessage(reference))

    fun shareDepositDetails(context: Context, phoneNumber: String, details: DepositWhatsAppDetails): Boolean =
        shareMessage(context, phoneNumber, buildDepositMessage(details))

    fun shareWithdrawalDetails(context: Context, phoneNumber: String, details: WithdrawalWhatsAppDetails): Boolean =
        shareMessage(context, phoneNumber, buildWithdrawalMessage(details))

    fun shareMessage(context: Context, phoneNumber: String, message: String): Boolean {
        val number = normalizeWhatsAppNumber(phoneNumber) ?: return false

        val uri = Uri.Builder()
            .scheme("https")
            .authority("wa.me")
            .appendPath(number)
            .appendQueryParameter("text", message)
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

        val fallbackIntent = Intent(Intent.ACTION_VIEW, uri)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(fallbackIntent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    fun shareSlipImage(
        context: Context,
        jpegBytes: ByteArray,
        caption: String
    ): Boolean {
        return try {
            val slipsDir = File(context.cacheDir, "slips").apply { mkdirs() }
            val slipFile = File(slipsDir, "deposit_slip.jpg")
            slipFile.writeBytes(jpegBytes)
            val contentUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                slipFile
            )
            for (packageName in listOf("com.whatsapp", "com.whatsapp.w4b", null)) {
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "image/jpeg"
                    putExtra(Intent.EXTRA_STREAM, contentUri)
                    putExtra(Intent.EXTRA_TEXT, caption)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    if (packageName != null) setPackage(packageName)
                }
                try {
                    context.startActivity(intent)
                    return true
                } catch (_: ActivityNotFoundException) {
                    // Try next target
                } catch (_: SecurityException) {
                    // Try next target
                }
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    internal fun normalizeWhatsAppNumber(phoneNumber: String): String? {
        val digits = phoneNumber.filter { it.isDigit() }
        if (digits.isEmpty()) return null
        val normalized = if (digits.startsWith("0") && digits.length == 10) {
            "94" + digits.substring(1)
        } else {
            digits
        }
        return normalized.takeIf { it.length in 7..15 }
    }
}
