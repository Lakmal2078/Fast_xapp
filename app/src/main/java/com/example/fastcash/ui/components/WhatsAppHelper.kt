package com.example.fastcash.ui.components

import android.content.ActivityNotFoundException
import android.content.ClipData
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
    val senderName: String? = null,
    val slipDateTime: String? = null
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
        appendLine()
        appendLine("*Player ID:*")
        appendLine("`${details.playerId}`")
        appendLine()
        appendLine("*Amount (LKR):*")
        appendLine("`${details.amount}` (LKR ${lkrFormat.format(details.amount)})")
        if (!details.slipDateTime.isNullOrBlank()) {
            appendLine()
            appendLine("*Slip Date/Time:*")
            appendLine("`${details.slipDateTime}`")
        }
        appendLine()
        appendLine("*Method:* ${details.paymentMethod}")
        if (!details.agentAccountLabel.isNullOrBlank()) {
            appendLine("*To:* ${details.agentAccountLabel}")
        }
        if (!details.agentAccountNumber.isNullOrBlank()) {
            appendLine("*To Account:*")
            appendLine("`${details.agentAccountNumber}`")
        }
        if (!details.receiptRef.isNullOrBlank()) {
            appendLine("*Slip Ref:*")
            appendLine("`${details.receiptRef}`")
        }
        if (!details.senderName.isNullOrBlank()) {
            appendLine("*Sender:* ${details.senderName}")
        }
        appendLine()
        appendLine("*Reference:*")
        append("`${details.reference}`")
    }

    fun buildWithdrawalMessage(details: WithdrawalWhatsAppDetails): String = buildString {
        appendLine("*FAST CASH SRI LANKA - WITHDRAWAL*")
        appendLine()
        appendLine("*Player ID:*")
        appendLine("`${details.playerId}`")
        appendLine()
        appendLine("*Amount (LKR):*")
        appendLine("`${details.amount}` (LKR ${lkrFormat.format(details.amount)})")
        appendLine()
        appendLine("*1xBet Code:*")
        appendLine("`${details.securityCode}`")
        appendLine()
        appendLine("*Bank:* ${details.bank}")
        appendLine("*Account No:*")
        appendLine("`${details.accountNumber}`")
        appendLine("*Account Name:*")
        appendLine("`${details.accountName}`")
        if (!details.contactNumber.isNullOrBlank()) {
            appendLine("*Contact:*")
            appendLine("`${details.contactNumber}`")
        }
        appendLine()
        appendLine("*Reference:*")
        append("`${details.reference}`")
    }

    fun shareWithdrawalReference(context: Context, phoneNumber: String, reference: String): Boolean =
        shareMessage(context, phoneNumber, buildWithdrawalMessage(reference))

    fun shareDepositDetails(context: Context, phoneNumber: String, details: DepositWhatsAppDetails): Boolean =
        shareMessage(context, phoneNumber, buildDepositMessage(details))

    fun shareDepositWithSlip(
        context: Context,
        phoneNumber: String,
        details: DepositWhatsAppDetails,
        jpegBytes: ByteArray?
    ): Boolean {
        val message = buildDepositMessage(details)
        if (jpegBytes != null && jpegBytes.isNotEmpty()) {
            if (shareSlipImage(context, jpegBytes, message, phoneNumber)) {
                return true
            }
        }
        return shareMessage(context, phoneNumber, message)
    }

    fun shareWithdrawalDetails(context: Context, phoneNumber: String, details: WithdrawalWhatsAppDetails): Boolean =
        shareMessage(context, phoneNumber, buildWithdrawalMessage(details))

    private fun encodePhoneAndText(phoneNumber: String, message: String): Pair<String, String>? {
        val number = normalizeWhatsAppNumber(phoneNumber) ?: return null
        val encodedText = java.net.URLEncoder.encode(message, Charsets.UTF_8.name()).replace("+", "%20")
        return number to encodedText
    }

    fun buildDirectChatUrl(phoneNumber: String, message: String): String? {
        val (number, encodedText) = encodePhoneAndText(phoneNumber, message) ?: return null
        return "https://wa.me/$number?text=$encodedText"
    }

    fun buildNativeChatUri(phoneNumber: String, message: String): Uri? {
        val (number, encodedText) = encodePhoneAndText(phoneNumber, message) ?: return null
        return Uri.parse("whatsapp://send?phone=$number&text=$encodedText")
    }

    fun buildDirectChatIntent(
        phoneNumber: String,
        message: String,
        packageName: String? = null,
        addNewTaskFlag: Boolean = false
    ): Intent? {
        val uri = if (packageName != null) {
            // Use whatsapp://send for direct app launches so WhatsApp does not fail resolving wa.me links.
            buildNativeChatUri(phoneNumber, message)
        } else {
            buildDirectChatUrl(phoneNumber, message)?.let(Uri::parse)
        } ?: return null
        return Intent(Intent.ACTION_VIEW, uri).apply {
            if (packageName != null) setPackage(packageName)
            if (addNewTaskFlag) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun shareMessage(context: Context, phoneNumber: String, message: String): Boolean {
        val needsNewTask = context !is android.app.Activity

        for (packageName in listOf("com.whatsapp", "com.whatsapp.w4b")) {
            val intent = buildDirectChatIntent(
                phoneNumber = phoneNumber,
                message = message,
                packageName = packageName,
                addNewTaskFlag = needsNewTask
            ) ?: return false
            try {
                context.startActivity(intent)
                return true
            } catch (_: ActivityNotFoundException) {
                // Try the other WhatsApp app.
            } catch (_: SecurityException) {
                // Try the other WhatsApp app if this one cannot be opened.
            }
        }

        val fallbackIntent = buildDirectChatIntent(
            phoneNumber = phoneNumber,
            message = message,
            packageName = null,
            addNewTaskFlag = needsNewTask
        ) ?: return false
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
        caption: String,
        phoneNumber: String? = null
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
            val normalizedNumber = phoneNumber?.let(::normalizeWhatsAppNumber)
            val needsNewTask = context !is android.app.Activity

            fun buildSendIntent(packageName: String?): Intent = Intent(Intent.ACTION_SEND).apply {
                type = "image/jpeg"
                putExtra(Intent.EXTRA_STREAM, contentUri)
                putExtra(Intent.EXTRA_TEXT, caption)
                if (normalizedNumber != null) {
                    putExtra("jid", "$normalizedNumber@s.whatsapp.net")
                }
                clipData = ClipData.newRawUri("Deposit slip", contentUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (needsNewTask) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (packageName != null) setPackage(packageName)
            }

            for (packageName in listOf("com.whatsapp", "com.whatsapp.w4b")) {
                try {
                    context.startActivity(buildSendIntent(packageName))
                    return true
                } catch (_: ActivityNotFoundException) {
                    // Try the next WhatsApp package.
                } catch (_: SecurityException) {
                    // Try the next WhatsApp package.
                }
            }

            val chooser = Intent.createChooser(buildSendIntent(null), "Send deposit slip").apply {
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (needsNewTask) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(chooser)
            true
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
